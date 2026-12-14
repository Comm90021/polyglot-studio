import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { plan, tally, record, needsPractice, budgets, localDay, tracks } from '../src/core/daily.ts';

test('daily journal keeps first choice, help and corrections separate',()=>{
 const w={};
 record(w,'1',2,3,false,2300);
 record(w,'1',3,3,false,400);
 record(w,'2',1,1,true,800);
 record(w,'3',1,1,false,1200);
 w.helped=true;
 record(w,'4',1,1,false,1100);
 assert.deepEqual(tally([w]),{first:1,total:4,assisted:2,fixed:1});
 assert.equal(w.answers['1'].ms,2300);
 assert.equal(w.answers['1'].pick,2);
 assert.equal(needsPractice(w),true);
 assert.equal(needsPractice({result:'Cần tập lại'}),true);
 assert.equal(needsPractice({result:'Đã nói được'}),false);
 assert.equal(needsPractice({marks:[0]}),true);
});
test('schedules use local dates and allocate the promised time',()=>{
 assert.equal(localDay(new Date(2026,11,14,0,1)),'2026-12-14');
 for(const [duration, mins] of Object.entries(budgets)) {
   assert.equal(mins.reduce((a,b)=>a+b),Number(duration));
   assert.ok(mins.every(n=>n>0));
   assert.equal(Math.max(...mins),mins[0]);
 }
});
const path='packs/ja/web/daily.json';
test('private pack links: every day, first week, book keys, and local audio', {skip:!fs.existsSync(path)},()=>{
 const data=JSON.parse(fs.readFileSync(path,'utf8'));
 assert.equal(data.n1.length,88);
 assert.equal(data.kaiwa.length,142);
 assert.equal(data.n1.find(t=>t.id==='20.04').page,435);
 assert.equal(data.kaiwa.find(t=>t.id==='02.03').page,57);
 assert.equal(data.talk.flatMap(t=>t.lines).length,684);
 for(const b of data.n1){
   assert.equal(b.choices.length,4);assert.ok(b.answer>=1&&b.answer<=4&&b.solution&&b.prompt);
   assert.ok(!b.body.includes('#### Lời giải'));
 }
 for(const d of data.talk) for(const l of d.lines) assert.ok(fs.statSync('packs/ja/'+l.file).size>0);
 for(const level of ['N1','N2']) for(const n of [0,1,2,3,4,5,6,7,8,9,20,31,103,206,365]) for(const duration of [10,30,60]){
   const items=plan(data,level,n,duration);
   assert.deepEqual(items.map(x=>x.kind),tracks);
   assert.ok(items.every(x=>x.title&&x.id&&x.info));
   if(duration===10)assert.ok(items[1].unit.seconds>0&&items[1].unit.seconds<=45);
 }
 assert.equal(plan(data,'N1',0,30)[0].unit.no,'65');
 assert.equal(plan(data,'N1',0,30)[0].unit.ids.length,2);
 assert.equal(plan(data,'N1',2,30)[2].dialogue.id,'37');
 assert.equal(plan(data,'N1',1,30)[1].unit.ids.length,11);
});
import { mergeJournals } from '../src/core/daily.ts';
test('PC and phone merge without repeating answers or losing an activity',()=>{
 const read={done:true,answers:{a:{pick:1,correct:false,ms:991}}};
 const pc={day:'2026-12-14',n:0,tasks:{read,listen:{marks:[1,16],ms:30000}}};
 const phone={day:pc.day,n:0,tasks:{listen:{marks:[16,25],ms:60000,spot:59},talk:{done:true}}};
 const merged=mergeJournals(pc,phone);
 assert.ok(merged.tasks.talk.done && merged.tasks.read.done);
 assert.deepEqual(merged.tasks.listen.marks,[1,16,25]);
 assert.equal(merged.tasks.listen.spot,59);
 assert.deepEqual(tally(Object.values(merged.tasks)),tally(Object.values(mergeJournals(merged,phone).tasks)));
});
