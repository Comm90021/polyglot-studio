import { api } from '../core/bridge';
import { store } from '../core/store';
import { esc, showToast, speakText } from '../core/ui';
import type { ArticleItem, DictEntry, TokenSpan } from '../core/types';

let selectedArticleId = '';
let showTrans = true;
let customText = '';

export async function renderReader(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const articles = await api.listArticles(packId);
  const current: ArticleItem | undefined =
    articles.find((a) => a.id === selectedArticleId) || articles[0];
  if (current && !selectedArticleId) selectedArticleId = current.id;

  const textToAnalyze = customText.trim() ? customText : current?.body_text || '';
  const spans: TokenSpan[] = await api.tokenizeText(packId, textToAnalyze);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Đọc & Nghe · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Tô màu tự động theo ${pack.highlight_rules.groups.length} nhóm của gói · Bôi đen hoặc bấm từ để tra từ điển</div>
      </div>
      <div class="row">
        <select class="select" id="art-select">
          ${articles.map((a) => `<option value="${esc(a.id)}" ${a.id === current?.id ? 'selected' : ''}>[${esc(a.level)}] ${esc(a.title)} ${a.read_done ? '✓' : ''}</option>`).join('')}
        </select>
        <button class="btn" id="toggle-trans">${showTrans ? 'Ẩn dịch' : 'Hiện dịch'}</button>
        <button class="btn" id="read-tts">🔊 Nghe cả bài</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="row">
        ${pack.highlight_rules.groups
          .map(
            (g) =>
              `<span class="badge" style="color:${esc(g.color)};background:${esc(g.bg)}">${esc(g.label)}</span>`,
          )
          .join('')}
        <span class="spacer"></span>
        <input class="input" id="lookup-input" placeholder="Tra nhanh từ..." />
        <button class="btn sm primary" id="lookup-btn">Tra từ</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      ${current && !customText.trim() ? `<h3>${esc(current.title)} <span class="muted">${esc(current.meta)}</span></h3>` : `<h3>Văn bản tự dán</h3>`}
      <div class="lang-text" id="reader-content">
        ${spans
          .map((sp) =>
            sp.group_id
              ? `<span class="token-span" data-term="${esc(sp.text)}" title="${esc(sp.group_label || '')}" style="color:${esc(sp.color || '')};background:${esc(sp.bg || '')};font-weight:600">${esc(sp.text)}</span>`
              : esc(sp.text),
          )
          .join('')}
      </div>
      ${
        showTrans && current?.translation && !customText.trim()
          ? `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);color:var(--text-muted);line-height:1.7">${esc(current.translation)}</div>`
          : ''
      }
      ${
        current && !customText.trim()
          ? `<div class="row" style="margin-top:14px">
              <button class="btn success sm" id="mark-art-done">${current.read_done ? '✓ Đã đọc xong' : 'Đánh dấu đã đọc xong'}</button>
            </div>`
          : ''
      }
    </div>

    ${
      current?.questions?.length && !customText.trim()
        ? `<div class="card" style="margin-bottom:14px">
            <h3>Câu hỏi đọc hiểu</h3>
            ${current.questions
              .map(
                (q, qi) => `
              <div style="margin-bottom:14px" data-aq="${qi}">
                <div style="font-weight:600;margin-bottom:8px">Câu ${q.num}: ${esc(q.prompt)}</div>
                ${q.choices
                  .map(
                    (c, ci) =>
                      `<button class="option-btn" data-qi="${qi}" data-ci="${ci + 1}">${ci + 1}. ${esc(c)}</button>`,
                  )
                  .join('')}
                <div class="muted" id="aq-exp-${qi}" style="display:none">${esc(q.explanation)}</div>
              </div>`,
              )
              .join('')}
          </div>`
        : ''
    }

    <div class="card">
      <h3>Dán văn bản riêng để phân tích & tô màu</h3>
      <textarea class="textarea" id="custom-reader-text" placeholder="Dán đoạn báo, truyện hoặc câu bất kỳ vào đây...">${esc(customText)}</textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn primary sm" id="apply-custom">Phân tích đoạn này</button>
        <button class="btn sm" id="clear-custom">Quay lại bài mẫu</button>
      </div>
    </div>
  `;

  root.querySelector<HTMLSelectElement>('#art-select')?.addEventListener('change', (e) => {
    selectedArticleId = (e.target as HTMLSelectElement).value;
    customText = '';
    void renderReader(root);
  });
  root.querySelector('#toggle-trans')?.addEventListener('click', () => {
    showTrans = !showTrans;
    void renderReader(root);
  });
  root.querySelector('#read-tts')?.addEventListener('click', () => {
    speakText(textToAnalyze, pack.manifest.tts.bcp47);
  });
  root.querySelector('#mark-art-done')?.addEventListener('click', async () => {
    if (!current) return;
    await api.markArticleDone(packId, current.id, 100);
    showToast('Đã lưu tiến độ bài đọc');
    void renderReader(root);
  });

  root.querySelector('#apply-custom')?.addEventListener('click', () => {
    customText = root.querySelector<HTMLTextAreaElement>('#custom-reader-text')?.value || '';
    void renderReader(root);
  });
  root.querySelector('#clear-custom')?.addEventListener('click', () => {
    customText = '';
    void renderReader(root);
  });

  const openDictPopup = async (term: string) => {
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
    pop.querySelector('#pop-speak')?.addEventListener('click', () => speakText(clean, pack.manifest.tts.bcp47));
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
  };

  root.querySelector('#lookup-btn')?.addEventListener('click', () => {
    const val = root.querySelector<HTMLInputElement>('#lookup-input')?.value || '';
    void openDictPopup(val);
  });
  root.querySelectorAll<HTMLElement>('.token-span').forEach((el) => {
    el.addEventListener('click', () => void openDictPopup(el.dataset.term || el.textContent || ''));
  });
  root.querySelector('#reader-content')?.addEventListener('mouseup', () => {
    const sel = window.getSelection()?.toString().trim() || '';
    if (sel.length >= 1 && sel.length <= 24) {
      void openDictPopup(sel);
    }
  });

  root.querySelectorAll<HTMLButtonElement>('[data-qi]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qi = Number(btn.dataset.qi);
      const ci = Number(btn.dataset.ci);
      const q = current?.questions[qi];
      if (!q) return;
      const box = btn.parentElement!;
      box.querySelectorAll<HTMLButtonElement>('[data-qi]').forEach((b) => {
        const idx = Number(b.dataset.ci);
        b.classList.remove('selected', 'correct', 'wrong');
        if (idx === q.answer) b.classList.add('correct');
        else if (idx === ci) b.classList.add('wrong');
      });
      const exp = root.querySelector<HTMLElement>(`#aq-exp-${qi}`);
      if (exp) exp.style.display = 'block';
    });
  });
}
