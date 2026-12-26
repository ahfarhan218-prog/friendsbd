const fs=require('fs');let n=0,f=0;const ck=(name,c)=>{n++;if(!c){f++;console.log('FAIL',name)}};
const read=p=>fs.readFileSync(p,'utf8');
const up=read('components/ProfileAvatarUpload.tsx'),av=read('utils/defaultAvatar.ts'),home=read('pages/Home.tsx'),layout=read('components/Layout.tsx'),profile=read('pages/Profile.tsx'),userProfile=read('pages/UserProfile.tsx'),cover=read('components/ProfileCoverSlideshow.tsx'),inbox=read('pages/Inbox.tsx'),apps=read('pages/Apps.tsx'),img=read('utils/imgbb.ts'),card=read('components/HomeProfileCard.tsx'),shout=read('components/ShoutCard.tsx');
// 1 WebP decode + English + Remove + no visible storage destination
ck('createImageBitmap decode',up.includes('createImageBitmap(file'));
ck('canvas normalize fallback',up.includes("canvas.toBlob(resolve, 'image/webp'")&&up.includes("canvas.toBlob(resolve, 'image/png'"));
ck('object URL fallback',up.includes('URL.createObjectURL(file)'));
ck('FileReader fallback',up.includes('readAsDataURL(file)'));
ck('explicit formats',up.includes('image/webp')&&up.includes('.webp'));
ck('clear error',up.includes('Please choose a JPG, PNG or WebP image'));
ck('dialog English',!up.includes('ImgBB-te')&&!up.includes('Drag kore')&&up.includes('Drag to position your photo'));
ck('remove from any real candidate',up.includes('avatarCandidates(currentAvatar')&&up.includes('hasPhoto &&'));
ck('profile passes candidates to dialog',profile.includes('fallbackAvatars={profile.avatarCandidates}'));
ck('userprofile passes session to dialog',userProfile.includes('viewerSession?.avatar')&&userProfile.includes('fallbackAvatars='));
ck('no visible provider in dialog',!up.includes('saved to ImgBB')&&!up.includes('Uploading to ImgBB'));
ck('generic upload errors',img.includes('Profile photo upload is not available right now')&&!img.includes('VITE_IMGBB_API_KEY.\'')&&img.includes('Network error while uploading your photo'));
// 2 avatar one source
ck('shared candidate helper',av.includes('export function avatarCandidates'));
ck('shared merge helper',av.includes('export function mergeAvatarFields'));
ck('default svg placeholder',av.includes('default-(male|female|neutral)'));
ck('home merge preserves session',home.includes('mergeAvatarFields({ ...prev, ...userData }, prev)'));
ck('home storage merge',home.includes('avatarCandidates(prev, parsed)'));
ck('home composer fallback',home.includes('fallbackSrcs={activeUser.avatarCandidates}'));
ck('home card fallback',card.includes('fallbackSrcs={user.avatarCandidates}'));
ck('reply composer fallback',shout.includes('fallbackSrcs={currentUser.avatarCandidates}'));
ck('sidebar shared Avatar',layout.includes('<Avatar src={user.avatar}')&&!layout.includes('<img src={user.avatar}'));
// 3 female rose visible
ck('cover gender strip+chip',cover.includes('Gender identity stays visible')&&cover.includes('genderTheme.coverGradient'));
ck('profile gender border wins',profile.includes('5px solid ${genderTheme.accent}'));
ck('userprofile gender border wins',userProfile.includes('5px solid ${genderTheme.accent}'));
ck('gender chip solid',profile.includes("background: genderTheme.accent, color: '#fff'"));
// 4 floating overlap
ck('coin hide thread/profile/conference/inbox',layout.includes('hideCoinAlerts')&&layout.includes('conference|inbox'));
ck('coin mobile smaller safe',layout.includes('92px + env(safe-area-inset-bottom')&&layout.includes('width: 44px'));
// 5 inbox composer
ck('inbox desktop viewport height',inbox.includes('md:h-[calc(100dvh-76px)]'));
ck('composer sticky safe',inbox.includes('sticky bottom-0 z-20')&&inbox.includes('safe-area-inset-bottom'));
// 6 apps fade + sidebar badge
ck('apps fade short opaque',apps.includes('fadeIn 0.18s')&&apps.includes('opacity: 0.92'));
ck('desktop sidebar apps badge removed',!layout.includes("!sidebarCollapsed && item.id === 'apps' && unreadMsgs"));
ck('mobile apps badge kept',layout.includes("item.id === 'apps' && unreadMsgs > 0"));
// 7 NEWS + skeleton
ck('news typo normalized',home.includes("Frirnds\\s*Bd")&&home.includes("'FriendsBD'"));
ck('news skeleton',home.includes('aria-label="Loading news"'));
ck('home skeleton',home.includes('aria-label="Loading home"'));
ck('shout skeleton',home.includes('aria-label="Loading shouts"'));
console.log(`liveCheckFixes20261226 ${n-f}/${n}`);process.exit(f?1:0);
