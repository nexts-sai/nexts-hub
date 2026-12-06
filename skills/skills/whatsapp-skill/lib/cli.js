'use strict';

const v = require('./values');
const commands = { ...require('./messaging'), ...require('./groups'), ...require('./channels') };
const globals = ['session', 'limit', 'timeout'];

function parse(argv) {
  const name = argv[0] || 'help';
  if (['help', '--help', '-h'].includes(name)) return { command: 'help' };
  if (name === '--version') return { command: 'version' };
  const command = commands[name];
  if (!command) v.fail(`Unknown command: ${name}. Run --help for supported commands.`);
  const a = { command: name, _: [] };
  let positionalOnly = false;
  for (let i = 1; i < argv.length; i++) {
    let arg = argv[i];
    if (!positionalOnly && arg === '--') { positionalOnly = true; continue; }
    if (!positionalOnly && ['--help', '-h'].includes(arg)) return { command: 'help', target: name };
    if (!positionalOnly && (arg.startsWith('--') || ['-s', '-l'].includes(arg))) {
      arg = ({ '-s': '--session', '-l': '--limit' })[arg] || arg;
      const match = /^--([^=]+)(?:=(.*))?$/s.exec(arg);
      const key = match[1];
      if (Object.hasOwn(a, key)) v.fail(`Duplicate option: --${key}`);
      if (command.flags.includes(key)) {
        if (match[2] !== undefined) v.fail(`--${key} is a flag and takes no value.`);
        a[key] = true;
      } else if ([...globals, ...command.options].includes(key)) {
        const value = match[2] === undefined ? argv[++i] : match[2];
        if (value === undefined || value.startsWith('--')) v.fail(`--${key} requires a value.`);
        a[key] = value;
      } else v.fail(`Unknown option for ${name}: --${key}`);
    } else {
      if (!positionalOnly && /^-[a-z]/i.test(arg)) v.fail(`Unknown option: ${arg}. Put -- before literal text starting with a dash.`);
      a._.push(arg);
    }
  }
  const signature = command.signature ? command.signature.split(' ') : [];
  const min = signature.filter(x => !x.startsWith('[')).length;
  const max = signature.some(x => x.includes('...')) ? Infinity : signature.length;
  if (a._.length < min || a._.length > max) v.fail(`Usage: ${name} ${command.signature}`.trim());
  a.session = (a.session === undefined ? 'default' : a.session).toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(a.session)) v.fail('Session names need 1–64 letters, digits, underscores or hyphens, starting with a letter or digit.');
  a.limit = a.limit === undefined ? 20 : v.integer(a.limit, 'Limit');
  a.timeout = a.timeout === undefined ? (name === 'auth' ? 120 : 60) : v.integer(a.timeout, 'Timeout', 1, 600);
  return { ...a, ...command.prepare(a) };
}

function help(target) {
  const entries = target ? [[target, commands[target]]] : Object.entries(commands);
  return {
    success: true,
    name: 'whatsapp-skill',
    version: require('../package.json').version,
    commands: entries.map(([name, c]) => ({ command: name, usage: `${name} ${c.signature}`.trim(), options: c.options.map(x => `--${x} VALUE`), flags: c.flags.map(x => `--${x}`), changesWhatsApp: c.mutates })),
    globalOptions: { '--session, -s': 'Account name (default: default)', '--limit, -l': 'Result limit, 1–1000 (default: 20)', '--timeout': 'Connection/operation deadline in seconds, 1–600 (default: 60; auth: 120)' },
    notes: ['Run commands from this skill directory or use an absolute script path.', 'listen streams JSON Lines; other commands return one JSON object.', 'Buttons and lists are deprecated upstream; communities are not supported upstream.'],
  };
}

module.exports = { commands, parse, help };
