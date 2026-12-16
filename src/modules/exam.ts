import { activity } from '../core/hoc/progress';
import { mockActivity } from '../core/hoc/rules';
import { api } from '../core/bridge';
import {
  PLACEHOLDER_OPTION_TEXT,
  drawMondaiAssignments,
  examLevels,
  examSessions,
  getSharedOptionImg,
  isListeningPrintedOptions,
  renderSafeExamHtml,
  rerollMondaiAssignment,
  scoreExamPaper,
  type DrawOptions,
} from '../core/exam_logic';
import { store } from '../core/store';
import { icon, levelTabs } from '../core/icons';
import { esc, showToast } from '../core/ui';
import type { ExamGroupMeta, ExamPaper, ExamSummary, MockResultItem, PracticeQuestionItem } from '../core/types';
import {
  buildCombinedFullPaper,
  closeGroupAudio,
  formatDurationMmSs,
  hydrateMediaAssets,
  renderPassagesAndQuestionsHtml,
  renderSingleQuestionHtml,
} from './exam_helpers';

type ExamViewMode =
  | 'hub'
  | 'practice'
  | 'draw'
  | 'mock_overview'
  | 'mock_doc'
  | 'mock_listen'
  | 'mock_review'
  | 'wrong'
  | 'starred'
  | 'browse';

let viewMode: ExamViewMode = 'hub';
let audioSpeed = 1.0;

// Practice (Luyện từng câu) state
let practiceTitle = 'Luyện từng câu';
let practiceScope = 'tron';
let practiceFilterVal = '';
let practiceSearch = '';
let practiceOnlyUnanswered = false;
let practiceItems: PracticeQuestionItem[] = [];
let practiceIdx = 0;
let practicePicks = new Map<string, number>();
let practiceUnlockedScript = new Set<string>();
let practiceSession = { done: 0, correct: 0 };

// Draw (Bốc đề) state
let drawOpts: DrawOptions = {
  fromYear: 2010,
  toYear: 2026,
  preferNew: true,
  uniqueExam: true,
  includeListening: true,
};
let drawnGroups: ExamGroupMeta[] = [];
let allGroupMetaCache: ExamGroupMeta[] = [];

// Mock / Review state
let activeMockPaper: ExamPaper | null = null;
let mockDocPicks: Record<string, number> = {};
let mockListenPicks: Record<string, number> = {};
let mockShowSheet = false;
let mockElapsedSec = 0;
const mockSpent = new Map<string,number>();
let checkpoint=0;
function rememberChoiceTime(id:string){
  const now=performance.now();
  mockSpent.set(id, (mockSpent.get(id)||0) + Math.round(now-checkpoint));
  checkpoint=now;
}

let docSubmittedSec: number | null = null;
let canContinueListening = false;
let mockTimerHandle: number | null = null;
let reviewPaper: ExamPaper | null = null;
let reviewPicks: Record<string, number> = {};
let reviewWrongOnly = false;

// Listening continuous mock player state
let listenAudio: HTMLAudioElement | null = null;
let listenTrackIdx = 0;
let listenPlaying = false;

// Wrong bank state
let wrongTab: 'doc' | 'nghe' = 'doc';
let wrongSecFilter = 'all';

// Browse exam/mondai state
let browsePaper: ExamPaper | null = null;
let browseSecKey = '';
let browsePicks: Record<string, number> = {};

export function cleanupExamTimersAndAudio(): void {
  closeGroupAudio();
  if (mockTimerHandle !== null) {
    window.clearInterval(mockTimerHandle);
    mockTimerHandle = null;
  }
  if (listenAudio) {
    listenAudio.pause();
    listenAudio.src = '';
    listenAudio = null;
  }
  listenPlaying = false;
}

let context = '';

function resetPractice() {
  practiceItems = [];
  practiceIdx = 0;
  practicePicks.clear();
  practiceUnlockedScript.clear();
  practiceSession = { done: 0, correct: 0 };
}

export function consumeExamIntent(): void {
  if (!store.subIntent) return;
  if (store.subIntent === 'exam_practice' || store.subIntent === 'exam_listen') {
    const listen = store.subIntent === 'exam_listen';
    resetPractice();
    practiceScope = listen ? 'nghe' : 'tron';
    practiceFilterVal = practiceSearch = '';
    practiceOnlyUnanswered = false;
    practiceTitle = listen ? 'Luyện nghe' : 'Luyện từng câu';
    viewMode = 'practice';
    store.subIntent = '';
  } else if (store.subIntent === 'exam_starred') {
    viewMode = 'starred';
    store.subIntent = '';
  } else if (store.subIntent === 'exam_draw') {
    viewMode = 'draw';
    store.subIntent = '';
  } else if (store.subIntent === 'exam_wrong') {
    viewMode = 'wrong';
    store.subIntent = '';
  } else if (store.subIntent === 'exam_hub') {
    viewMode = 'hub';
    store.subIntent = '';
  }
}

export async function renderExam(root: HTMLElement): Promise<void> {
  const pack = store.activePack;
  if (!pack) return;
  const packId = pack.manifest.id;
  const nextContext = packId + ':' + store.examLevel;
  if (context !== nextContext) {
    cleanupExamTimersAndAudio();
    resetPractice();
    allGroupMetaCache = [];
    drawnGroups = [];
    wrongTab = 'doc';
    wrongSecFilter = 'all';
    viewMode = 'hub';
    context = nextContext;
  }
  if (store.subIntent.startsWith('browse:') || store.subIntent.startsWith('mock:')) {
    const [mode, id] = store.subIntent.split(':');
    store.subIntent = '';
    const paper = await api.getExamPaper(packId, id);
    if (mode === 'mock') return openCombinedExamMock(root, packId, id, paper.label);
    browsePaper = paper;
    browseSecKey = paper.sections[0]?.key || '';
    browsePicks = {};
    viewMode = 'browse';
  }
  consumeExamIntent();
  if (root.dataset.examMode !== viewMode) {
    window.scrollTo(0, 0);
    root.dataset.examMode = viewMode;
  }
  const bcp47 = pack.manifest.tts.bcp47;

  if (viewMode === 'practice') {
    await renderPracticeView(root, packId, bcp47);
    return;
  }
  if (viewMode === 'draw') {
    await renderDrawView(root, packId);
    return;
  }
  if (viewMode === 'mock_overview') {
    await renderMockOverview(root, packId);
    return;
  }
  if (viewMode === 'mock_doc') {
    await renderMockDocView(root, packId, bcp47);
    return;
  }
  if (viewMode === 'mock_listen') {
    await renderMockListenView(root, packId, bcp47);
    return;
  }
  if (viewMode === 'mock_review') {
    await renderMockReviewView(root, packId, bcp47);
    return;
  }
  if (viewMode === 'wrong') {
    await renderWrongView(root, packId, bcp47);
    return;
  }
  if (viewMode === 'starred') {
    await renderStarredView(root, packId, bcp47);
    return;
  }
  if (viewMode === 'browse') {
    await renderBrowseExamView(root, packId, bcp47);
    return;
  }

  await renderHubView(root, packId);
}

async function startPractice(
  root: HTMLElement,
  packId: string,
  title: string,
  scope: string,
  filterValue = '',
  search = '',
  onlyUnanswered = false,
): Promise<void> {
  cleanupExamTimersAndAudio();
  practiceTitle = title;
  practiceScope = scope;
  practiceFilterVal = filterValue;
  practiceSearch = search;
  practiceOnlyUnanswered = onlyUnanswered;
  practiceItems = await api.drawPracticeQuestions(packId, { level: store.examLevel,
    scope,
    filterValue,
    search,
    onlyUnanswered,
    limit: 150,
  });
  practiceIdx = 0;
  practicePicks.clear();
  practiceUnlockedScript.clear();
  practiceSession = { done: 0, correct: 0 };
  viewMode = 'practice';
  void renderExam(root);
}

async function openCombinedExamMock(root: HTMLElement, packId: string, baseId: string, label: string): Promise<void> {
  cleanupExamTimersAndAudio();
  const exams = await api.listExams(packId);
  drawnGroups = [];
  const docMeta = exams.find((e) => e.id === baseId && e.kind !== 'listening');
  const listenMeta = exams.find((e) => e.id === `${baseId}-listen` || (e.id === baseId && e.kind === 'listening'));
  const docPaper = docMeta ? await api.getExamPaper(packId, docMeta.id) : null;
  const listenPaper = listenMeta ? await api.getExamPaper(packId, listenMeta.id) : null;
  activeMockPaper = buildCombinedFullPaper(docPaper, listenPaper, label);
  docSubmittedSec = null;
  mockDocPicks = {};
  mockListenPicks = {};
  mockElapsedSec = 0;
  viewMode = 'mock_overview';
  void renderExam(root);
}

async function renderHubView(root: HTMLElement, packId: string): Promise<void> {
  cleanupExamTimersAndAudio();
  const [allExams, wrong, starred, history, groupMeta] = await Promise.all([
    api.listExams(packId),
    api.listQuestionStatuses(packId, { onlyWrong: true }),
    api.listQuestionStatuses(packId, { onlyStarred: true }),
    api.listMockResults(packId, 40),
    api.listExamGroupsMeta(packId, store.examLevel),
  ]);
  allGroupMetaCache = groupMeta;

  const level = store.examLevel;
  const sessions = examSessions(allExams, level);
  const docExams = sessions.map(s => s.doc);
  const ids = new Set(allExams.filter(e => e.level === level).map(e => e.id));
  const wrongList = wrong.filter(s => ids.has(s.exam_id));
  const starList = starred.filter(s => ids.has(s.exam_id));
  const mockHistory = history.filter(m => ids.has(m.exam_id) || m.config?.level === level).slice(0, 8);
  const actual = sessions.filter(s => !s.predicted);

  // Unique Mondai kinds for "Học theo dạng"
  const docMondais = Array.from(
    new Map(
      groupMeta
        .filter((g) => g.kind !== 'listening')
        .map((g) => [g.group_no, g]),
    ).values(),
  ).sort((a, b) => a.group_no - b.group_no);

  const listenMondais = Array.from(
    new Map(
      groupMeta
        .filter((g) => g.kind === 'listening')
        .map((g) => [g.group_no, g]),
    ).values(),
  ).sort((a, b) => a.group_no - b.group_no);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Luyện đề ${esc(level)}</h1>
        <div class="muted">${actual.length} kỳ thi · ${actual.filter(s => s.audio).length} đề nghe${actual.length < sessions.length ? ' · 1 đề dự đoán' : ''}</div>
      </div>
      ${levelTabs(examLevels(allExams), level)}
    </div>

    <div class="grid-cards exam-start">
      <div class="card">
        <h3>${icon('target')} Luyện từng câu</h3>
        <div class="row" style="margin:14px 0">
          <button class="btn sm" data-pstart="ngon_ngu" data-ptitle="Kiến thức ngôn ngữ">Ngôn ngữ</button>
          <button class="btn sm" data-pstart="dokkai" data-ptitle="Đọc hiểu">Đọc hiểu</button>
          <button class="btn sm" data-pstart="nghe" data-ptitle="Nghe hiểu">Nghe hiểu</button>
          <button class="btn sm primary" data-pstart="tron" data-ptitle="Trộn tất cả">Trộn tất cả</button>
        </div>
        <div class="row">
          <input class="input" id="hub-search-q" aria-label="Từ khóa" placeholder="Tìm câu hỏi, ngữ pháp..." style="flex:1;min-width:120px" />
          <button class="btn" id="hub-search-go">Tìm và luyện</button>
        </div>
      </div>
      <div class="card">
        <h3>${icon('clock')} Thi thử</h3>
        <div class="row" style="margin:14px 0">
          <select class="select" aria-label="Kỳ thi" id="hub-mock-exam" style="flex:1;min-width:135px">
            ${docExams.map(e => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join('')}
          </select>
          <button class="btn primary" id="hub-mock-go">Làm đề</button>
        </div>
        <button class="btn sm" id="hub-draw">${icon('shuffle')} Bốc đề ngẫu nhiên</button>
      </div>
    </div>

    <div class="row" style="margin-bottom:18px">
      <button class="btn" id="hub-wrong">${icon('wrong')} Câu sai (${wrongList.length})</button>
      <button class="btn" id="hub-star">${icon('star')} Đã đánh dấu (${starList.length})</button>
    </div>

    ${
      mockHistory.length > 0
        ? `<div class="card" style="margin-bottom:16px">
            <h3>📊 Lịch sử làm đề gần đây</h3>
            <div style="display:grid;gap:6px">
              ${mockHistory
                .map(
                  (m) => `
                <div class="row" style="padding:6px 0;border-bottom:1px solid var(--border)">
                  <b>${esc(m.title || m.exam_id)}</b>
                  <span class="badge">${esc(m.mode)}</span>
                  <span class="muted">${m.total_score}/${m.max_score}</span>
                  <span class="muted">${new Date(m.created_at).toLocaleString('vi-VN')}</span>
                  <span class="spacer"></span>
                  <button class="btn sm" data-replay-mock="${m.id}">Xem lại</button>
                </div>`,
                )
                .join('')}
            </div>
          </div>`
        : ''
    }

    <div class="card" style="margin-bottom:16px">
      <h3>Luyện theo dạng bài (問題)</h3>
      <div class="muted" style="margin-bottom:8px">Ngôn ngữ & Đọc hiểu</div>
      <div class="row" style="margin-bottom:12px">
        ${docMondais
          .map(
            (m) =>
              `<button class="btn sm" data-pmondai="reading:${m.group_no}" data-ptitle="問題 ${m.group_no} · ${esc(m.group_kind)}">問題${m.group_no} · ${esc(m.group_kind)}</button>`,
          )
          .join('')}
      </div>
      ${
        listenMondais.length
          ? `<div class="muted" style="margin-bottom:8px">Nghe hiểu (聴解)</div>
             <div class="row">
               ${listenMondais
                 .map(
                   (m) =>
                     `<button class="btn sm" data-pmondai="listening:${m.group_no}" data-ptitle="聴解 問題 ${m.group_no} · ${esc(m.group_kind)}">聴解 問題${m.group_no} · ${esc(m.group_kind)}</button>`,
                 )
                 .join('')}
             </div>`
          : ''
      }
    </div>

    <div class="card paper-list">
      <h3>Danh sách đề thi</h3>
      ${sessions.map(({ doc, audio, predicted }) => `
        <div class="paper-row">
          <div class="paper-icon">${icon(predicted ? 'star' : 'file')}</div>
          <div class="paper-label"><b>${esc(doc.label)}</b>
            <span>${doc.question_count} câu đọc và ngữ pháp${audio ? ' · ' + audio.question_count + ' câu nghe' : ''}</span>
          </div>
          <div class="row">
            <button class="btn sm" data-browse-ex="${esc(doc.id)}">Xem đề</button>
            ${audio ? `<button class="btn sm" data-browse-ex="${esc(audio.id)}">${icon('headphones')} Nghe</button>` : ''}
            <button class="btn sm primary" data-mock-base="${esc(doc.id)}" data-label="${esc(doc.label)}">Thi thử</button>
          </div>
        </div>`).join('')}
    </div>
  `;

  root.querySelectorAll<HTMLElement>('[data-level]').forEach(btn => {
    btn.onclick = () => {
      store.selectLevel(btn.dataset.level!);
      void renderExam(root);
    };
  });
  root.querySelector('#hub-wrong')?.addEventListener('click', () => {
    viewMode = 'wrong';
    void renderExam(root);
  });
  root.querySelector('#hub-star')?.addEventListener('click', () => {
    viewMode = 'starred';
    void renderExam(root);
  });
  root.querySelector('#hub-draw')?.addEventListener('click', () => {
    viewMode = 'draw';
    void renderExam(root);
  });
  root.querySelector('#hub-mock-go')?.addEventListener('click', () => {
    const sel = root.querySelector<HTMLSelectElement>('#hub-mock-exam');
    const id = sel?.value;
    const lbl = sel?.selectedOptions[0]?.textContent || id || '';
    if (id) void openCombinedExamMock(root, packId, id, lbl);
  });
  root.querySelector('#hub-search-go')?.addEventListener('click', () => {
    const q = root.querySelector<HTMLInputElement>('#hub-search-q')?.value.trim() || '';
    if (!q) {
      showToast('Nhập từ khóa cần tìm');
      return;
    }
    void startPractice(root, packId, `Tìm: "${q}"`, 'search', '', q, false);
  });

  root.querySelectorAll<HTMLElement>('[data-pstart]').forEach((b) => {
    b.addEventListener('click', () => {
      void startPractice(root, packId, b.dataset.ptitle || 'Luyện từng câu', b.dataset.pstart!);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-pmondai]').forEach((b) => {
    b.addEventListener('click', () => {
      void startPractice(root, packId, b.dataset.ptitle || 'Luyện theo dạng', 'mondai', b.dataset.pmondai!);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-mock-base]').forEach((b) => {
    b.addEventListener('click', () => {
      void openCombinedExamMock(root, packId, b.dataset.mockBase!, b.dataset.label || b.dataset.mockBase!);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-browse-ex]').forEach((b) => {
    b.addEventListener('click', async () => {
      browsePaper = await api.getExamPaper(packId, b.dataset.browseEx!);
      browseSecKey = browsePaper.sections[0]?.key || '';
      browsePicks = {};
      viewMode = 'browse';
      void renderExam(root);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-replay-mock]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = Number(b.dataset.replayMock);
      const item = mockHistory.find((m) => m.id === id);
      if (!item) return;
      const cfg = item.config as { picks_meta?: Array<{ exam_id: string; group_no: number }>; base_id?: string };
      if (cfg?.picks_meta?.length) {
        reviewPaper = await api.buildCustomExam(packId, item.title, cfg.picks_meta);
      } else {
        const id = item.mode === 'nghe' && ids.has(item.exam_id + '-listen') ? item.exam_id + '-listen' : item.exam_id;
        reviewPaper = await api.getExamPaper(packId, id);
      }
      if (item.mode === 'full') {
        if (!cfg?.picks_meta?.length && ids.has(item.exam_id + '-listen')) {
          const listening = await api.getExamPaper(packId, item.exam_id + '-listen');
          reviewPaper = buildCombinedFullPaper(reviewPaper, listening, item.title)!;
        }
      } else {
        reviewPaper.sections = reviewPaper.sections.filter(s => (s.key === 'choukai') === (item.mode === 'nghe'));
      }
      canContinueListening = false;
      reviewPicks = item.picks || {};
      reviewWrongOnly = false;
      viewMode = 'mock_review';
      void renderExam(root);
    });
  });
}

async function renderPracticeView(root: HTMLElement, packId: string, bcp47: string): Promise<void> {
  if (practiceItems.length === 0) {
    practiceItems = await api.drawPracticeQuestions(packId, { level: store.examLevel,
      scope: practiceScope,
      filterValue: practiceFilterVal,
      search: practiceSearch,
      onlyUnanswered: practiceOnlyUnanswered,
      limit: 150,
    });
    practiceIdx = 0;
  }

  const item = practiceItems[practiceIdx];
  const shownAt = performance.now();

  root.innerHTML = `
    <div class="page-header">
      <div>
        <div class="row" style="margin-bottom:4px">
          <button class="btn sm" id="pr-back">← Trang chủ Luyện đề</button>
          <span class="badge">${esc(practiceTitle)}</span>
        </div>
        <h1 class="page-title">${item ? `${esc(item.exam_label)} · 問題 ${item.question.group_no}` : esc(practiceTitle)}</h1>
        <div class="muted">
          ${item ? `Câu ${practiceIdx + 1}/${practiceItems.length} · ${esc(item.group_kind)} · Phiên này: đã làm ${practiceSession.done} · đúng ${practiceSession.correct}` : 'Không có câu nào khớp'}
        </div>
      </div>
      <div class="row">
        <label class="row" style="font-size:13px"><input type="checkbox" id="pr-unans" ${practiceOnlyUnanswered ? 'checked' : ''}/> Chỉ câu chưa làm</label>
        <button class="btn sm" id="pr-redraw">🎲 Đổi bộ câu</button>
      </div>
    </div>

    <div id="pr-body">
      ${
        !item
          ? `<div class="card">Chưa có câu hỏi nào trong mục này. Hãy bỏ lọc "Chỉ câu chưa làm" hoặc quay lại Trang chủ Luyện đề.</div>`
          : `<div class="card" style="margin-bottom:12px">
              <div class="row" style="margin-bottom:8px">
                <b>問題 ${item.question.group_no} · ${esc(item.group_kind)}</b>
                <span class="muted">${esc(item.group_kind_native)}</span>
                ${
                  item.intro_audio
                    ? `<button class="btn sm" data-audio-play="${esc(item.intro_audio)}" data-audio-target="pr-intro-audio">🔊 Nghe hướng dẫn Mondai</button>
                       <audio class="exam-audio" id="pr-intro-audio" controls preload="none" style="display:none;height:32px"></audio>`
                    : ''
                }
              </div>
              <div class="muted" style="margin-bottom:10px">${renderSafeExamHtml(item.instruction)}</div>
              ${renderPassagesAndQuestionsHtml(
                [item.question],
                {
                  examId: item.exam_id,
                  sectionKey: item.question.section_key,
                  groupNo: item.question.group_no,
                  examKind: item.exam_kind,
                  revealAnswer: practicePicks.has(item.question.id),
                  hideUnprintedListeningText: true,
                  audioSpeed,
                  starred: item.starred,
                  isWrong: item.is_wrong,
                  showStarBtn: true,
                  showRetryBtn: true,
                  showUnderstoodBtn: true,
                  showUnlockScriptBtn: true,
                  scriptUnlocked: practiceUnlockedScript.has(item.question.id),
                },
                { [item.question.id]: practicePicks.get(item.question.id) },
                practicePicks.has(item.question.id),
              )}
              <div class="row" style="margin-top:12px">
                <button class="btn" id="pr-prev" ${practiceIdx <= 0 ? 'disabled' : ''}>‹ Câu trước</button>
                <span class="spacer"></span>
                <button class="btn primary" id="pr-next">${practiceIdx + 1 < practiceItems.length ? 'Câu tiếp ›' : 'Nạp thêm câu ›'}</button>
              </div>
            </div>`
      }
    </div>
  `;

  root.querySelector('#pr-back')?.addEventListener('click', () => {
    cleanupExamTimersAndAudio();
    viewMode = 'hub';
    void renderExam(root);
  });
  root.querySelector<HTMLInputElement>('#pr-unans')?.addEventListener('change', (e) => {
    practiceOnlyUnanswered = (e.target as HTMLInputElement).checked;
    resetPractice();
    void renderExam(root);
  });
  root.querySelector('#pr-redraw')?.addEventListener('click', () => {
    resetPractice();
    void renderExam(root);
  });

  if (!item) return;

  hydrateMediaAssets(root, packId, bcp47, () => audioSpeed);

  root.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (practicePicks.has(item.question.id)) return;
      const pick = Number(btn.dataset.pick);
      const ok = pick === item.question.answer_index;
      activity({exam:1,[ok?'self':'wrong']:1},packId+':exam:'+item.question.id);
      practicePicks.set(item.question.id, pick);
      practiceSession.done += 1;
      if (ok) practiceSession.correct += 1;
      item.is_wrong = !ok;
      await api.recordAttempt(packId, {
        examId: item.exam_id,
        sectionKey: item.question.section_key,
        groupNo: item.question.group_no,
        questionId: item.question.id,
        selectedIndex: pick,
        isCorrect: ok,
        elapsedMs: Math.round(performance.now()-shownAt),
      });
      if (ok && practiceScope === 'wrong') {
        showToast('✔ Đúng — đã bỏ khỏi danh sách câu sai');
      }
      void renderExam(root);
    });
  });

  root.querySelector('[data-unlock-script]')?.addEventListener('click', () => {
    practiceUnlockedScript.add(item.question.id);
    void renderExam(root);
  });
  root.querySelector('[data-retry-q]')?.addEventListener('click', () => {
    practicePicks.delete(item.question.id);
    void renderExam(root);
  });
  root.querySelector('[data-star-q]')?.addEventListener('click', async () => {
    item.starred = await api.toggleQuestionStar(packId, {
      examId: item.exam_id,
      sectionKey: item.question.section_key,
      groupNo: item.question.group_no,
      questionId: item.question.id,
    });
    void renderExam(root);
  });
  root.querySelector('[data-understood-q]')?.addEventListener('click', async () => {
    await api.markQuestionUnderstood(packId, item.question.id);
    item.is_wrong = false;
    showToast('Đã bỏ khỏi danh sách câu sai');
    void renderExam(root);
  });
  root.querySelector('#pr-prev')?.addEventListener('click', () => {
    if (practiceIdx > 0) {
      practiceIdx -= 1;
      void renderExam(root);
    }
  });
  root.querySelector('#pr-next')?.addEventListener('click', () => {
    if (practiceIdx + 1 < practiceItems.length) {
      practiceIdx += 1;
    } else {
      resetPractice();
    }
    window.scrollTo(0, 0);
    void renderExam(root);
  });
}

async function renderDrawView(root: HTMLElement, packId: string): Promise<void> {
  if (!allGroupMetaCache.length) {
    allGroupMetaCache = await api.listExamGroupsMeta(packId, store.examLevel);
  }
  if (!drawnGroups.length && allGroupMetaCache.length) {
    drawnGroups = drawMondaiAssignments(allGroupMetaCache, drawOpts);
  }

  root.innerHTML = `
    <div class="page-header">
      <div>
        <button class="btn sm" id="dr-back" style="margin-bottom:4px">← Trang chủ Luyện đề</button>
        <h1 class="page-title">Bốc đề ngẫu nhiên · ${esc(store.examLevel)}</h1>
        <div class="muted">Mỗi Mondai bốc từ 1 đề thi thật khác nhau — bấm ↻ để bốc lại riêng từng phần trước khi làm bài</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="row">
        <label class="row" style="gap:6px">Năm từ <input class="input" type="number" id="dr-from" value="${drawOpts.fromYear}" min="2010" max="2026" style="width:85px" /></label>
        <label class="row" style="gap:6px">đến <input class="input" type="number" id="dr-to" value="${drawOpts.toYear}" min="2010" max="2026" style="width:85px" /></label>
        <label class="row" style="gap:5px"><input type="checkbox" id="dr-new" ${drawOpts.preferNew ? 'checked' : ''}/> Ưu tiên Mondai chưa làm</label>
        <label class="row" style="gap:5px"><input type="checkbox" id="dr-uniq" ${drawOpts.uniqueExam ? 'checked' : ''}/> Hạn chế trùng kỳ</label>
        <label class="row" style="gap:5px"><input type="checkbox" id="dr-listen" ${drawOpts.includeListening ? 'checked' : ''}/> Gồm phần Nghe</label>
        <span class="spacer"></span>
        <button class="btn primary" id="dr-roll">🎲 Bốc đề mới</button>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap" style="margin-bottom:14px">
        <table>
          <thead><tr><th>Phần</th><th>問題</th><th>Dạng bài</th><th>Lấy từ kỳ</th><th>Số câu</th><th>Bốc lại</th></tr></thead>
          <tbody>
            ${
              drawnGroups.length === 0
                ? `<tr><td colspan="6" class="muted">Không có Mondai phù hợp khoảng năm này.</td></tr>`
                : drawnGroups
                    .map(
                      (g, i) => `
                    <tr>
                      <td>${g.kind === 'listening' ? '聴解 (Nghe)' : '言語知識・読解'}</td>
                      <td><b>問題 ${g.group_no}</b></td>
                      <td>${esc(g.group_kind)} <span class="muted">${esc(g.group_kind_native)}</span></td>
                      <td>${esc(g.exam_label)}</td>
                      <td>${g.question_count}</td>
                      <td><button class="btn sm" data-reroll="${i}">↻</button></td>
                    </tr>`,
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
      <div class="row">
        <button class="btn primary" id="dr-start" ${drawnGroups.length === 0 ? 'disabled' : ''}>▶ Bắt đầu làm bộ đề này</button>
      </div>
    </div>
  `;

  root.querySelector('#dr-back')?.addEventListener('click', () => {
    viewMode = 'hub';
    void renderExam(root);
  });
  const syncOpts = () => {
    drawOpts = {
      fromYear: Number(root.querySelector<HTMLInputElement>('#dr-from')?.value || 2010),
      toYear: Number(root.querySelector<HTMLInputElement>('#dr-to')?.value || 2026),
      preferNew: Boolean(root.querySelector<HTMLInputElement>('#dr-new')?.checked),
      uniqueExam: Boolean(root.querySelector<HTMLInputElement>('#dr-uniq')?.checked),
      includeListening: Boolean(root.querySelector<HTMLInputElement>('#dr-listen')?.checked),
    };
  };
  root.querySelector('#dr-roll')?.addEventListener('click', () => {
    syncOpts();
    drawnGroups = drawMondaiAssignments(allGroupMetaCache, drawOpts);
    void renderExam(root);
  });
  root.querySelectorAll<HTMLElement>('[data-reroll]').forEach((b) => {
    b.addEventListener('click', () => {
      syncOpts();
      const idx = Number(b.dataset.reroll);
      const next = rerollMondaiAssignment(drawnGroups, idx, allGroupMetaCache, drawOpts);
      if (next) drawnGroups[idx] = next;
      else showToast('Không có kỳ khác phù hợp trong bộ lọc hiện tại');
      void renderExam(root);
    });
  });
  root.querySelector('#dr-start')?.addEventListener('click', async () => {
    if (!drawnGroups.length) return;
    activeMockPaper = await api.buildCustomExam(
      packId,
      `Đề bốc ngẫu nhiên ${store.examLevel}`,
      drawnGroups.map((g) => ({ exam_id: g.exam_id, group_no: g.group_no })),
    );
    docSubmittedSec = null;
    mockDocPicks = {};
    mockListenPicks = {};
    mockElapsedSec = 0;
    viewMode = 'mock_overview';
    void renderExam(root);
  });
}

async function renderMockOverview(root: HTMLElement, packId: string): Promise<void> {
  cleanupExamTimersAndAudio();
  if (!activeMockPaper) {
    viewMode = 'hub';
    void renderExam(root);
    return;
  }
  const docSecs = activeMockPaper.sections.filter((s) => s.key !== 'choukai');
  const listenSecs = activeMockPaper.sections.filter((s) => s.key === 'choukai');
  const docQCount = docSecs.reduce((a, s) => a + s.groups.reduce((b, g) => b + g.questions.length, 0), 0);
  const listenQCount = listenSecs.reduce((a, s) => a + s.groups.reduce((b, g) => b + g.questions.length, 0), 0);
  const history = await api.listMockResults(packId, 20);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <button class="btn sm" id="mo-back" style="margin-bottom:4px">← Quay lại</button>
        <h1 class="page-title">✍️ ${esc(activeMockPaper.label)}</h1>
        <div class="muted">Làm bài thi thử nghiêm túc — ẩn toàn bộ đáp án & dịch cho tới khi nộp bài</div>
      </div>
    </div>

    <div class="grid-cards">
      ${
        docQCount > 0
          ? `<div class="card">
              <h3>Phần 1 · 言語知識・読解</h3>
              <div class="muted" style="margin-bottom:10px">${docQCount} câu · ${docSecs.reduce((a, s) => a + s.groups.length, 0)} Mondai · ${activeMockPaper.level === 'N1' ? 110 : 105} phút</div>
              <button class="btn primary" id="mo-start-doc">▶ Bắt đầu làm Phần 1</button>
            </div>`
          : ''
      }
      ${
        listenQCount > 0
          ? `<div class="card">
              <h3>Phần 2 · 聴解 (Nghe hiểu)</h3>
              <div class="muted" style="margin-bottom:10px">${listenQCount} câu · Phát nối liên tục như thi thật · ${activeMockPaper.level === 'N1' ? 60 : 50} phút</div>
              <button class="btn primary" id="mo-start-listen">🎧 Bắt đầu thi Phần Nghe</button>
            </div>`
          : ''
      }
    </div>

    ${
      history.length > 0
        ? `<div class="card">
            <h3>Lịch sử thi thử gần đây</h3>
            ${history
              .slice(0, 8)
              .map(
                (r) => `
              <div class="row" style="padding:6px 0;border-bottom:1px solid var(--border)">
                <b>${esc(r.title || r.exam_id)}</b>
                <span class="badge">${esc(r.mode)}</span>
                <span class="muted">${r.total_score}/${r.max_score} ${r.mode === 'full' ? 'điểm' : 'câu'}</span>
                <span class="muted">${new Date(r.created_at).toLocaleString('vi-VN')}</span>
              </div>`,
              )
              .join('')}
          </div>`
        : ''
    }
  `;

  root.querySelector('#mo-back')?.addEventListener('click', () => {
    viewMode = 'hub';
    void renderExam(root);
  });
  root.querySelector('#mo-start-doc')?.addEventListener('click', () => {
    mockElapsedSec = 0;
    mockShowSheet = false;
    viewMode = 'mock_doc';
    void renderExam(root);
  });
  root.querySelector('#mo-start-listen')?.addEventListener('click', () => {
    mockElapsedSec = 0;
    listenTrackIdx = 0;
    viewMode = 'mock_listen';
    void renderExam(root);
  });
}

async function renderMockDocView(root: HTMLElement, packId: string, bcp47: string): Promise<void> {
  if (!activeMockPaper) {
    viewMode = 'hub';
    void renderExam(root);
    return;
  }
  const docSecs = activeMockPaper.sections.filter((s) => s.key !== 'choukai');
  const allDocQs = docSecs.flatMap((s) => s.groups.flatMap((g) => g.questions));
  const totalGroups = docSecs.reduce((a, s) => a + s.groups.length, 0);
  const n1 = activeMockPaper.level === 'N1';
  const fullLimitSec = totalGroups >= (n1 ? 13 : 14) ? (n1 ? 6600 : 6300) : 0;

  const updateClockText = (el: HTMLElement | null) => {
    if (!el) return;
    if (fullLimitSec > 0) {
      const left = Math.max(0, fullLimitSec - mockElapsedSec);
      el.textContent = `⏱ ${formatDurationMmSs(left)}`;
    } else {
      el.textContent = `⏱ ${formatDurationMmSs(mockElapsedSec)}`;
    }
  };

  if (mockTimerHandle === null) {
    checkpoint=performance.now();
    if(mockElapsedSec===0)mockSpent.clear();
    mockTimerHandle = window.setInterval(() => {
      mockElapsedSec += 1;
      updateClockText(root.querySelector('#md-clock'));
      if (fullLimitSec > 0 && mockElapsedSec === fullLimitSec) {
        showToast('Đã hết thời gian làm bài!');
      }
    }, 1000);
  }

  const doneCount = allDocQs.filter((q) => mockDocPicks[q.id] != null).length;

  root.innerHTML = `
    <div class="card sticky-mock-bar" style="margin-bottom:14px">
      <div class="row">
        <button class="btn sm" id="md-back">← Bộ đề</button>
        <b id="md-clock"></b>
        <span class="badge" id="md-count">Đã chọn ${doneCount}/${allDocQs.length}</span>
        <span class="spacer"></span>
        <button class="btn sm" id="md-sheet-btn">📋 Phiếu (${allDocQs.length})</button>
        <button class="btn primary sm" id="md-submit">Nộp bài</button>
      </div>
      ${
        mockShowSheet
          ? `<div class="sheet-grid" style="margin-top:10px">
              ${allDocQs
                .map(
                  (q, idx) =>
                    `<button type="button" class="btn sm ${mockDocPicks[q.id] != null ? 'primary' : ''}" data-jump-q="${esc(q.id)}">${idx + 1}</button>`,
                )
                .join('')}
            </div>`
          : ''
      }
    </div>

    ${docSecs
      .map(
        (sec) => `
      <div class="card" style="margin-bottom:16px">
        <h3>${esc(sec.label)} <span class="muted">${esc(sec.label_vi)}</span></h3>
        ${sec.groups
          .map(
            (grp) => `
          <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">
            <div style="font-weight:700">問題 ${grp.group_no}: ${esc(grp.kind)} <span class="muted">${esc(grp.kind_native)}</span></div>
            <div class="muted" style="margin-bottom:10px">${renderSafeExamHtml(grp.instruction)}</div>
            ${renderPassagesAndQuestionsHtml(
              grp.questions,
              {
                examId: activeMockPaper!.id,
                sectionKey: sec.key,
                groupNo: grp.group_no,
                examKind: 'reading_grammar',
                revealAnswer: false,
                hideUnprintedListeningText: false,
                audioSpeed,
                allowPickAfterReveal: true,
              },
              mockDocPicks,
              false,
            )}
          </div>`,
          )
          .join('')}
      </div>`,
      )
      .join('')}
  `;

  updateClockText(root.querySelector('#md-clock'));
  hydrateMediaAssets(root, packId, bcp47, () => audioSpeed);

  root.querySelector('#md-back')?.addEventListener('click', () => {
    cleanupExamTimersAndAudio();
    viewMode = 'mock_overview';
    void renderExam(root);
  });
  root.querySelector('#md-sheet-btn')?.addEventListener('click', () => {
    mockShowSheet = !mockShowSheet;
    void renderExam(root);
  });
  root.querySelectorAll<HTMLElement>('[data-jump-q]').forEach((b) => {
    b.addEventListener('click', () => {
      document.getElementById(`qcard-${b.dataset.jumpQ!}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });

  root.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid!;
      const pick = Number(btn.dataset.pick);
      activity({exam:1},packId+':exam:'+qid);
      rememberChoiceTime(qid);
      mockDocPicks[qid] = pick;
      const card = btn.closest('[data-q]');
      card?.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((b) => {
        b.classList.toggle('selected', Number(b.dataset.pick) === pick);
      });
      const cnt = allDocQs.filter((q) => mockDocPicks[q.id] != null).length;
      const badge = root.querySelector('#md-count');
      if (badge) badge.textContent = `Đã chọn ${cnt}/${allDocQs.length}`;
    });
  });

  root.querySelector('#md-submit')?.addEventListener('click', async () => {
    const docOnlyPaper: ExamPaper = { ...activeMockPaper!, sections: docSecs };
    const summary = scoreExamPaper(docOnlyPaper, mockDocPicks);
    if (summary.blank > 0 && !window.confirm(`Còn ${summary.blank} câu chưa chọn. Vẫn nộp bài?`)) {
      return;
    }
    const elapsed = mockElapsedSec;
    cleanupExamTimersAndAudio();

    for (const sec of docSecs) {
      for (const grp of sec.groups) {
        for (const q of grp.questions) {
          const p = mockDocPicks[q.id];
          if (p != null) {
            await api.recordAttempt(packId, {
              examId: drawnGroups.find(g => g.kind !== 'listening' && g.group_no === grp.group_no)?.exam_id || activeMockPaper!.id,
              sectionKey: sec.key,
              groupNo: grp.group_no,
              questionId: q.id,
              selectedIndex: p,
              isCorrect: p === q.answer_index,
              elapsedMs: mockSpent.get(q.id) || 0,
            });
          }
        }
      }
    }

    await api.saveMockResult(packId, {
      examId: activeMockPaper!.id,
      title: `${activeMockPaper!.label} · Đọc & Ngữ pháp`,
      mode: 'doc',
      totalScore: summary.ok,
      maxScore: summary.max,
      passed: false,
      sectionScores: {
        lang: summary.scaled.lang ?? 0,
        read: summary.scaled.read ?? 0,
      },
      picks: mockDocPicks,
      config: { level: store.examLevel, picks_meta: drawnGroups.map(g => ({ exam_id: g.exam_id, group_no: g.group_no })) },
      durationSec: elapsed,
    });

    activity(mockActivity([summary.scaled.lang,summary.scaled.read]),packId+':doc:'+activeMockPaper!.id);
    docSubmittedSec = elapsed;
    canContinueListening = activeMockPaper!.sections.some(s => s.key === 'choukai');
    reviewPaper = docOnlyPaper;
    reviewPicks = { ...mockDocPicks };
    reviewWrongOnly = false;
    viewMode = 'mock_review';
    void renderExam(root);
  });
}

async function renderMockListenView(root: HTMLElement, packId: string, bcp47: string): Promise<void> {
  if (!activeMockPaper) {
    viewMode = 'hub';
    void renderExam(root);
    return;
  }
  const listenSecs = activeMockPaper.sections.filter((s) => s.key === 'choukai');
  const listenPaper: ExamPaper = { ...activeMockPaper, sections: listenSecs };

  interface TrackItem {
    rel: string;
    label: string;
    qids: string[];
  }
  const tracks: TrackItem[] = [];
  for (const sec of listenSecs) {
    for (const grp of sec.groups) {
      if (grp.intro_audio) {
        tracks.push({ rel: grp.intro_audio, label: `問題 ${grp.group_no} 説明`, qids: [] });
      }
      const seenRel = new Map<string, TrackItem>();
      for (const q of grp.questions) {
        if (!q.audio_ref) continue;
        const ex = seenRel.get(q.audio_ref);
        if (ex) ex.qids.push(q.id);
        else {
          const t: TrackItem = { rel: q.audio_ref, label: q.audio_ref.startsWith('audio/n1/') ? `問題 ${grp.group_no}` : `問題 ${grp.group_no} · Câu ${q.q_no}`, qids: [q.id] };
          seenRel.set(q.audio_ref, t);
          tracks.push(t);
        }
      }
    }
  }

  if (mockTimerHandle === null) {
    checkpoint=performance.now();
    if(mockElapsedSec===0)mockSpent.clear();
    mockTimerHandle = window.setInterval(() => {
      mockElapsedSec += 1;
      const el = root.querySelector('#ml-clock');
      if (el) el.textContent = `⏱ ${formatDurationMmSs(mockElapsedSec)}`;
    }, 1000);
  }

  const curTrack = tracks[listenTrackIdx];
  const totalQs = listenSecs.reduce((a, s) => a + s.groups.reduce((b, g) => b + g.questions.length, 0), 0);
  const doneCount = listenSecs.reduce(
    (a, s) => a + s.groups.reduce((b, g) => b + g.questions.filter((q) => mockListenPicks[q.id] != null).length, 0),
    0,
  );

  root.innerHTML = `
    <div class="card sticky-mock-bar" style="margin-bottom:14px">
      <div class="row" style="margin-bottom:8px">
        <button class="btn sm" id="ml-back">← Bộ đề</button>
        <b id="ml-clock">⏱ ${formatDurationMmSs(mockElapsedSec)}</b>
        <span class="badge" id="ml-count">Đã chọn ${doneCount}/${totalQs}</span>
        <span class="spacer"></span>
        <button class="btn primary sm" id="ml-submit">Nộp bài</button>
      </div>
      <div class="row">
        <button class="btn sm primary" id="ml-play">${listenPlaying ? '⏸ Tạm dừng' : '▶ Phát nối tiếp thi thật'}</button>
        <button class="btn sm" id="ml-next-track" ${listenTrackIdx + 1 >= tracks.length ? 'disabled' : ''}>⏭ Track tiếp</button>
        <span class="muted" id="ml-track-lbl">${curTrack ? `Đang chọn (${listenTrackIdx + 1}/${tracks.length}): ${esc(curTrack.label)}` : 'Không có track audio'}</span>
      </div>
    </div>

    ${listenSecs
      .map((sec) =>
        sec.groups
          .map(
            (grp) => `
          <div class="card" style="margin-bottom:14px">
            <h3>問題 ${grp.group_no}: ${esc(grp.kind)} <span class="muted">${esc(grp.kind_native)}</span></h3>
            <div style="display:grid;gap:10px">
              ${grp.questions
                .map((q) => {
                  const printed = isListeningPrintedOptions(grp.group_no, q.q_no);
                  const sharedImg = printed ? getSharedOptionImg(q.options) : null;
                  const isNow = Boolean(curTrack?.qids.includes(q.id));
                  const picked = mockListenPicks[q.id];
                  const opts = q.options.length ? q.options : [1, 2, 3, 4].map((n) => ({ text: '', meaning: '', reason: '' }));
                  return `
                    <div class="card ${isNow ? 'now-playing-q' : ''}" style="box-shadow:none;background:var(--surface-2)" data-lq="${esc(q.id)}">
                      <div style="font-weight:700;margin-bottom:6px">Câu ${esc(q.q_no)} ${isNow ? '<span class="badge" style="background:var(--accent-soft);color:var(--accent)">▶ Đang phát</span>' : ''}</div>
                      ${sharedImg ? `<div class="q-diagram"><img class="exam-img" data-asset-img="${esc(sharedImg)}" alt="Hình câu ${esc(q.q_no)}" /></div>` : ''}
                      <div class="row" style="gap:8px">
                        ${opts
                          .map((op, idx) => {
                            const no = idx + 1;
                            const showTxt = printed && op.text && !PLACEHOLDER_OPTION_TEXT.test(op.text);
                            return `
                              <button class="btn sm ${picked === no ? 'primary' : ''}" data-lpick="${no}" data-lqid="${esc(q.id)}">
                                ${no}${showTxt ? `. ${renderSafeExamHtml(op.text)}` : ''}
                              </button>`;
                          })
                          .join('')}
                      </div>
                    </div>`;
                })
                .join('')}
            </div>
          </div>`,
          )
          .join(''),
      )
      .join('')}
  `;

  hydrateMediaAssets(root, packId, bcp47, () => audioSpeed);

  const playTrack = async (idx: number) => {
    if (idx < 0 || idx >= tracks.length) {
      listenPlaying = false;
      showToast('Đã phát hết toàn bộ bài nghe! Hãy kiểm tra phiếu và bấm Nộp bài.');
      return;
    }
    listenTrackIdx = idx;
    const t = tracks[idx];
    const lbl = root.querySelector('#ml-track-lbl');
    if (lbl) lbl.textContent = `Đang phát (${idx + 1}/${tracks.length}): ${t.label}`;
    root.querySelectorAll<HTMLElement>('[data-lq]').forEach((el) => {
      el.classList.toggle('now-playing-q', t.qids.includes(el.dataset.lq!));
    });

    try {
      const url = await api.loadPackAssetUrl(packId, t.rel);
      if (!root.isConnected || viewMode !== 'mock_listen') return;
      if (!listenAudio) listenAudio = new Audio();
      listenAudio.src = url;
      listenAudio.playbackRate = 1.0;
      listenAudio.onended = () => {
        if (listenPlaying) void playTrack(idx + 1);
      };
      listenPlaying = true;
      const playBtn = root.querySelector('#ml-play');
      if (playBtn) playBtn.textContent = '⏸ Tạm dừng';
      await listenAudio.play();
    } catch (err) {
      showToast(`Lỗi phát audio track: ${String(err)}`);
    }
  };

  root.querySelector('#ml-back')?.addEventListener('click', () => {
    cleanupExamTimersAndAudio();
    viewMode = 'mock_overview';
    void renderExam(root);
  });
  root.querySelector('#ml-play')?.addEventListener('click', () => {
    if (listenPlaying && listenAudio) {
      listenPlaying = false;
      listenAudio.pause();
      const playBtn = root.querySelector('#ml-play');
      if (playBtn) playBtn.textContent = '▶ Tiếp tục phát';
    } else if (listenAudio && listenAudio.src && listenAudio.paused && !listenAudio.ended) {
      listenPlaying = true;
      void listenAudio.play();
      const playBtn = root.querySelector('#ml-play');
      if (playBtn) playBtn.textContent = '⏸ Tạm dừng';
    } else {
      void playTrack(listenTrackIdx);
    }
  });
  root.querySelector('#ml-next-track')?.addEventListener('click', () => {
    if (listenTrackIdx + 1 < tracks.length) void playTrack(listenTrackIdx + 1);
  });

  root.querySelectorAll<HTMLButtonElement>('[data-lpick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.lqid!;
      const pick = Number(btn.dataset.lpick);
      activity({exam:1},packId+':exam:'+qid);
      rememberChoiceTime(qid);
      mockListenPicks[qid] = pick;
      const box = btn.closest('[data-lq]');
      box?.querySelectorAll<HTMLButtonElement>('[data-lpick]').forEach((b) => {
        b.classList.toggle('primary', Number(b.dataset.lpick) === pick);
      });
      const cnt = listenSecs.reduce(
        (a, s) => a + s.groups.reduce((b, g) => b + g.questions.filter((q) => mockListenPicks[q.id] != null).length, 0),
        0,
      );
      const badge = root.querySelector('#ml-count');
      if (badge) badge.textContent = `Đã chọn ${cnt}/${totalQs}`;
    });
  });

  root.querySelector('#ml-submit')?.addEventListener('click', async () => {
    const summary = scoreExamPaper(listenPaper, mockListenPicks);
    if (summary.blank > 0 && !window.confirm(`Còn ${summary.blank} câu chưa chọn. Vẫn nộp bài?`)) {
      return;
    }
    const elapsed = mockElapsedSec;
    cleanupExamTimersAndAudio();

    for (const sec of listenSecs) {
      for (const grp of sec.groups) {
        for (const q of grp.questions) {
          const p = mockListenPicks[q.id];
          if (p != null) {
            await api.recordAttempt(packId, {
              examId: drawnGroups.find(g => g.kind === 'listening' && g.group_no === grp.group_no)?.exam_id || listenPaper.id.replace(/(-listen)?$/, '-listen'),
              sectionKey: sec.key,
              groupNo: grp.group_no,
              questionId: q.id,
              selectedIndex: p,
              isCorrect: p === q.answer_index,
              elapsedMs: mockSpent.get(q.id) || 0,
            });
          }
        }
      }
    }

    const full = docSubmittedSec !== null && activeMockPaper?.sections.some(s => s.key !== 'choukai');
    reviewPaper = full ? activeMockPaper! : listenPaper;
    reviewPicks = full ? { ...mockDocPicks, ...mockListenPicks } : { ...mockListenPicks };
    const scaled = scoreExamPaper(reviewPaper, reviewPicks).scaled;
    canContinueListening = false;
    await api.saveMockResult(packId, {
      examId: listenPaper.id,
      title: full ? listenPaper.label : `${listenPaper.label} · Nghe hiểu`,
      mode: full ? 'full' : 'nghe',
      totalScore: full ? scaled.total ?? 0 : summary.ok,
      maxScore: full ? 180 : summary.max,
      passed: full ? !!scaled.passed : (summary.scaled.listen ?? 0) >= 19,
      sectionScores: { lang: scaled.lang ?? 0, read: scaled.read ?? 0, listen: scaled.listen ?? 0 },
      picks: reviewPicks,
      config: { level: store.examLevel, picks_meta: drawnGroups.map(g => ({ exam_id: g.exam_id, group_no: g.group_no })) },
      durationSec: elapsed + (docSubmittedSec ?? 0),
    });
    activity(mockActivity([scaled.listen],!!(full&&scaled.passed)),packId+':listen:'+listenPaper.id);
    reviewWrongOnly = false;
    viewMode = 'mock_review';
    void renderExam(root);
  });
}

async function renderMockReviewView(root: HTMLElement, packId: string, bcp47: string): Promise<void> {
  if (!reviewPaper) {
    viewMode = 'hub';
    void renderExam(root);
    return;
  }
  const summary = scoreExamPaper(reviewPaper, reviewPicks);

  root.innerHTML = `
    <div class="page-header">
      <div>
        <button class="btn sm" id="rv-back" style="margin-bottom:4px">← Trang chủ Luyện đề</button>
        <h1 class="page-title">Kết quả · ${esc(reviewPaper.label)}</h1>
        <div class="muted">Đúng ${summary.ok}/${summary.max} câu · Bỏ trống ${summary.blank} câu</div>
      </div>
      <div class="row">
        ${canContinueListening ? '<button class="btn primary" id="rv-listen">Làm tiếp phần nghe</button>' : ''}
        <button class="btn sm ${!reviewWrongOnly ? 'primary' : ''}" id="rv-all">Xem lại tất cả</button>
        <button class="btn sm ${reviewWrongOnly ? 'primary' : ''}" id="rv-wrong">Chỉ câu sai</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="row" style="margin-bottom:10px">
        ${summary.scaled.lang !== null ? `<span class="badge">言語知識: <b>${summary.scaled.lang}/60</b> (${summary.bands.lang[0]}/${summary.bands.lang[1]})</span>` : ''}
        ${summary.scaled.read !== null ? `<span class="badge">読解: <b>${summary.scaled.read}/60</b> (${summary.bands.read[0]}/${summary.bands.read[1]})</span>` : ''}
        ${summary.scaled.listen !== null ? `<span class="badge">聴解: <b>${summary.scaled.listen}/60</b> (${summary.bands.listen[0]}/${summary.bands.listen[1]})</span>` : ''}
        ${summary.scaled.total !== null ? `<span class="badge ${summary.scaled.passed ? 'known' : 'unknown'}">Tổng ước tính: <b>${summary.scaled.total}/${summary.scaled.listen === null ? 120 : 180}</b>${summary.scaled.passed === null ? '' : summary.scaled.passed ? ' · Đạt' : ' · Chưa đạt'}</span>` : ''}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px">
        ${summary.byMondai
          .map(
            (m) => `
          <div style="padding:8px;border-radius:8px;background:var(--surface-2)">
            <div style="font-size:12px"><b>問題 ${m.groupNo}</b> · ${m.ok}/${m.max}</div>
            <div style="height:6px;background:var(--border);border-radius:99px;margin-top:4px;overflow:hidden">
              <div style="height:100%;background:var(--accent);width:${m.max ? Math.round((100 * m.ok) / m.max) : 0}%"></div>
            </div>
          </div>`,
          )
          .join('')}
      </div>
    </div>

    ${reviewPaper.sections
      .map((sec) => {
        const grpHtml = sec.groups
          .map((grp) => {
            const qs = grp.questions.filter((q) => !reviewWrongOnly || reviewPicks[q.id] !== q.answer_index);
            if (!qs.length) return '';
            return `
              <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border)">
                <div style="font-weight:700;margin-bottom:8px">問題 ${grp.group_no}: ${esc(grp.kind)}</div>
                ${renderPassagesAndQuestionsHtml(
                  qs,
                  {
                    examId: reviewPaper!.id,
                    sectionKey: sec.key,
                    groupNo: grp.group_no,
                    examKind: sec.key === 'choukai' ? 'listening' : 'reading_grammar',
                    revealAnswer: true,
                    hideUnprintedListeningText: false,
                    audioSpeed,
                  },
                  reviewPicks,
                  true,
                )}
              </div>`;
          })
          .join('');
        if (!grpHtml) return '';
        return `<div class="card" style="margin-bottom:14px"><h3>${esc(sec.label)}</h3>${grpHtml}</div>`;
      })
      .join('')}
  `;

  hydrateMediaAssets(root, packId, bcp47, () => audioSpeed);

  root.querySelector('#rv-listen')?.addEventListener('click', () => {
    cleanupExamTimersAndAudio();
    mockElapsedSec = 0;
    listenTrackIdx = 0;
    viewMode = 'mock_listen';
    void renderExam(root);
  });
  root.querySelector('#rv-back')?.addEventListener('click', () => {
    viewMode = 'hub';
    void renderExam(root);
  });
  root.querySelector('#rv-all')?.addEventListener('click', () => {
    reviewWrongOnly = false;
    void renderExam(root);
  });
  root.querySelector('#rv-wrong')?.addEventListener('click', () => {
    reviewWrongOnly = true;
    void renderExam(root);
  });
}

async function renderWrongView(root: HTMLElement, packId: string, bcp47: string): Promise<void> {
  const wrongItems = await api.drawPracticeQuestions(packId, { level: store.examLevel, scope: 'wrong', limit: 300 });
  const docWrongs = wrongItems.filter((x) => x.exam_kind !== 'listening' && x.question.section_key !== 'choukai');
  const ngheWrongs = wrongItems.filter((x) => x.exam_kind === 'listening' || x.question.section_key === 'choukai');

  const activeList = wrongTab === 'doc' ? docWrongs : ngheWrongs;
  const secOptions = Array.from(
    new Set(activeList.map((x) => (wrongTab === 'nghe' ? `m${x.question.group_no}` : x.question.section_key))),
  );
  const filtered = activeList.filter((x) => {
    if (wrongSecFilter === 'all') return true;
    const key = wrongTab === 'nghe' ? `m${x.question.group_no}` : x.question.section_key;
    return key === wrongSecFilter;
  });

  root.innerHTML = `
    <div class="page-header">
      <div>
        <button class="btn sm" id="wr-back" style="margin-bottom:4px">← Trang chủ Luyện đề</button>
        <h1 class="page-title">❌ Câu đã sai</h1>
        <div class="muted">Làm đúng lại 1 lần hoặc bấm ✓ Đã hiểu sẽ tự xóa khỏi danh sách</div>
      </div>
      <div class="row">
        <button class="btn primary" id="wr-retry-all" ${filtered.length === 0 ? 'disabled' : ''}>🎯 Luyện lại ${filtered.length} câu này</button>
      </div>
    </div>

    <div class="row" style="margin-bottom:12px">
      <button class="btn ${wrongTab === 'doc' ? 'primary' : ''}" id="wr-tab-doc">Ngôn ngữ + Đọc hiểu (${docWrongs.length})</button>
      <button class="btn ${wrongTab === 'nghe' ? 'primary' : ''}" id="wr-tab-nghe">Nghe hiểu (${ngheWrongs.length})</button>
    </div>

    <div class="row" style="margin-bottom:12px;gap:6px">
      <button class="btn sm ${wrongSecFilter === 'all' ? 'primary' : ''}" data-wsf="all">Tất cả (${activeList.length})</button>
      ${secOptions.map((s) => `<button class="btn sm ${wrongSecFilter === s ? 'primary' : ''}" data-wsf="${esc(s)}">${esc(s)}</button>`).join('')}
    </div>

    <div style="display:grid;gap:10px">
      ${
        filtered.length === 0
          ? `<div class="card muted">Không có câu sai nào ở mục này.</div>`
          : filtered
              .map(
                (it) => `
              <details class="card">
                <summary class="row" style="cursor:pointer">
                  <b>${esc(it.exam_label)} · 問題 ${it.question.group_no} · Câu ${esc(it.question.q_no)}</b>
                  <span class="spacer"></span>
                  <span class="badge unknown">Đáp án: ${it.question.answer_index}</span>
                </summary>
                <div style="margin-top:10px">
                  ${renderSingleQuestionHtml(it.question, {
                    examId: it.exam_id,
                    sectionKey: it.question.section_key,
                    groupNo: it.question.group_no,
                    examKind: it.exam_kind,
                    picked: it.last_selected,
                    revealAnswer: true,
                    hideUnprintedListeningText: false,
                    audioSpeed,
                    isWrong: true,
                    showUnderstoodBtn: true,
                  })}
                </div>
              </details>`,
              )
              .join('')
      }
    </div>
  `;

  hydrateMediaAssets(root, packId, bcp47, () => audioSpeed);

  root.querySelector('#wr-back')?.addEventListener('click', () => {
    viewMode = 'hub';
    void renderExam(root);
  });
  root.querySelector('#wr-tab-doc')?.addEventListener('click', () => {
    wrongTab = 'doc';
    wrongSecFilter = 'all';
    void renderExam(root);
  });
  root.querySelector('#wr-tab-nghe')?.addEventListener('click', () => {
    wrongTab = 'nghe';
    wrongSecFilter = 'all';
    void renderExam(root);
  });
  root.querySelectorAll<HTMLElement>('[data-wsf]').forEach((b) => {
    b.addEventListener('click', () => {
      wrongSecFilter = b.dataset.wsf!;
      void renderExam(root);
    });
  });
  root.querySelector('#wr-retry-all')?.addEventListener('click', () => {
    practiceTitle = `Ôn lại câu sai (${wrongTab === 'doc' ? 'Đọc/Ngữ pháp' : 'Nghe'})`;
    practiceScope = 'wrong';
    practiceItems = filtered;
    practiceIdx = 0;
    practicePicks.clear();
    practiceUnlockedScript.clear();
    practiceSession = { done: 0, correct: 0 };
    viewMode = 'practice';
    void renderExam(root);
  });
  root.querySelectorAll<HTMLElement>('[data-understood-q]').forEach((b) => {
    b.addEventListener('click', async () => {
      await api.markQuestionUnderstood(packId, b.dataset.understoodQ!);
      showToast('Đã bỏ khỏi danh sách câu sai');
      void renderExam(root);
    });
  });
}

async function renderStarredView(root: HTMLElement, packId: string, bcp47: string): Promise<void> {
  const starItems = await api.drawPracticeQuestions(packId, { level: store.examLevel, scope: 'starred', limit: 300 });
  root.innerHTML = `
    <div class="page-header">
      <div>
        <button class="btn sm" id="st-back" style="margin-bottom:4px">← Trang chủ Luyện đề</button>
        <h1 class="page-title">⭐ Câu đã đánh dấu (${starItems.length})</h1>
      </div>
      <button class="btn primary" id="st-practice" ${starItems.length === 0 ? 'disabled' : ''}>🎯 Luyện các câu đã đánh dấu</button>
    </div>
    <div style="display:grid;gap:10px">
      ${
        starItems.length === 0
          ? `<div class="card muted">Chưa có câu nào được đánh dấu. Bấm ☆ Đánh dấu khi luyện từng câu để lưu vào đây.</div>`
          : starItems
              .map((it) =>
                renderSingleQuestionHtml(it.question, {
                  examId: it.exam_id,
                  sectionKey: it.question.section_key,
                  groupNo: it.question.group_no,
                  examKind: it.exam_kind,
                  picked: it.last_selected,
                  revealAnswer: true,
                  hideUnprintedListeningText: false,
                  audioSpeed,
                  starred: true,
                  showStarBtn: true,
                }),
              )
              .join('')
      }
    </div>
  `;

  hydrateMediaAssets(root, packId, bcp47, () => audioSpeed);
  root.querySelector('#st-back')?.addEventListener('click', () => {
    viewMode = 'hub';
    void renderExam(root);
  });
  root.querySelector('#st-practice')?.addEventListener('click', () => {
    practiceTitle = 'Luyện câu đã đánh dấu';
    practiceScope = 'starred';
    practiceItems = starItems;
    practiceIdx = 0;
    practicePicks.clear();
    practiceUnlockedScript.clear();
    practiceSession = { done: 0, correct: 0 };
    viewMode = 'practice';
    void renderExam(root);
  });
  root.querySelectorAll<HTMLElement>('[data-star-q]').forEach((b) => {
    b.addEventListener('click', async () => {
      await api.toggleQuestionStar(packId, {
        examId: b.dataset.exam!,
        sectionKey: b.dataset.sec!,
        groupNo: Number(b.dataset.grp),
        questionId: b.dataset.starQ!,
      });
      void renderExam(root);
    });
  });
}

async function renderBrowseExamView(root: HTMLElement, packId: string, bcp47: string): Promise<void> {
  if (!browsePaper) {
    viewMode = 'hub';
    void renderExam(root);
    return;
  }
  const activeSec = browsePaper.sections.find((s) => s.key === browseSecKey) || browsePaper.sections[0];
  if (activeSec) browseSecKey = activeSec.key;

  root.innerHTML = `
    <div class="page-header">
      <div>
        <button class="btn sm" id="br-back" style="margin-bottom:4px">← Trang chủ Luyện đề</button>
        <h1 class="page-title">${esc(browsePaper.label)}</h1>
      </div>
      <div class="row">
        <button class="btn sm primary" id="br-practice">🎯 Luyện từng câu đề này</button>
        <button class="btn sm" id="br-mock">✍ Thi thử đề này</button>
      </div>
    </div>

    <div class="row" style="margin-bottom:12px">
      ${browsePaper.sections
        .map(
          (s) =>
            `<button class="btn sm ${s.key === browseSecKey ? 'primary' : ''}" data-bsec="${esc(s.key)}">${esc(s.label)} (${esc(s.label_vi)})</button>`,
        )
        .join('')}
    </div>

    ${
      activeSec
        ? activeSec.groups
            .map(
              (grp) => `
            <div class="card" style="margin-bottom:14px">
              <div class="row" style="margin-bottom:6px">
                <b>問題 ${grp.group_no}: ${esc(grp.kind)}</b>
                <span class="muted">${esc(grp.kind_native)}</span>
                ${
                  grp.intro_audio
                    ? `<button class="btn sm" data-audio-play="${esc(grp.intro_audio)}" data-audio-target="br-intro-${esc(grp.id)}">🔊 Hướng dẫn</button>
                       <audio class="exam-audio" id="br-intro-${esc(grp.id)}" controls preload="none" style="display:none;height:32px"></audio>`
                    : ''
                }
              </div>
              <div class="muted" style="margin-bottom:10px">${renderSafeExamHtml(grp.instruction)}</div>
              ${renderPassagesAndQuestionsHtml(
                grp.questions,
                {
                  examId: browsePaper!.id,
                  sectionKey: activeSec.key,
                  groupNo: grp.group_no,
                  examKind: browsePaper!.kind,
                  revealAnswer: false,
                  hideUnprintedListeningText: true,
                  audioSpeed,
                  allowPickAfterReveal: false,
                },
                browsePicks,
                true,
              )}
            </div>`,
            )
            .join('')
        : ''
    }
  `;

  // In browse view, reveal individually answered questions cleanly
  for (const [qid, pick] of Object.entries(browsePicks)) {
    const q = activeSec?.groups.flatMap((g) => g.questions).find((x) => x.id === qid);
    const grp = activeSec?.groups.find((g) => g.questions.some((x) => x.id === qid));
    if (q && grp) {
      const card = root.querySelector(`#qcard-${CSS.escape(qid)}`);
      if (card) {
        card.outerHTML = renderSingleQuestionHtml(q, {
          examId: browsePaper.id,
          sectionKey: activeSec!.key,
          groupNo: grp.group_no,
          examKind: browsePaper.kind,
          picked: pick,
          revealAnswer: true,
          hideUnprintedListeningText: true,
          audioSpeed,
          showRetryBtn: true,
        });
      }
    }
  }

  hydrateMediaAssets(root, packId, bcp47, () => audioSpeed);

  root.querySelector('#br-back')?.addEventListener('click', () => {
    viewMode = 'hub';
    void renderExam(root);
  });
  root.querySelectorAll<HTMLElement>('[data-bsec]').forEach((b) => {
    b.addEventListener('click', () => {
      browseSecKey = b.dataset.bsec!;
      void renderExam(root);
    });
  });
  root.querySelector('#br-practice')?.addEventListener('click', () => {
    void startPractice(root, packId, browsePaper!.label, 'exam', browsePaper!.id);
  });
  const browseAt = performance.now();
  root.querySelector('#br-mock')?.addEventListener('click', () => {
    const baseId = browsePaper!.id.replace(/-listen$/, '');
    void openCombinedExamMock(root, packId, baseId, browsePaper!.label);
  });
  root.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const qid = btn.dataset.qid!;
      const pick = Number(btn.dataset.pick);
      const ans = Number(btn.dataset.ans);
      const secKey = btn.dataset.sec!;
      const grpNo = Number(btn.dataset.grp);
      activity({exam:1,[pick===ans?'self':'wrong']:1},packId+':exam:'+qid);
      browsePicks[qid] = pick;
      await api.recordAttempt(packId, {
        examId: browsePaper!.id,
        sectionKey: secKey,
        groupNo: grpNo,
        questionId: qid,
        selectedIndex: pick,
        isCorrect: pick === ans,
        elapsedMs: Math.round(performance.now()-browseAt),
      });
      void renderExam(root);
    });
  });
  root.querySelectorAll<HTMLElement>('[data-retry-q]').forEach((b) => {
    b.addEventListener('click', () => {
      delete browsePicks[b.dataset.retryQ!];
      void renderExam(root);
    });
  });
}
