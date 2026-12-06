'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { clientOptions } = require('../lib/runtime');
const { fixture, GROUP } = require('./fixture');

const dependencyRequire = process.env.WHATSAPP_TEST_PACKAGE_ROOT
  ? createRequire(path.resolve(process.env.WHATSAPP_TEST_PACKAGE_ROOT, 'package.json'))
  : require;
let sdk;
try { sdk = dependencyRequire('whatsapp-web.js'); } catch { /* npm ci enables the installed-SDK test. */ }

test('installed SDK supports the actual command API and typed media, location, poll and auth payloads', { skip: !sdk && 'Run npm ci to enable installed dependency validation.' }, t => {
  const f = fixture(t);
  const methods = {
    Client: ['initialize', 'destroy', 'logout', 'sendMessage', 'getChats', 'getContacts', 'getChatById', 'getContactById', 'getMessageById', 'searchMessages', 'getProfilePicUrl', 'getBlockedContacts', 'setStatus', 'createGroup', 'acceptInvite', 'getInviteInfo', 'getChannels', 'searchChannels', 'getChannelByInviteCode', 'createChannel', 'subscribeToChannel', 'unsubscribeFromChannel', 'deleteChannel', 'sendChannelAdminInvite', 'acceptChannelAdminInvite', 'revokeChannelAdminInvite', 'demoteChannelAdmin', 'transferChannelOwnership'],
    Message: ['reply', 'react', 'downloadMedia', 'vote', 'getPollVotes'],
    Chat: ['mute', 'unmute', 'fetchMessages'],
    Contact: ['getAbout', 'getProfilePicUrl', 'getCommonGroups', 'block', 'unblock'],
    GroupChat: ['getInviteCode', 'revokeInvite', 'leave', 'setSubject', 'setDescription', 'setAddMembersAdminsOnly', 'setMessagesAdminsOnly', 'setInfoAdminsOnly', 'addParticipants', 'removeParticipants', 'promoteParticipants', 'demoteParticipants', 'setPicture', 'deletePicture', 'getGroupMembershipRequests', 'approveGroupMembershipRequests', 'rejectGroupMembershipRequests'],
    Channel: ['fetchMessages', 'getSubscribers', 'setSubject', 'setDescription', 'setReactionSetting', 'setProfilePicture', 'mute', 'unmute', 'sendSeen'],
  };
  for (const [type, names] of Object.entries(methods)) for (const name of names) assert.equal(typeof sdk[type].prototype[name], 'function', `${type}.${name}`);
  const media = sdk.MessageMedia.fromFilePath(f.media);
  assert.equal(media.mimetype, 'image/png');
  assert.equal(Buffer.from(media.data, 'base64').toString(), 'example media');
  const location = new sdk.Location(31.2, 121.4, { name: 'Place', address: 'Address' });
  assert.equal(location.description, 'Place\nAddress');
  const poll = new sdk.Poll('Question', ['Yes', 'No'], { allowMultipleAnswers: true });
  assert.deepEqual(poll.pollOptions, [{ name: 'Yes', localId: 0 }, { name: 'No', localId: 1 }]);
  assert.equal(poll.options.allowMultipleAnswers, true);
  const options = clientOptions(sdk, { session: 'work', timeout: 60 }, f.paths, { PUPPETEER_EXECUTABLE_PATH: f.media });
  const client = new sdk.Client(options);
  assert.equal(client.authStrategy.clientId, 'work');
  assert.equal(client.authStrategy.dataPath, path.resolve(f.paths.sessions));
  assert.equal(client.options.puppeteer.executablePath, f.media);
  assert.equal(client.options.takeoverOnConflict, false);
  assert.equal(sdk.MessageTypes.POLL_CREATION, 'poll_creation');
  const group = Object.create(sdk.GroupChat.prototype);
  Object.defineProperty(group, 'client', { value: { pupPage: { evaluate: async (_fn, ...args) => { assert.equal(args[0], GROUP); assert.equal(args[1], true); return true; } } } });
  group.id = { _serialized: GROUP };
  group.groupMetadata = {};
  return group.setMessagesAdminsOnly(true).then(value => assert.equal(value, true));
});
