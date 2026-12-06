'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { run, dataPaths } = require('../lib/runtime');
const { fixture, PHONE } = require('./fixture');

test('help and empty-session status/logout work without loading dependencies or creating data', async t => {
  const f = fixture(t);
  const root = path.join(f.directory, 'empty');
  const env = { ...process.env, WHATSAPP_SKILL_DATA_DIR: root };
  const context = { env, createClient: () => assert.fail('must not launch browser') };
  assert.equal((await run(['status'], context)).authenticated, false);
  assert.equal((await run(['logout'], context)).success, true);
  assert.equal(fs.existsSync(root), false);
  assert.equal((await run(['--help'], context)).commands.length, 67);
  for (const argv of [['status'], ['--help'], ['chats', '--limit', 'oops']]) {
    const child = spawnSync(process.execPath, [path.join(__dirname, '..', 'whatsapp_skill.js'), ...argv], { env, encoding: 'utf8' });
    const result = JSON.parse(child.stdout);
    assert.equal(child.stderr, '');
    assert.equal(child.status, result.success ? 0 : 1);
  }
});

test('auth emits QR only to log and preserves sandbox and isolated data configuration', async t => {
  const f = fixture(t, { initialize(client) { client.emit('qr', 'sample-qr'); client.emit('ready'); } });
  const result = await run(['auth', '--session', 'work'], f.context);
  assert.equal(result.phone, '14155551234');
  assert.ok(f.logs.includes('QR:sample-qr'));
  assert.equal(f.output.length, 0);
  const options = f.calls.find(x => x[0] === 'createClient')[1];
  assert.equal(options.authStrategy.config.dataPath, f.paths.sessions);
  assert.equal(options.webVersionCache.path, path.join(f.paths.cache, 'work'));
  assert.deepEqual(options.puppeteer.args, []);
  assert.equal(options.takeoverOnConflict, false);
  assert.equal(f.client.listenerCount('error'), 0);
});

test('status validates an existing account; expired sessions never prompt for QR or send', async t => {
  const f = fixture(t);
  assert.equal((await run(['status'], f.context)).authenticated, true);
  f.client.initialize = async () => f.client.emit('qr', 'expired');
  const status = await run(['status'], f.context);
  assert.equal(status.authenticated, false);
  await assert.rejects(run(['send', PHONE, 'Text'], f.context), { code: 'AUTH_REQUIRED' });
  assert.equal(f.logs.length, 0);
  assert.equal(f.calls.some(x => x[0] === 'sendMessage'), false);
});

test('QR display does not disable the auth timeout', async t => {
  const f = fixture(t, { initialize(client) { client.emit('qr', 'not-scanned'); } });
  f.context.timeoutMs = 20;
  await assert.rejects(run(['auth'], f.context), { code: 'TIMEOUT' });
  assert.equal(f.calls.at(-1)[0], 'destroy');
});

test('startup rejection, auth failure and disconnection produce errors and always clean up', async t => {
  for (const initialize of [
    async () => { throw new Error('Chrome launch failed'); },
    client => client.emit('auth_failure', 'denied'),
    client => client.emit('disconnected', 'offline'),
  ]) {
    const f = fixture(t, { initialize });
    await assert.rejects(run(['auth'], f.context));
    assert.equal(f.calls.at(-1)[0], 'destroy');
  }
});

test('late browser startup after timeout is cleaned up when initialization settles', async t => {
  let release;
  const f = fixture(t, { initialize() { return new Promise(resolve => { release = resolve; }); } });
  f.context.timeoutMs = 20;
  await assert.rejects(run(['auth'], f.context), { code: 'TIMEOUT' });
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls.filter(x => x[0] === 'destroy').length, 2);
});

test('send failure or timeout is not retried and is marked potentially applied', async t => {
  const f = fixture(t);
  let attempts = 0;
  f.client.sendMessage = async () => { attempts++; throw new Error('connection lost after submit'); };
  await assert.rejects(run(['send', PHONE, 'Once'], f.context), cause => cause.mayHaveApplied === true);
  assert.equal(attempts, 1);
  f.client.sendMessage = () => { attempts++; return new Promise(() => {}); };
  f.context.timeoutMs = 20;
  await assert.rejects(run(['send', PHONE, 'Once'], f.context), cause => cause.code === 'TIMEOUT' && cause.mayHaveApplied === true);
  assert.equal(attempts, 2);
  assert.equal(f.calls.at(-1)[0], 'destroy');
});

test('cleanup failure after a successful send does not misreport the send or cause retries', async t => {
  const f = fixture(t);
  f.client.destroy = async () => { throw new Error('Already closed'); };
  assert.equal((await run(['send', PHONE, 'Only once'], f.context)).success, true);
  assert.equal(f.calls.filter(x => x[0] === 'sendMessage').length, 1);
  assert.match(f.logs.at(-1), /cleanup/);
});

test('cancellation stops a listener and closes its browser', async t => {
  const f = fixture(t);
  const controller = new AbortController();
  f.context.signal = controller.signal;
  f.context.emit = data => { if (data.event === 'listening') controller.abort(Object.assign(new Error('User cancelled'), { code: 'CANCELLED' })); };
  await assert.rejects(run(['listen'], f.context), { code: 'CANCELLED' });
  assert.equal(f.client.listenerCount('message'), 0);
  assert.equal(f.calls.at(-1)[0], 'destroy');
});

test('cancellation at the ready event prevents a pending send', async t => {
  const controller = new AbortController();
  const f = fixture(t, { initialize(client) { client.emit('ready'); controller.abort(Object.assign(new Error('Cancelled'), { code: 'CANCELLED' })); } });
  f.context.signal = controller.signal;
  await assert.rejects(run(['send', PHONE, 'Must not send'], f.context), { code: 'CANCELLED' });
  assert.equal(f.calls.some(x => x[0] === 'sendMessage'), false);
});

test('logout disconnection is expected but a failed logout does not erase credentials', async t => {
  const f = fixture(t);
  f.client.logout = async () => { f.client.emit('disconnected', 'LOGOUT'); };
  assert.equal((await run(['logout'], f.context)).success, true);
  f.client.logout = async () => { throw new Error('offline'); };
  await assert.rejects(run(['logout'], f.context), /offline/);
  assert.equal(fs.existsSync(path.join(f.paths.sessions, 'session-default')), true);
});

test('data location honors explicit roots and stays outside the installed skill by default', t => {
  const f = fixture(t);
  assert.equal(dataPaths({ WHATSAPP_SKILL_DATA_DIR: f.directory }).root, f.directory);
  const windows = dataPaths({ LOCALAPPDATA: f.directory }, 'win32', f.directory);
  assert.equal(windows.root, path.join(f.directory, 'NextsAI', 'whatsapp-skill'));
  const linux = dataPaths({ XDG_STATE_HOME: f.directory }, 'linux', f.directory);
  assert.equal(linux.root, path.join(f.directory, 'nexts', 'whatsapp-skill'));
});
