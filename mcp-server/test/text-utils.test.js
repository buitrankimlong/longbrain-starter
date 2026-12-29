"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { foldText, queryUnits, buildFtsQuery, bm25Idf, ftsUnitExpr } = require("../text-utils");

test("foldText strips Vietnamese diacritics including đ", () => {
  assert.equal(foldText("Xoá sản phẩm ĐÃ đăng"), "xoa san pham da dang");
});

test("queryUnits keeps meaningful words and adjacent pairs, drops filler", () => {
  const u = queryUnits("Hãy xoá sản phẩm trong admin panel đi");
  assert.ok(u.unigrams.includes("admin"));
  assert.ok(u.unigrams.includes("pham"));
  assert.ok(!u.unigrams.includes("hay"), "filler 'hãy' must be dropped");
  assert.ok(!u.unigrams.includes("di"), "filler 'đi' must be dropped");
  assert.ok(u.bigrams.includes("san pham"));
  assert.ok(u.bigrams.includes("admin panel"));
  assert.ok(!u.bigrams.includes("pham admin"), "pairs must not jump over a dropped word");
});

test("queryUnits returns nothing for pure filler", () => {
  const u = queryUnits("ok làm hết đi em nhé");
  assert.deepEqual(u.unigrams, []);
  assert.deepEqual(u.bigrams, []);
});

test("buildFtsQuery ORs quoted phrases and terms so one missing word does not kill recall", () => {
  const q = buildFtsQuery("hook longbrain bị mất khỏi settings.json");
  assert.match(q, / OR /);
  assert.match(q, /"longbrain"/);
  assert.doesNotMatch(q, /\bAND\b/);
});

test("buildFtsQuery escapes quotes and returns empty string when nothing is left", () => {
  assert.equal(buildFtsQuery("làm đi"), "");
  assert.doesNotThrow(() => buildFtsQuery('say "hi" now'));
});

test("bm25Idf is high for rare terms and low for common ones", () => {
  assert.ok(bm25Idf(2000, 2) > 5);
  assert.ok(bm25Idf(2000, 1500) < 1);
});

test("no junk pairs straddling an everyday phrase", () => {
  const u = queryUnits("xem có hoạt động hiệu quả không");
  assert.ok(u.bigrams.includes("hoat dong"));
  assert.ok(u.bigrams.includes("hieu qua"));
  assert.ok(!u.bigrams.includes("dong hieu"));
});

test("ftsUnitExpr searches both d and đ for d-initial syllables (FTS unicode61 keeps đ)", () => {
  const e = ftsUnitExpr("dang bai");
  assert.match(e, /"dang bai"/);
  assert.match(e, /"đang bai"/);
  assert.equal(ftsUnitExpr("python"), '"python"');
  assert.equal((ftsUnitExpr("di dong").match(/"/g) || []).length / 2, 4);
});
