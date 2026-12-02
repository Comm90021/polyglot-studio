use crate::models::{FixedTerm, HighlightGroup, HighlightRules, TokenSpan};
use std::collections::{HashMap, HashSet};

const AMBIGUOUS_CLAUSE_NOUNS: &[&str] = &[
    "事実", "実際", "結局", "基本", "原則", "結果", "本来", "一方", "現在",
];

fn push_plain(out: &mut Vec<TokenSpan>, text: &str) {
    if text.is_empty() {
        return;
    }
    out.push(TokenSpan {
        text: text.to_string(),
        group_id: None,
        group_label: None,
        color: None,
        bg: None,
        level: None,
        type_label: None,
        meaning: None,
    });
}

fn cat_visual(cat: &str) -> (&'static str, &'static str, &'static str, &'static str) {
    match cat {
        "tl" => ("onomatopoeia", "Từ láy", "#d97706", "rgba(217, 119, 6, 0.16)"),
        "pt" => ("adverb", "Phó từ", "#2563eb", "rgba(37, 99, 235, 0.16)"),
        "tn" => ("connector", "Từ nối", "#059669", "rgba(5, 150, 105, 0.16)"),
        _ => ("grammar", "Ngữ pháp", "#9333ea", "rgba(147, 51, 234, 0.16)"),
    }
}

fn is_hiragana(ch: char) -> bool {
    matches!(ch, '\u{3040}'..='\u{309f}')
}

fn is_kanji(ch: char) -> bool {
    matches!(ch, '\u{4e00}'..='\u{9faf}' | '々' | '〆' | 'ヶ')
}

fn is_clause_delim(ch: char) -> bool {
    ch.is_whitespace()
        || matches!(
            ch,
            '。' | '、' | '「' | '」' | '『' | '』' | '（' | '）' | '(' | ')' | '・' | '！' | '？' | '：' | '―' | '—' | ',' | '.'
        )
}

fn prev_non_space(before: &str) -> Option<char> {
    before.chars().rev().find(|c| *c != ' ' && *c != '\t' && *c != '\u{3000}')
}

fn prev_char(text: &str, pos: usize) -> Option<char> {
    text[..pos].chars().next_back()
}

fn next_char(text: &str, end: usize) -> Option<char> {
    text[end..].chars().next()
}

fn is_japanese_particle_prev(ch: char) -> bool {
    matches!(ch, 'は' | 'が' | 'も' | 'を' | 'に' | 'で' | 'て' | 'と' | 'へ')
}

fn is_valid_fixed_context(text: &str, pos: usize, end: usize, term: &FixedTerm) -> bool {
    let char_len = term.term.chars().count();
    let prev = prev_char(text, pos);
    let next = next_char(text, end);

    if term.is_suffix {
        // Suffix expressions must attach to a preceding token rather than starting a clause
        return match prev {
            Some(c) if !c.is_whitespace() && !matches!(c, '。' | '「' | '『' | '（' | '(' | '\n') => {
                !(c == '、' && char_len <= 4)
            }
            _ => false,
        };
    }

    if AMBIGUOUS_CLAUSE_NOUNS.contains(&term.term.as_str()) {
        let clause_start = prev_non_space(&text[..pos])
            .map(is_clause_delim)
            .unwrap_or(true);
        if !clause_start {
            return false;
        }
        if let Some(nc) = next {
            if is_kanji(nc) || matches!(nc, '的' | 'を' | 'が' | 'の' | 'へ' | '性' | '論' | '化') {
                return false;
            }
        }
        return true;
    }

    if term.cat == "tn" && char_len <= 3 {
        let clause_start = prev_non_space(&text[..pos])
            .map(is_clause_delim)
            .unwrap_or(true);
        if !clause_start {
            return false;
        }
        return true;
    }

    if char_len <= 3 && term.term.chars().all(is_hiragana) {
        if let Some(pc) = prev {
            if pc == 'っ' || pc == 'ー' {
                return false;
            }
            if is_hiragana(pc) && !is_japanese_particle_prev(pc) {
                return false;
            }
        }
        if char_len == 2 {
            if let Some(nc) = next {
                if nc == 'っ' {
                    return false;
                }
            }
        }
    }

    true
}

/// Splits text into highlighted spans using the active pack's `highlight_rules.json`.
/// Kept for compatibility with space-delimited packs and unit tests.
pub fn tokenize_and_highlight(
    text: &str,
    script_type: &str,
    rules: &HighlightRules,
) -> Vec<TokenSpan> {
    tokenize_with_fixed_terms(text, script_type, rules, &[], None)
}

/// Splits text using the pack's full `fixed_terms` database (with Japanese context guards)
/// merged with any additional `highlight_rules.json` patterns.
pub fn tokenize_with_fixed_terms(
    text: &str,
    script_type: &str,
    rules: &HighlightRules,
    fixed_terms: &[FixedTerm],
    allowed_levels: Option<&[String]>,
) -> Vec<TokenSpan> {
    if text.is_empty() {
        return Vec::new();
    }

    if !fixed_terms.is_empty() && script_type != "space_delimited" {
        return tokenize_cjk_with_fixed(text, rules, fixed_terms, allowed_levels);
    }

    let mut patterns: Vec<(&str, &HighlightGroup)> = Vec::new();
    for g in &rules.groups {
        for p in &g.patterns {
            if !p.trim().is_empty() {
                patterns.push((p.as_str(), g));
            }
        }
    }
    patterns.sort_by(|a, b| b.0.chars().count().cmp(&a.0.chars().count()));

    let case_insensitive = script_type == "space_delimited";
    let lower_text = if case_insensitive {
        text.to_lowercase()
    } else {
        String::new()
    };

    let mut out = Vec::new();
    let mut pos = 0;
    let mut plain_start = 0;

    while pos < text.len() {
        let mut matched: Option<(usize, &HighlightGroup)> = None;

        for (pat, group) in &patterns {
            let pat_len = pat.len();
            if case_insensitive {
                let pat_lower = pat.to_lowercase();
                if lower_text[pos..].starts_with(&pat_lower) {
                    let before_ok = pos == 0
                        || !text[..pos]
                            .chars()
                            .next_back()
                            .map(|c| c.is_alphanumeric())
                            .unwrap_or(false);
                    let after_pos = pos + pat_lower.len();
                    let after_ok = after_pos >= text.len()
                        || !text[after_pos..]
                            .chars()
                            .next()
                            .map(|c| c.is_alphanumeric())
                            .unwrap_or(false);
                    if before_ok && after_ok {
                        matched = Some((pat_lower.len(), group));
                        break;
                    }
                }
            } else if text[pos..].starts_with(pat) {
                matched = Some((pat_len, group));
                break;
            }
        }

        if let Some((mlen, group)) = matched {
            push_plain(&mut out, &text[plain_start..pos]);
            out.push(TokenSpan {
                text: text[pos..pos + mlen].to_string(),
                group_id: Some(group.id.clone()),
                group_label: Some(group.label.clone()),
                color: Some(group.color.clone()),
                bg: Some(group.bg.clone()),
                level: None,
                type_label: None,
                meaning: None,
            });
            pos += mlen;
            plain_start = pos;
        } else {
            let ch = text[pos..].chars().next().unwrap();
            pos += ch.len_utf8();
        }
    }

    push_plain(&mut out, &text[plain_start..]);
    out
}

fn tokenize_cjk_with_fixed(
    text: &str,
    rules: &HighlightRules,
    fixed_terms: &[FixedTerm],
    allowed_levels: Option<&[String]>,
) -> Vec<TokenSpan> {
    let level_set: Option<HashSet<&str>> = allowed_levels
        .filter(|lv| !lv.is_empty())
        .map(|lv| lv.iter().map(|s| s.as_str()).collect());

    let group_by_id: HashMap<&str, &HighlightGroup> =
        rules.groups.iter().map(|g| (g.id.as_str(), g)).collect();

    let mut buckets: HashMap<char, Vec<&FixedTerm>> = HashMap::new();
    let mut seen: HashSet<&str> = HashSet::new();

    for ft in fixed_terms {
        if ft.term.is_empty() {
            continue;
        }
        if let Some(ref set) = level_set {
            if !set.contains(ft.level.as_str()) {
                continue;
            }
        }
        if let Some(first) = ft.term.chars().next() {
            buckets.entry(first).or_default().push(ft);
            seen.insert(ft.term.as_str());
        }
    }

    // Also include extra rule patterns not already covered by fixed_terms when no level filter hides them
    let mut extra_buckets: HashMap<char, Vec<(&str, &HighlightGroup)>> = HashMap::new();
    if level_set.is_none() {
        for g in &rules.groups {
            for p in &g.patterns {
                let pt = p.trim();
                if !pt.is_empty() && !seen.contains(pt) {
                    if let Some(first) = pt.chars().next() {
                        extra_buckets.entry(first).or_default().push((pt, g));
                    }
                }
            }
        }
        for vec in extra_buckets.values_mut() {
            vec.sort_by(|a, b| b.0.chars().count().cmp(&a.0.chars().count()));
        }
    }

    for vec in buckets.values_mut() {
        vec.sort_by(|a, b| {
            b.term
                .chars()
                .count()
                .cmp(&a.term.chars().count())
                .then(a.is_suffix.cmp(&b.is_suffix))
        });
    }

    let mut out = Vec::new();
    let mut pos = 0;
    let mut plain_start = 0;

    while pos < text.len() {
        let ch = text[pos..].chars().next().unwrap();
        let mut matched_ft: Option<&FixedTerm> = None;

        if let Some(cands) = buckets.get(&ch) {
            for &ft in cands {
                if text[pos..].starts_with(&ft.term)
                    && is_valid_fixed_context(text, pos, pos + ft.term.len(), ft)
                {
                    matched_ft = Some(ft);
                    break;
                }
            }
        }

        if let Some(ft) = matched_ft {
            push_plain(&mut out, &text[plain_start..pos]);
            let (def_id, def_label, def_color, def_bg) = cat_visual(&ft.cat);
            let group = group_by_id.get(def_id);
            let end = pos + ft.term.len();
            out.push(TokenSpan {
                text: text[pos..end].to_string(),
                group_id: Some(group.map(|g| g.id.clone()).unwrap_or_else(|| def_id.into())),
                group_label: Some(group.map(|g| g.label.clone()).unwrap_or_else(|| def_label.into())),
                color: Some(group.map(|g| g.color.clone()).unwrap_or_else(|| def_color.into())),
                bg: Some(group.map(|g| g.bg.clone()).unwrap_or_else(|| def_bg.into())),
                level: Some(ft.level.clone()),
                type_label: Some(ft.type_label.clone()),
                meaning: Some(ft.meaning.clone()),
            });
            pos = end;
            plain_start = pos;
            continue;
        }

        if let Some(cands) = extra_buckets.get(&ch) {
            let mut matched_extra: Option<(&str, &HighlightGroup)> = None;
            for &(pat, g) in cands {
                if text[pos..].starts_with(pat) {
                    matched_extra = Some((pat, g));
                    break;
                }
            }
            if let Some((pat, g)) = matched_extra {
                push_plain(&mut out, &text[plain_start..pos]);
                let end = pos + pat.len();
                out.push(TokenSpan {
                    text: text[pos..end].to_string(),
                    group_id: Some(g.id.clone()),
                    group_label: Some(g.label.clone()),
                    color: Some(g.color.clone()),
                    bg: Some(g.bg.clone()),
                    level: None,
                    type_label: None,
                    meaning: None,
                });
                pos = end;
                plain_start = pos;
                continue;
            }
        }

        pos += ch.len_utf8();
    }

    push_plain(&mut out, &text[plain_start..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_ft(term: &str, level: &str, cat: &str, is_suffix: bool) -> FixedTerm {
        FixedTerm {
            term: term.into(),
            level: level.into(),
            cat: cat.into(),
            type_label: format!("Nhóm {}", cat),
            meaning: format!("Nghĩa {}", term),
            sample_id: String::new(),
            is_suffix,
        }
    }

    #[test]
    fn highlights_japanese_and_english_uniformly() {
        let ja_rules = HighlightRules {
            pack_id: "ja".into(),
            groups: vec![HighlightGroup {
                id: "connector".into(),
                label: "Từ nối".into(),
                color: "#059669".into(),
                bg: "rgba(5,150,105,0.16)".into(),
                patterns: vec!["ところが".into()],
            }],
        };
        let spans = tokenize_and_highlight("今日は雨。ところが、出かけた。", "cjk_no_space", &ja_rules);
        assert!(spans.iter().any(|s| s.text == "ところが" && s.group_id.as_deref() == Some("connector")));

        let en_rules = HighlightRules {
            pack_id: "en".into(),
            groups: vec![HighlightGroup {
                id: "phrasal".into(),
                label: "Phrasal Verb".into(),
                color: "#d97706".into(),
                bg: "rgba(217,119,6,0.16)".into(),
                patterns: vec!["carry out".into()],
            }],
        };
        let en_spans = tokenize_and_highlight("We will carry out tests.", "space_delimited", &en_rules);
        assert!(en_spans.iter().any(|s| s.text == "carry out" && s.group_id.as_deref() == Some("phrasal")));
    }

    #[test]
    fn respects_fixed_term_context_boundaries_and_levels() {
        let rules = HighlightRules {
            pack_id: "ja".into(),
            groups: vec![],
        };
        let fixed = vec![
            mk_ft("せざるを得ない", "N2", "np", true),
            mk_ft("それに伴い", "N2", "np", false),
            mk_ft("一方", "N3", "tn", false),
            mk_ft("事実", "N1", "pt", false),
            mk_ft("では", "N4", "tn", false),
            mk_ft("もう", "N5", "pt", false),
            mk_ft("すぐ", "N5", "pt", false),
            mk_ft("よく", "N5", "pt", false),
        ];

        let s1 = tokenize_with_fixed_terms(
            "日本では一方的な決定を実施せざるを得ない。一方、もう帰った。すぐ始める。では、確認しよう。おもうし、つよく押す。事実を確認し、事実、効果がある。",
            "cjk_no_space",
            &rules,
            &fixed,
            None,
        );
        let hl: Vec<&str> = s1.iter().filter(|s| s.group_id.is_some()).map(|s| s.text.as_str()).collect();
        // Check positives & verify ambiguous/false matches inside words are excluded
        assert!(hl.contains(&"せざるを得ない"));
        assert!(hl.contains(&"一方"));
        assert!(hl.contains(&"もう"));
        assert!(hl.contains(&"すぐ"));
        assert!(hl.contains(&"では"));
        assert!(hl.contains(&"事実"));
        assert_eq!(hl.iter().filter(|&&t| t == "よく").count(), 0);
        assert_eq!(hl.iter().filter(|&&t| t == "では").count(), 1);
        assert_eq!(hl.iter().filter(|&&t| t == "一方").count(), 1);
        assert_eq!(hl.iter().filter(|&&t| t == "事実").count(), 1);
        assert_eq!(hl.iter().filter(|&&t| t == "もう").count(), 1);
        assert_eq!(hl.iter().filter(|&&t| t == "すぐ").count(), 1);

        let only_n2 = tokenize_with_fixed_terms(
            "それに伴い対応せざるを得ない。では、帰る。",
            "cjk_no_space",
            &rules,
            &fixed,
            Some(&["N2".to_string()]),
        );
        let hl_n2: Vec<&str> = only_n2.iter().filter(|s| s.group_id.is_some()).map(|s| s.text.as_str()).collect();
        assert_eq!(hl_n2, vec!["それに伴い", "せざるを得ない"]);
    }
}
