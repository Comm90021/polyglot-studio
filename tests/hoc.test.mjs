import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';
import { grade, dueCards, HELPED, WRONG, REPEAT, SELF } from '../src/core/vocab_srs.ts';
import { dayXP, levelXP, missions, hash, overview, streak, nextJLPT, earned, mockActivity } from '../src/core/hoc/rules.ts';
import { readStudy, mergeStudy, mergeClientState, keys } from '../src/core/hoc/backup.ts';
import { parseBundle, pathOf, tidyMeaning } from '../src/core/vocab_decks.ts';
import { cupWords, makeQuiz, parseRuby, question, readable, quickSix, unitMap } from '../src/core/vocab_questions.ts';
import { answer, stats, study, flush, activity, goalOf } from '../src/core/hoc/progress.ts';
import { api } from '../src/core/bridge.ts';

const today='2026-12-16', now=+new Date(2026,11,16,9),partId='egg-N1';
const at=(month,date)=>+new Date(2027,month-1,date,0,1);
test('SRS advances by 1, 3, 7, 14, 30, 90 local days and caps at six',()=>{
  let card;
  for(const [month,date,due] of [[1,1,'01-02'],[1,2,'01-05'],[1,5,'01-12'],[1,12,'01-26'],
    [1,26,'02-25'],[2,25,'05-26'],[5,26,'08-24']]){
    const r=grade(card,partId,true,false,at(month,date));
    assert.equal(r.repeat,false);
    card=r.card;
    assert.equal(card[1],'2027-'+due);
  }
  assert.equal(card[0],6);
  assert.equal(card[2],7);
  assert.equal(card[5],partId);
});
test('SRS help, mistakes and same-day corrections preserve the review obligation',()=>{
  const old=[4,today,5,0,SELF,partId,now-86400000];
  const helped=grade(old,partId,true,true,now).card;
  assert.deepEqual(helped.slice(0,5),[4,'2026-12-17',6,0,HELPED]);
  const repeat=grade(helped,partId,true,false,now+1);
  assert.equal(repeat.repeat,true);
  assert.deepEqual(repeat.card.slice(0,5),[4,'2026-12-17',7,0,HELPED|REPEAT]);
  const wrong=grade(old,partId,false,false,now).card;
  assert.deepEqual(wrong.slice(0,5),[0,'2026-12-17',5,1,WRONG]);
  assert.deepEqual(grade(wrong,partId,true,false,now+3000).card.slice(0,2),[0,'2026-12-17']);
  assert.deepEqual(dueCards({wrong,old,helped},today),['old']);
});
test('XP, level thresholds, caps, badge and mission bonuses',()=>{
  assert.equal(dayXP(today,{self:1,helped:1,wrong:1,lessons:1,cups:1,grammar:1}),145);
  assert.equal(dayXP(today,{minutes:400,read:15}),260);
  assert.equal(dayXP(today,{practice:2,practiceCorrect:1,practiceHelped:1,...mockActivity([31,31,null],true)}),91);
  const a=Object.fromEntries(missions(today).map(m=>[m.key,m.target]));
  const raw=Object.entries(a).reduce((sum,[key,n])=>sum+dayXP(today,{[key]:n}),0);
  assert.equal(dayXP(today,a),raw+40);
  assert.equal(overview({[today]:a},{start:today},today,50).total,raw+70);
  for(const [i,x] of [0,120,280,480,720,1000,1320,1680,2080,2520,3000].entries()){
    assert.deepEqual(levelXP(x),{total:x,level:i+1,rest:0,needed:120+40*i});
  }
  assert.ok(earned({longest:7,today:20},20,100,0,true,true,'egg-N5').includes('egg-N5'));
});
test('FNV-1a missions are stable across progress and vary across days',()=>{
  assert.equal(hash('hello'),0x4f9f2cab);
  const keys=(day,a)=>missions(day,a).map(t=>t.key);
  assert.deepEqual(keys(today),['minutes','due','listen']);
  assert.deepEqual(keys(today),keys(today,{minutes:45,lessons:1}));
  assert.notDeepEqual(keys(today),keys('2026-12-17'));
});
test('streak uses yesterday until today is met, keeps longest streak and counts down JLPT',()=>{
  const days={'2026-12-13':50,'2026-12-14':100,'2026-12-15':51,[today]:49};
  assert.deepEqual(streak(days,today,50),{current:3,longest:3,atRisk:true});
  assert.deepEqual(streak(days,'2026-12-17',50),{current:0,longest:3,atRisk:false});
  assert.deepEqual(streak(days,today,20),{current:4,longest:4,atRisk:false});
  assert.deepEqual(nextJLPT(today),{date:'2027-07-04',days:200});
  assert.equal(nextJLPT('2027-07-05').date,'2027-12-05');
});
test('merging respects each counter, last grade, error union and first badge date',()=>{
  const a=readStudy(()=>null),b=readStudy(()=>null);
  a.cards.x=grade(undefined,partId,true,false,now).card;
  b.cards.x=grade(a.cards.x,partId,false,false,now+1).card;
  a.history[today]={exam:7,self:3};
  b.history[today]={exam:5,self:5,grammar:2};
  a.badges={start:today,goal:today};b.badges={start:'2026-01-01',unit:today};
  a.errors={x:{at:5,deleted:true}};b.errors={x:{at:4},y:{at:1}};
  b.done.abc=today;b.prefs={part:partId,at:now};
  const m=mergeStudy(a,b);
  assert.deepEqual(m,mergeStudy(b,a));assert.deepEqual(mergeStudy(m,m),m);
  assert.deepEqual(m.history[today],{exam:7,self:5,grammar:2});
  assert.deepEqual(m.badges,{start:'2026-01-01',goal:today,unit:today});
  assert.deepEqual(m.cards,b.cards);assert.equal(m.errors.x.deleted,true);assert.ok(m.errors.y);
  assert.equal(m.prefs.part,partId);assert.equal(m.done.abc,today);
  const old={pg_active_pack:'ja'};
  mergeClientState(old,{getItem:()=>null});assert.deepEqual(old,{pg_active_pack:'ja'});
  const backup={[keys.cards]:JSON.stringify(a.cards)};
  mergeClientState(backup,{getItem:k=>k===keys.cards?JSON.stringify(b.cards):null});
  assert.deepEqual(JSON.parse(backup[keys.cards]),m.cards);
});
test('furigana and emphasis handle all four token boundaries',()=>{
  for(const [input,text,bold,reading] of [
    ['日本[にほん] **一[いち]**','日本一','一','にほんいち'],
    ['** 一[いち]** 日[にち]','一日','一','いちにち'],
    ['**様子[ようす]**を 見[み]る','様子を見る','様子','ようすみ'],
    ['失敗[しっぱい]した。**だが**、いい 経験[けいけん]','失敗した。だが、いい経験','だが','しっぱいけいけん']
  ]){
    const tokens=parseRuby(input);
    assert.equal(tokens.map(t=>t.text).join(''),text);
    assert.equal(tokens.filter(t=>t.bold).map(t=>t.text).join(''),bold);
    assert.equal(tokens.map(t=>t.reading).join(''),reading);
  }
});
const items=Array.from('山川水火木金土日月空雨花森石村町犬').map((w,i)=>({id:'w'+i,w,r:'あ'+String.fromCharCode(12353+i),m:'nghĩa '+i,hv:'âm '+i}));
const part={id:partId,format:'polyglot-vocab-part-v1',deck:'egg',items,units:[0,1,2,3].map(i=>({
  id:'u'+i,lessons:[{id:'l'+i,items:items.slice(i*4,i*4+4).map(w=>w.id)}]}))};
test('four distinct answers, reading restrictions and large lessons',()=>{
  for(const kind of ['meaning','word','audio','reading','hv']){
    const q=question({word:items[0],part},kind);
    assert.equal(q.kind,kind);assert.equal(q.choices.length,4);assert.equal(new Set(q.choices).size,4);
    assert.ok(q.choices.includes(q.answer));
  }
  assert.equal(readable({w:'花',r:'カ, ケ'}),false);
  assert.equal(readable({w:'あさ',r:'あさ'}),false);
  for(const n of [5,10,17]){
    const {questions,pairs}=makeQuiz(items.slice(0,n).map(word=>({word,part})),true);
    assert.equal(pairs.length,5);
    assert.ok(questions.length+1>=10&&questions.length+1<=15);
    assert.equal(new Set([...questions,...pairs].map(q=>q.word.id)).size,n);
  }
});
test('unit review does not introduce new cards after studying a lesson',()=>{
  const ids=items.map(w=>w.id);
  const cards=Object.fromEntries(ids.slice(0,10).map(id=>[id,[1,today,0,0,SELF,partId,now]]));
  assert.deepEqual(cupWords(ids,cards).sort(),ids.slice(0,10).sort());
  assert.equal(cupWords(ids,{}).length,12);
});
test('review counts each due word once including matches',()=>{
  for(const size of [1,5,10,12]){
    const entries=items.slice(0,size).map(word=>({word,part}));
    const {questions,pairs}=makeQuiz(entries);
    assert.deepEqual([...questions,...pairs].map(e=>e.word.id).sort(),entries.map(e=>e.word.id).sort());
  }
});
test('quick check works after one lesson and never introduces unseen words',()=>{
  const ids=items.slice(0,6).map(w=>w.id);
  const one={...part,units:[{id:'one',lessons:[{items:items.map(w=>w.id)}]}]};
  const cards=Object.fromEntries(ids.map(id=>[id,[1,today,0,0,SELF,partId,now]]));
  assert.deepEqual(quickSix(one,cards,today).sort(),ids);
  delete cards.w1;
  assert.deepEqual(quickSix(one,cards,today),[]);
});
test('quick check interleaves two words each from the three weakest known units',()=>{
  const cards=Object.fromEntries(items.map(({id},i)=>[id,[1,today,0,0,i>=12?SELF:WRONG,partId,now]]));
  assert.deepEqual(quickSix(part,{},today),[]);
  assert.deepEqual(unitMap(part,cards)[3].groups,[0,0,0,4]);
  const six=quickSix(part,cards,today);
  assert.equal(new Set(six).size,6);
  for(const i of [0,1,2])assert.equal(six.filter(id=>Math.floor(Number(id.slice(1))/4)===i).length,2);
});
test('lessons without Hán Việt cycle through four valid question types',()=>{
  const pool={...part,items:items.map(({hv,...w})=>w)};
  const {questions}=makeQuiz(pool.items.map(word=>({word,part:pool})),true);
  for(const q of questions){
    assert.ok(['meaning','word','reading','audio'].includes(q.kind));
    assert.ok(q.choices.includes(q.answer));
  }
});
test('bundle reads raw JSON and gzip, rejects incorrect formats and missing references',()=>{
  const data={format:'polyglot-vocab-bundle-v1',index:{format:'polyglot-vocab-v1',decks:[{id:'egg',parts:[{id:partId,file:partId+'.json',items:items.length,lessons:4}]}]},parts:{[partId]:part}};
  const bytes=Buffer.from(JSON.stringify(data));
  for(const input of [bytes,gzipSync(bytes)])assert.deepEqual(parseBundle(input),data);
  assert.throws(()=>parseBundle(Buffer.from('{}')));
  assert.throws(()=>parseBundle(Buffer.from(bytes.toString().replace('"w0"','"missing"'))));
});
const file='packs/ja/web/vocab/index.json';
test('real index and every lesson reference when private files exist',{skip:!fs.existsSync(file)},()=>{
  const index=JSON.parse(fs.readFileSync(file));
  assert.deepEqual(index.decks.map(d=>d.id),['egg','khang','sach']);
  for(const d of index.decks)for(const m of d.parts){
    const p=JSON.parse(fs.readFileSync('packs/ja/web/vocab/'+m.file));
    const ids=new Set(p.items.map(w=>w.id));
    assert.equal(ids.size,m.items);
    assert.equal(pathOf(p).length,m.units+m.lessons);
    assert.ok(pathOf(p).every(l=>l.items.every(id=>ids.has(id))));
  }
});
const bundle='../Polyglot Studio 0.4.0/Tu-vung-Polyglot.vocab.json.gz';
test('phone bundle when available',{skip:!fs.existsSync(bundle)},()=>{
  const data=parseBundle(fs.readFileSync(bundle));
  assert.equal(Object.keys(data.parts).length,29);
  assert.equal(Object.values(data.parts).reduce((s,p)=>s+p.items.length,0),38596);
});

test('same-day repetitions have no XP, pending writes reach backups and quota errors can be retried',async t=>{
  const storage=new Map(),events=[];
  let full=false;
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    key:i=>[...storage.keys()][i],get length(){return storage.size;},
    getItem:k=>storage.get(k)??null,
    setItem(k,v){if(full)throw Error('quota');storage.set(k,v);}
  }});
  globalThis.window={setTimeout,dispatchEvent:e=>events.push(e.type)};
  t.after(()=>{
    delete globalThis.window;
    delete globalThis.localStorage;
    if(saved)Object.defineProperty(globalThis,'localStorage',saved);
  });
  answer('w1',partId,'reading',false,false);
  const initial=stats().total;
  answer('w1',partId,'reading',true,false);
  assert.equal(stats().total,initial);
  assert.equal(study().errors.w1.kind,'reading');
  assert.ok(study().cards.w1[4]&REPEAT);
  activity({exam:1,self:1},'test-q');
  const once=stats().total;
  activity({exam:1,self:1},'test-q');
  assert.equal(stats().total,once);
  full=true;
  assert.equal(flush(),false);
  assert.ok(events.includes('pg-full'));
  full=false;
  const backup=JSON.parse(await api.exportProgressBackup());
  for(const key of [keys.cards,keys.badges,keys.errors,keys.history,keys.seen])assert.ok(backup.client_state[key]);
  const before=new Map(storage);
  await api.importProgressBackup(JSON.stringify(backup),'merge');
  assert.deepEqual(storage,before);
  await api.importProgressBackup(JSON.stringify({format:'polyglot-backup-v1',mode:'web',client_state:{}}),'merge');
  assert.deepEqual(storage,before);
  backup.client_state[keys.history]=JSON.stringify({[today]:{lessons:-1}});
  await assert.rejects(api.importProgressBackup(JSON.stringify(backup),'merge'));
  assert.deepEqual(storage,before);
});

test('tidyMeaning drops repeated glosses and keeps the rest unchanged',()=>{
  const cases=[
    ['duỗi ra, đưa tay ra; gửi đi, gửi đi; nộp','duỗi ra, đưa tay ra; gửi đi; nộp'],
    ['Xin lỗi, xin lỗi','Xin lỗi'],
    ['sự hồi sinh; sự phục hồi, sự hồi sinh','sự hồi sinh; sự phục hồi'],
    ['tự hào về, tự hào về; tự hào về','tự hào về'],
    ['Phái cử , phái cử','Phái cử'],
    ['nói (lịch sự, khiêm tốn), nói (lịch sự, khiêm tốn)','nói (lịch sự, khiêm tốn)'],
    ['dài 1,5 m, dài','dài 1,5 m, dài'],
    ['a, b; c','a, b; c'],
    ['ăn (cơm, cháo), uống','ăn (cơm, cháo), uống'],
    ['',''],
  ];
  for(const [input,output] of cases)assert.equal(tidyMeaning(input),output);
});
test('goalOf maps old goals to the 100/200/400 scale',()=>{
  assert.equal(goalOf({}),200);
  assert.equal(goalOf({goal:20}),100);
  assert.equal(goalOf({goal:50}),200);
  assert.equal(goalOf({goal:100}),100);
  assert.equal(goalOf({goal:400}),400);
  assert.equal(goalOf({goal:999}),200);
});
test('backup accepts a daily goal of 400 XP',()=>{
  const data=readStudy(k=>k===keys.prefs?JSON.stringify({goal:400}):null);
  assert.equal(data.prefs.goal,400);
});
