import { activity } from '../core/hoc/progress';
import { hub } from './hub';
import { api } from '../core/bridge';
import { esc, showToast } from '../core/ui';
import { icon, type Icon, levelTabs } from '../core/icons';
import { store, type RouteId } from '../core/store';
import { budgets, localDay, tracks, plan, tally, needsPractice, bookLesson, dialogueLesson, sceneLesson, examLesson,
  type DailyData, type Journal, type Lesson, type Level, type Track, type Minutes } from '../core/daily';
import { renderLesson, type Session } from './daily_lesson';

let data: DailyData | undefined;
let dispose: (()=>void) | undefined;
export function releaseDaily() { dispose?.(); dispose=undefined; }
export function dailyAvailable(){ return !!data; }
export async function prepareDaily() {
  try {
    const url=await api.loadPackAssetUrl('ja','web/daily.json');
    const res=await fetch(url);
    if(!res.ok || !res.headers.get('Content-Type')?.includes('json')) return;
    const pack=await res.json();
    if(pack.n1?.length && pack.kaiwa?.length && pack.talk?.length && pack.exams?.N1 && pack.exams?.N2) data=pack;
  } catch { /* Optional private library. Other language packs keep the existing dashboard. */ }
}
const titles:Record<Track,string>={read:'Đọc hiểu',listen:'Luyện nghe',talk:'Kaiwa',words:'Ôn từ'};
const icons:Record<Track,Icon>={read:'book',listen:'headphones',talk:'chat',words:'cards'};
const jp:Record<Track,string>={read:'読解',listen:'聴解',talk:'会話',words:'語彙'};
const keyFor=(lv:Level,date:string)=>'pg_daily_'+lv+'_'+date;
const load=(key:string):Journal|undefined=>{
  try { return JSON.parse(localStorage.getItem(key)||'null')||undefined; } catch { return undefined; }
};
function getJournal(level:Level) {
  const day=localDay();
  const existing=load(keyFor(level,day));
  if(existing) return existing;
  const history=Object.keys(localStorage).filter(k=>k.startsWith('pg_daily_'+level+'_')&&k<keyFor(level,day)).sort();
  const last=load(history.at(-1)||'');
  const n=last ? last.n+Number(Object.keys(last.tasks).length>0) : 0;
  const j:Journal={day,n,minutes:last?.minutes||30,tasks:{}};
  return j;
}
const weekDates=()=>{
  const now=new Date();
  return Array.from({length:7},(_,i)=>{
    const d=new Date(now); d.setDate(now.getDate()-(now.getDay()+6)%7+i);
    return {label:['T2','T3','T4','T5','T6','T7','CN'][i],date:localDay(d),num:d.getDate()};
  });
};

export async function renderDaily(root:HTMLElement,navigate:(route:RouteId)=>void) {
  releaseDaily();
  if(!data) return;
  const pack=data;
  const level:Level=store.examLevel==='N2'?'N2':'N1';
  const journal=getJournal(level);
  const save=()=>{
    try {localStorage.setItem(keyFor(level,journal.day),JSON.stringify(journal));}
    catch { showToast('Không lưu được tiến độ. Kiểm tra dung lượng trình duyệt.'); }
  };
  const lessons=plan(pack,level,journal.n,journal.minutes);
  const find=(id:string)=> {
    const [type,code]=id.split('/');
    if(type==='article' && code==='N1-034')return plan(pack,'N1',2,30)[0];
    if(type==='n1')return bookLesson(pack.n1.find(t=>t.id===code)!);
    if(type==='talk')return dialogueLesson(pack.talk.find(t=>t.id===code)!);
    if(type==='scene')return sceneLesson(pack.kaiwa.find(t=>t.id===code)!);
    if(type==='read'||type==='listen'){
      const units=pack.exams[code.startsWith('n1')?'N1':'N2'][type];
      return examLesson(units.find(u=>u.ids[0]===code)!,type);
    }
    return lessons.find(t=>t.id===id);
  };
  for(const [key,id] of Object.entries(journal.selected||{})) {
    try {
      const lesson=find(id);
      if(lesson && lesson.kind===key) lessons[tracks.indexOf(lesson.kind)]=lesson;
    } catch { /* Ignore an obsolete local lesson selection after pack updates. */ }
  }
  if(lessons[2].dialogue && !journal.wordList){
    lessons[3].dialogue=lessons[2].dialogue;
    lessons[3].info='Thẻ ôn tập · Hội thoại '+lessons[2].dialogue.id;
  }
  const done=lessons.filter(t=>journal.tasks[t.id]?.done).length;
  const next=lessons.find(t=>t.kind===journal.active&&!journal.tasks[t.id]?.done)||lessons.find(t=>!journal.tasks[t.id]?.done);
  const budget=(k:Track)=>budgets[journal.minutes][tracks.indexOf(k)];
  function go(route:RouteId,intent=''){store.subIntent=intent;navigate(route);}
  const buttons=(el:HTMLElement)=>{
    el.querySelectorAll<HTMLElement>('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go as RouteId,b.dataset.intent));
  };
  function shelf(tab:string) {
    const isListening=tab==='listen';
    const rows=tab==='n1'?pack.n1.map(bookLesson):tab==='scene'?pack.kaiwa.map(sceneLesson):
      tab==='talk'?pack.talk.map(dialogueLesson):pack.exams[level][isListening?'listen':'read'].map(u=>examLesson(u,isListening?'listen':'read'));
    const dialog=document.createElement('dialog');
    dialog.className='ds-sheet';
    dialog.innerHTML=`<div class="ds-sheet-head"><h2>${({n1:'Sách đọc N1',scene:'Kaiwa theo tình huống',talk:'Hội thoại có bản thu',read:'Đọc hiểu '+level,listen:'Nghe '+level} as Record<string,string>)[tab]}</h2><button class="btn">Đóng</button></div>
      <input type="search" class="input" placeholder="Tìm trong ${rows.length} bài…" aria-label="Tìm bài"><div class="ds-scroll"></div>`;
    root.append(dialog);
    const input=dialog.querySelector('input')!;
    const list=dialog.querySelector<HTMLElement>('.ds-scroll')!;
    const filter=()=>{
      const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/g,'d');
      const text=normalize(input.value);
      list.innerHTML=rows.map((l,i)=>{
        const sub=[l.info,l.scene?.chapter||l.book?.chapter].filter(Boolean).join(' · ');
        if(!normalize([l.title,sub,l.unit?.paper,l.unit?.ids[0]].join(' ')).includes(text))return '';
        return `<button class="ds-row" data-index="${i}"><span><small>${esc(sub)}</small><strong>${esc(l.title)}</strong></span>${icon(journal.tasks[l.id]?.done?'check':'right')}</button>`;
      }).join('')||'<p>Không tìm thấy bài phù hợp.</p>';
      list.querySelectorAll<HTMLElement>('[data-index]').forEach(b=>b.onclick=()=>{
        const item=rows[Number(b.dataset.index)];
        (journal.selected??={})[item.kind]=item.id;
        journal.active=item.kind;
        save();dialog.close();go(item.kind);
      });
    };
    dialog.querySelector('button')!.onclick=()=>dialog.close();
    dialog.onclose=()=>dialog.remove();input.oninput=filter;filter();dialog.showModal();
  }
  function bindShelves() {
    root.querySelectorAll<HTMLElement>('[data-shelf]').forEach(b=>b.onclick=()=>shelf(b.dataset.shelf!));
  }
  function link(label:string,ico:Icon,route:RouteId,intent='') {
    return `<button class="ds-tool" data-go="${route}" data-intent="${intent}">${icon(ico)}<span>${label}</span>${icon('right')}</button>`;
  }
  const grammarLink=`<button data-go="grammar" class="ds-tool">${icon('grammar')}<span>Ngữ pháp N5 – N1<small>Tra cứu và ôn mẫu câu mỗi ngày</small></span>${icon('right')}</button>`;
  const bookLinks=`<button data-shelf="n1" class="ds-tool">${icon('book')}<span>Sách N1<small>${pack.n1.length} bài đọc có lời giải</small></span>${icon('right')}</button>
      <button data-shelf="scene" class="ds-tool">${icon('chat')}<span>Kaiwa theo tình huống<small>${pack.kaiwa.length} bài trong 21 chương</small></span>${icon('right')}</button>
      <button data-shelf="talk" class="ds-tool">${icon('headphones')}<span>Hội thoại có bản thu<small>${pack.talk.length} bài đóng vai</small></span>${icon('right')}</button>`;
  root.classList.add('ds');
  if(store.route==='library'){
    root.innerHTML=`<div class="ds-head"><h1>Kho học liệu</h1>${levelTabs(['N1','N2'],level)}</div>
    <div class="ds-library"><section><h2>Sách của tôi</h2>${grammarLink}${bookLinks}${link('Bài đọc & từ điển','book','reader')}${link('Báo, EPUB & TXT','news','media')}</section>
    <section><h2>Luyện thi ${level}</h2>${link('Bộ đề JLPT','file','exam','exam_hub')}${link('Bốc đề thi thử','shuffle','exam','exam_draw')}
    ${link('Ôn câu sai','wrong','exam','exam_wrong')}${link('Đã đánh dấu','star','exam','exam_starred')}</section>
    <section><h2>Ghi nhớ</h2>${link('Từ vựng','cards','vocab')}${link('Ôn từ đến hạn','refresh','vocab','due')}
    ${link('Trắc nghiệm từ vựng','target','vocab','vocab_quiz')}${link('Gói & Cài đặt','settings','packs')}</section></div>`;
  } else if(store.route==='dashboard'){
    const dayLabel=new Date().toLocaleDateString('vi-VN',{weekday:'long',day:'numeric',month:'long'});
    const days=weekDates().map(d=>({...d,j:load(keyFor(level,d.date))}));
    const results=days.flatMap(d=>Object.entries(d.j?.tasks||{}));
    const stats=tally(results.map(([,w])=>w));
    const previous=Object.keys(localStorage).filter(k=>k.startsWith('pg_daily_'+level+'_')&&k<keyFor(level,journal.day)).sort().slice(-7);
    const reviewBank=new Map<string,Lesson>();
    for(const key of previous)for(const [id,work] of Object.entries(load(key)?.tasks||{})){
      if(!needsPractice(work)){reviewBank.delete(id);continue;}
      try{const item=find(id);if(item)reviewBank.set(id,item);}catch{ /* Old pack entry */ }
    }
    const revisit=[...reviewBank.values()].reverse().filter(item=>!journal.tasks[item.id]?.done).slice(0,3);
    const achieved=results.filter(([,w])=>w.done).length;
    const cur=next||lessons[0];
    const active=journal.tasks[cur.id];
    const resume=!!active || done>0;
    const i=tracks.indexOf(cur.kind);
    root.innerHTML=`<header class="ds-head"><div><h1>Hôm nay</h1><span>${esc(dayLabel[0].toUpperCase()+dayLabel.slice(1))}</span></div></header>
      <div class="ds-head daily-level"><h2>Bài học trong ngày</h2>${levelTabs(['N1','N2'],level)}</div>
      <section class="ds-hero"><div>
      <div class="ds-over">${next?`Bài ${i+1} / 4　·　${titles[cur.kind]}　${jp[cur.kind]}`:'Hoàn thành　·　4 / 4'}</div>
      <h2>${next?esc(cur.title):'Hẹn gặp lại ngày mai!'}</h2>
      <p>${next?esc(cur.info):'Bạn đã hoàn thành buổi học hôm nay.'}</p>
      <button class="ds-start" data-go="${next?cur.kind:'library'}">${next?(resume?'Tiếp tục học':'Bắt đầu học'):'Mở kho học liệu'}${icon('arrow')}</button></div></section>
      <div class="ds-columns"><section class="ds-plan"><header><h2>Buổi học</h2>
        <div class="ds-times" role="group" aria-label="Thời lượng buổi học">${([10,30,60] as const).map(m=>`<button data-mins="${m}" aria-pressed="${journal.minutes===m}">${m} phút</button>`).join('')}</div>
      </header>
      <div class="ds-steps">${lessons.map((t,idx)=>{
        const completed=journal.tasks[t.id]?.done;
        return `<button class="ds-step ${completed?'done':''}" data-go="${t.kind}">
          <span class="ds-badge ${t.kind}">${icon(completed?'check':icons[t.kind])}</span>
          <span><strong>${titles[t.kind]}</strong><small>${esc(t.title)}</small></span>
          <span class="ds-time">${completed?'Đã học':budget(t.kind)+' phút'}</span>${icon('right')}</button>`;
      }).join('')}</div>
      <div class="ds-grammar-link">${grammarLink}</div>
      ${revisit.length?`<section class="ds-revisit"><h2>Ôn lại từ buổi trước</h2><p class="ds-note">Câu sai, bài cần gợi ý hoặc đoạn nghe đã lưu</p>
        ${revisit.map((t,i)=>`<button class="ds-tool" data-revisit="${i}">${icon(icons[t.kind])}<span>${esc(t.title)}<small>${esc(t.info)}</small></span>${icon('right')}</button>`).join('')}</section>`:''}</section>
      <aside><section class="ds-week"><header><h2>Tuần này</h2><small>${achieved} hoạt động</small></header>
        <div class="ds-days">${days.map(d=>`<div class="${d.date===journal.day?'today':''}"><small>${d.label}</small><b>${d.j&&Object.values(d.j.tasks).some(w=>w.done)?icon('check'):d.num}</b></div>`).join('')}</div>
        <div class="ds-meter"><span>Hôm nay</span><b>${done} / 4</b></div>
        <div class="ds-bars">${lessons.map(t=>`<i class="${journal.tasks[t.id]?.done?'filled':''}"></i>`).join('')}</div>
        ${stats.total?`<p class="ds-note">Tuần này · Tự làm đúng ${stats.first}/${stats.total} lần đầu · Đã sửa ${stats.fixed} · Có gợi ý hoặc đoán ${stats.assisted}</p>`:''}</section>
        <section class="ds-books"><h2>Sách của tôi</h2>${bookLinks}</section>
      </aside></div>`;
    void hub(root,navigate,true);
    root.querySelectorAll<HTMLElement>('[data-revisit]').forEach(btn=>btn.onclick=()=>{
      const item=revisit[Number(btn.dataset.revisit)];
      (journal.selected??={})[item.kind]=item.id;
      for(const k of previous.slice().reverse()){
        const old=load(k)?.tasks[item.id];
        if(!old)continue;
        if(old.marks?.length && !journal.tasks[item.id])journal.tasks[item.id]={marks:[...old.marks],spot:Math.max(0,old.marks[0]-3)};
        break;
      }
      save();go(item.kind);
    });
    root.querySelectorAll<HTMLElement>('[data-mins]').forEach(btn=>btn.onclick=()=>{
      const m=Number(btn.dataset.mins) as Minutes;
      if(m===journal.minutes)return;
      // Keep work already started when changing the time budget.
      for(const l of lessons) if(journal.tasks[l.id] && l.kind!=='words') (journal.selected??={})[l.kind]=l.id;
      journal.minutes=m; save(); void renderDaily(root,navigate);
    });
  } else {
    const lesson=lessons.find(l=>l.kind===store.route);
    if(!lesson) return;
    journal.active=lesson.kind;
    const work=journal.tasks[lesson.id]??={};
    save();
    const ac=new AbortController();
    const cleanups:(()=>void)[]=[];
    dispose=()=>{ac.abort();cleanups.forEach(fn=>fn());};
    const session:Session={root, data:pack,level,journal,lesson,work,budget:budget(lesson.kind),save,go,shelf,
      name:titles[lesson.kind], signal:ac.signal, cleanup:fn=>cleanups.push(fn),
      finish:()=>{
        if(!work.done)activity({[lesson.kind]:1,minutes:Math.round((work.ms||0)/60000)},'daily:'+level+':'+lesson.id);
        work.done=true;
        const remaining=lessons.find(t=>!journal.tasks[t.id]?.done);
        journal.active=remaining?.kind;
        save(); go(remaining?.kind||'dashboard');
      }};
    try {await renderLesson(session);} catch(e) {
      if(ac.signal.aborted)return;
      root.innerHTML=`<h1>Chưa mở được bài học</h1><p>${esc(String(e))}</p><button class="btn" data-go="dashboard">Về hôm nay</button>`;
    }
  }
  buttons(root);bindShelves();
  root.querySelectorAll<HTMLElement>('[data-level]').forEach(b=>b.onclick=()=>{
    store.selectLevel(b.dataset.level!);void renderDaily(root,navigate);
  });
}
