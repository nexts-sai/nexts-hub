'use strict';

const path = require('node:path');
const v = require('./values');
const { define, entity, sendValues, sendOptions, sent, saveMedia } = require('./command');
const commands = {};

commands.auth = define('', {}, a => a, async c => ({ success: true, session: c.args.session, phone: c.client.info?.wid?.user, name: c.client.info?.pushname, platform: c.client.info?.platform }));
commands.status = define('', {}, a => a, async c => ({ ...await commands.auth.run(c), authenticated: true }));
commands.logout = define('', { mutates: true }, a => a, async c => { await c.client.logout(); return { success: true, session: c.args.session, message: 'Logged out successfully.' }; });

for (const name of ['send', 'send-group']) {
  commands[name] = define('DESTINATION [MESSAGE]', { values: sendValues, mutates: true }, a => ({ to: name === 'send-group' ? v.group(a._[0]) : v.chat(a._[0]), content: v.body(a, a._[1]), sendOptions: sendOptions(a) }), async (c, a) => sent(await c.client.sendMessage(a.to, a.content, a.sendOptions), name === 'send' ? a.to.replace(/@c\.us$/, '') : a._[0]));
}

for (const name of ['send-media', 'send-sticker']) {
  commands[name] = define('CHAT FILE', { values: ['caption', 'mentions', 'mention-groups', 'sticker-name', 'sticker-author'], flags: ['document', 'voice', 'gif', 'hd', 'view-once'], mutates: true }, a => {
    const to = v.chat(a._[0]);
    const options = { ...sendOptions(a), caption: a.caption, sendMediaAsDocument: Boolean(a.document), sendAudioAsVoice: Boolean(a.voice), sendVideoAsGif: Boolean(a.gif), sendMediaAsHd: Boolean(a.hd), isViewOnce: Boolean(a['view-once']), sendMediaAsSticker: name === 'send-sticker', stickerName: a['sticker-name'], stickerAuthor: a['sticker-author'] };
    if ([a.document, a.voice, a.gif, name === 'send-sticker'].filter(Boolean).length > 1) v.fail('Choose one media mode: document, voice, gif or sticker.');
    if (to.endsWith('@newsletter') && (a.document || a['view-once'])) v.fail('Channels do not support documents or view-once messages.');
    return { to, file: v.existingFile(a._[1]), sendOptions: options };
  }, async (c, a) => sent(await c.client.sendMessage(a.to, c.sdk.MessageMedia.fromFilePath(a.file), a.sendOptions), a.to));
}

commands['send-contact'] = define('CHAT CONTACT...', { mutates: true }, a => {
  const to = v.chat(a._[0]);
  if (to.endsWith('@newsletter')) v.fail('Channels do not support contact cards.');
  return { to, people: a._.slice(1).map(v.person) };
}, async (c, a) => {
  const contacts = await Promise.all(a.people.map(id => entity(c, 'contact', id)));
  return sent(await c.client.sendMessage(a.to, contacts.length === 1 ? contacts[0] : contacts, { sendSeen: false, waitUntilMsgSent: true }), a.to);
});

commands['send-location'] = define('CHAT LATITUDE LONGITUDE', { values: ['name', 'address', 'url'], mutates: true }, a => {
  const to = v.chat(a._[0]);
  if (to.endsWith('@newsletter')) v.fail('Channels do not support location messages.');
  if (a.url && !/^https?:\/\//.test(a.url)) v.fail('--url must use http or https.');
  return { to, coordinates: v.coordinates(a._[1], a._[2]) };
}, async (c, a) => sent(await c.client.sendMessage(a.to, new c.sdk.Location(...a.coordinates, { name: a.name, address: a.address, url: a.url }), { sendSeen: false, waitUntilMsgSent: true }), a.to));

commands.reply = define('MESSAGE_ID [TEXT]', { values: sendValues, mutates: true }, a => ({ id: v.messageId(a._[0]), content: v.body(a, a._[1]), sendOptions: sendOptions(a) }), async (c, a) => {
  const message = await entity(c, 'message', a.id);
  return sent(await message.reply(a.content, undefined, a.sendOptions), message.fromMe ? message.to : message.from);
});
commands.react = define('MESSAGE_ID EMOJI', { mutates: true }, a => ({ id: v.messageId(a._[0]), emoji: v.text(a._[1], 'Emoji', true) }), async (c, a) => v.mutationResult(await (await entity(c, 'message', a.id)).react(a.emoji)));
commands.download = define('MESSAGE_ID OUTPUT', {}, a => ({ id: v.messageId(a._[0]), output: path.resolve(v.text(a._[1], 'Output path')) }), async (c, a) => saveMedia(await entity(c, 'message', a.id), a.output));

commands.chats = define('', {}, () => ({}), async (c, a) => v.collection('chats', (await c.client.getChats()).sort((x, y) => (y.timestamp || 0) - (x.timestamp || 0)).slice(0, a.limit), v.chatView));
commands.messages = define('CHAT', {}, a => ({ chatId: v.chat(a._[0]) }), async (c, a) => v.collection('messages', await (await entity(c, 'chat', a.chatId)).fetchMessages({ limit: a.limit }), v.messageView, { chatId: a.chatId }));
commands.search = define('QUERY', { values: ['chat', 'page'] }, a => ({ query: v.text(a._[0], 'Query'), chatId: a.chat ? v.chat(a.chat) : undefined, page: a.page ? v.integer(a.page, 'Page', 1, 100000) : 1 }), async (c, a) => v.collection('messages', (await c.client.searchMessages(a.query, { limit: a.limit, page: a.page, chatId: a.chatId })).slice(0, a.limit), m => ({ ...v.messageView(m), chatId: m.fromMe ? m.to : m.from }), { query: a.query }));
commands.contacts = define('', {}, () => ({}), async c => v.collection('contacts', (await c.client.getContacts()).filter(x => x.isMyContact && !x.isGroup), v.contactView));
commands.contact = define('CONTACT', {}, a => ({ id: v.person(a._[0]) }), async (c, a) => {
  const contact = await entity(c, 'contact', a.id);
  return { success: true, contact: { ...v.contactView(contact), about: await contact.getAbout(), profilePicUrl: await contact.getProfilePicUrl(), commonGroups: (await contact.getCommonGroups()).map(v.id) } };
});
commands['profile-picture'] = define('CONTACT_OR_GROUP', {}, a => ({ id: v.chat(a._[0]) }), async (c, a) => ({ success: true, id: a.id, url: await c.client.getProfilePicUrl(a.id) || null }));
commands['set-status'] = define('[TEXT]', { values: ['message-file'], mutates: true }, a => ({ content: v.body(a, a._[0], 'Status') }), async (c, a) => v.mutationResult(await c.client.setStatus(a.content)));
commands.blocked = define('', {}, () => ({}), async c => v.collection('contacts', await c.client.getBlockedContacts(), v.contactView));
for (const name of ['block', 'unblock']) commands[name] = define('CONTACT', { mutates: true }, a => ({ id: v.person(a._[0]) }), async (c, a) => v.mutationResult(await (await entity(c, 'contact', a.id))[name]()));
for (const name of ['mute', 'unmute']) commands[name] = define('CHAT', { values: name === 'mute' ? ['until'] : [], mutates: true }, a => {
  const until = a.until ? new Date(a.until) : undefined;
  if (until && (!Number.isFinite(until.getTime()) || until.getTime() <= Date.now())) v.fail('--until must be a future ISO date/time.');
  const id = v.chat(a._[0]);
  if (id.endsWith('@newsletter') && until) v.fail('Channel mute does not support an expiry date.');
  return { id, until };
}, async (c, a) => v.mutationResult(await (await entity(c, 'chat', a.id))[name](...(name === 'mute' ? [a.until] : []))));

commands.poll = define('CHAT QUESTION OPTION...', { flags: ['multiple'], mutates: true }, a => {
  const to = v.chat(a._[0]);
  const choices = a._.slice(2).map(s => v.text(s, 'Poll option').trim());
  if (choices.length < 2 || choices.length > 12 || new Set(choices).size !== choices.length) v.fail('Polls need 2–12 distinct, nonempty options.');
  return { to, question: v.text(a._[1], 'Question'), choices };
}, async (c, a) => sent(await c.client.sendMessage(a.to, new c.sdk.Poll(a.question, a.choices, { allowMultipleAnswers: Boolean(a.multiple) }), { sendSeen: false, waitUntilMsgSent: true }), a.to));
commands.vote = define('MESSAGE_ID [OPTION...]', { mutates: true }, a => ({ id: v.messageId(a._[0]), choices: a._.slice(1) }), async (c, a) => {
  const message = await entity(c, 'message', a.id);
  if (message.type !== 'poll_creation') v.fail('The target message is not a poll.');
  const names = (message.pollOptions || []).map(o => typeof o === 'string' ? o : o.name);
  if (a.choices.some(n => !names.includes(n)) || new Set(a.choices).size !== a.choices.length) v.fail('Use exact, distinct option names from the poll.');
  if (!message.allowMultipleAnswers && a.choices.length > 1) v.fail('This poll only permits one choice.');
  return v.mutationResult(await message.vote(a.choices));
});
commands['poll-votes'] = define('MESSAGE_ID', {}, a => ({ id: v.messageId(a._[0]) }), async (c, a) => v.collection('votes', await (await entity(c, 'message', a.id)).getPollVotes(), v.voteView));

commands.listen = define('', { values: ['seconds', 'chat', 'download-dir'], flags: ['include-self'] }, a => ({ seconds: a.seconds === undefined ? 60 : v.integer(a.seconds, 'Seconds', 1, 86400), chatId: a.chat ? v.chat(a.chat) : undefined, downloadDir: a['download-dir'] ? path.resolve(a['download-dir']) : undefined }), async (c, a) => {
  let count = 0;
  let pending = Promise.resolve();
  const matches = message => !a.chatId || (message.fromMe ? message.to : message.from) === a.chatId;
  const onMessage = message => {
    if (!matches(message)) return;
    pending = pending.then(async () => {
      if (c.signal.aborted) return;
      const data = { event: 'message', session: a.session, message: v.messageView(message) };
      if (a.downloadDir && message.hasMedia) {
        try { data.media = await saveMedia(message, a.downloadDir, true); }
        catch (error) { data.media = { error: true, message: error.message }; }
      }
      if (!c.signal.aborted) { c.emit(data); count++; }
    }).catch(cause => { if (!c.signal.aborted) c.emit({ event: 'error', message: cause.message }); });
  };
  const onVote = vote => { if (vote.parentMessage && matches(vote.parentMessage)) c.emit({ event: 'vote', session: a.session, vote: v.voteView(vote) }); };
  const event = a['include-self'] ? 'message_create' : 'message';
  c.client.on(event, onMessage);
  c.client.on('vote_update', onVote);
  try {
    c.emit({ event: 'listening', session: a.session, seconds: a.seconds });
    await new Promise((resolve, reject) => {
      const finish = () => { clearTimeout(timer); c.signal.removeEventListener('abort', abort); resolve(); };
      const abort = () => { clearTimeout(timer); c.signal.removeEventListener('abort', abort); reject(c.signal.reason); };
      const timer = setTimeout(finish, c.listenMs ?? a.seconds * 1000);
      c.signal.addEventListener('abort', abort, { once: true });
      if (c.signal.aborted) abort();
    });
    await pending;
    return { success: true, event: 'complete', session: a.session, count };
  } finally {
    c.client.off(event, onMessage);
    c.client.off('vote_update', onVote);
  }
});

module.exports = commands;
