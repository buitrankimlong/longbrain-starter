"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { LongbrainDB } = require("../db");
const { hybridSearch } = require("../hybrid-search");

const SMALL_CATEGORY = "35-DECISIONS";

function vecFor(seed) {
  const v = new Float32Array(512);
  v[seed % 512] = 1;
  return v;
}

function buildDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "longbrain-test-"));
  const db = new LongbrainDB(path.join(dir, "test.db"));
  // 150 big-category docs that mention "database" many times → outrank decisions in global top-100
  for (let i = 0; i < 150; i++) {
    const { id } = db.upsertDocument(`32-LEARNINGS/l${i}.md`, `learning ${i}`, "32-LEARNINGS",
      "database database database postgres database schema database", `h${i}`);
    db.upsertVector(id, vecFor(1));
  }
  for (let i = 0; i < 2; i++) {
    const { id } = db.upsertDocument(`35-DECISIONS/d${i}.md`, `decision ${i}`, SMALL_CATEGORY,
      "chose a database for the internal app " + "filler ".repeat(200), `d${i}`);
    db.upsertVector(id, vecFor(400));
  }
  return { db, dir };
}

test("category filter finds small-category docs buried below the global top-100 (keyword query)", async () => {
  const { db } = buildDb();
  const r = await hybridSearch(db, "database", { limit: 10, category: SMALL_CATEGORY });
  assert.equal(r.results.length, 2);
  assert.ok(r.results.every((x) => x.category === SMALL_CATEGORY));
});

test("category filter also applies to the vector leg (hybrid query)", async () => {
  const { db } = buildDb();
  const embed = async () => vecFor(1); // nearest to the learnings, not the decisions
  const r = await hybridSearch(db, "which database did we pick", { limit: 10, category: SMALL_CATEGORY, embed });
  assert.equal(r.strategy, "HYBRID");
  assert.equal(r.results.length, 2);
  assert.ok(r.results.every((x) => x.vec_rank !== null), "decisions should get a vector rank");
});

test("vector failure falls back to FTS instead of throwing", async () => {
  const { db } = buildDb();
  const embed = async () => { throw new Error("timeout"); };
  const r = await hybridSearch(db, "internal app database", { limit: 5, embed });
  assert.ok(r.results.length > 0);
});
