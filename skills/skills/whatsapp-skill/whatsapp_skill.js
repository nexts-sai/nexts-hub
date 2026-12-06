#!/usr/bin/env node
'use strict';

const { run } = require('./lib/runtime');

async function main(argv = process.argv.slice(2), io = process) {
  const controller = new AbortController();
  const cancel = () => controller.abort(Object.assign(new Error('Cancelled.'), { code: 'CANCELLED' }));
  io.once('SIGINT', cancel);
  io.once('SIGTERM', cancel);
  try {
    const result = await run(argv, { signal: controller.signal, emit: value => io.stdout.write(`${JSON.stringify(value)}\n`), log: value => io.stderr.write(`${value}\n`) });
    io.stdout.write(`${JSON.stringify(result, null, argv[0] === 'listen' ? 0 : 2)}\n`);
    if (result.success === false) io.exitCode = 1;
  } catch (cause) {
    io.stdout.write(`${JSON.stringify({ success: false, error: true, message: cause.message || String(cause), code: cause.code || 'WHATSAPP_ERROR', ...(cause.mayHaveApplied ? { mayHaveApplied: true, retry: 'Inspect WhatsApp before retrying; the operation may already have completed.' } : {}) }, null, argv[0] === 'listen' ? 0 : 2)}\n`);
    io.exitCode = 1;
  } finally {
    io.off('SIGINT', cancel);
    io.off('SIGTERM', cancel);
  }
}

if (require.main === module) void main();
module.exports = { main, run };
