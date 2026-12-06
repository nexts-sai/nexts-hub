'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const PHONE = '14155551234@c.us';
const OTHER = '447911123456@c.us';
const GROUP = '120363123456789012@g.us';
const CHANNEL = '120363123456789012@newsletter';
const MID = `false_${PHONE}_ABC`;

function fixture(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexts-whatsapp-test-'));
  t.after(() => {
    if (path.dirname(path.resolve(directory)) !== path.resolve(os.tmpdir()) || !path.basename(directory).startsWith('nexts-whatsapp-test-')) throw new Error('Unexpected fixture path.');
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const calls = [], output = [], logs = [];
  const record = (name, result) => async (...args) => { calls.push([name, ...args]); return typeof result === 'function' ? result(...args) : result; };
  const info = { wid: { user: '14155551234' }, pushname: 'Example', platform: 'android' };
  const contact = { id: { _serialized: PHONE }, number: '14155551234', name: 'Example', isMyContact: true, getAbout: record('contact.getAbout', 'About'), getProfilePicUrl: record('contact.getProfilePicUrl', 'https://example.test/avatar.jpg'), getCommonGroups: record('contact.getCommonGroups', [{ _serialized: GROUP }]), block: record('contact.block', true), unblock: record('contact.unblock', true) };
  const message = {
    id: { id: 'ABC', _serialized: MID }, from: PHONE, to: OTHER, fromMe: false, body: 'Hello', type: 'chat', timestamp: 100,
    reply: record('message.reply', () => message), react: record('message.react'),
    hasMedia: true, downloadMedia: record('message.downloadMedia', { data: Buffer.from('example media').toString('base64'), mimetype: 'image/png', filename: '../../escape.exe' }),
    vote: record('message.vote'), getPollVotes: record('message.getPollVotes', () => [{ voter: PHONE, selectedOptions: [{ name: 'Yes', localId: 0 }], interractedAtTs: 123, parentMessage: message }]),
  };
  const group = { id: { _serialized: GROUP }, isGroup: true, name: 'Project', description: 'A group', owner: { _serialized: PHONE }, participants: [{ id: { _serialized: PHONE }, isAdmin: true }], unreadCount: 2, timestamp: 30 };
  const channel = { id: { _serialized: CHANNEL }, isChannel: true, name: 'News', description: 'A channel' };
  const chat = { id: { _serialized: PHONE }, name: 'Person', timestamp: 100, lastMessage: message };
  for (const [name, target] of [['group', group], ['channel', channel], ['chat', chat]]) {
    for (const method of ['mute', 'unmute', 'sendSeen', 'setSubject', 'setDescription', 'setPicture', 'deletePicture', 'setMessagesAdminsOnly', 'setInfoAdminsOnly', 'setAddMembersAdminsOnly', 'setProfilePicture', 'setReactionSetting']) target[method] = record(`${name}.${method}`, true);
    target.fetchMessages = record(`${name}.fetchMessages`, [message]);
  }
  for (const method of ['removeParticipants', 'promoteParticipants', 'demoteParticipants']) group[method] = record(`group.${method}`, { status: 200 });
  group.addParticipants = record('group.addParticipants', { [OTHER]: { code: 200, isInviteV4Sent: false } });
  group.getInviteCode = record('group.getInviteCode', 'ExampleInvite');
  group.revokeInvite = record('group.revokeInvite');
  group.leave = record('group.leave');
  group.getGroupMembershipRequests = record('group.getGroupMembershipRequests', [{ id: OTHER }]);
  for (const method of ['approveGroupMembershipRequests', 'rejectGroupMembershipRequests']) group[method] = record(`group.${method}`, [{ requesterId: OTHER }]);
  channel.getSubscribers = record('channel.getSubscribers', [{ role: 'subscriber', contact }]);
  const client = new EventEmitter();
  client.info = info;
  client.initialize = async () => { calls.push(['initialize']); if (options.initialize) return options.initialize(client); queueMicrotask(() => client.emit('ready')); };
  client.destroy = record('destroy');
  client.logout = record('logout');
  client.sendMessage = record('sendMessage', message);
  client.getChats = record('getChats', [group, chat]);
  client.getContacts = record('getContacts', [contact, { ...contact, isGroup: true }, { ...contact, isMyContact: false }]);
  client.getChatById = record('getChatById', id => id === GROUP ? group : id === CHANNEL ? channel : chat);
  client.getContactById = record('getContactById', contact);
  client.getMessageById = record('getMessageById', message);
  client.searchMessages = record('searchMessages', [message]);
  client.getProfilePicUrl = record('getProfilePicUrl', 'https://example.test/avatar.jpg');
  client.getBlockedContacts = record('getBlockedContacts', [contact]);
  client.setStatus = record('setStatus');
  client.createGroup = record('createGroup', { gid: { _serialized: GROUP }, participants: { [PHONE]: { statusCode: 200 } } });
  client.acceptInvite = record('acceptInvite', GROUP);
  client.getInviteInfo = record('getInviteInfo', { subject: 'Project' });
  client.getChannels = record('getChannels', [channel]);
  client.searchChannels = record('searchChannels', [channel]);
  client.getChannelByInviteCode = record('getChannelByInviteCode', channel);
  client.createChannel = record('createChannel', { title: 'News', nid: { _serialized: CHANNEL }, inviteLink: 'https://whatsapp.com/channel/example' });
  for (const method of ['subscribeToChannel', 'unsubscribeFromChannel', 'deleteChannel', 'sendChannelAdminInvite', 'acceptChannelAdminInvite', 'revokeChannelAdminInvite', 'demoteChannelAdmin', 'transferChannelOwnership']) client[method] = record(method, true);
  const sdk = {
    LocalAuth: class { constructor(config) { this.config = config; } },
    MessageMedia: { fromFilePath(file) { return { file, data: fs.readFileSync(file).toString('base64') }; } },
    Location: class { constructor(latitude, longitude, options) { Object.assign(this, { latitude, longitude }, options); } },
    Poll: class { constructor(question, choices, options) { Object.assign(this, { question, choices, options }); } },
  };
  const paths = { root: directory, sessions: path.join(directory, 'sessions'), cache: path.join(directory, 'cache') };
  for (const session of ['default', 'work']) fs.mkdirSync(path.join(paths.sessions, `session-${session}`), { recursive: true });
  const media = path.join(directory, 'sample.png');
  fs.writeFileSync(media, 'example media');
  const context = { paths, sdk, env: {}, createClient(config) { calls.push(['createClient', config]); return client; }, emit: data => output.push(data), log: text => logs.push(text), renderQr: qr => logs.push(`QR:${qr}`), timeoutMs: 500, cleanupMs: 100, listenMs: 10 };
  return { directory, calls, output, logs, client, contact, message, group, channel, sdk, media, context, paths };
}

module.exports = { fixture, PHONE, OTHER, GROUP, CHANNEL, MID };
