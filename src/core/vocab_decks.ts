import { api } from './bridge.ts';
import { gunzipSync } from 'fflate';

export interface Word {
  id:string; w:string; r:string; m:string; hv?:string; pos?:string; acc?:string; kj?:number;
  note?:string; add?:string; syn?:string; ant?:string;
  ex?:{ja:string;fu?:string;vi:string}[];
}
export interface Lesson {id:string;title:string;items:string[]}
export interface Unit {id:string;title:string;lessons:Lesson[]}
export interface Part {format:string;id:string;deck:string;title:string;units:Unit[];items:Word[]}
export interface Summary {id:string;title:string;level:string;file:string;items:number;lessons:number;units:number}
export interface Index {format:string;decks:{id:string;title:string;parts:Summary[]}[]}
interface Bundle {format:string;index:Index;parts:Record<string,Part>}
const validId=(id:string)=>typeof id==='string'&&/^[a-zA-Z0-9][\w:-]{0,100}$/.test(id)&&!(id in Object.prototype);
function validIndex(i:Index) {
  return i?.format==='polyglot-vocab-v1' && i.decks?.length && i.decks.every(d=>
    ['egg','khang','sach'].includes(d.id)&&d.parts?.length&&d.parts.every(p=>
      validId(p.id)&&p.id.startsWith(d.id+'-')&&p.file===p.id+'.json'&&p.items>0&&p.lessons>0));
}
function checkPart(p:Part, meta:Summary) {
  if(p?.format!=='polyglot-vocab-part-v1'||p.id!==meta.id||p.deck!==p.id.split('-')[0]||
    p.items.length!==meta.items||!p.units.length) throw Error('Phần từ vựng không hợp lệ');
  const ids=new Set(p.items.map(w=>w.id));
  if(ids.size!==p.items.length||p.items.some(w=>!validId(w.id)||![w.w,w.r,w.m].every(s=>typeof s==='string'&&s)||
    (w.pos!==undefined&&typeof w.pos!=='string')||
    (w.ex&&(!Array.isArray(w.ex)||w.ex.some(e=>typeof e.ja!=='string'||(e.fu!==undefined&&typeof e.fu!=='string')))))||
    p.units.some(u=>!validId(u.id)||!u.lessons.length||
      u.lessons.some(l=>!validId(l.id)||!l.items.length||!l.items.every(id=>ids.has(id)))))
    throw Error('Bài học không khớp danh sách từ');
  return p;
}
export function parseBundle(bytes:Uint8Array):Bundle {
  if(bytes[0]===31&&bytes[1]===139)bytes=gunzipSync(bytes);
  const bundle:Bundle=JSON.parse(new TextDecoder().decode(bytes));
  if(bundle?.format!=='polyglot-vocab-bundle-v1'||!validIndex(bundle.index))throw Error('Sai định dạng gói từ vựng');
  for(const d of bundle.index.decks)for(const p of d.parts)checkPart(bundle.parts[p.id],p);
  return bundle;
}

const OPEN='([（「『【', CLOSE=')]）」』】';
const normSegment=(s:string)=>s.trim().replace(/\s+/g,' ');
// Split on sep only at the outermost bracket level; a comma between two digits (1,5) is not a separator.
function splitTop(s:string,sep:string):string[] {
  const out:string[]=[];
  let depth=0,cur='';
  for(let i=0;i<s.length;i++){
    const c=s[i];
    if(OPEN.includes(c))depth++;
    else if(CLOSE.includes(c))depth=Math.max(0,depth-1);
    else if(c===sep&&depth===0&&!(sep===','&&/\d/.test(s[i-1]||'')&&/\d/.test(s[i+1]||''))){
      out.push(cur);cur='';continue;
    }
    cur+=c;
  }
  out.push(cur);
  return out;
}
export function tidyMeaning(m:string):string{
  const groups=splitTop(m,';').map(g=>splitTop(g,',').map(normSegment));
  const keys=groups.flat().map(s=>s.toLowerCase()).filter(Boolean);
  if(new Set(keys).size===keys.length)return m;
  const seen=new Set<string>(),out:string[]=[];
  for(const g of groups){
    const kept:string[]=[];
    for(const t of g){
      const key=t.toLowerCase();
      if(!key||seen.has(key))continue;
      seen.add(key);kept.push(t);
    }
    if(kept.length)out.push(kept.join(', '));
  }
  return out.join('; ');
}
function tidyPart(p:Part){for(const w of p.items)w.m=tidyMeaning(w.m);return p;}

// Keep each part separately so a single WebView lesson never clones the whole library.
function database():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('pg_vocab',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('bundle');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
}
async function stored<T>(key:string):Promise<T|undefined>{
  const db=await database();
  try {
    return await new Promise<T>((resolve,reject)=>{
      const r=db.transaction('bundle').objectStore('bundle').get(key);
      r.onsuccess=()=>resolve(r.result);
      r.onerror=()=>reject(r.error);
    });
  } finally {db.close();}
}
const cache=new Map<string,Promise<Part>>();
let source:Promise<{index:Index;local:boolean}|undefined>|undefined;
async function asset(file:string){
  const response=await fetch(await api.loadPackAssetUrl('ja','web/vocab/'+file));
  if(!response.ok)throw Error('Thiếu học liệu');
  return response.json();
}
async function locate(){
  try {
    const index=await asset('index.json');
    if(validIndex(index))return {index:index as Index,local:false};
  } catch { /* Optional in the installed library. */ }
  const index=await stored<Index>('index').catch(()=>undefined);
  if(index&&validIndex(index))return {index,local:true};
}
export async function loadIndex(){return (await (source??=locate()))?.index;}
async function readPart(id:string) {
  const bundle=await (source??=locate());
  const meta=bundle?.index.decks.flatMap(d=>d.parts).find(p=>p.id===id);
  if(!meta)throw Error('Không tìm thấy phần từ vựng');
  if(!bundle?.local){
    for(const file of new Set([meta.file,meta.file.toLowerCase()])){
      try{return checkPart(await asset(file),meta);}catch{ /* Private tar paths are lowercase. */ }
    }
  }
  return checkPart((await stored<Part>(id))!,meta);
}
export function loadPart(id:string){
  if(!cache.has(id)){
    if(cache.size>=5)cache.delete(cache.keys().next().value!);
    cache.set(id,readPart(id).then(tidyPart).catch(error=>{cache.delete(id);throw error;}));
  }
  return cache.get(id)!;
}
export async function importBundle(file:File) {
  const data=parseBundle(new Uint8Array(await file.arrayBuffer()));
  const db=await database();
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('bundle','readwrite');
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error);
      const store=tx.objectStore('bundle');
      store.clear();
      store.put(data.index,'index');
      for(const d of data.index.decks)for(const p of d.parts)store.put(data.parts[p.id],p.id);
    });
  } finally {db.close();}
  source=undefined;
  cache.clear();
  return data.index.decks.flatMap(d=>d.parts).reduce((s,p)=>s+p.items,0);
}
export function pathOf(part:Part) {
  return part.units.flatMap(u=>[...u.lessons,{id:u.id,title:'Ôn '+u.title,items:u.lessons.flatMap(l=>l.items)}]);
}
