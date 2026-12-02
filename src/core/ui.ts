import { api } from './bridge';
import type { DictEntry, TokenSpan } from './types';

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

export function renderTokenSpansHtml(spans: TokenSpan[]): string {
  return spans
    .map((sp) =>
      sp.group_id
        ? `<span class="token-span" data-term="${esc(sp.text)}" title="${esc(sp.group_label || '')}" style="color:${esc(sp.color || '')};background:${esc(sp.bg || '')};font-weight:600">${esc(sp.text)}</span>`
        : esc(sp.text),
    )
    .join('');
}

export async function openDictPopup(packId: string, bcp47: string, term: string): Promise<void> {
  const clean = term.trim();
  if (!clean) return;
  const hits: DictEntry[] = await api.lookupDict(packId, clean);
  document.querySelector('.popup-dict')?.remove();
  const pop = document.createElement('div');
  pop.className = 'popup-dict';
  const first = hits[0];
  pop.innerHTML = `
    <div class="row" style="margin-bottom:8px">
      <b class="lang-text" style="font-size:20px">${esc(clean)}</b>
      <button class="btn sm" id="pop-speak">🔊</button>
      <span class="spacer"></span>
      <button class="btn sm" id="pop-close">✕</button>
    </div>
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
        : `<div class="muted">Chưa có trong từ điển offline. Bạn vẫn có thể lưu vào SRS!</div>`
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
      itemType: 'vocab',
      term: clean,
      reading: first?.reading || '',
      meaning: first?.glosses.join('; ') || '(từ tra khi đọc)',
      extra: first?.pos || '',
    });
    showToast(`Đã lưu "${clean}" vào SRS`);
    pop.remove();
  });
}
