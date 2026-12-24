import React,{useEffect,useMemo,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import Avatar from './Avatar';
import {NumberSkeleton} from './LoadingSkeleton';
import {ActivityItem,ActivityRange,ActivityTab,filterActivity,pageActivity,timelineGroup,topActivity} from '../utils/profileActivity';

const TABS:{id:ActivityTab;label:string;icon:string;color:string}[]=[
{id:'topics',label:'Topics',icon:'📝',color:'#2563eb'},
{id:'posts',label:'Posts',icon:'💬',color:'#7c3aed'},
{id:'shouts',label:'Shouts',icon:'📢',color:'#059669'},
{id:'visitors',label:'Visitors',icon:'👀',color:'#d97706'}];
const RANGES:{id:ActivityRange;label:string}[]=[{id:'all',label:'All'},{id:'today',label:'Today'},{id:'week',label:'This Week'},{id:'month',label:'This Month'}];
const fmt=(ts:number)=>ts?new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'2-digit',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(ts)):'—';

export default function ProfileActivity({itemsByTab,tab,setTab,isOwn,canViewPosts,premiumActive,visitorsLoading}:{itemsByTab:Record<ActivityTab,ActivityItem[]>;tab:ActivityTab;setTab:(t:ActivityTab)=>void;isOwn:boolean;canViewPosts:boolean;premiumActive:boolean;visitorsLoading:boolean}){
 const navigate=useNavigate();const [q,setQ]=useState('');const [range,setRange]=useState<ActivityRange>('all');const [page,setPage]=useState(1);
 // Posts Only Me (owner/admin): no tab, no count, no total for others.
 const tabs=TABS.filter(t=>(t.id!=='visitors'||isOwn)&&(t.id!=='posts'||canViewPosts));
 useEffect(()=>{setPage(1)},[tab,q,range]);
 const all=useMemo(()=>tabs.flatMap(t=>itemsByTab[t.id]),[itemsByTab,isOwn]);
 const filtered=useMemo(()=>filterActivity(tab==='posts'&&!canViewPosts?[]:(itemsByTab[tab]||[]),q,range),[itemsByTab,tab,q,range,canViewPosts]);
 const paged=pageActivity(filtered,page,10);const top=topActivity(all);
 let lastGroup='';
 return <div className="overflow-hidden rounded-[24px] border border-[#cfe0f5] bg-white shadow-[0_12px_35px_rgba(37,99,235,.10)]">
  <div className="bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#0ea5e9] p-5 text-white">
   <div className="flex items-center justify-between gap-3"><div><p className="text-[11px] font-black uppercase tracking-[.22em] text-blue-100">Profile Activity</p><h2 className="text-2xl font-black">📋 Activity</h2></div><span className="rounded-full bg-white/15 px-3 py-1 text-sm font-black backdrop-blur">{visitorsLoading&&isOwn?<NumberSkeleton className="h-3.5 w-14 bg-white/40" label="Loading activity total"/>:`${all.length} total`}</span></div>
   <div className={`mt-4 grid grid-cols-2 gap-2 ${tabs.length>3?'sm:grid-cols-4':'sm:grid-cols-3'}`}>{tabs.map(t=><button key={t.id} onClick={()=>setTab(t.id)} className={`rounded-2xl border p-3 text-left backdrop-blur transition hover:-translate-y-0.5 ${tab===t.id?'border-white bg-white text-[#1e3a8a] shadow-lg':'border-white/25 bg-white/10 text-white'}`}><span className="text-lg">{t.icon}</span><span className="block text-xl font-black">{t.id==='visitors'&&visitorsLoading?<NumberSkeleton className="h-5 w-8 bg-white/50" label="Loading visitors count"/>:itemsByTab[t.id].length}</span><span className="text-[11px] font-black uppercase tracking-wider opacity-75">{t.label}</span></button>)}</div>
  </div>
  <div className="space-y-4 p-4 sm:p-5">
   {top&&<button onClick={()=>setTab(top.tab)} className="flex w-full items-center gap-3 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 to-yellow-50 p-3 text-left shadow-sm transition hover:-translate-y-0.5"><span className="text-2xl">🏆</span><span className="min-w-0 flex-1"><span className="block text-[11px] font-black uppercase tracking-widest text-amber-600">Top Activity</span><span className="block truncate text-sm font-black text-slate-800 lg:overflow-visible lg:whitespace-normal lg:text-clip">{top.title}</span></span><span className="text-xs font-bold text-amber-700">❤️ {top.likes||0} · 💬 {top.replies||0}</span></button>}
   <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search activity…" aria-label="Search activity" className="w-full rounded-2xl border border-[#cfe0f5] bg-[#f0f7ff] px-4 py-3 text-sm font-semibold outline-none focus:border-blue-500 focus:bg-white"/>
   <div className="flex gap-1.5 overflow-x-auto rounded-2xl bg-[#eff6ff] p-1.5">{tabs.map(t=><button key={t.id} onClick={()=>setTab(t.id)} className="relative flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-black transition" style={tab===t.id?{background:t.color,color:'#fff',boxShadow:`0 8px 20px ${t.color}55`}:{color:'#64748b'}}>{t.icon} {t.label} <span className="ml-1 rounded-full bg-black/10 px-1.5 text-[11px]">{t.id==='visitors'&&visitorsLoading?<NumberSkeleton className="h-3 w-5" label="Loading visitors count"/>:itemsByTab[t.id].length}</span></button>)}</div>
   <div className="flex gap-2 overflow-x-auto">{RANGES.map(r=><button key={r.id} onClick={()=>setRange(r.id)} className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-black ${range===r.id?'bg-[#1e3a8a] text-white':'bg-[#eff6ff] text-slate-500'}`}>{r.label}</button>)}</div>
   {tab==='visitors'&&!premiumActive?<div className="py-8 text-center"><p className="text-4xl">👀</p><p className="mt-2 text-sm font-bold text-slate-600">Profile Visitor Insights is an Elite benefit.</p><button onClick={()=>navigate('/subscribe')} className="mt-3 rounded-xl bg-[#2563eb] px-4 py-2 text-sm font-black text-white">Subscribe to unlock</button></div>
   :tab==='visitors'&&visitorsLoading?<div className="space-y-2.5" role="status" aria-label="Loading visitors">{[0,1,2].map(i=><div key={i} data-loading-skeleton="true" className="flex items-center gap-3 rounded-2xl border border-[#dbeafe] p-3"><span className="h-11 w-11 shrink-0 animate-pulse rounded-2xl bg-slate-200"/><span className="flex-1 space-y-2"><span className="block h-3.5 w-2/5 animate-pulse rounded bg-slate-200"/><span className="block h-3 w-1/4 animate-pulse rounded bg-slate-200"/></span></div>)}</div>
   :paged.items.length===0?<div className="rounded-3xl bg-[#f0f7ff] px-4 py-10 text-center"><p className="text-5xl">🌱</p><p className="mt-3 font-black text-slate-700">No {tab} found</p><p className="text-sm text-slate-500">Try another search or date filter.</p>{(q||range!=='all')&&<button onClick={()=>{setQ('');setRange('all')}} className="mt-3 rounded-xl bg-white px-4 py-2 text-sm font-black text-blue-700 shadow">Clear search & filters</button>}</div>
   :<><div className="grid gap-2.5 lg:grid-cols-2">{paged.items.map(item=>{const group=timelineGroup(item.timestamp);const show=group!==lastGroup;lastGroup=group;const inner=<>
      {item.tab==='visitors'?<Avatar src={item.avatar} name={item.title} className="h-11 w-11 shrink-0 rounded-2xl border border-blue-100 object-cover"/>:<span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#eff6ff] text-xl">{item.icon}</span>}
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-black text-slate-800 lg:overflow-visible lg:whitespace-normal lg:text-clip">{item.title} {item.pinned&&'📌'}</span>{item.subtitle&&<span className="block truncate text-sm text-slate-500 lg:overflow-visible lg:whitespace-normal lg:text-clip">{item.subtitle}</span>}<span className="mt-1 flex flex-wrap gap-x-3 text-xs font-bold text-slate-400"><span>{fmt(item.timestamp)}</span>{item.replies!==undefined&&<span>💬 {item.replies}</span>}{item.views!==undefined&&<span>👀 {item.views}</span>}{item.likes!==undefined&&<span>❤️ {item.likes}</span>}</span></span><span className="text-slate-300">›</span></>;
      return <React.Fragment key={item.id}>{show&&<h3 className="pt-2 text-[11px] font-black uppercase tracking-[.2em] text-blue-600 lg:col-span-2">{group}</h3>}{item.href?<Link to={item.href} className="flex items-center gap-3 rounded-2xl border border-[#dbeafe] bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md">{inner}</Link>:<div className="flex items-center gap-3 rounded-2xl border border-[#dbeafe] bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">{inner}</div>}</React.Fragment>})}</div>
    <div className="flex items-center justify-between gap-2 pt-1"><button disabled={paged.page<=1} onClick={()=>setPage(paged.page-1)} className="rounded-xl bg-[#eff6ff] px-4 py-2 text-sm font-black text-blue-700 disabled:opacity-40">‹ Prev</button><span className="text-xs font-black text-slate-500">Page {paged.page} of {paged.totalPages} · {paged.total} items</span><button disabled={paged.page>=paged.totalPages} onClick={()=>setPage(paged.page+1)} className="rounded-xl bg-[#2563eb] px-4 py-2 text-sm font-black text-white disabled:opacity-40">Next ›</button></div></>}
  </div>
 </div>
}
