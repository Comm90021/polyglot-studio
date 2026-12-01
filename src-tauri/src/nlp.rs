use crate::models::{HighlightGroup, HighlightRules, TokenSpan};

/// Splits text into highlighted spans using the active pack's `highlight_rules.json`.
/// Matches longest patterns first (case-insensitive for Latin/space-delimited scripts).
pub fn tokenize_and_highlight(
    text: &str,
    script_type: &str,
    rules: &HighlightRules,
) -> Vec<TokenSpan> {
    if text.is_empty() {
        return Vec::new();
    }

    let mut patterns: Vec<(&str, &HighlightGroup)> = Vec::new();
    for g in &rules.groups {
        for p in &g.patterns {
            if !p.trim().is_empty() {
                patterns.push((p.as_str(), g));
            }
        }
    }
    // Longest match first so multi-word phrases / compound grammar match before shorter ones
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
            if pos > plain_start {
                out.push(TokenSpan {
                    text: text[plain_start..pos].to_string(),
                    group_id: None,
                    group_label: None,
                    color: None,
                    bg: None,
                });
            }
            out.push(TokenSpan {
                text: text[pos..pos + mlen].to_string(),
                group_id: Some(group.id.clone()),
                group_label: Some(group.label.clone()),
                color: Some(group.color.clone()),
                bg: Some(group.bg.clone()),
            });
            pos += mlen;
            plain_start = pos;
        } else {
            let ch = text[pos..].chars().next().unwrap();
            pos += ch.len_utf8();
        }
    }

    if plain_start < text.len() {
        out.push(TokenSpan {
            text: text[plain_start..].to_string(),
            group_id: None,
            group_label: None,
            color: None,
            bg: None,
        });
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
