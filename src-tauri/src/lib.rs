pub mod db;
pub mod exam_engine;
pub mod models;
pub mod nlp;
pub mod pack_registry;
mod private_pack;
pub mod srs;

use models::*;
use pack_registry::{discover_packs, extract_bundled_content_dbs, resolve_packs_root, LoadedPack};
use rusqlite::{params, OpenFlags};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::path::BaseDirectory;
use tauri::{Manager, State};
use tauri_plugin_fs::FsExt;

pub struct AppState {
    pub packs_root: PathBuf,
    pub data_dir: PathBuf,
    pub packs: Mutex<HashMap<String, LoadedPack>>,
    pub fixed_terms_cache: Mutex<HashMap<String, Vec<FixedTerm>>>,
}

fn find_pack(state: &State<AppState>, pack_id: &str) -> Result<LoadedPack, String> {
    let guard = state.packs.lock().map_err(|e| e.to_string())?;
    guard
        .get(pack_id)
        .cloned()
        .ok_or_else(|| format!("Unknown language pack: {}", pack_id))
}

fn open_pack_dbs(
    state: &State<AppState>,
    pack_id: &str,
) -> Result<(LoadedPack, rusqlite::Connection, rusqlite::Connection), String> {
    let pack = find_pack(state, pack_id)?;
    let cache_dir = state.data_dir.join("pack_cache");
    let imported = state.data_dir.join("private-library/ja/content.sqlite");
    let content_path = if pack_id == "ja" && imported.is_file() {
        imported
    } else { db::ensure_pack_content_db(&pack.dir, &cache_dir)? };
    let content = rusqlite::Connection::open_with_flags(
        &content_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("Failed opening pack content db: {}", e))?;
    let progress = db::open_progress_db(&state.data_dir)?;
    Ok((pack, content, progress))
}

#[tauri::command]
fn list_packs(state: State<AppState>) -> Result<Vec<PackSummary>, String> {
    let fresh = discover_packs(&state.packs_root)?;
    let mut guard = state.packs.lock().map_err(|e| e.to_string())?;
    guard.clear();
    let mut out = Vec::new();
    for p in fresh {
        out.push(p.summary.clone());
        guard.insert(p.summary.manifest.id.clone(), p);
    }
    Ok(out)
}

#[tauri::command]
fn get_dashboard(state: State<AppState>, pack_id: String, level: Option<String>) -> Result<DashboardSummary, String> {
    let (pack, content, progress) = open_pack_dbs(&state, &pack_id)?;
    let today = chrono::Local::now().date_naive().format("%Y-%m-%d").to_string();

    let srs_total: i32 = progress
        .query_row("SELECT COUNT(*) FROM srs_cards WHERE pack_id = ?1", [&pack_id], |r| r.get(0))
        .unwrap_or(0);
    let srs_due: i32 = progress
        .query_row("SELECT COUNT(*) FROM srs_cards WHERE pack_id = ?1 AND due_date <= ?2", params![&pack_id, &today], |r| r.get(0))
        .unwrap_or(0);
    let vocab_total: i32 = content
        .query_row("SELECT COUNT(*) FROM vocab_items", [], |r| r.get(0))
        .unwrap_or(0);
    let vocab_unknown: i32 = progress
        .query_row("SELECT COUNT(*) FROM vocab_marks WHERE pack_id = ?1 AND status = 'unknown'", [&pack_id], |r| r.get(0))
        .unwrap_or(0);
    let vocab_known: i32 = progress
        .query_row("SELECT COUNT(*) FROM vocab_marks WHERE pack_id = ?1 AND status = 'known'", [&pack_id], |r| r.get(0))
        .unwrap_or(0);
    let articles_total: i32 = content
        .query_row("SELECT COUNT(*) FROM articles", [], |r| r.get(0))
        .unwrap_or(0);
    let articles_done: i32 = progress
        .query_row("SELECT COUNT(*) FROM article_progress WHERE pack_id = ?1 AND read_done = 1", [&pack_id], |r| r.get(0))
        .unwrap_or(0);
    let attempts_total: i32 = progress
        .query_row("SELECT COUNT(*) FROM attempts WHERE pack_id = ?1", [&pack_id], |r| r.get(0))
        .unwrap_or(0);
    let attempts_correct: i32 = progress
        .query_row("SELECT COUNT(*) FROM attempts WHERE pack_id = ?1 AND is_correct = 1", [&pack_id], |r| r.get(0))
        .unwrap_or(0);

    let target_lv = level.unwrap_or_else(|| pack.summary.manifest.default_level.clone());
    let prediction = pack.summary.blueprint.levels.get(&target_lv).map(|bp| {
        let ev = db::load_evidence(&content, &progress, &pack_id, &target_lv).unwrap_or_default();
        exam_engine::predict_pass(bp, &ev)
    });

    Ok(DashboardSummary {
        pack_id,
        srs_total,
        srs_due,
        vocab_total,
        vocab_unknown,
        vocab_known,
        articles_total,
        articles_done,
        attempts_total,
        attempts_correct,
        prediction,
    })
}

#[tauri::command]
fn get_vocab_books(state: State<AppState>, pack_id: String) -> Result<Vec<VocabBook>, String> {
    let (_, content, _) = open_pack_dbs(&state, &pack_id)?;
    db::query_vocab_books(&content)
}

#[tauri::command]
fn query_vocab(
    state: State<AppState>,
    pack_id: String,
    book_id: Option<String>,
    search: Option<String>,
    only_unknown: bool,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<Vec<VocabItem>, String> {
    let (_, content, progress) = open_pack_dbs(&state, &pack_id)?;
    db::query_vocab(
        &content,
        &progress,
        &pack_id,
        book_id.as_deref(),
        search.as_deref(),
        only_unknown,
        limit.unwrap_or(150),
        offset.unwrap_or(0),
    )
}

#[tauri::command]
fn query_vocab_page(
    state: State<AppState>,
    pack_id: String,
    book_id: Option<String>,
    search: Option<String>,
    status_filter: Option<String>,
    only_exam: Option<bool>,
    only_multi_book: Option<bool>,
    order_by: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<VocabPage, String> {
    let (_, content, progress) = open_pack_dbs(&state, &pack_id)?;
    db::query_vocab_page(
        &content,
        &progress,
        &pack_id,
        book_id.as_deref(),
        search.as_deref(),
        status_filter.as_deref(),
        only_exam.unwrap_or(false),
        only_multi_book.unwrap_or(false),
        order_by.as_deref(),
        limit.unwrap_or(100),
        offset.unwrap_or(0),
    )
}

#[tauri::command]
fn query_vocab_quizzes(
    state: State<AppState>,
    pack_id: String,
    kind: Option<String>,
    source_filter: Option<String>,
    book_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<VocabQuizItem>, String> {
    let (_, content, progress) = open_pack_dbs(&state, &pack_id)?;
    db::query_vocab_quizzes(
        &content,
        &progress,
        &pack_id,
        kind.as_deref(),
        source_filter.as_deref(),
        book_id.as_deref(),
        limit.unwrap_or(40),
    )
}

#[tauri::command]
fn set_vocab_mark(state: State<AppState>, pack_id: String, vocab_id: String, status: String) -> Result<(), String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::set_vocab_mark(&progress, &pack_id, &vocab_id, &status)
}

#[tauri::command]
fn add_to_srs(
    state: State<AppState>,
    pack_id: String,
    item_id: String,
    item_type: String,
    term: String,
    reading: String,
    meaning: String,
    extra: String,
) -> Result<(), String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::upsert_srs_card(&progress, &pack_id, &item_id, &item_type, &term, &reading, &meaning, &extra)
}

#[tauri::command]
fn get_due_srs(state: State<AppState>, pack_id: String, limit: Option<usize>) -> Result<Vec<SrsCard>, String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::get_due_srs(&progress, &pack_id, limit.unwrap_or(50))
}

#[tauri::command]
fn review_srs(state: State<AppState>, pack_id: String, item_id: String, correct: bool) -> Result<SrsCard, String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::review_srs_card(&progress, &pack_id, &item_id, correct)
}

#[tauri::command]
fn list_articles(
    state: State<AppState>,
    pack_id: String,
    level: Option<String>,
    search: Option<String>,
) -> Result<Vec<ArticleItem>, String> {
    let (_, content, progress) = open_pack_dbs(&state, &pack_id)?;
    db::query_articles(&content, &progress, &pack_id, level.as_deref(), search.as_deref())
}

#[tauri::command]
fn mark_article_done(state: State<AppState>, pack_id: String, article_id: String, quiz_score: i32) -> Result<(), String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    let now = chrono::Utc::now().to_rfc3339();
    progress
        .execute(
            "INSERT OR REPLACE INTO article_progress(pack_id, article_id, read_done, quiz_score, updated_at) VALUES (?1,?2,1,?3,?4)",
            params![pack_id, article_id, quiz_score, now],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn get_fixed_terms_cached(state: &State<AppState>, pack_id: &str) -> Vec<FixedTerm> {
    if let Ok(guard) = state.fixed_terms_cache.lock() {
        if let Some(cached) = guard.get(pack_id) {
            return cached.clone();
        }
    }
    let mut loaded = Vec::new();
    if let Ok((pack, content, _)) = open_pack_dbs(state, pack_id) {
        loaded = db::load_fixed_terms(&content);
        if loaded.is_empty() {
            let json_path = pack.dir.join("fixed_terms.json");
            if let Ok(raw) = std::fs::read_to_string(&json_path) {
                if let Ok(parsed) = serde_json::from_str::<Vec<FixedTerm>>(&raw) {
                    loaded = parsed;
                }
            }
        }
    }
    if let Ok(mut guard) = state.fixed_terms_cache.lock() {
        guard.insert(pack_id.to_string(), loaded.clone());
    }
    loaded
}

#[tauri::command]
fn tokenize_text(
    state: State<AppState>,
    pack_id: String,
    text: String,
    levels: Option<Vec<String>>,
) -> Result<Vec<TokenSpan>, String> {
    let pack = find_pack(&state, &pack_id)?;
    let fixed = get_fixed_terms_cached(&state, &pack_id);
    Ok(nlp::tokenize_with_fixed_terms(
        &text,
        &pack.summary.manifest.script_type,
        &pack.summary.highlight_rules,
        &fixed,
        levels.as_deref(),
    ))
}

#[tauri::command]
fn lookup_fixed_terms(state: State<AppState>, pack_id: String, term: String) -> Result<Vec<FixedTerm>, String> {
    let q = term.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    if let Ok((_, content, _)) = open_pack_dbs(&state, &pack_id) {
        let rows = db::lookup_fixed_terms(&content, q)?;
        if !rows.is_empty() {
            return Ok(rows);
        }
    }
    let all = get_fixed_terms_cached(&state, &pack_id);
    let mut exact: Vec<FixedTerm> = all.iter().filter(|f| f.term == q).cloned().collect();
    if exact.is_empty() {
        exact = all
            .into_iter()
            .filter(|f| f.term.contains(q))
            .take(8)
            .collect();
    }
    Ok(exact)
}

#[tauri::command]
fn lookup_dict(state: State<AppState>, pack_id: String, term: String) -> Result<Vec<DictEntry>, String> {
    let (_, content, _) = open_pack_dbs(&state, &pack_id)?;
    db::lookup_dict(&content, &term)
}

#[tauri::command]
fn list_exams(state: State<AppState>, pack_id: String, kind: Option<String>) -> Result<Vec<ExamSummary>, String> {
    let (_, content, _) = open_pack_dbs(&state, &pack_id)?;
    db::list_exams(&content, kind.as_deref())
}

#[tauri::command]
fn get_exam_paper(state: State<AppState>, pack_id: String, exam_id: String) -> Result<ExamPaper, String> {
    let (_, content, _) = open_pack_dbs(&state, &pack_id)?;
    db::get_exam_paper(&content, &exam_id)
}

#[tauri::command]
fn build_random_exam(state: State<AppState>, pack_id: String, kind: String) -> Result<ExamPaper, String> {
    let (_, content, _) = open_pack_dbs(&state, &pack_id)?;
    db::build_random_exam(&content, &kind)
}

#[tauri::command]
fn record_attempt(
    state: State<AppState>,
    pack_id: String,
    exam_id: String,
    section_key: String,
    group_no: i32,
    question_id: String,
    selected_index: i32,
    is_correct: bool,
    elapsed_ms: i32,
) -> Result<(), String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    let now = chrono::Utc::now().to_rfc3339();
    progress
        .execute(
            "INSERT INTO attempts(pack_id, exam_id, section_key, group_no, question_id, selected_index, is_correct, elapsed_ms, created_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![
                pack_id,
                exam_id,
                section_key,
                group_no,
                question_id,
                selected_index,
                if is_correct { 1 } else { 0 },
                elapsed_ms,
                now
            ],
        )
        .map_err(|e| e.to_string())?;
    db::upsert_question_status_on_attempt(
        &progress,
        &pack_id,
        &exam_id,
        &section_key,
        group_no,
        &question_id,
        selected_index,
        is_correct,
    )?;
    Ok(())
}

#[tauri::command]
fn list_exam_groups_meta(state: State<AppState>, pack_id: String) -> Result<Vec<ExamGroupMeta>, String> {
    let (_, content, progress) = open_pack_dbs(&state, &pack_id)?;
    db::list_exam_groups_meta(&content, &progress, &pack_id)
}

#[tauri::command]
fn build_custom_exam(state: State<AppState>, pack_id: String, title: String, picks: Vec<MondaiPick>) -> Result<ExamPaper, String> {
    let (_, content, _) = open_pack_dbs(&state, &pack_id)?;
    db::build_custom_exam(&content, &title, &picks)
}

#[tauri::command]
fn draw_practice_questions(
    state: State<AppState>,
    pack_id: String,
    scope: String,
    level: Option<String>,
    filter_value: Option<String>,
    search: Option<String>,
    only_unanswered: Option<bool>,
    limit: Option<usize>,
) -> Result<Vec<PracticeQuestionItem>, String> {
    let (_, content, progress) = open_pack_dbs(&state, &pack_id)?;
    db::draw_practice_questions(
        &content,
        &progress,
        &pack_id,
        &scope,
        level.as_deref(),
        filter_value.as_deref(),
        search.as_deref(),
        only_unanswered.unwrap_or(false),
        limit.unwrap_or(100),
    )
}

#[tauri::command]
fn list_question_statuses(
    state: State<AppState>,
    pack_id: String,
    only_wrong: Option<bool>,
    only_starred: Option<bool>,
) -> Result<Vec<QuestionStatusItem>, String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::list_question_statuses(
        &progress,
        &pack_id,
        only_wrong.unwrap_or(false),
        only_starred.unwrap_or(false),
    )
}

#[tauri::command]
fn toggle_question_star(
    state: State<AppState>,
    pack_id: String,
    exam_id: String,
    section_key: String,
    group_no: i32,
    question_id: String,
) -> Result<bool, String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::toggle_question_star(&progress, &pack_id, &exam_id, &section_key, group_no, &question_id)
}

#[tauri::command]
fn mark_question_understood(state: State<AppState>, pack_id: String, question_id: String) -> Result<(), String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::mark_question_understood(&progress, &pack_id, &question_id)
}

#[tauri::command]
fn save_mock_result(
    state: State<AppState>,
    pack_id: String,
    exam_id: String,
    title: String,
    mode: String,
    total_score: i32,
    max_score: i32,
    passed: bool,
    section_scores_json: String,
    picks_json: String,
    config_json: String,
    duration_sec: i32,
) -> Result<i64, String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::save_mock_result(
        &progress,
        &pack_id,
        &exam_id,
        &title,
        &mode,
        total_score,
        max_score,
        passed,
        &section_scores_json,
        &picks_json,
        &config_json,
        duration_sec,
    )
}

#[tauri::command]
fn list_mock_results(state: State<AppState>, pack_id: String, limit: Option<usize>) -> Result<Vec<MockResultItem>, String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::list_mock_results(&progress, &pack_id, limit.unwrap_or(40))
}

#[tauri::command]
fn list_media(state: State<AppState>, pack_id: String) -> Result<Vec<MediaItem>, String> {
    let (_, content, _) = open_pack_dbs(&state, &pack_id)?;
    let mut stmt = content
        .prepare("SELECT id, title, kind, level, url, audio_ref, transcript_json, notes FROM media_items ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let tr: String = r.get(6)?;
            Ok(MediaItem {
                id: r.get(0)?,
                title: r.get(1)?,
                kind: r.get(2)?,
                level: r.get(3)?,
                url: r.get(4)?,
                audio_ref: r.get(5)?,
                transcript: serde_json::from_str(&tr).unwrap_or_default(),
                notes: r.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).collect())
}

#[tauri::command]
fn export_progress_json(state: State<AppState>) -> Result<String, String> {
    let progress = db::open_progress_db(&state.data_dir)?;
    db::export_progress_json(&progress)
}

#[tauri::command]
fn import_progress_json(state: State<AppState>, json_str: String, mode: String) -> Result<String, String> {
    let mut progress = db::open_progress_db(&state.data_dir)?;
    db::import_progress_json(&mut progress, &json_str, &mode)
}

#[tauri::command]
fn read_pack_asset(
    app: tauri::AppHandle,
    state: State<AppState>,
    pack_id: String,
    rel_path: String,
) -> Result<tauri::ipc::Response, String> {
    let clean = rel_path.trim().trim_start_matches('/').replace('\\', "/");
    if clean.is_empty() || clean.contains("..") || clean.contains('\0') {
        return Err("Invalid asset path".into());
    }
    let pack = find_pack(&state, &pack_id)?;
    if clean.contains(':') || std::path::Path::new(&clean).is_absolute() {
        return Err("Invalid path".into());
    }
    let imported = state.data_dir.join("private-library/ja").join(&clean);
    let disk_path = if pack_id=="ja" && imported.is_file() {
        imported
    } else { pack.dir.join(&clean) };
    if disk_path.is_file() {
        let bytes = std::fs::read(&disk_path)
            .map_err(|e| format!("Failed reading {}: {}", disk_path.display(), e))?;
        return Ok(tauri::ipc::Response::new(bytes));
    }
    let res_rel = format!("packs/{}/{}", pack_id, clean);
    let res_path = app
        .path()
        .resolve(&res_rel, BaseDirectory::Resource)
        .map_err(|e| format!("Cannot resolve asset {}: {}", res_rel, e))?;
    let bytes = app
        .fs()
        .read(&res_path)
        .map_err(|e| format!("Failed reading bundled asset {}: {}", res_rel, e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
async fn fetch_web_bytes(url: String) -> Result<tauri::ipc::Response, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("URL phải bắt đầu bằng http:// hoặc https://".into());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(18))
        .user_agent("Mozilla/5.0 PolyglotStudio/0.2")
        .build()
        .map_err(|e| format!("Lỗi khởi tạo HTTP client: {}", e))?;
    let mut req = client.get(trimmed);
    if trimmed.contains(".wikipedia.org/")
        || trimmed.contains(".wikimedia.org/")
        || trimmed.contains(".wikisource.org/")
    {
        req = req.header(
            "Api-User-Agent",
            "PolyglotStudio/0.2 (https://github.com/Comm90021/polyglot-studio)",
        );
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Lỗi kết nối URL {}: {}", trimmed, e))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {} từ {}", status.as_u16(), trimmed));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Lỗi đọc dữ liệu từ {}: {}", trimmed, e))?;
    Ok(tauri::ipc::Response::new(bytes.to_vec()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_tts::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from(".polyglot_data"));
            let resource_dir = app.path().resource_dir().ok();
            let packs_root = resolve_packs_root(resource_dir.as_deref(), &data_dir);
            extract_bundled_content_dbs(app.handle(), &packs_root, &data_dir);
            let discovered = discover_packs(&packs_root).unwrap_or_default();
            let mut map = HashMap::new();
            for p in discovered {
                map.insert(p.summary.manifest.id.clone(), p);
            }
            app.manage(AppState {
                packs_root,
                data_dir,
                packs: Mutex::new(map),
                fixed_terms_cache: Mutex::new(HashMap::new()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_packs,
            get_dashboard,
            get_vocab_books,
            query_vocab,
            query_vocab_page,
            query_vocab_quizzes,
            set_vocab_mark,
            add_to_srs,
            get_due_srs,
            review_srs,
            list_articles,
            mark_article_done,
            tokenize_text,
            lookup_dict,
            lookup_fixed_terms,
            list_exams,
            get_exam_paper,
            build_random_exam,
            list_exam_groups_meta,
            build_custom_exam,
            draw_practice_questions,
            list_question_statuses,
            toggle_question_star,
            mark_question_understood,
            save_mock_result,
            list_mock_results,
            record_attempt,
            list_media,
            export_progress_json,
            import_progress_json,
            read_pack_asset,
            private_pack::import_private_pack,
            private_pack::save_progress_file,
            private_pack::pick_progress_file,
            fetch_web_bytes,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Polyglot Studio");
}
