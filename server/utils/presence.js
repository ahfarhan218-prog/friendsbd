// User rule 2026-12-26: Online <5 minutes after last interaction,
// Idle from 5 through 30 minutes, Offline after 30 minutes.
const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
const IDLE_WINDOW_MS = 30 * 60 * 1000;
const ONLINE_WINDOW_MS = IDLE_WINDOW_MS;
function isBotAccount(user){if(!user)return false;if(user.isBot===true)return true;if(user.id==='bot_chatgirl')return true;if(user.userId===1)return true;return typeof user.username==='string'&&user.username.toLowerCase()==='chatgirl';}
function presenceState(user,socketIds,now=Date.now()){if(!user)return'offline';if(isBotAccount(user))return'online';const raw=user.lastInteractionAt??user.lastActiveTime;const last=typeof raw==='number'?raw:Number(raw);if(!Number.isFinite(last)||last<=0)return socketIds&&socketIds.has(user.id)?'online':'offline';const age=now-last;if(age<ACTIVE_WINDOW_MS)return'online';if(age<=IDLE_WINDOW_MS)return'idle';return'offline';}
function isOnlineNow(user,socketIds,now=Date.now()){return presenceState(user,socketIds,now)==='online';}
function isPresentNow(user,socketIds,now=Date.now()){return presenceState(user,socketIds,now)!=='offline';}
function socketOnlineIds(){try{const e=global.__socketEmitter;if(e&&typeof e.getOnlineUsers==='function')return new Set(e.getOnlineUsers());}catch{}return new Set();}
module.exports={ACTIVE_WINDOW_MS,IDLE_WINDOW_MS,ONLINE_WINDOW_MS,isBotAccount,presenceState,isOnlineNow,isPresentNow,socketOnlineIds};
