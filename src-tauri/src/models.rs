use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TtsConfig {
    pub bcp47: String,
    pub default_voice: String,
    #[serde(default)]
    pub alt_voices: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PackFeatures {
    #[serde(default = "default_true")]
    pub vocab_grid: bool,
    #[serde(default = "default_true")]
    pub srs: bool,
    #[serde(default = "default_true")]
    pub reader: bool,
    #[serde(default = "default_true")]
    pub exam: bool,
    #[serde(default = "default_true")]
    pub listening: bool,
    #[serde(default = "default_true")]
    pub media_ai: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackManifest {
    pub id: String,
    #[serde(default = "default_version")]
    pub version: String,
    pub name: String,
    pub native_name: String,
    pub lang_code: String,
    #[serde(default = "default_locale")]
    pub ui_locale: String,
    pub script_type: String,
    #[serde(default)]
    pub font_family: String,
    #[serde(default)]
    pub etymology_label: String,
    pub levels: Vec<String>,
    #[serde(default)]
    pub default_level: String,
    pub tts: TtsConfig,
    #[serde(default)]
    pub features: PackFeatures,
}

fn default_version() -> String {
    "1.0.0".into()
}

fn default_locale() -> String {
    "vi".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionBlueprint {
    pub key: String,
    pub label: String,
    #[serde(default)]
    pub label_vi: String,
    pub max_score: i32,
    pub floor: i32,
    pub default_question_count: usize,
    pub duration_sec: i32,
    #[serde(default)]
    pub source_keys: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LevelBlueprint {
    pub label: String,
    pub pass_mark: i32,
    pub max_score: i32,
    pub section_floor: i32,
    pub sections: Vec<SectionBlueprint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamBlueprint {
    pub pack_id: String,
    pub levels: HashMap<String, LevelBlueprint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HighlightGroup {
    pub id: String,
    pub label: String,
    pub color: String,
    pub bg: String,
    #[serde(default)]
    pub patterns: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HighlightRules {
    pub pack_id: String,
    pub groups: Vec<HighlightGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceEntry {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub url: String,
    #[serde(default)]
    pub topics: Vec<String>,
    #[serde(default)]
    pub wiki: String,
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub ndc: Vec<String>,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackSummary {
    pub manifest: PackManifest,
    pub blueprint: ExamBlueprint,
    pub highlight_rules: HighlightRules,
    pub sources: Vec<SourceEntry>,
    pub has_content_db: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VocabBook {
    pub id: String,
    pub name: String,
    pub level: String,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VocabItem {
    pub id: String,
    pub word: String,
    pub reading: String,
    pub etymology: String,
    pub meaning: String,
    pub synonyms: String,
    pub antonyms: String,
    pub related: String,
    pub usage_note: String,
    pub extra: Vec<String>,
    pub sources: Vec<serde_json::Value>,
    pub exam_refs: Vec<serde_json::Value>,
    pub mark_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArticleNote {
    pub stt: String,
    pub term: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub meaning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArticleQuestion {
    pub num: i32,
    pub prompt: String,
    pub choices: Vec<String>,
    pub answer: i32,
    pub explanation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArticleItem {
    pub id: String,
    pub source_pack: String,
    pub level: String,
    pub title: String,
    pub meta: String,
    pub body_text: String,
    pub translation: String,
    pub notes: Vec<ArticleNote>,
    pub questions: Vec<ArticleQuestion>,
    pub audio_ref: String,
    pub read_done: bool,
    #[serde(default)]
    pub marked_body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamOption {
    pub text: String,
    #[serde(default)]
    pub meaning: String,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub img: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScriptLine {
    pub sp: String,
    pub text: String,
    #[serde(default)]
    pub vi: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamQuestion {
    pub id: String,
    pub group_no: i32,
    pub section_key: String,
    pub q_no: String,
    pub prompt_html: String,
    pub prompt_vi: String,
    pub options: Vec<ExamOption>,
    pub answer_index: i32,
    pub explanation: String,
    pub grammar_note: String,
    pub audio_ref: String,
    pub duration_sec: f64,
    pub answer_gap_sec: f64,
    pub script: Vec<ScriptLine>,
    pub traps_vi: String,
    #[serde(default)]
    pub passage_id: String,
    #[serde(default)]
    pub passage_html: String,
    #[serde(default)]
    pub passage_vi: String,
    #[serde(default)]
    pub cue_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamGroup {
    pub id: String,
    pub group_no: i32,
    pub kind: String,
    pub kind_native: String,
    pub instruction: String,
    pub intro_audio: String,
    pub questions: Vec<ExamQuestion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamSection {
    pub key: String,
    pub label: String,
    pub label_vi: String,
    pub duration_sec: i32,
    pub max_score: i32,
    pub groups: Vec<ExamGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamSummary {
    pub id: String,
    pub level: String,
    pub year: i32,
    pub month: i32,
    pub label: String,
    pub kind: String,
    pub question_count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamPaper {
    pub id: String,
    pub level: String,
    pub label: String,
    pub kind: String,
    pub sections: Vec<ExamSection>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SrsCard {
    pub pack_id: String,
    pub item_id: String,
    pub item_type: String,
    pub term: String,
    pub reading: String,
    pub meaning: String,
    pub extra: String,
    #[serde(rename = "box")]
    pub box_idx: i32,
    pub ease: f64,
    pub interval_days: i32,
    pub due_date: String,
    pub lapses: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DictEntry {
    pub headword: String,
    pub reading: String,
    pub pos: String,
    pub glosses: Vec<String>,
    pub freq_rank: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FixedTerm {
    pub term: String,
    pub level: String,
    pub cat: String,
    pub type_label: String,
    pub meaning: String,
    #[serde(default)]
    pub sample_id: String,
    #[serde(default)]
    pub is_suffix: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenSpan {
    pub text: String,
    pub group_id: Option<String>,
    pub group_label: Option<String>,
    pub color: Option<String>,
    pub bg: Option<String>,
    #[serde(default)]
    pub level: Option<String>,
    #[serde(default)]
    pub type_label: Option<String>,
    #[serde(default)]
    pub meaning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaItem {
    pub id: String,
    pub title: String,
    pub kind: String,
    pub level: String,
    pub url: String,
    pub audio_ref: String,
    pub transcript: Vec<serde_json::Value>,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionPrediction {
    pub key: String,
    pub label: String,
    pub accuracy: f64,
    pub expected_score: i32,
    pub low_score: f64,
    pub high_score: f64,
    pub effective_n: f64,
    pub measured: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PassPrediction {
    pub probability: Option<f64>,
    pub sections: Vec<SectionPrediction>,
    pub missing: Vec<String>,
    pub confidence: String,
    pub weakest: String,
    pub pass_mark: i32,
    pub max_score: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardSummary {
    pub pack_id: String,
    pub srs_total: i32,
    pub srs_due: i32,
    pub vocab_total: i32,
    pub vocab_unknown: i32,
    pub vocab_known: i32,
    pub articles_total: i32,
    pub articles_done: i32,
    pub attempts_total: i32,
    pub attempts_correct: i32,
    pub prediction: Option<PassPrediction>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VocabPage {
    pub items: Vec<VocabItem>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VocabQuizOption {
    pub label: String,
    #[serde(default)]
    pub meta: String,
    pub is_correct: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VocabQuizItem {
    pub id: i64,
    pub vocab_id: String,
    pub kind: String,
    pub prompt: String,
    pub prompt_reading: String,
    pub prompt_meaning: String,
    pub prompt_etymology: String,
    pub options: Vec<VocabQuizOption>,
    pub exam_refs: Vec<serde_json::Value>,
    pub sources: Vec<serde_json::Value>,
    pub mark_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamGroupMeta {
    pub exam_id: String,
    pub exam_label: String,
    pub year: i32,
    pub month: i32,
    pub kind: String,
    pub section_key: String,
    pub group_no: i32,
    pub group_kind: String,
    pub group_kind_native: String,
    pub question_count: i32,
    pub done_count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PracticeQuestionItem {
    pub exam_id: String,
    pub exam_label: String,
    pub exam_kind: String,
    pub group_kind: String,
    pub group_kind_native: String,
    pub instruction: String,
    pub intro_audio: String,
    pub question: ExamQuestion,
    pub is_wrong: bool,
    pub starred: bool,
    pub last_selected: Option<i32>,
    pub attempts_count: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuestionStatusItem {
    pub question_id: String,
    pub exam_id: String,
    pub section_key: String,
    pub group_no: i32,
    pub last_selected: Option<i32>,
    pub is_correct: bool,
    pub is_wrong: bool,
    pub starred: bool,
    pub attempts_count: i32,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MockResultItem {
    pub id: i64,
    pub exam_id: String,
    pub title: String,
    pub mode: String,
    pub total_score: i32,
    pub max_score: i32,
    pub passed: bool,
    pub section_scores: serde_json::Value,
    pub picks: serde_json::Value,
    pub config: serde_json::Value,
    pub duration_sec: i32,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MondaiPick {
    pub exam_id: String,
    pub group_no: i32,
}
