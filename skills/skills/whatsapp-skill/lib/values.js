'use strict';

const fs = require('node:fs');
const path = require('node:path');

function fail(message, code = 'INVALID_ARGUMENT') {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function text(value, name = 'value', allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim())) fail(`${name} is required.`);
  return value;
}

function integer(value, name, min = 1, max = 1000) {
  if (!/^-?\d+$/.test(String(value))) fail(`${name} must be an integer.`);
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < min || result > max) fail(`${name} must be between ${min} and ${max}.`);
  return result;
}

function person(value) {
  text(value, 'Phone number or contact ID');
  if (/^\d+@(c\.us|lid)$/.test(value)) return value;
  if (!/^\+?[\d\s()-]+$/.test(value)) fail('Use an international phone number or a contact ID ending in @c.us or @lid.');
  const number = value.replace(/\D/g, '');
  if (!/^[1-9]\d{4,14}$/.test(number)) fail('Phone numbers need a country code and 5–15 digits.');
  return `${number}@c.us`;
}

function group(value) {
  text(value, 'Group ID');
  if (!/^\d+(?:-\d+)?(?:@g\.us)?$/.test(value)) fail('Expected a group ID ending in @g.us.');
  return value.endsWith('@g.us') ? value : `${value}@g.us`;
}

function channel(value) {
  text(value, 'Channel ID');
  if (!/^\d+(?:@newsletter)?$/.test(value)) fail('Expected a channel ID ending in @newsletter.');
  return value.endsWith('@newsletter') ? value : `${value}@newsletter`;
}

function chat(value) {
  if (typeof value === 'string' && /^\d+(?:-\d+)?@(g\.us|newsletter)$/.test(value)) return value;
  return person(value);
}

function messageId(value) {
  text(value, 'Message ID');
  if (!/^(true|false)_[^\s]+@[^\s]+_[^\s]+$/.test(value)) {
    fail('Use the full serializedId from messages/search/listen (for example false_14155551234@c.us_ABC).');
  }
  return value;
}

function existingFile(value) {
  const resolved = path.resolve(text(value, 'File path'));
  if (!fs.statSync(resolved).isFile()) fail(`Not a file: ${resolved}`);
  return resolved;
}

function body(args, value, name = 'Message') {
  if (args['message-file']) {
    if (value !== undefined) fail('Provide message text or --message-file, not both.');
    value = fs.readFileSync(existingFile(args['message-file']), 'utf8');
  }
  return text(value, name);
}

function choice(value, choices, name) {
  if (!choices.includes(value)) fail(`${name} must be one of: ${choices.join(', ')}.`);
  return value;
}

function coordinates(latitude, longitude) {
  if (![latitude, longitude].every(v => typeof v === 'string' && v.trim() && Number.isFinite(Number(v)))) fail('Latitude and longitude must be numbers.');
  const lat = Number(latitude), lon = Number(longitude);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) fail('Latitude must be -90..90 and longitude -180..180.');
  return [lat, lon];
}

function invite(value, kind = 'group') {
  text(value, 'Invite code');
  if (value.startsWith('https://')) {
    const url = new URL(value);
    if (kind === 'group' && url.hostname === 'chat.whatsapp.com') value = url.pathname.slice(1);
    else if (kind === 'channel' && ['whatsapp.com', 'www.whatsapp.com'].includes(url.hostname) && url.pathname.startsWith('/channel/')) value = url.pathname.slice(9);
    else fail('Not a WhatsApp invite URL for this command.');
    value = value.replace(/\/$/, '');
  }
  if (!/^[\w-]+$/.test(value)) fail('Invalid invite code.');
  return value;
}

const id = value => typeof value === 'string' ? value : value?._serialized;
const contactView = c => ({ id: id(c.id), name: c.name || c.pushname, number: c.number, isMyContact: c.isMyContact, isBusiness: c.isBusiness, isBlocked: c.isBlocked });
const chatView = c => ({ id: id(c.id), name: c.name, isGroup: c.isGroup, isChannel: c.isChannel, unreadCount: c.unreadCount, timestamp: c.timestamp, isMuted: c.isMuted, lastMessage: c.lastMessage?.body?.slice(0, 100) });
const channelView = c => ({ ...chatView(c), description: c.description || c.channelMetadata?.description, isReadOnly: c.isReadOnly });
const messageView = m => ({
  id: m.id?.id, serializedId: id(m.id), from: m.from, to: m.to, author: m.author,
  body: m.body, timestamp: m.timestamp, fromMe: m.fromMe, type: m.type, hasMedia: m.hasMedia,
  hasQuotedMsg: m.hasQuotedMsg, mentionedIds: m.mentionedIds, groupMentions: m.groupMentions,
  location: m.location, vCards: m.vCards, pollName: m.pollName, pollOptions: m.pollOptions,
  allowMultipleAnswers: m.allowMultipleAnswers,
});
const voteView = v => ({ voter: v.voter, selectedOptions: v.selectedOptions, timestamp: v.interractedAtTs, messageId: id(v.parentMessage?.id) });
const collection = (key, items, view = x => x, extra = {}) => ({ success: true, ...extra, count: items.length, [key]: items.map(view) });

function mutationResult(result) {
  if (result === false || result === null || (typeof result === 'string' && /error/i.test(result))) fail(`WhatsApp rejected the operation: ${JSON.stringify(result)}`, 'OPERATION_REJECTED');
  if (result && typeof result === 'object') {
    const rejected = item => item && typeof item === 'object' && Object.entries(item).some(([key, value]) => {
      if (['code', 'status', 'statusCode'].includes(key) && /^\d+$/.test(String(value))) return Number(value) >= 400;
      if (key === 'error' && value) return true;
      return typeof value === 'object' && rejected(value);
    });
    if (rejected(result)) return { success: false, error: true, message: 'Some participants could not be updated. Inspect each result before retrying.', result };
  }
  return { success: true, ...(result !== undefined ? { result } : {}) };
}

module.exports = { fail, text, integer, person, group, channel, chat, messageId, existingFile, body, choice, coordinates, invite, id, contactView, chatView, channelView, messageView, voteView, collection, mutationResult };
