import { store } from '../core/store';
import { esc, showToast } from '../core/ui';

export async function renderPacksUi(root: HTMLElement, onPackChange: () => void): Promise<void> {
  const activeId = store.activePack?.manifest.id;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Gói Ngôn Ngữ & Cài đặt</h1>
        <div class="muted">Thêm ngôn ngữ mới bằng cách nhân bản thư mục <code>packs/_template</code> thành <code>packs/&lt;lang&gt;</code> — không cần sửa code lõi!</div>
      </div>
    </div>

    <div class="grid-cards">
      ${store.packs
        .map((p) => {
          const isActive = p.manifest.id === activeId;
          return `
            <div class="card" style="border-color:${isActive ? 'var(--accent)' : 'var(--border)'}">
              <div class="row">
                <b>${esc(p.manifest.name)}</b>
                <span class="spacer"></span>
                <span class="badge">${esc(p.manifest.id)}</span>
              </div>
              <div class="lang-text" style="font-size:20px;margin:6px 0">${esc(p.manifest.native_name)}</div>
              <div class="muted">Cấp độ: ${esc(p.manifest.levels.join(', '))}</div>
              <div class="muted">Dữ liệu: ${p.has_content_db ? 'content.sqlite đầy đủ' : 'sample_seed.json'}</div>
              <div class="row" style="margin-top:12px">
                <button class="btn ${isActive ? 'success' : 'primary'} sm" data-switch="${esc(p.manifest.id)}">
                  ${isActive ? '✓ Đang sử dụng' : 'Chuyển sang gói này'}
                </button>
              </div>
            </div>`;
        })
        .join('')}
    </div>

    <div class="card">
      <h3>Cài đặt giao diện & AI</h3>
      <div style="display:grid;gap:10px;max-width:560px">
        <label class="row">
          <span style="width:150px">Giao diện</span>
          <select class="select" id="set-theme">
            <option value="light" ${store.settings.theme === 'light' ? 'selected' : ''}>Sáng (Light)</option>
            <option value="dark" ${store.settings.theme === 'dark' ? 'selected' : ''}>Tối (Dark)</option>
          </select>
        </label>
        <label class="row">
          <span style="width:150px">Cỡ chữ bài đọc (${store.settings.readerSize}px)</span>
          <input type="range" min="14" max="28" value="${store.settings.readerSize}" id="set-size" />
        </label>
        <label class="row">
          <span style="width:150px">AI Endpoint</span>
          <input class="input" style="flex:1" id="set-ai-ep" value="${esc(store.settings.aiEndpoint)}" />
        </label>
        <label class="row">
          <span style="width:150px">AI Model</span>
          <input class="input" style="flex:1" id="set-ai-model" value="${esc(store.settings.aiModel)}" />
        </label>
        <label class="row">
          <span style="width:150px">API Key</span>
          <input class="input" type="password" style="flex:1" id="set-ai-key" value="${esc(store.settings.aiKey)}" placeholder="Dán Gemini / OpenAI API Key (lưu local)" />
        </label>
        <div class="row">
          <button class="btn primary" id="set-save">Lưu cài đặt</button>
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.switch!;
      store.setActivePack(id);
      showToast(`Đã chuyển sang gói: ${id}`);
      onPackChange();
    });
  });

  root.querySelector('#set-save')?.addEventListener('click', () => {
    store.saveSettings({
      theme: (root.querySelector<HTMLSelectElement>('#set-theme')?.value as 'light' | 'dark') || 'light',
      readerSize: Number(root.querySelector<HTMLInputElement>('#set-size')?.value || 18),
      aiEndpoint: root.querySelector<HTMLInputElement>('#set-ai-ep')?.value.trim() || '',
      aiModel: root.querySelector<HTMLInputElement>('#set-ai-model')?.value.trim() || '',
      aiKey: root.querySelector<HTMLInputElement>('#set-ai-key')?.value.trim() || '',
    });
    showToast('Đã lưu cài đặt');
  });
}
