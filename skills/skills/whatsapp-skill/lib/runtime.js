'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { commands, parse, help } = require('./cli');

function error(message, code) { return Object.assign(new Error(message), { code }); }

function dataPaths(env = process.env, platform = process.platform, home = os.homedir()) {
  let base;
  if (platform === 'win32') base = path.join(env.LOCALAPPDATA || env.APPDATA || path.join(home, 'AppData', 'Local'), 'NextsAI');
  else if (platform === 'darwin') base = path.join(home, 'Library', 'Application Support', 'NextsAI');
  else base = path.join(env.XDG_STATE_HOME || path.join(home, '.local', 'state'), 'nexts');
  const root = path.resolve(env.WHATSAPP_SKILL_DATA_DIR || path.join(base, 'whatsapp-skill'));
  return { root, sessions: path.join(root, 'sessions'), cache: path.join(root, 'cache') };
}

function loadSdk() {
  try { return require('whatsapp-web.js'); }
  catch (cause) { throw error(`Could not load whatsapp-web.js. Run npm ci inside the whatsapp-skill directory. ${cause.message}`, 'DEPENDENCY_MISSING'); }
}

function deadline(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(error(message, 'TIMEOUT')), ms); })]).finally(() => clearTimeout(timer));
}

function clientOptions(sdk, args, paths, env) {
  return {
    authStrategy: new sdk.LocalAuth({ clientId: args.session, dataPath: paths.sessions }),
    deviceName: 'Nexts WhatsApp', browserName: 'Chrome', takeoverOnConflict: false,
    authTimeoutMs: args.timeout * 1000,
    webVersionCache: { type: 'local', path: path.join(paths.cache, args.session) },
    ...(env.WHATSAPP_FFMPEG_PATH ? { ffmpegPath: env.WHATSAPP_FFMPEG_PATH } : {}),
    puppeteer: {
      headless: true,
      timeout: Math.min(args.timeout * 1000, 30000), protocolTimeout: args.timeout * 1000,
      ...(env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: env.PUPPETEER_EXECUTABLE_PATH } : {}),
      args: env.WHATSAPP_SKILL_NO_SANDBOX === '1' ? ['--no-sandbox', '--disable-setuid-sandbox'] : [],
    },
  };
}

async function connected(args, context, action) {
  const sdk = context.sdk || loadSdk();
  const env = context.env || process.env;
  const paths = context.paths || dataPaths(env);
  fs.mkdirSync(paths.sessions, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(paths.cache, args.session), { recursive: true, mode: 0o700 });
  const client = context.createClient ? context.createClient(clientOptions(sdk, args, paths, env)) : new sdk.Client(clientOptions(sdk, args, paths, env));
  const log = context.log || (message => process.stderr.write(`${message}\n`));
  const controller = new AbortController();
  const ms = context.timeoutMs ?? args.timeout * 1000;
  let stopped = false, actionStarted = false, initSettled = false, resolveReady, rejectFailure;
  const lateError = () => {};
  const ready = new Promise(resolve => { resolveReady = resolve; });
  const failure = new Promise((_, reject) => { rejectFailure = reject; });
  // A rejection can arrive while the previous phase is finishing.
  failure.catch(() => {});
  const abort = () => rejectFailure(context.signal.reason || error('Cancelled.', 'CANCELLED'));
  const handlers = {
    ready: resolveReady,
    auth_failure: message => rejectFailure(error(`Authentication failed: ${message}`, 'AUTH_FAILURE')),
    disconnected: reason => { if (!(args.command === 'logout' && reason === 'LOGOUT')) rejectFailure(error(`WhatsApp disconnected: ${reason}`, 'DISCONNECTED')); },
    error: cause => rejectFailure(cause instanceof Error ? cause : error(String(cause), 'CLIENT_ERROR')),
    qr: qr => {
      if (args.command !== 'auth') return rejectFailure(error(`Session ${args.session} needs authentication. Run auth --session ${args.session}.`, 'AUTH_REQUIRED'));
      try {
        log(`Scan with WhatsApp > Settings > Linked Devices > Link a Device (session: ${args.session}).`);
        if (context.renderQr) context.renderQr(qr, log);
        else require('qrcode-terminal').generate(qr, { small: true }, log);
      } catch (cause) { rejectFailure(cause); }
    },
  };
  for (const [event, handler] of Object.entries(handlers)) client.on(event, handler);
  context.signal?.addEventListener('abort', abort, { once: true });
  let cleanup = Promise.resolve();
  const close = () => {
    cleanup = cleanup.then(async () => {
      try { await deadline(Promise.resolve().then(() => client.destroy()), context.cleanupMs ?? 5000, 'Browser cleanup timed out.'); }
      catch (cause) {
        log(`Browser cleanup: ${cause.message}.`);
        // Only terminate the browser process owned by this client.
        try { client.pupBrowser?.process()?.kill(); } catch { /* already closed */ }
      }
    });
    return cleanup;
  };
  const initialization = Promise.resolve().then(() => {
    if (context.signal?.aborted) throw context.signal.reason || error('Cancelled.', 'CANCELLED');
    return client.initialize();
  });
  const afterInitialization = () => {
    initSettled = true;
    if (stopped) void close().finally(() => client.off('error', lateError));
  };
  initialization.then(afterInitialization, cause => { rejectFailure(cause); afterInitialization(); });
  try {
    if (context.signal?.aborted) abort();
    await deadline(Promise.race([ready, failure]), ms, 'Timed out waiting for WhatsApp. Run auth to link this session, or check the connection.');
    if (context.signal?.aborted) throw context.signal.reason || error('Cancelled.', 'CANCELLED');
    actionStarted = true;
    const operationMs = args.command === 'listen' ? (context.listenMs ?? args.seconds * 1000) + ms : ms;
    return await deadline(Promise.race([
      Promise.resolve().then(() => {
        if (context.signal?.aborted) throw context.signal.reason || error('Cancelled.', 'CANCELLED');
        return action({ ...context, sdk, client, args, paths, signal: controller.signal, emit: context.emit || (value => process.stdout.write(`${JSON.stringify(value)}\n`)) }, args);
      }),
      failure,
    ]), operationMs, 'WhatsApp operation timed out. Check its result before retrying a change.');
  } catch (cause) {
    const problem = cause instanceof Error ? cause : error(String(cause), 'CLIENT_ERROR');
    if (actionStarted && commands[args.command].mutates && !['INVALID_ARGUMENT', 'OPERATION_REJECTED', 'NOT_FOUND'].includes(problem.code)) problem.mayHaveApplied = true;
    throw problem;
  } finally {
    stopped = true;
    controller.abort(error('Operation ended.', 'CANCELLED'));
    context.signal?.removeEventListener('abort', abort);
    for (const [event, handler] of Object.entries(handlers)) client.off(event, handler);
    // Avoid an unhandled EventEmitter error if startup finishes after timeout.
    client.on('error', lateError);
    await close();
    if (initSettled) client.off('error', lateError);
  }
}

async function run(argv, context = {}) {
  const args = parse(argv);
  if (args.command === 'help') return help(args.target);
  if (args.command === 'version') return { success: true, version: require('../package.json').version };
  const paths = context.paths || dataPaths(context.env);
  const sessionPath = path.join(paths.sessions, `session-${args.session}`);
  if (args.command !== 'auth' && !fs.existsSync(sessionPath)) {
    if (args.command === 'status') return { success: true, session: args.session, authenticated: false, message: `No saved session. Run auth --session ${args.session}.` };
    if (args.command === 'logout') return { success: true, session: args.session, message: 'No local session to log out.' };
    throw error(`No saved session. Run auth --session ${args.session}.`, 'AUTH_REQUIRED');
  }
  try { return await connected(args, { ...context, paths }, commands[args.command].run); }
  catch (cause) {
    if (args.command === 'status' && cause.code === 'AUTH_REQUIRED') return { success: true, session: args.session, authenticated: false, message: cause.message };
    throw cause;
  }
}

module.exports = { run, connected, dataPaths, clientOptions, deadline };
