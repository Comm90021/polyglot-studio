export interface TtsConfig {
  bcp47: string;
  default_voice: string;
  alt_voices: string[];
}

export interface PackFeatures {
  vocab_grid: boolean;
  srs: boolean;
  reader: boolean;
  exam: boolean;
  listening: boolean;
  media_ai: boolean;
}

export interface PackManifest {
  id: string;
  version: string;
  name: string;
  native_name: string;
  lang_code: string;
  ui_locale: string;
  script_type: 'cjk_no_space' | 'space_delimited' | 'hangul';
  font_family: string;
  etymology_label: string;
  levels: string[];
  default_level: string;
  tts: TtsConfig;
  features: PackFeatures;
}

export interface SectionBlueprint {
  key: string;
  label: string;
  label_vi: string;
  max_score: number;
  floor: number;
  default_question_count: number;
  duration_sec: number;
  source_keys: string[];
}

export interface LevelBlueprint {
  label: string;
  pass_mark: number;
  max_score: number;
  section_floor: number;
  sections: SectionBlueprint[];
}

export interface ExamBlueprint {
  pack_id: string;
  levels: Record<string, LevelBlueprint>;
}

export interface HighlightGroup {
  id: string;
  label: string;
  color: string;
  bg: string;
  patterns: string[];
}

export interface HighlightRules {
  pack_id: string;
  groups: HighlightGroup[];
}

export interface SourceEntry {
  id: string;
  name: string;
  kind: string;
  url: string;
  topics: string[];
}

export interface PackSummary {
  manifest: PackManifest;
  blueprint: ExamBlueprint;
  highlight_rules: HighlightRules;
  sources: SourceEntry[];
  has_content_db: boolean;
}

export interface VocabBook {
  id: string;
  name: string;
  level: string;
  sort_order: number;
}

export interface VocabItem {
  id: string;
  word: string;
  reading: string;
  etymology: string;
  meaning: string;
  synonyms: string;
  antonyms: string;
  related: string;
  usage_note: string;
  extra: string[];
  sources: unknown[];
  exam_refs: unknown[];
  mark_status: string;
}

export interface ArticleNote {
  stt: string;
  term: string;
  type: string;
  meaning: string;
}

export interface ArticleQuestion {
  num: number;
  prompt: string;
  choices: string[];
  answer: number;
  explanation: string;
}

export interface ArticleItem {
  id: string;
  source_pack: string;
  level: string;
  title: string;
  meta: string;
  body_text: string;
  translation: string;
  notes: ArticleNote[];
  questions: ArticleQuestion[];
  audio_ref: string;
  read_done: boolean;
}

export interface ExamOption {
  text: string;
  meaning: string;
  reason: string;
  img?: string | null;
}

export interface ScriptLine {
  sp: string;
  text: string;
  vi: string;
}

export interface ExamQuestion {
  id: string;
  group_no: number;
  section_key: string;
  q_no: string;
  prompt_html: string;
  prompt_vi: string;
  options: ExamOption[];
  answer_index: number;
  explanation: string;
  grammar_note: string;
  audio_ref: string;
  duration_sec: number;
  answer_gap_sec: number;
  script: ScriptLine[];
  traps_vi: string;
  passage_id?: string;
  passage_html?: string;
  passage_vi?: string;
  cue_text?: string;
}

export interface ExamGroup {
  id: string;
  group_no: number;
  kind: string;
  kind_native: string;
  instruction: string;
  intro_audio: string;
  questions: ExamQuestion[];
}

export interface ExamSection {
  key: string;
  label: string;
  label_vi: string;
  duration_sec: number;
  max_score: number;
  groups: ExamGroup[];
}

export interface ExamSummary {
  id: string;
  level: string;
  year: number;
  month: number;
  label: string;
  kind: string;
  question_count: number;
}

export interface ExamPaper {
  id: string;
  level: string;
  label: string;
  kind: string;
  sections: ExamSection[];
}

export interface SrsCard {
  pack_id: string;
  item_id: string;
  item_type: string;
  term: string;
  reading: string;
  meaning: string;
  extra: string;
  box: number;
  ease: number;
  interval_days: number;
  due_date: string;
  lapses: number;
}

export interface DictEntry {
  headword: string;
  reading: string;
  pos: string;
  glosses: string[];
  freq_rank: number;
}

export interface TokenSpan {
  text: string;
  group_id: string | null;
  group_label: string | null;
  color: string | null;
  bg: string | null;
}

export interface MediaItem {
  id: string;
  title: string;
  kind: string;
  level: string;
  url: string;
  audio_ref: string;
  transcript: Array<{ start: number; end: number; text: string; vi: string }>;
  notes: string;
}

export interface SectionPrediction {
  key: string;
  label: string;
  accuracy: number;
  expected_score: number;
  low_score: number;
  high_score: number;
  effective_n: number;
  measured: boolean;
}

export interface PassPrediction {
  probability: number | null;
  sections: SectionPrediction[];
  missing: string[];
  confidence: string;
  weakest: string;
  pass_mark: number;
  max_score: number;
}

export interface DashboardSummary {
  pack_id: string;
  srs_total: number;
  srs_due: number;
  vocab_total: number;
  vocab_unknown: number;
  vocab_known: number;
  articles_total: number;
  articles_done: number;
  attempts_total: number;
  attempts_correct: number;
  prediction: PassPrediction | null;
}
