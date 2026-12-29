"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { LongbrainDB } = require("../db");
const { searchVaultFts } = require("../../.claude/hooks/lib/vault-search");

// 600 filler docs (vault-sized) make common syllables ("lam", "loi", "cach") common, like in the real vault
function buildVault() {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lb-vs-")), "v.db");
  const db = new LongbrainDB(dbPath);
  const add = (p, title, cat, body) => db.upsertDocument(p, title, cat, body, p);
  for (let i = 0; i < 600; i++) {
    add(`32-LEARNINGS/2026-01-01-filler-${i}.md`, `ghi chu so ${i}`, "32-LEARNINGS",
      `---\ndate: 2026-01-01\ntags: [learning]\n---\nlàm việc lỗi cách xử lý lên server ghi chú ${i}`);
  }
  add("32-LEARNINGS/2026-10-07-Baileys-WhatsApp.md", "Baileys WhatsApp đăng nhập bằng mã ghép nối", "32-LEARNINGS",
    "---\ndate: 2026-10-07\ntags: [learning]\n---\nBaileys WhatsApp mã ghép nối, gửi nhóm theo lượt, đăng bài nhóm.");
  add("32-LEARNINGS/2026-10-07-auto-baileys.md", "longbrain 802a8408", "32-LEARNINGS",
    "---\ntags: [auto-learning, longbrain]\ndate: 2026-10-07\n---\nBaileys WhatsApp mã ghép nối lặp lại trong log phiên.");
  add("32-LEARNINGS/2026-05-18-fb-http.md", "Facebook scraping HTTP thuần KHÔNG hoạt động hiệu quả", "32-LEARNINGS",
    "---\ndate: 2026-05-18\ntags: [learning]\n---\nCách cũ không hoạt động, kiểm tra lại hiệu quả.");
  add("00-NEVER-AGAIN/NA-099-baileys.md", "NA-099 Baileys", "00-NEVER-AGAIN", "Baileys WhatsApp mã ghép nối");
  add("30-PROJECTS/chat-app/checklist.md", "checklist", "30-PROJECTS", "Baileys WhatsApp mã ghép nối template");
  db.db.close();
  return dbPath;
}

test("finds the curated doc for a distinctive query", () => {
  const r = searchVaultFts("đăng nhập WhatsApp bằng mã ghép nối", 5, { dbPath: buildVault() });
  assert.ok(r.length > 0);
  assert.match(r[0].path, /Baileys-WhatsApp/);
});

test("injects nothing for filler prompts", () => {
  const dbPath = buildVault();
  for (const q of ["Làm hết đi", "ok tiếp tục đi em", "Hãy làm 1 đến 5 luôn đi, hãy làm full cho tôi"]) {
    assert.deepEqual(searchVaultFts(q, 5, { dbPath }), [], q);
  }
});

test("injects nothing when only common syllables match", () => {
  const r = searchVaultFts("cách xử lý lỗi khi làm việc", 5, { dbPath: buildVault() });
  assert.deepEqual(r, []);
});

test("auto-learning ranks below the curated doc and never-again/checklist files are excluded", () => {
  const r = searchVaultFts("Baileys WhatsApp mã ghép nối", 5, { dbPath: buildVault() });
  const paths = r.map((x) => x.path);
  assert.ok(paths.indexOf("32-LEARNINGS/2026-10-07-Baileys-WhatsApp.md") <
            Math.max(0, paths.indexOf("32-LEARNINGS/2026-10-07-auto-baileys.md")) || !paths.includes("32-LEARNINGS/2026-10-07-auto-baileys.md"));
  assert.ok(!paths.some((p) => p.startsWith("00-NEVER-AGAIN/")));
  assert.ok(!paths.some((p) => p.endsWith("/checklist.md")));
});

test("every result reports its recency so the audit log shows the boost that was really applied", () => {
  const r = searchVaultFts("Baileys WhatsApp mã ghép nối", 5, { dbPath: buildVault() });
  assert.ok(r.length > 0);
  for (const d of r) assert.ok(typeof d.recency === "number" && d.recency >= 0 && d.recency <= 1, JSON.stringify(d.recency));
});

test("returns null when the DB is unavailable so the caller can fall back", () => {
  assert.equal(searchVaultFts("baileys whatsapp", 5, { dbPath: path.join(os.tmpdir(), "nope-lb.db") }), null);
});

test("everyday vocabulary alone does not count as a topic", () => {
  assert.deepEqual(searchVaultFts("Xem nó có hoạt động hiệu quả không", 5, { dbPath: buildVault() }), []);
});

test("a short prompt with one rare topic still finds it", () => {
  const r = searchVaultFts("lỗi baileys", 5, { dbPath: buildVault() });
  assert.match(r[0].path, /Baileys-WhatsApp/);
});

test("words with đ match the FTS index whether typed with or without diacritics", () => {
  const dbPath = buildVault();
  for (const q of ["đăng bài nhóm baileys", "dang bai nhom baileys"]) {
    const r = searchVaultFts(q, 5, { dbPath });
    assert.ok(r.some((x) => x.matched.includes("dang bai") || x.matched.includes("nhom")), q);
  }
});
