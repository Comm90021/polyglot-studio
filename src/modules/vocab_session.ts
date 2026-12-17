import { pathOf, type Lesson, type Word } from '../core/vocab_decks';
import { kana, makeQuiz, parseRuby, question, shuffle, type Entry, type Question } from '../core/vocab_questions';
import { localDay } from '../core/daily';
import { activity, answer, preferences, save, stats, study, flush } from '../core/hoc/progress';
import { phatAm } from '../core/hoc/am-thanh';
import { esc, speakText } from '../core/ui';
import { speakOnce, ttsPlayer } from '../core/tts';
import { icon } from '../core/icons';
import { mochi, celebrate, soundButton } from './vui';

let stop:(()=>void)|undefined;
export function releaseSession(){stop?.();stop=undefined;}
export const errorLabels:Record<string,string>={meaning:'Không biết nghĩa',word:'Không biết nghĩa',audio:'Nghe sót',reading:'Sai cách đọc',hv:'Nhầm Hán Việt'};

const speaker=(text:string)=>`<button class="say" aria-label="Đọc to" data-say="${esc(text)}"><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2"><path d="M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8m3-11q7 7 0 14"/></svg></button>`;
function ruby(text:string) {
  return parseRuby(text).map(t=>{
    const base=esc(t.text);
    const html=t.reading?`<ruby>${base}<rt>${esc(t.reading)}</rt></ruby>`:base;
    return t.bold?`<strong>${html}</strong>`:html;
  }).join('');
}
function face(w:Word,back:boolean){
  const types:Record<string,string>={N:'Danh từ',V:'Động từ',Adv:'Phó từ','A-na':'Tính từ な','A-no':'Tính từ の','A-i':'Tính từ い','A-taru':'Tính từ たる'};
  const pos=w.pos?.replace(/\b(N|V|Adv|A-na|A-no|A-i|A-taru)\b/g,key=>types[key]);
  const accent=[pos,w.acc&&'Trọng âm '+w.acc,w.hv&&'Hán Việt · '+w.hv].filter(Boolean).map(v=>`<span>${esc(v!)}</span>`).join('');
  const term=back&&!w.kj&&w.r!==w.w?(w.w.length>6||w.r.length>10?
    `<span class="long-reading">${esc(w.r)}</span>${esc(w.w)}`:
    `<ruby>${esc(w.w)}<rt>${esc(w.r)}</rt></ruby>`):esc(w.w);
  return `<article class="word-face">
    <div class="term"><b lang="ja">${term}</b>${speaker(pronunciation(w))}</div>
    ${back&&w.kj?`<div class="on-reading">Âm On · <b lang="ja">${esc(w.r)}</b></div>`:''}
    ${back?`<div class="tags">${accent}</div><h2>${esc(w.m)}</h2>
      ${[w.add,w.note,w.syn&&'Đồng nghĩa · '+w.syn,w.ant&&'Trái nghĩa · '+w.ant].filter(Boolean).map(s=>`<p>${esc(s!)}</p>`).join('')}
      ${(w.ex||[]).slice(0,2).map(e=>`<div class="example">${speaker(e.ja.replaceAll('**',''))}<div lang="ja">${ruby(e.fu||e.ja)}</div><small>${esc(e.vi)}</small></div>`).join('')}`:
    '<p>Bạn nhớ cách đọc và nghĩa của từ này chứ?</p>'}
  </article>`;
}
const pronunciation=(w:Word)=>w.kj?w.r.replace(/,\s*/g,'、'):kana(w)?w.r:w.w;
const labels={meaning:'Chọn nghĩa đúng',word:'Chọn từ phù hợp',reading:'Chọn cách đọc',hv:'Chọn âm Hán Việt',audio:'Bạn nghe thấy từ nào?'};
const format=(t:number)=>Math.floor(t/60)+':'+String(t%60).padStart(2,'0');

export function session(root:HTMLElement,entries:Entry[],title:string,go:(intent:string)=>void,
  {lesson,quick=false,errors=false}:{lesson?:Lesson,quick?:boolean,errors?:boolean}) {
  releaseSession();
  const s=study(),part=entries[0].part;
  const cup=lesson&&part.units.some(u=>u.id===lesson.id);
  const learn=!!lesson&&!cup;
  const {questions,pairs}=makeQuiz(entries,learn,quick);
  if(errors){
    questions.forEach((q,i)=>{
      const kind=s.errors[q.word.id]?.kind;
      if(kind&&Object.hasOwn(labels,kind))questions[i]=question(q,kind as Question['kind']);
    });
  }
  let pos=learn&&s.prefs.resume===lesson?.id?Math.min(entries.length-1,s.prefs.position||0):0;
  const initial=stats().total,start=Date.now();
  let inactive=0,pausedAt=document.hidden?start:0;
  const fixes:Question[]=[];
  const results=new Map<string,[number,number]>();
  let step=0,correct=0,total=0,fresh=0,minutes=0;
  let phase=learn?0:1,hidden=false;
  const elapsed=()=>Math.max(0,Math.floor(((pausedAt||Date.now())-start-inactive)/1000));
  const onVisibility=()=>{
    if(document.hidden)pausedAt=Date.now();
    else if(pausedAt){inactive+=Date.now()-pausedAt;pausedAt=0;}
    tick();
  };
  const tick=(final=false)=>{
    const t=elapsed();
    const now=final?Math.round(t/60):Math.floor(t/60);
    if(now>minutes)activity({minutes:now-minutes});
    minutes=now;
    const clock=root.querySelector<HTMLElement>('[data-clock]');
    if(clock)clock.textContent=hidden?'◷':format(t);
  };
  const timer=setInterval(tick,1000);
  document.addEventListener('visibilitychange',onVisibility);
  let started=pos>0;
  function shortcut(e:KeyboardEvent){
    if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||document.querySelector('dialog[open]'))return;
    if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,select,[contenteditable=true]')&&e.key!=='Escape')return;
    const key=e.key.toLowerCase();
    const selector=/^[1-4]$/.test(key)?'[data-pick="'+(Number(key)-1)+'"]':
      key==='h'?'.hint':key==='escape'?'[data-quit]':
      key==='enter'||key===' '?'[data-continue],[data-next]':'';
    if(!selector)return;
    const button=find(selector);
    if(!button||button.disabled)return;
    e.preventDefault();
    if(!e.repeat)button.click();
  }
  document.addEventListener('keydown',shortcut);
  stop=()=>{
    document.removeEventListener('keydown',shortcut);
    document.removeEventListener('visibilitychange',onVisibility);
    clearInterval(timer);tick(true);ttsPlayer.stop();flush();
  };
  const find=(selector:string)=>root.querySelector<HTMLButtonElement>(selector)!;
  function wire() {
    root.querySelectorAll<HTMLButtonElement>('[data-say]').forEach(b=>b.onclick=ev=>{
      ev.stopPropagation();speakText(b.dataset.say!);
    });
  }
  function frame(content:string,count:string,percent:number) {
    window.scrollTo(0,0);
    root.innerHTML=`<div class="pg session">
      <header class="session-bar"><button data-quit>× Thoát</button><b>${esc(title)}</b>
      <button data-sound></button><button data-clock title="Ẩn hoặc hiện đồng hồ"></button></header>
      <div class="stages">${['Học','Làm','Chữa'].map((t,i)=>`<b class="${i===phase?'active':''}">${t}</b>`).join('')}<strong>${count}</strong></div>
      <div class="track"><i style="width:${percent}%"></i></div>
      <small class="shortcuts-help">1–4 chọn đáp án · Enter / Space lật thẻ hoặc tiếp tục · H gợi ý · Esc thoát</small>${content}</div>`;
    tick();
    find('[data-clock]').onclick=()=>{hidden=!hidden;tick();};
    find('[data-quit]').onclick=()=>{
      if(!(started||total)||confirm('Thoát buổi học? Các câu đã trả lời được lưu. Phần làm bài sẽ bắt đầu lại khi vào bài.'))go('');
    };
    soundButton(find('[data-sound]'));
    wire();
  }
  function flash(back=false){
    if(back)started=true;
    const w=entries[pos].word;
    preferences({part:part.id,resume:lesson!.id,position:pos});
    frame(`<div class="flash ${back?'back':''}">${face(w,back)}</div>
      <div class="flash-actions"><button data-prev ${pos?'':'disabled'}>‹ Trước</button>
      <button class="cta" data-next>${!back?'Lật thẻ':pos+1===entries.length?'Bắt đầu làm bài':'Từ tiếp theo'} ${icon('arrow')}</button></div>
      <label class="auto"><input type="checkbox" ${s.prefs.auto?'checked':''}> Tự đọc từ mới</label>`,
      (pos+1)+' / '+entries.length,100*(pos+1)/entries.length);
    const flip=()=>{
      if(!back)flash(true);
      else if(++pos<entries.length)flash();
      else {phase=1;ask();}
    };
    find('[data-next]').onclick=flip;
    find('.flash').onclick=()=>flash(!back);
    find('[data-prev]').onclick=()=>{pos--;flash();};
    const auto=root.querySelector('input')!;
    auto.onchange=()=>{preferences({auto:auto.checked});if(auto.checked)speakText(pronunciation(w));};
    if(!back&&s.prefs.auto)speakText(pronunciation(w));
  }
  function record(q:Question,ok:boolean,helped:boolean){
    const independent=ok&&!helped;
    if(phase===1){
      total++;
      if(independent)correct++;
      if(quick){
        const unit=part.units.find(u=>u.lessons.some(l=>l.items.includes(q.word.id)))!;
        const result=results.get(unit.title)||[0,0];
        result[0]+=Number(independent);result[1]++;
        results.set(unit.title,result);
      }
    }
    if(!independent)fixes.push({...q,choices:shuffle(q.choices)});
    if(answer(q.word.id,q.part.id,q.kind,ok,helped))fresh++;
    phatAm(ok?'ting':'chuong');
  }
  function feedback(q:Question,ok:boolean,helped:boolean,next:()=>void){
    record(q,ok,helped);
    const area=find('.feedback');
    area.className='feedback '+(ok?'right-answer':'bad-answer');
    area.innerHTML=`<div role="status"><b>${ok?helped?'Đúng nhờ gợi ý':'Chính xác!':'Chưa đúng'}　<span lang="${['meaning','hv'].includes(q.kind)?'vi':'ja'}">${esc(q.answer)}</span></b>
      ${!ok||helped?'<small>Sẽ hỏi lại ở chặng Chữa</small>':''}</div>
      ${face(q.word,true)}<button class="cta" data-continue>Tiếp tục ${icon('arrow')}</button>`;
    wire();
    find('[data-continue]').onclick=next;
    area.scrollIntoView({block:'nearest'});
  }
  function ask(){
    if(phase===1&&step===questions.length){
      if(pairs.length)return matching();
      phase=2;
    }
    const q=phase===2?fixes.shift():questions[step++];
    if(!q)return finish();
    const {word:w,kind}=q;
    const prompt=kind==='audio'?speaker(w.r):esc(kind==='word'?w.m:w.w);
    let helped=false;
    frame(`<section class="challenge"><h2>${labels[kind]}</h2><div lang="${kind==='word'?'vi':'ja'}" class="prompt ${kind==='word'?'vi':''}">${prompt}</div>
      <button class="hint">Gợi ý</button><div class="answers">
      ${q.choices.map((v,i)=>`<button data-pick="${i}" lang="${kind==='meaning'||kind==='hv'?'vi':'ja'}" class="${v.length>32?'long-answer':''}">${esc(v)}</button>`).join('')}</div></section><div class="feedback"></div>`,
      phase===2?'Còn '+(fixes.length+1):step+' / '+(questions.length+Number(!!pairs.length)),
      phase===2?100:100*step/(questions.length+Number(!!pairs.length)));
    if(kind==='audio'){
      const play=find('.prompt [data-say]');
      play.onclick=()=>void speakOnce(w.r,'ja-JP',1,()=>{
        if(!play.isConnected||find('[data-continue]'))return;
        const useMeaning=w.r===w.w;
        find('.challenge h2').textContent=useMeaning?labels.word:'Chọn từ theo cách đọc';
        const prompt=find('.prompt');
        prompt.lang=useMeaning?'vi':'ja';
        prompt.classList.toggle('vi',useMeaning);
        prompt.textContent=useMeaning?w.m:w.r;
      });
      play.click();
    }
    find('.hint').onclick=()=>{
      started=true;
      helped=true;
      if(kind==='meaning'&&w.r!==w.w)find('.hint').lang='ja';
      find('.hint').textContent=kind==='meaning'&&w.r!==w.w?w.r:'Bắt đầu bằng “'+[...q.answer][0]+'…”';
    };
    const buttons=root.querySelectorAll<HTMLButtonElement>('[data-pick]');
    buttons.forEach((btn,i)=>btn.onclick=()=>{
      const ok=q.choices[i]===q.answer;
      for(const button of buttons)button.disabled=true;
      find('.hint').disabled=true;
      buttons[q.choices.indexOf(q.answer)].classList.add('yes');
      if(!ok)btn.classList.add('no');
      feedback(q,ok,helped,ask);
    });
  }
  function matching(){
    const left=shuffle(pairs),right=shuffle(pairs);
    const done=new Set<Entry>();
    function board(){
      if(done.size===pairs.length){phase=2;ask();return;}
      let chosen:Entry|undefined,helped=false;
      const col=(list:Entry[],key:'w'|'m')=>`<div>${list.map((e,i)=>`<button lang="${key==='w'?'ja':'vi'}" data-${key}="${i}" ${done.has(e)?'disabled':''}>${esc(e.word[key])}</button>`).join('')}</div>`;
      frame(`<section class="challenge"><h2>Ghép từ với nghĩa</h2><p>Chọn từ bên trái, rồi chọn nghĩa bên phải.</p>
        <button class="hint" disabled>Gợi ý</button>
        <div class="pairs">${col(left,'w')}${col(right,'m')}</div></section><div class="feedback"></div>`,done.size+' / 5',100);
      const hint=find('.hint');
      hint.onclick=()=>{
        if(!chosen)return;
        helped=true;
        hint.textContent=chosen.word.r+' · '+chosen.word.m.slice(0,3)+'…';
      };
      root.querySelectorAll<HTMLButtonElement>('[data-w]').forEach((b,i)=>b.onclick=()=>{
        if(helped)return;
        started=true;
        chosen=left[i];
        hint.disabled=false;
        root.querySelectorAll('[data-w]').forEach(el=>el.classList.toggle('chosen',el===b));
      });
      root.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b,i)=>b.onclick=()=>{
        if(!chosen)return;
        const ok=chosen===right[i];
        const q=question(chosen,'meaning');
        done.add(chosen);
        if(ok&&!helped){record(q,true,false);board();}
        else{
          root.querySelectorAll<HTMLButtonElement>('.challenge button').forEach(btn=>btn.disabled=true);
          b.classList.add(ok?'yes':'no');
          feedback(q,ok,helped,board);
        }
      });
    }
    board();
  }
  function finish(){
    releaseSession();
    const path=pathOf(part);
    if(lesson){
      if(s.prefs.resume===lesson.id)preferences({resume:undefined,position:0});
      if(!s.done[lesson.id]){
        s.done[lesson.id]=localDay();
        save('done');
        const unitDone=part.units.some(u=>s.done[u.id]&&u.lessons.every(l=>s.done[l.id]));
        activity(cup?{cups:1}:{lessons:1},undefined,path.every(l=>s.done[l.id])?part.id:undefined,unitDone);
      }
    }
    flush();
    document.querySelector('.xp-toast')?.remove();
    const next=lesson?(path[path.findIndex(l=>l.id===lesson.id)+1]||path.find(l=>!s.done[l.id])):undefined;
    const view=stats(),gain=view.total-initial;
    root.innerHTML=`<section class="pg session summary">${mochi}<h1>${quick&&correct===6?'Đúng cả 6 câu!':'Hoàn thành buổi học!'}</h1>
      <p>${esc(title)} · 🔥 Chuỗi ${view.current} ngày</p><div class="scores">
      ${[[Math.round(100*correct/total)+'%','Tự làm đúng · '+correct+'/'+total],['+'+gain,'XP'],[fresh,'Từ mới'],[format(elapsed()),'Thời gian']].map(([v,k])=>`<div><b>${v}</b>${k}</div>`).join('')}</div>
      ${[...results].map(([u,[a,b]])=>`<p>${esc(u)} · ${a}/${b}</p>`).join('')}
      <button class="cta" data-next>${next?'Bài tiếp':'Về lộ trình'} ${icon('arrow')}</button>
      <button data-home>Về Hôm nay</button></section>`;
    window.scrollTo(0,0);
    find('[data-next]').onclick=()=>go(next?'lesson:'+next.id:'');
    find('[data-home]').onclick=()=>go('home');
    if(!lesson||!gain)celebrate();
  }
  if(learn)flash();else ask();
}
