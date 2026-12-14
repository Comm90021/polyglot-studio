import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  decodeWebBytes,
  extractWikipediaSections,
  parseWikipediaFeatured,
  parseWikipediaSearch,
  wikiApiUrl,
  wikiPageUrl,
} from '../src/core/article_extract.ts';
import {
  cleanExamTextForSpeech,
  drawMondaiAssignments,
  getSharedOptionImg,
  groupQuestionsByPassage,
  isListeningPrintedOptions,
  normalizeStarPlaceholders,
  renderSafeExamHtml,
  rerollMondaiAssignment,
  scoreExamPaper,
  examLevels,
  examSessions,
  shufflePractice,
} from '../src/core/exam_logic.ts';
import { parseTxtBook } from '../src/core/book_parser.ts';
import { buildTtsChunks } from '../src/core/tts.ts';
import { tokenizeWithFixedTerms } from '../src/core/fixed_matcher.ts';
import { VOCAB_MASK_PRESETS, formatQuizView } from '../src/core/vocab_logic.ts';

test('pairs each session with the right audio and separates predictions by level', () => {
  const doc = { id: 'n2-2024-12', level: 'N2', kind: 'reading_grammar', year: 2024, month: 12 };
  const papers = [
    { ...doc, id: 'du-doan-chot', year: 2026 },
    { ...doc, id: 'n1-2024-12', level: 'N1' },
    { ...doc, id: doc.id + '-listen', kind: 'listening' },
    doc,
  ];
  assert.deepEqual(examLevels(papers), ['N1', 'N2']);
  const sessions = examSessions(papers, 'N2');
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].audio.id, doc.id + '-listen');
  assert.equal(sessions[1].predicted, true);
  assert.equal(examSessions(papers, 'N1')[0].audio, undefined);
});

test('a shared track stays ordered when shuffled with other questions', () => {
  const items = ['group.mp3', 'group.mp3', 'other.mp3'].map((audio_ref, id) => ({ question: { id, audio_ref } }));
  assert.deepEqual(shufflePractice(items, () => 0).map(x => x.question.id), [2, 0, 1]);
});

test('same 90/180 passes N2 and falls short of N1', () => {
  const sections = ['moji', 'dokkai', 'choukai'].map(key => ({
    key, groups: [{ questions: [{ id: key, answer_index: 1 }, { id: key + '-2', answer_index: 1 }] }],
  }));
  const picks = { moji: 1, dokkai: 1, choukai: 1 };
  assert.equal(scoreExamPaper({ sections, level: 'N2' }, picks).scaled.passed, true);
  assert.equal(scoreExamPaper({ sections, level: 'N1' }, picks).scaled.passed, false);
  assert.equal(scoreExamPaper({ sections, level: 'N1' }, { ...picks, 'moji-2': 1 }).scaled.passed, true);
});

test('isListeningPrintedOptions follows official JLPT booklet printing rules', () => {
  assert.equal(isListeningPrintedOptions(1, '1'), true);
  assert.equal(isListeningPrintedOptions(2, '4'), true);
  assert.equal(isListeningPrintedOptions(3, '1'), false);
  assert.equal(isListeningPrintedOptions(4, '2'), false);
  assert.equal(isListeningPrintedOptions(5, '1'), false);
  assert.equal(isListeningPrintedOptions(5, '2-1'), true);
  assert.equal(isListeningPrintedOptions(5, '3-2'), true);
});

test('getSharedOptionImg detects shared diagram vs distinct images', () => {
  assert.equal(
    getSharedOptionImg([
      { text: '1', meaning: '', reason: '', img: 'audio/2018-12/img/c-m1-1.png' },
      { text: '2', meaning: '', reason: '', img: 'audio/2018-12/img/c-m1-1.png' },
    ]),
    'audio/2018-12/img/c-m1-1.png',
  );
  assert.equal(
    getSharedOptionImg([
      { text: '1', meaning: '', reason: '', img: 'a.png' },
      { text: '2', meaning: '', reason: '', img: 'b.png' },
    ]),
    null,
  );
  assert.equal(getSharedOptionImg([{ text: '1', meaning: '', reason: '' }]), null);
});

test('groupQuestionsByPassage groups consecutive questions with same passage_id', () => {
  const blocks = groupQuestionsByPassage([
    { id: 'q1', passage_id: 'p1', passage_html: '<p>A</p>', passage_vi: 'A' },
    { id: 'q2', passage_id: 'p1', passage_html: '<p>A</p>', passage_vi: 'A' },
    { id: 'q3', passage_id: 'p2', passage_html: '<p>B</p>', passage_vi: 'B' },
    { id: 'q4', passage_id: '', passage_html: '', passage_vi: '' },
  ]);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].questions.length, 2);
  assert.equal(blocks[1].questions.length, 1);
  assert.equal(blocks[2].questions.length, 1);
});

test('scoreExamPaper computes scaled JLPT /180 and section floor pass/fail', () => {
  const mkQ = (id, ans) => ({
    id,
    group_no: 1,
    section_key: 'moji',
    q_no: id,
    prompt_html: '',
    prompt_vi: '',
    options: [],
    answer_index: ans,
    explanation: '',
    grammar_note: '',
    audio_ref: '',
    duration_sec: 0,
    answer_gap_sec: 0,
    script: [],
    traps_vi: '',
  });
  const paper = {
    id: 'test-full',
    level: 'N2',
    label: 'Full Test',
    kind: 'full',
    sections: [
      { key: 'moji', label: '文字', label_vi: 'Từ vựng', duration_sec: 0, max_score: 60, groups: [{ id: 'g1', group_no: 1, kind: 'K1', kind_native: '', instruction: '', intro_audio: '', questions: [mkQ('l1', 1), mkQ('l2', 2)] }] },
      { key: 'dokkai', label: '読解', label_vi: 'Đọc', duration_sec: 0, max_score: 60, groups: [{ id: 'g10', group_no: 10, kind: 'K10', kind_native: '', instruction: '', intro_audio: '', questions: [mkQ('r1', 1), mkQ('r2', 2)] }] },
      { key: 'choukai', label: '聴解', label_vi: 'Nghe', duration_sec: 0, max_score: 60, groups: [{ id: 'gm1', group_no: 1, kind: 'M1', kind_native: '', instruction: '', intro_audio: '', questions: [mkQ('c1', 1), mkQ('c2', 2)] }] },
    ],
  };

  // All right -> 180/180 pass
  const passRes = scoreExamPaper(paper, { l1: 1, l2: 2, r1: 1, r2: 2, c1: 1, c2: 2 });
  assert.equal(passRes.scaled.total, 180);
  assert.equal(passRes.scaled.passed, true);

  // Section floor fail: listen = 0/60 even though lang+read = 120 >= 90
  const floorFail = scoreExamPaper(paper, { l1: 1, l2: 2, r1: 1, r2: 2, c1: 4, c2: 4 });
  assert.equal(floorFail.scaled.total, 120);
  assert.equal(floorFail.scaled.listen, 0);
  assert.equal(floorFail.scaled.passed, false);
});

test('drawMondaiAssignments and rerollMondaiAssignment respect options and avoid duplicates', () => {
  const pool = [
    { exam_id: 'n2-2020-12', exam_label: '12/2020', year: 2020, month: 12, kind: 'reading_grammar', section_key: 'moji', group_no: 1, group_kind: 'Kanji', group_kind_native: '', question_count: 5, done_count: 0 },
    { exam_id: 'n2-2021-07', exam_label: '07/2021', year: 2021, month: 7, kind: 'reading_grammar', section_key: 'moji', group_no: 1, group_kind: 'Kanji', group_kind_native: '', question_count: 5, done_count: 2 },
    { exam_id: 'n2-2020-12', exam_label: '12/2020', year: 2020, month: 12, kind: 'reading_grammar', section_key: 'moji', group_no: 2, group_kind: 'Viết', group_kind_native: '', question_count: 5, done_count: 0 },
    { exam_id: 'n2-2021-07', exam_label: '07/2021', year: 2021, month: 7, kind: 'reading_grammar', section_key: 'moji', group_no: 2, group_kind: 'Viết', group_kind_native: '', question_count: 5, done_count: 0 },
    { exam_id: 'n2-2020-12-listen', exam_label: 'Nghe 12/2020', year: 2020, month: 12, kind: 'listening', section_key: 'choukai', group_no: 1, group_kind: 'Nghe 1', group_kind_native: '', question_count: 5, done_count: 0 },
  ];
  const opts = { fromYear: 2020, toYear: 2026, preferNew: true, uniqueExam: true, includeListening: true };
  const drawn = drawMondaiAssignments(pool, opts, () => 0);
  assert.equal(drawn.length, 3);
  assert.equal(drawn[0].exam_id, 'n2-2020-12'); // preferred done_count === 0
  assert.equal(drawn[1].exam_id, 'n2-2021-07'); // uniqueExam avoided n2-2020-12
  const rerolled = rerollMondaiAssignment(drawn, 0, pool, { ...opts, preferNew: false }, () => 0);
  assert.equal(rerolled?.exam_id, 'n2-2021-07');
});

test('formatQuizView handles normal and reverse meaning quizzes', () => {
  assert.ok(VOCAB_MASK_PRESETS.some((p) => p.id === 'reading' && p.mask.hideReading));
  const quiz = {
    id: 1,
    vocab_id: 'ja-v-001',
    kind: 'nghia',
    prompt: '相互',
    prompt_reading: 'そうご',
    prompt_meaning: 'lẫn nhau',
    prompt_etymology: 'TƯƠNG HỖ',
    options: [
      { label: 'lẫn nhau', meta: '相互 · そうご · lẫn nhau', is_correct: true },
      { label: 'mơ hồ', meta: '曖昧 · あいまい · mơ hồ', is_correct: false },
    ],
    exam_refs: [],
    sources: [],
    mark_status: 'unmarked',
  };
  const normal = formatQuizView(quiz, false);
  assert.equal(normal.prompt, '相互');
  assert.equal(normal.options[0].label, 'lẫn nhau');

  const rev = formatQuizView(quiz, true);
  assert.equal(rev.prompt, 'lẫn nhau');
  assert.equal(rev.options[0].label, '相互');
  assert.equal(rev.options[1].label, '曖昧');
});

test('decodeWebBytes handles UTF-8 BOM and Shift_JIS Aozora headers cleanly', () => {
  const sjisMeta = Buffer.concat([
    Buffer.from('<html><head><meta charset="Shift_JIS"></head><body>', 'ascii'),
    Buffer.from([0x96, 0x9e, 0x8a, 0xe8]), // 満願 in Shift_JIS
    Buffer.from('</body></html>', 'ascii'),
  ]);
  const decodedSjis = decodeWebBytes(new Uint8Array(sjisMeta), 'utf-8');
  assert.match(decodedSjis, /満願/);

  const utf8Bom = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from('茶道（さどう）', 'utf-8'),
  ]);
  assert.equal(decodeWebBytes(new Uint8Array(utf8Bom)), '茶道（さどう）');
});

test('Wikipedia extract and source manifest exclude NHK and fake placeholders', () => {
  const blocks = extractWikipediaSections(
    '茶道は日本の伝統文化である。\n== 概要 ==\n抹茶を用いる儀式である。\n== 参考文献 ==\n除外されるべき文献。',
  );
  assert.deepEqual(
    blocks.map((b) => b.text),
    ['茶道は日本の伝統文化である。', '概要', '抹茶を用いる儀式である。'],
  );

  const featured = parseWikipediaFeatured(
    { tfa: { title: '和食', normalizedtitle: '和食', extract: '日本の伝統的な食文化' } },
    'ja.wikipedia.org',
    '2026-12-02',
  );
  assert.equal(featured.length, 1);
  assert.equal(featured[0].url, wikiPageUrl('ja.wikipedia.org', '和食'));

  const searchRes = parseWikipediaSearch(
    {
      query: {
        search: [
          { title: '短い記事', size: 500, snippet: 'too short' },
          { title: '新幹線', size: 18000, snippet: '日本の高速鉄道網' },
        ],
      },
    },
    'ja.wikipedia.org',
  );
  assert.equal(searchRes.length, 1);
  assert.equal(searchRes[0].title, '新幹線');
  assert.match(wikiApiUrl('ja.wikipedia.org', { action: 'query' }), /origin=\*/);

  const sourcesText = fs.readFileSync(new URL('../packs/ja/sources.json', import.meta.url), 'utf-8');
  assert.equal(/nhk/i.test(sourcesText), false);
  const sources = JSON.parse(sourcesText);
  assert.ok(sources.some((s) => s.id === 'nippon-ja'));
  assert.ok(sources.some((s) => s.id === 'aozora'));

  const seedText = fs.readFileSync(new URL('../packs/ja/sample_seed.json', import.meta.url), 'utf-8');
  assert.equal(/dQw4w9WgXcQ|news\.web\.nhk/i.test(seedText), false);
});

test('fixed_terms.json loads all 1,427 terms with context-aware boundaries and excludes exams', () => {
  const fixed = JSON.parse(
    fs.readFileSync(new URL('../packs/ja/fixed_terms.json', import.meta.url), 'utf-8'),
  );
  assert.equal(fixed.length, 1427);
  const rules = JSON.parse(
    fs.readFileSync(new URL('../packs/ja/highlight_rules.json', import.meta.url), 'utf-8'),
  );

  const sample =
    '日本では一方的な決定を実施せざるを得ない。一方、もう帰った。すぐ始める。では、確認しよう。おもうし、つよく押す。事実を確認し、事実、効果がある。';
  const spans = tokenizeWithFixedTerms(sample, 'cjk_no_space', rules, fixed);
  const hits = spans.filter((s) => s.group_id);
  const terms = hits.map((s) => s.text);

  assert.ok(terms.includes('せざるを得ない'));
  assert.equal(terms.filter((t) => t === '一方').length, 1);
  assert.equal(terms.filter((t) => t === 'では').length, 1);
  assert.equal(terms.filter((t) => t === 'もう').length, 1);
  assert.equal(terms.filter((t) => t === 'すぐ').length, 1);
  assert.equal(terms.filter((t) => t === 'よく').length, 0);
  assert.equal(terms.filter((t) => t === '事実').length, 1);

  const seHit = hits.find((h) => h.text === 'せざるを得ない');
  assert.equal(seHit?.level, 'N2');
  assert.ok(seHit?.meaning?.length > 5);

  const onlyN2N1 = tokenizeWithFixedTerms(
    'それに伴い対応せざるを得ない。しかし、すぐ確認する。',
    'cjk_no_space',
    rules,
    fixed,
    ['N2', 'N1'],
  )
    .filter((s) => s.group_id)
    .map((s) => s.text);
  assert.deepEqual(onlyN2N1, ['それに伴い', 'せざるを得ない']);

  const examSrc = fs.readFileSync(new URL('../src/modules/exam.ts', import.meta.url), 'utf-8');
  const examHelperSrc = fs.readFileSync(new URL('../src/modules/exam_helpers.ts', import.meta.url), 'utf-8');
  assert.equal(/tokenizeText|lookupFixedTerms|tokenizeWithFixedTerms/.test(examSrc + examHelperSrc), false);
});

test('renderSafeExamHtml fixes star PUA glyphs and preserves <u> formatting safely', () => {
  const starRaw = 'A「どこまで進んだ?」\nB「問題を \ue000 \ue000 \ue001 \ue000 終わったよ。」';
  assert.equal(normalizeStarPlaceholders(starRaw), 'A「どこまで進んだ?」\nB「問題を ＿＿ ＿＿ ＿★＿ ＿＿ 終わったよ。」');

  const starHtml = renderSafeExamHtml(starRaw, { preserveNewlines: true });
  assert.match(starHtml, /<br \/>/);
  assert.match(starHtml, /class="star-blank"/);
  assert.match(starHtml, /class="star-mark"/);
  assert.equal(/[\ue000\ue001]/.test(starHtml), false);

  // Mondai 6 option & broken <u>Ex<u> auto-repair + safe escaping of angle brackets
  const optHtml = renderSafeExamHtml('友達に<u>取材</u>しました。<u>Ex<u> 「<団体割引>」');
  assert.match(optHtml, /<u>取材<\/u>/);
  assert.match(optHtml, /<u>Ex<\/u>/);
  assert.match(optHtml, /&lt;団体割引&gt;/);

  const spoken = cleanExamTextForSpeech('<u>とりあえず</u>問題を \ue000 \ue001 終わった。');
  assert.equal(/[\ue000\ue001<>＿★]/.test(spoken), false);
  assert.match(spoken, /とりあえず/);
});

test('buildTtsChunks splits long Japanese paragraphs under native TTS limits', () => {
  const longPara = `${'日本語の勉強を毎日続けています。'.repeat(40)}`;
  const chunks = buildTtsChunks(['**きっかけ**[1]は小さな本でした。', longPara], 200);
  assert.ok(chunks.length >= 4);
  assert.equal(chunks[0].text, 'きっかけは小さな本でした。');
  assert.ok(chunks.every((c) => c.text.length <= 200));
});

test('parseTxtBook decodes Aozora ruby and splits chapters cleanly', () => {
  const sampleTxt = [
    '第1章 出発',
    '｜東京《とうきょう》の朝は静かだった。',
    '第2章 再会',
    '友人《ゆうじん》と駅で会った。',
  ].join('\n');
  const book = parseTxtBook('my-story.txt', new TextEncoder().encode(sampleTxt));
  assert.equal(book.title, 'my-story');
  assert.equal(book.format, 'txt');
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].title, '第1章 出発');
  assert.equal(book.chapters[0].blocks[1].text, '東京の朝は静かだった。');
  assert.match(book.chapters[0].blocks[1].rubyHtml || '', /<ruby>東京/);
});
