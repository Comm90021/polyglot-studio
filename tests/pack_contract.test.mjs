import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PACKS_DIR = path.join(ROOT, 'packs');

test('all language packs satisfy the Pack Contract', () => {
  const entries = fs.readdirSync(PACKS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_'));
  assert.ok(entries.length >= 2, 'Expected at least ja and en packs');

  for (const dir of entries) {
    const pDir = path.join(PACKS_DIR, dir.name);
    const manifest = JSON.parse(fs.readFileSync(path.join(pDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.id, dir.name);
    assert.ok(['cjk_no_space', 'space_delimited', 'hangul'].includes(manifest.script_type));
    assert.ok(Array.isArray(manifest.levels) && manifest.levels.length > 0);
    assert.ok(manifest.tts?.bcp47);

    const blueprint = JSON.parse(fs.readFileSync(path.join(pDir, 'exam_blueprint.json'), 'utf8'));
    assert.equal(blueprint.pack_id, dir.name);
    for (const lv of Object.values(blueprint.levels)) {
      assert.ok(Array.isArray(lv.sections) && lv.sections.length > 0);
    }

    const rules = JSON.parse(fs.readFileSync(path.join(pDir, 'highlight_rules.json'), 'utf8'));
    assert.equal(rules.pack_id, dir.name);
    assert.ok(Array.isArray(rules.groups) && rules.groups.length > 0);

    const seed = JSON.parse(fs.readFileSync(path.join(pDir, 'sample_seed.json'), 'utf8'));
    assert.ok(Array.isArray(seed.vocab_items) && seed.vocab_items.length > 0);
    assert.ok(Array.isArray(seed.articles) && seed.articles.length > 0);
    assert.ok(Array.isArray(seed.exams) && seed.exams.length > 0);
  }
});
