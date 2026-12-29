"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { LongbrainDB } = require("../db");

function tempDb() {
  return new LongbrainDB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lb-usage-")), "t.db"));
}

test("trackUsageByPath counts a read on the matching document", () => {
  const db = tempDb();
  db.upsertDocument("32-LEARNINGS/2026-10-07-x.md", "x", "32-LEARNINGS", "---\ndate: 2026-10-07\n---", "h");
  assert.equal(db.trackUsageByPath("32-LEARNINGS/2026-10-07-x.md", "read"), true);
  assert.equal(db.getDocumentByPath("32-LEARNINGS/2026-10-07-x.md").usage_count, 1);
});

test("trackUsageByPath accepts Windows separators and ignores unknown files", () => {
  const db = tempDb();
  db.upsertDocument("06-KNOWLEDGE-MEMORY/rag.md", "rag", "06-KNOWLEDGE-MEMORY", "body", "h");
  assert.equal(db.trackUsageByPath("06-KNOWLEDGE-MEMORY\\rag.md"), true);
  assert.equal(db.trackUsageByPath("nope/missing.md"), false);
});

test("upsertDocument stores the knowledge date from frontmatter", () => {
  const db = tempDb();
  db.upsertDocument("32-LEARNINGS/a.md", "a", "32-LEARNINGS", "---\ndate: 2025-01-02\n---", "h");
  assert.equal(db.getDocumentByPath("32-LEARNINGS/a.md").doc_date, "2025-01-02");
});
