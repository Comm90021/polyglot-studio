use crate::exam_engine::EvidencePoint;
use crate::models::*;
use crate::srs::{next_state, SrsState};
use chrono::{NaiveDate, Utc};
use rand::seq::SliceRandom;
use rand::thread_rng;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const CONTENT_SCHEMA: &str = include_str!("../../packs/_schema/content_db.sql");
const PROGRESS_SCHEMA: &str = include_str!("../../packs/_schema/progress_db.sql");

pub fn open_progress_db(app_data_dir: &Path) -> Result<Connection, String> {
    fs::create_dir_all(app_data_dir)
        .map_err(|e| format!("Cannot create data dir {}: {}", app_data_dir.display(), e))?;
    let db_path = app_data_dir.join("progress.sqlite");
    let conn = Connection::open(&db_path)
        .map_err(|e| format!("Cannot open progress.sqlite: {}", e))?;
    conn.execute_batch(PROGRESS_SCHEMA)
        .map_err(|e| format!("Failed to init progress schema: {}", e))?;
    Ok(conn)
}

pub fn ensure_pack_content_db(pack_dir: &Path, writable_cache_dir: &Path) -> Result<PathBuf, String> {
    let direct_db = pack_dir.join("content.sqlite");
    if direct_db.is_file() {
        return Ok(direct_db);
    }

    let pack_id = pack_dir
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "default".into());
    let cached_db = writable_cache_dir.join(format!("{}_seed.sqlite", pack_id));
    if cached_db.is_file() {
        return Ok(cached_db);
    }

    fs::create_dir_all(writable_cache_dir)
        .map_err(|e| format!("Cannot create cache dir: {}", e))?;
    let conn = Connection::open(&cached_db)
        .map_err(|e| format!("Cannot create seed db: {}", e))?;
    conn.execute_batch(CONTENT_SCHEMA)
        .map_err(|e| format!("Cannot init content schema: {}", e))?;

    let seed_path = pack_dir.join("sample_seed.json");
    if seed_path.is_file() {
        let raw = fs::read_to_string(&seed_path)
            .map_err(|e| format!("Failed reading sample_seed.json: {}", e))?;
        let seed: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid sample_seed.json: {}", e))?;
        seed_into_conn(&conn, &seed)?;
    }

    Ok(cached_db)
}

fn seed_into_conn(conn: &Connection, seed: &Value) -> Result<(), String> {
    if let Some(books) = seed.get("vocab_books").and_then(|v| v.as_array()) {
        for b in books {
            conn.execute(
                "INSERT OR REPLACE INTO vocab_books(id, name, level, sort_order) VALUES (?1,?2,?3,?4)",
                params![
                    b["id"].as_str().unwrap_or(""),
                    b["name"].as_str().unwrap_or(""),
                    b["level"].as_str().unwrap_or(""),
                    b["sort_order"].as_i64().unwrap_or(0)
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    if let Some(items) = seed.get("vocab_items").and_then(|v| v.as_array()) {
        for v in items {
            conn.execute(
                "INSERT OR REPLACE INTO vocab_items(id, word, reading, etymology, meaning, synonyms, antonyms, related, usage_note, extra_json, sources_json, exam_refs_json)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    v["id"].as_str().unwrap_or(""),
                    v["word"].as_str().unwrap_or(""),
                    v["reading"].as_str().unwrap_or(""),
                    v["etymology"].as_str().unwrap_or(""),
                    v["meaning"].as_str().unwrap_or(""),
                    v["synonyms"].as_str().unwrap_or(""),
                    v["antonyms"].as_str().unwrap_or(""),
                    v["related"].as_str().unwrap_or(""),
                    v["usage_note"].as_str().unwrap_or(""),
                    v.get("extra").unwrap_or(&Value::Array(vec![])).to_string(),
                    v.get("sources").unwrap_or(&Value::Array(vec![])).to_string(),
                    v.get("exam_refs").unwrap_or(&Value::Array(vec![])).to_string()
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    if let Some(articles) = seed.get("articles").and_then(|v| v.as_array()) {
        for a in articles {
            conn.execute(
                "INSERT OR REPLACE INTO articles(id, source_pack, level, title, meta, body_text, translation, notes_json, questions_json, audio_ref)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
                params![
                    a["id"].as_str().unwrap_or(""),
                    a["source_pack"].as_str().unwrap_or("sample"),
                    a["level"].as_str().unwrap_or(""),
                    a["title"].as_str().unwrap_or(""),
                    a["meta"].as_str().unwrap_or(""),
                    a["body_text"].as_str().unwrap_or(""),
                    a["translation"].as_str().unwrap_or(""),
                    a.get("notes").unwrap_or(&Value::Array(vec![])).to_string(),
                    a.get("questions").unwrap_or(&Value::Array(vec![])).to_string(),
                    a["audio_ref"].as_str().unwrap_or("")
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    if let Some(exams) = seed.get("exams").and_then(|v| v.as_array()) {
        for ex in exams {
            let exam_id = ex["id"].as_str().unwrap_or("");
            conn.execute(
                "INSERT OR REPLACE INTO exams(id, level, year, month, label, kind, blueprint_ref) VALUES (?1,?2,?3,?4,?5,?6,'default')",
                params![
                    exam_id,
                    ex["level"].as_str().unwrap_or(""),
                    ex["year"].as_i64().unwrap_or(0),
                    ex["month"].as_i64().unwrap_or(0),
                    ex["label"].as_str().unwrap_or(""),
                    ex["kind"].as_str().unwrap_or("reading_grammar")
                ],
            )
            .map_err(|e| e.to_string())?;

            if let Some(secs) = ex.get("sections").and_then(|v| v.as_array()) {
                for (si, sec) in secs.iter().enumerate() {
                    let sec_key = sec["key"].as_str().unwrap_or("lang");
                    let sec_id = format!("{}:{}", exam_id, sec_key);
                    conn.execute(
                        "INSERT OR REPLACE INTO exam_sections(id, exam_id, key, label, label_vi, duration_sec, max_score, sort_order)
                         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                        params![
                            sec_id,
                            exam_id,
                            sec_key,
                            sec["label"].as_str().unwrap_or(""),
                            sec["label_vi"].as_str().unwrap_or(""),
                            sec["duration_sec"].as_i64().unwrap_or(0),
                            sec["max_score"].as_i64().unwrap_or(60),
                            si as i64
                        ],
                    )
                    .map_err(|e| e.to_string())?;

                    if let Some(groups) = sec.get("groups").and_then(|v| v.as_array()) {
                        for (gi, grp) in groups.iter().enumerate() {
                            let gno = grp["group_no"].as_i64().unwrap_or((gi + 1) as i64);
                            let gid = format!("{}:g{}", sec_id, gno);
                            conn.execute(
                                "INSERT OR REPLACE INTO exam_groups(id, section_id, group_no, kind, kind_native, instruction, intro_audio, sort_order)
                                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                                params![
                                    gid,
                                    sec_id,
                                    gno,
                                    grp["kind"].as_str().unwrap_or(""),
                                    grp["kind_native"].as_str().unwrap_or(""),
                                    grp["instruction"].as_str().unwrap_or(""),
                                    grp["intro_audio"].as_str().unwrap_or(""),
                                    gi as i64
                                ],
                            )
                            .map_err(|e| e.to_string())?;

                            if let Some(qs) = grp.get("questions").and_then(|v| v.as_array()) {
                                for q in qs {
                                    conn.execute(
                                        "INSERT OR REPLACE INTO exam_questions(id, group_id, exam_id, q_no, prompt_html, prompt_vi, options_json, answer_index, explanation, grammar_note, audio_ref, duration_sec, answer_gap_sec, script_json, traps_vi, vocab_json, passage_id, passage_html, passage_vi, cue_text)
                                         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)",
                                        params![
                                            q["id"].as_str().unwrap_or(""),
                                            gid,
                                            exam_id,
                                            q["no"].as_str().unwrap_or("1"),
                                            q["prompt_html"].as_str().unwrap_or(""),
                                            q["prompt_vi"].as_str().unwrap_or(""),
                                            q.get("options").unwrap_or(&Value::Array(vec![])).to_string(),
                                            q["answer_index"].as_i64().unwrap_or(1),
                                            q["explanation"].as_str().unwrap_or(""),
                                            q["grammar_note"].as_str().unwrap_or(""),
                                            q["audio_ref"].as_str().unwrap_or(""),
                                            q["duration_sec"].as_f64().unwrap_or(0.0),
                                            q["answer_gap_sec"].as_f64().unwrap_or(0.0),
                                            q.get("script").unwrap_or(&Value::Array(vec![])).to_string(),
                                            q["traps_vi"].as_str().unwrap_or(""),
                                            q.get("vocab").unwrap_or(&Value::Array(vec![])).to_string(),
                                            q["passage_id"].as_str().unwrap_or(""),
                                            q["passage_html"].as_str().unwrap_or(""),
                                            q["passage_vi"].as_str().unwrap_or(""),
                                            q["cue_text"].as_str().unwrap_or("")
                                        ],
                                    )
                                    .map_err(|e| e.to_string())?;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if let Some(dicts) = seed.get("dict_entries").and_then(|v| v.as_array()) {
        for d in dicts {
            conn.execute(
                "INSERT INTO dict_entries(headword, reading, pos, glosses_json, freq_rank) VALUES (?1,?2,?3,?4,?5)",
                params![
                    d["headword"].as_str().unwrap_or(""),
                    d["reading"].as_str().unwrap_or(""),
                    d["pos"].as_str().unwrap_or(""),
                    d.get("glosses").unwrap_or(&Value::Array(vec![])).to_string(),
                    d["freq_rank"].as_i64().unwrap_or(999999)
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    if let Some(media) = seed.get("media_items").and_then(|v| v.as_array()) {
        for m in media {
            conn.execute(
                "INSERT OR REPLACE INTO media_items(id, title, kind, level, url, audio_ref, transcript_json, notes)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                params![
                    m["id"].as_str().unwrap_or(""),
                    m["title"].as_str().unwrap_or(""),
                    m["kind"].as_str().unwrap_or("youtube"),
                    m["level"].as_str().unwrap_or(""),
                    m["url"].as_str().unwrap_or(""),
                    m["audio_ref"].as_str().unwrap_or(""),
                    m.get("transcript").unwrap_or(&Value::Array(vec![])).to_string(),
                    m["notes"].as_str().unwrap_or("")
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}

pub fn query_vocab_books(content: &Connection) -> Result<Vec<VocabBook>, String> {
    let mut stmt = content
        .prepare("SELECT id, name, level, sort_order FROM vocab_books ORDER BY sort_order, id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(VocabBook {
                id: r.get(0)?,
                name: r.get(1)?,
                level: r.get(2)?,
                sort_order: r.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn query_vocab(
    content: &Connection,
    progress: &Connection,
    pack_id: &str,
    book_id: Option<&str>,
    search: Option<&str>,
    only_unknown: bool,
    limit: usize,
    offset: usize,
) -> Result<Vec<VocabItem>, String> {
    let mut marks: HashMap<String, String> = HashMap::new();
    {
        let mut mstmt = progress
            .prepare("SELECT vocab_id, status FROM vocab_marks WHERE pack_id = ?1")
            .map_err(|e| e.to_string())?;
        let mrows = mstmt
            .query_map([pack_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for row in mrows.flatten() {
            marks.insert(row.0, row.1);
        }
    }

    let search_lower = search.unwrap_or("").trim().to_lowercase();
    let mut stmt = content
        .prepare("SELECT id, word, reading, etymology, meaning, synonyms, antonyms, related, usage_note, extra_json, sources_json, exam_refs_json FROM vocab_items")
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            let extra_s: String = r.get(9)?;
            let src_s: String = r.get(10)?;
            let refs_s: String = r.get(11)?;
            Ok(VocabItem {
                id,
                word: r.get(1)?,
                reading: r.get(2)?,
                etymology: r.get(3)?,
                meaning: r.get(4)?,
                synonyms: r.get(5)?,
                antonyms: r.get(6)?,
                related: r.get(7)?,
                usage_note: r.get(8)?,
                extra: serde_json::from_str(&extra_s).unwrap_or_default(),
                sources: serde_json::from_str(&src_s).unwrap_or_default(),
                exam_refs: serde_json::from_str(&refs_s).unwrap_or_default(),
                mark_status: "unmarked".into(),
            })
        })
        .map_err(|e| e.to_string())?;

    let mut filtered = Vec::new();
    for mut item in rows.flatten() {
        let status = marks.get(&item.id).cloned().unwrap_or_else(|| "unmarked".into());
        item.mark_status = status.clone();

        if let Some(b) = book_id {
            if !b.is_empty() && b != "ALL" {
                let in_book = item.sources.iter().any(|s| {
                    s.as_array()
                        .and_then(|arr| arr.first())
                        .and_then(|v| v.as_str())
                        == Some(b)
                });
                if !in_book {
                    continue;
                }
            }
        }

        if only_unknown && status != "unknown" {
            continue;
        }

        if !search_lower.is_empty() {
            let hay = format!(
                "{} {} {} {}",
                item.word.to_lowercase(),
                item.reading.to_lowercase(),
                item.etymology.to_lowercase(),
                item.meaning.to_lowercase()
            );
            if !hay.contains(&search_lower) {
                continue;
            }
        }

        filtered.push(item);
    }

    let end = (offset + limit).min(filtered.len());
    if offset >= filtered.len() {
        return Ok(Vec::new());
    }
    Ok(filtered[offset..end].to_vec())
}

pub fn set_vocab_mark(progress: &Connection, pack_id: &str, vocab_id: &str, status: &str) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    if status == "unmarked" {
        progress
            .execute(
                "DELETE FROM vocab_marks WHERE pack_id = ?1 AND vocab_id = ?2",
                params![pack_id, vocab_id],
            )
            .map_err(|e| e.to_string())?;
    } else {
        progress
            .execute(
                "INSERT OR REPLACE INTO vocab_marks(pack_id, vocab_id, status, updated_at) VALUES (?1,?2,?3,?4)",
                params![pack_id, vocab_id, status, now],
            )
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn upsert_srs_card(
    progress: &Connection,
    pack_id: &str,
    item_id: &str,
    item_type: &str,
    term: &str,
    reading: &str,
    meaning: &str,
    extra: &str,
) -> Result<(), String> {
    let today = Utc::now().date_naive().format("%Y-%m-%d").to_string();
    let now = Utc::now().to_rfc3339();
    progress
        .execute(
            "INSERT OR IGNORE INTO srs_cards(pack_id, item_id, item_type, term, reading, meaning, extra, box, ease, interval_days, due_date, lapses, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,0,2.5,1,?8,0,?9)",
            params![pack_id, item_id, item_type, term, reading, meaning, extra, today, now],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn get_due_srs(progress: &Connection, pack_id: &str, limit: usize) -> Result<Vec<SrsCard>, String> {
    let today = Utc::now().date_naive().format("%Y-%m-%d").to_string();
    let mut stmt = progress
        .prepare(
            "SELECT pack_id, item_id, item_type, term, reading, meaning, extra, box, ease, interval_days, due_date, lapses
             FROM srs_cards WHERE pack_id = ?1 AND due_date <= ?2 ORDER BY due_date ASC LIMIT ?3",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![pack_id, today, limit as i64], |r| {
            Ok(SrsCard {
                pack_id: r.get(0)?,
                item_id: r.get(1)?,
                item_type: r.get(2)?,
                term: r.get(3)?,
                reading: r.get(4)?,
                meaning: r.get(5)?,
                extra: r.get(6)?,
                box_idx: r.get(7)?,
                ease: r.get(8)?,
                interval_days: r.get(9)?,
                due_date: r.get(10)?,
                lapses: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn review_srs_card(progress: &Connection, pack_id: &str, item_id: &str, correct: bool) -> Result<SrsCard, String> {
    let row: Option<(i32, f64, i32, String, i32)> = progress
        .query_row(
            "SELECT box, ease, interval_days, due_date, lapses FROM srs_cards WHERE pack_id = ?1 AND item_id = ?2",
            params![pack_id, item_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let (box_idx, ease, interval_days, due_str, lapses) =
        row.ok_or_else(|| "SRS card not found".to_string())?;
    let due_date = NaiveDate::parse_from_str(&due_str, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());
    let old = SrsState {
        box_idx,
        ease,
        interval_days,
        due_date,
        lapses,
    };
    let today = Utc::now().date_naive();
    let next = next_state(Some(&old), correct, today);
    let next_due = next.due_date.format("%Y-%m-%d").to_string();
    let now = Utc::now().to_rfc3339();

    progress
        .execute(
            "UPDATE srs_cards SET box = ?1, ease = ?2, interval_days = ?3, due_date = ?4, lapses = ?5, updated_at = ?6
             WHERE pack_id = ?7 AND item_id = ?8",
            params![next.box_idx, next.ease, next.interval_days, next_due, next.lapses, now, pack_id, item_id],
        )
        .map_err(|e| e.to_string())?;

    let card = progress
        .query_row(
            "SELECT pack_id, item_id, item_type, term, reading, meaning, extra, box, ease, interval_days, due_date, lapses
             FROM srs_cards WHERE pack_id = ?1 AND item_id = ?2",
            params![pack_id, item_id],
            |r| {
                Ok(SrsCard {
                    pack_id: r.get(0)?,
                    item_id: r.get(1)?,
                    item_type: r.get(2)?,
                    term: r.get(3)?,
                    reading: r.get(4)?,
                    meaning: r.get(5)?,
                    extra: r.get(6)?,
                    box_idx: r.get(7)?,
                    ease: r.get(8)?,
                    interval_days: r.get(9)?,
                    due_date: r.get(10)?,
                    lapses: r.get(11)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;

    Ok(card)
}

pub fn query_articles(
    content: &Connection,
    progress: &Connection,
    pack_id: &str,
    level: Option<&str>,
    search: Option<&str>,
) -> Result<Vec<ArticleItem>, String> {
    let mut done_set: HashMap<String, bool> = HashMap::new();
    {
        let mut pstmt = progress
            .prepare("SELECT article_id, read_done FROM article_progress WHERE pack_id = ?1")
            .map_err(|e| e.to_string())?;
        let prows = pstmt
            .query_map([pack_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i32>(1)? > 0)))
            .map_err(|e| e.to_string())?;
        for row in prows.flatten() {
            done_set.insert(row.0, row.1);
        }
    }

    let search_lower = search.unwrap_or("").trim().to_lowercase();
    let mut stmt = content
        .prepare("SELECT id, source_pack, level, title, meta, body_text, translation, notes_json, questions_json, audio_ref FROM articles ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            let notes_s: String = r.get(7)?;
            let qs_s: String = r.get(8)?;
            Ok(ArticleItem {
                id,
                source_pack: r.get(1)?,
                level: r.get(2)?,
                title: r.get(3)?,
                meta: r.get(4)?,
                body_text: r.get(5)?,
                translation: r.get(6)?,
                notes: serde_json::from_str(&notes_s).unwrap_or_default(),
                questions: serde_json::from_str(&qs_s).unwrap_or_default(),
                audio_ref: r.get(9)?,
                read_done: false,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for mut art in rows.flatten() {
        art.read_done = *done_set.get(&art.id).unwrap_or(&false);
        if let Some(lv) = level {
            if !lv.is_empty() && lv != "ALL" && art.level != lv {
                continue;
            }
        }
        if !search_lower.is_empty() {
            let hay = format!("{} {} {}", art.title.to_lowercase(), art.body_text.to_lowercase(), art.translation.to_lowercase());
            if !hay.contains(&search_lower) {
                continue;
            }
        }
        out.push(art);
    }
    Ok(out)
}

pub fn lookup_dict(content: &Connection, term: &str) -> Result<Vec<DictEntry>, String> {
    let q = term.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let pattern = format!("%{}%", q);
    let mut stmt = content
        .prepare(
            "SELECT headword, reading, pos, glosses_json, freq_rank FROM dict_entries
             WHERE headword = ?1 OR reading = ?1 OR headword LIKE ?2
             ORDER BY (headword = ?1) DESC, freq_rank ASC LIMIT 20",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![q, pattern], |r| {
            let g: String = r.get(3)?;
            Ok(DictEntry {
                headword: r.get(0)?,
                reading: r.get(1)?,
                pos: r.get(2)?,
                glosses: serde_json::from_str(&g).unwrap_or_default(),
                freq_rank: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn list_exams(content: &Connection, kind: Option<&str>) -> Result<Vec<ExamSummary>, String> {
    let mut stmt = content
        .prepare(
            "SELECT e.id, e.level, e.year, e.month, e.label, e.kind, COUNT(q.id)
             FROM exams e LEFT JOIN exam_questions q ON q.exam_id = e.id
             GROUP BY e.id ORDER BY e.year DESC, e.month DESC, e.id",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(ExamSummary {
                id: r.get(0)?,
                level: r.get(1)?,
                year: r.get(2)?,
                month: r.get(3)?,
                label: r.get(4)?,
                kind: r.get(5)?,
                question_count: r.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows
        .filter_map(Result::ok)
        .filter(|e| kind.map(|k| k.is_empty() || k == "ALL" || e.kind == k).unwrap_or(true))
        .collect())
}

pub fn get_exam_paper(content: &Connection, exam_id: &str) -> Result<ExamPaper, String> {
    let (id, level, label, kind): (String, String, String, String) = content
        .query_row(
            "SELECT id, level, label, kind FROM exams WHERE id = ?1",
            [exam_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(|e| format!("Exam not found {}: {}", exam_id, e))?;

    let mut sec_stmt = content
        .prepare("SELECT id, key, label, label_vi, duration_sec, max_score FROM exam_sections WHERE exam_id = ?1 ORDER BY sort_order")
        .map_err(|e| e.to_string())?;
    let sec_rows: Vec<(String, String, String, String, i32, i32)> = sec_stmt
        .query_map([exam_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();

    let mut sections = Vec::new();
    for (sec_id, sec_key, sec_label, sec_label_vi, duration_sec, max_score) in sec_rows {
        let mut grp_stmt = content
            .prepare("SELECT id, group_no, kind, kind_native, instruction, intro_audio FROM exam_groups WHERE section_id = ?1 ORDER BY sort_order, group_no")
            .map_err(|e| e.to_string())?;
        let grp_rows: Vec<(String, i32, String, String, String, String)> = grp_stmt
            .query_map([&sec_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();

        let mut groups = Vec::new();
        for (gid, gno, gkind, gnative, instr, intro_audio) in grp_rows {
            let mut q_stmt = content
                .prepare(
                    "SELECT id, q_no, prompt_html, prompt_vi, options_json, answer_index, explanation, grammar_note, audio_ref, duration_sec, answer_gap_sec, script_json, traps_vi, passage_id, passage_html, passage_vi, cue_text
                     FROM exam_questions WHERE group_id = ?1 ORDER BY CAST(q_no AS INTEGER), q_no",
                )
                .map_err(|e| e.to_string())?;
            let questions: Vec<ExamQuestion> = q_stmt
                .query_map([&gid], |r| {
                    let opts_s: String = r.get(4)?;
                    let script_s: String = r.get(11)?;
                    Ok(ExamQuestion {
                        id: r.get(0)?,
                        group_no: gno,
                        section_key: sec_key.clone(),
                        q_no: r.get(1)?,
                        prompt_html: r.get(2)?,
                        prompt_vi: r.get(3)?,
                        options: serde_json::from_str(&opts_s).unwrap_or_default(),
                        answer_index: r.get(5)?,
                        explanation: r.get(6)?,
                        grammar_note: r.get(7)?,
                        audio_ref: r.get(8)?,
                        duration_sec: r.get(9)?,
                        answer_gap_sec: r.get(10)?,
                        script: serde_json::from_str(&script_s).unwrap_or_default(),
                        traps_vi: r.get(12)?,
                        passage_id: r.get(13).unwrap_or_default(),
                        passage_html: r.get(14).unwrap_or_default(),
                        passage_vi: r.get(15).unwrap_or_default(),
                        cue_text: r.get(16).unwrap_or_default(),
                    })
                })
                .map_err(|e| e.to_string())?
                .filter_map(Result::ok)
                .collect();

            groups.push(ExamGroup {
                id: gid,
                group_no: gno,
                kind: gkind,
                kind_native: gnative,
                instruction: instr,
                intro_audio,
                questions,
            });
        }

        sections.push(ExamSection {
            key: sec_key,
            label: sec_label,
            label_vi: sec_label_vi,
            duration_sec,
            max_score,
            groups,
        });
    }

    Ok(ExamPaper {
        id,
        level,
        label,
        kind,
        sections,
    })
}

/// "Bốc đề ngẫu nhiên": picks each group (Mondai / Part) randomly from available exam papers!
pub fn build_random_exam(content: &Connection, kind: &str) -> Result<ExamPaper, String> {
    let summaries = list_exams(content, Some(kind))?;
    if summaries.is_empty() {
        return Err("No exams available to mix".into());
    }
    let mut papers = Vec::new();
    for s in &summaries {
        if let Ok(p) = get_exam_paper(content, &s.id) {
            papers.push(p);
        }
    }
    let template = &papers[0];
    let mut rng = thread_rng();
    let mut mixed_sections = Vec::new();

    for (si, sec_tpl) in template.sections.iter().enumerate() {
        let mut mixed_groups = Vec::new();
        for (gi, grp_tpl) in sec_tpl.groups.iter().enumerate() {
            let mut candidates: Vec<&ExamGroup> = Vec::new();
            for p in &papers {
                if let Some(sec) = p.sections.get(si) {
                    if let Some(grp) = sec.groups.iter().find(|g| g.group_no == grp_tpl.group_no) {
                        candidates.push(grp);
                    } else if let Some(grp) = sec.groups.get(gi) {
                        candidates.push(grp);
                    }
                }
            }
            if let Some(chosen) = candidates.choose(&mut rng) {
                mixed_groups.push((*chosen).clone());
            }
        }
        mixed_sections.push(ExamSection {
            key: sec_tpl.key.clone(),
            label: sec_tpl.label.clone(),
            label_vi: sec_tpl.label_vi.clone(),
            duration_sec: sec_tpl.duration_sec,
            max_score: sec_tpl.max_score,
            groups: mixed_groups,
        });
    }

    Ok(ExamPaper {
        id: format!("random-{}", kind),
        level: template.level.clone(),
        label: "Đề bốc ngẫu nhiên".into(),
        kind: kind.into(),
        sections: mixed_sections,
    })
}

pub fn load_evidence(progress: &Connection, pack_id: &str) -> Result<Vec<EvidencePoint>, String> {
    let now = Utc::now();
    let mut out = Vec::new();

    let mut stmt = progress
        .prepare("SELECT section_key, is_correct, created_at FROM attempts WHERE pack_id = ?1")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([pack_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i32>(1)?, r.get::<_, String>(2)?)))
        .map_err(|e| e.to_string())?;
    for (sec, ok, ts) in rows.flatten() {
        let days = chrono::DateTime::parse_from_rfc3339(&ts)
            .map(|dt| (now - dt.with_timezone(&Utc)).num_hours() as f64 / 24.0)
            .unwrap_or(0.0);
        out.push(EvidencePoint {
            section_key: sec,
            correct: if ok > 0 { 1 } else { 0 },
            total: 1,
            days_ago: days,
            is_mock: false,
        });
    }
    Ok(out)
}
