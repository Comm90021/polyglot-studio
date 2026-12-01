import { api } from '../core/bridge';
import { store } from '../core/store';
import { esc, showToast, speakText } from '../core/ui';
import type { SrsCard, VocabBook, VocabItem } from '../core/types';

let activeTab: 'grid' | 'srs' = 'grid';
let hideReading = false;
let hideMeaning = false;
let hideEtymology = false;
let onlyUnknown = false;
let selectedBook = 'ALL';
let searchText = '';

export async function renderVocab(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const books: VocabBook[] = await api.getVocabBooks(packId);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Từ vựng · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Kết hợp Quét lưới che cột (từ Tu vung N2) + SRS 5 hộp & Sổ tay (từ nihongo-n2)</div>
      </div>
      <div class="row">
        <button class="btn ${activeTab === 'grid' ? 'primary' : ''}" id="tab-grid">Quét lưới che cột</button>
        <button class="btn ${activeTab === 'srs' ? 'primary' : ''}" id="tab-srs">Ôn SRS & Sổ tay</button>
      </div>
    </div>
    <div id="vocab-body"></div>
  `;

  root.querySelector('#tab-grid')?.addEventListener('click', () => {
    activeTab = 'grid';
    void renderVocab(root);
  });
  root.querySelector('#tab-srs')?.addEventListener('click', () => {
    activeTab = 'srs';
    void renderVocab(root);
  });

  const body = root.querySelector<HTMLElement>('#vocab-body')!;
  if (activeTab === 'grid') {
    await renderGridMode(body, packId, books, pack.manifest.etymology_label || 'Gốc từ', pack.manifest.tts.bcp47);
  } else {
    await renderSrsMode(body, packId, pack.manifest.tts.bcp47);
  }
}

async function renderGridMode(
  body: HTMLElement,
  packId: string,
  books: VocabBook[],
  etymologyLabel: string,
  bcp47: string,
): Promise<void> {
  const items: VocabItem[] = await api.queryVocab(packId, {
    bookId: selectedBook,
    search: searchText,
    onlyUnknown,
    limit: 120,
    offset: 0,
  });

  body.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="row">
        <select class="select" id="v-book">
          <option value="ALL">Tất cả nguồn (${books.length})</option>
          ${books.map((b) => `<option value="${esc(b.id)}" ${selectedBook === b.id ? 'selected' : ''}>${esc(b.name)} (${esc(b.level)})</option>`).join('')}
        </select>
        <input class="input" id="v-search" placeholder="Tìm từ, cách đọc, nghĩa..." value="${esc(searchText)}" />
        <label class="row" style="font-size:13px"><input type="checkbox" id="v-unknown" ${onlyUnknown ? 'checked' : ''}/> Chỉ từ chưa thuộc</label>
        <span class="spacer"></span>
        <button class="btn sm ${hideReading ? 'primary' : ''}" id="toggle-r">Che đọc</button>
        <button class="btn sm ${hideEtymology ? 'primary' : ''}" id="toggle-e">Che ${esc(etymologyLabel)}</button>
        <button class="btn sm ${hideMeaning ? 'primary' : ''}" id="toggle-m">Che nghĩa</button>
      </div>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Từ vựng</th>
            <th>Cách đọc</th>
            <th>${esc(etymologyLabel)}</th>
            <th>Nghĩa & Cách dùng</th>
            <th>Trạng thái / Thao tác</th>
          </tr>
        </thead>
        <tbody>
          ${
            items.length === 0
              ? `<tr><td colspan="5" class="muted">Không có từ vựng khớp bộ lọc.</td></tr>`
              : items
                  .map(
                    (it) => `
                  <tr data-id="${esc(it.id)}">
                    <td>
                      <b class="lang-text" style="font-size:18px">${esc(it.word)}</b>
                      <button class="btn sm" data-speak="${esc(it.word)}" title="Nghe phát âm">🔊</button>
                    </td>
                    <td class="${hideReading ? 'hidden-col' : ''}">${esc(it.reading)}</td>
                    <td class="${hideEtymology ? 'hidden-col' : ''}">${esc(it.etymology)}</td>
                    <td class="${hideMeaning ? 'hidden-col' : ''}">
                      <div><b>${esc(it.meaning)}</b></div>
                      ${it.usage_note ? `<div class="muted">${esc(it.usage_note)}</div>` : ''}
                      ${it.synonyms ? `<div class="muted">≈ ${esc(it.synonyms)}</div>` : ''}
                    </td>
                    <td>
                      <div class="row">
                        <span class="badge ${esc(it.mark_status)}">${it.mark_status === 'unknown' ? 'Chưa thuộc' : it.mark_status === 'known' ? 'Đã thuộc' : 'Chưa chấm'}</span>
                        <button class="btn sm" data-mark="unknown">Chưa thuộc</button>
                        <button class="btn sm" data-mark="known">Thuộc</button>
                        <button class="btn sm primary" data-srs="1">+ SRS</button>
                      </div>
                    </td>
                  </tr>`,
                  )
                  .join('')
          }
        </tbody>
      </table>
    </div>
  `;

  body.querySelector<HTMLSelectElement>('#v-book')?.addEventListener('change', (e) => {
    selectedBook = (e.target as HTMLSelectElement).value;
    void renderGridMode(body, packId, books, etymologyLabel, bcp47);
  });
  body.querySelector<HTMLInputElement>('#v-search')?.addEventListener('change', (e) => {
    searchText = (e.target as HTMLInputElement).value;
    void renderGridMode(body, packId, books, etymologyLabel, bcp47);
  });
  body.querySelector<HTMLInputElement>('#v-unknown')?.addEventListener('change', (e) => {
    onlyUnknown = (e.target as HTMLInputElement).checked;
    void renderGridMode(body, packId, books, etymologyLabel, bcp47);
  });
  body.querySelector('#toggle-r')?.addEventListener('click', () => {
    hideReading = !hideReading;
    void renderGridMode(body, packId, books, etymologyLabel, bcp47);
  });
  body.querySelector('#toggle-e')?.addEventListener('click', () => {
    hideEtymology = !hideEtymology;
    void renderGridMode(body, packId, books, etymologyLabel, bcp47);
  });
  body.querySelector('#toggle-m')?.addEventListener('click', () => {
    hideMeaning = !hideMeaning;
    void renderGridMode(body, packId, books, etymologyLabel, bcp47);
  });

  body.querySelectorAll<HTMLElement>('[data-speak]').forEach((btn) => {
    btn.addEventListener('click', () => speakText(btn.dataset.speak || '', bcp47));
  });

  body.querySelectorAll<HTMLElement>('[data-mark]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tr = btn.closest('tr');
      const id = tr?.dataset.id;
      if (!id) return;
      const status = btn.dataset.mark || 'unknown';
      await api.setVocabMark(packId, id, status);
      await renderGridMode(body, packId, books, etymologyLabel, bcp47);
    });
  });

  body.querySelectorAll<HTMLElement>('[data-srs]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const tr = btn.closest('tr');
      const id = tr?.dataset.id;
      const item = items.find((x) => x.id === id);
      if (!item) return;
      await api.addToSrs(packId, {
        itemId: item.id,
        itemType: 'vocab',
        term: item.word,
        reading: item.reading,
        meaning: item.meaning,
        extra: item.usage_note || item.etymology,
      });
      showToast(`Đã thêm "${item.word}" vào lịch ôn SRS`);
    });
  });
}

async function renderSrsMode(body: HTMLElement, packId: string, bcp47: string): Promise<void> {
  const due: SrsCard[] = await api.getDueSrs(packId, 40);
  let flipped = false;
  const current = due[0];

  body.innerHTML = `
    <div class="grid-cards">
      <div class="card">
        <h3>${due.length > 0 ? `Thẻ cần ôn (${due.length})` : 'Hết thẻ đến hạn hôm nay!'}</h3>
        ${
          current
            ? `<div style="padding:18px 0;text-align:center">
                <div class="badge">Hộp ${current.box} · Chu kỳ ${current.interval_days} ngày · Quên ${current.lapses}</div>
                <div class="lang-text" style="font-size:34px;font-weight:700;margin:14px 0">${esc(current.term)}</div>
                <button class="btn sm" id="srs-speak">🔊 Nghe</button>
                <div id="srs-answer" style="display:none;margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">
                  <div style="font-size:18px;font-weight:600">${esc(current.reading)}</div>
                  <div style="font-size:16px;margin:6px 0">${esc(current.meaning)}</div>
                  ${current.extra ? `<div class="muted">${esc(current.extra)}</div>` : ''}
                </div>
              </div>
              <div class="row" style="justify-content:center">
                <button class="btn primary" id="srs-flip">Hiện đáp án</button>
                <button class="btn danger" id="srs-wrong" style="display:none">Quên (ôn lại mai)</button>
                <button class="btn success" id="srs-right" style="display:none">Nhớ (lên hộp)</button>
              </div>`
            : `<p class="muted">Mày có thể thêm thẻ mới từ Tab Quét lưới, Đọc bài, hoặc biểu mẫu Sổ tay bên cạnh.</p>`
        }
      </div>

      <div class="card">
        <h3>Thêm nhanh vào Sổ tay (SRS)</h3>
        <div style="display:grid;gap:8px">
          <input class="input" id="nb-term" placeholder="Từ / Mẫu ngữ pháp" />
          <input class="input" id="nb-read" placeholder="Cách đọc / Phiên âm" />
          <input class="input" id="nb-mean" placeholder="Nghĩa tiếng Việt" />
          <input class="input" id="nb-extra" placeholder="Ghi chú / Ví dụ" />
          <button class="btn primary" id="nb-add">Lưu vào Sổ tay SRS</button>
        </div>
      </div>
    </div>
  `;

  body.querySelector('#srs-speak')?.addEventListener('click', () => current && speakText(current.term, bcp47));
  body.querySelector('#srs-flip')?.addEventListener('click', () => {
    if (flipped) return;
    flipped = true;
    const ans = body.querySelector<HTMLElement>('#srs-answer');
    const w = body.querySelector<HTMLElement>('#srs-wrong');
    const r = body.querySelector<HTMLElement>('#srs-right');
    const f = body.querySelector<HTMLElement>('#srs-flip');
    if (ans) ans.style.display = 'block';
    if (w) w.style.display = 'inline-block';
    if (r) r.style.display = 'inline-block';
    if (f) f.style.display = 'none';
  });

  body.querySelector('#srs-wrong')?.addEventListener('click', async () => {
    if (!current) return;
    await api.reviewSrs(packId, current.item_id, false);
    await renderSrsMode(body, packId, bcp47);
  });
  body.querySelector('#srs-right')?.addEventListener('click', async () => {
    if (!current) return;
    const next = await api.reviewSrs(packId, current.item_id, true);
    showToast(`Hẹn ôn lại sau ${next.interval_days} ngày (Hộp ${next.box})`);
    await renderSrsMode(body, packId, bcp47);
  });

  body.querySelector('#nb-add')?.addEventListener('click', async () => {
    const term = body.querySelector<HTMLInputElement>('#nb-term')?.value.trim() || '';
    const reading = body.querySelector<HTMLInputElement>('#nb-read')?.value.trim() || '';
    const meaning = body.querySelector<HTMLInputElement>('#nb-mean')?.value.trim() || '';
    const extra = body.querySelector<HTMLInputElement>('#nb-extra')?.value.trim() || '';
    if (!term || !meaning) {
      showToast('Nhập ít nhất Từ và Nghĩa');
      return;
    }
    await api.addToSrs(packId, {
      itemId: `custom-${Date.now()}`,
      itemType: 'custom',
      term,
      reading,
      meaning,
      extra,
    });
    showToast(`Đã thêm "${term}" vào Sổ tay`);
    await renderSrsMode(body, packId, bcp47);
  });
}
