import type { ExamGroupMeta, ExamOption, ExamPaper, ExamQuestion, ExamSummary, PracticeQuestionItem } from './types';

export function examLevels(papers: ExamSummary[]): string[] {
  return [...new Set(papers.map(p => p.level))].sort();
}

export function examSessions(papers: ExamSummary[], level: string) {
  const selected = papers.filter(p => p.level === level);
  const listening = new Map(selected.filter(p => p.kind === 'listening').map(p => [p.id, p]));
  return selected.filter(p => p.kind !== 'listening').map(doc => ({
    doc,
    audio: listening.get(doc.id + '-listen'),
    predicted: doc.id.startsWith('du-doan-'),
  })).sort((a, b) => Number(a.predicted) - Number(b.predicted) ||
    b.doc.year - a.doc.year || b.doc.month - a.doc.month);
}

// Shuffle recording groups rather than sending a learner to the middle of
// a long track. Each group retains the order of the questions in its paper.
export function shufflePractice(items: PracticeQuestionItem[], rng = Math.random) {
  const groups = new Map<string, PracticeQuestionItem[]>();
  for (const item of items) {
    const key = item.question.audio_ref || item.question.passage_id || item.question.id;
    const block = groups.get(key) || [];
    block.push(item);
    groups.set(key, block);
  }
  const blocks = Array.from(groups.values());
  for (let i = blocks.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
  }
  return blocks.flat();
}

export const PLACEHOLDER_OPTION_TEXT = /^\(hình \d+\)$/;

/** Normalizes legacy PUA star-question glyphs (`\uE000` blank, `\uE001` star) into readable Japanese slots. */
export function normalizeStarPlaceholders(raw: string): string {
  return String(raw ?? '')
    .replace(/\uE000/g, '＿＿')
    .replace(/\uE001/g, '＿★＿');
}

/** Escapes arbitrary text while preserving safe inline exam formatting (`<u>`, `<b>`, `<p>`, `<br>`) and star-question slots. */
export function renderSafeExamHtml(raw: string, opts: { preserveNewlines?: boolean } = {}): string {
  const escaped = String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  let html = escaped
    .replace(/&lt;br\s*\/?&gt;/gi, '<br />')
    .replace(/&lt;p&gt;((?:(?!&lt;\/?p&gt;)[\s\S])*?)&lt;\/p&gt;/gi, '<p>$1</p>')
    .replace(/&lt;(u|b|strong|em|i)&gt;((?:(?!&lt;\/?\1&gt;)[\s\S])*?)&lt;\/\1&gt;/gi, '<$1>$2</$1>')
    .replace(/&lt;u&gt;([^&\n]{1,60}?)&lt;u&gt;/gi, '<u>$1</u>')
    .replace(/\uE000/g, '<span class="star-blank" aria-label="ô trống">＿＿</span>')
    .replace(/\uE001/g, '<span class="star-mark" aria-label="ô sao">＿★＿</span>');

  if (opts.preserveNewlines && !html.includes('<p>')) {
    html = html.replace(/\r?\n/g, '<br />');
  }
  return html;
}

/** Strips slot/HTML markers for clean TTS playback of exam sentences. */
export function cleanExamTextForSpeech(raw: string): string {
  return normalizeStarPlaceholders(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/[＿★]+/g, '、')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Official JLPT listening booklets only print choices for Mondai 1, 2, and Mondai 5 Q3 subparts (`2-1`, `3-2`...). */
export function isListeningPrintedOptions(groupNo: number, qNo: string): boolean {
  return groupNo === 1 || groupNo === 2 || (groupNo === 5 && String(qNo).includes('-'));
}

export function getSharedOptionImg(options: ExamOption[]): string | null {
  if (!options.length || !options[0].img) return null;
  const first = options[0].img;
  return options.every((o) => o.img === first) ? first : null;
}

export interface PassageBlock {
  passageId: string;
  passageHtml: string;
  passageVi: string;
  questions: ExamQuestion[];
}

export function groupQuestionsByPassage(questions: ExamQuestion[]): PassageBlock[] {
  const blocks: PassageBlock[] = [];
  for (const q of questions) {
    const pid = q.passage_id || '';
    const last = blocks[blocks.length - 1];
    if (pid && last && last.passageId === pid) {
      last.questions.push(q);
    } else {
      blocks.push({
        passageId: pid,
        passageHtml: q.passage_html || '',
        passageVi: q.passage_vi || '',
        questions: [q],
      });
    }
  }
  return blocks;
}

export interface MondaiScoreRow {
  sectionKey: string;
  groupNo: number;
  kind: string;
  ok: number;
  max: number;
}

export interface ExamScoreSummary {
  ok: number;
  max: number;
  blank: number;
  byMondai: MondaiScoreRow[];
  bands: {
    lang: [number, number];
    read: [number, number];
    listen: [number, number];
  };
  scaled: {
    lang: number | null;
    read: number | null;
    listen: number | null;
    total: number | null;
    passed: boolean | null;
  };
}

const scaled60 = (ok: number, max: number): number | null => (max > 0 ? Math.round((60 * ok) / max) : null);

export function scoreExamPaper(paper: ExamPaper, picks: Record<string, number | undefined>): ExamScoreSummary {
  let ok = 0;
  let max = 0;
  let blank = 0;
  const byMondai: MondaiScoreRow[] = [];
  const lang: [number, number] = [0, 0];
  const read: [number, number] = [0, 0];
  const listen: [number, number] = [0, 0];

  for (const sec of paper.sections) {
    for (const grp of sec.groups) {
      let mOk = 0;
      let mMax = 0;
      for (const q of grp.questions) {
        mMax += 1;
        max += 1;
        const pick = picks[q.id];
        if (pick == null) {
          blank += 1;
        } else if (pick === q.answer_index) {
          mOk += 1;
          ok += 1;
        }
      }
      byMondai.push({ sectionKey: sec.key, groupNo: grp.group_no, kind: grp.kind, ok: mOk, max: mMax });
      if (sec.key === 'choukai' || sec.key === 'listen') {
        listen[0] += mOk;
        listen[1] += mMax;
      } else if (sec.key === 'dokkai' || sec.key === 'read') {
        read[0] += mOk;
        read[1] += mMax;
      } else {
        lang[0] += mOk;
        lang[1] += mMax;
      }
    }
  }

  const sLang = scaled60(lang[0], lang[1]);
  const sRead = scaled60(read[0], read[1]);
  const sListen = scaled60(listen[0], listen[1]);
  const fullParts = [sLang, sRead, sListen].filter((x): x is number => x !== null);
  const total = fullParts.length >= 2 ? fullParts.reduce((a, b) => a + b, 0) : null;
  const passed =
    sLang !== null && sRead !== null && sListen !== null
      ? total! >= (paper.level === 'N1' ? 100 : 90) && sLang >= 19 && sRead >= 19 && sListen >= 19
      : null;

  return {
    ok,
    max,
    blank,
    byMondai,
    bands: { lang, read, listen },
    scaled: { lang: sLang, read: sRead, listen: sListen, total, passed },
  };
}

export interface DrawOptions {
  fromYear: number;
  toYear: number;
  preferNew: boolean;
  uniqueExam: boolean;
  includeListening: boolean;
}

function slotKey(g: ExamGroupMeta): string {
  return `${g.kind === 'listening' ? 'listening' : 'reading'}:${g.group_no}`;
}

function chooseGroupCandidate(
  rows: ExamGroupMeta[],
  usedExams: Set<string>,
  opts: DrawOptions,
  rng: () => number,
  excludeExamId?: string,
): ExamGroupMeta | null {
  let pool = rows.filter(
    (r) => r.question_count > 0 && r.year >= opts.fromYear && r.year <= opts.toYear && !r.exam_id.startsWith('du-doan-'),
  );
  if (!pool.length) {
    pool = rows.filter((r) => r.question_count > 0 && r.year >= opts.fromYear && r.year <= opts.toYear);
  }
  if (!pool.length) return null;

  if (opts.preferNew) {
    const fresh = pool.filter((r) => r.done_count === 0);
    if (fresh.length) pool = fresh;
  }
  if (excludeExamId) {
    const alt = pool.filter((r) => r.exam_id !== excludeExamId);
    if (alt.length) pool = alt;
  }
  if (opts.uniqueExam) {
    const distinct = pool.filter((r) => !usedExams.has(r.exam_id));
    if (distinct.length) pool = distinct;
  }
  return pool[Math.floor(rng() * pool.length)] || null;
}

export function drawMondaiAssignments(
  allGroups: ExamGroupMeta[],
  opts: DrawOptions,
  rng: () => number = Math.random,
): ExamGroupMeta[] {
  const bySlot = new Map<string, ExamGroupMeta[]>();
  for (const g of allGroups) {
    if (!opts.includeListening && g.kind === 'listening') continue;
    const k = slotKey(g);
    const list = bySlot.get(k) || [];
    list.push(g);
    bySlot.set(k, list);
  }

  const slots = Array.from(bySlot.keys()).sort((a, b) => {
    const [ka, na] = a.split(':');
    const [kb, nb] = b.split(':');
    if (ka !== kb) return ka === 'reading' ? -1 : 1;
    return Number(na) - Number(nb);
  });

  const chosen: ExamGroupMeta[] = [];
  const usedDoc = new Set<string>();
  const usedListen = new Set<string>();

  for (const k of slots) {
    const isListen = k.startsWith('listening:');
    const used = isListen ? usedListen : usedDoc;
    const pick = chooseGroupCandidate(bySlot.get(k)!, used, opts, rng);
    if (pick) {
      used.add(pick.exam_id);
      chosen.push(pick);
    }
  }
  return chosen;
}

export function rerollMondaiAssignment(
  current: ExamGroupMeta[],
  index: number,
  allGroups: ExamGroupMeta[],
  opts: DrawOptions,
  rng: () => number = Math.random,
): ExamGroupMeta | null {
  const target = current[index];
  if (!target) return null;
  const k = slotKey(target);
  const sameKind = target.kind === 'listening' ? 'listening' : 'reading';
  const usedOther = new Set(
    current
      .filter((_, i) => i !== index)
      .filter((g) => (g.kind === 'listening' ? 'listening' : 'reading') === sameKind)
      .map((g) => g.exam_id),
  );
  const candidates = allGroups.filter((g) => slotKey(g) === k);
  return chooseGroupCandidate(candidates, usedOther, opts, rng, target.exam_id);
}
