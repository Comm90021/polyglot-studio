import { api } from '../core/bridge';
import { record, tally, type Level, type Track, type Journal, type Lesson, type Work, type DailyData, type Word } from '../core/daily';
import { renderSafeExamHtml, isListeningPrintedOptions } from '../core/exam_logic';
import { icon } from '../core/icons';
import { type RouteId, store } from '../core/store';
import { ttsPlayer } from '../core/tts';
import { esc, openDictPopup, showToast, speakText } from '../core/ui';
import type { ExamQuestion } from '../core/types';

export interface Session {
  root:HTMLElement; data:DailyData; level:Level; journal:Journal; lesson:Lesson; work:Work;
  budget:number; save:()=>void; go:(r:RouteId,i?:string)=>void; shelf:(t:string)=>void; name:string;
  signal:AbortSignal; cleanup:(fn:()=>void)=>void; finish:()=>void;
}
type Q={ id:string; label:string; prompt:string; options:string[]; answer:number; note:string; image?:string; source?:ExamQuestion };
const clock=(seconds:number)=>Math.floor(seconds/60)+':'+String(Math.floor(seconds)%60).padStart(2,'0');
const inline=(text:string)=>esc(text).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>');
function textBlocks(raw:string) {
  return raw.split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{
    if(l.startsWith('#### ')) return `<h3>${inline(l.slice(5))}</h3>`;
    if(l.startsWith('>')) {
      const value=l.slice(1).trim();
      const match=value.match(/^(.{1,16})：(.+)$/);
      if(match)return `<p class="ds-turn"><b>${inline(match[1])}</b><span lang="ja">${inline(match[2])}</span><button data-say="${esc(match[2])}" aria-label="Nghe bằng giọng máy">${icon('headphones')}</button></p>`;
      return `<p lang="ja">${inline(value)}</p>`;
    }
    return `<p>${inline(l)}</p>`;
  }).join('');
}
function formatRows(text:string, selectable=false) {
  const lines=text.replace(/<br\s*\/?>|<\/?p>/gi,'\n').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  let output='';
  const format=(v:string)=>renderSafeExamHtml(v);
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(line.includes('│')){
      const rows:string[][]=[];
      while(i<lines.length&&lines[i].includes('│')) {
        rows.push(lines[i].split('│').map(c=>c.trim()));i++;
      }
      i--;
      // Some source tables omit the label for the first column, or use a merged first column.
      const cols=Math.max(...rows.map(r=>r.length));
      for(let j=0;j<rows.length;j++){
        if(rows[j].length===cols-1)rows[j].unshift(j>1?rows[j-1][0]:'');
      }
      output+=`<div class="ds-gridscroll" tabindex="0"><table>${rows.map((cells,r)=>`<tr>${cells.map(v=>r?`<td>${format(v)}</td>`:`<th>${format(v)}</th>`).join('')}</tr>`).join('')}</table></div>`;
    }else output+=`<p ${selectable?`data-line="${i}" tabindex="0" role="button" aria-pressed="false"`:''}>${format(line)}</p>`;
  }
  return output;
}
function pageButton(key:string,page:number,label='Mở sách gốc') {
  return `<button class="ds-minor" data-pdf="${key}" data-page="${page}">${icon('book')} ${label} · tr. ${page}</button>`;
}
function timeSession(s:Session) {
  const {work,root,signal}=s;
  let before=performance.now();
  let counting=!document.hidden;
  const tick=()=>{
    const now=performance.now();
    if(counting&&!work.done)work.ms=(work.ms||0)+(now-before);
    before=now;counting=!document.hidden;
    const el=root.querySelector('[data-elapsed]');
    if(el)el.textContent=clock((work.ms||0)/1000);
  };
  const commit=()=>{tick();s.save();};
  const timer=window.setInterval(tick,1000);
  const persist=window.setInterval(commit,12000);
  document.addEventListener('visibilitychange',commit,{signal});
  window.addEventListener('pagehide',commit,{signal});
  s.cleanup(()=>{clearInterval(timer);clearInterval(persist);commit();ttsPlayer.stop();});
}
export async function renderLesson(s:Session) {
  const {root,lesson:l,work:w}=s;
  const tab:Record<Track,string>={read:'<button data-shelf="n1">Sách N1</button><button data-shelf="read">Chọn đề</button><button data-go="reader">Bài đọc</button>',
    listen:'<button data-shelf="listen">Chọn bài nghe</button><button data-go="exam" data-intent="exam_listen">Luyện đề</button>',
    talk:'<button data-shelf="scene">Tình huống</button><button data-shelf="talk">Hội thoại</button>',
    words:'<button data-go="vocab" data-intent="vocab_srs">Thẻ ôn tập</button>'};
  root.innerHTML=`<div class="ds-top"><button data-go="dashboard" aria-label="Về hôm nay">‹ Hôm nay</button><span>${s.name}</span>
    <div>${tab[l.kind]}</div></div>
    <div class="ds-lesson-head"><div><h1>${esc(l.title)}</h1><small>${esc(l.info)}</small></div>
    <div class="ds-elapsed">${icon('clock')}<span data-elapsed>${clock((w.ms||0)/1000)}</span> / ${s.budget} phút</div></div>
    <div id="ds-body">Đang mở bài…</div>
    <footer class="ds-foot"><button data-go="dashboard" class="ds-minor">Lưu và về</button>
    <button id="ds-finish" class="ds-start" disabled>${w.done?'Tiếp tục':'Hoàn thành'} ${icon('arrow')}</button></footer>`;
  const content=root.querySelector<HTMLElement>('#ds-body')!;
  const finish=root.querySelector<HTMLButtonElement>('#ds-finish')!;
  finish.onclick=s.finish;
  root.addEventListener('click',async ev=>{
    const btn=(ev.target as Element).closest<HTMLElement>('button');
    if(!btn)return;
    if(btn.dataset.say)speakText(btn.dataset.say);
    if(btn.dataset.pdf){
      try{
        const url=await api.loadPackAssetUrl('ja','web/'+btn.dataset.pdf+'.pdf');
        if(!s.signal.aborted) window.open(url+'#page='+btn.dataset.page,'_blank','noopener');
      }catch{showToast('Không mở được bản PDF trên thiết bị này.');}
    }
  },{signal:s.signal});
  timeSession(s);
  if(l.kind==='talk') return renderTalk(s,content,finish);
  if(l.kind==='words') return renderCards(s,content,finish);
  const listening=l.kind==='listen';
  let questions:Q[]=[];
  let passage='',after='',support='';
  if(l.book) {
    const b=l.book;
    const text=b.body.split('\n').filter(line=>/^(>|#### )/.test(line.trim())).map(line=>line.trim().replace(/^(>|#### )/,'').trim()).join('\n');
    passage=formatRows(text,true);
    const intro=b.body.split('\n').filter(line=>!/^(>|#### )/.test(line.trim())).join('\n');
    support=`<details data-help><summary>Hướng dẫn đọc</summary>${textBlocks(intro)}</details>`;
    after=`${textBlocks(b.extra)}${textBlocks(b.solution)}${pageButton('book-n1',b.page,'Xem bản gốc')}`;
    questions=[{id:l.id,label:'Câu hỏi',prompt:b.prompt,answer:b.answer,options:b.choices,note:''}];
  } else if(l.article) {
    const a=(await api.listArticles('ja')).find(t=>t.id===l.article)!;
    passage=formatRows(a.body_text,true);
    after=`<h3>Bản dịch</h3>${textBlocks(a.translation)}<h3>Chú thích</h3>${a.notes.map(note=>`<p><strong>${esc(note.term)}</strong> · ${esc(note.meaning)}</p>`).join('')}`;
    questions=a.questions.map(q=>({id:l.id+'/'+q.num,label:'Câu '+q.num,prompt:q.prompt,answer:q.answer,options:q.choices,note:q.explanation}));
  } else if(l.unit) {
    const u=l.unit;
    const paper=await api.getExamPaper('ja',u.paper);
    const rows=paper.sections.flatMap(sec=>sec.groups.flatMap(g=>g.questions)).filter(q=>u.ids.includes(q.id));
    if(rows.length!==u.ids.length)throw Error('Dữ liệu đề đã thay đổi. Hãy cập nhật mục lục bài học.');
    const first=rows[0];
    if(!listening) {
      passage=formatRows(first.passage_html||'',true);
      after=first.passage_vi?`<h3>Bản dịch tham khảo</h3>${formatRows(first.passage_vi)}`:'';
      if(u.group===13 && s.level==='N1') {
        support=`<details data-help><summary>Gợi ý tìm điều kiện</summary>
          <p>Khoanh địa điểm, ngày và đối tượng trước. Kiểm tra ngoại lệ và mốc thời gian của từng dịch vụ.</p>
          ${pageButton('book-n1',418,'Quy tắc về mốc thời gian')}</details>`;
      }
    } else {
      const page=s.data.scripts[u.paper];
      const url=await api.loadPackAssetUrl('ja',first.audio_ref);
      passage=audioPanel(s,url);
      const script=rows.map(q=>q.script?.map(v=>`<p><strong>${esc(v.sp)}</strong> <span lang="ja">${esc(v.text)}</span><br><small>${esc(v.vi)}</small></p>`).join('')).join('');
      const transcript=script || (page?pageButton('scripts-n1',page,'Lời thoại cả kỳ thi'):'');
      support=transcript?`<details data-help><summary>Lời thoại · Trợ giúp</summary>${transcript}</details>`:'<p class="ds-note">Bài này chưa có lời thoại. Đánh dấu vị trí để nghe lại.</p>';
    }
    const tips:Record<string,string>={
      'n1-2023-07-q9304':'Cần đủ 18 tuổi, sinh sống hoặc làm việc trong thành phố và đã kiểm tra sức khỏe trong vòng một năm. Kimura làm việc ở đây và đã kiểm tra vào tháng 10 năm trước.',
      'n1-2023-07-q9305':'Lớp thể dục vào thứ Sáu nên có thể hỏi chỗ trống từ thứ Tư. Người đã đặt một lớp sẽ đăng ký thêm bằng máy hoặc qua điện thoại.',
      'n1-2024-07-q9348':'Thứ Sáu từ 9 đến 17 giờ, cả hai thư viện đều có thể cấp thẻ trong ngày. Nộp vào cuối tuần thì phải đợi đến ngày làm việc tiếp theo, quá hạn cần mượn sách.',
      'n1-2024-07-q9349':'Xem đúng hàng 文学部図書館 trong kỳ học, cột ngày thường. Thư viện đóng lúc 21 giờ, quầy mượn dừng trước 15 phút. Máy sao chụp dùng đến giờ đóng cửa.',
    };
    questions=rows.map(q=>{
      const printed=!listening||isListeningPrintedOptions(u.group,q.q_no);
      return {id:q.id,label:'Câu '+q.q_no,prompt:!listening?q.prompt_html:'',source:q,
        options:q.options.map(v=>printed?v.text:''),answer:q.answer_index,note:q.explanation || tips[q.id] || ''};
    });
  }
  for(const q of questions) {
    const img=q.source?.options[0]?.img;
    if(img)q.image=await api.loadPackAssetUrl('ja',img);
  }
  if(s.signal.aborted)return;
  content.innerHTML=`<div class="ds-study ${listening?'sound':''}"><article>
    ${listening?passage:`<div class="ds-prose" lang="ja">${passage}</div>
      <div class="ds-actions"><button class="ds-minor" id="ds-dict">Tra từ đã chọn</button><button class="ds-minor" id="ds-say">Nghe đoạn đã chọn</button>
      <button class="ds-minor" id="ds-text">Aa</button></div>
      <p class="ds-note">Chạm vào dòng để đánh dấu căn cứ. Bôi đen để tra từ.</p>`}
    ${support}</article><section class="ds-questions"></section></div>
    <section class="ds-review" hidden>${after}</section>`;
  if(!listening){
    const prose=content.querySelector<HTMLElement>('.ds-prose')!;
    prose.id='ds-jp';
    content.querySelector<HTMLElement>('article')!.insertAdjacentHTML('afterbegin','<button class="ds-skip ds-minor" data-jump-qs>Đến câu hỏi ↓</button>');
    content.querySelector<HTMLElement>('[data-jump-qs]')!.onclick=()=>content.querySelector('.ds-questions')!.scrollIntoView({block:'start'});
  }
  if(listening)bindAudio(s,content);
  else bindReading(s,content);
  content.querySelectorAll('details[data-help]').forEach(d=>d.addEventListener('toggle',()=>{
    if(d.hasAttribute('open')){w.helped=true;s.save();}
  }));
  const list=content.querySelector<HTMLElement>('.ds-questions')!;
  const review=content.querySelector<HTMLElement>('.ds-review')!;
  const pending=new Set<string>();
  const retry=new Set<string>();
  const draw=()=>{
    const count=tally([w]);
    const complete=count.total===questions.length && !retry.size;
    finish.disabled=!complete;
    review.hidden=!complete||!after;
    list.innerHTML=`${!listening?'<button class="ds-skip ds-minor" data-jump-passage>Quay lại bài đọc ↑</button>':''}<div class="ds-count">${complete?'Tự làm đúng lần đầu '+count.first+' / '+count.total:'Đã chọn '+count.total+' / '+questions.length}
      ${count.fixed?` · Sửa đúng ${count.fixed}`:''}</div>`+questions.map((q,i)=>{
      const answer=w.answers?.[q.id];
      const reveal=answer&&!retry.has(q.id)&&(!listening||complete||questions.length===1);
      const choices=!!q.options.some(Boolean);
      const saved=answer&&!retry.has(q.id);
      const missed=reveal&&!answer.correct&&!answer.fixed;
      return `<div class="ds-q" data-i="${i}"><header><strong>${esc(q.label)}</strong>
        ${!saved?`<label><input type="checkbox" ${pending.has(q.id)?'checked':''}> Đang đoán</label>`:''}</header>
        ${q.prompt?`<div lang="ja">${formatRows(q.prompt)}</div>`:''}
        ${q.image?`<img class="exam-img" src="${esc(q.image)}" alt="Hình minh họa ${esc(q.label)}">`:''}
        <div class="ds-options ${choices?'':'numbers'}">${q.options.map((opt,k)=>{
          const n=k+1;
          const state=reveal?(q.answer===n?'correct':answer.pick===n?'incorrect':''):(saved&&answer.pick===n?'chosen':'');
          return `<button class="${state}" data-answer="${n}" ${saved?'disabled':''}><b>${n}</b>${opt?`<span lang="ja">${renderSafeExamHtml(opt)}</span>`:''}</button>`;
        }).join('')}</div>
        ${reveal?`<div class="ds-result">${answer.fixed?'Đã sửa đúng':answer.correct?'Đúng':'Chưa đúng'} · Đáp án ${q.answer}${answer.unsure?' · Đoán':''}${answer.helped?' · Có trợ giúp':''}</div>
          ${q.note?`<div class="ds-explain">${inline(q.note)}</div>`:''}
          ${missed||answer.unsure?`<div class="ds-actions"><select class="select" aria-label="Vì sao chưa chắc?"><option value="">Ghi lý do…</option>${(listening?['Nghe hụt','Nhầm ý','Từ mới']:['Thiếu căn cứ','Nhầm điều kiện','Sai chủ thể','Từ mới']).map(t=>`<option ${answer.reason===t?'selected':''}>${t}</option>`).join('')}</select>
          ${missed?'<button class="btn" data-retry>Thử lại</button>':''}</div>`:''}`:''}</div>`;
    }).join('');

    list.querySelector('[data-jump-passage]')?.addEventListener('click',()=>content.querySelector('article')!.scrollIntoView({block:'start'}));
    list.querySelectorAll<HTMLElement>('.ds-q').forEach(row=>{
      const q=questions[Number(row.dataset.i)];
      row.querySelector('input')?.addEventListener('change',ev=>(ev.target as HTMLInputElement).checked?pending.add(q.id):pending.delete(q.id));
      row.querySelector('select')?.addEventListener('change',ev=>{w.answers![q.id].reason=(ev.target as HTMLSelectElement).value;s.save();});
      row.querySelector('[data-retry]')?.addEventListener('click',()=>{retry.add(q.id);draw();});
      row.querySelectorAll<HTMLButtonElement>('[data-answer]').forEach(b=>b.onclick=()=>{
        if(listening&&!w.heard){showToast('Hãy nghe bản thu trước khi trả lời.');return;}
        const choice=Number(b.dataset.answer);
        const initial=!w.answers?.[q.id];
        const ms=Math.max(0,(w.ms||0)-Object.values(w.answers||{}).reduce((sum,a)=>sum+a.ms,0));
        record(w,q.id,choice,q.answer,pending.has(q.id),ms);
        retry.delete(q.id);s.save();
        if(initial&&q.source&&l.unit) {
          void api.recordAttempt('ja',{examId:l.unit.paper,sectionKey:listening?'choukai':'dokkai',groupNo:l.unit.group,
            questionId:q.id,selectedIndex:choice,isCorrect:q.answer===choice,elapsedMs:Math.round(ms)})
            .catch(()=>showToast('Chưa ghi được vào lịch sử luyện đề.'));
        }
        draw();
      });
    });
  };
  draw();
}


function bindReading(s:Session,el:HTMLElement){
  const w=s.work;
  const selected=w.evidence??=[];
  const prose=el.querySelector<HTMLElement>('.ds-prose')!;
  let phrase='';
  document.addEventListener('selectionchange',()=>{
    const selection=window.getSelection();
    if(selection?.anchorNode && prose.contains(selection.anchorNode))phrase=selection.toString().trim();
  },{signal:s.signal});
  prose.querySelectorAll<HTMLElement>('[data-line]').forEach(p=>{
    const key=Number(p.dataset.line);
    const update=()=>p.setAttribute('aria-pressed',String(selected.includes(key)));
    update();
    p.onclick=()=>{
      if(window.getSelection()?.toString().trim())return;
      if(selected.includes(key))selected.splice(selected.indexOf(key),1);
      else selected.push(key);
      update();s.save();
    };
    p.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();p.click();}};
  });
  el.querySelector<HTMLElement>('#ds-dict')!.onmousedown=e=>e.preventDefault();
  el.querySelector<HTMLElement>('#ds-dict')!.onclick=()=>{
    if(!phrase||phrase.length>32){showToast('Bôi đen một từ hoặc cụm ngắn trong bài.');return;}
    w.helped=true;s.save();void openDictPopup('ja','ja-JP',phrase);
  };
  el.querySelector<HTMLElement>('#ds-say')!.onmousedown=e=>e.preventDefault();
  el.querySelector<HTMLElement>('#ds-say')!.onclick=()=>{
    const text=phrase||Array.from(prose.querySelectorAll('[aria-pressed=true]')).map(p=>p.textContent).join(' ');
    if(!text){showToast('Đánh dấu một dòng hoặc bôi đen đoạn muốn nghe.');return;}
    w.helped=true;s.save();speakText(text);
  };
  el.querySelector<HTMLElement>('#ds-text')!.onclick=()=>{
    const size=store.settings.readerSize;
    store.saveSettings({readerSize:size>=24?16:size+2});
  };
}
function audioPanel(s:Session,url:string){
  return `<div class="ds-player"><div class="ds-over">${s.lesson.unit!.ids.length===1?'Nghe từng câu':('Nghe trọn nhóm · '+s.lesson.unit!.ids.length+' câu')}</div>
  <div class="ds-wave">${Array.from({length:52},(_,i)=>`<i style="height:${12+Math.abs(Math.sin(i*2.71)+Math.cos(i*.38))*40}%"></i>`).join('')}</div>
  <audio src="${esc(url)}" preload="metadata" controls></audio>
  <div class="ds-actions"><button class="btn" data-back>↶ 5 giây</button>
  <select class="select" aria-label="Tốc độ">${[0.75,0.9,1,1.25].map(r=>`<option value="${r}" ${r===(s.work.speed||1)?'selected':''}>${r}×</option>`).join('')}</select>
  <button class="btn" data-loop>Lặp A–B</button></div>
  <button class="ds-minor" data-mark>${icon('star')} Đánh dấu chỗ nghe hụt</button><div class="ds-actions" data-marks></div></div>`;
}
function bindAudio(s:Session,el:HTMLElement){
  const audio=el.querySelector('audio')!;
  const w=s.work;
  const marks=w.marks??=[];
  let a:number|undefined,b:number|undefined;
  const speed=el.querySelector('select')!;
  const seek=(n:number)=>{audio.currentTime=Math.max(0,n);};
  const resumeAt=w.spot;
  const ready=()=>{if(resumeAt && resumeAt<audio.duration-1)seek(resumeAt);audio.playbackRate=w.speed||1;};
  if(audio.readyState>=1)ready();else audio.onloadedmetadata=ready;
  const commit=()=>{if(audio.readyState)w.spot=audio.currentTime;s.save();};
  window.addEventListener('pagehide',commit,{signal:s.signal});
  s.cleanup(()=>{audio.pause();commit();audio.removeAttribute('src');audio.load();});
  audio.onplaying=()=>{w.heard=true;};
  audio.onseeking=()=>{if(audio.readyState)w.spot=audio.currentTime;};
  audio.ontimeupdate=()=>{
    if(a!=null&&b!=null&&audio.currentTime>=b)seek(a);
    if(!s.signal.aborted && audio.readyState)w.spot=audio.currentTime;
    const progress=audio.duration?audio.currentTime/audio.duration:0;
    el.querySelectorAll<HTMLElement>('.ds-wave i').forEach((bar,i)=>bar.classList.toggle('played',i<progress*52));
  };
  audio.onpause=commit;
  audio.onerror=()=>{if(!s.signal.aborted)showToast('Không mở được audio. Kiểm tra gói học liệu.');};
  speed.onchange=()=>{w.speed=Number(speed.value);audio.playbackRate=w.speed;s.save();};
  el.querySelector<HTMLElement>('[data-back]')!.onclick=()=>seek(audio.currentTime-5);
  const loop=el.querySelector<HTMLElement>('[data-loop]')!;
  loop.onclick=()=>{
    if(a==null){a=audio.currentTime;loop.textContent='Đặt B · '+clock(a);}
    else if(b==null){
      if(audio.currentTime<a+0.6){showToast('Chọn điểm B sau điểm A ít nhất 0,6 giây.');return;}
      b=audio.currentTime;loop.textContent='Bỏ lặp '+clock(a)+'–'+clock(b);seek(a);void audio.play();
    }else{a=b=undefined;loop.textContent='Lặp A–B';}
  };
  const markList=el.querySelector<HTMLElement>('[data-marks]')!;
  const draw=()=>{
    markList.innerHTML=marks.map(n=>`<span><button class="btn" data-jump="${n}">▷ ${clock(n)}</button><button class="ds-minor" data-remove="${n}" aria-label="Xóa mốc ${clock(n)}">×</button></span>`).join('');
    markList.querySelectorAll<HTMLElement>('[data-jump]').forEach(btn=>btn.onclick=()=>{
      a=b=undefined;loop.textContent='Lặp A–B';seek(Number(btn.dataset.jump)-3);void audio.play();
    });
    markList.querySelectorAll<HTMLElement>('[data-remove]').forEach(btn=>btn.onclick=()=>{
      marks.splice(marks.indexOf(Number(btn.dataset.remove)),1);s.save();draw();
    });
  };
  el.querySelector<HTMLElement>('[data-mark]')!.onclick=()=>{
    const n=Math.floor(audio.currentTime);
    if(!marks.includes(n)){marks.push(n);marks.sort((x,y)=>x-y);commit();draw();}
  };
  draw();
}
function voiceControls(s:Session,el:HTMLElement){
  const btn=el.querySelector<HTMLButtonElement>('[data-record]')!;
  const replay=el.querySelector<HTMLAudioElement>('[data-voice]')!;
  const info=el.querySelector<HTMLElement>('[data-status]')!;
  let recorder:MediaRecorder|undefined,stream:MediaStream|undefined,url='';
  let timeout=0;
  const stop=()=>{
    window.clearTimeout(timeout);
    if(recorder?.state==='recording')recorder.stop();
    stream?.getTracks().forEach(t=>t.stop());
  };
  s.cleanup(()=>{stop();replay.pause();if(url)URL.revokeObjectURL(url);});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();},{signal:s.signal});
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
    btn.disabled=true;info.textContent='Máy chưa hỗ trợ ghi âm. Bạn vẫn có thể tập nói và tự đánh giá.';return;
  }
  btn.onclick=async()=>{
    if(recorder?.state==='recording'){stop();return;}
    btn.disabled=true;
    el.querySelectorAll('audio').forEach(a=>a.pause());ttsPlayer.stop();
    try {
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(s.signal.aborted||document.hidden){stop();return;}
      const rec=recorder=new MediaRecorder(stream);
      const chunks:Blob[]=[];
      rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      rec.onstop=()=>{
        if(s.signal.aborted)return;
        if(url)URL.revokeObjectURL(url);
        url=URL.createObjectURL(new Blob(chunks,{type:rec.mimeType}));
        replay.src=url;replay.hidden=false;
        btn.textContent='Ghi lại';info.textContent='Bản thu chỉ giữ đến khi rời bài.';
      };
      rec.start();btn.textContent='Dừng ghi';info.textContent='Đang ghi âm · tối đa 60 giây';
      timeout=window.setTimeout(stop,60000);
    }catch{stop();info.textContent='Chưa dùng được micro. Bạn có thể nói trực tiếp rồi xem mẫu.';}
    finally{btn.disabled=false;}
  };
}
function renderTalk(s:Session,el:HTMLElement,finish:HTMLButtonElement){
  const {lesson:l,work:w}=s;
  const d=l.dialogue,b=l.scene;
  const lines=d?.lines||[];
  const roles=[...new Set(lines.map(t=>t.nguoi))];
  const choices=['Cần tập lại','Đã nói được','Nói trôi chảy'];
  el.innerHTML=`<div class="ds-study"><article class="ds-talk">
     ${b?textBlocks(b.body):`<p>${esc(d!.body)}</p><label>Vai của bạn　<select class="select" id="ds-role">${roles.map(r=>`<option ${r===w.role?'selected':''}>${esc(r)}</option>`).join('')}</select></label><div data-turns></div>`}
     <p class="ds-note">${b?'Nút nghe sử dụng giọng đọc của thiết bị.':'Âm thanh hội thoại dùng giọng tổng hợp.'}</p>
     ${b?pageButton('book-kaiwa',b.page):''}</article>
    <section class="ds-practice"><h2>Đến lượt bạn</h2>
    <p>Nói thành tiếng trước khi mở câu mẫu.</p>
    <button class="btn" data-record>${icon('mic')} Ghi âm</button>
    <p class="ds-note" data-status>Bản thu chỉ giữ đến khi rời bài.</p><audio hidden controls data-voice></audio>
    ${b?`<details class="ds-solution"><summary>Xem cách trả lời</summary>${textBlocks(b.solution)}${pageButton('book-kaiwa',b.page+1,'Mở lời giải')}</details>`:
    `<h3>Thử phản xạ</h3>${d!.replies.map((r,i)=>`<details><summary>Tình huống ${i+1}</summary><p>${inline(r.tinh_huong)}</p>
    ${r.loi_doi_phuong?`<button class="ds-minor" data-say="${esc(r.loi_doi_phuong)}">${icon('headphones')} ${esc(r.loi_doi_phuong)}</button>`:''}
    <details><summary>Xem câu mẫu</summary><p lang="ja">${esc(r.goi_y)}</p>${esc(r.goi_y_vi)}</details></details>`).join('')}`}
    <h3>Tự đánh giá</h3><div class="ds-actions">${choices.map(t=>`<button class="btn" data-grade="${t}" aria-pressed="${w.result===t}">${t}</button>`).join('')}</div></section></div>`;
  finish.disabled=!w.result;
  el.querySelectorAll<HTMLButtonElement>('[data-grade]').forEach(btn=>btn.onclick=()=>{
    w.result=btn.dataset.grade;finish.disabled=false;s.save();
    el.querySelectorAll('[data-grade]').forEach(b=>b.setAttribute('aria-pressed',String(btn===b)));
  });
  voiceControls(s,el);
  if(!d)return;
  const role=el.querySelector<HTMLSelectElement>('#ds-role')!;
  const turns=el.querySelector<HTMLElement>('[data-turns]')!;
  const player=document.createElement('audio');
  player.controls=true;player.hidden=true;
  turns.after(player);
  const pauseTurn=()=>{player.pause();player.hidden=true;};
  s.cleanup(()=>{pauseTurn();player.removeAttribute('src');player.load();});
  function draw(){
    const i=w.line||0;
    const line=lines[i];
    const mine=role.value===line.nguoi;
    turns.innerHTML=`<div class="ds-dialogue"><small>Lượt ${i+1}/${lines.length} · ${esc(line.nguoi)}</small>
      ${mine?`<p>${esc(line.vi)}</p>`:''}<div data-model ${mine?'hidden':''}><p lang="ja">${esc(line.ja)}</p><small>${esc(line.kana)}</small>
      ${mine?'':`<details><summary>Dịch</summary>${esc(line.vi)}</details>`}</div>
      <button class="btn" data-play>${icon('play')} ${mine?'Nghe câu mẫu':'Nghe đối phương'}</button></div>
      <div class="ds-actions"><button class="btn" data-prev ${i===0?'disabled':''}>Trước</button>
      <button class="btn primary" data-next>${i===lines.length-1?'Tập lại':'Lượt tiếp'}</button></div>`;
    turns.querySelector<HTMLElement>('[data-play]')!.onclick=async()=>{
      turns.querySelector<HTMLElement>('[data-model]')!.hidden=false;
      try {
        const src=await api.loadPackAssetUrl('ja',line.file);
        if(s.signal.aborted || (w.line||0)!==i)return;
        player.hidden=false;player.src=src;await player.play();
      }catch(e){
        if(!s.signal.aborted && !(e instanceof DOMException && e.name==='AbortError'))showToast('Không phát được lượt này.');
      }
    };
    const move=(idx:number)=>{pauseTurn();w.line=idx;s.save();draw();};
    turns.querySelector<HTMLElement>('[data-prev]')!.onclick=()=>move(i-1);
    turns.querySelector<HTMLElement>('[data-next]')!.onclick=()=>move((i+1)%lines.length);
  }
  role.onchange=()=>{w.role=role.value;pauseTurn();s.save();draw();};
  draw();
}


async function renderCards(s:Session,el:HTMLElement,finish:HTMLButtonElement) {
  const {journal:j,work:w,lesson:l}=s;
  const linked=l.dialogue!;
  const today: Word[] = j.n===0 && s.level==='N1' && !j.selected?.talk ? [
    {tu:'ずらす',doc:'ずらす',nghia:'Dời thời gian, thay đổi vị trí'},
    {tu:'先方',doc:'せんぽう',nghia:'Phía đối tác'},
    {tu:'申請',doc:'しんせい',nghia:'Nộp đơn, đăng ký'},
    {tu:'仮押さえ',doc:'かりおさえ',nghia:'Giữ chỗ tạm thời'},
    {tu:'打ち合わせ',doc:'うちあわせ',nghia:'Cuộc họp trao đổi'},
  ] : [];
  const due=await api.getDueSrs('ja',30);
  if(s.signal.aborted)return;
  const limit=j.minutes===10?2:j.minutes===30?3:7;
  const key=(v:Word)=>v.tu+'|'+v.doc;
  const prev=due.filter(t=>t.item_id.startsWith('daily:')).map(t=>({tu:t.term,doc:t.reading,nghia:t.meaning}));
  j.wordList??=Array.from(new Map([...prev.slice(0,Math.floor(limit/2)),...today,...linked.words].map(t=>[key(t),t])).values()).slice(0,limit);
  const list=j.wordList;
  const saved=w.saved??=[];
  s.save();
  function draw(){
    const v=list.find(x=>!saved.includes(key(x)));
    finish.disabled=!!v;
    if(!v) {
      el.innerHTML=`<div class="ds-paper"><h2>Đã ôn ${list.length} từ</h2>${list.map(x=>`<p lang="ja">${esc(x.tu)} · ${esc(x.doc)}<br><small>${esc(x.nghia)}</small></p>`).join('')}</div>`;
      return;
    }
    const example=linked.lines.find(line=>line.ja.includes(v.tu))?.ja;
    el.innerHTML=`<div class="ds-paper ds-flash"><small>Thẻ ${saved.length+1} / ${list.length}</small>
    <h2 lang="ja">${esc(v.tu)}</h2><button class="ds-minor" data-say="${esc(v.tu)}">${icon('headphones')} Nghe từ</button>
    ${example?`<p lang="ja">${esc(example)}</p>`:''}
    <div><button class="btn primary" data-show>Xem nghĩa</button></div>
    <div hidden data-backside><p>${esc(v.doc)} · ${esc(v.nghia)}</p>
    <div class="ds-actions"><button class="btn" data-rate="0">Chưa nhớ</button><button class="btn primary" data-rate="1">Đã nhớ</button></div></div></div>`;
    const show=el.querySelector<HTMLElement>('[data-show]')!;
    show.onclick=()=>{show.hidden=true;el.querySelector<HTMLElement>('[data-backside]')!.hidden=false;};
    const rates=el.querySelectorAll<HTMLButtonElement>('[data-rate]');
    rates.forEach(btn=>btn.onclick=async()=>{
      rates.forEach(b=>b.disabled=true);
      const id='daily:'+key(v);
      try{
        await api.addToSrs('ja',{itemType:'vocab',itemId:id,term:v.tu,reading:v.doc,meaning:v.nghia,extra:'Kaiwa '+linked.id});
        await api.reviewSrs('ja',id,btn.dataset.rate==='1');
        saved.push(key(v));s.save();draw();
      } catch {rates.forEach(b=>b.disabled=false);showToast('Chưa lưu được thẻ. Hãy thử lại.');}
    });
  }
  draw();
}
