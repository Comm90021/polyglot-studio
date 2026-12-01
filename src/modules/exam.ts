import { api } from '../core/bridge';
import { store } from '../core/store';
import { esc, showToast, speakText } from '../core/ui';
import type { ExamPaper, ExamSummary } from '../core/types';

let currentPaper: ExamPaper | null = null;
let mode: 'practice' | 'timed' = 'practice';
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

export async function renderExam(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const exams: ExamSummary[] = await api.listExams(packId);

  if (!currentPaper && exams.length > 0) {
    currentPaper = await api.getExamPaper(packId, exams[0].id);
  }

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Luyện đề & Thi thử · ${esc(pack.manifest.name)}</h1>
        <div class="muted">Luyện từng dạng (Mondai / Part) · Bốc đề ngẫu nhiên · Nghe hiểu kèm Script & Bẫy</div>
      </div>
      <div class="row">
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
            <div style="font-weight:700">Phần ${grp.group_no}: ${esc(grp.kind)} <span class="muted">${esc(grp.kind_native)}</span></div>
            <div class="muted" style="margin-bottom:10px">${esc(grp.instruction)}</div>
            ${grp.questions
              .map((q) => {
                const picked = answers[q.id];
                const isShown = mode === 'practice' ? Boolean(picked) : Boolean(revealed[q.id]);
                return `
                  <div class="card" style="margin-bottom:12px;box-shadow:none;background:var(--surface-2)" data-q="${esc(q.id)}">
                    <div class="row" style="margin-bottom:8px">
                      <b>Câu ${esc(q.q_no)}</b>
                      <button class="btn sm" data-qspeak="${esc(q.id)}">🔊 Nghe câu</button>
                    </div>
                    <div class="lang-text" style="margin-bottom:8px">${q.prompt_html}</div>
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
                            <button class="${cls}" data-pick="${optNo}" data-qid="${esc(q.id)}" data-sec="${esc(sec.key)}" data-grp="${grp.group_no}" data-ans="${q.answer_index}">
                              <b>${optNo}.</b> ${esc(op.text)}
                              ${isShown && op.meaning ? `<div class="muted" style="margin-top:3px">→ ${esc(op.meaning)}${op.reason ? ` — ${esc(op.reason)}` : ''}</div>` : ''}
                            </button>`;
                        })
                        .join('')
                    }
                    ${
                      isShown
                        ? `<div style="margin-top:8px;font-size:13px">
                            ${q.prompt_vi ? `<div><b>Dịch:</b> ${esc(q.prompt_vi)}</div>` : ''}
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
              })
              .join('')}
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
}
