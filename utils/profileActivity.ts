export type ActivityTab='topics'|'posts'|'shouts'|'visitors';
export type ActivityRange='all'|'today'|'week'|'month';
export interface ActivityItem{id:string;tab:ActivityTab;title:string;subtitle?:string;timestamp:number;href?:string;icon:string;replies?:number;views?:number;likes?:number;pinned?:boolean;avatar?:string;username?:string;hidden?:boolean}
const DAY=86400000;
export function dhakaDayStart(now=Date.now()){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));const g=(t:string)=>Number(p.find(x=>x.type===t)?.value);return Date.UTC(g('year'),g('month')-1,g('day'))-6*3600000}
export function inRange(ts:number,range:ActivityRange,now=Date.now()){if(range==='all')return true;const start=dhakaDayStart(now);if(range==='today')return ts>=start;if(range==='week')return ts>=start-6*DAY;return ts>=start-29*DAY}
export function filterActivity(items:ActivityItem[],q:string,range:ActivityRange,now=Date.now()){const s=q.trim().toLowerCase();return items.filter(i=>inRange(i.timestamp,range,now)&&(!s||`${i.title} ${i.subtitle||''} ${i.username||''}`.toLowerCase().includes(s))).sort((a,b)=>b.timestamp-a.timestamp)}
export function pageActivity<T>(items:T[],page:number,per=10){const totalPages=Math.max(1,Math.ceil(items.length/per));const p=Math.min(Math.max(1,page),totalPages);return{items:items.slice((p-1)*per,p*per),page:p,totalPages,total:items.length}}
export function timelineGroup(ts:number,now=Date.now()){const start=dhakaDayStart(now);return ts>=start?'Today':ts>=start-DAY?'Yesterday':'Earlier'}
export function topActivity(items:ActivityItem[]){return [...items].sort((a,b)=>((b.likes||0)+(b.replies||0)*2+(b.views||0)/10)-((a.likes||0)+(a.replies||0)*2+(a.views||0)/10)||b.timestamp-a.timestamp)[0]||null}
