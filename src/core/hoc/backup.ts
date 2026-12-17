import type { Cards } from '../vocab_srs.ts';
import type { Activity, Dates, History } from './rules.ts';

export const keys={
  cards:'pg_vocab_srs_v1',history:'pg_hoat_dong_v1',errors:'pg_so_loi_v1',
  badges:'pg_huy_hieu_v1',prefs:'pg_lo_trinh_v1',done:'pg_bai_xong_v1',seen:'pg_da_cham_v1'
};
export type ErrorEntry={part:string,kind:string,day:string,at:number,fixed?:boolean,note?:string,deleted?:boolean};
export type Prefs={part?:string,lastParts?:Record<string,string>,goal?:number,muted?:boolean,auto?:boolean,at?:number,resume?:string,position?:number};
export interface Study {
  cards:Cards;history:History;errors:Record<string,ErrorEntry>;badges:Dates;prefs:Prefs;done:Dates;seen:Dates;
}
export function mergeStudy(a:Study,b:Study):Study {
  const history={...a.history};
  for(const [d,counts] of Object.entries(b.history)){
    const next:Activity={...history[d]};
    for(const k of Object.keys(counts) as (keyof Activity)[])next[k]=Math.max(next[k]||0,counts[k]||0);
    history[d]=next;
  }
  const cards={...a.cards},errors={...a.errors},badges={...a.badges},done={...a.done},seen={...a.seen};
  for(const [id,c] of Object.entries(b.cards))if(!cards[id]||c[6]>cards[id][6])cards[id]=c;
  for(const [id,e] of Object.entries(b.errors))if(!errors[id]||e.at>errors[id].at)errors[id]=e;
  for(const [id,d] of Object.entries(b.badges))if(!badges[id]||d<badges[id])badges[id]=d;
  for(const [id,d] of Object.entries(b.done))if(!done[id]||d<done[id])done[id]=d;
  for(const [id,d] of Object.entries(b.seen))if(!seen[id]||d>seen[id])seen[id]=d;
  const prefs=(b.prefs.at||0)>(a.prefs.at||0)?b.prefs:a.prefs;
  return {history,cards,errors,badges,done,seen,prefs};
}
export const fields=Object.keys(keys) as (keyof Study)[];
const date=(s:unknown)=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s);
const counter=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=1e8;
function valid(data:Study) {
  const {prefs}=data;
  return (!prefs.goal||[20,50,100,200,400].includes(prefs.goal))&&
    (prefs.position===undefined||counter(prefs.position))&&
    Object.values(data.cards).every(c=>Array.isArray(c)&&counter(c[0])&&c[0]<=6&&date(c[1])&&
      counter(c[2])&&counter(c[3])&&counter(c[4])&&typeof c[5]==='string'&&Number.isSafeInteger(c[6]))&&
    Object.entries(data.history).every(([d,a])=>date(d)&&a&&typeof a==='object'&&Object.values(a).every(counter))&&
    Object.values(data.errors).every(e=>e&&typeof e.part==='string'&&date(e.day)&&Number.isSafeInteger(e.at))&&
    [data.done,data.badges,data.seen].every(map=>Object.values(map).every(date));
}
export function readStudy(get:(key:string)=>unknown):Study {
  const result=Object.fromEntries(fields.map(f=>{
    const raw=get(keys[f]);
    const data=typeof raw==='string'?JSON.parse(raw):{};
    if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(k=>k in Object.prototype))
      throw Error('Dữ liệu học không hợp lệ');
    return [f,data];
  })) as unknown as Study;
  if(!valid(result))throw Error('Dữ liệu học không hợp lệ');
  return result;
}
export function mergeClientState(incoming:Record<string,unknown>,storage:Storage) {
  if(!fields.some(f=>keys[f] in incoming))return;
  const merged=mergeStudy(readStudy(k=>storage.getItem(k)),readStudy(k=>incoming[k]));
  for(const f of fields)if(keys[f] in incoming)incoming[keys[f]]=JSON.stringify(merged[f]);
}
