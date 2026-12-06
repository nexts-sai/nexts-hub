'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('../lib/runtime');
const { fixture, PHONE, OTHER, GROUP, CHANNEL } = require('./fixture');

test('group discovery, membership and invitations round-trip normalized IDs', async t => {
  const f = fixture(t);
  assert.equal((await run(['groups'], f.context)).groups[0].participantCount, 1);
  assert.equal((await run(['group-info', GROUP], f.context)).group.participants[0].isAdmin, true);
  const created = await run(['group-create', 'Project', PHONE, OTHER], f.context);
  assert.equal(created.result.gid._serialized, GROUP);
  assert.deepEqual(f.calls.find(x => x[0] === 'createGroup').slice(1), ['Project', [PHONE, OTHER], { autoSendInviteV4: false }]);
  const link = await run(['group-invite', GROUP], f.context);
  await run(['group-invite-info', link.url], f.context);
  await run(['group-join', link.url], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'acceptInvite'), ['acceptInvite', 'ExampleInvite']);
  await run(['group-revoke-invite', GROUP], f.context);
  await run(['group-leave', GROUP], f.context);
  assert.equal(f.calls.some(x => x[0] === 'group.revokeInvite'), true);
  assert.equal(f.calls.some(x => x[0] === 'group.leave'), true);
});

test('group membership changes send only the selected people and do not send implicit invitations', async t => {
  const f = fixture(t);
  await run(['group-add', GROUP, PHONE, OTHER], f.context);
  const call = f.calls.find(x => x[0] === 'group.addParticipants');
  assert.deepEqual(call.slice(1), [[PHONE, OTHER], { autoSendInviteV4: false }]);
  await run(['group-add', GROUP, OTHER, '--invite'], f.context);
  assert.equal(f.calls.filter(x => x[0] === 'group.addParticipants').at(-1)[2].autoSendInviteV4, true);
  for (const [command, method] of [['group-remove', 'removeParticipants'], ['group-promote', 'promoteParticipants'], ['group-demote', 'demoteParticipants']]) {
    await run([command, GROUP, OTHER], f.context);
    assert.deepEqual(f.calls.find(x => x[0] === `group.${method}`).slice(1), [[OTHER]]);
  }
  f.group.addParticipants = async () => ({ [PHONE]: { code: 200 }, [OTHER]: { code: 403 } });
  const partial = await run(['group-add', GROUP, PHONE, OTHER], f.context);
  assert.equal(partial.success, false);
  assert.equal(partial.result[PHONE].code, 200);
  assert.equal(partial.result[OTHER].code, 403);
  f.client.createGroup = async () => ({ gid: { _serialized: GROUP }, participants: { [OTHER]: { statusCode: 403 } } });
  assert.equal((await run(['group-create', 'Partial group', OTHER], f.context)).success, false);
});

test('group settings preserve modes, handle permission denial and target specific requests', async t => {
  const f = fixture(t);
  await run(['group-subject', GROUP, 'New title'], f.context);
  await run(['group-description', GROUP, ''], f.context);
  await run(['group-settings', GROUP, 'messages', 'admins'], f.context);
  await run(['group-settings', GROUP, 'info', 'all'], f.context);
  await run(['group-settings', GROUP, 'add-members', 'admins'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'group.setSubject').slice(1), ['New title']);
  assert.deepEqual(f.calls.find(x => x[0] === 'group.setDescription').slice(1), ['']);
  assert.deepEqual(f.calls.find(x => x[0] === 'group.setMessagesAdminsOnly').slice(1), [true]);
  assert.deepEqual(f.calls.find(x => x[0] === 'group.setInfoAdminsOnly').slice(1), [false]);
  assert.deepEqual(f.calls.find(x => x[0] === 'group.setAddMembersAdminsOnly').slice(1), [true]);
  await run(['group-picture', GROUP, f.media], f.context);
  await run(['group-delete-picture', GROUP], f.context);
  assert.equal(f.calls.find(x => x[0] === 'group.setPicture')[1].file, f.media);
  assert.equal((await run(['group-requests', GROUP], f.context)).count, 1);
  await run(['group-approve', GROUP, OTHER], f.context);
  await run(['group-reject', GROUP, OTHER], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'group.approveGroupMembershipRequests')[1], { requesterIds: [OTHER] });
  assert.deepEqual(f.calls.find(x => x[0] === 'group.rejectGroupMembershipRequests')[1], { requesterIds: [OTHER] });
  f.group.setSubject = async () => false;
  await assert.rejects(run(['group-subject', GROUP, 'Denied'], f.context), { code: 'OPERATION_REJECTED' });
});

test('channels can be discovered by search or invitation, followed, read and published to', async t => {
  const f = fixture(t);
  assert.equal((await run(['channels'], f.context)).channels[0].id, CHANNEL);
  await run(['channel-search', 'News', '--countries', 'us,gb', '--view', '2', '--limit', '5', '--skip-subscribed'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'searchChannels')[1], { searchText: 'News', countryCodes: ['US', 'GB'], view: 2, limit: 5, skipSubscribedNewsletters: true });
  assert.equal((await run(['channel-info', CHANNEL], f.context)).channel.description, 'A channel');
  await run(['channel-invite-info', 'https://whatsapp.com/channel/Example'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'getChannelByInviteCode').slice(1), ['Example']);
  await run(['channel-follow', CHANNEL], f.context);
  await run(['channel-unfollow', CHANNEL], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'subscribeToChannel').slice(1), [CHANNEL]);
  assert.deepEqual(f.calls.find(x => x[0] === 'unsubscribeFromChannel').slice(1), [CHANNEL]);
  await run(['channel-send', CHANNEL.replace('@newsletter', ''), 'News'], f.context);
  assert.equal(f.calls.find(x => x[0] === 'sendMessage')[1], CHANNEL);
  assert.equal((await run(['channel-messages', CHANNEL], f.context)).count, 1);
  assert.equal((await run(['channel-subscribers', CHANNEL], f.context)).subscribers[0].contact.id, PHONE);
  await run(['mute', CHANNEL], f.context);
  await run(['unmute', CHANNEL], f.context);
  await run(['channel-seen', CHANNEL], f.context);
  for (const method of ['mute', 'unmute', 'sendSeen']) assert.equal(f.calls.some(x => x[0] === `channel.${method}`), true);
});

test('channel creation, metadata and permissions handle typed pictures and platform errors', async t => {
  const f = fixture(t);
  const created = await run(['channel-create', 'News', '--description', 'Description', '--picture', f.media], f.context);
  assert.equal(created.result.nid._serialized, CHANNEL);
  assert.equal(f.calls.find(x => x[0] === 'createChannel')[2].picture.file, f.media);
  await run(['channel-set', CHANNEL, 'subject', 'Title'], f.context);
  await run(['channel-set', CHANNEL, 'description', ''], f.context);
  await run(['channel-set', CHANNEL, 'reactions', '0'], f.context);
  await run(['channel-picture', CHANNEL, f.media], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'channel.setReactionSetting').slice(1), [0]);
  assert.equal(f.calls.find(x => x[0] === 'channel.setProfilePicture')[1].file, f.media);
  await run(['channel-delete', CHANNEL], f.context);
  f.client.createChannel = async () => 'CreateChannelError: Not enabled';
  await assert.rejects(run(['channel-create', 'Denied'], f.context), { code: 'OPERATION_REJECTED' });
});

test('channel admin invite argument order, acceptance, revocation, demotion and ownership transfer', async t => {
  const f = fixture(t);
  await run(['channel-admin-invite', CHANNEL, OTHER, '--comment', 'Please join'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'sendChannelAdminInvite').slice(1), [OTHER, CHANNEL, { comment: 'Please join' }]);
  await run(['channel-admin-accept', CHANNEL], f.context);
  await run(['channel-admin-revoke', CHANNEL, OTHER], f.context);
  await run(['channel-admin-demote', CHANNEL, OTHER], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'acceptChannelAdminInvite').slice(1), [CHANNEL]);
  assert.deepEqual(f.calls.find(x => x[0] === 'revokeChannelAdminInvite').slice(1), [CHANNEL, OTHER]);
  assert.deepEqual(f.calls.find(x => x[0] === 'demoteChannelAdmin').slice(1), [CHANNEL, OTHER]);
  await run(['channel-transfer', CHANNEL, OTHER, '--dismiss-self'], f.context);
  assert.deepEqual(f.calls.find(x => x[0] === 'transferChannelOwnership').slice(1), [CHANNEL, OTHER, { shouldDismissSelfAsAdmin: true }]);
});
