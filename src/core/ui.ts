import { api } from './bridge';
import type { DictEntry, FixedTerm, TokenSpan } from './types';

export type FixedScope = 'ALL' | 'N3_N1' | 'N2_N1';

export function esc(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function showToast(msg: string): void {
  const old = document.querySelector('.toast');
  if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

export function speakText(text: string, bcp47 = 'ja-JP', rate = 1.0): void {
  if (!('speechSynthesis' in window) || !text.trim()) {
    showToast('Trình duyệt không hỗ trợ TTS');
    return;
  }
  window.speechSynthesis.cancel();
  const utt = new SpeechSynthesisUtterance(text);
  utt.lang = bcp47;
  utt.rate = rate;
  const voices = window.speechSynthesis.getVoices();
  const match = voices.find((v) => v.lang.toLowerCase().startsWith(bcp47.slice(0, 2).toLowerCase()));
  if (match) utt.voice = match;
  window.speechSynthesis.speak(utt);
}

export function fixedScopeToLevels(scope: FixedScope): string[] | undefined {
  if (scope === 'N3_N1') return ['N3', 'N2', 'N1'];
  if (scope === 'N2_N1') return ['N2', 'N1'];
  return undefined;
}

export function fixedScopeSelectHtml(selectId: string, scope: FixedScope): string {
  return `
    <select class="select" id="${esc(selectId)}" style="padding:3px 6px;font-size:12px" title="Chọn cấp độ cụm cố định tự tô màu">
      <option value="ALL" ${scope === 'ALL' ? 'selected' : ''}>Cụm: Tất cả (1.427)</option>
      <option value="N3_N1" ${scope === 'N3_N1' ? 'selected' : ''}>Cụm: N3–N1 (1.241)</option>
      <option value="N2_N1" ${scope === 'N2_N1' ? 'selected' : ''}>Cụm: N2–N1 (1.117)</option>
    </select>`;
}

export function renderTokenSpansHtml(spans: TokenSpan[]): string {
  return spans
    .map((sp) => {
      if (!sp.group_id) return esc(sp.text);
      const tip = [sp.level, sp.type_label || sp.group_label, sp.meaning].filter(Boolean).join(' · ');
      return `<span class="token-span" data-term="${esc(sp.text)}" data-level="${esc(sp.level || '')}" data-type-label="${esc(sp.type_label || sp.group_label || '')}" data-meaning="${esc(sp.meaning || '')}" title="${esc(tip)}" style="color:${esc(sp.color || '')};background:${esc(sp.bg || '')};font-weight:600">${esc(sp.text)}</span>`;
    })
    .join('');
}

export function collectUniqueFixedSpans(spans: TokenSpan[]): TokenSpan[] {
  const seen = new Set<string>();
  const out: TokenSpan[] = [];
  for (const sp of spans) {
    if (!sp.group_id || !sp.text || seen.has(sp.text)) continue;
    seen.add(sp.text);
    out.push(sp);
  }
  return out;
}

export function renderFixedTermsSummary(spans: TokenSpan[]): string {
  const uniq = collectUniqueFixedSpans(spans);
  if (!uniq.length) return '';
  return `
    <details class="card" style="margin-top:12px" open>
      <summary style="cursor:pointer;font-weight:700">📌 Cụm cố định phát hiện trong bài (${uniq.length} cụm — bấm để xem nghĩa & lưu SRS)</summary>
      <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">
        ${uniq
          .map(
            (sp) => `
            <button type="button" class="btn sm fixed-pill" data-term="${esc(sp.text)}" data-level="${esc(sp.level || '')}" data-type-label="${esc(sp.type_label || sp.group_label || '')}" data-meaning="${esc(sp.meaning || '')}" style="color:${esc(sp.color || '')};background:${esc(sp.bg || '')};border-color:transparent">
              ${sp.level ? `<b style="font-size:11px">[${esc(sp.level)}]</b> ` : ''}${esc(sp.text)}
            </button>`,
          )
          .join('')}
      </div>
    </details>`;
}

export interface FixedTermHint {
  term: string;
  level?: string;
  type_label?: string;
  meaning?: string;
}

export async function openDictPopup(
  packId: string,
  bcp47: string,
  term: string,
  fixedHint?: FixedTermHint,
): Promise<void> {
  const clean = term.trim();
  if (!clean) return;
  const [hits, fixedDbHits]: [DictEntry[], FixedTerm[]] = await Promise.all([
    api.lookupDict(packId, clean),
    api.lookupFixedTerms(packId, clean),
  ]);

  const fixedHits: FixedTerm[] = [...fixedDbHits];
  if (fixedHint?.meaning && !fixedHits.some((f) => f.term === (fixedHint.term || clean))) {
    fixedHits.unshift({
      term: fixedHint.term || clean,
      level: fixedHint.level || '',
      cat: '',
      type_label: fixedHint.type_label || 'Cụm cố định',
      meaning: fixedHint.meaning,
    });
  }

  document.querySelector('.popup-dict')?.remove();
  const pop = document.createElement('div');
  pop.className = 'popup-dict';
  const firstDict = hits[0];
  const firstFixed = fixedHits[0];

  pop.innerHTML = `
    <div class="row" style="margin-bottom:8px">
      <b class="lang-text" style="font-size:20px">${esc(clean)}</b>
      <button class="btn sm" id="pop-speak">🔊</button>
      <span class="spacer"></span>
      <button class="btn sm" id="pop-close">✕</button>
    </div>
    ${
      fixedHits.length > 0
        ? fixedHits
            .slice(0, 3)
            .map(
              (f) => `
            <div style="padding:8px 10px;border-radius:8px;background:var(--accent-soft);border:1px solid var(--accent);margin-bottom:8px">
              <div class="row" style="gap:6px;margin-bottom:4px">
                ${f.level ? `<span class="badge primary">${esc(f.level)}</span>` : ''}
                <span class="badge">${esc(f.type_label || 'Cụm cố định')}</span>
                <b>${esc(f.term)}</b>
              </div>
              <div style="font-size:13px;line-height:1.5">${esc(f.meaning)}</div>
            </div>`,
            )
            .join('')
        : ''
    }
    ${
      hits.length > 0
        ? hits
            .slice(0, 4)
            .map(
              (h) => `
            <div style="padding:6px 0;border-top:1px solid var(--border)">
              <div><b>${esc(h.headword)}</b> <span class="muted">${esc(h.reading)} · ${esc(h.pos)}</span></div>
              <div style="font-size:13px">${esc(h.glosses.join('; '))}</div>
            </div>`,
            )
            .join('')
        : fixedHits.length === 0
          ? `<div class="muted">Chưa có trong từ điển offline. Bạn vẫn có thể lưu vào SRS!</div>`
          : ''
    }
    <div class="row" style="margin-top:10px">
      <button class="btn primary sm" id="pop-srs">+ Lưu Sổ tay SRS</button>
    </div>
  `;
  document.body.appendChild(pop);
  pop.querySelector('#pop-close')?.addEventListener('click', () => pop.remove());
  pop.querySelector('#pop-speak')?.addEventListener('click', () => speakText(clean, bcp47));
  pop.querySelector('#pop-srs')?.addEventListener('click', async () => {
    await api.addToSrs(packId, {
      itemId: `lookup-${clean}`,
      itemType: firstFixed ? 'grammar' : 'vocab',
      term: firstFixed?.term || clean,
      reading: firstDict?.reading || '',
      meaning: firstFixed?.meaning || firstDict?.glosses.join('; ') || '(từ tra khi đọc)',
      extra: firstFixed
        ? [firstFixed.level, firstFixed.type_label].filter(Boolean).join(' · ')
        : firstDict?.pos || '',
    });
    showToast(`Đã lưu "${clean}" vào SRS`);
    pop.remove();
  });
}

export function bindDictLookupArea(
  root: HTMLElement,
  containerSel: string,
  inputSel: string,
  btnSel: string,
  packId: string,
  bcp47: string,
): void {
  const openFromEl = (el: HTMLElement) => {
    const term = el.dataset.term || el.textContent || '';
    const hint: FixedTermHint | undefined = el.dataset.meaning
      ? {
          term,
          level: el.dataset.level || undefined,
          type_label: el.dataset.typeLabel || undefined,
          meaning: el.dataset.meaning,
        }
      : undefined;
    void openDictPopup(packId, bcp47, term, hint);
  };

  root.querySelector(btnSel)?.addEventListener('click', () => {
    const val = root.querySelector<HTMLInputElement>(inputSel)?.value || '';
    void openDictPopup(packId, bcp47, val);
  });

  root.querySelectorAll<HTMLElement>(`${containerSel} .token-span, .fixed-pill`).forEach((el) => {
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openFromEl(el);
    });
  });

  root.querySelector(containerSel)?.addEventListener('mouseup', () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 1 && sel.length <= 24) {
      void openDictPopup(packId, bcp47, sel);
    }
  });
}
