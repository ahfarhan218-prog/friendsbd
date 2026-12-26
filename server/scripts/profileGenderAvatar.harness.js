// Profile gender/default-avatar/upload harness (2026-12-26).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name); } };

const def = read('utils/defaultAvatar.ts');
ok('male default fixed', def.includes("male: '/avatars/default-male.svg'"));
ok('female default fixed', def.includes("female: '/avatars/default-female.svg'"));
ok('neutral default', def.includes("unknown: '/avatars/default-neutral.svg'"));
ok('picsum placeholder treated missing', def.includes('picsum'));
ok('female rose theme', def.includes('#db2777'));
ok('male navy theme', def.includes('#1e3a8a'));
for (const f of ['public/avatars/default-male.svg','public/avatars/default-female.svg','public/avatars/default-neutral.svg'])
  ok('asset '+f, fs.existsSync(path.join(root,f)));
const femaleAvatar = read('public/avatars/default-female.svg');
ok('female avatar rose purple gradients', femaleAvatar.includes('id="hijab"') && femaleAvatar.includes('#e11d63') && femaleAvatar.includes('#7e22ce'));
ok('female avatar flower sparkle accents', femaleAvatar.includes('flower accent') && femaleAvatar.includes('sparkles'));
ok('female avatar no visible text', !/<text\b/i.test(femaleAvatar));

const avatar = read('components/Avatar.tsx');
ok('avatar no hash palette', !avatar.includes('PALETTE') && !avatar.includes('colorFor'));
ok('avatar gender prop', avatar.includes('gender'));
ok('avatar default fallback', avatar.includes('defaultAvatarUrl(gender)'));

const imgbb = read('utils/imgbb.ts');
ok('imgbb only profile upload', imgbb.includes('uploadProfilePicToImgBB'));
ok('missing key friendly', imgbb.includes('VITE_IMGBB_API_KEY'));
ok('profile upload no backend fallback', !/uploadProfilePicToImgBB[\s\S]*uploadToBackend/.test(imgbb.split('uploadProfilePicToImgBB')[1] || ''));

const up = read('components/ProfileAvatarUpload.tsx');
ok('crop drag', up.includes('onPointerMove'));
ok('zoom', up.includes('type="range"'));
ok('512 webp', up.includes('renderBlob(512)') && up.includes('image/webp'));
ok('128 thumb', up.includes('renderBlob(128)'));
ok('progress', up.includes('onprogress') || up.includes('progress'));
ok('remove option', up.includes('Remove Current Photo'));
ok('cancel close', up.includes('onClose'));

for (const p of ['pages/Profile.tsx','pages/UserProfile.tsx']) {
  const s = read(p);
  ok(p+' modal', s.includes('ProfileAvatarUpload'));
  ok(p+' gender avatar', s.includes('gender={profile.gender}'));
  ok(p+' gender theme', s.includes('profileGenderTheme(profile.gender)'));
  ok(p+' no direct file upload', !s.includes('handleAvatarUpload'));
  ok(p+' remove clears', s.includes("avatar: '', avatarThumb: ''"));
}
const settings = read('pages/Settings.tsx');
ok('settings no avatar url field', !settings.includes('Avatar URL'));
ok('settings points to profile', settings.includes('Change profile picture from your Profile'));

const users = read('server/routes/users.js');
ok('server avatarThumb allowed', users.includes("'avatarThumb'"));
ok('gallery auto-post kept', users.includes("kind: 'profile'"));
ok('model avatarThumb', read('server/models/User.js').includes('avatarThumb'));

// No user-avatar picsum seed fallbacks left (system icons excluded).
const scanDirs = ['pages','components'];
let picsumUser = [];
for (const d of scanDirs) for (const f of fs.readdirSync(path.join(root,d))) {
  if (!/\.tsx?$/.test(f)) continue;
  const s = read(path.join(d,f));
  for (const line of s.split('\n')) {
    if (/picsum\.photos\/seed/.test(line) && /avatar/i.test(line) && !/sys|admin|mission|clock|wave|goldcoin|quiz|host/i.test(line))
      picsumUser.push(d+'/'+f+': '+line.trim().slice(0,80));
  }
}
ok('no user picsum avatar fallback', picsumUser.length === 0);
if (picsumUser.length) console.log(picsumUser.join('\n'));

console.log(`profileGenderAvatar ${pass}/${pass+fail}`);
process.exit(fail ? 1 : 0);
