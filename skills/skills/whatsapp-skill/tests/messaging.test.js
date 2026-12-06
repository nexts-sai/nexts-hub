'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../lib/runtime');
const { parse } = require('../lib/cli');
const { fixture, PHONE, OTHER, GROUP, CHANNEL, MID } = require('./fixture');

test('send preserves UTF-8 multiline file content, account, mentions and complete message ID', async t => {
  const f = fixture(t);
  const file = path.join(f.directory, 'message.txt');
  const content = '你好 @14155551234\n$HOME `literal` "quoted"';
  fs.writeFileSync(file, content);
  const groupsFile = path.join(f.directory, 'mentions.json');
  fs.writeFileSync(groupsFile, JSON.stringify([{ id: GROUP, subject: 'Project' }]));
  const result = await run(['send', '+1 (415) 555-1234', '--message-file', file, '--mentions', '14155551234', '--mention-groups', groupsFile, '--session', 'Work'], f.context);
  const call = f.calls.find(x => x[0] === 'sendMessage');
  assert.equal(call[1], PHONE);
  assert.equal(call[2], content);
  assert.deepEqual(call[3].mentions, [PHONE]);
  assert.deepEqual(call[3].groupMentions, [{ id: GROUP, subject: 'Project' }]);
  assert.equal(call[3].sendSeen, false);
  assert.equal(call[3].waitUntilMsgSent, true);
  assert.equal(result.to, '14155551234');
  assert.equal(result.serializedId, MID);
  assert.equal(f.calls[0][1].authStrategy.config.clientId, 'work');
  assert.equal(f.calls.at(-1)[0], 'destroy');
});

test('send-group normalizes legacy bare group IDs', async t => {
  const f = fixture(t);
  await run(['send-group', GROUP.replace('@g.us', ''), 'Group text'], f.context);
  assert.equal(f.calls.find(x => x[0] === 'sendMessage')[1], GROUP);
});

for (const [name, flags, expected] of [
  ['send-media', [], {}], ['send-media', ['--document'], { sendMediaAsDocument: true }],
  ['send-media', ['--voice'], { sendAudioAsVoice: true }], ['send-media', ['--gif'], { sendVideoAsGif: true }],
  ['send-media', ['--hd', '--view-once'], { sendMediaAsHd: true, isViewOnce: true }],
  ['send-sticker', ['--sticker-name', 'Pack', '--sticker-author', 'Nexts'], { sendMediaAsSticker: true, stickerName: 'Pack', stickerAuthor: 'Nexts' }],
]) test(`media delivery ${name} ${flags.join(' ')}`, async t => {
  const f = fixture(t);
  await run([name, GROUP, f.media, '--caption', 'Example', ...flags], f.context);
  const call = f.calls.find(x => x[0] === 'sendMessage');
  assert.equal(call[2].file, f.media);
  assert.equal(call[3].caption, 'Example');
  for (const [key, value] of Object.entries(expected)) assert.equal(call[3][key], value);
});

test('location, single and multiple contact cards use typed SDK payloads', async t => {
  const f = fixture(t);
  await run(['send-location', PHONE, '-33.86', '151.20', '--name', 'Sydney', '--address', 'Address'], f.context);
  const loc = f.calls.find(x => x[0] === 'sendMessage')[2];
  assert.equal(loc.latitude, -33.86); assert.equal(loc.longitude, 151.20); assert.equal(loc.name, 'Sydney');
  f.calls.length = 0;
  await run(['send-contact', GROUP, PHONE], f.context);
  assert.equal(f.calls.find(x => x[0] === 'sendMessage')[2], f.contact);
  f.calls.length = 0;
  await run(['send-contact', GROUP, PHONE, OTHER], f.context);
  assert.equal(f.calls.find(x => x[0] === 'sendMessage')[2].length, 2);
});

test('reply and reaction use the serialized message ID and empty reaction removes it', async t => {
  const f = fixture(t);
  await run(['reply', MID, 'Reply'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'getMessageById'), ['getMessageById', MID]);
  const reply = f.calls.find(x => x[0] === 'message.reply');
  assert.equal(reply[1], 'Reply'); assert.equal(reply[3].ignoreQuoteErrors, false);
  await run(['react', MID, ''], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'message.react'), ['message.react', '']);
});

test('reads retain location, media, cards and poll fields, and outgoing search selects the correct chat', async t => {
  const f = fixture(t);
  Object.assign(f.message, { location: { latitude: 12, longitude: 34 }, vCards: ['BEGIN:VCARD'], pollName: 'Question', pollOptions: ['Yes', 'No'], fromMe: true });
  const messages = await run(['messages', PHONE, '--limit', '7'], f.context);
  assert.deepEqual(messages.messages[0].location, { latitude: 12, longitude: 34 });
  assert.deepEqual(messages.messages[0].vCards, ['BEGIN:VCARD']);
  assert.equal(messages.messages[0].serializedId, MID);
  assert.deepEqual(f.calls.find(x => x[0] === 'chat.fetchMessages')[1], { limit: 7 });
  const search = await run(['search', 'Question', '--chat', PHONE, '--page', '2'], f.context);
  assert.equal(search.messages[0].chatId, OTHER);
  assert.deepEqual(f.calls.find(x => x[0] === 'searchMessages').slice(1), ['Question', { limit: 20, page: 2, chatId: PHONE }]);
  const chats = await run(['chats', '--limit', '1'], f.context);
  assert.equal(chats.chats[0].id, PHONE);
  assert.equal((await run(['contacts'], f.context)).count, 1);
});

test('download saves binary bytes only to the requested path and refuses overwrite', async t => {
  const f = fixture(t);
  const destination = path.join(f.directory, 'downloads', 'saved.png');
  const result = await run(['download', MID, destination], f.context);
  assert.equal(result.path, destination);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'example media');
  await assert.rejects(run(['download', MID, destination], f.context), { code: 'EEXIST' });
  assert.equal(fs.existsSync(path.join(f.directory, 'escape.exe')), false);
});

test('poll creation, voting, vote withdrawal and results preserve actual option names', async t => {
  const f = fixture(t);
  await run(['poll', GROUP, 'When?', 'Monday', 'Tuesday', '--multiple'], f.context);
  const payload = f.calls.find(x => x[0] === 'sendMessage')[2];
  assert.deepEqual(payload.choices, ['Monday', 'Tuesday']); assert.equal(payload.options.allowMultipleAnswers, true);
  Object.assign(f.message, { type: 'poll_creation', pollOptions: [{ name: 'Monday' }, { name: 'Tuesday' }], allowMultipleAnswers: false });
  await run(['vote', MID, 'Monday'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'message.vote')[1], ['Monday']);
  await assert.rejects(run(['vote', MID, 'Unknown'], f.context), /exact, distinct/);
  await assert.rejects(run(['vote', MID, 'Monday', 'Tuesday'], f.context), /only permits one/);
  await run(['vote', MID], f.context);
  assert.deepEqual(f.calls.filter(x => x[0] === 'message.vote').at(-1)[1], []);
  assert.equal((await run(['poll-votes', MID], f.context)).votes[0].messageId, MID);
});

test('listen filters chats, receives location and votes, downloads by MIME and removes listeners', async t => {
  const f = fixture(t);
  const downloadDir = path.join(f.directory, 'received');
  f.message.location = { latitude: 10, longitude: 20 };
  f.context.emit = data => {
    f.output.push(data);
    if (data.event === 'listening') {
      f.client.emit('message', { ...f.message, from: OTHER });
      f.client.emit('message', f.message);
      f.client.emit('vote_update', { parentMessage: f.message, voter: PHONE, selectedOptions: ['Yes'], interractedAtTs: 1 });
    }
  };
  const result = await run(['listen', '--chat', PHONE, '--seconds', '1', '--download-dir', downloadDir], f.context);
  assert.equal(result.count, 1);
  const received = f.output.find(x => x.event === 'message');
  assert.equal(received.message.location.latitude, 10);
  assert.equal(path.dirname(received.media.path), downloadDir);
  assert.equal(path.extname(received.media.path), '.png');
  assert.equal(f.output.some(x => x.event === 'vote'), true);
  assert.equal(f.client.listenerCount('message'), 0);
  assert.equal(f.client.listenerCount('vote_update'), 0);
});

test('contact information, profile, blocking, mute and account status use the correct objects', async t => {
  const f = fixture(t);
  const contact = await run(['contact', PHONE], f.context);
  assert.equal(contact.contact.about, 'About'); assert.deepEqual(contact.contact.commonGroups, [GROUP]);
  assert.match((await run(['profile-picture', GROUP], f.context)).url, /^https:/);
  assert.equal((await run(['blocked'], f.context)).count, 1);
  for (const command of ['block', 'unblock', 'mute', 'unmute']) await run([command, PHONE], f.context);
  await run(['set-status', 'Available'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'setStatus'), ['setStatus', 'Available']);
  const until = new Date(Date.now() + 3600000).toISOString();
  await run(['mute', GROUP, '--until', until], f.context);
  assert.equal(f.calls.find(x => x[0] === 'group.mute')[1].toISOString(), until);
});

test('malformed destinations, arguments and unsupported content fail before opening a browser', async t => {
  const f = fixture(t);
  const invalid = [
    ['send'], ['send', 'abc', 'Text'], ['send', PHONE, 'Text', '--session', '../../other'],
    ['send-group', PHONE, 'Text'], ['messages', PHONE, '--limit', '0'], ['chats', '--limit', '2x'],
    ['chats', '--session'], ['chats', '--typo'], ['chats', '--session', ''], ['chats', '--limit', '2', '-l', '3'],
    ['send-location', PHONE, '91', '20'], ['send-location', PHONE, '', '0'],
    ['poll', GROUP, 'Question', 'Same', 'Same'], ['reply', 'ABC', 'Text'],
    ['send-contact', CHANNEL, PHONE], ['send-media', CHANNEL, f.media, '--document'],
    ['send-media', PHONE, f.media, '--voice', '--document'], ['mute', PHONE, '--until', 'invalid'],
    ['send-buttons', PHONE], ['send-list', PHONE], ['communities'],
  ];
  for (const argv of invalid) await assert.rejects(run(argv, f.context), undefined, argv.join(' '));
  assert.equal(f.calls.length, 0);
  assert.equal(parse(['send', PHONE, '--', '--literal']).content, '--literal');
  assert.equal(parse(['react', MID, '']).emoji, '');
});
