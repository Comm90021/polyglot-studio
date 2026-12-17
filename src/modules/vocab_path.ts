import { loadIndex, loadPart, pathOf, type Index, type Part } from '../core/vocab_decks';
import { cupWords, quickSix, shuffle, unitMap, type Entry } from '../core/vocab_questions';
import { dueCards } from '../core/vocab_srs';
import { localDay } from '../core/daily';
import { study, preferences, stats, save } from '../core/hoc/progress';
import { badgeTitles } from '../core/hoc/rules';
import { store, type RouteId } from '../core/store';
import { esc, showToast } from '../core/ui';
import { icon } from '../core/icons';
import { renderVocab } from './vocab';
import { bindImport, importCard } from './vocab_import';
import { errorLabels, session } from './vocab_session';
import { soundButton } from './vui';

const deckNames:Record<string,string>={egg:'JLPT N5–N1',khang:'18.000 Khang',sach:'Sách luyện thi'};
export function chosen(index:Index) {
  const all=index.decks.flatMap(d=>d.parts);
  return all.find(p=>p.id===study().prefs.part)||all.find(p=>p.id==='egg-'+store.examLevel)||all[0];
}
export function nextLesson(part:Part){
  const s=study(),path=pathOf(part);
  return path.find(l=>l.id===s.prefs.resume&&!s.done[l.id])||path.find(l=>!s.done[l.id]);
}
export function ring(percent:number){
  return `<i class="ring" style="--amt:${percent}%"><span>${percent>0&&percent<1?'&lt;1':Math.floor(percent)}%</span></i>`;
}
export function meter(percent:number){
  return `<div class="track"><i style="width:${Math.min(100,percent)}%"></i></div>`;
}
function entries(part:Part,ids:string[]):Entry[]{
  const words=new Map(part.items.map(w=>[w.id,w]));
  return ids.flatMap(id=>words.has(id)?[{word:words.get(id)!,part}]:[]);
}
async function resolveWords(ids:string[],errors=false) {
  const s=study();
  const parts=new Map<string,string[]>();
  for(const id of ids) {
    const key=errors?s.errors[id].part:s.cards[id][5];
    if(!parts.has(key))parts.set(key,[]);
    parts.get(key)!.push(id);
  }
  return (await Promise.all([...parts].map(async ([part,list])=>entries(await loadPart(part),list)))).flat();
}
type Go=(intent:string)=>void;
function bind(root:HTMLElement,go:Go){
  root.querySelectorAll<HTMLElement>('[data-open]').forEach(b=>b.onclick=()=>go(b.dataset.open!));
}
function pathView(root:HTMLElement,index:Index,part:Part,go:Go){
  const s=study(),deck=index.decks.find(d=>d.id===part.deck)!;
  const counts=new Map<string,number>();
  for(const id of Object.keys(s.done)){
    if(!/-\d+$/.test(id))continue;
    const p=id.slice(0,id.lastIndexOf('-'));
    counts.set(p,1+(counts.get(p)||0));
  }
  const progress=(p:typeof deck.parts)=>{
    const ratio=p.reduce((n,i)=>n+(counts.get(i.id)||0),0)/p.reduce((n,i)=>n+i.lessons,0);
    return Math.min(100,ratio*100);
  };
  const lastPart=(d:Index['decks'][number])=>d===deck?part.id:
    d.parts.find(p=>p.id===s.prefs.lastParts?.[d.id])?.id||
    (d.id==='egg'&&d.parts.find(p=>p.level===store.examLevel)?.id)||d.parts[0].id;
  const active=nextLesson(part);
  const focus=part.units.findIndex(u=>u.id===active?.id||u.lessons.some(l=>l.id===active?.id));
  const due=dueCards(s.cards,localDay()).length;
  root.innerHTML=`<div class="decks">${index.decks.map(d=>`<button data-part="${lastPart(d)}" aria-pressed="${d===deck}">
    ${ring(progress(d.parts))}<span>${deckNames[d.id]}</span></button>`).join('')}</div>
    <div class="parts ${deck.id==='egg'?'levels':''}">${deck.parts.map(p=>`<button data-part="${p.id}" aria-pressed="${p.id===part.id}">${esc(p.title)} ${ring(progress([p]))}</button>`).join('')}</div>
    <div class="path-tools"><button data-open="due">${icon('refresh')} Ôn đến hạn · ${due}</button>
      <button data-open="quick">${icon('target')} Kiểm tra nhanh 6 câu</button></div>
    <label class="unit-select">Chủ điểm <select aria-label="Đến chủ điểm">${part.units.map((u,i)=>`<option value="${i}">${i+1}. ${esc(u.title)}</option>`).join('')}</select></label>
    <div class="road"></div>`;
  bind(root,go);
  root.querySelectorAll<HTMLElement>('[data-part]').forEach(b=>b.onclick=()=>{
    preferences({part:b.dataset.part!,lastParts:{...s.prefs.lastParts,[part.deck]:part.id}});go('');
  });
  const selected=root.querySelector<HTMLElement>('.parts [aria-pressed=true]')!;
  selected.parentElement!.scrollLeft=selected.offsetLeft-selected.parentElement!.offsetLeft-6;
  const road=root.querySelector<HTMLElement>('.road')!;
  const select=root.querySelector('select')!;
  function paint(at:number,scroll=true){
    select.value=String(at);
    const offsets=[0,46,70,46,0,-46,-70,-46];
    const from=Math.max(at-1,0),end=Math.min(at+2,part.units.length);
    road.innerHTML=(from?'<button data-jump="'+(from-1)+'">↑ Chủ điểm trước</button>':'')+part.units.slice(from,end).map((unit,j)=>{
      const lessons=[...unit.lessons,{id:unit.id,title:'Ôn chủ điểm',items:[]}];
      return `<section class="unit tone-${(from+j)%4}" data-unit="${from+j}"><header><span><small>${esc(part.title)} · ${from+j+1} / ${part.units.length}</small>
      <b>${esc(unit.title)}</b></span><strong>${lessons.filter(l=>s.done[l.id]).length} / ${lessons.length}</strong></header>
      ${lessons.map((l,i)=>{
        const x=offsets[i%8],dx=offsets[(i+1)%8]-x;
        const here=l.id===active?.id,done=s.done[l.id],cup=unit.id===l.id;
        const n=Number(l.id.split('-').at(-1));
        return `<div class="step ${done?'complete':here?'current':''}" style="--x:${x}px">
          ${cup?'':`<i style="height:${Math.hypot(dx,94)}px;transform:rotate(${-Math.atan2(dx,94)}rad)"></i>`}
          <button data-open="lesson:${l.id}"><span class="disc">${cup?'🏆':done?'✓':here?icon('play'):n}</span>
          <span class="caption ${x>0?'west':''}"><b>${here?(s.prefs.resume===l.id?'HỌC TIẾP':'BẮT ĐẦU'):cup?done?'Đã ôn':'Ôn tập':'Bài '+n}</b>
          <span lang="ja">${esc(l.title)}</span></span></button></div>`;
      }).join('')}</section>`;
    }).join('')+(end<part.units.length?' <button data-jump="'+end+'">Chủ điểm tiếp ↓</button>':'');
    bind(road,go);
    road.querySelectorAll<HTMLElement>('[data-jump]').forEach(b=>b.onclick=()=>paint(Number(b.dataset.jump)));
    if(scroll)requestAnimationFrame(()=>{
      const current=road.querySelector<HTMLElement>(`[data-unit="${at}"] .current`);
      const target=current||road.querySelector<HTMLElement>(`[data-unit="${at}"]`);
      if(!target)return;
      if(!current||target.getBoundingClientRect().bottom>innerHeight-90)target.scrollIntoView({block:current?'center':'start'});
    });
  }
  select.onchange=()=>paint(Number(select.value));
  paint(Math.max(0,focus));
}

function statistics(root:HTMLElement,part:Part){
  const s=study(),view=stats(),cards=Object.values(s.cards);
  const colors=['#929ca9','#df5757','#e8ac43','#229872'];
  root.innerHTML=`<div class="panel"><h2>Cấp ${view.level} · ${view.total} XP</h2>
    <p>${cards.length} từ đã học · ${cards.filter(c=>c[0]>=4).length} từ nhớ lâu · Kỷ lục ${view.longest} ngày</p>
    <div class="tags">${Object.keys(s.badges).map(id=>`<span>${esc(badgeTitles[id])}</span>`).join('')}</div></div>
    <div class="panel"><h2>Bản đồ chủ điểm · ${esc(part.title)}</h2>
    <div class="legend">${['Chưa làm','Cần làm lại','Đúng có gợi ý','Tự làm đúng'].map((v,i)=>`<span><i style="background:${colors[i]}"></i>${v}</span>`).join('')}</div>
    ${unitMap(part,s.cards).map(({unit,groups})=>`<div class="mapline"><b>${esc(unit.title)}</b><div>${groups.map((n,i)=>`<span style="flex:${n};background:${colors[i]}"></span>`).join('')}</div>
      <small>${groups.join(' · ')}</small></div>`).join('')}</div>`;
}

function notebook(root:HTMLElement,index:Index,go:Go,today:boolean){
  const s=study();
  let filter='',limit=30,all=false,kind='';
  async function draw(){
    const ids=Object.keys(s.errors).filter(id=>{
      const e=s.errors[id];
      return !e.deleted&&(all||!e.fixed)&&(!today||e.day===localDay())&&e.part.startsWith(filter)&&(!kind||errorLabels[e.kind]===kind);
    }).sort((a,b)=>s.errors[b].at-s.errors[a].at);
    root.innerHTML=`<section class="panel"><div class="filters"><select aria-label="Bộ từ"><option value="">Mọi bộ từ</option>
      ${index.decks.map(d=>`<option value="${d.id}" ${filter===d.id?'selected':''}>${deckNames[d.id]}</option>`).join('')}</select>
      <select aria-label="Loại lỗi"><option value="">Mọi loại lỗi</option>${[...new Set(Object.values(errorLabels))].map(label=>`<option ${label===kind?'selected':''}>${label}</option>`).join('')}</select>
      <label><input type="checkbox" data-fixed ${all?'checked':''}> Cả lỗi đã chữa</label>
      <label><input type="checkbox" data-day ${today?'checked':''}> Hôm nay</label></div>
      <button class="cta" ${ids.length?'':'disabled'}>Ôn lại sổ lỗi · ${Math.min(20,ids.length)} từ</button>
      <div class="error-list">${ids.length?'Đang mở sổ…':'Chưa có lỗi cần ôn.'}</div></section>`;
    const list=root.querySelector<HTMLElement>('.error-list')!;
    const [deck,category]=root.querySelectorAll('select');
    deck.onchange=()=>{filter=deck.value;void draw();};
    category.onchange=()=>{kind=category.value;void draw();};
    root.querySelector<HTMLInputElement>('[data-fixed]')!.onchange=()=>{all=!all;void draw();};
    root.querySelector<HTMLInputElement>('[data-day]')!.onchange=()=>{today=!today;void draw();};
    root.querySelector<HTMLButtonElement>('.cta')!.onclick=()=>go('errors:'+shuffle(ids).slice(0,20).join(','));
    if(!ids.length)return;
    try{
      const items=await resolveWords(ids.slice(0,limit),true);
      list.innerHTML=items.map(({word:w,part},i)=>{
        const e=s.errors[w.id];
        return `<article><b lang="ja">${esc(w.w)}　${esc(w.r)}</b><p>${esc(w.m)}</p>
          <small>${esc(part.title)} · ${esc(errorLabels[e.kind])} · ${esc(e.day)}</small>
          <input aria-label="Ghi chú" placeholder="Ghi chú" maxlength="300" value="${esc(e.note||'')}" data-note="${i}">
          <button data-fix="${i}">${e.fixed?'Cần ôn lại':'Đã chữa'}</button>
          <button data-open="errors:${w.id}">Làm lại</button><button data-delete="${i}">Xóa</button></article>`;
      }).join('')+(ids.length>limit?'<button data-more>Xem thêm</button>':'');
      bind(list,go);
      list.querySelectorAll<HTMLElement>('[data-more]').forEach(b=>b.onclick=()=>{limit+=30;void draw();});
      list.querySelectorAll<HTMLElement>('article').forEach((a,i)=>{
        const e=s.errors[items[i].word.id];
        const update=()=>{e.at=Date.now();save('errors');};
        const input=a.querySelector('input')!;
        input.oninput=()=>{e.note=input.value;update();};
        a.querySelector<HTMLElement>('[data-fix]')!.onclick=()=>{e.fixed=!e.fixed;update();void draw();};
        a.querySelector<HTMLElement>('[data-delete]')!.onclick=()=>{if(confirm('Xóa mục này khỏi sổ lỗi?')){e.deleted=true;update();void draw();}};
      });
    }catch{list.textContent='Thiếu học liệu. Hãy nhập lại bộ từ gốc.';}
  }
  void draw();
}

export async function renderPath(root:HTMLElement,navigate:(r:RouteId)=>void){
  const intent=store.subIntent;
  store.subIntent='';
  const go:Go=next=>{store.subIntent=next==='home'?'':next;navigate(next==='home'?'dashboard':'vocab');};
  const tab=intent.startsWith('vocab_')?1:intent==='book'||intent==='today'?2:intent==='stats'?3:0;
  root.innerHTML=`<div class="pg path"><header><h1>Từ vựng</h1><button data-sound></button></header>
    <div class="path-tabs">${['Lộ trình','Sổ từ & quét lưới','Sổ lỗi','Thống kê'].map((v,i)=>`<button aria-pressed="${tab===i}" data-open="${['','vocab_grid','book','stats'][i]}">${v}</button>`).join('')}</div>
    <div class="path-body">Đang mở lộ trình…</div></div>`;
  bind(root,go);
  soundButton(root.querySelector('[data-sound]')!);
  const area=root.querySelector<HTMLElement>('.path-body')!;
  if(tab===1){store.subIntent=intent;area.classList.add('legacy');return renderVocab(area);}
  const index=await loadIndex();
  if(!root.isConnected)return;
  function missing(){
    area.innerHTML=importCard;
    bindImport(area,()=>go(''));
  }
  if(!index)return missing();
  if(tab===2)return notebook(area,index,go,intent==='today');
  const s=study(),day=localDay();
  try{
    if(intent==='due'||intent.startsWith('errors:')){
      const due=intent==='due';
      const ids=due?dueCards(s.cards,day).slice(0,20):intent.slice(7).split(',');
      if(ids.length){
        const words=await resolveWords(ids,!due);
        if(!root.isConnected)return;
        if(words.length)return session(root,words,due?'Ôn đến hạn':'Ôn sổ lỗi',go,{errors:!due});
      }
      showToast(due?'Hôm nay chưa có từ đến hạn.':'Không tìm thấy từ cần ôn.');
    }
    const lid=intent.startsWith('lesson:')?intent.slice(7):'';
    const meta=index.decks.flatMap(d=>d.parts).find(p=>lid.startsWith(p.id+'-'))||chosen(index);
    const part=await loadPart(meta.id);
    if(!root.isConnected)return;
    if(tab===3)return statistics(area,part);
    if(intent==='quick'){
      const ids=quickSix(part,s.cards,day);
      if(ids.length)return session(root,entries(part,ids),'Kiểm tra nhanh',go,{quick:true});
      showToast('Học ít nhất 6 từ trong phần này để kiểm tra nhanh.');
    }
    const lesson=pathOf(part).find(l=>l.id===lid);
    if(lesson){
      const cup=part.units.some(u=>u.id===lid);
      const ids=cup?cupWords(lesson.items,s.cards):lesson.items;
      return session(root,entries(part,ids),cup?lesson.title:part.title+' · Bài '+Number(lid.split('-').at(-1)),go,{lesson});
    }
    pathView(area,index,part,go);
  }catch{missing();showToast('Chưa mở được bài. Kiểm tra lại gói từ vựng.');}
}
