import type { Word,Part } from './vocab_decks.ts';
import { HELPED, WRONG, type Cards } from './vocab_srs.ts';

export function parseRuby(text:string) {
  const tokens:{text:string;reading?:string;bold:boolean}[]=[];
  let bold=false;
  for(const s of text.matchAll(/\*\*|([^\s*\[\]]+)\[([^\]]+)\]|([^\s*]+?)(?=\s|\*\*|$)|(\S)/gu)){
    if(s[0]==='**'){bold=!bold;continue;}
    tokens.push({text:s[1]||s[3]||s[4],reading:s[2],bold});
  }
  return tokens;
}

export function shuffle<T>(items:T[]) {
  const a=[...items];
  for(let i=a.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
}
export interface Entry {word:Word;part:Part}
export type Kind='meaning'|'word'|'reading'|'audio'|'hv';
export interface Question extends Entry {kind:Kind;choices:string[];answer:string}
export const kana=(w:Word)=>/^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(w.r);
export const readable=(w:Word)=>kana(w)&&w.r!==w.w&&/\p{Script=Han}/u.test(w.w);
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().trim().replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96));
const overlaps=(a:Word,b:Word)=>normalize(a.w)===normalize(b.w)||normalize(a.r)===normalize(b.r)||
  a.m.split(';').some(x=>b.m.split(';').some(y=>normalize(x)===normalize(y)));

export function question(entry:Entry, preferred:Kind):Question {
  const {word,part}=entry;
  const pool=shuffle(part.items);
  const kinds:Kind[]=[preferred,'meaning','word'];
  for(const kind of kinds){
    if(kind==='reading'&&!readable(word)||kind==='audio'&&!kana(word)||kind==='hv'&&!word.hv)continue;
    const key=kind==='meaning'?'m':kind==='reading'?'r':kind==='hv'?'hv':'w';
    const answer=word[key]!;
    const choices=[answer];
    for(const same of [true,false]){
      for(const w of pool){
        const v=w[key];
        if((w.pos===word.pos)!==same||!v||kind==='reading'&&!readable(w)||overlaps(word,w)||
          choices.some(c=>normalize(c)===normalize(v)))continue;
        choices.push(v);
        if(choices.length===4)return {...entry,kind,answer,choices:shuffle(choices)};
      }
    }
  }
  throw Error('Không đủ từ khác nhau để tạo câu hỏi');
}
export function pairsFor(entries:Entry[]) {
  const pairs:Entry[]=[];
  for(const e of shuffle(entries)){
    if(!pairs.some(p=>overlaps(e.word,p.word)))pairs.push(e);
    if(pairs.length===5)return pairs;
  }
  return [];
}
export function makeQuiz(entries:Entry[],lesson=false,quick=false){
  // Large lessons put up to five words into one matching exercise.
  const pairs=quick?[]:pairsFor(entries);
  const count=lesson?Math.min(15-Number(!!pairs.length),Math.max(pairs.length?9:10,entries.length)):entries.length;
  const remaining=entries.filter(e=>!pairs.includes(e));
  const order=quick?entries:shuffle([...remaining,...pairs.slice(0,Math.max(0,count-remaining.length))]);
  const kinds=shuffle<Kind>(entries.some(e=>e.word.hv)?['meaning','word','reading','audio','hv']:['meaning','word','reading','audio']);
  const questions=Array.from({length:count},(_,i)=>question(order[i%order.length],kinds[i%kinds.length]));
  return {questions,pairs};
}
export function unitMap(part:Part,cards:Cards) {
  return part.units.map(unit=>{
    const ids=unit.lessons.flatMap(l=>l.items);
    const groups=[0,0,0,0];
    for(const id of ids)groups[(cards[id]?.[4]||0)&3]++;
    return {unit,groups,ids};
  });
}
export function quickSix(part:Part,cards:Cards,day:string) {
  const rank=(id:string)=>!cards[id]?2:cards[id][1]<=day?0:[WRONG,HELPED].includes(cards[id][4]&3)?1:3;
  const units=shuffle(unitMap(part,cards)).filter(u=>u.ids.length>=2&&u.ids.some(id=>cards[id]))
    .map(({ids,groups:[todo,,help,self]})=>({ids,score:(2*todo+help+3*self)/ids.length}))
    .sort((a,b)=>a.score-b.score).slice(0,3).map(u=>shuffle(u.ids).sort((a,b)=>rank(a)-rank(b)));
  return units.length===3?[0,1].flatMap(i=>units.map(u=>u[i])):[];
}
