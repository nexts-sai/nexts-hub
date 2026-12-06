'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const v = require('./values');

function define(signature, options, prepare, run) {
  return { signature, options: options.values || [], flags: options.flags || [], mutates: Boolean(options.mutates), prepare, run };
}

async function entity(ctx, kind, id) {
  const methods = { chat: 'getChatById', group: 'getChatById', channel: 'getChatById', contact: 'getContactById', message: 'getMessageById' };
  const result = await ctx.client[methods[kind]](id);
  if (!result || (kind === 'group' && !result.isGroup) || (kind === 'channel' && !result.isChannel)) v.fail(`${kind} not found: ${id}`, 'NOT_FOUND');
  return result;
}

const sendValues = ['message-file', 'mentions', 'mention-groups'];
function sendOptions(a) {
  const options = { sendSeen: false, waitUntilMsgSent: true, ignoreQuoteErrors: false };
  if (a.mentions) options.mentions = a.mentions.split(',').map(v.person);
  if (a['mention-groups']) {
    const data = JSON.parse(fs.readFileSync(v.existingFile(a['mention-groups']), 'utf8'));
    if (!Array.isArray(data) || !data.length) v.fail('--mention-groups must contain a nonempty JSON array.');
    options.groupMentions = data.map(g => ({ id: v.group(g.id), subject: v.text(g.subject, 'Group mention subject') }));
  }
  return options;
}

function sent(result, to) {
  if (!result?.id) v.fail('WhatsApp returned no sent message. Check the destination and supported content type.', 'SEND_FAILED');
  return { success: true, messageId: result.id.id, serializedId: v.id(result.id), to, timestamp: result.timestamp };
}

async function saveMedia(message, destination, directory = false) {
  if (!message.hasMedia) v.fail('This message has no downloadable media.', 'NO_MEDIA');
  const media = await message.downloadMedia();
  if (!media?.data) v.fail('Media is unavailable or expired.', 'MEDIA_UNAVAILABLE');
  const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'application/pdf': 'pdf' };
  const mimetype = media.mimetype.split(';')[0];
  const output = path.resolve(directory ? path.join(destination, downloadName(message, extensions[mimetype] || 'bin')) : destination);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const bytes = Buffer.from(media.data, 'base64');
  fs.writeFileSync(output, bytes, { flag: 'wx', mode: 0o600 });
  return { success: true, path: output, mimetype: media.mimetype, filename: media.filename, bytes: bytes.length };
}

function downloadName(message, extension) {
  // Remote filenames and captions never choose a local path.
  const digest = createHash('sha256').update(v.id(message.id)).digest('hex').slice(0, 20);
  return `${digest}.${extension}`;
}

module.exports = { define, entity, sendValues, sendOptions, sent, saveMedia, downloadName };
