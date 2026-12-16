import { keys, mergeClientState, readStudy } from './hoc/backup.ts';
import { flush } from './hoc/progress.ts';
import { grammarKey, mergeGrammar } from './grammar.ts';
import { localDay, mergeJournals } from './daily.ts';
import { shufflePractice } from './exam_logic.ts';
import { decodeWebBytes } from './article_extract.ts';
import { tokenizeWithFixedTerms } from './fixed_matcher.ts';
import type {
  ArticleItem,
  DashboardSummary,
  DictEntry,
  ExamGroupMeta,
  ExamPaper,
  ExamSummary,
  FixedTerm,
  MediaItem,
  MockResultItem,
  MondaiPick,
  PackSummary,
  PracticeQuestionItem,
  QuestionStatusItem,
  SrsCard,
  TokenSpan,
  VocabBook,
  VocabItem,
  VocabPage,
  VocabQuizItem,
} from './types';

interface TauriInternals {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export const isTauri = () => typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__?.invoke);

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return window.__TAURI_INTERNALS__!.invoke<T>(cmd, args);
}

// Web builds start with a small catalog and fetch each collection on demand.
const SEED_PACK_IDS = ['ja', 'en'];
const webPackCache = new Map<string, { summary: PackSummary; seed: any }>();
const webFixedTermsCache = new Map<string, FixedTerm[]>();

async function loadWebFixedTerms(packId: string): Promise<FixedTerm[]> {
  if (webFixedTermsCache.has(packId)) return webFixedTermsCache.get(packId)!;
  const list = await fetchJson<FixedTerm[]>(`/packs/${packId}/fixed_terms.json`, []);
  webFixedTermsCache.set(packId, list);
  return list;
}

function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function lsSet(key: string, val: unknown): void {
  localStorage.setItem(key, JSON.stringify(val));
}

async function fetchJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(path);
    if (!res.ok) return fallback;
    return (await res.json()) as T;
  } catch {
    return fallback;
  }
}

async function loadWebPack(packId: string) {
  if (webPackCache.has(packId)) return webPackCache.get(packId)!;
  const manifest = await fetchJson<any>(`/packs/${packId}/manifest.json`, null);
  if (!manifest) throw new Error(`Pack ${packId} not found`);
  const blueprint = await fetchJson<any>(`/packs/${packId}/exam_blueprint.json`, { pack_id: packId, levels: {} });
  const highlight_rules = await fetchJson<any>(`/packs/${packId}/highlight_rules.json`, { pack_id: packId, groups: [] });
  const sources = await fetchJson<any[]>(`/packs/${packId}/sources.json`, []);
  const catalog = packId === 'ja' ? await fetchJson<any>(`/packs/${packId}/web/catalog.json`, null) : null;
  const seed = catalog || await fetchJson<any>(`/packs/${packId}/sample_seed.json`, {});
  const entry = {
    summary: { manifest, blueprint, highlight_rules, sources, has_content_db: !!catalog, script_pages: catalog?.scripts } as PackSummary,
    seed,
  };
  webPackCache.set(packId, entry);
  return entry;
}

const webCollections = new Map<string, Promise<any[]>>();

async function collection(packId: string, key: string): Promise<any[]> {
  const { seed, summary } = await loadWebPack(packId);
  if (!summary.has_content_db) return seed[key] || [];
  if (!key.startsWith('exams-') && !seed.counts[key]) return [];
  const url = `/packs/${packId}/web/${key}.json`;
  if (!webCollections.has(url)) {
    webCollections.set(url, fetch(url).then(res => {
      if (!res.ok) throw new Error(`Không tải được ${key} (HTTP ${res.status})`);
      return res.json();
    }).catch(err => {
      webCollections.delete(url);
      throw err;
    }));
  }
  return webCollections.get(url)!;
}

async function webPapers(packId: string, level?: string): Promise<any[]> {
  const { seed, summary } = await loadWebPack(packId);
  if (!summary.has_content_db) return (seed.exams || []).filter((e: ExamPaper) => !level || e.level === level);
  const levels = [...new Set((seed.papers as ExamSummary[]).map(p => p.level))].filter(l => !level || l === level);
  return (await Promise.all(levels.map(l => collection(packId, `exams-${l}`)))).flat();
}

function todayStr(): string {
  return localDay();
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalizeWebPaper(paper: any): ExamPaper {
  return {
    ...paper,
    sections: (paper.sections || []).map((s: any) => ({
      ...s,
      groups: (s.groups || []).map((g: any) => ({
        ...g,
        questions: (g.questions || []).map((q: any) => ({
          ...q,
          group_no: q.group_no ?? g.group_no,
          section_key: q.section_key ?? s.key,
          q_no: String(q.q_no ?? q.no ?? ''),
        })),
      })),
    })),
  };
}

export const api = {
  isNativeTauri: isTauri,

  async listPacks(): Promise<PackSummary[]> {
    if (isTauri()) return tauriInvoke<PackSummary[]>('list_packs');
    const out: PackSummary[] = [];
    for (const id of SEED_PACK_IDS) {
      try {
        out.push((await loadWebPack(id)).summary);
      } catch {
        // ignore missing
      }
    }
    return out;
  },

  async getDashboard(packId: string, level?: string): Promise<DashboardSummary> {
    if (isTauri()) return tauriInvoke<DashboardSummary>('get_dashboard', { packId, level });
    const { seed } = await loadWebPack(packId);
    const srs = lsGet<SrsCard[]>(`pg_srs_${packId}`, []);
    const marks = lsGet<Record<string, string>>(`pg_marks_${packId}`, {});
    const done = lsGet<Record<string, boolean>>(`pg_art_${packId}`, {});
    const attempts = lsGet<Array<{ ok: boolean }>>(`pg_attempts_${packId}`, []);
    const today = todayStr();
    const markVals = Object.values(marks);
    return {
      pack_id: packId,
      srs_total: srs.length,
      srs_due: srs.filter((c) => c.due_date <= today).length,
      vocab_total: seed.counts?.vocab_items ?? (seed.vocab_items || []).length,
      vocab_unknown: markVals.filter((v) => v === 'unknown').length,
      vocab_known: markVals.filter((v) => v === 'known').length,
      articles_total: seed.counts?.articles ?? (seed.articles || []).length,
      articles_done: Object.values(done).filter(Boolean).length,
      attempts_total: attempts.length,
      attempts_correct: attempts.filter((a) => a.ok).length,
      prediction: null,
    };
  },

  async getVocabBooks(packId: string): Promise<VocabBook[]> {
    if (isTauri()) return tauriInvoke<VocabBook[]>('get_vocab_books', { packId });
    const { seed } = await loadWebPack(packId);
    return seed.vocab_books || [];
  },

  async queryVocab(
    packId: string,
    opts: { bookId?: string; search?: string; onlyUnknown?: boolean; limit?: number; offset?: number } = {},
  ): Promise<VocabItem[]> {
    const page = await api.queryVocabPage(packId, {
      bookId: opts.bookId,
      search: opts.search,
      statusFilter: opts.onlyUnknown ? 'unknown' : 'all',
      limit: opts.limit ?? 150,
      offset: opts.offset ?? 0,
    });
    return page.items;
  },

  async queryVocabPage(
    packId: string,
    opts: {
      bookId?: string;
      search?: string;
      statusFilter?: 'all' | 'unknown' | 'known' | 'unmarked';
      onlyExam?: boolean;
      onlyMultiBook?: boolean;
      orderBy?: 'default' | 'exam' | 'books' | 'random';
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<VocabPage> {
    if (isTauri()) {
      return tauriInvoke<VocabPage>('query_vocab_page', {
        packId,
        bookId: opts.bookId ?? null,
        search: opts.search ?? null,
        statusFilter: opts.statusFilter ?? 'all',
        onlyExam: Boolean(opts.onlyExam),
        onlyMultiBook: Boolean(opts.onlyMultiBook),
        orderBy: opts.orderBy ?? 'default',
        limit: opts.limit ?? 100,
        offset: opts.offset ?? 0,
      });
    }
    const marks = lsGet<Record<string, string>>(`pg_marks_${packId}`, {});
    const q = (opts.search || '').trim().toLowerCase();
    const statusMode = opts.statusFilter || 'all';
    const filtered = (await collection(packId, 'vocab_items'))
      .map((v: any) => ({ ...v, mark_status: marks[v.id] || 'unmarked' }))
      .filter((v: VocabItem) => {
        if (opts.bookId && opts.bookId !== 'ALL') {
          const hit = (v.sources || []).some((s: any) => Array.isArray(s) && s[0] === opts.bookId);
          if (!hit) return false;
        }
        if (statusMode !== 'all' && v.mark_status !== statusMode) return false;
        if (opts.onlyExam && !(v.exam_refs || []).length) return false;
        if (opts.onlyMultiBook) {
          const bc = (v.sources || []).filter((s: any) => Array.isArray(s) && s[0] !== 'DE').length;
          if (bc < 2) return false;
        }
        if (q && !`${v.word} ${v.reading} ${v.etymology} ${v.meaning} ${v.synonyms || ''}`.toLowerCase().includes(q)) return false;
        return true;
      });
    if (opts.orderBy === 'exam') filtered.sort((a: VocabItem, b: VocabItem) => b.exam_refs.length - a.exam_refs.length);
    else if (opts.orderBy === 'books') filtered.sort((a: VocabItem, b: VocabItem) => b.sources.length - a.sources.length);
    else if (opts.orderBy === 'random') filtered.sort(() => Math.random() - 0.5);
    const off = opts.offset ?? 0;
    const lim = opts.limit ?? 100;
    return { items: filtered.slice(off, off + lim), total: filtered.length };
  },

  async queryVocabQuizzes(
    packId: string,
    opts: { kind?: string; sourceFilter?: string; bookId?: string; limit?: number } = {},
  ): Promise<VocabQuizItem[]> {
    if (isTauri()) {
      return tauriInvoke<VocabQuizItem[]>('query_vocab_quizzes', {
        packId,
        kind: opts.kind ?? 'mix',
        sourceFilter: opts.sourceFilter ?? 'priority',
        bookId: opts.bookId ?? null,
        limit: opts.limit ?? 40,
      });
    }
    const marks = lsGet<Record<string, string>>(`pg_marks_${packId}`, {});
    const kind = opts.kind || 'mix';
    const src = opts.sourceFilter || 'priority';
    let items: VocabQuizItem[] = [...await collection(packId, 'vocab_quizzes')];
    if (kind !== 'mix' && kind !== 'all') items = items.filter((q) => q.kind === kind);
    if (src === 'red' || src === 'unknown') items = items.filter((q) => marks[q.vocab_id] === 'unknown');
    else if (src === 'exam') items = items.filter((q) => (q.exam_refs || []).length > 0);
    else if (src === 'books' && opts.bookId && opts.bookId !== 'ALL') {
      items = items.filter((q) => (q.sources || []).some((s: any) => Array.isArray(s) && s[0] === opts.bookId));
    }
    return items.sort(() => Math.random() - 0.5).slice(0, opts.limit ?? 40).map((q, i) => ({
      ...q, id: q.id ?? i + 1, options: [...q.options].sort(() => Math.random() - 0.5),
      mark_status: marks[q.vocab_id] || 'unmarked',
    }));
  },

  async setVocabMark(packId: string, vocabId: string, status: string): Promise<void> {
    if (isTauri()) return tauriInvoke<void>('set_vocab_mark', { packId, vocabId, status });
    const marks = lsGet<Record<string, string>>(`pg_marks_${packId}`, {});
    if (status === 'unmarked') delete marks[vocabId];
    else marks[vocabId] = status;
    lsSet(`pg_marks_${packId}`, marks);
  },

  async addToSrs(
    packId: string,
    card: { itemId: string; itemType: string; term: string; reading: string; meaning: string; extra: string },
  ): Promise<void> {
    if (isTauri()) return tauriInvoke<void>('add_to_srs', { packId, ...card });
    const cards = lsGet<SrsCard[]>(`pg_srs_${packId}`, []);
    if (!cards.some((c) => c.item_id === card.itemId)) {
      cards.push({
        pack_id: packId,
        item_id: card.itemId,
        item_type: card.itemType,
        term: card.term,
        reading: card.reading,
        meaning: card.meaning,
        extra: card.extra,
        box: 0,
        ease: 2.5,
        interval_days: 1,
        due_date: todayStr(),
        lapses: 0,
      });
      lsSet(`pg_srs_${packId}`, cards);
    }
  },

  async getDueSrs(packId: string, limit = 50): Promise<SrsCard[]> {
    if (isTauri()) return tauriInvoke<SrsCard[]>('get_due_srs', { packId, limit });
    const today = todayStr();
    return lsGet<SrsCard[]>(`pg_srs_${packId}`, [])
      .filter((c) => c.due_date <= today)
      .slice(0, limit);
  },

  async reviewSrs(packId: string, itemId: string, correct: boolean): Promise<SrsCard> {
    if (isTauri()) return tauriInvoke<SrsCard>('review_srs', { packId, itemId, correct });
    const cards = lsGet<SrsCard[]>(`pg_srs_${packId}`, []);
    const idx = cards.findIndex((c) => c.item_id === itemId);
    if (idx < 0) throw new Error('Card not found');
    const c = cards[idx];
    let ease = c.ease || 2.5;
    let lapses = c.lapses || 0;
    let interval = 1;
    if (!correct) {
      ease = Math.max(1.3, ease - 0.2);
      lapses += 1;
      interval = 1;
    } else {
      ease = Math.min(2.8, ease + 0.05);
      const prev = c.interval_days || 0;
      interval = prev <= 0 ? 1 : prev === 1 ? 3 : Math.max(prev + 1, Math.round(prev * ease));
    }
    ease = Math.round(ease * 100) / 100;
    const box = !correct ? 0 : interval < 3 ? 0 : interval < 7 ? 1 : interval < 14 ? 2 : interval < 30 ? 3 : 4;
    const updated: SrsCard = { ...c, ease, lapses, interval_days: interval, box, due_date: addDays(todayStr(), interval) };
    cards[idx] = updated;
    lsSet(`pg_srs_${packId}`, cards);
    return updated;
  },

  async listArticles(packId: string, level?: string, search?: string): Promise<ArticleItem[]> {
    if (isTauri()) return tauriInvoke<ArticleItem[]>('list_articles', { packId, level: level ?? null, search: search ?? null });
    const done = lsGet<Record<string, boolean>>(`pg_art_${packId}`, {});
    const q = (search || '').trim().toLowerCase();
    return (await collection(packId, 'articles'))
      .map((a: any) => ({ ...a, read_done: Boolean(done[a.id]) }))
      .filter((a: ArticleItem) => {
        if (level && level !== 'ALL' && a.level !== level) return false;
        if (q && !`${a.title} ${a.body_text} ${a.translation}`.toLowerCase().includes(q)) return false;
        return true;
      });
  },

  async markArticleDone(packId: string, articleId: string, quizScore: number): Promise<void> {
    if (isTauri()) return tauriInvoke<void>('mark_article_done', { packId, articleId, quizScore });
    const done = lsGet<Record<string, boolean>>(`pg_art_${packId}`, {});
    done[articleId] = true;
    const scores = lsGet<Record<string, number>>(`pg_quiz_${packId}`,{});
    scores[articleId] = quizScore;
    lsSet(`pg_quiz_${packId}`, scores);
    lsSet(`pg_art_${packId}`, done);
  },

  async tokenizeText(packId: string, text: string, levels?: string[]): Promise<TokenSpan[]> {
    if (isTauri()) {
      return tauriInvoke<TokenSpan[]>('tokenize_text', {
        packId,
        text,
        levels: levels && levels.length > 0 ? levels : null,
      });
    }
    const [{ summary }, fixedTerms] = await Promise.all([
      loadWebPack(packId),
      loadWebFixedTerms(packId),
    ]);
    return tokenizeWithFixedTerms(text, summary.manifest.script_type, summary.highlight_rules, fixedTerms, levels);
  },

  async lookupFixedTerms(packId: string, term: string): Promise<FixedTerm[]> {
    const q = term.trim();
    if (!q) return [];
    if (isTauri()) return tauriInvoke<FixedTerm[]>('lookup_fixed_terms', { packId, term: q });
    const list = await loadWebFixedTerms(packId);
    const exact = list.filter((f) => f.term === q);
    if (exact.length > 0) return exact.slice(0, 8);
    return list.filter((f) => f.term.includes(q)).slice(0, 8);
  },

  async lookupDict(packId: string, term: string): Promise<DictEntry[]> {
    if (isTauri()) return tauriInvoke<DictEntry[]>('lookup_dict', { packId, term });
    const q = term.trim().toLowerCase();
    if (!q) return [];
    const dictHits: DictEntry[] = (await collection(packId, 'dict_entries')).filter(
      (d: DictEntry) => d.headword.toLowerCase().includes(q) || d.reading.toLowerCase().includes(q),
    );
    const vocabHits: DictEntry[] = (await collection(packId, 'vocab_items'))
      .filter((v: any) => v.word.toLowerCase().includes(q) || v.reading.toLowerCase().includes(q))
      .map((v: any) => ({
        headword: v.word,
        reading: v.reading,
        pos: v.etymology || 'vocab',
        glosses: [v.meaning],
        freq_rank: 500,
      }));
    return [...dictHits, ...vocabHits].slice(0, 12);
  },

  async listExams(packId: string, kind?: string): Promise<ExamSummary[]> {
    if (isTauri()) return tauriInvoke<ExamSummary[]>('list_exams', { packId, kind: kind ?? null });
    const { seed } = await loadWebPack(packId);
    if (seed.papers) return seed.papers.filter((e: ExamSummary) => !kind || kind === 'ALL' || e.kind === kind);
    return (seed.exams || [])
      .filter((e: any) => !kind || kind === 'ALL' || e.kind === kind)
      .map((e: any) => ({
        id: e.id,
        level: e.level,
        year: e.year,
        month: e.month,
        label: e.label,
        kind: e.kind,
        question_count: (e.sections || []).reduce(
          (acc: number, s: any) => acc + (s.groups || []).reduce((a2: number, g: any) => a2 + (g.questions || []).length, 0),
          0,
        ),
      }));
  },

  async getExamPaper(packId: string, examId: string): Promise<ExamPaper> {
    if (isTauri()) return tauriInvoke<ExamPaper>('get_exam_paper', { packId, examId });
    const summary = (await api.listExams(packId)).find(e => e.id === examId);
    const found = (await webPapers(packId, summary?.level)).find((e: any) => e.id === examId);
    if (!found) throw new Error(`Exam ${examId} not found`);
    return normalizeWebPaper(found);
  },

  async buildRandomExam(packId: string, kind: string): Promise<ExamPaper> {
    if (isTauri()) return tauriInvoke<ExamPaper>('build_random_exam', { packId, kind });
    const list = (await webPapers(packId)).filter((e: any) => e.kind === kind);
    if (!list.length) throw new Error('No exams available');
    return normalizeWebPaper({ ...list[0], id: `random-${kind}`, label: 'Đề bốc ngẫu nhiên' });
  },

  async recordAttempt(
    packId: string,
    payload: {
      examId: string;
      sectionKey: string;
      groupNo: number;
      questionId: string;
      selectedIndex: number;
      isCorrect: boolean;
      elapsedMs: number;
    },
  ): Promise<void> {
    if (isTauri()) return tauriInvoke<void>('record_attempt', { packId, ...payload });
    type HistoryEvent = { ok:boolean; id?:string; ms?:number; day?:string };
    const attempts = lsGet<HistoryEvent[]>(`pg_attempts_${packId}`, []);
    attempts.push({ ok:payload.isCorrect, id:payload.questionId, ms:payload.elapsedMs, day:localDay() });
    lsSet(`pg_attempts_${packId}`, attempts);

    const statuses = lsGet<Record<string, QuestionStatusItem>>(`pg_qstatus_${packId}`, {});
    const prev = statuses[payload.questionId];
    statuses[payload.questionId] = {
      question_id: payload.questionId,
      exam_id: payload.examId,
      section_key: payload.sectionKey,
      group_no: payload.groupNo,
      last_selected: payload.selectedIndex,
      is_correct: payload.isCorrect,
      is_wrong: !payload.isCorrect,
      starred: prev?.starred || false,
      attempts_count: (prev?.attempts_count || 0) + 1,
      updated_at: new Date().toISOString(),
    };
    lsSet(`pg_qstatus_${packId}`, statuses);
  },

  async listExamGroupsMeta(packId: string, level?: string): Promise<ExamGroupMeta[]> {
    if (isTauri()) {
      const groups = await tauriInvoke<ExamGroupMeta[]>('list_exam_groups_meta', { packId });
      if (!level) return groups;
      const ids = new Set((await api.listExams(packId)).filter(e => e.level === level).map(e => e.id));
      return groups.filter(g => ids.has(g.exam_id));
    }
    const statuses = lsGet<Record<string, QuestionStatusItem>>(`pg_qstatus_${packId}`, {});
    const out: ExamGroupMeta[] = [];
    for (const ex of await webPapers(packId, level)) {
      for (const sec of ex.sections || []) {
        for (const grp of sec.groups || []) {
          const qs = grp.questions || [];
          const done = qs.filter((q: any) => statuses[q.id]?.attempts_count).length;
          out.push({
            exam_id: ex.id,
            exam_label: ex.label,
            year: ex.year || 2026,
            month: ex.month || 12,
            kind: ex.kind || 'reading_grammar',
            section_key: sec.key,
            group_no: grp.group_no,
            group_kind: grp.kind || '',
            group_kind_native: grp.kind_native || '',
            question_count: qs.length,
            done_count: done,
          });
        }
      }
    }
    return out;
  },

  async buildCustomExam(packId: string, title: string, picks: MondaiPick[]): Promise<ExamPaper> {
    if (isTauri()) return tauriInvoke<ExamPaper>('build_custom_exam', { packId, title, picks });
    const summaries = await api.listExams(packId);
    const level = summaries.find(e => e.id === picks[0]?.exam_id)?.level;
    const exams = await webPapers(packId, level);
    const secMap = new Map<string, any>();
    for (const pick of picks) {
      const ex = exams.find((e: any) => e.id === pick.exam_id);
      if (!ex) continue;
      for (const sec of ex.sections || []) {
        const grp = (sec.groups || []).find((g: any) => g.group_no === pick.group_no);
        if (grp) {
          if (!secMap.has(sec.key)) secMap.set(sec.key, { ...sec, groups: [] });
          secMap.get(sec.key).groups.push(grp);
          break;
        }
      }
    }
    const sections = Array.from(secMap.values());
    return normalizeWebPaper({
      id: `custom-${Date.now()}`,
      level,
      label: title || 'Đề bốc ngẫu nhiên',
      kind: sections.some((s) => s.key === 'choukai') && sections.some((s) => s.key !== 'choukai') ? 'full' : 'reading_grammar',
      sections,
    });
  },

  async drawPracticeQuestions(
    packId: string,
    opts: { scope: string; level?: string; filterValue?: string; search?: string; onlyUnanswered?: boolean; limit?: number },
  ): Promise<PracticeQuestionItem[]> {
    if (isTauri()) {
      return tauriInvoke<PracticeQuestionItem[]>('draw_practice_questions', {
        packId,
        scope: opts.scope,
        level: opts.level ?? null,
        filterValue: opts.filterValue ?? null,
        search: opts.search ?? null,
        onlyUnanswered: Boolean(opts.onlyUnanswered),
        limit: opts.limit ?? 100,
      });
    }
    const statuses = lsGet<Record<string, QuestionStatusItem>>(`pg_qstatus_${packId}`, {});
    const searchLower = (opts.search || '').trim().toLowerCase();
    let out: PracticeQuestionItem[] = [];
    for (const ex of await webPapers(packId, opts.level)) {
      if (ex.id.startsWith('du-doan-') && !['exam', 'wrong', 'starred'].includes(opts.scope)) continue;
      for (const sec of ex.sections || []) {
        for (const grp of sec.groups || []) {
          for (const q of grp.questions || []) {
            const st = statuses[q.id];
            if (opts.onlyUnanswered && st?.attempts_count) continue;
            const okScope =
              opts.scope === 'wrong'
                ? Boolean(st?.is_wrong)
                : opts.scope === 'starred'
                  ? Boolean(st?.starred)
                  : opts.scope === 'exam'
                    ? ex.id === opts.filterValue
                    : opts.scope === 'nghe'
                      ? ex.kind === 'listening' || sec.key === 'choukai'
                      : opts.scope === 'dokkai'
                        ? sec.key === 'dokkai' || sec.key === 'read'
                        : opts.scope === 'ngon_ngu'
                          ? ['moji', 'bunpou', 'lang', 'use_of_english'].includes(sec.key)
                          : opts.scope === 'section'
                            ? sec.key === opts.filterValue
                            : opts.scope === 'mondai' && opts.filterValue
                              ? `${ex.kind === 'listening' ? 'listening' : 'reading'}:${grp.group_no}` === opts.filterValue
                              : true;
            if (!okScope) continue;
            if (searchLower && !`${q.prompt_html} ${q.prompt_vi} ${q.explanation} ${q.passage_html || ''} ${q.options.map((o: any) => o.text).join(' ')}`.toLowerCase().includes(searchLower)) continue;
            out.push({
              exam_id: ex.id,
              exam_label: ex.label,
              exam_kind: ex.kind,
              group_kind: grp.kind,
              group_kind_native: grp.kind_native,
              instruction: grp.instruction,
              intro_audio: grp.intro_audio || '',
              question: { ...q, group_no: grp.group_no, section_key: sec.key, q_no: String(q.no ?? q.q_no ?? '1') },
              is_wrong: Boolean(st?.is_wrong),
              starred: Boolean(st?.starred),
              last_selected: st?.last_selected ?? null,
              attempts_count: st?.attempts_count ?? 0,
            });
          }
        }
      }
    }
    if (!['wrong', 'starred', 'exam'].includes(opts.scope)) out = shufflePractice(out);
    return out.slice(0, opts.limit ?? 100);
  },

  async listQuestionStatuses(
    packId: string,
    opts: { onlyWrong?: boolean; onlyStarred?: boolean } = {},
  ): Promise<QuestionStatusItem[]> {
    if (isTauri()) {
      return tauriInvoke<QuestionStatusItem[]>('list_question_statuses', {
        packId,
        onlyWrong: Boolean(opts.onlyWrong),
        onlyStarred: Boolean(opts.onlyStarred),
      });
    }
    const statuses = lsGet<Record<string, QuestionStatusItem>>(`pg_qstatus_${packId}`, {});
    return Object.values(statuses).filter(
      (s) => (!opts.onlyWrong || s.is_wrong) && (!opts.onlyStarred || s.starred),
    );
  },

  async toggleQuestionStar(
    packId: string,
    payload: { examId: string; sectionKey: string; groupNo: number; questionId: string },
  ): Promise<boolean> {
    if (isTauri()) return tauriInvoke<boolean>('toggle_question_star', { packId, ...payload });
    const statuses = lsGet<Record<string, QuestionStatusItem>>(`pg_qstatus_${packId}`, {});
    const prev = statuses[payload.questionId];
    const nextStar = !(prev?.starred || false);
    statuses[payload.questionId] = {
      question_id: payload.questionId,
      exam_id: payload.examId,
      section_key: payload.sectionKey,
      group_no: payload.groupNo,
      last_selected: prev?.last_selected ?? null,
      is_correct: prev?.is_correct ?? false,
      is_wrong: prev?.is_wrong ?? false,
      starred: nextStar,
      attempts_count: prev?.attempts_count ?? 0,
      updated_at: new Date().toISOString(),
    };
    lsSet(`pg_qstatus_${packId}`, statuses);
    return nextStar;
  },

  async markQuestionUnderstood(packId: string, questionId: string): Promise<void> {
    if (isTauri()) return tauriInvoke<void>('mark_question_understood', { packId, questionId });
    const statuses = lsGet<Record<string, QuestionStatusItem>>(`pg_qstatus_${packId}`, {});
    if (statuses[questionId]) {
      statuses[questionId].is_wrong = false;
      lsSet(`pg_qstatus_${packId}`, statuses);
    }
  },

  async saveMockResult(
    packId: string,
    payload: {
      examId: string;
      title: string;
      mode: string;
      totalScore: number;
      maxScore: number;
      passed: boolean;
      sectionScores: Record<string, number>;
      picks: Record<string, number>;
      config: Record<string, unknown>;
      durationSec: number;
    },
  ): Promise<number> {
    if (isTauri()) {
      return tauriInvoke<number>('save_mock_result', {
        packId,
        examId: payload.examId,
        title: payload.title,
        mode: payload.mode,
        totalScore: payload.totalScore,
        maxScore: payload.maxScore,
        passed: payload.passed,
        sectionScoresJson: JSON.stringify(payload.sectionScores),
        picksJson: JSON.stringify(payload.picks),
        configJson: JSON.stringify(payload.config),
        durationSec: payload.durationSec,
      });
    }
    const list = lsGet<MockResultItem[]>(`pg_mocks_${packId}`, []);
    const item: MockResultItem = {
      id: Date.now(),
      exam_id: payload.examId,
      title: payload.title,
      mode: payload.mode,
      total_score: payload.totalScore,
      max_score: payload.maxScore,
      passed: payload.passed,
      section_scores: payload.sectionScores,
      picks: payload.picks,
      config: payload.config,
      duration_sec: payload.durationSec,
      created_at: new Date().toISOString(),
    };
    list.unshift(item);
    lsSet(`pg_mocks_${packId}`, list.slice(0, 40));
    return item.id;
  },

  async listMockResults(packId: string, limit = 40): Promise<MockResultItem[]> {
    if (isTauri()) return tauriInvoke<MockResultItem[]>('list_mock_results', { packId, limit });
    return lsGet<MockResultItem[]>(`pg_mocks_${packId}`, []).slice(0, limit);
  },

  async listMedia(packId: string): Promise<MediaItem[]> {
    if (isTauri()) return tauriInvoke<MediaItem[]>('list_media', { packId });
    return collection(packId, 'media_items');
  },

  async loadPackAssetUrl(packId: string, relPath: string): Promise<string> {
    const clean = relPath.trim().replace(/^\/+/, '').replace(/\\/g, '/');
    if (!clean) throw new Error('Empty asset path');
    if (!isTauri()) return `/packs/${packId}/${clean}`;

    const cacheKey = `${packId}:${clean}`;
    const existing = assetUrlCache.get(cacheKey);
    if (existing) {
      assetUrlCache.delete(cacheKey);
      assetUrlCache.set(cacheKey, existing);
      return existing;
    }

    const buf = await tauriInvoke<ArrayBuffer>('read_pack_asset', { packId, relPath: clean });
    const ext = clean.split('.').pop()?.toLowerCase() || '';
    const mimeMap: Record<string, string> = {
      pdf: 'application/pdf', json: 'application/json',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      ogg: 'audio/ogg',
      m4a: 'audio/mp4',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
    };
    const url = URL.createObjectURL(new Blob([buf], { type: mimeMap[ext] || 'application/octet-stream' }));
    assetUrlCache.set(cacheKey, url);
    if (assetUrlCache.size > 80) {
      const oldestKey = assetUrlCache.keys().next().value;
      if (oldestKey) {
        const oldUrl = assetUrlCache.get(oldestKey);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        assetUrlCache.delete(oldestKey);
      }
    }
    return url;
  },

  async fetchWebBytes(url: string): Promise<Uint8Array> {
    if (isTauri()) {
      const buf = await tauriInvoke<ArrayBuffer>('fetch_web_bytes', { url });
      return new Uint8Array(buf);
    }
    const parsed = new URL(url);
    if (DIRECT_CORS_HOSTS.test(parsed.hostname)) {
      try {
        const res = await fetch(url);
        if (res.ok) return new Uint8Array(await res.arrayBuffer());
      } catch {
        // Fallback to local Vite dev proxy below when direct CORS fails
      }
    }
    if (isLocalDevHost()) {
      const proxyRes = await fetch(`/api/web-proxy?url=${encodeURIComponent(url)}`);
      if (!proxyRes.ok) {
        throw new Error(`HTTP ${proxyRes.status} khi tải ${parsed.hostname}`);
      }
      return new Uint8Array(await proxyRes.arrayBuffer());
    }
    const directRes = await fetch(url);
    if (!directRes.ok) {
      throw new Error(`HTTP ${directRes.status} khi tải ${parsed.hostname}`);
    }
    return new Uint8Array(await directRes.arrayBuffer());
  },

  async fetchWebText(url: string, fallbackEncoding = 'utf-8'): Promise<string> {
    const bytes = await this.fetchWebBytes(url);
    return decodeWebBytes(bytes, fallbackEncoding);
  },

  async fetchWebJson<T = any>(url: string): Promise<T> {
    const text = await this.fetchWebText(url, 'utf-8');
    return JSON.parse(text) as T;
  },

  async importLibrary():Promise<number> {
    return tauriInvoke<number>('import_private_pack',{});
  },
  async saveProgressFile(json:string):Promise<boolean> {
    return tauriInvoke<boolean>('save_progress_file',{json});
  },
  async pickProgressFile():Promise<string|null> {
    return tauriInvoke<string|null>('pick_progress_file',{});
  },

  async exportProgressBackup(): Promise<string> {
    if(!flush())throw Error('Chưa lưu được tiến độ học');
    const clientState: Record<string, unknown> = {};
    if (typeof localStorage !== 'undefined') {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          Object.values(keys).includes(key) || key === 'pg_active_pack' ||
          key === 'pg_settings' ||
          key.startsWith('pg_daily_') || key.startsWith('pg_quiz_') ||
          key === 'pg_book_progress' || key === grammarKey ||
          key.startsWith('pg_art_stars_') ||
          key.startsWith('pg_media_read_') ||
          (!isTauri() && key.startsWith('pg_'))
        ) {
          const raw = localStorage.getItem(key);
          if (raw !== null && key === 'pg_settings') {
            const settings = JSON.parse(raw);
            delete settings.aiKey;
            clientState[key] = JSON.stringify(settings);
          } else if (raw !== null) clientState[key] = raw;
        }
      }
    }

    if (isTauri()) {
      const dbRaw = await tauriInvoke<string>('export_progress_json');
      const dbObj = JSON.parse(dbRaw);
      dbObj.client_state = clientState;
      return JSON.stringify(dbObj, null, 2);
    }

    return JSON.stringify(
      {
        format: 'polyglot-backup-v1',
        exported_at: new Date().toISOString(),
        mode: 'web',
        client_state: clientState,
      },
      null,
      2,
    );
  },

  async importProgressBackup(rawJson: string, mode: 'merge' | 'replace' = 'merge'): Promise<string> {
    if(!flush())throw Error('Chưa lưu được tiến độ học');
    const parsed = JSON.parse(rawJson);
    if (!parsed || parsed.format!=='polyglot-backup-v1' || (!Array.isArray(parsed.srs_cards) && parsed.mode!=='web')) {
      throw new Error('Nội dung sao lưu JSON không hợp lệ');
    }

    if(mode==='replace' && isTauri() && parsed.mode==='web')throw Error('Hãy chọn Nhập & Gộp khi chuyển từ trình duyệt.');
    const clientState = (parsed.client_state || {}) as Record<string, unknown>;
    if(mode==='replace')readStudy(k=>clientState[k]);
    const currentKey = JSON.parse(localStorage.getItem('pg_settings') || '{}').aiKey || '';
    if(mode==='merge'){
      mergeClientState(clientState,localStorage);
      for(const [key,val] of Object.entries(clientState)){
        const existing=localStorage.getItem(key);
        if(!existing||typeof val!=='string')continue;
        if(key===grammarKey)clientState[key]=JSON.stringify(mergeGrammar(JSON.parse(existing),JSON.parse(val)));
        if(key.startsWith('pg_daily_'))clientState[key]=JSON.stringify(mergeJournals(JSON.parse(existing),JSON.parse(val)));
        if(key==='pg_settings' || key==='pg_active_pack')delete clientState[key];
      }
    }
    const nativeMessage = isTauri()?await tauriInvoke<string>('import_progress_json',{jsonStr:rawJson,mode}):null;
    if (typeof clientState.pg_settings === 'string') {
      clientState.pg_settings = JSON.stringify({...JSON.parse(clientState.pg_settings),aiKey:currentKey});
    } else if(mode==='replace' && currentKey) clientState.pg_settings = JSON.stringify({aiKey:currentKey});
    if (typeof localStorage !== 'undefined') {
      if (mode === 'replace') {
        const toRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.startsWith('pg_')) toRemove.push(k);
        }
        toRemove.forEach((k) => localStorage.removeItem(k));
      }
      for (const [key, val] of Object.entries(clientState)) {
        if (typeof val !== 'string' || !key.startsWith('pg_')) continue;
        if (
          mode === 'merge' &&
          (key.startsWith('pg_art_stars_') || key.startsWith('pg_media_read_'))
        ) {
          try {
            const cur = JSON.parse(localStorage.getItem(key) || '[]');
            const inc = JSON.parse(val);
            if (Array.isArray(cur) && Array.isArray(inc)) {
              localStorage.setItem(key, JSON.stringify(Array.from(new Set([...cur, ...inc]))));
              continue;
            }
          } catch {
            // fallback overwrite
          }
        }
        localStorage.setItem(key, val);
      }
    }

    if(nativeMessage!==null)return nativeMessage;
    return `Đã khôi phục ${Object.keys(clientState).length} mục tiến độ trình duyệt.`;
  },
};

const DIRECT_CORS_HOSTS = /\.(?:wikipedia|wikimedia|wikisource)\.org$/;
const isLocalDevHost = () =>
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

const assetUrlCache = new Map<string, string>();
