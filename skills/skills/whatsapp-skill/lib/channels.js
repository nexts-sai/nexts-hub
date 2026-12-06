'use strict';

const v = require('./values');
const { define, entity, sendValues, sendOptions, sent } = require('./command');
const commands = {};
const channelArg = a => ({ id: v.channel(a._[0]) });

commands.channels = define('', {}, () => ({}), async c => v.collection('channels', await c.client.getChannels(), v.channelView));
commands['channel-search'] = define('[QUERY]', { values: ['countries', 'view'], flags: ['skip-subscribed'] }, a => {
  const countries = a.countries ? a.countries.split(',').map(s => s.trim().toUpperCase()) : [];
  if (countries.some(s => !/^[A-Z]{2}$/.test(s))) v.fail('--countries needs comma-separated two-letter country codes.');
  return { query: a._[0] || '', countries, view: a.view === undefined ? 0 : v.integer(a.view, 'View', 0, 3) };
}, async (c, a) => v.collection('channels', await c.client.searchChannels({ searchText: a.query, countryCodes: a.countries, view: a.view, limit: a.limit, skipSubscribedNewsletters: Boolean(a['skip-subscribed']) }), v.channelView));
commands['channel-info'] = define('CHANNEL', {}, channelArg, async (c, a) => ({ success: true, channel: v.channelView(await entity(c, 'channel', a.id)) }));
commands['channel-invite-info'] = define('INVITE', {}, a => ({ code: v.invite(a._[0], 'channel') }), async (c, a) => {
  const channel = await c.client.getChannelByInviteCode(a.code);
  if (!channel) v.fail('Channel invite not found.', 'NOT_FOUND');
  return { success: true, channel: v.channelView(channel) };
});
commands['channel-create'] = define('TITLE', { values: ['description', 'picture'], mutates: true }, a => ({ title: v.text(a._[0], 'Title'), picture: a.picture ? v.existingFile(a.picture) : undefined }), async (c, a) => v.mutationResult(await c.client.createChannel(a.title, { description: a.description, picture: a.picture ? c.sdk.MessageMedia.fromFilePath(a.picture) : undefined })));
for (const [name, method] of Object.entries({ 'channel-follow': 'subscribeToChannel', 'channel-unfollow': 'unsubscribeFromChannel', 'channel-delete': 'deleteChannel' })) {
  commands[name] = define('CHANNEL', { mutates: true }, channelArg, async (c, a) => v.mutationResult(await c.client[method](a.id)));
}
commands['channel-send'] = define('CHANNEL [TEXT]', { values: sendValues, mutates: true }, a => ({ ...channelArg(a), content: v.body(a, a._[1]), sendOptions: sendOptions(a) }), async (c, a) => sent(await c.client.sendMessage(a.id, a.content, a.sendOptions), a.id));
commands['channel-messages'] = define('CHANNEL', {}, channelArg, async (c, a) => v.collection('messages', await (await entity(c, 'channel', a.id)).fetchMessages({ limit: a.limit }), v.messageView, { chatId: a.id }));
commands['channel-subscribers'] = define('CHANNEL', {}, channelArg, async (c, a) => v.collection('subscribers', await (await entity(c, 'channel', a.id)).getSubscribers(a.limit), s => ({ role: s.role, contact: v.contactView(s.contact) })));
commands['channel-set'] = define('CHANNEL FIELD VALUE', { mutates: true }, a => {
  const field = v.choice(a._[1], ['subject', 'description', 'reactions'], 'Field');
  const value = field === 'reactions' ? v.integer(a._[2], 'Reactions', 0, 2) : v.text(a._[2], 'Value', field === 'description');
  return { ...channelArg(a), field, value };
}, async (c, a) => v.mutationResult(await (await entity(c, 'channel', a.id))[{ subject: 'setSubject', description: 'setDescription', reactions: 'setReactionSetting' }[a.field]](a.value)));
commands['channel-picture'] = define('CHANNEL FILE', { mutates: true }, a => ({ ...channelArg(a), file: v.existingFile(a._[1]) }), async (c, a) => v.mutationResult(await (await entity(c, 'channel', a.id)).setProfilePicture(c.sdk.MessageMedia.fromFilePath(a.file))));
commands['channel-seen'] = define('CHANNEL', { mutates: true }, channelArg, async (c, a) => v.mutationResult(await (await entity(c, 'channel', a.id)).sendSeen()));
commands['channel-admin-invite'] = define('CHANNEL CONTACT', { values: ['comment'], mutates: true }, a => ({ ...channelArg(a), person: v.person(a._[1]) }), async (c, a) => v.mutationResult(await c.client.sendChannelAdminInvite(a.person, a.id, { comment: a.comment })));
commands['channel-admin-accept'] = define('CHANNEL', { mutates: true }, channelArg, async (c, a) => v.mutationResult(await c.client.acceptChannelAdminInvite(a.id)));
for (const [name, method] of Object.entries({ 'channel-admin-revoke': 'revokeChannelAdminInvite', 'channel-admin-demote': 'demoteChannelAdmin' })) {
  commands[name] = define('CHANNEL CONTACT', { mutates: true }, a => ({ ...channelArg(a), person: v.person(a._[1]) }), async (c, a) => v.mutationResult(await c.client[method](a.id, a.person)));
}
commands['channel-transfer'] = define('CHANNEL NEW_OWNER', { flags: ['dismiss-self'], mutates: true }, a => ({ ...channelArg(a), person: v.person(a._[1]) }), async (c, a) => v.mutationResult(await c.client.transferChannelOwnership(a.id, a.person, { shouldDismissSelfAsAdmin: Boolean(a['dismiss-self']) })));

module.exports = commands;
