-- Persistent User Progress Database (progress.sqlite)
-- Separated from content.sqlite so pack updates or switching languages never lose user progress.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS srs_cards (
    pack_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    item_type TEXT NOT NULL DEFAULT 'vocab', -- vocab | grammar | custom
    term TEXT NOT NULL,
    reading TEXT NOT NULL DEFAULT '',
    meaning TEXT NOT NULL,
    extra TEXT NOT NULL DEFAULT '',
    box INTEGER NOT NULL DEFAULT 0,
    ease REAL NOT NULL DEFAULT 2.5,
    interval_days INTEGER NOT NULL DEFAULT 1,
    due_date TEXT NOT NULL,                  -- YYYY-MM-DD
    lapses INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pack_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_srs_due ON srs_cards(pack_id, due_date);

CREATE TABLE IF NOT EXISTS vocab_marks (
    pack_id TEXT NOT NULL,
    vocab_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unknown',  -- unknown | learning | known
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pack_id, vocab_id)
);

CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pack_id TEXT NOT NULL,
    exam_id TEXT NOT NULL,
    section_key TEXT NOT NULL,
    group_no INTEGER NOT NULL DEFAULT 0,
    question_id TEXT NOT NULL,
    selected_index INTEGER NOT NULL,
    is_correct INTEGER NOT NULL,
    elapsed_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attempts_pack ON attempts(pack_id, created_at);

CREATE TABLE IF NOT EXISTS mock_results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pack_id TEXT NOT NULL,
    exam_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'timed',      -- timed | random_mix | section
    total_score INTEGER NOT NULL,
    max_score INTEGER NOT NULL,
    passed INTEGER NOT NULL DEFAULT 0,
    section_scores_json TEXT NOT NULL,       -- {"lang": 42, "read": 38, "listen": 40}
    picks_json TEXT NOT NULL DEFAULT '{}',
    config_json TEXT NOT NULL DEFAULT '{}',
    duration_sec INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS question_status (
    pack_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    exam_id TEXT NOT NULL,
    section_key TEXT NOT NULL,
    group_no INTEGER NOT NULL DEFAULT 0,
    last_selected INTEGER,
    is_correct INTEGER NOT NULL DEFAULT 0,
    is_wrong INTEGER NOT NULL DEFAULT 0,
    starred INTEGER NOT NULL DEFAULT 0,
    attempts_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pack_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_qs_wrong ON question_status(pack_id, is_wrong);
CREATE INDEX IF NOT EXISTS idx_qs_star ON question_status(pack_id, starred);

CREATE TABLE IF NOT EXISTS article_progress (
    pack_id TEXT NOT NULL,
    article_id TEXT NOT NULL,
    read_done INTEGER NOT NULL DEFAULT 0,
    quiz_score INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (pack_id, article_id)
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
