import './styles/tokens.css';
import './styles/app.css';
import './styles/studio.css';
import './styles/daily.css';
import './styles/grammar.css';
import './styles/learn.css';
import { renderPath } from './modules/vocab_path';
import { releaseSession } from './modules/vocab_session';
import { initJoy } from './modules/vui';
import { renderGrammar } from './modules/grammar';
import { prepareDaily, dailyAvailable, renderDaily, releaseDaily } from './modules/daily';
import { icon, type Icon } from './core/icons';
import { examLevels } from './core/exam_logic';
import { api } from './core/bridge';
import { store, type RouteId } from './core/store';
import { esc } from './core/ui';
import { renderDashboard } from './modules/dashboard';
import { renderVocab, stopAutoPlay } from './modules/vocab';
import { renderReader } from './modules/reader';
import { renderExam, cleanupExamTimersAndAudio } from './modules/exam';
import { renderMediaAi } from './modules/media_ai';
import { renderPacksUi } from './modules/packs_ui';

const NAV_ITEMS: Array<{ id: RouteId; label: string; short: string; icon: Icon }> = [
  { id: 'dashboard', label: 'Hôm nay', short: 'Hôm nay', icon: 'home' },
  { id: 'exam', label: 'Luyện đề', short: 'Luyện đề', icon: 'file' },
  { id: 'vocab', label: 'Từ vựng', short: 'Từ vựng', icon: 'cards' },
  { id: 'reader', label: 'Đọc & Nghe', short: 'Đọc', icon: 'book' },
  { id: 'media', label: 'Báo & Sách', short: 'Thư viện', icon: 'news' },
  { id: 'packs', label: 'Gói & Cài đặt', short: 'Cài đặt', icon: 'settings' },
];

const logo = `<svg viewBox="0 0 36 36" width="35" height="35" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#cb3b3f"/>
  <path d="M6 9.5 17 14v14L6 23.5Z" fill="#fff"/><path d="M19 14 30 9.5v14L19 28Z" fill="#ffcbad"/><path d="M10 7v2.2l8 3.2 8-3.2V7l-8 3.2Z" fill="white"/></svg>`;

async function renderShell() {
  const app = document.querySelector<HTMLElement>('#app')!;
  const pack = store.activePack;
  const navButton = (n: typeof NAV_ITEMS[number]) => `
    <button class="nav-btn ${store.route === n.id ? 'active' : ''}" data-route="${n.id}">
      ${icon(n.icon)}${n.label}
    </button>`;
  const daily = pack?.manifest.id === 'ja' && dailyAvailable();
  const ja=pack?.manifest.id==='ja';
  const grammar:typeof NAV_ITEMS[number]={id:'grammar',label:'Ngữ pháp',short:'Ngữ pháp',icon:'grammar'};
  const extras: typeof NAV_ITEMS = daily ? [
    {id:'read', label:'Đọc hiểu',short:'Đọc',icon:'book'},
    {id:'listen',label:'Luyện nghe',short:'Nghe',icon:'headphones'},
    {id:'talk',label:'Kaiwa',short:'Kaiwa',icon:'chat'},
    {id:'library',label:'Kho học liệu',short:'Kho',icon:'tray'},
  ] : [NAV_ITEMS[3]];
  const learning=ja?[NAV_ITEMS[0],NAV_ITEMS[2],grammar,...extras.slice(0,3),NAV_ITEMS[1],...extras.slice(3),NAV_ITEMS[4]]:NAV_ITEMS.slice(0,-1);
  const mobile=ja?[NAV_ITEMS[0],NAV_ITEMS[2],grammar,NAV_ITEMS[1]]:NAV_ITEMS;
  const errors=`<button class="nav-btn" data-route="vocab" data-intent="book">${icon('wrong')} Sổ lỗi</button>`;
  const dark = store.settings.theme === 'dark';
  app.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">${logo}<span class="brand-title">Polyglot Studio</span></div>
        <button class="language-switch" data-route="packs" title="Đổi ngôn ngữ">
          <span class="flag">${pack?.manifest.id === 'ja' ? '<i></i>' : esc(pack?.manifest.id.toUpperCase() || '')}</span>
          ${esc(pack?.manifest.name.split(' (')[0] || 'Chọn gói')}${icon('down')}
        </button>
        <div class="nav-group">Học tập</div>
        ${learning.map(navButton).join('')}
        <div class="nav-group">Ôn tập</div>
        <button class="nav-btn" data-route="vocab" data-intent="${ja?'due':'vocab_srs'}">${icon('refresh')} ${ja?'Ôn từ đến hạn':'Thẻ ôn tập'}</button>
        ${ja?errors:''}
        <button class="nav-btn" data-route="exam" data-intent="exam_wrong">${icon('wrong')} Câu sai</button>
        <button class="nav-btn" data-route="exam" data-intent="exam_starred">${icon('star')} Đã đánh dấu</button>
        <div class="sidebar-footer">
          <button class="nav-btn" id="theme-toggle">${icon(dark ? 'sun' : 'moon')} Giao diện ${dark ? 'sáng' : 'tối'}</button>
          ${navButton(NAV_ITEMS[5])}
        </div>
      </aside>
      <main class="main" id="view-root">Đang tải...</main>
    </div>
    <nav class="mobile-nav">
      ${mobile.map(n => `<button class="${store.route === n.id ? 'active' : ''}" data-route="${n.id}">${icon(n.icon)}${n.short}</button>`).join('')}
      ${ja?`<button id="more" class="${mobile.some(n=>n.id===store.route)?'':'active'}">${icon('tray')}Thêm</button>`:''}
    </nav>
    <dialog class="more-drawer"><form method="dialog"><b>Thêm</b><button class="btn">Đóng</button></form>
      ${[...extras,NAV_ITEMS[4]].map(navButton).join('')}${errors}${navButton(NAV_ITEMS[5])}</dialog>
  `;

  app.querySelector('#more')?.addEventListener('click',()=>app.querySelector('dialog')!.showModal());
  const navigate = (route: RouteId) => {
    releaseDaily();
    releaseSession();
    if (store.route === 'exam') cleanupExamTimersAndAudio();
    if (store.route === 'vocab') stopAutoPlay();
    if (route === 'exam' && !store.subIntent) {
      store.subIntent = 'exam_hub';
    }
    window.scrollTo(0, 0);
    store.route = route;
    void renderShell();
  };

  app.querySelectorAll<HTMLElement>('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.subIntent = btn.dataset.intent || '';
      navigate(btn.dataset.route as RouteId);
    });
  });
  app.querySelector('#theme-toggle')?.addEventListener('click', () => {
    store.saveSettings({ theme: store.settings.theme === 'dark' ? 'light' : 'dark' });
    const btn = app.querySelector('#theme-toggle')!;
    const isDark = store.settings.theme === 'dark';
    btn.innerHTML = `${icon(isDark ? 'sun' : 'moon')} Giao diện ${isDark ? 'sáng' : 'tối'}`;
  });

  const viewRoot = app.querySelector<HTMLElement>('#view-root')!;
  if (daily && ['dashboard','read','listen','talk','library','words'].includes(store.route)) {
    await renderDaily(viewRoot, navigate);
    return;
  }
  switch (store.route) {
    case 'dashboard':
      await renderDashboard(viewRoot, navigate);
      break;
    case 'grammar':
      await renderGrammar(viewRoot,navigate);
      break;
    case 'vocab':
      if(ja)await renderPath(viewRoot,navigate);
      else await renderVocab(viewRoot);
      break;
    case 'reader':
      await renderReader(viewRoot, navigate);
      break;
    case 'exam':
      await renderExam(viewRoot);
      break;
    case 'media':
      await renderMediaAi(viewRoot);
      break;
    case 'packs':
      await renderPacksUi(viewRoot, () => void renderShell());
      break;
  }
}

async function bootstrap() {
  initJoy();
  store.applyTheme();
  store.packs = await api.listPacks();
  if (store.packs.some(p=>p.manifest.id==='ja')) await prepareDaily();
  if (!store.packs.some(p => p.manifest.id === store.activePackId) && store.packs.length > 0) {
    store.setActivePack(store.packs[0].manifest.id);
  } else {
    store.applyTheme();
  }
  if (store.activePack) {
    if (store.activePackId==='ja' && dailyAvailable() && !store.settings.examLevels.ja) store.selectLevel('N1');
    const levels = examLevels(await api.listExams(store.activePackId));
    if (levels.length && !levels.includes(store.examLevel)) store.selectLevel(levels[0]);
  }
  const params=new URLSearchParams(location.search);
  const route=params.get('route');
  if(route&&['dashboard','vocab','exam','media','reader','packs',...(store.activePackId==='ja'?['grammar',...(dailyAvailable()?['read','listen','talk','words','library']:[])]:[])].includes(route)){
    store.route=route as RouteId;
    const lesson=params.get('lesson');
    if(route==='vocab'&&lesson&&/^[a-zA-Z0-9-]+$/.test(lesson))store.subIntent='lesson:'+lesson;
  }
  await renderShell();
}

void bootstrap();
