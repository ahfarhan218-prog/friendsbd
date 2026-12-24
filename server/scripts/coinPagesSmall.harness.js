const fs=require('fs');let p=0,f=0;const ok=(c,m)=>{c?p++:(f++,console.log('FAIL',m))};
const arena=fs.readFileSync('components/CoinArena.tsx','utf8');
ok(arena.includes('width:112px;height:112px'),'coin/ball 112px demo size');
ok(arena.includes('height:148px'),'compact coin zone');
ok(!arena.includes('width:172px'),'no old 172px coin');
for(const g of ['GoldenCoinGame','SilverCoinGame','ColorBallGame']){const s=fs.readFileSync(`pages/${g}.tsx`,'utf8');ok(s.includes('CoinArena'),g+' arena');ok(s.includes('RevealRadar')||s.includes('countdown'),g+' countdown');}
const dot=fs.readFileSync('components/PresenceDot.tsx','utf8');
ok(dot.includes('bg-emerald-500')&&dot.includes('bg-amber-400')&&dot.includes('bg-red-500'),'green/yellow/red dot');
for(const g of ['pages/Friends.tsx','components/GlobalSearch.tsx','pages/Chat.tsx'])ok(fs.readFileSync(g,'utf8').includes('PresenceDot'),g+' presence dot');
for(const g of ['pages/Profile.tsx','pages/UserProfile.tsx','pages/TopMembers.tsx'])ok(fs.readFileSync(g,'utf8').includes('bg-amber-400'),g+' idle yellow');
ok(fs.readFileSync('server/routes/search.js','utf8').includes('lastInteractionAt'),'search presence fields');
console.log(`coinPagesSmall ${p}/${p+f}`);process.exit(f?1:0);
