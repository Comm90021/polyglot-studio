import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { grammarDeck, searchKey, mergeGrammar, dueCards, rateCard, levels } from '../src/core/grammar.ts';

const item={id:'N3-001',pattern:'こと',meaning:'việc',sections:[['Công thức','V + こと']]};
const deck=entries=>grammarDeck({format:'polyglot-grammar-v1',entries});
test('grammar accepts private libraries and rejects broken or duplicate entries',()=>{
  assert.equal(deck([item])[0].id,item.id);
  assert.throws(()=>deck([item,item]));
  assert.throws(()=>deck([{...item,id:'constructor'}]));
  assert.throws(()=>deck([{...item,sections:[{}]}]));
  assert.throws(()=>grammarDeck({format:'polyglot-backup-v1'}));
});
test('grammar search folds Vietnamese but preserves Japanese dakuten',()=>{
  assert.equal(searchKey('ĐÃ  TỪNG'),searchKey('da tung'));
  assert.equal(searchKey('～こと が ある'),searchKey('ことがある'));
  assert.notEqual(searchKey('が'),searchKey('か'));
});
test('grammar review intervals use local days, with incomplete cards first',()=>{
  const t=new Date(2026,11,31,23,30);
  const state=rateCard({},true,t);
  assert.equal(state.due,'2027-01-01');
  assert.equal(rateCard(state,true,t).due,'2027-01-03');
  const retry=rateCard(state,false,t);
  assert.equal(retry.due,'2026-12-31');
  const other={...item,id:'N2-001'};
  assert.deepEqual(dueCards([other,item],{[item.id]:state},'2026-12-31'),[other]);
  assert.deepEqual(dueCards([other,item],{[item.id]:retry},'2026-12-31'),[item,other]);
});
test('phone review and PC bookmark merge independently and repeatedly',()=>{
  const a={[item.id]:{star:true,starAt:20,step:1,due:'2026-10-01',reviewed:15}};
  const b={[item.id]:{star:false,starAt:12,step:2,due:'2026-11-01',reviewed:22}};
  const c=mergeGrammar(a,b);
  assert.deepEqual(c,mergeGrammar(b,a));
  assert.deepEqual(c,mergeGrammar(c,b));
  assert.deepEqual(c[item.id],{star:true,starAt:20,step:2,due:'2026-11-01',reviewed:22});
});
const file='packs/ja/web/grammar.json';
test('all grammar cards have stable unique IDs, formulas and usage',{skip:!fs.existsSync(file)},()=>{
  const cards=grammarDeck(JSON.parse(fs.readFileSync(file,'utf8')));
  assert.deepEqual(levels.map(l=>cards.filter(e=>e.id.startsWith(l)).length),[78,132,182,197,253]);
  for(const card of cards){
    assert.ok(card.sections.some(([label])=>label==='Công thức'));
    assert.ok(card.sections.some(([label])=>label.startsWith('Cách dùng')));
  }
});
