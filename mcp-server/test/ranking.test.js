"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { extractDocDate, isAutoLearning } = require("../doc-meta");
const { computeFinalScore, rrfFusion } = require("../hybrid-search");

test("extractDocDate prefers frontmatter date, then created, then filename", () => {
  assert.equal(extractDocDate("---\ntags: [x]\ndate: 2026-09-20\n---\n# t", "32-LEARNINGS/a.md"), "2026-09-20");
  assert.equal(extractDocDate("---\ncreated: 2026-05-15\n---\n", "06/x.md"), "2026-05-15");
  assert.equal(extractDocDate("# no frontmatter", "32-LEARNINGS/2026-10-07-abc.md"), "2026-10-07");
  assert.equal(extractDocDate("# nothing", "05/plain.md"), null);
});

test("isAutoLearning detects stop-hook generated files", () => {
  assert.equal(isAutoLearning("---\ntags: [auto-learning, longbrain]\n---"), true);
  assert.equal(isAutoLearning("---\ntags: [learning, supabase]\n---"), false);
});

const rrfAt = (rank) => rrfFusion(Array.from({ length: rank }, (_, i) => ({ id: i + 1 })), [])
  .find((r) => r.id === rank).rrf;
const doc = (over = {}) => ({ days_old: 30, usage_count: 0, content: "tags: [learning]", ...over });

test("auto-learning docs are ranked below equally relevant curated docs", () => {
  const curated = computeFinalScore(rrfAt(3), doc(), 1);
  const auto = computeFinalScore(rrfAt(1), doc({ content: "tags: [auto-learning]" }), 1);
  assert.ok(curated > auto, "a curated #3 should beat an auto-learning #1");
});

test("recency breaks near-ties but cannot lift a clearly less relevant doc", () => {
  const oldTop = computeFinalScore(rrfAt(1), doc({ days_old: 400 }), 1);
  const newSecond = computeFinalScore(rrfAt(2), doc({ days_old: 0 }), 1);
  const newSixth = computeFinalScore(rrfAt(6), doc({ days_old: 0 }), 1);
  assert.ok(newSecond > oldTop, "fresh #2 may overtake stale #1");
  assert.ok(oldTop > newSixth, "fresh #6 must not overtake #1");
});

test("usage boost is bounded and log-scaled", () => {
  const unused = computeFinalScore(rrfAt(1), doc(), 100);
  const heavy = computeFinalScore(rrfAt(1), doc({ usage_count: 100 }), 100);
  assert.ok(heavy > unused);
  assert.ok(heavy / unused <= 1.2);
});
