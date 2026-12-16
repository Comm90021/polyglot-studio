import { activity } from '../core/hoc/progress';
import { api,isTauri } from '../core/bridge';
import { grammarDeck,grammarKey,indexOfGrammar,levels,rateCard,searchKey,dueCards,
  type Grammar,type Notebook } from '../core/grammar';
import { localDay } from '../core/daily';
import { esc,showToast } from '../core/ui';
import { icon } from '../core/icons';
import { store,type RouteId } from '../core/store';

const ownDeck='polyglot.grammar.library';
const viewKey='polyglot.grammar.view';
function read<T>(key:string,fallback:T):T {
  try{return JSON.parse(localStorage.getItem(key)||'null')??fallback;}catch{return fallback;}
}
function lesson(e:Grammar) {
  return e.sections.map(([label,body])=>{
    const content=body.split(/\n\s*\n/).map(p=>{
      const lines=p.split('\n').map(line=>{
        const html=esc(line).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
        return /^→|^- /.test(line)?`<span class="gr-trans">${html}</span>`:html;
      });
      return `<p>${lines.join('<br>')}</p>`;
    }).join('');
    return `<section class="${label==='Công thức'?'gr-form':label==='Ví dụ'?'gr-examples':''}">
        <h3>${esc(label)}</h3>${content}</section>`;
  }).join('');
}

export async function renderGrammar(root:HTMLElement,go:(route:RouteId)=>void) {
  root.classList.add('gr');
  root.innerHTML='<p role="status">Đang mở sổ ngữ pháp…</p>';
  const notes=read<Notebook>(grammarKey,{});
  const prefs=read<{level:string,id:string}>(viewKey,{level:store.examLevel,id:''});
  let data:Grammar[]=[];
  try{
    const url=await api.loadPackAssetUrl('ja','web/grammar.json');
    data=grammarDeck(await (await fetch(url)).json());
  }catch{ /* Optional language library */ }
  const own=data.length?null:read<unknown>(ownDeck,null);
  if(own)try{data=grammarDeck(own);}catch{ /* Keep installed lessons */ }
  if(!root.isConnected)return;
  let current=prefs.id;
  let level=prefs.level;
  let query='',filter='all',limit=32,scroll=0;
  let session:Grammar[]=[];
  let turn=0,recalled=0,flipped=false,detail=false;
  const day=localDay();
  const searchIndex=new Map(data.map(e=>[e.id,indexOfGrammar(e)]));
  const present=levels.filter(l=>data.some(e=>e.id.startsWith(l)));
  if(level!==''&&!present.some(l=>l===level))level=present.at(-1)||'';
  const remember=()=>localStorage.setItem(viewKey,JSON.stringify({level,id:current}));
  function save(id:string,note:Notebook[string]){
    const before=notes[id];
    notes[id]=note;
    try{localStorage.setItem(grammarKey,JSON.stringify(notes));return true;}
    catch{if(before)notes[id]=before;else delete notes[id];showToast('Máy thiếu dung lượng để lưu tiến độ.');return false;}
  }
  async function install(text:string|null) {
    if(!text)return;
    try{
      if(text.length>4000000)throw Error('Tệp quá lớn.');
      const parsed=JSON.parse(text);
      const library=grammarDeck(parsed);
      if(data.length&&!window.confirm(`Mở bộ ${library.length} mẫu ngữ pháp thay cho bộ đang dùng? Tiến độ sẽ được giữ theo mã bài.`))return;
      localStorage.setItem(ownDeck,JSON.stringify({format:'polyglot-grammar-v1',entries:library}));
      showToast(`Đã nhập ${library.length} mẫu ngữ pháp.`);
      void renderGrammar(root,go);
    }catch{showToast('Không nhập được. Chọn tệp Ngữ pháp .json và kiểm tra dung lượng máy.');}
  }
  function header(){
    root.innerHTML=`<header class="gr-top"><div><button class="gr-back" data-home>‹ Hôm nay</button>
      <h1>Ngữ pháp <small>JLPT N5 – N1</small></h1></div>
      <button class="btn" data-import ${data.length?'style="display:none"':''}>${icon('tray')}Nhập ngữ pháp</button>
      <input hidden type="file" accept=".json,application/json" id="gr-file"></header>
      <div id="gr-content"></div>`;
    root.querySelector<HTMLButtonElement>('[data-home]')!.onclick=()=>go('dashboard');
    const file=root.querySelector<HTMLInputElement>('#gr-file')!;
    root.querySelector<HTMLButtonElement>('[data-import]')!.onclick=async()=>{
      if(!isTauri()){file.click();return;}
      try{await install(await api.pickProgressFile());}catch{showToast('Không đọc được tệp đã chọn.');}
    };
    file.onchange=async()=>{
      const item=file.files?.[0];file.value='';
      if(item)await install(await item.text());
    };
  }
  header();
  const area=root.querySelector<HTMLElement>('#gr-content')!;
  if(!data.length){
    area.innerHTML=`<section class="card gr-empty">${icon('grammar')}<h2>Thêm sổ ngữ pháp của bạn</h2>
      <p>Chọn <b>Nhập ngữ pháp</b> để mở tệp <b>Ngu-phap-N5-N1.json</b> trên máy.</p>
      <p>Nếu dùng bản đầy đủ, hãy đóng và mở lại ứng dụng để tải lại thư viện.</p>
      <button class="btn" id="gr-pack">Gói & Cài đặt ${icon('right')}</button></section>`;
    area.querySelector<HTMLButtonElement>('#gr-pack')!.onclick=()=>go('packs');
    return;
  }
  function scope(){return data.filter(e=>!level||e.id.startsWith(level));}
  function matched(){
    const key=searchKey(query);
    return scope().filter(e=>searchIndex.get(e.id)!.includes(key)
      && (filter==='all'||(filter==='star'?notes[e.id]?.star:notes[e.id]?.step===0)));
  }
  function page(){
    session=[];
    area.innerHTML=`<div class="gr-tools">
      <div class="gr-pills" role="group" aria-label="Cấp độ ngữ pháp">
        ${['',...present].map(l=>`<button data-lv="${l}" aria-pressed="${l===level}">${l||'Tất cả'}</button>`).join('')}</div>
      <input id="gr-search" type="search" autocomplete="off" placeholder="Tìm mẫu câu, nghĩa hoặc ví dụ" aria-label="Tìm ngữ pháp">
    </div>
    <div class="gr-meter"></div>
    <div class="gr-columns"><section class="gr-list card">
      <div class="gr-pills gr-tabs">${[['all','Tất cả'],['star','Đã lưu'],['retry','Cần ôn']].map(([id,label])=>`<button data-filter="${id}" aria-pressed="${filter===id}">${label}</button>`).join('')}</div>
      <div class="gr-count" role="status"></div><div class="gr-rows"></div>
    </section><article class="gr-entry card"></article></div>`;
    const search=area.querySelector<HTMLInputElement>('#gr-search')!;
    search.value=query;
    search.oninput=()=>{query=search.value;reset();};
    area.querySelectorAll<HTMLElement>('[data-lv]').forEach(b=>b.onclick=()=>{
      level=b.dataset.lv||'';current='';detail=false;scroll=0;limit=32;page();
    });
    area.querySelectorAll<HTMLElement>('[data-filter]').forEach(b=>b.onclick=()=>{
      filter=b.dataset.filter!;reset();
    });
    update();
  }
  function reset(){detail=false;current='';scroll=0;limit=32;update();}
  function update(){
    const list=matched();
    const pool=scope();
    const ready=dueCards(list,notes,day).slice(0,5);
    const mastered=pool.filter(e=>(notes[e.id]?.step||0)>0).length;
    const meter=area.querySelector<HTMLElement>('.gr-meter')!;
    meter.innerHTML=`<div><strong>${mastered} / ${pool.length}</strong> đã nhớ<progress value="${mastered}" max="${pool.length}"></progress></div>
      <button class="btn primary" id="gr-practise" ${list.length?'':'disabled'}>${icon('refresh')}${ready.length?'Ôn '+ready.length+' mẫu':'Ôn lại'}</button>`;
    meter.querySelector<HTMLButtonElement>('#gr-practise')!.onclick=()=>{
      session=ready.length?ready:list.slice(0,5);turn=0;recalled=0;flipped=false;review();
    };
    area.querySelectorAll<HTMLElement>('[data-filter]').forEach(b=>b.setAttribute('aria-pressed',String(filter===b.dataset.filter)));
    if(!list.some(e=>e.id===current))current=list[0]?.id||'';
    const pos=list.findIndex(e=>e.id===current);
    limit=Math.max(limit,pos+1);
    if(!current)detail=false;
    remember();
    area.querySelector<HTMLElement>('.gr-count')!.textContent=list.length+' mẫu ngữ pháp';
    const rows=area.querySelector<HTMLElement>('.gr-rows')!;
    rows.innerHTML=list.slice(0,limit).map(e=>`<button data-entry="${e.id}" aria-pressed="${e.id===current}">
      <span>${e.id.slice(0,2)} · ${Number(e.id.slice(3))} ${notes[e.id]?.star?'★':''} ${notes[e.id]?.step?'✓':''}</span>
      <b lang="ja">${esc(e.pattern)}</b><small>${esc(e.meaning)}</small></button>`).join('')+
      (list.length>limit?'<button class="gr-more">Xem thêm</button>':'');
    if(!list.length)rows.innerHTML='<p>Chưa có mẫu phù hợp. Thử đổi cấp độ hoặc bộ lọc.</p>';
    rows.scrollTop=scroll;
    rows.onscroll=()=>{scroll=rows.scrollTop;};
    rows.querySelectorAll<HTMLButtonElement>('[data-entry]').forEach(b=>b.onclick=()=>{
      current=b.dataset.entry!;detail=true;update();if(matchMedia('(max-width: 760px)').matches)window.scrollTo(0,0);
    });
    const more=rows.querySelector<HTMLButtonElement>('.gr-more');
    if(more)more.onclick=()=>{limit+=32;update();};
    const article=area.querySelector<HTMLElement>('.gr-entry')!;
    area.classList.toggle('gr-open',detail);
    article.scrollTop=0;
    const e=list[pos];
    if(!e){article.innerHTML='<p>Thay bộ lọc để xem bài học.</p>';return;}
    article.innerHTML=`<div class="gr-actions"><button data-back>‹ Danh sách</button><small>${e.id.replace('-',' · ')}</small>
      <button data-star aria-pressed="${!!notes[current]?.star}">${icon('star')} ${notes[current]?.star?'Đã lưu':'Lưu'}</button></div>
      <h2 lang="ja">${esc(e.pattern)}</h2><p class="gr-gloss">${esc(e.meaning)}</p>
      ${lesson(e)}
      <div class="gr-actions"><button data-move="-1" ${pos?'':'disabled'}>‹ Trước</button>
        <span>${pos+1} / ${list.length}</span><button data-move="1" ${pos===list.length-1?'disabled':''}>Tiếp ›</button></div>`;
    article.querySelector<HTMLButtonElement>('[data-back]')!.onclick=()=>{detail=false;update();};
    article.querySelector<HTMLButtonElement>('[data-star]')!.onclick=()=>{
      const prev=notes[current]||{};
      if(save(current,{...prev,star:!prev.star,starAt:Date.now()}))update();
    };
    article.querySelectorAll<HTMLButtonElement>('[data-move]').forEach(b=>b.onclick=()=>{
      current=list[pos+Number(b.dataset.move)].id;update();
      rows.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
      window.scrollTo(0,0);
    });
  }
  function review(){
    const e=session[turn];
    const finish=()=>{detail=false;page();window.scrollTo(0,0);};
    window.scrollTo(0,0);
    area.classList.remove('gr-open');
    if(!e){
      area.innerHTML=`<section class="gr-empty card">${icon('check')}<h2>Đã ôn ${turn} mẫu</h2>
        <p>Nhớ được ${recalled} · Cần ôn ${turn-recalled}</p><button class="btn primary">Về danh sách</button></section>`;
      area.querySelector('button')!.onclick=finish;return;
    }
    area.innerHTML=`<article class="gr-entry card gr-review">
      <div class="gr-actions"><button data-quit>‹ Dừng ôn</button><small>${e.id.slice(0,2)} · ${turn+1} / ${session.length}</small></div>
      <h2 lang="ja">${esc(e.pattern)}</h2>
      ${flipped?`<p class="gr-gloss">${esc(e.meaning)}</p>
        <div class="gr-rating"><button class="btn" data-rate="0">Cần ôn lại</button><button class="btn primary" data-rate="1">Đã nhớ</button></div>${lesson(e)}`:
        '<p>Thử nói nghĩa và đặt một câu với mẫu này.</p><button id="gr-flip" class="btn primary">Xem đáp án</button>'}</article>`;
    area.querySelector<HTMLButtonElement>('[data-quit]')!.onclick=finish;
    const flip=area.querySelector<HTMLButtonElement>('#gr-flip');
    if(flip)flip.onclick=()=>{flipped=true;review();};
    area.querySelectorAll<HTMLElement>('[data-rate]').forEach(b=>b.onclick=()=>{
      const known=b.dataset.rate==='1';
      if(!save(e.id,rateCard(notes[e.id]||{},known,new Date())))return;
      activity({grammar:1},'grammar:'+e.id);
      if(known)recalled++;
      turn++;flipped=false;review();
    });
  }
  page();
  if(store.subIntent==='grammar_review'){
    store.subIntent='';
    area.querySelector<HTMLButtonElement>('#gr-practise')?.click();
  }
}
