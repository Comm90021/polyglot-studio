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
    for alter in [
        "ALTER TABLE mock_results ADD COLUMN title TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE mock_results ADD COLUMN picks_json TEXT NOT NULL DEFAULT '{}'",
        "ALTER TABLE mock_results ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}'",
    ] {
        let _ = conn.execute(alter, []);
    }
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
    let cached_db = writable_cache_dir.join(format!("{}_seed_v3.sqlite", pack_id));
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
                "INSERT OR REPLACE INTO articles(id, source_pack, level, title, meta, body_text, translation, notes_json, questions_json, audio_ref, marked_body)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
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
                    a["audio_ref"].as_str().unwrap_or(""),
                    a["marked_body"].as_str().unwrap_or("")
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

    if let Some(vqs) = seed.get("vocab_quizzes").and_then(|v| v.as_array()) {
        for q in vqs {
            conn.execute(
                "INSERT INTO vocab_quizzes(vocab_id, kind, prompt, prompt_reading, prompt_meaning, prompt_etymology, options_json, exam_refs_json, sources_json)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![
                    q["vocab_id"].as_str().unwrap_or(""),
                    q["kind"].as_str().unwrap_or("nghia"),
                    q["prompt"].as_str().unwrap_or(""),
                    q["prompt_reading"].as_str().unwrap_or(""),
                    q["prompt_meaning"].as_str().unwrap_or(""),
                    q["prompt_etymology"].as_str().unwrap_or(""),
                    q.get("options").unwrap_or(&Value::Array(vec![])).to_string(),
                    q.get("exam_refs").unwrap_or(&Value::Array(vec![])).to_string(),
                    q.get("sources").unwrap_or(&Value::Array(vec![])).to_string()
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

pub fn query_vocab_page(
    content: &Connection,
    progress: &Connection,
    pack_id: &str,
    book_id: Option<&str>,
    search: Option<&str>,
    status_filter: Option<&str>,
    only_exam: bool,
    only_multi_book: bool,
    order_by: Option<&str>,
    limit: usize,
    offset: usize,
) -> Result<VocabPage, String> {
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
    let status_mode = status_filter.unwrap_or("all");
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

        match status_mode {
            "unknown" => {
                if status != "unknown" {
                    continue;
                }
            }
            "known" => {
                if status != "known" {
                    continue;
                }
            }
            "unmarked" => {
                if status != "unmarked" {
                    continue;
                }
            }
            _ => {}
        }

        if only_exam {
            let has_exam = item.exam_refs.iter().any(|r| {
                r.as_array()
                    .and_then(|a| a.get(3))
                    .and_then(|v| v.as_str())
                    .map(|t| t == "a")
                    .unwrap_or(true)
            });
            if !has_exam {
                continue;
            }
        }

        if only_multi_book {
            let book_cnt = item
                .sources
                .iter()
                .filter_map(|s| s.as_array().and_then(|a| a.first()).and_then(|v| v.as_str()))
                .filter(|k| *k != "DE")
                .count();
            if book_cnt < 2 {
                continue;
            }
        }

        if !search_lower.is_empty() {
            let hay = format!(
                "{} {} {} {} {}",
                item.word.to_lowercase(),
                item.reading.to_lowercase(),
                item.etymology.to_lowercase(),
                item.meaning.to_lowercase(),
                item.synonyms.to_lowercase()
            );
            if !hay.contains(&search_lower) {
                continue;
            }
        }

        filtered.push(item);
    }

    match order_by.unwrap_or("default") {
        "exam" => filtered.sort_by(|a, b| b.exam_refs.len().cmp(&a.exam_refs.len())),
        "books" => filtered.sort_by(|a, b| b.sources.len().cmp(&a.sources.len())),
        "random" => {
            let mut rng = thread_rng();
            filtered.shuffle(&mut rng);
        }
        _ => {}
    }

    let total = filtered.len();
    if offset >= total {
        return Ok(VocabPage { items: Vec::new(), total });
    }
    let end = (offset + limit).min(total);
    Ok(VocabPage {
        items: filtered[offset..end].to_vec(),
        total,
    })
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
    let status = if only_unknown { Some("unknown") } else { Some("all") };
    Ok(query_vocab_page(
        content,
        progress,
        pack_id,
        book_id,
        search,
        status,
        false,
        false,
        None,
        limit,
        offset,
    )?
    .items)
}

pub fn query_vocab_quizzes(
    content: &Connection,
    progress: &Connection,
    pack_id: &str,
    kind: Option<&str>,
    source_filter: Option<&str>,
    book_id: Option<&str>,
    limit: usize,
) -> Result<Vec<VocabQuizItem>, String> {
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

    let kind_val = kind.unwrap_or("mix");
    let src_mode = source_filter.unwrap_or("priority");
    let sql = if kind_val == "mix" || kind_val == "all" || kind_val.is_empty() {
        "SELECT id, vocab_id, kind, prompt, prompt_reading, prompt_meaning, prompt_etymology, options_json, exam_refs_json, sources_json FROM vocab_quizzes"
    } else {
        "SELECT id, vocab_id, kind, prompt, prompt_reading, prompt_meaning, prompt_etymology, options_json, exam_refs_json, sources_json FROM vocab_quizzes WHERE kind = ?1"
    };
    let mut stmt = content.prepare(sql).map_err(|e| e.to_string())?;

    let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<VocabQuizItem> {
        let opts_s: String = r.get(7)?;
        let refs_s: String = r.get(8)?;
        let srcs_s: String = r.get(9)?;
        Ok(VocabQuizItem {
            id: r.get(0)?,
            vocab_id: r.get(1)?,
            kind: r.get(2)?,
            prompt: r.get(3)?,
            prompt_reading: r.get(4)?,
            prompt_meaning: r.get(5)?,
            prompt_etymology: r.get(6)?,
            options: serde_json::from_str(&opts_s).unwrap_or_default(),
            exam_refs: serde_json::from_str(&refs_s).unwrap_or_default(),
            sources: serde_json::from_str(&srcs_s).unwrap_or_default(),
            mark_status: "unmarked".into(),
        })
    };

    let rows: Vec<VocabQuizItem> = if kind_val == "mix" || kind_val == "all" || kind_val.is_empty() {
        stmt.query_map([], map_row)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect()
    } else {
        stmt.query_map([kind_val], map_row)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect()
    };

    let mut rng = thread_rng();
    let mut out = Vec::new();
    for mut item in rows {
        let status = marks.get(&item.vocab_id).cloned().unwrap_or_else(|| "unmarked".into());
        item.mark_status = status.clone();
        match src_mode {
            "red" | "unknown" => {
                if status != "unknown" {
                    continue;
                }
            }
            "exam" => {
                if item.exam_refs.is_empty() {
                    continue;
                }
            }
            "books" => {
                if let Some(b) = book_id {
                    if !b.is_empty() && b != "ALL" {
                        let hit = item.sources.iter().any(|s| {
                            s.as_array().and_then(|a| a.first()).and_then(|v| v.as_str()) == Some(b)
                        });
                        if !hit {
                            continue;
                        }
                    }
                }
            }
            _ => {}
        }
        item.options.shuffle(&mut rng);
        out.push(item);
    }

    out.shuffle(&mut rng);
    if src_mode == "priority" {
        // Put unknown and exam-tested items closer to the front while preserving randomness.
        out.sort_by_key(|q| {
            let red_prio = if q.mark_status == "unknown" { 0 } else { 1 };
            let exam_prio = if !q.exam_refs.is_empty() { 0 } else { 1 };
            (red_prio, exam_prio)
        });
    }
    out.truncate(limit);
    Ok(out)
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
    let today = chrono::Local::now().date_naive().format("%Y-%m-%d").to_string();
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
    let today = chrono::Local::now().date_naive().format("%Y-%m-%d").to_string();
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
        .unwrap_or_else(|_| chrono::Local::now().date_naive());
    let old = SrsState {
        box_idx,
        ease,
        interval_days,
        due_date,
        lapses,
    };
    let today = chrono::Local::now().date_naive();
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
        .prepare("SELECT id, source_pack, level, title, meta, body_text, translation, notes_json, questions_json, audio_ref, COALESCE(marked_body, '') FROM articles ORDER BY id")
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
                marked_body: r.get(10)?,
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

pub fn load_evidence(content: &Connection, progress: &Connection, pack_id: &str, level: &str) -> Result<Vec<EvidencePoint>, String> {
    let now = Utc::now();
    let mut out = Vec::new();

    let mut questions = content.prepare(
        "SELECT q.id FROM exam_questions q JOIN exams e ON q.exam_id = e.id
         WHERE e.level = ?1 AND e.id NOT LIKE 'du-doan-%'"
    ).map_err(|e| e.to_string())?;
    let ids = questions.query_map([level], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<std::collections::HashSet<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut stmt = progress
        .prepare("SELECT section_key, is_correct, created_at, question_id FROM attempts WHERE pack_id = ?1")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([pack_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i32>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))
        .map_err(|e| e.to_string())?;
    for (sec, ok, ts, qid) in rows.flatten() {
        if !ids.contains(&qid) {
            continue;
        }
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

fn load_question_status_map(
    progress: &Connection,
    pack_id: &str,
) -> Result<HashMap<String, QuestionStatusItem>, String> {
    let mut map = HashMap::new();
    let mut stmt = progress
        .prepare(
            "SELECT question_id, exam_id, section_key, group_no, last_selected, is_correct, is_wrong, starred, attempts_count, updated_at
             FROM question_status WHERE pack_id = ?1",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([pack_id], |r| {
            Ok(QuestionStatusItem {
                question_id: r.get(0)?,
                exam_id: r.get(1)?,
                section_key: r.get(2)?,
                group_no: r.get(3)?,
                last_selected: r.get(4)?,
                is_correct: r.get::<_, i32>(5)? > 0,
                is_wrong: r.get::<_, i32>(6)? > 0,
                starred: r.get::<_, i32>(7)? > 0,
                attempts_count: r.get(8)?,
                updated_at: r.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?;
    for item in rows.flatten() {
        map.insert(item.question_id.clone(), item);
    }
    Ok(map)
}

pub fn list_question_statuses(
    progress: &Connection,
    pack_id: &str,
    only_wrong: bool,
    only_starred: bool,
) -> Result<Vec<QuestionStatusItem>, String> {
    let map = load_question_status_map(progress, pack_id)?;
    let mut out: Vec<QuestionStatusItem> = map
        .into_values()
        .filter(|s| (!only_wrong || s.is_wrong) && (!only_starred || s.starred))
        .collect();
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

pub fn upsert_question_status_on_attempt(
    progress: &Connection,
    pack_id: &str,
    exam_id: &str,
    section_key: &str,
    group_no: i32,
    question_id: &str,
    selected_index: i32,
    is_correct: bool,
) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    progress
        .execute(
            "INSERT INTO question_status
             (pack_id, question_id, exam_id, section_key, group_no, last_selected, is_correct, is_wrong, starred, attempts_count, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,0,1,?9)
             ON CONFLICT(pack_id, question_id) DO UPDATE SET
               exam_id = excluded.exam_id,
               section_key = excluded.section_key,
               group_no = excluded.group_no,
               last_selected = excluded.last_selected,
               is_correct = excluded.is_correct,
               is_wrong = excluded.is_wrong,
               attempts_count = question_status.attempts_count + 1,
               updated_at = excluded.updated_at",
            params![
                pack_id,
                question_id,
                exam_id,
                section_key,
                group_no,
                selected_index,
                if is_correct { 1 } else { 0 },
                if is_correct { 0 } else { 1 },
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn toggle_question_star(
    progress: &Connection,
    pack_id: &str,
    exam_id: &str,
    section_key: &str,
    group_no: i32,
    question_id: &str,
) -> Result<bool, String> {
    let cur: Option<i32> = progress
        .query_row(
            "SELECT starred FROM question_status WHERE pack_id = ?1 AND question_id = ?2",
            params![pack_id, question_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let next = if cur.unwrap_or(0) > 0 { 0 } else { 1 };
    let now = Utc::now().to_rfc3339();
    progress
        .execute(
            "INSERT INTO question_status
             (pack_id, question_id, exam_id, section_key, group_no, last_selected, is_correct, is_wrong, starred, attempts_count, updated_at)
             VALUES (?1,?2,?3,?4,?5,NULL,0,0,?6,0,?7)
             ON CONFLICT(pack_id, question_id) DO UPDATE SET
               starred = excluded.starred,
               updated_at = excluded.updated_at",
            params![pack_id, question_id, exam_id, section_key, group_no, next, now],
        )
        .map_err(|e| e.to_string())?;
    Ok(next > 0)
}

pub fn mark_question_understood(
    progress: &Connection,
    pack_id: &str,
    question_id: &str,
) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    progress
        .execute(
            "UPDATE question_status SET is_wrong = 0, updated_at = ?1 WHERE pack_id = ?2 AND question_id = ?3",
            params![now, pack_id, question_id],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list_exam_groups_meta(
    content: &Connection,
    progress: &Connection,
    pack_id: &str,
) -> Result<Vec<ExamGroupMeta>, String> {
    let status_map = load_question_status_map(progress, pack_id)?;
    let mut done_by_group: HashMap<String, i32> = HashMap::new();
    {
        let mut qstmt = content
            .prepare("SELECT id, group_id FROM exam_questions")
            .map_err(|e| e.to_string())?;
        let qrows = qstmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| e.to_string())?;
        for (qid, gid) in qrows.flatten() {
            if let Some(st) = status_map.get(&qid) {
                if st.attempts_count > 0 || st.last_selected.is_some() {
                    *done_by_group.entry(gid).or_insert(0) += 1;
                }
            }
        }
    }

    let mut stmt = content
        .prepare(
            "SELECT g.id, e.id, e.label, e.year, e.month, e.kind, s.key, g.group_no, g.kind, g.kind_native, COUNT(q.id)
             FROM exam_groups g
             JOIN exam_sections s ON s.id = g.section_id
             JOIN exams e ON e.id = s.exam_id
             LEFT JOIN exam_questions q ON q.group_id = g.id
             GROUP BY g.id
             ORDER BY e.year DESC, e.month DESC, e.id, s.sort_order, g.sort_order, g.group_no",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let gid: String = r.get(0)?;
            Ok(ExamGroupMeta {
                exam_id: r.get(1)?,
                exam_label: r.get(2)?,
                year: r.get(3)?,
                month: r.get(4)?,
                kind: r.get(5)?,
                section_key: r.get(6)?,
                group_no: r.get(7)?,
                group_kind: r.get(8)?,
                group_kind_native: r.get(9)?,
                question_count: r.get(10)?,
                done_count: *done_by_group.get(&gid).unwrap_or(&0),
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn build_custom_exam(
    content: &Connection,
    title: &str,
    picks: &[MondaiPick],
) -> Result<ExamPaper, String> {
    let mut paper_cache: HashMap<String, ExamPaper> = HashMap::new();
    let mut section_map: HashMap<String, ExamSection> = HashMap::new();
    let mut section_order: Vec<String> = Vec::new();
    let mut level = String::from("N2");

    for pick in picks {
        if !paper_cache.contains_key(&pick.exam_id) {
            if let Ok(p) = get_exam_paper(content, &pick.exam_id) {
                if !p.level.is_empty() {
                    level = p.level.clone();
                }
                paper_cache.insert(pick.exam_id.clone(), p);
            }
        }
        let Some(paper) = paper_cache.get(&pick.exam_id) else {
            continue;
        };
        for sec in &paper.sections {
            if let Some(grp) = sec.groups.iter().find(|g| g.group_no == pick.group_no) {
                let entry = section_map.entry(sec.key.clone()).or_insert_with(|| {
                    section_order.push(sec.key.clone());
                    ExamSection {
                        key: sec.key.clone(),
                        label: sec.label.clone(),
                        label_vi: sec.label_vi.clone(),
                        duration_sec: sec.duration_sec,
                        max_score: sec.max_score,
                        groups: Vec::new(),
                    }
                });
                let mut cloned = grp.clone();
                cloned.id = format!("{}:{}", pick.exam_id, grp.id);
                entry.groups.push(cloned);
                break;
            }
        }
    }

    let mut sections = Vec::new();
    for key in section_order {
        if let Some(sec) = section_map.remove(&key) {
            sections.push(sec);
        }
    }
    if sections.is_empty() {
        return Err("Không tìm thấy Mondai phù hợp để tạo đề".into());
    }
    let has_doc = sections.iter().any(|s| s.key != "choukai");
    let has_listen = sections.iter().any(|s| s.key == "choukai");
    let kind = if has_doc && has_listen {
        "full"
    } else if has_listen {
        "listening"
    } else {
        "reading_grammar"
    };

    Ok(ExamPaper {
        id: format!("custom-{}", Utc::now().timestamp()),
        level,
        label: if title.trim().is_empty() {
            "Đề bốc ngẫu nhiên".into()
        } else {
            title.trim().to_string()
        },
        kind: kind.into(),
        sections,
    })
}

pub fn draw_practice_questions(
    content: &Connection,
    progress: &Connection,
    pack_id: &str,
    scope: &str,
    level: Option<&str>,
    filter_value: Option<&str>,
    search: Option<&str>,
    only_unanswered: bool,
    limit: usize,
) -> Result<Vec<PracticeQuestionItem>, String> {
    let status_map = load_question_status_map(progress, pack_id)?;
    let fval = filter_value.unwrap_or("").trim();
    let search_lower = search.unwrap_or("").trim().to_lowercase();

    let mut stmt = content
        .prepare(
            "SELECT q.id, q.q_no, q.prompt_html, q.prompt_vi, q.options_json, q.answer_index, q.explanation,
                    q.grammar_note, q.audio_ref, q.duration_sec, q.answer_gap_sec, q.script_json, q.traps_vi,
                    COALESCE(q.passage_id, ''), COALESCE(q.passage_html, ''), COALESCE(q.passage_vi, ''), COALESCE(q.cue_text, ''),
                    e.id, e.label, e.kind, s.key, g.group_no, g.kind, g.kind_native, g.instruction, g.intro_audio
             FROM exam_questions q
             JOIN exam_groups g ON g.id = q.group_id
             JOIN exam_sections s ON s.id = g.section_id
             JOIN exams e ON e.id = q.exam_id
             WHERE (?1 IS NULL OR e.level = ?1)
             ORDER BY e.year DESC, e.month DESC, e.id, s.sort_order, g.sort_order, CAST(q.q_no AS INTEGER), q.q_no",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([level], |r| {
            let qid: String = r.get(0)?;
            let opts_s: String = r.get(4)?;
            let script_s: String = r.get(11)?;
            let sec_key: String = r.get(20)?;
            let gno: i32 = r.get(21)?;
            Ok(PracticeQuestionItem {
                exam_id: r.get(17)?,
                exam_label: r.get(18)?,
                exam_kind: r.get(19)?,
                group_kind: r.get(22)?,
                group_kind_native: r.get(23)?,
                instruction: r.get(24)?,
                intro_audio: r.get(25)?,
                question: ExamQuestion {
                    id: qid,
                    group_no: gno,
                    section_key: sec_key,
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
                    passage_id: r.get(13)?,
                    passage_html: r.get(14)?,
                    passage_vi: r.get(15)?,
                    cue_text: r.get(16)?,
                },
                is_wrong: false,
                starred: false,
                last_selected: None,
                attempts_count: 0,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for mut item in rows.flatten() {
        if let Some(st) = status_map.get(&item.question.id) {
            item.is_wrong = st.is_wrong;
            item.starred = st.starred;
            item.last_selected = st.last_selected;
            item.attempts_count = st.attempts_count;
        }
        if only_unanswered && item.attempts_count > 0 {
            continue;
        }

        if item.exam_id.starts_with("du-doan-") && !matches!(scope, "exam" | "wrong" | "starred") {
            continue;
        }
        let sec_key = item.question.section_key.as_str();
        let gno = item.question.group_no;
        let matches = match scope {
            "ngon_ngu" | "lang" => matches!(sec_key, "moji" | "bunpou" | "lang" | "use_of_english"),
            "dokkai" | "read" => matches!(sec_key, "dokkai" | "read"),
            "doc" => item.exam_kind != "listening",
            "nghe" | "listen" => item.exam_kind == "listening" || sec_key == "choukai",
            "section" => sec_key == fval,
            "exam" => item.exam_id == fval,
            "mondai" => {
                if let Some((k_part, no_part)) = fval.split_once(':') {
                    let target_no = no_part.parse::<i32>().unwrap_or(-1);
                    let kind_ok = if k_part == "listening" {
                        item.exam_kind == "listening"
                    } else {
                        item.exam_kind != "listening"
                    };
                    kind_ok && gno == target_no
                } else {
                    false
                }
            }
            "wrong" => item.is_wrong,
            "starred" => item.starred,
            _ => true,
        };
        if !matches {
            continue;
        }

        if !search_lower.is_empty() {
            let hay = format!(
                "{} {} {} {} {}",
                item.question.prompt_html.to_lowercase(),
                item.question.prompt_vi.to_lowercase(),
                item.question.explanation.to_lowercase(),
                item.question.passage_html.to_lowercase(),
                item.question.grammar_note.to_lowercase(),
            );
            if !hay.contains(&search_lower) {
                continue;
            }
        }

        out.push(item);
    }

    if matches!(scope, "all" | "tron" | "ngon_ngu" | "lang" | "dokkai" | "read" | "doc" | "nghe" | "listen" | "section" | "mondai") {
        let mut rng = thread_rng();
        let mut groups: HashMap<String, Vec<PracticeQuestionItem>> = HashMap::new();
        for item in out {
            let q = &item.question;
            let key = if !q.audio_ref.is_empty() {
                &q.audio_ref
            } else if !q.passage_id.is_empty() {
                &q.passage_id
            } else {
                &q.id
            };
            groups.entry(key.clone()).or_default().push(item);
        }
        let mut blocks: Vec<_> = groups.into_values().collect();
        blocks.shuffle(&mut rng);
        out = blocks.into_iter().flatten().collect();
    }
    out.truncate(limit);
    Ok(out)
}

pub fn save_mock_result(
    progress: &Connection,
    pack_id: &str,
    exam_id: &str,
    title: &str,
    mode: &str,
    total_score: i32,
    max_score: i32,
    passed: bool,
    section_scores_json: &str,
    picks_json: &str,
    config_json: &str,
    duration_sec: i32,
) -> Result<i64, String> {
    let now = Utc::now().to_rfc3339();
    progress
        .execute(
            "INSERT INTO mock_results
             (pack_id, exam_id, title, mode, total_score, max_score, passed, section_scores_json, picks_json, config_json, duration_sec, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
            params![
                pack_id,
                exam_id,
                title,
                mode,
                total_score,
                max_score,
                if passed { 1 } else { 0 },
                section_scores_json,
                picks_json,
                config_json,
                duration_sec,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    Ok(progress.last_insert_rowid())
}

pub fn list_mock_results(progress: &Connection, pack_id: &str, limit: usize) -> Result<Vec<MockResultItem>, String> {
    let mut stmt = progress
        .prepare(
            "SELECT id, exam_id, COALESCE(title, ''), mode, total_score, max_score, passed, section_scores_json, COALESCE(picks_json, '{}'), COALESCE(config_json, '{}'), duration_sec, created_at
             FROM mock_results WHERE pack_id = ?1 ORDER BY id DESC LIMIT ?2",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![pack_id, limit as i64], |r| {
            let sec_s: String = r.get(7)?;
            let picks_s: String = r.get(8)?;
            let cfg_s: String = r.get(9)?;
            Ok(MockResultItem {
                id: r.get(0)?,
                exam_id: r.get(1)?,
                title: r.get(2)?,
                mode: r.get(3)?,
                total_score: r.get(4)?,
                max_score: r.get(5)?,
                passed: r.get::<_, i32>(6)? > 0,
                section_scores: serde_json::from_str(&sec_s).unwrap_or(Value::Object(Default::default())),
                picks: serde_json::from_str(&picks_s).unwrap_or(Value::Object(Default::default())),
                config: serde_json::from_str(&cfg_s).unwrap_or(Value::Object(Default::default())),
                duration_sec: r.get(10)?,
                created_at: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn load_fixed_terms(content: &Connection) -> Vec<FixedTerm> {
    let Ok(mut stmt) = content.prepare(
        "SELECT term, level, cat, type_label, meaning, sample_id, is_suffix
         FROM fixed_terms
         ORDER BY length(term) DESC, is_suffix ASC, term ASC",
    ) else {
        return Vec::new();
    };
    let Ok(rows) = stmt.query_map([], |r| {
        Ok(FixedTerm {
            term: r.get(0)?,
            level: r.get(1)?,
            cat: r.get(2)?,
            type_label: r.get(3)?,
            meaning: r.get(4)?,
            sample_id: r.get(5)?,
            is_suffix: r.get::<_, i32>(6)? != 0,
        })
    }) else {
        return Vec::new();
    };
    rows.filter_map(Result::ok).collect()
}

pub fn lookup_fixed_terms(content: &Connection, term: &str) -> Result<Vec<FixedTerm>, String> {
    let q = term.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let pattern = format!("%{}%", q);
    let Ok(mut stmt) = content.prepare(
        "SELECT term, level, cat, type_label, meaning, sample_id, is_suffix
         FROM fixed_terms
         WHERE term = ?1 OR term LIKE ?2
         ORDER BY (term = ?1) DESC, length(term) ASC, term ASC
         LIMIT 8",
    ) else {
        return Ok(Vec::new());
    };
    let rows = stmt
        .query_map(params![q, pattern], |r| {
            Ok(FixedTerm {
                term: r.get(0)?,
                level: r.get(1)?,
                cat: r.get(2)?,
                type_label: r.get(3)?,
                meaning: r.get(4)?,
                sample_id: r.get(5)?,
                is_suffix: r.get::<_, i32>(6)? != 0,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

pub fn export_progress_json(progress: &Connection) -> Result<String, String> {
    let mut srs_cards = Vec::new();
    {
        let mut stmt = progress
            .prepare(
                "SELECT pack_id, item_id, item_type, term, reading, meaning, extra, box, ease, interval_days, due_date, lapses, updated_at FROM srs_cards",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "pack_id": r.get::<_, String>(0)?,
                    "item_id": r.get::<_, String>(1)?,
                    "item_type": r.get::<_, String>(2)?,
                    "term": r.get::<_, String>(3)?,
                    "reading": r.get::<_, String>(4)?,
                    "meaning": r.get::<_, String>(5)?,
                    "extra": r.get::<_, String>(6)?,
                    "box": r.get::<_, i32>(7)?,
                    "ease": r.get::<_, f64>(8)?,
                    "interval_days": r.get::<_, i32>(9)?,
                    "due_date": r.get::<_, String>(10)?,
                    "lapses": r.get::<_, i32>(11)?,
                    "updated_at": r.get::<_, String>(12)?,
                }))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            srs_cards.push(row);
        }
    }

    let mut vocab_marks = Vec::new();
    {
        let mut stmt = progress
            .prepare("SELECT pack_id, vocab_id, status, updated_at FROM vocab_marks")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "pack_id": r.get::<_, String>(0)?,
                    "vocab_id": r.get::<_, String>(1)?,
                    "status": r.get::<_, String>(2)?,
                    "updated_at": r.get::<_, String>(3)?,
                }))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            vocab_marks.push(row);
        }
    }

    let mut question_status = Vec::new();
    {
        let mut stmt = progress
            .prepare(
                "SELECT pack_id, question_id, exam_id, section_key, group_no, last_selected, is_correct, is_wrong, starred, attempts_count, updated_at FROM question_status",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "pack_id": r.get::<_, String>(0)?,
                    "question_id": r.get::<_, String>(1)?,
                    "exam_id": r.get::<_, String>(2)?,
                    "section_key": r.get::<_, String>(3)?,
                    "group_no": r.get::<_, i32>(4)?,
                    "last_selected": r.get::<_, Option<i32>>(5)?,
                    "is_correct": r.get::<_, i32>(6)?,
                    "is_wrong": r.get::<_, i32>(7)?,
                    "starred": r.get::<_, i32>(8)?,
                    "attempts_count": r.get::<_, i32>(9)?,
                    "updated_at": r.get::<_, String>(10)?,
                }))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            question_status.push(row);
        }
    }

    let mut article_progress = Vec::new();
    {
        let mut stmt = progress
            .prepare("SELECT pack_id, article_id, read_done, quiz_score, updated_at FROM article_progress")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "pack_id": r.get::<_, String>(0)?,
                    "article_id": r.get::<_, String>(1)?,
                    "read_done": r.get::<_, i32>(2)?,
                    "quiz_score": r.get::<_, i32>(3)?,
                    "updated_at": r.get::<_, String>(4)?,
                }))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            article_progress.push(row);
        }
    }

    let mut mock_results = Vec::new();
    {
        let mut stmt = progress
            .prepare(
                "SELECT pack_id, exam_id, title, mode, total_score, max_score, passed, section_scores_json, picks_json, config_json, duration_sec, created_at FROM mock_results",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "pack_id": r.get::<_, String>(0)?,
                    "exam_id": r.get::<_, String>(1)?,
                    "title": r.get::<_, String>(2)?,
                    "mode": r.get::<_, String>(3)?,
                    "total_score": r.get::<_, i32>(4)?,
                    "max_score": r.get::<_, i32>(5)?,
                    "passed": r.get::<_, i32>(6)?,
                    "section_scores_json": r.get::<_, String>(7)?,
                    "picks_json": r.get::<_, String>(8)?,
                    "config_json": r.get::<_, String>(9)?,
                    "duration_sec": r.get::<_, i32>(10)?,
                    "created_at": r.get::<_, String>(11)?,
                }))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            mock_results.push(row);
        }
    }

    let mut attempts = Vec::new();
    {
        let mut stmt = progress
            .prepare(
                "SELECT pack_id, exam_id, section_key, group_no, question_id, selected_index, is_correct, elapsed_ms, created_at FROM attempts",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "pack_id": r.get::<_, String>(0)?,
                    "exam_id": r.get::<_, String>(1)?,
                    "section_key": r.get::<_, String>(2)?,
                    "group_no": r.get::<_, i32>(3)?,
                    "question_id": r.get::<_, String>(4)?,
                    "selected_index": r.get::<_, i32>(5)?,
                    "is_correct": r.get::<_, i32>(6)?,
                    "elapsed_ms": r.get::<_, i32>(7)?,
                    "created_at": r.get::<_, String>(8)?,
                }))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            attempts.push(row);
        }
    }

    let mut app_settings = Vec::new();
    {
        let mut stmt = progress
            .prepare("SELECT key, value FROM app_settings")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({
                    "key": r.get::<_, String>(0)?,
                    "value": r.get::<_, String>(1)?,
                }))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            app_settings.push(row);
        }
    }

    let payload = serde_json::json!({
        "format": "polyglot-backup-v1",
        "exported_at": Utc::now().to_rfc3339(),
        "srs_cards": srs_cards,
        "vocab_marks": vocab_marks,
        "question_status": question_status,
        "article_progress": article_progress,
        "mock_results": mock_results,
        "attempts": attempts,
        "app_settings": app_settings,
    });
    serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())
}

pub fn import_progress_json(progress: &mut Connection, json_str: &str, mode: &str) -> Result<String, String> {
    let val: Value = serde_json::from_str(json_str)
        .map_err(|e| format!("File sao lưu JSON không hợp lệ: {}", e))?;
    let replace = mode == "replace";
    let tx = progress.transaction().map_err(|e| e.to_string())?;

    if replace {
        for tbl in [
            "srs_cards",
            "vocab_marks",
            "question_status",
            "article_progress",
            "mock_results",
            "attempts",
            "app_settings",
        ] {
            tx.execute(&format!("DELETE FROM {}", tbl), [])
                .map_err(|e| e.to_string())?;
        }
    }

    let mut srs_n = 0usize;
    if let Some(arr) = val.get("srs_cards").and_then(|v| v.as_array()) {
        for item in arr {
            tx.execute(
                "INSERT INTO srs_cards(pack_id, item_id, item_type, term, reading, meaning, extra, box, ease, interval_days, due_date, lapses, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(pack_id, item_id) DO UPDATE SET
                   item_type = excluded.item_type,
                   term = excluded.term,
                   reading = excluded.reading,
                   meaning = excluded.meaning,
                   extra = excluded.extra,
                   box = excluded.box,
                   ease = excluded.ease,
                   interval_days = excluded.interval_days,
                   due_date = excluded.due_date,
                   lapses = excluded.lapses,
                   updated_at = excluded.updated_at
                 WHERE excluded.updated_at >= srs_cards.updated_at",
                params![
                    item["pack_id"].as_str().unwrap_or("ja"),
                    item["item_id"].as_str().unwrap_or(""),
                    item["item_type"].as_str().unwrap_or("vocab"),
                    item["term"].as_str().unwrap_or(""),
                    item["reading"].as_str().unwrap_or(""),
                    item["meaning"].as_str().unwrap_or(""),
                    item["extra"].as_str().unwrap_or(""),
                    item["box"].as_i64().unwrap_or(0),
                    item["ease"].as_f64().unwrap_or(2.5),
                    item["interval_days"].as_i64().unwrap_or(1),
                    item["due_date"].as_str().unwrap_or("2026-01-01"),
                    item["lapses"].as_i64().unwrap_or(0),
                    item["updated_at"].as_str().unwrap_or("")
                ],
            )
            .map_err(|e| e.to_string())?;
            srs_n += 1;
        }
    }

    let mut marks_n = 0usize;
    if let Some(arr) = val.get("vocab_marks").and_then(|v| v.as_array()) {
        for item in arr {
            tx.execute(
                "INSERT INTO vocab_marks(pack_id, vocab_id, status, updated_at)
                 VALUES (?1,?2,?3,?4)
                 ON CONFLICT(pack_id, vocab_id) DO UPDATE SET
                   status = excluded.status,
                   updated_at = excluded.updated_at
                 WHERE excluded.updated_at >= vocab_marks.updated_at",
                params![
                    item["pack_id"].as_str().unwrap_or("ja"),
                    item["vocab_id"].as_str().unwrap_or(""),
                    item["status"].as_str().unwrap_or("unknown"),
                    item["updated_at"].as_str().unwrap_or("")
                ],
            )
            .map_err(|e| e.to_string())?;
            marks_n += 1;
        }
    }

    let mut qs_n = 0usize;
    if let Some(arr) = val.get("question_status").and_then(|v| v.as_array()) {
        for item in arr {
            let last_sel = item.get("last_selected").and_then(|v| v.as_i64());
            tx.execute(
                "INSERT INTO question_status(pack_id, question_id, exam_id, section_key, group_no, last_selected, is_correct, is_wrong, starred, attempts_count, updated_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
                 ON CONFLICT(pack_id, question_id) DO UPDATE SET
                   starred = MAX(question_status.starred, excluded.starred),
                   attempts_count = MAX(question_status.attempts_count, excluded.attempts_count),
                   last_selected = CASE WHEN excluded.updated_at >= question_status.updated_at THEN excluded.last_selected ELSE question_status.last_selected END,
                   is_correct = CASE WHEN excluded.updated_at >= question_status.updated_at THEN excluded.is_correct ELSE question_status.is_correct END,
                   is_wrong = CASE WHEN excluded.updated_at >= question_status.updated_at THEN excluded.is_wrong ELSE question_status.is_wrong END,
                   updated_at = CASE WHEN excluded.updated_at >= question_status.updated_at THEN excluded.updated_at ELSE question_status.updated_at END",
                params![
                    item["pack_id"].as_str().unwrap_or("ja"),
                    item["question_id"].as_str().unwrap_or(""),
                    item["exam_id"].as_str().unwrap_or(""),
                    item["section_key"].as_str().unwrap_or(""),
                    item["group_no"].as_i64().unwrap_or(0),
                    last_sel,
                    item["is_correct"].as_i64().unwrap_or(0),
                    item["is_wrong"].as_i64().unwrap_or(0),
                    item["starred"].as_i64().unwrap_or(0),
                    item["attempts_count"].as_i64().unwrap_or(0),
                    item["updated_at"].as_str().unwrap_or("")
                ],
            )
            .map_err(|e| e.to_string())?;
            qs_n += 1;
        }
    }

    let mut art_n = 0usize;
    if let Some(arr) = val.get("article_progress").and_then(|v| v.as_array()) {
        for item in arr {
            tx.execute(
                "INSERT INTO article_progress(pack_id, article_id, read_done, quiz_score, updated_at)
                 VALUES (?1,?2,?3,?4,?5)
                 ON CONFLICT(pack_id, article_id) DO UPDATE SET
                   read_done = MAX(article_progress.read_done, excluded.read_done),
                   quiz_score = MAX(article_progress.quiz_score, excluded.quiz_score),
                   updated_at = MAX(article_progress.updated_at, excluded.updated_at)",
                params![
                    item["pack_id"].as_str().unwrap_or("ja"),
                    item["article_id"].as_str().unwrap_or(""),
                    item["read_done"].as_i64().unwrap_or(0),
                    item["quiz_score"].as_i64().unwrap_or(0),
                    item["updated_at"].as_str().unwrap_or("")
                ],
            )
            .map_err(|e| e.to_string())?;
            art_n += 1;
        }
    }

    if let Some(arr) = val.get("mock_results").and_then(|v| v.as_array()) {
        for item in arr {
            let pid = item["pack_id"].as_str().unwrap_or("ja");
            let eid = item["exam_id"].as_str().unwrap_or("");
            let ts = item["created_at"].as_str().unwrap_or("");
            let exists: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM mock_results WHERE pack_id = ?1 AND exam_id = ?2 AND created_at = ?3",
                    params![pid, eid, ts],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if exists == 0 {
                tx.execute(
                    "INSERT INTO mock_results(pack_id, exam_id, title, mode, total_score, max_score, passed, section_scores_json, picks_json, config_json, duration_sec, created_at)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                    params![
                        pid,
                        eid,
                        item["title"].as_str().unwrap_or(""),
                        item["mode"].as_str().unwrap_or("timed"),
                        item["total_score"].as_i64().unwrap_or(0),
                        item["max_score"].as_i64().unwrap_or(0),
                        item["passed"].as_i64().unwrap_or(0),
                        item["section_scores_json"].as_str().unwrap_or("{}"),
                        item["picks_json"].as_str().unwrap_or("{}"),
                        item["config_json"].as_str().unwrap_or("{}"),
                        item["duration_sec"].as_i64().unwrap_or(0),
                        ts
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }

    if let Some(arr) = val.get("attempts").and_then(|v| v.as_array()) {
        for item in arr {
            let pid = item["pack_id"].as_str().unwrap_or("ja");
            let qid = item["question_id"].as_str().unwrap_or("");
            let ts = item["created_at"].as_str().unwrap_or("");
            let exists: i64 = tx
                .query_row(
                    "SELECT COUNT(*) FROM attempts WHERE pack_id = ?1 AND question_id = ?2 AND created_at = ?3",
                    params![pid, qid, ts],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            if exists == 0 {
                tx.execute(
                    "INSERT INTO attempts(pack_id, exam_id, section_key, group_no, question_id, selected_index, is_correct, elapsed_ms, created_at)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                    params![
                        pid,
                        item["exam_id"].as_str().unwrap_or(""),
                        item["section_key"].as_str().unwrap_or(""),
                        item["group_no"].as_i64().unwrap_or(0),
                        qid,
                        item["selected_index"].as_i64().unwrap_or(0),
                        item["is_correct"].as_i64().unwrap_or(0),
                        item["elapsed_ms"].as_i64().unwrap_or(0),
                        ts
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }

    if let Some(arr) = val.get("app_settings").and_then(|v| v.as_array()) {
        for item in arr {
            tx.execute(
                "INSERT OR REPLACE INTO app_settings(key, value) VALUES (?1,?2)",
                params![
                    item["key"].as_str().unwrap_or(""),
                    item["value"].as_str().unwrap_or("")
                ],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(format!(
        "Đã khôi phục {} thẻ SRS, {} dấu từ vựng, {} trạng thái câu hỏi, {} bài đọc.",
        srs_n, marks_n, qs_n, art_n
    ))
}
