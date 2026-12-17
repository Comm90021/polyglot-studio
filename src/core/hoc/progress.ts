import { localDay } from '../daily.ts';
import { grade } from '../vocab_srs.ts';
import { earned, overview, type Activity } from './rules.ts';
import { keys, readStudy, type Prefs, type Study } from './backup.ts';

/** 0.4.0 offered 20/50/100 XP, under one lesson (~200 XP). Map old 20/50 by rank; keep 100. */
export const GOALS=[100,200,400];
export function goalOf(p:Prefs){const g=p.goal;return g===20?100:g===50?200:g&&GOALS.includes(g)?g:200;}

let state:Study|undefined;
const dirty=new Set<keyof Study>();
let timer=0;
export function study(){
  if(state)return state;
  try {
    return state=readStudy(k=>localStorage.getItem(k));
  }catch{
    // Recover the remaining keys independently when one local value is corrupt.
    const bad:string[]=[];
    state=readStudy(key=>{
      try{
        const raw=localStorage.getItem(key);
        readStudy(k=>k===key?raw:null);
        return raw;
      }catch{bad.push(key);return null;}
    });
    window.dispatchEvent(new CustomEvent('pg-invalid',{detail:bad.join(', ')}));
    return state;
  }
}
export function save(...fields:(keyof Study)[]){
  fields.forEach(f=>dirty.add(f));
  clearTimeout(timer);
  timer=window.setTimeout(flush,250);
}
export function flush(){
  clearTimeout(timer);
  try {
    for(const f of dirty){
      localStorage.setItem(keys[f],JSON.stringify(study()[f]));
      dirty.delete(f);
    }
    return true;
  }catch{
    window.dispatchEvent(new Event('pg-full'));
    return false;
  }
}
export function preferences(next:Prefs) {
  Object.assign(study().prefs,next,{at:Date.now()});
  save('prefs');
}
export function stats(day=localDay()) {
  const s=study();
  return overview(s.history,s.badges,day,goalOf(s.prefs));
}

export interface Joy {xp:number;level?:number;badges:string[];task?:number;finish?:boolean}
export function activity(changes:Activity,once?:string,partComplete?:string,unitComplete=false) {
  const day=localDay(),s=study();
  if(once){
    if(s.seen[once]===day)return;
    s.seen[once]=day;
    save('seen');
  }
  const before=stats(day);
  const counts=s.history[day]??={};
  for(const key of Object.keys(changes) as (keyof Activity)[]){
    counts[key]=(counts[key]||0)+Math.max(0,changes[key]||0);
  }
  save('history');
  const cards=Object.values(s.cards),long=cards.filter(c=>c[0]>=4).length;
  const clear=cards.every(c=>c[1]>day);
  const fresh:string[]=[];
  let after=stats(day);
  // A new badge can itself satisfy today's goal or a streak threshold.
  for(;;){
    const ids=earned(after,goalOf(s.prefs),cards.length,long,clear,unitComplete,partComplete).filter(id=>!s.badges[id]);
    if(!ids.length)break;
    for(const id of ids)s.badges[id]=day;
    fresh.push(...ids);
    save('badges');
    after=stats(day);
  }
  const tasks=after.tasks.filter(t=>t.done).length;
  const detail:Joy={xp:after.total-before.total,badges:fresh,level:after.level>before.level?after.level:undefined,
    task:tasks>before.tasks.filter(t=>t.done).length?tasks:undefined,finish:!!(changes.cups||changes.lessons)};
  if(detail.xp||detail.task)window.dispatchEvent(new CustomEvent('pg-joy',{detail}));
}

export function answer(id:string,part:string,kind:string,correct:boolean,helped:boolean) {
  const s=study(),prev=s.cards[id],now=Date.now(),day=localDay(new Date(now));
  const {card,repeat}=grade(prev,part,correct,helped,now);
  s.cards[id]=card;
  save('cards');
  if(!correct||helped){
    s.errors[id]={part,kind,day,at:now,note:s.errors[id]?.note};
    save('errors');
  }else if(!repeat&&s.errors[id]){
    Object.assign(s.errors[id],{fixed:true,at:now});
    save('errors');
  }
  if(!repeat)activity({[prev?'review':'fresh']:1,due:Number(!!prev&&prev[1]<=day),hints:Number(helped),
    [!correct?'wrong':helped?'helped':'self']:1});
  return !prev;
}
