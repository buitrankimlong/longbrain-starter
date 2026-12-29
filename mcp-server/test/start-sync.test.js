"use strict";
/** Hook đầu phiên (vault-pull-start.js): nạp bài kéo về vào DB + khối nhắc — lib/start-sync.js */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const HOOKS = path.join(__dirname, "..", "..", ".claude", "hooks");
const { indexPulled, buildStartReport } = require(path.join(HOOKS, "lib", "start-sync"));
const { LongbrainDB } = require(path.join(__dirname, "..", "db.js"));

function fakeRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "ss-repo-"));
  return repo;
}
function put(root, rel, text) {
  const f = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
}
test("bài học kéo về được nạp vào DB ngay, tìm FTS thấy; xoá thì gỡ khỏi DB", () => {
  const repo = fakeRepo();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-db-")), "t.db");
  const rel = "AI Knowledge Build/32-LEARNINGS/2026-11-12-zzthu-dongbo.md";
  put(repo, rel, "---\ntitle: Bài thử đồng bộ quokkaxyz\n---\nNội dung quokkaxyz chuyển máy\n");
  assert.equal(indexPulled(repo, [{ status: "A", path: rel }, { status: "A", path: "README.md" }], { dbPath }), 1);
  const db = new LongbrainDB(dbPath);
  const hit = db.db.prepare("SELECT d.title FROM docs_fts f JOIN documents d ON d.id = f.rowid WHERE docs_fts MATCH 'quokkaxyz'").all();
  assert.equal(hit.length, 1);
  assert.equal(hit[0].title, "Bài thử đồng bộ quokkaxyz");
  db.db.close();
  fs.rmSync(path.join(repo, ...rel.split("/")));
  indexPulled(repo, [{ status: "D", path: rel }], { dbPath });
  const db2 = new LongbrainDB(dbPath);
  assert.equal(db2.getDocumentByPath("32-LEARNINGS/2026-11-12-zzthu-dongbo.md"), undefined);
  db2.db.close();
});

test("khối nhắc: số tệp đổi, tên bài học mới", () => {
  const repo = fakeRepo();
  put(repo, "AI Knowledge Build/32-LEARNINGS/a.md", "---\ntitle: Cách sửa lỗi Y\n---\nx\n");
  const r = { status: "pulled", changed: [{ status: "A", path: "AI Knowledge Build/32-LEARNINGS/a.md" }, { status: "M", path: "README.md" }] };
  const t = buildStartReport(r, { repo, indexed: 1 });
  assert.match(t, /\[LONGBRAIN-SYNC\].*1 tệp vault/);
  assert.match(t, /Cách sửa lỗi Y/);
});

test("không có gì mới → không in gì; mất mạng → một dòng báo dùng bản trên máy", () => {
  const repo = fakeRepo();
  assert.equal(buildStartReport({ status: "current", changed: [] }, { repo }), "");
  assert.match(buildStartReport({ status: "offline", changed: [], detail: "" }, { repo }), /Không kéo được GitHub/);
});
