-- Standardized SQLite schema for any Polyglot Studio Language Pack (content.sqlite)
-- Language-agnostic: works for Japanese (JLPT), English (IELTS/TOEIC), Chinese (HSK), Korean (TOPIK), etc.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS pack_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vocab_books (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    level TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS vocab_items (
    id TEXT PRIMARY KEY,
    word TEXT NOT NULL,
    reading TEXT NOT NULL DEFAULT '',
    etymology TEXT NOT NULL DEFAULT '',      -- e.g. Han-Viet for ja/zh, root/IPA for en
    meaning TEXT NOT NULL,
    synonyms TEXT NOT NULL DEFAULT '',
    antonyms TEXT NOT NULL DEFAULT '',
    related TEXT NOT NULL DEFAULT '',
    usage_note TEXT NOT NULL DEFAULT '',
    extra_json TEXT NOT NULL DEFAULT '[]',   -- extra meanings / tags
    sources_json TEXT NOT NULL DEFAULT '[]', -- [["M2", 1], ["T25", 866]]
    exam_refs_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_vocab_word ON vocab_items(word);

CREATE TABLE IF NOT EXISTS articles (
    id TEXT PRIMARY KEY,
    source_pack TEXT NOT NULL DEFAULT 'custom',
    level TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '',
    body_text TEXT NOT NULL,
    translation TEXT NOT NULL DEFAULT '',
    notes_json TEXT NOT NULL DEFAULT '[]',
    questions_json TEXT NOT NULL DEFAULT '[]',
    audio_ref TEXT NOT NULL DEFAULT '',
    marked_body TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_articles_level ON articles(level);

CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    level TEXT NOT NULL,
    year INTEGER NOT NULL DEFAULT 0,
    month INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'reading_grammar', -- reading_grammar | listening | full
    blueprint_ref TEXT NOT NULL DEFAULT 'default'
);

CREATE TABLE IF NOT EXISTS exam_sections (
    id TEXT PRIMARY KEY,
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    label TEXT NOT NULL,
    label_vi TEXT NOT NULL DEFAULT '',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    max_score INTEGER NOT NULL DEFAULT 60,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS exam_groups (
    id TEXT PRIMARY KEY,
    section_id TEXT NOT NULL REFERENCES exam_sections(id) ON DELETE CASCADE,
    group_no INTEGER NOT NULL,
    kind TEXT NOT NULL,
    kind_native TEXT NOT NULL DEFAULT '',
    instruction TEXT NOT NULL DEFAULT '',
    intro_audio TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS exam_questions (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES exam_groups(id) ON DELETE CASCADE,
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    q_no TEXT NOT NULL,
    prompt_html TEXT NOT NULL,
    prompt_vi TEXT NOT NULL DEFAULT '',
    options_json TEXT NOT NULL,               -- [{"text":..., "meaning":..., "reason":..., "img":...}]
    answer_index INTEGER NOT NULL,            -- 1-based index
    explanation TEXT NOT NULL DEFAULT '',
    grammar_note TEXT NOT NULL DEFAULT '',
    audio_ref TEXT NOT NULL DEFAULT '',
    duration_sec REAL NOT NULL DEFAULT 0,
    answer_gap_sec REAL NOT NULL DEFAULT 0,
    script_json TEXT NOT NULL DEFAULT '[]',   -- [{"sp":..., "text":..., "vi":...}]
    traps_vi TEXT NOT NULL DEFAULT '',
    vocab_json TEXT NOT NULL DEFAULT '[]',
    passage_id TEXT NOT NULL DEFAULT '',
    passage_html TEXT NOT NULL DEFAULT '',
    passage_vi TEXT NOT NULL DEFAULT '',
    cue_text TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_eq_exam ON exam_questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_eq_group ON exam_questions(group_id);

CREATE TABLE IF NOT EXISTS dict_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    headword TEXT NOT NULL,
    reading TEXT NOT NULL DEFAULT '',
    pos TEXT NOT NULL DEFAULT '',
    glosses_json TEXT NOT NULL,
    freq_rank INTEGER NOT NULL DEFAULT 999999
);

CREATE INDEX IF NOT EXISTS idx_dict_headword ON dict_entries(headword);
CREATE INDEX IF NOT EXISTS idx_dict_reading ON dict_entries(reading);

CREATE TABLE IF NOT EXISTS media_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'youtube',      -- youtube | audio | conversation_prompt
    level TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    audio_ref TEXT NOT NULL DEFAULT '',
    transcript_json TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS vocab_quizzes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vocab_id TEXT NOT NULL,
    kind TEXT NOT NULL,            -- doc | nghia | dong | trai
    prompt TEXT NOT NULL,
    prompt_reading TEXT NOT NULL DEFAULT '',
    prompt_meaning TEXT NOT NULL DEFAULT '',
    prompt_etymology TEXT NOT NULL DEFAULT '',
    options_json TEXT NOT NULL,    -- [{"label":"...","meta":"...","is_correct":true}]
    exam_refs_json TEXT NOT NULL DEFAULT '[]',
    sources_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX IF NOT EXISTS idx_vq_kind ON vocab_quizzes(kind);
CREATE INDEX IF NOT EXISTS idx_vq_vocab ON vocab_quizzes(vocab_id);

CREATE TABLE IF NOT EXISTS fixed_terms (
    term TEXT PRIMARY KEY,
    level TEXT NOT NULL,
    cat TEXT NOT NULL,
    type_label TEXT NOT NULL,
    meaning TEXT NOT NULL,
    sample_id TEXT NOT NULL DEFAULT '',
    is_suffix INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_ft_cat ON fixed_terms(cat);
CREATE INDEX IF NOT EXISTS idx_ft_level ON fixed_terms(level);
