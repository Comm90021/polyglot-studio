import { api } from '../core/bridge';
import { store } from '../core/store';
import {
  PLACEHOLDER_OPTION_TEXT,
  cleanExamTextForSpeech,
  getSharedOptionImg,
  groupQuestionsByPassage,
  isListeningPrintedOptions,
  renderSafeExamHtml,
} from '../core/exam_logic';
import { esc, showToast, speakText } from '../core/ui';
import type { ExamPaper, ExamQuestion } from '../core/types';

export interface QuestionRenderOpts {
  examId: string;
  sectionKey: string;
  groupNo: number;
  examKind: string;
  picked?: number | null;
  revealAnswer: boolean;
  hideUnprintedListeningText: boolean;
  audioSpeed: number;
  starred?: boolean;
  isWrong?: boolean;
  showStarBtn?: boolean;
  showRetryBtn?: boolean;
  showUnderstoodBtn?: boolean;
  showUnlockScriptBtn?: boolean;
  scriptUnlocked?: boolean;
  allowPickAfterReveal?: boolean;
}

export function renderSingleQuestionHtml(q: ExamQuestion, opts: QuestionRenderOpts): string {
  const isListening = opts.examKind === 'listening' || opts.sectionKey === 'choukai';
  const printed = !isListening || isListeningPrintedOptions(opts.groupNo, q.q_no);
  const showChoiceContent = !opts.hideUnprintedListeningText || printed || opts.revealAnswer;
  const sharedImg = showChoiceContent ? getSharedOptionImg(q.options) : null;
  const groupRecording = q.audio_ref?.startsWith('audio/n1/');
  const sourceId = groupRecording ? q.id.split('-q')[0] : opts.examId;
  const page = store.activePack?.script_pages?.[sourceId];
  const showScript = opts.revealAnswer || Boolean(opts.scriptUnlocked);

  return `
    <div class="card" style="margin-bottom:12px;box-shadow:none;background:var(--surface-2)" data-q="${esc(q.id)}" id="qcard-${esc(q.id)}">
      <div class="row" style="margin-bottom:8px">
        <b>Câu ${esc(q.q_no)}</b>
        ${
          q.audio_ref
            ? `<button class="btn sm primary" data-audio-play="${esc(q.audio_ref)}" data-audio-target="qaudio-${esc(q.id)}">▶ ${groupRecording ? 'Nghe cả nhóm ' + opts.groupNo : 'Nghe câu'}</button>
               <select class="select" data-speed-for="qaudio-${esc(q.id)}" style="padding:3px 6px;font-size:12px">
                 <option value="0.75" ${opts.audioSpeed === 0.75 ? 'selected' : ''}>0.75x</option>
                 <option value="1" ${opts.audioSpeed === 1 ? 'selected' : ''}>1.0x</option>
                 <option value="1.25" ${opts.audioSpeed === 1.25 ? 'selected' : ''}>1.25x</option>
               </select>`
            : !isListening
              ? `<button class="btn sm" data-qspeak="${esc(q.id)}">🔊 Đọc câu</button>`
              : ''
        }
        ${page ? `<a class="btn sm" target="_blank" rel="noopener" href="/packs/ja/web/scripts-n1.pdf#page=${page}">Lời thoại · PDF trang ${page}</a>` : ''}
        <span class="spacer"></span>
        ${
          opts.showStarBtn
            ? `<button class="btn sm ${opts.starred ? 'primary' : ''}" data-star-q="${esc(q.id)}" data-exam="${esc(opts.examId)}" data-sec="${esc(opts.sectionKey)}" data-grp="${opts.groupNo}">${opts.starred ? '★ Đã đánh dấu' : '☆ Đánh dấu'}</button>`
            : ''
        }
      </div>

      ${
        q.audio_ref && !groupRecording
          ? `<div class="exam-audio-bar"><audio class="exam-audio" id="qaudio-${esc(q.id)}" controls preload="none" style="display:none" data-audio-src="${esc(q.audio_ref)}"></audio></div>`
          : ''
      }

      ${
        isListening && !opts.revealAnswer
          ? `<div class="muted" style="margin-bottom:8px">${printed ? 'Nghe câu hỏi rồi chọn đáp án — đề thật chỉ in các lựa chọn.' : 'Nghe rồi chọn đáp án — đề thật không in câu hỏi lẫn lựa chọn ở phần này.'}</div>`
          : `<div class="lang-text" style="margin-bottom:8px">${q.prompt_html ? renderSafeExamHtml(q.prompt_html, { preserveNewlines: true }) : isListening ? '（nghe câu hỏi trong audio）' : ''}</div>`
      }

      ${
        sharedImg
          ? `<div class="q-diagram"><img class="exam-img" data-asset-img="${esc(sharedImg)}" alt="Hình câu ${esc(q.q_no)}" /></div>`
          : ''
      }

      <div style="display:grid;gap:6px">
        ${q.options
          .map((op, idx) => {
            const optNo = idx + 1;
            let cls = 'option-btn';
            if (opts.revealAnswer) {
              if (optNo === q.answer_index) cls += ' correct';
              else if (opts.picked === optNo) cls += ' wrong';
            } else if (opts.picked === optNo) {
              cls += ' selected';
            }
            const showText = showChoiceContent && op.text && !PLACEHOLDER_OPTION_TEXT.test(op.text);
            const disabled = opts.revealAnswer && !opts.allowPickAfterReveal ? 'disabled' : '';
            return `
              <button class="${cls}" ${disabled} data-pick="${optNo}" data-qid="${esc(q.id)}" data-sec="${esc(opts.sectionKey)}" data-grp="${opts.groupNo}" data-ans="${q.answer_index}">
                <b>${optNo}.</b> ${showText ? `<span class="lang-text" style="font-size:15px">${renderSafeExamHtml(op.text)}</span>` : ''}
                ${showChoiceContent && !sharedImg && op.img ? `<div style="margin-top:6px"><img class="exam-img" data-asset-img="${esc(op.img)}" alt="Đáp án ${optNo}" /></div>` : ''}
                ${opts.revealAnswer && op.meaning ? `<div class="muted" style="margin-top:3px">→ ${esc(op.meaning)}${op.reason ? ` — ${esc(op.reason)}` : ''}</div>` : ''}
              </button>`;
          })
          .join('')}
      </div>

      ${
        opts.revealAnswer
          ? `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);font-size:13px">
              ${
                opts.picked != null
                  ? `<div style="margin-bottom:6px"><b class="${opts.picked === q.answer_index ? 'ok' : 'bad'}">${opts.picked === q.answer_index ? '✔ Chính xác!' : `✘ Chưa đúng — Đáp án đúng là ${q.answer_index}`}</b></div>`
                  : `<div style="margin-bottom:6px"><b>Đáp án đúng: ${q.answer_index}</b></div>`
              }
              ${q.prompt_vi ? `<div><b>Dịch:</b> ${esc(q.prompt_vi)}</div>` : ''}
              ${q.cue_text ? `<div><b>Câu dẫn trong bài:</b> <span class="lang-text" style="font-size:14px">${renderSafeExamHtml(q.cue_text)}</span></div>` : ''}
              ${q.grammar_note ? `<div><b>Ghi chú:</b> ${renderSafeExamHtml(q.grammar_note)}</div>` : ''}
              ${q.explanation ? `<div class="muted" style="margin-top:4px">${renderSafeExamHtml(q.explanation)}</div>` : ''}
              ${q.traps_vi ? `<div class="muted" style="margin-top:4px"><b>Bẫy thường gặp:</b> ${esc(q.traps_vi)}</div>` : ''}
              <div class="row" style="margin-top:8px">
                ${opts.showUnderstoodBtn && opts.isWrong ? `<button class="btn sm success" data-understood-q="${esc(q.id)}">✓ Đã hiểu (bỏ khỏi Câu sai)</button>` : ''}
                ${opts.showRetryBtn ? `<button class="btn sm" data-retry-q="${esc(q.id)}">↻ Làm lại câu này</button>` : ''}
              </div>
            </div>`
          : opts.showUnlockScriptBtn && isListening && q.script?.length
            ? `<div style="margin-top:8px"><button class="btn sm" data-unlock-script="${esc(q.id)}">🔓 Xem script luôn</button></div>`
            : ''
      }

      ${
        showScript && q.script?.length
          ? `<details style="margin-top:8px" ${opts.revealAnswer ? 'open' : ''}>
              <summary style="cursor:pointer;font-weight:600">Script hội thoại (${q.script.length} lượt)</summary>
              <div style="margin-top:6px;display:grid;gap:4px">
                ${q.script.map((ln) => `<div><b>${esc(ln.sp)}:</b> <span class="lang-text" style="font-size:14px">${esc(ln.text)}</span> ${ln.vi ? `<span class="muted">(${esc(ln.vi)})</span>` : ''}</div>`).join('')}
              </div>
            </details>`
          : ''
      }
    </div>`;
}

export function renderPassagesAndQuestionsHtml(
  questions: ExamQuestion[],
  baseOpts: Omit<QuestionRenderOpts, 'picked'>,
  picks: Record<string, number | undefined>,
  revealTransInPassages: boolean,
): string {
  const blocks = groupQuestionsByPassage(questions);
  return blocks
    .map((b) => {
      const cards = b.questions
        .map((q) => renderSingleQuestionHtml(q, { ...baseOpts, picked: picks[q.id] ?? null }))
        .join('');
      if (!b.passageHtml) return cards;
      return `
        <div class="passage-block">
          <details class="card exam-passage" open>
            <summary style="font-weight:700;cursor:pointer">📄 Bài đọc</summary>
            <div class="lang-text passage-body">${renderSafeExamHtml(b.passageHtml)}</div>
            ${
              revealTransInPassages && b.passageVi
                ? `<details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Bản dịch bài đọc</summary><div class="muted" style="white-space:pre-line;margin-top:6px;line-height:1.6">${esc(b.passageVi)}</div></details>`
                : ''
            }
          </details>
          ${cards}
        </div>`;
    })
    .join('');
}

// A single recording covers a whole N1 group. Keep the player outside the
// question DOM so marking an answer or turning a page doesn't restart it.
export function closeGroupAudio(): void {
  const dock = document.getElementById('group-audio');
  dock?.querySelector('audio')?.pause();
  dock?.remove();
}

function groupAudio(rel: string, group: string): HTMLAudioElement {
  let dock = document.getElementById('group-audio');
  if (dock?.dataset.rel !== rel) {
    closeGroupAudio();
    dock = document.createElement('div');
    dock.className = 'tts-mini-bar card';
    dock.id = 'group-audio';
    dock.dataset.rel = rel;
    dock.innerHTML = `<div class="row"><b>Nghe N1 · ${esc(group)}</b><span class="spacer"></span>
      <button class="btn sm" aria-label="Đóng trình phát">✕</button></div>
      <audio controls class="exam-audio"></audio>`;
    dock.querySelector('button')!.onclick = closeGroupAudio;
    document.body.append(dock);
  }
  return dock!.querySelector('audio')!;
}

export function hydrateMediaAssets(
  container: HTMLElement,
  packId: string,
  bcp47: string,
  getSpeed: () => number,
): void {
  const current = document.getElementById('group-audio')?.dataset.rel;
  if (current && !container.querySelector(`[data-audio-play="${CSS.escape(current)}"]`)) closeGroupAudio();

  const pauseOtherAudios = (active: HTMLAudioElement) => {
    container.querySelectorAll<HTMLAudioElement>('audio').forEach((a) => {
      if (a !== active && !a.paused) a.pause();
    });
  };

  container.querySelectorAll<HTMLButtonElement>('[data-qspeak]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('[data-q]');
      const rawText = cleanExamTextForSpeech(card?.querySelector('.lang-text')?.textContent || '');
      if (rawText) speakText(rawText, bcp47);
      else showToast('Không có văn bản để đọc');
    });
  });

  container.querySelectorAll<HTMLButtonElement>('[data-audio-play]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rel = btn.dataset.audioPlay!;
      const targetId = btn.dataset.audioTarget!;
      const audio = rel.startsWith('audio/n1/')
        ? groupAudio(rel, btn.textContent?.replace('▶ ', '') || '')
        : document.getElementById(targetId) as HTMLAudioElement | null;
      if (!audio) return;
      try {
        if (!audio.src) {
          audio.src = await api.loadPackAssetUrl(packId, rel);
          if (!audio.isConnected) return;
        }
        audio.style.display = 'block';
        audio.playbackRate = Number(container.querySelector<HTMLSelectElement>(`[data-speed-for="${CSS.escape(targetId)}"]`)?.value) || getSpeed();
        pauseOtherAudios(audio);
        await audio.play();
      } catch (err) {
        showToast(`Không phát được audio: ${String(err)}`);
      }
    });
  });

  container.querySelectorAll<HTMLSelectElement>('[data-speed-for]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const sp = Number(sel.value) || 1.0;
      const player = document.getElementById('group-audio');
      const rel = sel.parentElement?.querySelector<HTMLElement>('[data-audio-play]')?.dataset.audioPlay;
      const audio = player && rel === player.dataset.rel ? player.querySelector('audio')
        : document.getElementById(sel.dataset.speedFor!) as HTMLAudioElement | null;
      if (audio) audio.playbackRate = sp;
    });
  });

  container.querySelectorAll<HTMLImageElement>('img[data-asset-img]').forEach((img) => {
    const rel = img.dataset.assetImg;
    if (!rel) return;
    void api
      .loadPackAssetUrl(packId, rel)
      .then((url) => {
        img.src = url;
      })
      .catch(() => {
        img.alt = `Không tải được ảnh: ${rel}`;
      });
  });
}

export function formatDurationMmSs(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function buildCombinedFullPaper(docPaper: ExamPaper | null, listenPaper: ExamPaper | null, label: string): ExamPaper | null {
  const sections = [...(docPaper?.sections || []), ...(listenPaper?.sections || [])];
  if (!sections.length) return null;
  const kind = docPaper && listenPaper ? 'full' : listenPaper ? 'listening' : 'reading_grammar';
  return {
    id: docPaper?.id || listenPaper?.id || 'combined',
    level: docPaper?.level || listenPaper?.level || 'N2',
    label,
    kind,
    sections,
  };
}
