export const grammarKey='pg_grammar_ja';
export const levels=['N5','N4','N3','N2','N1'] as const;
export interface Grammar {
  id:string;
  pattern:string;
  meaning:string;
  sections:[string,string][];
}
export interface Note {
  star?:boolean;
  starAt?:number;
  step?:number;
  reviewed?:number;
  due?:string;
}
export type Notebook=Record<string,Note>;
const validId=/^N[1-5]-\d{3}$/;
export function grammarDeck(raw:unknown):Grammar[] {
  const data=raw as {format:string,entries:Grammar[]};
  const seen=new Set<string>();
  const str=(v:unknown)=>typeof v==='string'&&!!v.trim()&&v.length<12000;
  if(data?.format==='polyglot-grammar-v1' && Array.isArray(data.entries)
    && data.entries.length && data.entries.length<=4995 && data.entries.every(e=>{
      if(!e||typeof e.id!=='string'||!validId.test(e.id)||seen.has(e.id)||!str(e.pattern)||!str(e.meaning)
        || !Array.isArray(e.sections) || !e.sections.length || e.sections.length>32
        || !e.sections.every(s=>Array.isArray(s)&&s.length===2&&s.every(str)))return false;
      seen.add(e.id);
      return true;
    })) return data.entries;
  throw Error('Gói ngữ pháp không hợp lệ. Hãy chọn đúng tệp ngữ pháp .json.');
}

// Retain the Japanese voiced marks when folding Vietnamese accents.
export function searchKey(s:string) {
  return s.normalize('NFKC').toLowerCase().replace(/đ/g,'d')
    .replace(/\p{Script=Latin}/gu,c=>c.normalize('NFD').replace(/\p{M}/gu,''))
    .replace(/[\s～〜~*]/g,'');
}
export function indexOfGrammar(e:Grammar) {
  return searchKey([e.id,e.pattern,e.meaning,...e.sections.map(s=>s[1])].join('|'));
}
export function rateCard(note:Note,known:boolean,now:Date):Note {
  const step=known ? Math.min((note.step||0)+1,5) : 0;
  const next=new Date(now);
  next.setDate(now.getDate()+[0,1,3,7,14,30][step]);
  const due=[next.getFullYear(),next.getMonth()+1,next.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
  return {...note,step,reviewed:now.getTime(),due};
}
export function mergeGrammar(here:Notebook,there:Notebook):Notebook {
  const merged:Notebook={...here};
  for(const [id,remote] of Object.entries(there)){
    if(!validId.test(id)||!remote||typeof remote!=='object')continue;
    const entry={...merged[id]};
    if((remote.starAt||0)>(entry.starAt||0)) {
      entry.star=!!remote.star; entry.starAt=remote.starAt;
    }
    if((remote.reviewed||0)>(entry.reviewed||0)){
      entry.reviewed=remote.reviewed;entry.step=remote.step;entry.due=remote.due;
    }
    merged[id]=entry;
  }
  return merged;
}
export function dueCards(list:Grammar[],book:Notebook,today:string) {
  return list.filter(e=>(book[e.id]?.due||'')<=today)
    .sort((a,b)=>(book[a.id]?.due||'9999').localeCompare(book[b.id]?.due||'9999'));
}
