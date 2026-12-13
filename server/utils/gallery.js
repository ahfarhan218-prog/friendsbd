// Gallery rules (2026-12-14, user-approved preview):
// - Only PUBLIC photos appear in the gallery / uploader list. Legacy
//   photos with no privacy field count as public (they were always
//   shown publicly in Highlights).
// - Download: owner always; otherwise the photo must be public AND the
//   uploader must be in the downloader's friend list. FriendsBD's
//   friend list is the `following` list (Friends page: friends = users
//   I follow), so the check is uploader ∈ viewer.following.
// - Profile-picture uploads auto-post as kind 'profile', public.
const PRIVACY_VALUES = ['public', 'friends', 'private'];
const KIND_VALUES = ['gallery', 'profile'];

function normalizePrivacy(v) {
  return PRIVACY_VALUES.includes(v) ? v : 'public';
}
function normalizeKind(v) {
  return KIND_VALUES.includes(v) ? v : 'gallery';
}
function isPublic(photo) {
  return !!photo && (!photo.privacy || photo.privacy === 'public');
}
// Mongo filter matching isPublic() for stored docs.
const PUBLIC_FILTER = { $or: [{ privacy: 'public' }, { privacy: { $exists: false } }, { privacy: null }] };

function canDownload(photo, viewerId, viewerFollowing) {
  if (!photo || !viewerId) return false;
  if (photo.uploadedBy === viewerId) return true;
  if (!isPublic(photo)) return false;
  return Array.isArray(viewerFollowing) && viewerFollowing.includes(photo.uploadedBy);
}

function canView(photo, viewerId) {
  if (!photo) return false;
  if (isPublic(photo)) return true;
  return !!viewerId && photo.uploadedBy === viewerId;
}

// Uploader list from public photos only: [{ userId, count }] desc.
function uploaderCounts(photos) {
  const counts = new Map();
  for (const p of photos || []) {
    if (!isPublic(p) || !p.uploadedBy) continue;
    counts.set(p.uploadedBy, (counts.get(p.uploadedBy) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([userId, count]) => ({ userId, count }))
    .sort((a, b) => b.count - a.count);
}

module.exports = {
  PRIVACY_VALUES, KIND_VALUES, normalizePrivacy, normalizeKind,
  isPublic, PUBLIC_FILTER, canDownload, canView, uploaderCounts,
};
