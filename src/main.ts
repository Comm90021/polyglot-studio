import './styles/tokens.css';
import './styles/app.css';
import { api } from './core/bridge';
import { store, type RouteId } from './core/store';
import { esc } from './core/ui';
import { renderDashboard } from './modules/dashboard';
import { renderVocab } from './modules/vocab';
import { renderReader } from './modules/reader';
import { renderExam } from './modules/exam';
import { renderMediaAi } from './modules/media_ai';
import { renderPacksUi } from './modules/packs_ui';

const NAV_ITEMS: Array<{ id: RouteId; label: string; icon: string }> = [
  { id: 'dashboard', label: 'Hôm nay', icon: '🏠' },
  { id: 'vocab', label: 'Từ vựng', icon: '🗂️' },
  { id: 'reader', label: 'Đọc & Nghe', icon: '📖' },
  { id: 'exam', label: 'Luyện đề', icon: '📝' },
  { id: 'media', label: 'Báo & Nguồn đọc', icon: '📰' },
  { id: 'packs', label: 'Gói & Cài đặt', icon: '🧩' },
];

async function renderShell() {
  const app = document.querySelector<HTMLElement>('#app')!;
  const pack = store.activePack;

  app.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">
          <span class="brand-title">Polyglot Studio</span>
          <button class="pack-pill" id="quick-pack-btn" title="Đổi ngôn ngữ">${esc(pack?.manifest.id.toUpperCase() || 'PACK')}</button>
        </div>
        ${NAV_ITEMS.map(
          (n) => `
          <button class="nav-btn ${store.route === n.id ? 'active' : ''}" data-route="${n.id}">
            <span>${n.icon}</span><span>${n.label}</span>
          </button>`,
        ).join('')}
        <div class="sidebar-footer">
          <button class="btn sm" id="theme-toggle" style="width:100%">
            ${store.settings.theme === 'dark' ? '☀️ Giao diện sáng' : '🌙 Giao diện tối'}
          </button>
        </div>
      </aside>
      <main class="main" id="view-root">Đang tải...</main>
    </div>
    <nav class="mobile-nav">
      ${NAV_ITEMS.map(
        (n) => `<button class="${store.route === n.id ? 'active' : ''}" data-route="${n.id}">${n.icon}<br/>${n.label}</button>`,
      ).join('')}
    </nav>
  `;

  const navigate = (route: RouteId) => {
    if (route === 'exam' && store.route !== 'exam' && !store.subIntent) {
      store.subIntent = 'exam_hub';
    }
    store.route = route;
    void renderShell();
  };

  app.querySelectorAll<HTMLElement>('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.route as RouteId));
  });
  app.querySelector('#quick-pack-btn')?.addEventListener('click', () => navigate('packs'));
  app.querySelector('#theme-toggle')?.addEventListener('click', () => {
    store.saveSettings({ theme: store.settings.theme === 'dark' ? 'light' : 'dark' });
    void renderShell();
  });

  const viewRoot = app.querySelector<HTMLElement>('#view-root')!;
  switch (store.route) {
    case 'dashboard':
      await renderDashboard(viewRoot, navigate);
      break;
    case 'vocab':
      await renderVocab(viewRoot);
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
  store.applyTheme();
  store.packs = await api.listPacks();
  if (!store.activePack && store.packs.length > 0) {
    store.setActivePack(store.packs[0].manifest.id);
  } else {
    store.applyTheme();
  }
  await renderShell();
}

void bootstrap();
