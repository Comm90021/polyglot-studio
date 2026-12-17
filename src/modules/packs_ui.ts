import { importCard,bindImport } from './vocab_import';
import { api, isTauri } from '../core/bridge';
import { store } from '../core/store';
import { dailyAvailable } from './daily';
import { esc, showToast } from '../core/ui';

export const APP_VERSION = '0.4.1';
const RELEASES_API_URL = 'https://api.github.com/repos/Comm90021/polyglot-studio/releases?per_page=30';

interface ReleaseAssetInfo {
  name: string;
  url: string;
  size: number;
  version: string;
}

let updateCheckStatus = '';
let updateAssets: ReleaseAssetInfo[] = [];
let updateLatestVer = '';
let checkingUpdate = false;
let lastBackupJson = '';

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((x) => Number(x) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function parseAssetVersion(name: string): string {
  const m = name.match(/(\d+\.\d+\.\d+)/);
  return m ? m[1] : '';
}

function formatMb(bytes: number): string {
  if (!bytes) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function renderPacksUi(root: HTMLElement, onPackChange: () => void): Promise<void> {
  const activeId = store.activePack?.manifest.id;
  const reload = () => void renderPacksUi(root, onPackChange);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Gói Ngôn Ngữ & Cài đặt</h1>
        <div class="muted">Phiên bản <b>v${APP_VERSION}</b></div>
      </div>
    </div>

    ${importCard}
    ${dailyAvailable()?`<section class="card" style="margin-bottom:16px"><h3>Học liệu tiếng Nhật có sẵn</h3>
      <p class="muted">Mở Hôm nay để luyện đọc, nghe, Kaiwa, ôn từ và tra ngữ pháp. Bạn có thể học ngoại tuyến ngay.</p>
    </section>`:isTauri()?`<section class="card" style="margin-bottom:16px">
      <h3>Học liệu riêng · Tiếng Nhật</h3>
      <p class="muted">Chọn gói Polyglot Study JA (.tar) từ máy để dùng bộ đề N1, sách, ngữ pháp và hội thoại. Chỉ nhập tệp do bạn tạo hoặc từ nguồn tin cậy. Cần khoảng 1,5 GB trống. Tiến độ học được lưu riêng.</p>
      <button class="btn primary" id="load-private">Nhập gói học liệu</button>
      <span id="private-status" class="muted" role="status"></span>
    </section>`:''}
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
              <div class="muted">Dữ liệu: ${p.manifest.id==='ja' && dailyAvailable() ? 'Có lịch học và kho bài luyện' : p.has_content_db ? 'Có bộ đề cơ bản' : 'Dữ liệu mẫu'}</div>
              <div class="row" style="margin-top:12px">
                <button class="btn ${isActive ? 'success' : 'primary'} sm" data-switch="${esc(p.manifest.id)}">
                  ${isActive ? '✓ Đang sử dụng' : 'Chuyển sang gói này'}
                </button>
              </div>
            </div>`;
        })
        .join('')}
    </div>

    <div class="grid-cards">
      <div class="card">
        <h3>🔄 Cập nhật Polyglot Studio</h3>
        <div class="muted" style="margin-bottom:10px">
          Đang chạy: <b>Polyglot Studio v${APP_VERSION}</b>. Hãy xuất sao lưu trước khi đổi phiên bản. APK dùng khóa tạm có thể yêu cầu gỡ bản cũ. Giữ bản sao lưu bên ngoài ứng dụng.
        </div>
        <div class="row" style="margin-bottom:10px">
          <button class="btn primary sm" id="upd-check-btn" ${checkingUpdate ? 'disabled' : ''}>${checkingUpdate ? '⏳ Đang kiểm tra...' : '🔍 Kiểm tra bản mới nhất'}</button>
          <a class="btn sm" href="https://github.com/Comm90021/polyglot-studio/releases" target="_blank" rel="noopener noreferrer">🌐 Mở trang phát hành</a>
        </div>
        ${updateCheckStatus ? `<div style="font-size:13px;margin-bottom:8px">${updateCheckStatus}</div>` : ''}
        ${
          updateAssets.length > 0
            ? `<div style="display:grid;gap:6px">
                ${updateAssets
                  .map(
                    (a) => `
                  <div class="row" style="padding:6px 8px;border-radius:8px;background:var(--surface-2);font-size:12.5px">
                    <div style="min-width:0;flex:1">
                      <b>${esc(a.name)}</b>
                      <span class="muted">${a.version ? ` · v${esc(a.version)}` : ''}${a.size ? ` · ${formatMb(a.size)}` : ''}</span>
                    </div>
                    <a class="btn sm primary" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">⬇ Tải</a>
                  </div>`,
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>

      <div class="card">
        <h3>💾 Sao lưu & Khôi phục tiến độ</h3>
        <div class="muted" style="margin-bottom:10px">
          Xuất toàn bộ thẻ SRS, từ đã thuộc/từ đỏ, câu sai, sao đánh dấu, lịch sử thi thử & tiến độ đọc thành một tệp <code>.json</code> để chuyển máy hoặc phòng hờ trước khi cài đè APK.
        </div>
        <div class="row" style="margin-bottom:10px">
          <button class="btn primary sm" id="bk-export">⬇ Xuất sao lưu (.json)</button>
          <label class="btn sm">
            📂 Nhập & Gộp (.json)
            <input type="file" id="bk-import-merge" accept=".json,application/json" style="display:none" />
          </label>
          <label class="btn sm danger">
            ♻️ Khôi phục (ghi đè)
            <input type="file" id="bk-import-replace" accept=".json,application/json" style="display:none" />
          </label>
        </div>
        ${
          lastBackupJson
            ? `<details open>
                <summary class="muted" style="cursor:pointer;font-size:12px">Xem / Sao chép nhanh JSON sao lưu (dự phòng cho điện thoại)</summary>
                <textarea class="textarea" id="bk-preview" readonly style="margin-top:6px;min-height:80px;font-size:11px">${esc(lastBackupJson)}</textarea>
                <button class="btn sm" id="bk-copy" style="margin-top:6px">📋 Sao chép JSON</button>
              </details>`
            : ''
        }
      </div>
    </div>

    <div class="card">
      <h3>Cài đặt giao diện & AI</h3>
      <div style="display:grid;gap:10px;max-width:560px">
        <label class="row">
          <span style="width:150px">Giao diện</span>
          <select class="select" id="set-theme">
            <option value="light" ${store.settings.theme === 'light' ? 'selected' : ''}>Sáng</option>
            <option value="dark" ${store.settings.theme === 'dark' ? 'selected' : ''}>Tối</option>
          </select>
        </label>
        <label class="row">
          <span style="width:150px">Cỡ chữ bài đọc (${store.settings.readerSize}px)</span>
          <input type="range" min="14" max="28" value="${store.settings.readerSize}" id="set-size" />
        </label>
        <label class="row">
          <span style="width:150px">Địa chỉ AI</span>
          <input class="input" style="flex:1" id="set-ai-ep" value="${esc(store.settings.aiEndpoint)}" />
        </label>
        <label class="row">
          <span style="width:150px">Mô hình AI</span>
          <input class="input" style="flex:1" id="set-ai-model" value="${esc(store.settings.aiModel)}" />
        </label>
        <label class="row">
          <span style="width:150px">Khóa API</span>
          <input class="input" type="password" style="flex:1" id="set-ai-key" value="${esc(store.settings.aiKey)}" placeholder="Dán khóa API Gemini hoặc OpenAI (lưu trên máy)" />
        </label>
        <div class="row">
          <button class="btn primary" id="set-save">Lưu cài đặt</button>
        </div>
      </div>
    </div>
  `;

  bindImport(root);
  root.querySelectorAll<HTMLButtonElement>('[data-switch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.switch!;
      store.setActivePack(id);
      showToast(`Đã chuyển sang gói: ${id}`);
      onPackChange();
    });
  });

  root.querySelector<HTMLButtonElement>('#load-private')?.addEventListener('click',async (ev)=>{
    const button=ev.currentTarget as HTMLButtonElement;
    const status=root.querySelector<HTMLElement>('#private-status')!;
    button.disabled=true;
    status.textContent=' Chọn tệp .tar và chờ xác minh dữ liệu…';
    try {
      const count=await api.importLibrary();
      if(!count) { status.textContent='Đã hủy.';return; }
      store.setActivePack('ja');store.selectLevel('N1');
      window.location.reload();
    }catch(e){status.textContent='Không nhập được. '+String(e);}
    finally{button.disabled=false;}
  });

  root.querySelector('#upd-check-btn')?.addEventListener('click', async () => {
    checkingUpdate = true;
    updateCheckStatus = '';
    reload();
    try {
      type Asset = { name:string; browser_download_url:string; size:number };
      const releases = await api.fetchWebJson<{draft:boolean; assets:Asset[]}[]>(RELEASES_API_URL);
      const rawAssets = releases.filter(r=>!r.draft).flatMap(r=>r.assets||[])
        .filter(a=>/\.(apk|exe|msi|zip)$/i.test(a.name) && /^https:\/\/github\.com\/Comm90021\/polyglot-studio\/releases\/download\//.test(a.browser_download_url));
      const mapped: ReleaseAssetInfo[] = rawAssets.map((a) => ({
        name: String(a.name || ''),
        url: String(a.browser_download_url || ''),
        size: Number(a.size || 0),
        version: parseAssetVersion(String(a.name || '')),
      }));
      const versions = mapped.map((a) => a.version).filter(Boolean).sort(compareSemver);
      updateLatestVer = versions[versions.length - 1] || '';

      if(!updateLatestVer) throw Error('Chưa tìm thấy bộ cài có số phiên bản.');
      updateAssets = mapped.filter(a=>a.version===updateLatestVer && compareSemver(a.version,APP_VERSION)>=0);

      if (updateLatestVer && compareSemver(updateLatestVer, APP_VERSION) > 0) {
        updateCheckStatus = `<span class="ok"><b>🎉 Có bản mới v${esc(updateLatestVer)}!</b> Sao lưu tiến độ trước khi cài.</span>`;
      } else {
        updateCheckStatus = `<span class="ok">✓ Bạn đang dùng phiên bản mới nhất (v${APP_VERSION}).</span>`;
      }
    } catch (err) {
      updateCheckStatus = `<span class="bad">Không kiểm tra được bản mới: ${esc(err instanceof Error ? err.message : String(err))}</span>`;
    } finally {
      checkingUpdate = false;
      reload();
    }
  });

  root.querySelector('#bk-export')?.addEventListener('click', async () => {
    try {
      const json = await api.exportProgressBackup();
      lastBackupJson = json;
      if(isTauri()){
        const saved=await api.saveProgressFile(json);
        showToast(saved?'Đã lưu tệp tiến độ.':'Đã hủy lưu.');
        reload();return;
      }
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `polyglot-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast('Đã tạo tệp sao lưu tiến độ!');
      reload();
    } catch (err) {
      showToast(`Lỗi xuất sao lưu: ${String(err)}`);
    }
  });

  root.querySelector('#bk-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(lastBackupJson);
      showToast('Đã sao chép JSON sao lưu');
    } catch {
      const ta = root.querySelector<HTMLTextAreaElement>('#bk-preview');
      ta?.select();
      showToast('Hãy giữ chọn để sao chép từ ô JSON');
    }
  });

  const handleImport = async (input: HTMLInputElement, mode: 'merge' | 'replace') => {
    const file = input.files?.[0];
    if (!file && !isTauri()) return;
    if (mode === 'replace' && !window.confirm('Khôi phục ghi đè sẽ thay toàn bộ tiến độ hiện tại bằng tệp này. Tiếp tục?')) {
      input.value = '';
      return;
    }
    try {
      const text = file ? await file.text() : await api.pickProgressFile();
      if(!text)return;
      const msg = await api.importProgressBackup(text, mode);
      showToast(msg);
      window.location.reload();
    } catch (err) {
      showToast(`Lỗi khôi phục: ${String(err)}`);
    } finally {
      input.value = '';
    }
  };

  if(isTauri()) for(const mode of ['merge','replace'] as const){
    const input=root.querySelector<HTMLInputElement>('#bk-import-'+mode)!;
    input.addEventListener('click',ev=>{ev.preventDefault();void handleImport(input,mode);});
  }
  root.querySelector<HTMLInputElement>('#bk-import-merge')?.addEventListener('change', (e) => {
    void handleImport(e.target as HTMLInputElement, 'merge');
  });
  root.querySelector<HTMLInputElement>('#bk-import-replace')?.addEventListener('change', (e) => {
    void handleImport(e.target as HTMLInputElement, 'replace');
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
