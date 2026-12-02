import type { FixedTerm, HighlightGroup, HighlightRules, TokenSpan } from './types';

const AMBIGUOUS_CLAUSE_NOUNS = new Set([
  '事実',
  '実際',
  '結局',
  '基本',
  '原則',
  '結果',
  '本来',
  '一方',
  '現在',
]);

const CAT_VISUAL: Record<string, { id: string; label: string; color: string; bg: string }> = {
  tl: { id: 'onomatopoeia', label: 'Từ láy', color: '#d97706', bg: 'rgba(217, 119, 6, 0.16)' },
  pt: { id: 'adverb', label: 'Phó từ', color: '#2563eb', bg: 'rgba(37, 99, 235, 0.16)' },
  tn: { id: 'connector', label: 'Từ nối', color: '#059669', bg: 'rgba(5, 150, 105, 0.16)' },
  np: { id: 'grammar', label: 'Ngữ pháp', color: '#9333ea', bg: 'rgba(147, 51, 234, 0.16)' },
};

const HIRAGANA_RE = /^[\u3040-\u309f]+$/;
const SINGLE_HIRAGANA_RE = /^[\u3040-\u309f]$/;
const KANJI_RE = /^[\u4e00-\u9faf々〆ヶ]$/;
const CLAUSE_DELIM_RE = /^[\s。、「」『』（）()・！？：―—,.]$/;
const PARTICLE_PREV_RE = /^[はがもをにでてとへ]$/;
const NOUN_NEXT_BLOCK_RE = /^[的をがのへ性論化]$/;

function pushPlain(out: TokenSpan[], text: string): void {
  if (!text) return;
  out.push({ text, group_id: null, group_label: null, color: null, bg: null });
}

function prevNonSpaceChar(text: string, pos: number): string {
  for (let i = pos - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (ch !== ' ' && ch !== '\t' && ch !== '\u3000') return ch;
  }
  return '';
}

export function isValidFixedContext(text: string, pos: number, end: number, ft: FixedTerm): boolean {
  const prev = pos > 0 ? text[pos - 1] : '';
  const next = end < text.length ? text[end] : '';
  const charLen = Array.from(ft.term).length;

  if (ft.is_suffix) {
    if (!prev || /\s/.test(prev) || /^[。「『（(\n]$/.test(prev)) return false;
    if (prev === '、' && charLen <= 4) return false;
    return true;
  }

  if (AMBIGUOUS_CLAUSE_NOUNS.has(ft.term)) {
    const prevNonWs = prevNonSpaceChar(text, pos);
    const clauseStart = !prevNonWs || CLAUSE_DELIM_RE.test(prevNonWs);
    if (!clauseStart) return false;
    if (next && (KANJI_RE.test(next) || NOUN_NEXT_BLOCK_RE.test(next))) return false;
    return true;
  }

  if (ft.cat === 'tn' && charLen <= 3) {
    const prevNonWs = prevNonSpaceChar(text, pos);
    return !prevNonWs || CLAUSE_DELIM_RE.test(prevNonWs);
  }

  if (charLen <= 3 && HIRAGANA_RE.test(ft.term)) {
    if (prev === 'っ' || prev === 'ー') return false;
    if (prev && SINGLE_HIRAGANA_RE.test(prev) && !PARTICLE_PREV_RE.test(prev)) return false;
    if (charLen === 2 && next === 'っ') return false;
  }

  return true;
}

export function tokenizeWithFixedTerms(
  text: string,
  scriptType: string,
  rules: HighlightRules,
  fixedTerms: FixedTerm[] = [],
  allowedLevels?: string[],
): TokenSpan[] {
  if (!text) return [];

  const groups = rules.groups || [];
  if (fixedTerms.length > 0 && scriptType !== 'space_delimited') {
    return tokenizeCjkWithFixed(text, groups, fixedTerms, allowedLevels);
  }

  const patterns: Array<{ pat: string; g: HighlightGroup }> = [];
  for (const g of groups) {
    for (const p of g.patterns || []) {
      if (p.trim()) patterns.push({ pat: p, g });
    }
  }
  patterns.sort((a, b) => Array.from(b.pat).length - Array.from(a.pat).length);

  const ci = scriptType === 'space_delimited';
  const lower = ci ? text.toLowerCase() : '';
  const out: TokenSpan[] = [];
  let pos = 0;
  let plainStart = 0;

  while (pos < text.length) {
    let hit: { len: number; g: HighlightGroup } | null = null;
    for (const { pat, g } of patterns) {
      const target = ci ? pat.toLowerCase() : pat;
      const hay = ci ? lower : text;
      if (hay.startsWith(target, pos)) {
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
      pushPlain(out, text.slice(plainStart, pos));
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
  pushPlain(out, text.slice(plainStart));
  return out;
}

function tokenizeCjkWithFixed(
  text: string,
  groups: HighlightGroup[],
  fixedTerms: FixedTerm[],
  allowedLevels?: string[],
): TokenSpan[] {
  const levelSet = allowedLevels && allowedLevels.length > 0 ? new Set(allowedLevels) : null;
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const buckets = new Map<string, FixedTerm[]>();
  const seen = new Set<string>();

  for (const ft of fixedTerms) {
    if (!ft.term) continue;
    if (levelSet && !levelSet.has(ft.level)) continue;
    const first = ft.term[0];
    if (!buckets.has(first)) buckets.set(first, []);
    buckets.get(first)!.push(ft);
    seen.add(ft.term);
  }

  const extraBuckets = new Map<string, Array<{ pat: string; g: HighlightGroup }>>();
  if (!levelSet) {
    for (const g of groups) {
      for (const p of g.patterns || []) {
        const pt = p.trim();
        if (pt && !seen.has(pt)) {
          const first = pt[0];
          if (!extraBuckets.has(first)) extraBuckets.set(first, []);
          extraBuckets.get(first)!.push({ pat: pt, g });
        }
      }
    }
    for (const arr of extraBuckets.values()) {
      arr.sort((a, b) => b.pat.length - a.pat.length);
    }
  }

  for (const arr of buckets.values()) {
    arr.sort((a, b) => b.term.length - a.term.length || Number(a.is_suffix) - Number(b.is_suffix));
  }

  const out: TokenSpan[] = [];
  let pos = 0;
  let plainStart = 0;

  while (pos < text.length) {
    const ch = text[pos];
    let matchedFt: FixedTerm | null = null;

    const cands = buckets.get(ch);
    if (cands) {
      for (const ft of cands) {
        if (text.startsWith(ft.term, pos) && isValidFixedContext(text, pos, pos + ft.term.length, ft)) {
          matchedFt = ft;
          break;
        }
      }
    }

    if (matchedFt) {
      pushPlain(out, text.slice(plainStart, pos));
      const vis = CAT_VISUAL[matchedFt.cat] || CAT_VISUAL.np;
      const g = groupById.get(vis.id);
      const end = pos + matchedFt.term.length;
      out.push({
        text: text.slice(pos, end),
        group_id: g?.id || vis.id,
        group_label: g?.label || vis.label,
        color: g?.color || vis.color,
        bg: g?.bg || vis.bg,
        level: matchedFt.level,
        type_label: matchedFt.type_label,
        meaning: matchedFt.meaning,
      });
      pos = end;
      plainStart = pos;
      continue;
    }

    const extraCands = extraBuckets.get(ch);
    if (extraCands) {
      let matchedExtra: { pat: string; g: HighlightGroup } | null = null;
      for (const ec of extraCands) {
        if (text.startsWith(ec.pat, pos)) {
          matchedExtra = ec;
          break;
        }
      }
      if (matchedExtra) {
        pushPlain(out, text.slice(plainStart, pos));
        const end = pos + matchedExtra.pat.length;
        out.push({
          text: text.slice(pos, end),
          group_id: matchedExtra.g.id,
          group_label: matchedExtra.g.label,
          color: matchedExtra.g.color,
          bg: matchedExtra.g.bg,
        });
        pos = end;
        plainStart = pos;
        continue;
      }
    }

    pos += 1;
  }

  pushPlain(out, text.slice(plainStart));
  return out;
}
