import { localDay } from '../core/daily';
import { icon, type Icon } from '../core/icons';
import { store, type RouteId } from '../core/store';
import { esc } from '../core/ui';
import { loadIndex, loadPart, type Part } from '../core/vocab_decks';
import { dueCards } from '../core/vocab_srs';
import { activity, preferences, study, stats, GOALS, goalOf } from '../core/hoc/progress';
import { hash, nextJLPT } from '../core/hoc/rules';
import { phatAm } from '../core/hoc/am-thanh';
import { chosen, nextLesson, ring, meter } from './vocab_path';
import { importCard, bindImport } from './vocab_import';
import { mochi, popup, reduced, soundButton } from './vui';

type Start=(route:RouteId,intent?:string)=>void;
function wheel(start:Start,lesson:string,due:number){
  const actions:[string,RouteId,string][]=[
    ['Từ mới','vocab',lesson],['Ôn từ','vocab',due?'due':lesson],['Ngữ pháp','grammar','grammar_review'],
    ['Đọc hiểu','read',''],['Nghe hiểu','listen',''],['Luyện đề','exam','exam_practice']
  ];
  if(store.activePackId!=='ja'){
    actions[1]=['Ôn từ','vocab','vocab_srs'];
    actions[2]=['Trắc nghiệm','vocab','vocab_quiz'];
  }
  const dlg=popup(`<section><button data-close aria-label="Đóng">×</button><h2>Hôm nay học gì?</h2>
    <div class="wheel-wrap"><div class="wheel">${actions.map(([label],i)=>`<b style="transform:rotate(${60*i}deg)">${label}</b>`).join('')}</div></div>
    <div class="result" aria-live="polite"></div><button class="cta" data-spin>Quay ngay</button></section>`);
  const spin=dlg.querySelector<HTMLButtonElement>('[data-spin]')!;
  const disc=dlg.querySelector<HTMLElement>('.wheel')!,out=dlg.querySelector<HTMLElement>('.result')!;
  let angle=0;
  spin.onclick=()=>{
    spin.disabled=true;
    out.textContent='';
    const index=Math.floor(Math.random()*6),time=reduced()?50:3000;
    angle=(Math.ceil(angle/360)+5)*360-60*index+Math.random()*36-18;
    disc.style.transition=`transform ${time}ms cubic-bezier(.12,.63,.18,1)`;
    disc.style.transform=`rotate(${angle}deg)`;
    activity({spin:1});
    if(time>50)for(let i=0;i<20;i++)setTimeout(()=>{if(dlg.open)phatAm('tach');},time*(i/20)**1.6);
    setTimeout(()=>{
      if(!dlg.open)return;
      phatAm('ting');
      const [label,route,intent]=actions[index];
      out.innerHTML=`<h3>${index===1&&store.activePackId==='ja'?due?'Ôn từ đến hạn':'Chưa có từ đến hạn · Học từ mới':label}</h3><button class="cta">Bắt đầu ${icon('arrow')}</button>`;
      out.querySelector('button')!.onclick=()=>{dlg.close();start(route,intent);};
      spin.className='';spin.textContent='Quay lại lần nữa';spin.disabled=false;
    },time);
  };
}
const notes=['Mỗi ngày một chút, từ khó cũng thành quen.','Đọc to một lần rồi thử nói lại nhé!','Thử nhớ nghĩa trước khi lật thẻ nhé!','Học xong, thử đặt một câu của riêng bạn.','Hôm nay mình cùng học thêm vài từ nhé!'];
const levels=['N5','N4','N3','N2','N1'];
const goalHint:Record<number,string>={100:'≈ ½ bài',200:'≈ 1 bài',400:'≈ 2 bài'};
function goalButtons(selected:number){
  return GOALS.map(g=>`<button data-goal="${g}" aria-pressed="${g===selected}">${g} XP<small>${goalHint[g]}</small></button>`).join('');
}
function setup(level:string,goal:number){
  return `<div class="intro">${mochi}<small>Lộ trình từ vựng</small><h2>Bạn ôn cấp nào?</h2>
    <div class="choose">${levels.map(l=>`<button data-lv="${l}" aria-pressed="${l===level}">${l}</button>`).join('')}</div>
    <h2>Mục tiêu mỗi ngày?</h2><div class="choose">${goalButtons(goal)}</div>
    <button class="cta" data-ready>Tạo lộ trình ${icon('arrow')}</button></div>`;
}
function hero(part:Part,day:string) {
  const next=nextLesson(part);
  const cup=part.units.some(u=>u.id===next?.id);
  const words=new Map(part.items.map(w=>[w.id,w.w]));
  const preview=next?.items.slice(0,10).map(id=>`<span>${esc(words.get(id)!)}</span>`).join(' ');
  return `<div class="continue">${mochi}<small>Học tiếp · ${esc(part.title)} ${next&&!cup?'· Bài '+Number(next.id.split('-').at(-1)):''}</small>
    <h2 lang="ja">${next?esc(next.title):'Đã xong phần này!'}</h2><p lang="ja">${preview||'Chọn phần tiếp theo để học thêm từ mới.'}</p>
    <button class="cta" data-start>${next?(next.id===study().prefs.resume?'HỌC TIẾP':'BẮT ĐẦU'):'MỞ LỘ TRÌNH'} ${icon('arrow')}</button>
    <div class="note">${notes[hash('mochi|'+day)%notes.length]}</div></div>`;
}
export async function hub(root:HTMLElement,navigate:(r:RouteId)=>void,daily:boolean) {
  const target=document.createElement('section');
  target.className='pg hub';
  root.querySelector('header')!.after(target);
  const start:Start=(r,intent='')=>{
    if(!daily&&(r==='read'||r==='listen')){
      intent=r==='listen'?'exam_listen':'';
      r=r==='read'?'reader':'exam';
    }
    store.subIntent=intent;navigate(r);
  };
  const day=localDay(),s=study(),v=stats(day),exam=nextJLPT(day);
  const due=dueCards(s.cards,day).length,goal=goalOf(s.prefs);
  const errors=Object.values(s.errors).filter(e=>e.day===day&&!e.deleted&&!e.fixed).length;
  const ja=store.activePackId==='ja';
  const index=ja?await loadIndex():undefined;
  const part=index&&s.prefs.part?await loadPart(chosen(index).id).catch(()=>undefined):undefined;
  if(!target.isConnected)return;
  const next=part&&nextLesson(part),lesson=next?'lesson:'+next.id:'';
  const icons:Icon[]=['cards','target','book'];
  target.innerHTML=`<div class="status">
    <button data-xp><b>⚡ Cấp ${v.level}</b>${meter(100*v.rest/v.needed)}<small>${v.rest} / ${v.needed} XP</small></button>
    <div><b>🔥 ${v.current} ngày</b><small class="${v.atRisk?'risk':''}">${v.atRisk?'Học để giữ chuỗi!':'Chuỗi ngày'}</small></div>
    <button data-target>${ring(Math.floor(100*Math.min(1,v.today/goal)))}<span><b>${v.today}/${goal} XP</b><small>Mục tiêu ngày</small></span></button>
    <div><b>${icon('calendar')} ${exam.days} ngày</b><small>JLPT · ${exam.date.split('-').reverse().join('/')}</small></div>
    <button data-sound></button></div>
    <div class="hub-grid"><div class="focus">
      ${!ja?`<div class="continue">${mochi}<small>Học tiếp</small><h2>Từ vựng · ${esc(store.activePack!.manifest.name)}</h2><button class="cta" data-start>BẮT ĐẦU</button></div>`:
        part?hero(part,day):index&&!s.prefs.part?setup(chosen(index).level,goal):importCard}
      ${ja&&index?`<div class="shortcuts"><button data-due>${icon('refresh')} Ôn đến hạn · ${due} từ</button><button data-errors>${icon('wrong')} Lỗi hôm nay · ${errors}</button></div>`:''}
    </div><section class="tasks panel"><header><h2>Nhiệm vụ ngày</h2><b>${v.tasks.filter(t=>t.done).length}/3</b></header>
      ${v.tasks.map((t,i)=>`<button data-task="${i}"><span>${icon(t.done?'check':icons[i])}</span><div>${t.label}${meter(100*t.count/t.target)}</div><small>${Math.min(t.count,t.target)}/${t.target}</small></button>`).join('')}
      <strong>★　+40 XP khi đủ 3 nhiệm vụ</strong>
      <button class="surprise" data-wheel>${icon('shuffle')} Hôm nay học gì?</button></section></div>`;
  const btn=(sel:string)=>target.querySelector<HTMLButtonElement>(sel)!;
  soundButton(btn('[data-sound]'));
  bindImport(target,()=>start('dashboard'));
  const choose=(selector:string)=>target.querySelectorAll<HTMLButtonElement>(selector).forEach(b=>b.onclick=()=>{
    target.querySelectorAll(selector).forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
  });
  if(btn('[data-ready]')){
    choose('[data-lv]');choose('[data-goal]');
    btn('[data-ready]').onclick=()=>{
      const level=btn('[data-lv][aria-pressed=true]').dataset.lv!;
      preferences({part:'egg-'+level,goal:Number(btn('[data-goal][aria-pressed=true]').dataset.goal)});
      if(['N1','N2'].includes(level))store.selectLevel(level);
      start('dashboard');
    };
  }
  if(btn('[data-start]'))btn('[data-start]').onclick=()=>start('vocab',lesson);
  if(btn('[data-due]')){
    btn('[data-due]').onclick=()=>start('vocab','due');
    btn('[data-errors]').onclick=()=>start('vocab','today');
  }
  btn('[data-wheel]').onclick=()=>wheel(start,lesson,due);
  btn('[data-xp]').onclick=btn('[data-target]').onclick=()=>{
    const dlg=popup(`<section><button data-close aria-label="Đóng">×</button>${mochi}<h2>Cấp ${v.level} · ${v.total} XP</h2>
      <p>Còn ${v.needed-v.rest} XP để lên cấp · Kỷ lục ${v.longest} ngày</p>
      <h3>Mục tiêu mỗi ngày</h3><div class="choose">${goalButtons(goal)}</div>
      <p>Tự làm đúng +10 · Đúng có gợi ý +6 · Sai +4</p><p>Hoàn thành bài mới +60 · Huy hiệu +30</p></section>`);
    dlg.querySelectorAll<HTMLButtonElement>('[data-goal]').forEach(b=>b.onclick=()=>{
      preferences({goal:Number(b.dataset.goal)});dlg.close();start('dashboard');
    });
  };
  v.tasks.forEach((t,i)=>btn(`[data-task="${i}"]`).onclick=()=>{
    switch(t.key){
      case 'exam':return start('exam','exam_practice');
      case 'grammar':return start('grammar','grammar_review');
      case 'read':case 'listen':return start(t.key);
      default:return start('vocab',t.key==='due'?'due':lesson);
    }
  });
}
