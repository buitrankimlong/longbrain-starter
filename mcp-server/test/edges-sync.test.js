"use strict";
/** edges-sync.js: chép liên kết đồ thị giữa hai DB theo đường dẫn bài (id khác nhau vẫn khớp). */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LongbrainDB } = require("../db");
const { exportEdges, importEdges, stats } = require("../edges-sync");

const newDb = () => new LongbrainDB(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "es-")), "t.db"));

test("liên kết sang DB khác theo đường dẫn, bỏ bài thiếu, nhập hai lần không nhân đôi", () => {
  const a = newDb();
  const x = a.upsertDocument("32-LEARNINGS/x.md", "X", "32-LEARNINGS", "nội dung x đủ dài", "h1").id;
  const y = a.upsertDocument("32-LEARNINGS/y.md", "Y", "32-LEARNINGS", "nội dung y đủ dài", "h2").id;
  const z = a.upsertDocument("32-LEARNINGS/z.md", "Z", "32-LEARNINGS", "nội dung z đủ dài", "h3").id;
  a.addEdge(x, y, "relates_to", 0.9);
  a.addEdge(y, z, "relates_to", 0.8);
  const rows = exportEdges(a);
  assert.equal(rows.length, 2);

  const b = newDb(); // thứ tự khác → id khác; thiếu z
  b.upsertDocument("32-LEARNINGS/y.md", "Y", "32-LEARNINGS", "nội dung y đủ dài", "h2");
  b.upsertDocument("32-LEARNINGS/x.md", "X", "32-LEARNINGS", "nội dung x đủ dài", "h1");
  const r = importEdges(b, rows);
  assert.deepEqual(r, { added: 1, missing: 1, total: 2 });
  assert.equal(importEdges(b, rows).added, 0);
  const s = stats(b);
  assert.equal(s.edges, 1);
  assert.equal(s.orphans, 0);
  const e = b.db.prepare("SELECT a.path f, c.path t FROM kg_edges k JOIN documents a ON a.id=k.from_id JOIN documents c ON c.id=k.to_id").get();
  assert.deepEqual({ ...e }, { f: "32-LEARNINGS/x.md", t: "32-LEARNINGS/y.md" });
  a.db.close(); b.db.close();
});
