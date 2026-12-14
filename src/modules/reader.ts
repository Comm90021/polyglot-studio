import { api } from '../core/bridge';
import { store, type RouteId } from '../core/store';
import { ttsPlayer } from '../core/tts';
import {
  bindDictLookupArea,
  esc,
  fixedScopeSelectHtml,
  fixedScopeToLevels,
  renderFixedTermsSummary,
  renderTokenSpansHtml,
  showToast,
  type FixedScope,
} from '../core/ui';
import type { ArticleItem, ArticleNote, TokenSpan } from '../core/types';

let selectedArticleId = '';
let showTrans = false; // Mặc định ẩn bản dịch để luyện đọc thật trước!
let showQuizAnswers = false;
let customText = '';
let filterPack = 'ALL';
let filterLevel = '';
let collectionKey = '';
let filterStatus: 'all' | 'unread' | 'read' | 'star' = 'all';
let filterSearch = '';
let noteTypeFilter = 'all';
const isMobileViewport = () => typeof window !== 'undefined' && window.innerWidth <= 900;
let showListDrawer = !isMobileViewport();
let ttsRate = 0.95;
let ttsLoop = false;
let ttsPlayingIdx = -1;
let fixedScope: FixedScope = 'ALL';
const articleQuizPicks: Record<string, Record<number, number>> = {};

function getStarSet(packId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`pg_art_stars_${packId}`);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function toggleStar(packId: string, id: string): boolean {
  const stars = getStarSet(packId);
  if (stars.has(id)) stars.delete(id);
  else stars.add(id);
  localStorage.setItem(`pg_art_stars_${packId}`, JSON.stringify(Array.from(stars)));
  return stars.has(id);
}

function noteCategoryClass(typeStr: string): string {
  const t = (typeStr || '').toLowerCase();
  if (t.includes('từ láy') || t.includes('tượng thanh') || t.includes('tượng hình')) return 'cat-tl';
  if (t.includes('phó từ') || t.includes('mức độ') || t.includes('tần suất')) return 'cat-pt';
  if (t.includes('từ nối') || t.includes('liên kết') || t.includes('đối lập') || t.includes('nguyên nhân')) return 'cat-tn';
  return 'cat-np';
}

function splitSentences(text: string): string[] {
  const clean = text.replace(/\*\*([^*]+)\*\*\[(\d+)\]/g, '$1').replace(/\*\*/g, '');
  const parts = clean
    .split(/(?<=[。！？.!?])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : clean ? [clean] : [];
}

function renderMarkedParagraphs(marked: string, notes: ArticleNote[]): string {
  const noteMap = new Map(notes.map((n) => [String(n.stt), n]));
  const parts = marked
    .split(/(?<=[。！？])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts
    .map((p, idx) => {
      let html = esc(p);
      html = html.replace(/\*\*([^*]+)\*\*\[(\d+)\]/g, (_, word: string, num: string) => {
        const cls = noteCategoryClass(noteMap.get(num)?.type || '');
        return `<span class="mark-term ${cls} token-span" data-term="${esc(word)}">${word}</span><button type="button" class="mark-num" data-note="${esc(num)}">[${esc(num)}]</button>`;
      });
      html = html.replace(/\[(\d+)\]/g, '<button type="button" class="mark-num" data-note="$1">[$1]</button>');
      html = html.replace(/\*\*([^*]+)\*\*/g, '<b class="mark-term cat-np token-span" data-term="$1">$1</b>');
      return `<span class="jp-sent ${ttsPlayingIdx === idx ? 'playing' : ''}" data-sidx="${idx}">${html}</span>`;
    })
    .join(' ');
}

function renderSentenceTokenSpans(spans: TokenSpan[]): string {
  const sentences: TokenSpan[][] = [[]];
  for (const sp of spans) {
    if (sp.group_id) {
      sentences[sentences.length - 1].push(sp);
      continue;
    }
    const parts = sp.text.split(/([。！？.!?]+\s*|\n+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\n+$/.test(part)) {
        if (sentences[sentences.length - 1].length > 0) sentences.push([]);
        continue;
      }
      sentences[sentences.length - 1].push({ ...sp, text: part });
      if (/[。！？.!?]+\s*$/.test(part)) {
        sentences.push([]);
      }
    }
  }
  const nonEmpty = sentences.filter((s) => s.some((x) => x.text.trim().length > 0));
  if (!nonEmpty.length) return renderTokenSpansHtml(spans);
  return nonEmpty
    .map((group, idx) => `<span class="jp-sent ${ttsPlayingIdx === idx ? 'playing' : ''}" data-sidx="${idx}">${renderTokenSpansHtml(group)}</span>`)
    .join(' ');
}

function stopReaderSpeech(root?: HTMLElement): void {
  ttsPlayingIdx = -1;
  ttsPlayer.stop();
  root?.querySelectorAll('.jp-sent.playing').forEach((el) => el.classList.remove('playing'));
}

export async function renderReader(root: HTMLElement, navigate?: (r: RouteId) => void): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const allArticles = await api.listArticles(packId);
  const stars = getStarSet(packId);

  if (collectionKey !== packId + store.examLevel) {
    collectionKey = packId + store.examLevel;
    selectedArticleId = filterSearch = customText = '';
    filterStatus = 'all';
    filterPack = 'ALL';
    const defLv = store.examLevel;
    filterLevel = defLv && allArticles.some((a) => a.level === defLv) ? defLv : 'ALL';
  }

  const levels = Array.from(new Set(allArticles.map((a) => a.level).filter(Boolean)));
  const sourcePacks = Array.from(new Set(allArticles.map((a) => a.source_pack).filter(Boolean)));

  const q = filterSearch.trim().toLowerCase();
  const filtered = allArticles.filter((a) => {
    if (filterPack !== 'ALL' && a.source_pack !== filterPack) return false;
    if (filterLevel !== 'ALL' && a.level !== filterLevel) return false;
    if (filterStatus === 'read' && !a.read_done) return false;
    if (filterStatus === 'unread' && a.read_done) return false;
    if (filterStatus === 'star' && !stars.has(a.id)) return false;
    if (q) {
      const hay = `${a.id} ${a.title} ${a.meta} ${a.body_text} ${a.translation} ${(a.notes || []).map((n) => `${n.term} ${n.meaning}`).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const current: ArticleItem | undefined =
    filtered.find((a) => a.id === selectedArticleId) ||
    filtered[0];
  if (current) selectedArticleId = current.id;

  const curIdx = current ? filtered.findIndex((a) => a.id === current.id) : -1;
  const prevArt = curIdx > 0 ? filtered[curIdx - 1] : null;
  const nextArt = curIdx >= 0 && curIdx < filtered.length - 1 ? filtered[curIdx + 1] : null;

  const usingCustom = Boolean(customText.trim());
  const textToAnalyze = usingCustom ? customText : current?.body_text || '';
  const sentences = splitSentences(textToAnalyze);
  const hasMarked = !usingCustom && Boolean(current?.marked_body?.includes('**['));
  const spans: TokenSpan[] = hasMarked
    ? []
    : await api.tokenizeText(packId, textToAnalyze, fixedScopeToLevels(fixedScope));

  const noteTypes = ['all', 'Từ láy', 'Phó từ', 'Từ nối', 'Ngữ pháp'];
  const filteredNotes = (current?.notes || []).filter((n) =>
    noteTypeFilter === 'all' ? true : (n.type || '').toLowerCase().includes(noteTypeFilter.toLowerCase()),
  );

  const doneCount = allArticles.filter((a) => a.read_done).length;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Bài đọc · ${esc(store.examLevel)}</h1>
        <div class="muted">Đã đọc ${doneCount}/${allArticles.length} bài trong thư viện</div>
      </div>
      <div class="row">
        <button class="btn sm" id="toggle-drawer">${showListDrawer ? 'Ẩn danh sách bài' : `📚 Chọn bài (${filtered.length})`}</button>
        ${navigate ? `<button class="btn sm" id="open-books-shortcut">📕 Đọc EPUB / TXT</button>` : ''}
        <input class="input" id="lookup-input" placeholder="Tra nhanh từ..." style="width:150px" />
        <button class="btn sm primary" id="lookup-btn">Tra từ</button>
      </div>
    </div>

    <div class="reader-layout ${showListDrawer ? '' : 'drawer-hidden'}">
      ${
        showListDrawer
          ? `<aside class="card reader-sidebar">
              <input class="input" id="art-search" placeholder="Tìm tiêu đề, ngữ pháp..." value="${esc(filterSearch)}" style="width:100%;margin-bottom:8px" />
              ${
                sourcePacks.length > 1
                  ? `<div class="row" style="gap:4px;margin-bottom:6px">
                      <button class="btn sm ${filterPack === 'ALL' ? 'primary' : ''}" data-apack="ALL">Tất cả (${allArticles.length})</button>
                      ${sourcePacks.map((sp) => `<button class="btn sm ${filterPack === sp ? 'primary' : ''}" data-apack="${esc(sp)}">${sp === 'jlpt300' ? '300 bài N2-N1' : sp === 'pdf40' ? '40 đoạn N5-N1' : esc(sp)}</button>`).join('')}
                    </div>`
                  : ''
              }
              <div class="row" style="gap:4px;margin-bottom:6px">
                <button class="btn sm ${filterLevel === 'ALL' ? 'primary' : ''}" data-alv="ALL">Mọi cấp</button>
                ${levels.map((lv) => `<button class="btn sm ${filterLevel === lv ? 'primary' : ''}" data-alv="${esc(lv)}">${esc(lv)}</button>`).join('')}
              </div>
              <div class="row" style="gap:4px;margin-bottom:8px">
                <button class="btn sm ${filterStatus === 'all' ? 'primary' : ''}" data-ast="all">Tất cả</button>
                <button class="btn sm ${filterStatus === 'unread' ? 'primary' : ''}" data-ast="unread">Chưa đọc</button>
                <button class="btn sm ${filterStatus === 'read' ? 'primary' : ''}" data-ast="read">Đã đọc</button>
                <button class="btn sm ${filterStatus === 'star' ? 'primary' : ''}" data-ast="star">★</button>
              </div>
              <div class="reader-list">
                ${
                  filtered.length === 0
                    ? `<div class="muted" style="padding:10px">Không có bài phù hợp.</div>`
                    : filtered
                        .map(
                          (a) => `
                        <button type="button" class="reader-list-item ${a.id === current?.id ? 'active' : ''}" data-pick-art="${esc(a.id)}">
                          <div class="row" style="font-size:11.5px">
                            <span>${a.read_done ? '✓ ' : ''}${stars.has(a.id) ? '★ ' : ''}<b>${esc(a.id)}</b></span>
                            <span class="spacer"></span>
                            <span class="badge">${esc(a.level)}</span>
                          </div>
                          <div style="font-size:13px;font-weight:600;text-align:left;margin-top:2px">${esc(a.title)}</div>
                        </button>`,
                        )
                        .join('')
                }
              </div>
            </aside>`
          : ''
      }

      <div class="reader-main">
        <div class="card" style="margin-bottom:12px">
          ${
            usingCustom
              ? `<div class="row"><h3>Văn bản tự dán</h3><span class="spacer"></span><button class="btn sm" id="clear-custom">← Quay lại bài học</button></div>`
              : current
                ? `<div class="row" style="margin-bottom:6px">
                    <span class="badge">${esc(current.level)}</span>
                    <b>${esc(current.id)}</b>
                    <span class="muted">${esc(current.meta)}</span>
                  </div>
                  <h2 style="margin:4px 0 10px;font-size:19px">${esc(current.title)}</h2>
                  <div class="row">
                    <button class="btn sm" id="art-prev" ${prevArt ? '' : 'disabled'}>← Bài trước</button>
                    <button class="btn sm" id="art-next" ${nextArt ? '' : 'disabled'}>Bài tiếp →</button>
                    <button class="btn sm ${current.read_done ? 'success' : ''}" id="mark-art-done">${current.read_done ? '✓ Đã đọc' : 'Đánh dấu đã đọc'}</button>
                    <button class="btn sm ${stars.has(current.id) ? 'primary' : ''}" id="art-star">${stars.has(current.id) ? '★ Yêu thích' : '☆ Yêu thích'}</button>
                    <button class="btn sm ${showTrans ? 'primary' : ''}" id="toggle-trans">${showTrans ? '🙈 Ẩn bản dịch' : '🇻🇳 Hiện bản dịch'}</button>
                  </div>`
                : `<div>Chưa có bài đọc nào.</div>`
          }
        </div>

        <details class="card reader-tools" style="margin-bottom:12px">
          <summary>Nghe bài đọc và tùy chỉnh chú thích</summary>
          <div class="row" style="margin:12px 0 8px">
            <span class="spacer"></span>
            <button class="btn sm primary" id="tts-play-all">▶ Nghe cả bài</button>
            <button class="btn sm" id="tts-pause">⏸ Tạm dừng</button>
            <button class="btn sm" id="tts-stop">⏹ Dừng</button>
            <button class="btn sm ${ttsLoop ? 'primary' : ''}" id="tts-loop">🔁 Lặp câu</button>
            <select class="select" id="tts-rate" style="padding:3px 6px;font-size:12px">
              <option value="0.65" ${ttsRate === 0.65 ? 'selected' : ''}>0.65x</option>
              <option value="0.8" ${ttsRate === 0.8 ? 'selected' : ''}>0.8x</option>
              <option value="0.95" ${ttsRate === 0.95 ? 'selected' : ''}>0.95x</option>
              <option value="1.1" ${ttsRate === 1.1 ? 'selected' : ''}>1.1x</option>
              <option value="1.25" ${ttsRate === 1.25 ? 'selected' : ''}>1.25x</option>
            </select>
          </div>
          <div class="row" style="gap:6px">
            ${
              hasMarked
                ? `<span class="badge cat-tl">Từ láy</span>
                   <span class="badge cat-pt">Phó từ</span>
                   <span class="badge cat-tn">Từ nối</span>
                   <span class="badge cat-np">Ngữ pháp</span>`
                : `${pack.highlight_rules.groups
                    .map((g) => `<span class="badge" style="color:${esc(g.color)};background:${esc(g.bg)}">${esc(g.label)}</span>`)
                    .join('')}
                   ${fixedScopeSelectHtml('reader-fixed-scope', fixedScope)}`
            }
          </div>
        </details>

        <div class="card" style="margin-bottom:12px">
          <div class="lang-text" id="reader-content">
            ${
              hasMarked && current?.marked_body
                ? renderMarkedParagraphs(current.marked_body, current.notes || [])
                : renderSentenceTokenSpans(spans)
            }
          </div>
          ${
            showTrans && current?.translation && !usingCustom
              ? `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);line-height:1.7">
                  <div class="muted" style="font-weight:700;margin-bottom:4px">🇻🇳 Bản dịch tiếng Việt</div>
                  <div style="white-space:pre-line">${esc(current.translation)}</div>
                </div>`
              : ''
          }
          ${!hasMarked ? renderFixedTermsSummary(spans) : ''}
        </div>

        ${
          current?.questions?.length && !usingCustom
            ? `<div class="card" style="margin-bottom:12px">
                <div class="row" style="margin-bottom:10px">
                  <h3 style="margin:0">📝 Câu hỏi đọc hiểu</h3>
                  <span class="spacer"></span>
                  <button class="btn sm" id="art-toggle-ans">${showQuizAnswers ? 'Ẩn đáp án' : 'Hiện đáp án & giải thích'}</button>
                </div>
                ${current.questions
                  .map((qItem, qi) => {
                    const picked = (articleQuizPicks[current.id] || {})[qItem.num];
                    const reveal = showQuizAnswers || picked !== undefined;
                    return `
                      <div style="margin-bottom:14px">
                        <div style="font-weight:600;margin-bottom:8px">問${qItem.num}. ${esc(qItem.prompt)}</div>
                        ${qItem.choices
                          .map((c, ci) => {
                            const cnum = ci + 1;
                            let cls = 'option-btn';
                            if (reveal) {
                              if (cnum === qItem.answer) cls += ' correct';
                              else if (picked === cnum) cls += ' wrong';
                            }
                            return `<button class="${cls}" data-aq-num="${qItem.num}" data-aq-pick="${cnum}">${cnum}. ${esc(c)}</button>`;
                          })
                          .join('')}
                        ${
                          reveal && qItem.explanation
                            ? `<div class="muted" style="margin-top:4px"><b>Đáp án ${qItem.answer}:</b> ${esc(qItem.explanation)}</div>`
                            : ''
                        }
                      </div>`;
                  })
                  .join('')}
              </div>`
            : ''
        }

        ${
          current?.notes?.length && !usingCustom
            ? `<div class="card" style="margin-bottom:12px">
                <div class="row" style="margin-bottom:10px">
                  <h3 style="margin:0">📌 Ghi chú từ nối, từ láy, phó từ, ngữ pháp (${current.notes.length})</h3>
                </div>
                <div class="row" style="gap:4px;margin-bottom:10px">
                  ${noteTypes
                    .map(
                      (nt) =>
                        `<button class="btn sm ${noteTypeFilter === nt ? 'primary' : ''}" data-nf="${esc(nt)}">${nt === 'all' ? 'Tất cả' : esc(nt)}</button>`,
                    )
                    .join('')}
                </div>
                <div class="table-wrap">
                  <table>
                    <thead><tr><th>STT</th><th>Từ / Cấu trúc</th><th>Loại</th><th>Nghĩa và sắc thái</th></tr></thead>
                    <tbody>
                      ${
                        filteredNotes.length === 0
                          ? `<tr><td colspan="4" class="muted">Không có ghi chú nào thuộc loại này.</td></tr>`
                          : filteredNotes
                              .map(
                                (n) => `
                              <tr id="note-row-${esc(n.stt)}">
                                <td><b>[${esc(n.stt)}]</b></td>
                                <td><b class="lang-text" style="font-size:15px">${esc(n.term)}</b></td>
                                <td><span class="badge ${noteCategoryClass(n.type)}">${esc(n.type)}</span></td>
                                <td>${esc(n.meaning)}</td>
                              </tr>`,
                              )
                              .join('')
                      }
                    </tbody>
                  </table>
                </div>
              </div>`
            : ''
        }

        <details class="card">
          <summary style="font-weight:700;cursor:pointer">✏️ Dán văn bản riêng để phân tích & tô màu</summary>
          <textarea class="textarea" id="custom-reader-text" style="margin-top:10px" placeholder="Dán đoạn báo, truyện hoặc câu bất kỳ vào đây...">${esc(customText)}</textarea>
          <div class="row" style="margin-top:8px">
            <button class="btn primary sm" id="apply-custom">Phân tích đoạn này</button>
            <button class="btn sm" id="clear-custom-btn">Quay lại bài mẫu</button>
          </div>
        </details>
      </div>
    </div>
  `;

  const reload = () => void renderReader(root, navigate);

  root.querySelector('#open-books-shortcut')?.addEventListener('click', () => {
    store.subIntent = 'media_books';
    navigate?.('media');
  });

  root.querySelector('#toggle-drawer')?.addEventListener('click', () => {
    showListDrawer = !showListDrawer;
    reload();
  });
  root.querySelector<HTMLInputElement>('#art-search')?.addEventListener('change', (e) => {
    filterSearch = (e.target as HTMLInputElement).value;
    reload();
  });
  root.querySelectorAll<HTMLElement>('[data-apack]').forEach((b) => {
    b.addEventListener('click', () => {
      filterPack = b.dataset.apack!;
      reload();
    });
  });
  root.querySelectorAll<HTMLElement>('[data-alv]').forEach((b) => {
    b.addEventListener('click', () => {
      filterLevel = b.dataset.alv!;
      reload();
    });
  });
  root.querySelectorAll<HTMLElement>('[data-ast]').forEach((b) => {
    b.addEventListener('click', () => {
      filterStatus = b.dataset.ast as typeof filterStatus;
      reload();
    });
  });
  root.querySelectorAll<HTMLElement>('[data-pick-art]').forEach((b) => {
    b.addEventListener('click', () => {
      stopReaderSpeech(root);
      selectedArticleId = b.dataset.pickArt!;
      customText = '';
      noteTypeFilter = 'all';
      showTrans = false;
      showQuizAnswers = false;
      if (isMobileViewport()) showListDrawer = false;
      reload();
    });
  });

  root.querySelector('#art-prev')?.addEventListener('click', () => {
    if (!prevArt) return;
    stopReaderSpeech(root);
    selectedArticleId = prevArt.id;
    showTrans = false;
    showQuizAnswers = false;
    reload();
  });
  root.querySelector('#art-next')?.addEventListener('click', () => {
    if (!nextArt) return;
    stopReaderSpeech(root);
    selectedArticleId = nextArt.id;
    showTrans = false;
    showQuizAnswers = false;
    reload();
  });
  root.querySelector('#toggle-trans')?.addEventListener('click', () => {
    showTrans = !showTrans;
    reload();
  });
  root.querySelector('#art-star')?.addEventListener('click', () => {
    if (!current) return;
    toggleStar(packId, current.id);
    reload();
  });
  root.querySelector('#mark-art-done')?.addEventListener('click', async () => {
    if (!current) return;
    const picks = articleQuizPicks[current.id] || {};
    const score = current.questions.length
      ? Math.round(100 * current.questions.filter(q=>picks[q.num]===q.answer).length / current.questions.length)
      : 0;
    await api.markArticleDone(packId, current.id, score);
    showToast('Đã đánh dấu đã đọc bài này');
    reload();
  });

  // Sentence-by-sentence TTS playback via unified cross-platform ttsPlayer (Desktop, Android, Web)
  const domSentences = Array.from(root.querySelectorAll<HTMLElement>('#reader-content .jp-sent')).map((el) =>
    (el.textContent || '').trim(),
  );
  const queueSentences = domSentences.length ? domSentences : sentences;

  const highlightActiveSentence = (sourceIdx: number) => {
    ttsPlayingIdx = sourceIdx;
    root.querySelectorAll<HTMLElement>('#reader-content .jp-sent').forEach((el) => {
      const active = Number(el.dataset.sidx) === sourceIdx;
      el.classList.toggle('playing', active);
      if (active) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
  };

  const speakIndex = (idx: number) => {
    if (idx < 0 || idx >= queueSentences.length) {
      stopReaderSpeech(root);
      return;
    }
    void ttsPlayer.playFromSourceIndex(queueSentences, idx, {
      title: usingCustom ? 'Văn bản tự dán' : current?.title || 'Đọc hiểu',
      bcp47: pack.manifest.tts.bcp47,
      rate: ttsRate,
      loopSingle: ttsLoop,
      onChunkChange: (_, chunk) => highlightActiveSentence(chunk.sourceIdx),
      onStateChange: (st) => {
        if (st === 'idle') {
          ttsPlayingIdx = -1;
          root.querySelectorAll('.jp-sent.playing').forEach((el) => el.classList.remove('playing'));
        }
      },
    });
  };

  root.querySelector('#tts-play-all')?.addEventListener('click', () => speakIndex(0));
  root.querySelector('#tts-pause')?.addEventListener('click', () => {
    ttsPlayer.togglePause();
    const st = ttsPlayer.getState().state;
    const btn = root.querySelector('#tts-pause');
    if (btn) btn.textContent = st === 'paused' ? '▶ Tiếp tục' : '⏸ Tạm dừng';
  });
  root.querySelector('#tts-stop')?.addEventListener('click', () => stopReaderSpeech(root));
  root.querySelector('#tts-loop')?.addEventListener('click', () => {
    ttsLoop = !ttsLoop;
    ttsPlayer.setLoopSingle(ttsLoop);
    root.querySelector('#tts-loop')?.classList.toggle('primary', ttsLoop);
  });
  root.querySelector<HTMLSelectElement>('#tts-rate')?.addEventListener('change', (e) => {
    ttsRate = Number((e.target as HTMLSelectElement).value) || 0.95;
    ttsPlayer.setRate(ttsRate);
  });

  root.querySelectorAll<HTMLElement>('.jp-sent').forEach((sp) => {
    sp.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('.mark-num, .token-span')) return;
      if ((window.getSelection()?.toString().trim() || '').length > 0) return;
      speakIndex(Number(sp.dataset.sidx));
    });
  });

  root.querySelectorAll<HTMLElement>('.mark-num').forEach((badge) => {
    badge.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const num = badge.dataset.note!;
      const row = document.getElementById(`note-row-${num}`);
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        row.classList.add('flash');
        setTimeout(() => row.classList.remove('flash'), 1400);
      }
    });
  });

  root.querySelectorAll<HTMLElement>('[data-nf]').forEach((b) => {
    b.addEventListener('click', () => {
      noteTypeFilter = b.dataset.nf!;
      reload();
    });
  });

  root.querySelector('#art-toggle-ans')?.addEventListener('click', () => {
    showQuizAnswers = !showQuizAnswers;
    reload();
  });
  root.querySelectorAll<HTMLButtonElement>('[data-aq-num]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!current) return;
      const qn = Number(btn.dataset.aqNum);
      const cp = Number(btn.dataset.aqPick);
      articleQuizPicks[current.id] = articleQuizPicks[current.id] || {};
      articleQuizPicks[current.id][qn] = cp;
      reload();
    });
  });

  root.querySelector('#apply-custom')?.addEventListener('click', () => {
    stopReaderSpeech(root);
    customText = root.querySelector<HTMLTextAreaElement>('#custom-reader-text')?.value || '';
    reload();
  });
  root.querySelector('#clear-custom')?.addEventListener('click', () => {
    stopReaderSpeech(root);
    customText = '';
    reload();
  });
  root.querySelector('#clear-custom-btn')?.addEventListener('click', () => {
    stopReaderSpeech(root);
    customText = '';
    reload();
  });

  root.querySelector<HTMLSelectElement>('#reader-fixed-scope')?.addEventListener('change', (e) => {
    fixedScope = ((e.target as HTMLSelectElement).value as FixedScope) || 'ALL';
    reload();
  });

  bindDictLookupArea(
    root,
    '#reader-content',
    '#lookup-input',
    '#lookup-btn',
    packId,
    pack.manifest.tts.bcp47,
  );
}
