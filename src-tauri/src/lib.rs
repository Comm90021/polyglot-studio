pub mod db;
pub mod exam_engine;
pub mod models;
pub mod nlp;
pub mod pack_registry;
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
    let content_path = db::ensure_pack_content_db(&pack.dir, &cache_dir)?;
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
    let today = chrono::Utc::now().date_naive().format("%Y-%m-%d").to_string();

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
        let ev = db::load_evidence(&progress, &pack_id).unwrap_or_default();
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

#[tauri::command]
fn tokenize_text(state: State<AppState>, pack_id: String, text: String) -> Result<Vec<TokenSpan>, String> {
    let pack = find_pack(&state, &pack_id)?;
    Ok(nlp::tokenize_and_highlight(
        &text,
        &pack.summary.manifest.script_type,
        &pack.summary.highlight_rules,
    ))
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
    Ok(())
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
    let disk_path = pack.dir.join(&clean);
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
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
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_packs,
            get_dashboard,
            get_vocab_books,
            query_vocab,
            set_vocab_mark,
            add_to_srs,
            get_due_srs,
            review_srs,
            list_articles,
            mark_article_done,
            tokenize_text,
            lookup_dict,
            list_exams,
            get_exam_paper,
            build_random_exam,
            record_attempt,
            list_media,
            read_pack_asset,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Polyglot Studio");
}
