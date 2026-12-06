'use strict';

const v = require('./values');
const { define, entity } = require('./command');
const commands = {};
const groupArg = a => ({ id: v.group(a._[0]) });

commands.groups = define('', {}, () => ({}), async c => v.collection('groups', (await c.client.getChats()).filter(g => g.isGroup), g => ({ ...v.chatView(g), participantCount: g.participants?.length })));
commands['group-info'] = define('GROUP', {}, groupArg, async (c, a) => {
  const group = await entity(c, 'group', a.id);
  return { success: true, group: { ...v.chatView(group), description: group.description, owner: v.id(group.owner), createdAt: group.createdAt, participants: group.participants?.map(p => ({ id: v.id(p.id), isAdmin: p.isAdmin, isSuperAdmin: p.isSuperAdmin })) } };
});
commands['group-create'] = define('TITLE [CONTACT...]', { mutates: true }, a => ({ title: v.text(a._[0], 'Title'), participants: a._.slice(1).map(v.person) }), async (c, a) => v.mutationResult(await c.client.createGroup(a.title, a.participants, { autoSendInviteV4: false })));
commands['group-join'] = define('INVITE', { mutates: true }, a => ({ code: v.invite(a._[0]) }), async (c, a) => ({ ...v.mutationResult(await c.client.acceptInvite(a.code)) }));
commands['group-invite-info'] = define('INVITE', {}, a => ({ code: v.invite(a._[0]) }), async (c, a) => ({ success: true, info: await c.client.getInviteInfo(a.code) }));
commands['group-invite'] = define('GROUP', {}, groupArg, async (c, a) => {
  const code = await (await entity(c, 'group', a.id)).getInviteCode();
  return { success: true, groupId: a.id, code, url: `https://chat.whatsapp.com/${code}` };
});
commands['group-revoke-invite'] = define('GROUP', { mutates: true }, groupArg, async (c, a) => v.mutationResult(await (await entity(c, 'group', a.id)).revokeInvite()));
commands['group-leave'] = define('GROUP', { mutates: true }, groupArg, async (c, a) => v.mutationResult(await (await entity(c, 'group', a.id)).leave()));

for (const [name, method] of Object.entries({ 'group-subject': 'setSubject', 'group-description': 'setDescription' })) {
  commands[name] = define('GROUP TEXT', { mutates: true }, a => ({ ...groupArg(a), text: v.text(a._[1], 'Text', name === 'group-description') }), async (c, a) => v.mutationResult(await (await entity(c, 'group', a.id))[method](a.text)));
}
commands['group-settings'] = define('GROUP SETTING MODE', { mutates: true }, a => ({ ...groupArg(a), setting: v.choice(a._[1], ['messages', 'info', 'add-members'], 'Setting'), adminsOnly: v.choice(a._[2], ['admins', 'all'], 'Mode') === 'admins' }), async (c, a) => {
  const method = { messages: 'setMessagesAdminsOnly', info: 'setInfoAdminsOnly', 'add-members': 'setAddMembersAdminsOnly' }[a.setting];
  return v.mutationResult(await (await entity(c, 'group', a.id))[method](a.adminsOnly));
});
for (const [name, method] of Object.entries({ 'group-add': 'addParticipants', 'group-remove': 'removeParticipants', 'group-promote': 'promoteParticipants', 'group-demote': 'demoteParticipants' })) {
  commands[name] = define('GROUP CONTACT...', { flags: name === 'group-add' ? ['invite'] : [], mutates: true }, a => ({ ...groupArg(a), people: a._.slice(1).map(v.person) }), async (c, a) => {
    const group = await entity(c, 'group', a.id);
    const options = name === 'group-add' ? [{ autoSendInviteV4: Boolean(a.invite) }] : [];
    return v.mutationResult(await group[method](a.people, ...options));
  });
}
commands['group-picture'] = define('GROUP FILE', { mutates: true }, a => ({ ...groupArg(a), file: v.existingFile(a._[1]) }), async (c, a) => v.mutationResult(await (await entity(c, 'group', a.id)).setPicture(c.sdk.MessageMedia.fromFilePath(a.file))));
commands['group-delete-picture'] = define('GROUP', { mutates: true }, groupArg, async (c, a) => v.mutationResult(await (await entity(c, 'group', a.id)).deletePicture()));
commands['group-requests'] = define('GROUP', {}, groupArg, async (c, a) => v.collection('requests', await (await entity(c, 'group', a.id)).getGroupMembershipRequests()));
for (const [name, method] of Object.entries({ 'group-approve': 'approveGroupMembershipRequests', 'group-reject': 'rejectGroupMembershipRequests' })) {
  commands[name] = define('GROUP CONTACT...', { mutates: true }, a => ({ ...groupArg(a), people: a._.slice(1).map(v.person) }), async (c, a) => v.mutationResult(await (await entity(c, 'group', a.id))[method]({ requesterIds: a.people })));
}

module.exports = commands;
