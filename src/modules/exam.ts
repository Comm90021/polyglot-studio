import { api } from '../core/bridge';
import { store } from '../core/store';
import { esc, showToast, speakText } from '../core/ui';
import type { ExamPaper, ExamSummary } from '../core/types';

let currentPaper: ExamPaper | null = null;
let mode: 'practice' | 'timed' = 'practice';
let kindFilter: 'ALL' | 'reading_grammar' | 'listening' = 'ALL';
let audioSpeed = 1.0;
let answers: Record<string, number> = {};
let revealed: Record<string, boolean> = {};
let timerSec = 0;
let timerHandle: number | null = null;

function stopTimer() {
  if (timerHandle !== null) {
    window.clearInterval(timerHandle);
    timerHandle = null;
  }
}

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function renderQuestionCard(
  q: ExamPaper['sections'][number]['groups'][number]['questions'][number],
  secKey: string,
  grpNo: number,
): string {
  const picked = answers[q.id];
  const isShown = mode === 'practice' ? Boolean(picked) : Boolean(revealed[q.id]);
  const uniqueImgs = Array.from(new Set(q.options.map((o) => o.img).filter((x): x is string => Boolean(x))));
  const sharedImg = uniqueImgs.length === 1 ? uniqueImgs[0] : null;
  return `
    <div class="card" style="margin-bottom:12px;box-shadow:none;background:var(--surface-2)" data-q="${esc(q.id)}">
      <div class="row" style="margin-bottom:8px">
        <b>Câu ${esc(q.q_no)}</b>
        ${
          q.audio_ref
            ? `<button class="btn sm primary" data-audio-play="${esc(q.audio_ref)}" data-audio-target="qaudio-${esc(q.id)}">▶ Nghe câu</button>
               <select class="select" data-speed-for="qaudio-${esc(q.id)}" style="padding:3px 6px;font-size:12px">
                 <option value="0.75" ${audioSpeed === 0.75 ? 'selected' : ''}>0.75x</option>
                 <option value="1" ${audioSpeed === 1 ? 'selected' : ''}>1.0x</option>
                 <option value="1.25" ${audioSpeed === 1.25 ? 'selected' : ''}>1.25x</option>
               </select>`
            : `<button class="btn sm" data-qspeak="${esc(q.id)}">🔊 Đọc câu</button>`
        }
      </div>
      ${
        q.audio_ref
          ? `<div class="exam-audio-bar"><audio class="exam-audio" id="qaudio-${esc(q.id)}" controls preload="none" style="display:none" data-audio-src="${esc(q.audio_ref)}"></audio></div>`
          : ''
      }
      <div class="lang-text" style="margin-bottom:8px">${q.prompt_html}</div>
      ${
        sharedImg
          ? `<div class="q-diagram"><img class="exam-img" data-asset-img="${esc(sharedImg)}" alt="Hình câu ${esc(q.q_no)}" /></div>`
          : ''
      }
      ${
        q.options
          .map((op, idx) => {
            const optNo = idx + 1;
            let cls = 'option-btn';
            if (isShown) {
              if (optNo === q.answer_index) cls += ' correct';
              else if (picked === optNo) cls += ' wrong';
            } else if (picked === optNo) {
              cls += ' selected';
            }
            return `
              <button class="${cls}" data-pick="${optNo}" data-qid="${esc(q.id)}" data-sec="${esc(secKey)}" data-grp="${grpNo}" data-ans="${q.answer_index}">
                <b>${optNo}.</b> ${esc(op.text)}
                ${!sharedImg && op.img ? `<div style="margin-top:6px"><img class="exam-img" data-asset-img="${esc(op.img)}" alt="Đáp án ${optNo}" /></div>` : ''}
                ${isShown && op.meaning ? `<div class="muted" style="margin-top:3px">→ ${esc(op.meaning)}${op.reason ? ` — ${esc(op.reason)}` : ''}</div>` : ''}
              </button>`;
          })
          .join('')
      }
      ${
        isShown
          ? `<div style="margin-top:8px;font-size:13px">
              ${q.prompt_vi ? `<div><b>Dịch:</b> ${esc(q.prompt_vi)}</div>` : ''}
              ${q.cue_text ? `<div><b>Câu dẫn trong bài:</b> <span class="lang-text" style="font-size:14px">${esc(q.cue_text)}</span></div>` : ''}
              ${q.grammar_note ? `<div><b>Ghi chú:</b> ${esc(q.grammar_note)}</div>` : ''}
              ${q.explanation ? `<div class="muted">${esc(q.explanation)}</div>` : ''}
              ${q.traps_vi ? `<div class="muted" style="margin-top:4px"><b>Bẫy thường gặp:</b> ${esc(q.traps_vi)}</div>` : ''}
              ${
                q.script?.length
                  ? `<details style="margin-top:6px"><summary>Script hội thoại</summary>${q.script
                      .map((ln) => `<div><b>${esc(ln.sp)}:</b> ${esc(ln.text)} <span class="muted">(${esc(ln.vi)})</span></div>`)
                      .join('')}</details>`
                  : ''
              }
            </div>`
          : ''
      }
    </div>`;
}

function renderGroupQuestions(
  questions: ExamPaper['sections'][number]['groups'][number]['questions'],
  secKey: string,
  grpNo: number,
): string {
  const blocks: Array<{
    passageId: string;
    passageHtml: string;
    passageVi: string;
    qs: typeof questions;
  }> = [];

  for (const q of questions) {
    const pid = q.passage_id || '';
    const last = blocks[blocks.length - 1];
    if (pid && last && last.passageId === pid) {
      last.qs.push(q);
    } else {
      blocks.push({
        passageId: pid,
        passageHtml: q.passage_html || '',
        passageVi: q.passage_vi || '',
        qs: [q],
      });
    }
  }

  return blocks
    .map((b) => {
      const cardsHtml = b.qs.map((q) => renderQuestionCard(q, secKey, grpNo)).join('');
      if (!b.passageHtml) return cardsHtml;
      return `
        <div class="passage-block">
          <details class="card exam-passage" open>
            <summary style="font-weight:700;cursor:pointer">📄 Bài đọc</summary>
            <div class="lang-text passage-body">${b.passageHtml}</div>
            ${
              b.passageVi
                ? `<details style="margin-top:10px"><summary class="muted" style="cursor:pointer">Bản dịch bài đọc</summary><div class="muted" style="white-space:pre-line;margin-top:6px;line-height:1.6">${esc(b.passageVi)}</div></details>`
                : ''
            }
          </details>
          ${cardsHtml}
        </div>`;
    })
    .join('');
}

export async function renderExam(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const exams: ExamSummary[] = await api.listExams(packId, kindFilter === 'ALL' ? undefined : kindFilter);

  if ((!currentPaper || !exams.some((e) => e.id === currentPaper!.id)) && exams.length > 0) {
    currentPaper = await api.getExamPaper(packId, exams[0].id);
  } else if (exams.length === 0) {
    currentPaper = null;
  }

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Luyện đề & Thi thử · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Luyện từng dạng (Mondai / Part) · Bốc đề ngẫu nhiên · Nghe hiểu kèm Audio, Hình & Script</div>
      </div>
      <div class="row">
        <select class="select" id="ex-kind">
          <option value="ALL" ${kindFilter === 'ALL' ? 'selected' : ''}>Tất cả dạng đề</option>
          <option value="reading_grammar" ${kindFilter === 'reading_grammar' ? 'selected' : ''}>Từ vựng · Ngữ pháp · Đọc hiểu</option>
          <option value="listening" ${kindFilter === 'listening' ? 'selected' : ''}>Nghe hiểu (Choukai)</option>
        </select>
        <select class="select" id="ex-select">
          ${exams.map((e) => `<option value="${esc(e.id)}" ${currentPaper?.id === e.id ? 'selected' : ''}>${esc(e.label)} (${e.question_count} câu)</option>`).join('')}
        </select>
        <button class="btn" id="ex-random">🎲 Bốc đề ngẫu nhiên</button>
        <button class="btn ${mode === 'timed' ? 'primary' : ''}" id="ex-mode">
          ${mode === 'timed' ? `⏱ Đang thi: ${fmtTime(timerSec)}` : 'Chế độ: Luyện từng câu'}
        </button>
      </div>
    </div>

    <div id="exam-paper-box"></div>
  `;

  root.querySelector<HTMLSelectElement>('#ex-kind')?.addEventListener('change', (e) => {
    stopTimer();
    kindFilter = (e.target as HTMLSelectElement).value as 'ALL' | 'reading_grammar' | 'listening';
    currentPaper = null;
    answers = {};
    revealed = {};
    void renderExam(root);
  });

  root.querySelector<HTMLSelectElement>('#ex-select')?.addEventListener('change', async (e) => {
    stopTimer();
    const id = (e.target as HTMLSelectElement).value;
    currentPaper = await api.getExamPaper(packId, id);
    answers = {};
    revealed = {};
    void renderExam(root);
  });

  root.querySelector('#ex-random')?.addEventListener('click', async () => {
    stopTimer();
    const kind = currentPaper?.kind || 'reading_grammar';
    currentPaper = await api.buildRandomExam(packId, kind);
    answers = {};
    revealed = {};
    showToast('Đã bốc đề ngẫu nhiên từ ngân hàng đề');
    void renderExam(root);
  });

  root.querySelector('#ex-mode')?.addEventListener('click', () => {
    if (mode === 'practice') {
      mode = 'timed';
      timerSec = currentPaper?.sections.reduce((acc, s) => acc + (s.duration_sec || 0), 0) || 1800;
      stopTimer();
      timerHandle = window.setInterval(() => {
        timerSec = Math.max(0, timerSec - 1);
        const btn = root.querySelector('#ex-mode');
        if (btn) btn.textContent = `⏱ Đang thi: ${fmtTime(timerSec)}`;
        if (timerSec === 0) {
          stopTimer();
          showToast('Hết giờ làm bài!');
        }
      }, 1000);
    } else {
      stopTimer();
      mode = 'practice';
    }
    void renderExam(root);
  });

  const box = root.querySelector<HTMLElement>('#exam-paper-box')!;
  if (!currentPaper) {
    box.innerHTML = `<div class="card">Chưa có đề nào trong gói này.</div>`;
    return;
  }

  let totalQs = 0;
  let totalDone = 0;
  let totalCorrect = 0;
  for (const s of currentPaper.sections) {
    for (const g of s.groups) {
      for (const q of g.questions) {
        totalQs += 1;
        if (answers[q.id]) {
          totalDone += 1;
          if (answers[q.id] === q.answer_index) totalCorrect += 1;
        }
      }
    }
  }

  box.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="row">
        <b>${esc(currentPaper.label)}</b>
        <span class="badge">${esc(currentPaper.level)}</span>
        <span class="muted">Đã chọn: ${totalDone}/${totalQs} · Đúng: ${totalCorrect}</span>
        <span class="spacer"></span>
        ${mode === 'timed' ? `<button class="btn primary sm" id="ex-grade">Nộp bài & Chấm điểm</button>` : ''}
      </div>
    </div>

    ${currentPaper.sections
      .map(
        (sec) => `
      <div class="card" style="margin-bottom:16px">
        <h3>${esc(sec.label)} <span class="muted">(${esc(sec.label_vi)})</span></h3>
        ${sec.groups
          .map(
            (grp) => `
          <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
            <div class="row" style="margin-bottom:4px">
              <div style="font-weight:700">Phần ${grp.group_no}: ${esc(grp.kind)} <span class="muted">${esc(grp.kind_native)}</span></div>
              ${
                grp.intro_audio
                  ? `<button class="btn sm" data-audio-play="${esc(grp.intro_audio)}" data-audio-target="intro-${esc(grp.id)}">🔊 Nghe hướng dẫn phần ${grp.group_no}</button>
                     <audio class="exam-audio" id="intro-${esc(grp.id)}" controls preload="none" style="display:none;height:32px"></audio>`
                  : ''
              }
            </div>
            <div class="muted" style="margin-bottom:10px">${esc(grp.instruction)}</div>
            ${renderGroupQuestions(grp.questions, sec.key, grp.group_no)}
          </div>`,
          )
          .join('')}
      </div>`,
      )
      .join('')}
  `;

  box.querySelector('#ex-grade')?.addEventListener('click', () => {
    stopTimer();
    if (!currentPaper) return;
    for (const s of currentPaper.sections) {
      for (const g of s.groups) {
        for (const q of g.questions) revealed[q.id] = true;
      }
    }
    showToast(`Kết quả: ${totalCorrect}/${totalQs} câu đúng`);
    void renderExam(root);
  });

  box.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const qid = btn.dataset.qid!;
      const pick = Number(btn.dataset.pick);
      const ans = Number(btn.dataset.ans);
      const secKey = btn.dataset.sec!;
      const grpNo = Number(btn.dataset.grp);
      answers[qid] = pick;
      if (mode === 'practice') revealed[qid] = true;
      await api.recordAttempt(packId, {
        examId: currentPaper!.id,
        sectionKey: secKey,
        groupNo: grpNo,
        questionId: qid,
        selectedIndex: pick,
        isCorrect: pick === ans,
        elapsedMs: 3000,
      });
      void renderExam(root);
    });
  });

  box.querySelectorAll<HTMLButtonElement>('[data-qspeak]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qspeak!;
      const card = btn.closest('[data-q]');
      const rawText = card?.querySelector('.lang-text')?.textContent || '';
      if (rawText) speakText(rawText, pack.manifest.tts.bcp47);
      else showToast(`Không có text audio cho ${qid}`);
    });
  });

  const pauseOtherAudios = (active: HTMLAudioElement) => {
    box.querySelectorAll<HTMLAudioElement>('audio').forEach((a) => {
      if (a !== active && !a.paused) a.pause();
    });
  };

  box.querySelectorAll<HTMLButtonElement>('[data-audio-play]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rel = btn.dataset.audioPlay!;
      const targetId = btn.dataset.audioTarget!;
      const audio = document.getElementById(targetId) as HTMLAudioElement | null;
      if (!audio) return;
      try {
        if (!audio.src) {
          audio.src = await api.loadPackAssetUrl(packId, rel);
        }
        audio.style.display = 'block';
        audio.playbackRate = audioSpeed;
        pauseOtherAudios(audio);
        await audio.play();
      } catch (err) {
        showToast(`Không phát được audio: ${String(err)}`);
      }
    });
  });

  box.querySelectorAll<HTMLAudioElement>('audio[data-audio-src]').forEach((audio) => {
    audio.addEventListener('play', async () => {
      pauseOtherAudios(audio);
      if (!audio.src && audio.dataset.audioSrc) {
        try {
          audio.src = await api.loadPackAssetUrl(packId, audio.dataset.audioSrc);
          audio.playbackRate = audioSpeed;
          await audio.play();
        } catch (err) {
          showToast(`Lỗi tải audio: ${String(err)}`);
        }
      } else {
        audio.playbackRate = audioSpeed;
      }
    });
  });

  box.querySelectorAll<HTMLSelectElement>('[data-speed-for]').forEach((sel) => {
    sel.addEventListener('change', () => {
      audioSpeed = Number(sel.value) || 1.0;
      const audio = document.getElementById(sel.dataset.speedFor!) as HTMLAudioElement | null;
      if (audio) audio.playbackRate = audioSpeed;
    });
  });

  box.querySelectorAll<HTMLImageElement>('img[data-asset-img]').forEach((img) => {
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
