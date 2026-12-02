import type {
  ArticleItem,
  DashboardSummary,
  DictEntry,
  ExamPaper,
  ExamSummary,
  MediaItem,
  PackSummary,
  SrsCard,
  TokenSpan,
  VocabBook,
  VocabItem,
} from './types';

interface TauriInternals {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

const isTauri = () => typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__?.invoke);

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return window.__TAURI_INTERNALS__!.invoke<T>(cmd, args);
}

// --- Lightweight Web/Browser Dev Fallback (uses packs/*/sample_seed.json + localStorage) ---
const SEED_PACK_IDS = ['ja', 'en'];
const webPackCache = new Map<string, { summary: PackSummary; seed: any }>();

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
  const seed = await fetchJson<any>(`/packs/${packId}/sample_seed.json`, {});
  const entry = {
    summary: { manifest, blueprint, highlight_rules, sources, has_content_db: false } as PackSummary,
    seed,
  };
  webPackCache.set(packId, entry);
  return entry;
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function tokenizeFallback(text: string, summary: PackSummary): TokenSpan[] {
  if (!text) return [];
  const rules = summary.highlight_rules.groups || [];
  const patterns: Array<{ pat: string; g: typeof rules[number] }> = [];
  for (const g of rules) {
    for (const p of g.patterns || []) {
      if (p.trim()) patterns.push({ pat: p, g });
    }
  }
  patterns.sort((a, b) => b.pat.length - a.pat.length);
  const ci = summary.manifest.script_type === 'space_delimited';
  const lower = ci ? text.toLowerCase() : '';
  const out: TokenSpan[] = [];
  let pos = 0;
  let plainStart = 0;

  while (pos < text.length) {
    let hit: { len: number; g: typeof rules[number] } | null = null;
    for (const { pat, g } of patterns) {
      const target = ci ? pat.toLowerCase() : pat;
      const slice = ci ? lower.slice(pos, pos + target.length) : text.slice(pos, pos + target.length);
      if (slice === target) {
        if (ci) {
          const prev = pos > 0 ? text[pos - 1] : ' ';
          const next = pos + target.length < text.length ? text[pos + target.length] : ' ';
          if (/[a-z0-9]/i.test(prev) || /[a-z0-9]/i.test(next)) continue;
        }
        hit = { len: target.length, g };
        break;
      }
    }
    if (hit) {
      if (pos > plainStart) {
        out.push({ text: text.slice(plainStart, pos), group_id: null, group_label: null, color: null, bg: null });
      }
      out.push({
        text: text.slice(pos, pos + hit.len),
        group_id: hit.g.id,
        group_label: hit.g.label,
        color: hit.g.color,
        bg: hit.g.bg,
      });
      pos += hit.len;
      plainStart = pos;
    } else {
      pos += 1;
    }
  }
  if (plainStart < text.length) {
    out.push({ text: text.slice(plainStart), group_id: null, group_label: null, color: null, bg: null });
  }
  return out;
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
      vocab_total: (seed.vocab_items || []).length,
      vocab_unknown: markVals.filter((v) => v === 'unknown').length,
      vocab_known: markVals.filter((v) => v === 'known').length,
      articles_total: (seed.articles || []).length,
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
    if (isTauri()) {
      return tauriInvoke<VocabItem[]>('query_vocab', {
        packId,
        bookId: opts.bookId ?? null,
        search: opts.search ?? null,
        onlyUnknown: Boolean(opts.onlyUnknown),
        limit: opts.limit ?? 150,
        offset: opts.offset ?? 0,
      });
    }
    const { seed } = await loadWebPack(packId);
    const marks = lsGet<Record<string, string>>(`pg_marks_${packId}`, {});
    const q = (opts.search || '').trim().toLowerCase();
    return (seed.vocab_items || [])
      .map((v: any) => ({ ...v, mark_status: marks[v.id] || 'unmarked' }))
      .filter((v: VocabItem) => {
        if (opts.bookId && opts.bookId !== 'ALL') {
          const hit = (v.sources || []).some((s: any) => Array.isArray(s) && s[0] === opts.bookId);
          if (!hit) return false;
        }
        if (opts.onlyUnknown && v.mark_status !== 'unknown') return false;
        if (q && !`${v.word} ${v.reading} ${v.etymology} ${v.meaning}`.toLowerCase().includes(q)) return false;
        return true;
      });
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
    const { seed } = await loadWebPack(packId);
    const done = lsGet<Record<string, boolean>>(`pg_art_${packId}`, {});
    const q = (search || '').trim().toLowerCase();
    return (seed.articles || [])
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
    lsSet(`pg_art_${packId}`, done);
  },

  async tokenizeText(packId: string, text: string): Promise<TokenSpan[]> {
    if (isTauri()) return tauriInvoke<TokenSpan[]>('tokenize_text', { packId, text });
    const { summary } = await loadWebPack(packId);
    return tokenizeFallback(text, summary);
  },

  async lookupDict(packId: string, term: string): Promise<DictEntry[]> {
    if (isTauri()) return tauriInvoke<DictEntry[]>('lookup_dict', { packId, term });
    const { seed } = await loadWebPack(packId);
    const q = term.trim().toLowerCase();
    if (!q) return [];
    const dictHits: DictEntry[] = (seed.dict_entries || []).filter(
      (d: DictEntry) => d.headword.toLowerCase().includes(q) || d.reading.toLowerCase().includes(q),
    );
    const vocabHits: DictEntry[] = (seed.vocab_items || [])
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
    const { seed } = await loadWebPack(packId);
    const found = (seed.exams || []).find((e: any) => e.id === examId);
    if (!found) throw new Error(`Exam ${examId} not found`);
    return found;
  },

  async buildRandomExam(packId: string, kind: string): Promise<ExamPaper> {
    if (isTauri()) return tauriInvoke<ExamPaper>('build_random_exam', { packId, kind });
    const { seed } = await loadWebPack(packId);
    const list = (seed.exams || []).filter((e: any) => e.kind === kind);
    if (!list.length) throw new Error('No exams available');
    return { ...list[0], id: `random-${kind}`, label: 'Đề bốc ngẫu nhiên' };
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
    const attempts = lsGet<Array<{ ok: boolean }>>(`pg_attempts_${packId}`, []);
    attempts.push({ ok: payload.isCorrect });
    lsSet(`pg_attempts_${packId}`, attempts);
  },

  async listMedia(packId: string): Promise<MediaItem[]> {
    if (isTauri()) return tauriInvoke<MediaItem[]>('list_media', { packId });
    const { seed } = await loadWebPack(packId);
    return seed.media_items || [];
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
};

const assetUrlCache = new Map<string, string>();
