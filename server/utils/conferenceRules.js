// Conference permission rules (2026-12-14, user-final):
// - Anyone can create; creator is owner.
// - NO join/invite-accept flow. Only the creator adds members (directly).
// - Only members see a conference; non-members see nothing.
// - Admin sees ALL conferences, can edit/delete any message and
//   delete any conference.
// - Creator can rename, add/remove members, pin messages and
//   delete their own conference.
function isCreator(room, userId) {
  return !!room && room.creatorId === userId;
}
function isMember(room, userId) {
  return !!room && (room.creatorId === userId || (room.members || []).includes(userId));
}
function canSeeRoom(room, userId, admin) {
  return !!admin || isMember(room, userId);
}
function canAddMember(room, userId) {
  return isCreator(room, userId);
}
function canRemoveMember(room, userId, targetId) {
  // Creator removes members; a member may leave (remove themselves).
  // The creator can never be removed.
  if (!room || room.creatorId === targetId) return false;
  return isCreator(room, userId) || userId === targetId;
}
function canRename(room, userId) {
  return isCreator(room, userId);
}
function canDeleteRoom(room, userId, admin) {
  return isCreator(room, userId) || !!admin;
}
function canPost(room, userId, admin) {
  return canSeeRoom(room, userId, admin);
}
function canEditMessage(room, msg, userId, admin) {
  return !!msg && (msg.senderId === userId || !!admin);
}
function canDeleteMessage(room, msg, userId, admin) {
  return !!msg && (msg.senderId === userId || isCreator(room, userId) || !!admin);
}
function canPinMessage(room, userId, admin) {
  return isCreator(room, userId) || !!admin;
}
function canReact(room, userId, admin) {
  return canSeeRoom(room, userId, admin);
}

module.exports = {
  isCreator, isMember, canSeeRoom, canAddMember, canRemoveMember,
  canRename, canDeleteRoom, canPost, canEditMessage, canDeleteMessage,
  canPinMessage, canReact,
};
