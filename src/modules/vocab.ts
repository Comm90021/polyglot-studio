import { api } from '../core/bridge';
import { store } from '../core/store';
import { esc, showToast, speakText } from '../core/ui';
import { VOCAB_MASK_PRESETS, formatQuizView, type MaskState, type VocabMaskPreset } from '../core/vocab_logic';
import type { SrsCard, VocabBook, VocabItem, VocabQuizItem } from '../core/types';

let activeTab: 'grid' | 'quiz' | 'srs' = 'grid';

// Grid / Card state
let statusFilter: 'all' | 'unknown' | 'known' | 'unmarked' = 'all';
let selectedBook = 'ALL';
let searchText = '';
let onlyExam = false;
let showGridTools: boolean | undefined;
let onlyMultiBook = false;
let orderBy: 'default' | 'exam' | 'books' | 'random' = 'default';
let layoutMode: 'card' | 'table' = 'card';
let maskPreset: VocabMaskPreset = 'all';
let maskState: MaskState = { hideWord: false, hideReading: false, hideEtymology: false, hideMeaning: false };
let pageSize = 50;
let pageOffset = 0;
let autoPlayTimer: number | null = null;
let autoPlayVoice = false;
let autoPlayIntervalMs = 2500;
let detailItem: VocabItem | null = null;
const revealedCells = new Set<string>();

// Quiz state
let quizKind: 'mix' | 'doc' | 'nghia' | 'dong' | 'trai' = 'mix';
let quizSource: 'priority' | 'red' | 'exam' | 'books' = 'priority';
let quizReverse = false;
let quizQueue: VocabQuizItem[] = [];
let quizIdx = 0;
let quizPicked = new Map<number, number>();
let quizStats = { done: 0, correct: 0 };

export function stopAutoPlay(): void {
  if (autoPlayTimer !== null) {
    window.clearInterval(autoPlayTimer);
    autoPlayTimer = null;
  }
}

export function consumeVocabIntent(): void {
  if (store.subIntent === 'vocab_quiz') {
    activeTab = 'quiz';
    store.subIntent = '';
  } else if (store.subIntent === 'vocab_srs') {
    activeTab = 'srs';
    store.subIntent = '';
  } else if (store.subIntent === 'vocab_grid') {
    activeTab = 'grid';
    store.subIntent = '';
  }
}

let currentCollection = '';

export async function renderVocab(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const books = await api.getVocabBooks(packId);
  const context = packId + store.examLevel;
  if (context !== currentCollection || store.subIntent === 'vocab_tettei') {
    const tettei = books.some(b => b.id === 'TET');
    selectedBook = tettei && (store.examLevel === 'N1' || store.subIntent === 'vocab_tettei') ? 'TET' : 'ALL';
    searchText = '';
    pageOffset = 0;
    onlyExam = onlyMultiBook = false;
    statusFilter = 'all';
    detailItem = null;
    activeTab = 'grid';
    quizQueue = [];
    quizKind = 'mix';
    quizSource = selectedBook === 'TET' ? 'books' : 'priority';
    quizStats = { done: 0, correct: 0 };
    currentCollection = context;
    if (store.subIntent === 'vocab_tettei') store.subIntent = '';
  }
  consumeVocabIntent();

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Từ vựng · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Che cột để tự kiểm tra và lưu từ khó vào sổ tay.</div>
      </div>
      <div class="row">
        <button class="btn ${activeTab === 'grid' ? 'primary' : ''}" id="tab-grid">Quét từ</button>
        <button class="btn ${activeTab === 'quiz' ? 'primary' : ''}" id="tab-quiz">Trắc nghiệm</button>
        <button class="btn ${activeTab === 'srs' ? 'primary' : ''}" id="tab-srs">SRS & Sổ tay</button>
      </div>
    </div>
    <div id="vocab-body"></div>
  `;

  root.querySelector('#tab-grid')?.addEventListener('click', () => {
    stopAutoPlay();
    activeTab = 'grid';
    void renderVocab(root);
  });
  root.querySelector('#tab-quiz')?.addEventListener('click', () => {
    stopAutoPlay();
    activeTab = 'quiz';
    void renderVocab(root);
  });
  root.querySelector('#tab-srs')?.addEventListener('click', () => {
    stopAutoPlay();
    activeTab = 'srs';
    void renderVocab(root);
  });

  const body = root.querySelector<HTMLElement>('#vocab-body')!;
  const etymologyLabel = pack.manifest.etymology_label || 'Hán Việt';
  const bcp47 = pack.manifest.tts.bcp47;

  if (activeTab === 'grid') {
    await renderGridMode(body, packId, books, etymologyLabel, bcp47);
  } else if (activeTab === 'quiz') {
    await renderQuizMode(body, packId, books, bcp47);
  } else {
    await renderSrsMode(body, packId, bcp47);
  }
}

function renderCellHtml(itemId: string, col: string, content: string, hidden: boolean, extraCls = ''): string {
  const key = `${itemId}:${col}`;
  const isRevealed = revealedCells.has(key);
  const maskedCls = hidden && !isRevealed ? 'hidden-col' : '';
  return `<span class="maskable ${maskedCls} ${extraCls}" data-reveal-cell="${esc(key)}" title="${hidden ? 'Bấm để lật/ẩn' : ''}">${content}</span>`;
}

async function renderGridMode(
  body: HTMLElement,
  packId: string,
  books: VocabBook[],
  etymologyLabel: string,
  bcp47: string,
): Promise<void> {
  const page = await api.queryVocabPage(packId, {
    bookId: selectedBook,
    search: searchText,
    statusFilter,
    onlyExam,
    onlyMultiBook,
    orderBy,
    limit: pageSize,
    offset: pageOffset,
  });
  const items = page.items;
  const total = page.total;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const curPage = Math.floor(pageOffset / pageSize) + 1;
  const bookMap = new Map(books.map((b) => [b.id, b.name]));

  body.innerHTML = `
    <div class="card" style="margin-bottom:12px;display:grid;gap:10px">
      <div class="row">
        <button class="btn sm ${statusFilter === 'all' ? 'primary' : ''}" data-vstatus="all">Tất cả</button>
        <button class="btn sm ${statusFilter === 'unknown' ? 'danger' : ''}" data-vstatus="unknown">Chưa thuộc</button>
        <button class="btn sm ${statusFilter === 'unmarked' ? 'primary' : ''}" data-vstatus="unmarked">Chưa chấm</button>
        <button class="btn sm ${statusFilter === 'known' ? 'success' : ''}" data-vstatus="known">Đã thuộc</button>
        <span class="spacer"></span>
        <div class="row" style="gap:4px">
          <button class="btn sm ${layoutMode === 'card' ? 'primary' : ''}" data-vlayout="card">Thẻ</button>
          <button class="btn sm ${layoutMode === 'table' ? 'primary' : ''}" data-vlayout="table">Bảng</button>
        </div>
      </div>

      <div class="row">
        <select class="select" id="v-book">
          <option value="ALL">Tất cả sách (${books.length})</option>
          ${books.map((b) => `<option value="${esc(b.id)}" ${selectedBook === b.id ? 'selected' : ''}>${esc(b.name)} (${esc(b.level)})</option>`).join('')}
        </select>
        <input class="input" id="v-search" style="min-width:200px;flex:1" placeholder="Tìm từ, cách đọc, Hán Việt, nghĩa, đồng nghĩa..." value="${esc(searchText)}" />
        <select class="select" id="v-order">
          <option value="default" ${orderBy === 'default' ? 'selected' : ''}>Thứ tự gốc</option>
          <option value="exam" ${orderBy === 'exam' ? 'selected' : ''}>Ra đề nhiều trước</option>
          <option value="books" ${orderBy === 'books' ? 'selected' : ''}>Nhiều sách trước</option>
          <option value="random" ${orderBy === 'random' ? 'selected' : ''}>Trộn ngẫu nhiên</option>
        </select>
      </div>

      <details class="grid-tools" ${(showGridTools ?? window.innerWidth > 660) ? 'open' : ''}>
      <summary>Lọc theo nguồn, che cột và tự lướt</summary>
      <div class="row" style="font-size:13px">
        <label class="row" style="gap:5px"><input type="checkbox" id="v-exam" ${onlyExam ? 'checked' : ''}/> Chỉ từ đã ra đề</label>
        <label class="row" style="gap:5px"><input type="checkbox" id="v-multi" ${onlyMultiBook ? 'checked' : ''}/> Có ở ≥ 2 sách</label>
        <span class="spacer"></span>
        <span class="muted">Mẫu che:</span>
        ${VOCAB_MASK_PRESETS.map((p) => `<button class="btn sm ${maskPreset === p.id ? 'primary' : ''}" data-preset="${p.id}">${esc(p.label)}</button>`).join('')}
      </div>

      <div class="row" style="font-size:13px">
        <span class="muted">Che từng cột:</span>
        <button class="btn sm ${maskState.hideWord ? 'primary' : ''}" id="toggle-w">Che từ</button>
        <button class="btn sm ${maskState.hideReading ? 'primary' : ''}" id="toggle-r">Che đọc</button>
        <button class="btn sm ${maskState.hideEtymology ? 'primary' : ''}" id="toggle-e">Che ${esc(etymologyLabel)}</button>
        <button class="btn sm ${maskState.hideMeaning ? 'primary' : ''}" id="toggle-m">Che nghĩa</button>
        <span class="spacer"></span>
        <button class="btn sm ${autoPlayTimer !== null ? 'danger' : ''}" id="v-auto-btn">${autoPlayTimer !== null ? '⏸ Dừng lướt' : '▶ Tự động lướt'}</button>
        <select class="select" id="v-auto-speed" style="padding:4px 6px;font-size:12px">
          <option value="1500" ${autoPlayIntervalMs === 1500 ? 'selected' : ''}>1.5s</option>
          <option value="2500" ${autoPlayIntervalMs === 2500 ? 'selected' : ''}>2.5s</option>
          <option value="4000" ${autoPlayIntervalMs === 4000 ? 'selected' : ''}>4s</option>
        </select>
        <label class="row" style="gap:4px"><input type="checkbox" id="v-auto-voice" ${autoPlayVoice ? 'checked' : ''}/> 🔊 Đọc khi lướt</label>
      </div>
      </details>
    </div>

    <div class="row" style="margin-bottom:10px">
      <span class="muted">Hiển thị <b>${items.length ? pageOffset + 1 : 0}–${pageOffset + items.length}</b> / <b>${total.toLocaleString('vi-VN')}</b> từ · Bấm vào ô bị che để lật xem</span>
      <span class="spacer"></span>
      <input class="input" id="v-jump-num" type="number" min="1" max="${Math.max(1, total)}" placeholder="Nhảy tới #" style="width:95px;padding:5px 8px" />
      <button class="btn sm" id="v-jump-go">Đi</button>
      <button class="btn sm" id="v-prev-page" ${pageOffset <= 0 ? 'disabled' : ''}>‹ Trước</button>
      <span class="muted">Trang ${curPage}/${totalPages}</span>
      <button class="btn sm" id="v-next-page" ${pageOffset + items.length >= total ? 'disabled' : ''}>Sau ›</button>
    </div>

    <div id="vocab-list-host">
      ${
        items.length === 0
          ? `<div class="card muted">Không có từ vựng khớp bộ lọc.</div>`
          : layoutMode === 'card'
            ? `<div class="vocab-cards">
                ${items
                  .map((it, idx) => {
                    const numNo = it.id.startsWith('ja-tettei-') ? Number(it.id.split('-').pop()) : pageOffset + idx + 1;
                    const examCnt = (it.exam_refs || []).length;
                    return `
                    <div class="card vocab-card" data-id="${esc(it.id)}">
                      <div class="row" style="margin-bottom:6px">
                        <span class="muted" style="font-size:12px">#${numNo}</span>
                        ${renderCellHtml(it.id, 'word', `<b class="lang-text" style="font-size:22px">${esc(it.word)}</b>`, maskState.hideWord)}
                        <button class="btn sm" data-speak="${esc(it.reading || it.word)}" title="Nghe">🔊</button>
                        ${examCnt > 0 ? `<span class="badge" style="background:var(--accent-soft);color:var(--accent)">Ra đề ×${examCnt}</span>` : ''}
                        <span class="spacer"></span>
                        <span class="badge ${esc(it.mark_status)}">${it.mark_status === 'unknown' ? 'Từ đỏ' : it.mark_status === 'known' ? 'Thuộc' : 'Chưa chấm'}</span>
                      </div>
                      <div class="row" style="margin-bottom:6px;gap:12px">
                        <div>${renderCellHtml(it.id, 'reading', `<span class="lang-text" style="font-size:15px">${esc(it.reading)}</span>`, maskState.hideReading)}</div>
                        ${it.etymology ? `<div>${renderCellHtml(it.id, 'etym', `<span class="badge">${esc(it.etymology)}</span>`, maskState.hideEtymology)}</div>` : ''}
                      </div>
                      <div style="margin-bottom:8px">
                        ${renderCellHtml(
                          it.id,
                          'meaning',
                          `<b>${esc(it.meaning)}</b>${it.usage_note ? `<div class="muted" style="margin-top:3px">${esc(it.usage_note)}</div>` : ''}${it.synonyms ? `<div class="muted">≈ ${esc(it.synonyms)}</div>` : ''}`,
                          maskState.hideMeaning,
                        )}
                      </div>
                      ${it.id.startsWith('ja-tettei-') ? `<details class="example"><summary>Ví dụ song ngữ</summary>
                        <div class="lang-text">${esc(it.extra[0])}</div><div class="muted">${esc(it.extra[1])}</div>
                        <button class="btn sm" data-speak="${esc(it.extra[0])}">Nghe ví dụ</button></details>` : ''}
                      <div class="row">
                        <button class="btn sm danger" data-mark="unknown">✗ Chưa thuộc</button>
                        <button class="btn sm success" data-mark="known">✓ Thuộc</button>
                        <button class="btn sm primary" data-srs="1">+ SRS</button>
                        <button class="btn sm" data-detail="${esc(it.id)}">Chi tiết</button>
                      </div>
                    </div>`;
                  })
                  .join('')}
              </div>`
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Từ vựng</th>
                      <th>Cách đọc</th>
                      <th>${esc(etymologyLabel)}</th>
                      <th>Nghĩa & Cách dùng</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${items
                      .map((it, idx) => {
                        const numNo = it.id.startsWith('ja-tettei-') ? Number(it.id.split('-').pop()) : pageOffset + idx + 1;
                        return `
                        <tr data-id="${esc(it.id)}">
                          <td class="muted">${numNo}</td>
                          <td>
                            ${renderCellHtml(it.id, 'word', `<b class="lang-text" style="font-size:18px">${esc(it.word)}</b>`, maskState.hideWord)}
                            <button class="btn sm" data-speak="${esc(it.reading || it.word)}" title="Nghe">🔊</button>
                          </td>
                          <td>${renderCellHtml(it.id, 'reading', esc(it.reading), maskState.hideReading)}</td>
                          <td>${renderCellHtml(it.id, 'etym', esc(it.etymology), maskState.hideEtymology)}</td>
                          <td>${renderCellHtml(it.id, 'meaning', `<b>${esc(it.meaning)}</b>${it.usage_note ? `<div class="muted">${esc(it.usage_note)}</div>` : ''}`, maskState.hideMeaning)}</td>
                          <td>
                            <div class="row">
                              <span class="badge ${esc(it.mark_status)}">${it.mark_status === 'unknown' ? 'Từ đỏ' : it.mark_status === 'known' ? 'Thuộc' : 'Chưa chấm'}</span>
                              <button class="btn sm" data-mark="unknown">✗</button>
                              <button class="btn sm" data-mark="known">✓</button>
                              <button class="btn sm primary" data-srs="1">+SRS</button>
                              <button class="btn sm" data-detail="${esc(it.id)}">Chi tiết</button>
                            </div>
                          </td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
      }
    </div>

    ${
      detailItem
        ? `<div class="popup-dict" style="max-height:75vh;overflow-y:auto">
            <div class="row" style="margin-bottom:8px">
              <b class="lang-text" style="font-size:22px">${esc(detailItem.word)}</b>
              <button class="btn sm" id="det-speak">🔊</button>
              <span class="spacer"></span>
              <button class="btn sm" id="det-close">✕</button>
            </div>
            <div class="muted" style="margin-bottom:6px">${esc(detailItem.reading)} ${detailItem.etymology ? `· ${esc(detailItem.etymology)}` : ''}</div>
            <div style="font-size:15px;font-weight:600;margin-bottom:8px">${esc(detailItem.meaning)}</div>
            ${detailItem.synonyms ? `<div style="margin-bottom:4px"><b>Đồng nghĩa:</b> <span class="lang-text" style="font-size:14px">${esc(detailItem.synonyms)}</span></div>` : ''}
            ${detailItem.antonyms ? `<div style="margin-bottom:4px"><b>Trái nghĩa:</b> <span class="lang-text" style="font-size:14px">${esc(detailItem.antonyms)}</span></div>` : ''}
            ${detailItem.related ? `<div style="margin-bottom:4px"><b>Liên quan:</b> <span class="lang-text" style="font-size:14px">${esc(detailItem.related)}</span></div>` : ''}
            ${detailItem.usage_note ? `<div style="margin-bottom:4px"><b>Cách dùng:</b> ${esc(detailItem.usage_note)}</div>` : ''}
            ${detailItem.extra?.length ? `<div class="muted" style="margin-bottom:4px"><b>${detailItem.id.startsWith('ja-tettei-') ? 'Ví dụ' : 'Nghĩa khác'}</b> ${esc(detailItem.extra.join(' · '))}</div>` : ''}
            ${
              detailItem.sources?.length
                ? `<div class="muted" style="margin-bottom:4px"><b>Sách:</b> ${detailItem.sources.map((s: any) => `${esc(bookMap.get(s[0]) || s[0])} #${s[1]}`).join(', ')}</div>`
                : ''
            }
            ${
              detailItem.exam_refs?.length
                ? `<div class="muted"><b>Đã ra đề:</b> ${detailItem.exam_refs.map((r: any) => `${esc(r[0])} (Câu ${r[1]}, 問題${r[2]})`).join(' · ')}</div>`
                : ''
            }
          </div>`
        : ''
    }
  `;

  const reload = () => void renderGridMode(body, packId, books, etymologyLabel, bcp47);

  const gridTools = body.querySelector<HTMLDetailsElement>('.grid-tools')!;
  gridTools.ontoggle = () => { showGridTools = gridTools.open; };
  body.querySelectorAll<HTMLElement>('[data-vstatus]').forEach((b) => {
    b.addEventListener('click', () => {
      statusFilter = b.dataset.vstatus as typeof statusFilter;
      pageOffset = 0;
      reload();
    });
  });
  body.querySelectorAll<HTMLElement>('[data-vlayout]').forEach((b) => {
    b.addEventListener('click', () => {
      layoutMode = b.dataset.vlayout as typeof layoutMode;
      reload();
    });
  });
  body.querySelector<HTMLSelectElement>('#v-book')?.addEventListener('change', (e) => {
    selectedBook = (e.target as HTMLSelectElement).value;
    if (selectedBook === 'TET') {
      onlyExam = onlyMultiBook = false;
      quizKind = 'mix';
    }
    quizSource = selectedBook === 'ALL' ? 'priority' : 'books';
    quizQueue = [];
    detailItem = null;
    pageOffset = 0;
    reload();
  });
  body.querySelector<HTMLInputElement>('#v-search')?.addEventListener('change', (e) => {
    searchText = (e.target as HTMLInputElement).value;
    pageOffset = 0;
    reload();
  });
  body.querySelector<HTMLSelectElement>('#v-order')?.addEventListener('change', (e) => {
    orderBy = (e.target as HTMLSelectElement).value as typeof orderBy;
    pageOffset = 0;
    reload();
  });
  body.querySelector<HTMLInputElement>('#v-exam')?.addEventListener('change', (e) => {
    onlyExam = (e.target as HTMLInputElement).checked;
    pageOffset = 0;
    reload();
  });
  body.querySelector<HTMLInputElement>('#v-multi')?.addEventListener('change', (e) => {
    onlyMultiBook = (e.target as HTMLInputElement).checked;
    pageOffset = 0;
    reload();
  });

  body.querySelectorAll<HTMLElement>('[data-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      const id = b.dataset.preset as VocabMaskPreset;
      const found = VOCAB_MASK_PRESETS.find((p) => p.id === id);
      if (found) {
        maskPreset = id;
        maskState = { ...found.mask };
        revealedCells.clear();
        reload();
      }
    });
  });

  const toggleMask = (field: keyof MaskState) => {
    maskState[field] = !maskState[field];
    revealedCells.clear();
    reload();
  };
  body.querySelector('#toggle-w')?.addEventListener('click', () => toggleMask('hideWord'));
  body.querySelector('#toggle-r')?.addEventListener('click', () => toggleMask('hideReading'));
  body.querySelector('#toggle-e')?.addEventListener('click', () => toggleMask('hideEtymology'));
  body.querySelector('#toggle-m')?.addEventListener('click', () => toggleMask('hideMeaning'));

  body.querySelectorAll<HTMLElement>('[data-reveal-cell]').forEach((el) => {
    el.addEventListener('click', () => {
      const key = el.dataset.revealCell!;
      if (revealedCells.has(key)) {
        revealedCells.delete(key);
        el.classList.add('hidden-col');
      } else {
        revealedCells.add(key);
        el.classList.remove('hidden-col');
      }
    });
  });

  body.querySelector('#v-prev-page')?.addEventListener('click', () => {
    pageOffset = Math.max(0, pageOffset - pageSize);
    reload();
  });
  body.querySelector('#v-next-page')?.addEventListener('click', () => {
    if (pageOffset + pageSize < total) {
      pageOffset += pageSize;
      reload();
    }
  });
  body.querySelector('#v-jump-go')?.addEventListener('click', () => {
    const n = Number(body.querySelector<HTMLInputElement>('#v-jump-num')?.value || 1);
    const clamped = Math.max(1, Math.min(total || 1, n));
    pageOffset = Math.floor((clamped - 1) / pageSize) * pageSize;
    reload();
  });

  body.querySelector<HTMLSelectElement>('#v-auto-speed')?.addEventListener('change', (e) => {
    autoPlayIntervalMs = Number((e.target as HTMLSelectElement).value) || 2500;
  });
  body.querySelector<HTMLInputElement>('#v-auto-voice')?.addEventListener('change', (e) => {
    autoPlayVoice = (e.target as HTMLInputElement).checked;
  });
  body.querySelector('#v-auto-btn')?.addEventListener('click', () => {
    if (autoPlayTimer !== null) {
      stopAutoPlay();
      reload();
      return;
    }
    const cards = Array.from(body.querySelectorAll<HTMLElement>('[data-id]'));
    if (!cards.length) return;
    let idx = 0;
    const step = () => {
      if (idx >= cards.length) {
        stopAutoPlay();
        showToast('Đã lướt hết trang này');
        return;
      }
      const card = cards[idx++];
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const id = card.dataset.id;
      const it = items.find((x) => x.id === id);
      if (autoPlayVoice && it) speakText(it.reading || it.word, bcp47);
    };
    step();
    autoPlayTimer = window.setInterval(step, autoPlayIntervalMs);
    reload();
  });

  body.querySelectorAll<HTMLElement>('[data-speak]').forEach((btn) => {
    btn.addEventListener('click', () => speakText(btn.dataset.speak || '', bcp47));
  });

  body.querySelectorAll<HTMLElement>('[data-mark]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const holder = btn.closest<HTMLElement>('[data-id]');
      const id = holder?.dataset.id;
      if (!id) return;
      await api.setVocabMark(packId, id, btn.dataset.mark || 'unknown');
      reload();
    });
  });

  body.querySelectorAll<HTMLElement>('[data-srs]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const holder = btn.closest<HTMLElement>('[data-id]');
      const item = items.find((x) => x.id === holder?.dataset.id);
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

  body.querySelectorAll<HTMLElement>('[data-detail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      detailItem = items.find((x) => x.id === btn.dataset.detail) || null;
      reload();
    });
  });
  body.querySelector('#det-close')?.addEventListener('click', () => {
    detailItem = null;
    reload();
  });
  body.querySelector('#det-speak')?.addEventListener('click', () => {
    if (detailItem) speakText(detailItem.reading || detailItem.word, bcp47);
  });
}

async function ensureQuizQueue(packId: string): Promise<void> {
  if (quizQueue.length === 0) {
    quizQueue = await api.queryVocabQuizzes(packId, {
      kind: quizKind,
      sourceFilter: quizSource,
      bookId: selectedBook,
      limit: 60,
    });
    quizIdx = 0;
    quizPicked.clear();
  }
}

async function renderQuizMode(body: HTMLElement, packId: string, books: VocabBook[], bcp47: string): Promise<void> {
  await ensureQuizQueue(packId);
  const current = quizQueue[quizIdx];
  const acc = quizStats.done ? Math.round((quizStats.correct / quizStats.done) * 100) : 0;
  const pickedIdx = current ? quizPicked.get(current.id) : undefined;
  const answered = pickedIdx !== undefined;
  const view = current ? formatQuizView(current, quizReverse) : null;

  body.innerHTML = `
    <div class="card" style="margin-bottom:14px;display:grid;gap:10px">
      <div class="row">
        <span class="muted">Dạng:</span>
        ${(
          [
            ['mix', 'Trộn'],
            ['doc', 'Cách đọc'],
            ['nghia', 'Nghĩa'],
            ['dong', 'Đồng nghĩa'],
            ['trai', 'Trái nghĩa'],
          ] as const
        )
          .map(([k, lbl]) => `<button class="btn sm ${quizKind === k ? 'primary' : ''}" data-qkind="${k}">${lbl}</button>`)
          .join('')}
        <span class="spacer"></span>
        <span class="badge">Đã làm ${quizStats.done} · Đúng ${quizStats.correct} (${acc}%)</span>
      </div>
      <div class="row">
        <span class="muted">Nguồn:</span>
        ${(
          [
            ['priority', 'Ưu tiên (Từ đỏ / Ra đề)'],
            ['red', 'Chỉ từ đỏ'],
            ['exam', 'Chỉ đã ra đề'],
            ['books', 'Theo sách'],
          ] as const
        )
          .map(([s, lbl]) => `<button class="btn sm ${quizSource === s ? 'primary' : ''}" data-qsrc="${s}">${lbl}</button>`)
          .join('')}
        ${
          quizSource === 'books'
            ? `<select class="select" id="qz-book">
                <option value="ALL">Tất cả sách</option>
                ${books.map((b) => `<option value="${esc(b.id)}" ${selectedBook === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
              </select>`
            : ''
        }
        <span class="spacer"></span>
        ${
          quizKind === 'mix' || quizKind === 'nghia'
            ? `<button class="btn sm ${quizReverse ? 'primary' : ''}" id="qz-reverse">⇄ Đảo chiều nghĩa</button>`
            : ''
        }
        <button class="btn sm" id="qz-refresh">🎲 Nạp bộ câu mới</button>
      </div>
    </div>

    ${
      !current || !view
        ? `<div class="card">Chưa có câu trắc nghiệm phù hợp cho bộ lọc này. Hãy thử đổi sang "Ưu tiên" hoặc "Trộn".</div>`
        : `<div class="card">
            <div class="row" style="margin-bottom:8px">
              <span class="badge">${esc(view.instruction)}</span>
              <span class="muted">Câu ${quizIdx + 1}/${quizQueue.length}</span>
              ${current.exam_refs?.length ? `<span class="badge" style="background:var(--accent-soft);color:var(--accent)">Đã ra đề ×${current.exam_refs.length}</span>` : ''}
            </div>
            <div class="row" style="margin:10px 0 14px">
              <div class="${view.promptIsNative ? 'lang-text' : ''}" style="font-size:28px;font-weight:700">${esc(view.prompt)}</div>
              <button class="btn sm" id="qz-speak">🔊</button>
            </div>
            <div style="display:grid;gap:8px">
              ${view.options
                .map((op, i) => {
                  let cls = 'option-btn';
                  if (answered) {
                    if (op.is_correct) cls += ' correct';
                    else if (pickedIdx === i) cls += ' wrong';
                  }
                  return `
                    <button class="${cls}" data-qopt="${i}" ${answered ? 'disabled' : ''}>
                      <b>${i + 1}.</b> <span class="${view.optionsAreNative ? 'lang-text' : ''}" style="font-size:17px">${esc(op.label)}</span>
                      ${answered && op.meta ? `<div class="muted" style="margin-top:3px">${esc(op.meta)}</div>` : ''}
                    </button>`;
                })
                .join('')}
            </div>
            ${
              answered
                ? `<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">
                    <div>
                      <b class="${view.options[pickedIdx!]?.is_correct ? 'ok' : 'bad'}">
                        ${view.options[pickedIdx!]?.is_correct ? '✓ Chính xác!' : '✗ Chưa đúng (đã đánh dấu Từ đỏ)'}
                      </b>
                      · <span class="lang-text" style="font-size:16px">${esc(current.prompt)} (${esc(current.prompt_reading)})</span>
                      ${current.prompt_etymology ? ` · <span class="badge">${esc(current.prompt_etymology)}</span>` : ''}
                      — ${esc(current.prompt_meaning)}
                    </div>
                    <div class="row" style="margin-top:10px">
                      <button class="btn sm success" id="qz-mark-known">Đã thuộc</button>
                      <button class="btn sm primary" id="qz-add-srs">+ Lưu SRS</button>
                    </div>
                  </div>`
                : ''
            }
            <div class="row" style="margin-top:14px">
              <button class="btn" id="qz-prev" ${quizIdx <= 0 ? 'disabled' : ''}>‹ Câu trước</button>
              <span class="spacer"></span>
              <button class="btn primary" id="qz-next">${quizIdx + 1 < quizQueue.length ? 'Câu tiếp ›' : 'Nạp thêm câu ›'}</button>
            </div>
          </div>`
    }
  `;

  const reload = () => void renderQuizMode(body, packId, books, bcp47);

  body.querySelectorAll<HTMLElement>('[data-qkind]').forEach((b) => {
    b.addEventListener('click', () => {
      quizKind = b.dataset.qkind as typeof quizKind;
      quizQueue = [];
      reload();
    });
  });
  body.querySelectorAll<HTMLElement>('[data-qsrc]').forEach((b) => {
    b.addEventListener('click', () => {
      quizSource = b.dataset.qsrc as typeof quizSource;
      quizQueue = [];
      reload();
    });
  });
  body.querySelector<HTMLSelectElement>('#qz-book')?.addEventListener('change', (e) => {
    selectedBook = (e.target as HTMLSelectElement).value;
    quizQueue = [];
    reload();
  });
  body.querySelector('#qz-reverse')?.addEventListener('click', () => {
    quizReverse = !quizReverse;
    reload();
  });
  body.querySelector('#qz-refresh')?.addEventListener('click', () => {
    quizQueue = [];
    reload();
  });
  body.querySelector('#qz-speak')?.addEventListener('click', () => {
    if (current) speakText(current.prompt_reading || current.prompt, bcp47);
  });

  body.querySelectorAll<HTMLButtonElement>('[data-qopt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!current || !view || quizPicked.has(current.id)) return;
      const idx = Number(btn.dataset.qopt);
      quizPicked.set(current.id, idx);
      const ok = Boolean(view.options[idx]?.is_correct);
      quizStats.done += 1;
      if (ok) {
        quizStats.correct += 1;
      } else {
        await api.setVocabMark(packId, current.vocab_id, 'unknown');
      }
      reload();
    });
  });

  body.querySelector('#qz-mark-known')?.addEventListener('click', async () => {
    if (!current) return;
    await api.setVocabMark(packId, current.vocab_id, 'known');
    showToast(`Đã đánh dấu "${current.prompt}" thuộc`);
  });
  body.querySelector('#qz-add-srs')?.addEventListener('click', async () => {
    if (!current) return;
    await api.addToSrs(packId, {
      itemId: current.vocab_id,
      itemType: 'vocab',
      term: current.prompt,
      reading: current.prompt_reading,
      meaning: current.prompt_meaning,
      extra: current.prompt_etymology,
    });
    showToast(`Đã lưu "${current.prompt}" vào SRS`);
  });
  body.querySelector('#qz-prev')?.addEventListener('click', () => {
    if (quizIdx > 0) {
      quizIdx -= 1;
      reload();
    }
  });
  body.querySelector('#qz-next')?.addEventListener('click', () => {
    if (quizIdx + 1 < quizQueue.length) {
      quizIdx += 1;
    } else {
      quizQueue = [];
    }
    reload();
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
            : `<p class="muted">Bạn có thể thêm thẻ mới từ Tab Quét từ vựng, Trắc nghiệm, Đọc bài, hoặc biểu mẫu Sổ tay bên cạnh.</p>`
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
