
// Unified All Reward History (2026-12-23): canonical future ledger +
// pure merge of legacy logs. Owner-only at route level; RP public
// history remains separate/existing.
const RewardHistory=require('../models/RewardHistory');
const CURRENCIES={
 ap:{label:'AP',icon:'⚡'}, xp:{label:'XP',icon:'⭐'}, rp:{label:'RP',icon:'🏆'},
 plusses:{label:'Plusses',icon:'➕'}, gold:{label:'Gold Coins',icon:'🪙'},
 silver:{label:'Silver Coins',icon:'🥈'}, colorBall:{label:'Color Balls',icon:'🎨'},
 goldenBall:{label:'Golden Balls',icon:'🟡'}, taka:{label:'Taka',icon:'৳'},
 jela:{label:'Jela Points',icon:'🏰'},
};
const FIELD_CURRENCY={ap:'ap',balance_ap:'ap',points:'xp',reputation_points:'rp',plusses:'plusses',goldenCoins:'gold',silverPoints:'silver',colorBalls:'colorBall',goldenBalls:'goldenBall',balance_taka:'taka',taka:'taka'};
const WALLET_CURRENCY={ap:'ap',points:'xp',reputation_points:'rp',plusses:'plusses',goldenCoins:'gold',silverPoints:'silver',colorBalls:'colorBall',goldenBalls:'goldenBall',taka:'taka'};
let seq=0;
async function recordRewardHistory(e){
 const amount=Number(e&&e.amount); const currency=e&&(e.currency||FIELD_CURRENCY[e.field]);
 if(!e||!e.userId||!CURRENCIES[currency]||!Number.isFinite(amount)||amount===0)return null;
 const sourceType=String(e.sourceType||'reward');
 const idempotencyKey=String(e.idempotencyKey||`${sourceType}:${e.userId}:${currency}:${Date.now()}:${++seq}:${Math.random().toString(36).slice(2,8)}`);
 const doc={userId:String(e.userId),currency,amount,sourceType,
  sourceLabel:String(e.sourceLabel||sourceType.replace(/_/g,' ')).slice(0,120),
  reason:String(e.reason||e.sourceLabel||sourceType).slice(0,500),
  actorName:e.actorName?String(e.actorName).slice(0,120):undefined,
  balanceAfter:e.balanceAfter==null||!Number.isFinite(Number(e.balanceAfter))?undefined:Number(e.balanceAfter),
  referenceId:e.referenceId?String(e.referenceId):undefined,idempotencyKey,
  createdAt:Number(e.createdAt)||Date.now()};
 try{return await RewardHistory.findOneAndUpdate({idempotencyKey},{$setOnInsert:doc},{upsert:true,new:true,setDefaultsOnInsert:true}).lean();}
 catch(err){if(err&&err.code===11000)return null;console.warn('Reward history log failed (non-fatal):',err.message);return null;}
}
async function recordRewardBundle(userId,entries,base={}){
 for(const [currency,amount] of Object.entries(entries||{})){
  if(Number(amount))await recordRewardHistory({...base,userId,currency,amount,
   idempotencyKey:base.idempotencyKey?`${base.idempotencyKey}:${currency}`:undefined});
 }
}
function entry(id,currency,amount,sourceType,reason,createdAt,extra={}){
 if(!CURRENCIES[currency]||!Number.isFinite(Number(amount))||Number(amount)===0)return null;
 return {id:String(id),currency,currencyLabel:CURRENCIES[currency].label,icon:CURRENCIES[currency].icon,
  amount:Number(amount),sourceType:String(sourceType||'reward'),
  sourceLabel:extra.sourceLabel||String(sourceType||'reward').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase()),
  reason:reason||'',actorName:extra.actorName||null,
  balanceAfter:extra.balanceAfter==null?null:Number(extra.balanceAfter),
  referenceId:extra.referenceId||null,createdAt:Number(createdAt)||0};
}
function buildRewardHistory(input={}){
 const out=[];const seen=new Set();
 const push=(e)=>{if(!e)return;const k=e.referenceId?`${e.currency}:${e.sourceType}:${e.referenceId}:${e.amount}`:e.id;if(seen.has(k))return;seen.add(k);out.push(e);};
 const canonicalKeys=new Set();
 for(const r of input.canonical||[]){if(r.referenceId)canonicalKeys.add(`${r.currency}:${r.referenceId}:${Number(r.amount)}`);push(entry(`canonical:${r.idempotencyKey||r._id}`,r.currency,r.amount,r.sourceType,r.reason,r.createdAt,{sourceLabel:r.sourceLabel,actorName:r.actorName,balanceAfter:r.balanceAfter,referenceId:r.referenceId||r.idempotencyKey}));}
 // RP already canonicalised/deduped by buildRpHistory incl legacy remainder.
 for(const r of input.rpHistory||[])push(entry(`rp:${r.id}`,'rp',r.amount,r.sourceType,r.reason,r.createdAt,{sourceLabel:r.sourceLabel,actorName:r.actorName,balanceAfter:r.balanceAfter,referenceId:r.referenceId}));
 for(const t of input.apTransactions||[])push(entry(`ap:${t._id||t.sourceId||t.timestamp}`,'ap',t.amount_delta,t.action_type,String(t.action_type||'AP').replace(/_/g,' '),t.timestamp,{referenceId:t.sourceId?`ap:${t.action_type}:${t.sourceId}`:null}));
 for(const t of input.walletTransactions||[]){
  if(t.status&&t.status!=='completed')continue;
  const cur=WALLET_CURRENCY[t.currency]||FIELD_CURRENCY[t.currency];
  // RP/AP wallet rows duplicate RP/AP ledgers above.
  if(cur==='rp'||cur==='ap')continue;
  if(t.type==='exchange'){
   push(entry(`wallet:${t.id}:out`,cur,-Math.abs(Number(t.amount)),'converter',t.note||'Currency Converter',t.createdAt,{referenceId:`exchange:${t.id}:out`}));
   const to=WALLET_CURRENCY[t.toCurrency]||FIELD_CURRENCY[t.toCurrency];
   if(to&&to!=='rp')push(entry(`wallet:${t.id}:in`,to,Math.abs(Number(t.toAmount)),'converter',t.note||'Currency Converter',t.createdAt,{referenceId:`exchange:${t.id}:in`}));
  }else{
   const raw=Number(t.amount);const amt=t.type==='purchase'||t.type==='withdrawal'?-Math.abs(raw):raw;
   // A wallet row whose reference+amount already has a canonical
   // RewardHistory row (e.g. Cricket Tournament entry/payout writes
   // both ledgers) is the same money movement — show it once.
   if(t.reference&&canonicalKeys.has(`${cur}:${t.reference}:${amt}`))continue;
   push(entry(`wallet:${t.id}`,cur,amt,t.type==='deposit'?'deposit':(t.note?'wallet_reward':'wallet'),t.note||(t.type==='deposit'?`Deposit via ${t.method||'payment'}`:'Wallet transaction'),t.createdAt,{actorName:t.senderName||null,balanceAfter:t.balanceAfter,referenceId:`wallet:${t.id}`}));
  }
 }
 for(const c of input.gameClaims||[]){
  const cur=c.type==='golden'?'gold':c.type==='silver'?'silver':'colorBall';
  push(entry(`claim:${c.id}`,cur,1,'coin_grab',`${c.type==='color'?'Color Ball':c.type==='golden'?'Golden Coin':'Silver Coin'} grab`,c.createdAt,{referenceId:`claim:${c.id}`}));
 }
 for(const r of input.spinRecords||[]){
  const prize=r.prize||{};const cur=prize.type==='silver'?'silver':prize.type==='golden'?'gold':(prize.type==='points'||prize.type==='jackpot')?'xp':null;
  if(cur&&prize.amount)push(entry(`spin:${r.id}:prize`,cur,prize.amount,'lucky_spin',prize.label||'Lucky Spin prize',r.createdAt,{referenceId:`spin:${r.id}:prize`}));
  push(entry(`spin:${r.id}:cost`,'silver',-20,'lucky_spin','Lucky Spin cost',r.createdAt,{referenceId:`spin:${r.id}:cost`}));
 }
 for(const p of input.templatePurchases||[]){
  if(p.currency==='GC')push(entry(`template:${p._id}`,'gold',-Math.abs(Number(p.amount)),'template_purchase',`Template purchase: ${p.item}`,p.purchasedAt,{referenceId:`template:${p._id}`}));
 }
 for(const l of input.districtLedger||[])push(entry(`jela:${l.id}`,'jela',Number(l.changeMilli)/1000,'district_conquest',l.reason,l.at,{balanceAfter:Number(l.balanceMilli)/1000,referenceId:`jela:${l.id}`}));
 // Earlier unrecorded balances per currency (only when caller supplies
 // balances and recorded sum cannot reconcile; never invent source/date).
 for(const [currency,balance] of Object.entries(input.balances||{})){
  if(currency==='rp'||currency==='jela'||!CURRENCIES[currency]||!Number.isFinite(Number(balance)))continue;
  const recorded=out.filter(e=>e.currency===currency).reduce((s,e)=>s+e.amount,0);
  const rem=Math.round((Number(balance)-recorded)*100)/100;
  if(rem!==0)push(entry(`legacy:${currency}`,currency,rem,'legacy_balance',`Earlier ${CURRENCIES[currency].label} balance — original source was not recorded`,0));
 }
 out.sort((a,b)=>(b.createdAt-a.createdAt)||String(b.id).localeCompare(String(a.id)));
 return out;
}
function filterRewardHistory(entries,{currency,source,q}={}){
 const needle=String(q||'').trim().toLowerCase();
 return (entries||[]).filter(e=>(!currency||e.currency===currency)&&(!source||e.sourceType===source)&&(!needle||`${e.reason} ${e.sourceLabel} ${e.currencyLabel} ${e.actorName||''}`.toLowerCase().includes(needle)));
}
module.exports={CURRENCIES,FIELD_CURRENCY,recordRewardHistory,recordRewardBundle,buildRewardHistory,filterRewardHistory};
