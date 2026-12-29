#!/usr/bin/env node
/**
 * Longbrain — chép liên kết đồ thị (kg_edges) giữa hai máy theo ĐƯỜNG DẪN bài (id hai DB khác nhau).
 *
 *   node edges-sync.js export <tệp.json>          xuất liên kết của máy này
 *   node edges-sync.js import <tệp.json>          nhập (bỏ qua bài máy này không có), sao lưu DB trước
 *   node edges-sync.js stats                      đếm bài, liên kết, bài mồ côi
 *   node edges-sync.js relink [maxDocs]           nối thêm bài còn mồ côi (auto-link.js)
 * Thêm --db <đường dẫn> để dùng DB khác (test).
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { LongbrainDB } = require("./db");

function openDb(argv) {
  const i = argv.indexOf("--db");
  const dbPath = i >= 0 ? argv[i + 1] : path.join(__dirname, "longbrain.db");
  const db = new LongbrainDB(dbPath);
  db.db.pragma("busy_timeout = 10000"); // MCP server có thể đang chạy
  return { db, dbPath };
}

function stats(db) {
  const one = (sql) => db.db.prepare(sql).get().n;
  return {
    docs: one("SELECT count(*) n FROM documents"),
    edges: one("SELECT count(*) n FROM kg_edges"),
    orphans: one("SELECT count(*) n FROM documents d WHERE NOT EXISTS (SELECT 1 FROM kg_edges e WHERE e.from_id = d.id OR e.to_id = d.id)"),
  };
}

function exportEdges(db) {
  return db.db.prepare(`
    SELECT a.path AS from_path, b.path AS to_path, e.relation, e.confidence
    FROM kg_edges e JOIN documents a ON a.id = e.from_id JOIN documents b ON b.id = e.to_id
  `).all();
}

function importEdges(db, edges) {
  const ids = new Map(db.db.prepare("SELECT id, path FROM documents").all().map(r => [r.path, r.id]));
  const ins = db.db.prepare("INSERT OR IGNORE INTO kg_edges (from_id, to_id, relation, confidence) VALUES (?, ?, ?, ?)");
  let added = 0, missing = 0;
  db.db.transaction(() => {
    for (const e of edges) {
      const a = ids.get(e.from_path), b = ids.get(e.to_path);
      if (!a || !b) { missing++; continue; }
      added += ins.run(a, b, e.relation, e.confidence).changes;
    }
  })();
  return { added, missing, total: edges.length };
}

async function main(argv) {
  const cmd = argv[0];
  const { db, dbPath } = openDb(argv);
  try {
    if (cmd === "stats") return console.log(JSON.stringify(stats(db)));
    if (cmd === "export") {
      const rows = exportEdges(db);
      fs.writeFileSync(argv[1], JSON.stringify(rows));
      return console.log(`Đã xuất ${rows.length} liên kết → ${argv[1]}`);
    }
    if (cmd === "import") {
      const before = stats(db);
      const backup = `${dbPath}.bak-truoc-nhap-lien-ket-${Date.now()}`;
      await db.db.backup(backup);
      const r = importEdges(db, JSON.parse(fs.readFileSync(argv[1], "utf8")));
      console.log(`Sao lưu DB: ${backup}`);
      console.log(`Nhập ${r.added} liên kết mới / ${r.total} (bỏ ${r.missing} vì máy này thiếu bài). Trước: ${JSON.stringify(before)} · Sau: ${JSON.stringify(stats(db))}`);
      return;
    }
    if (cmd === "relink") {
      const { autoLinkAll } = require("./auto-link");
      const before = stats(db);
      const r = await autoLinkAll(db, { maxDocs: Number(argv[1]) || 5000 });
      console.log(`Nối lại: xét ${r.processed} bài mồ côi, +${r.totalLinked} liên kết. Trước: ${JSON.stringify(before)} · Sau: ${JSON.stringify(stats(db))}`);
      return;
    }
    console.log("Dùng: node edges-sync.js export|import <tệp.json> | stats | relink [maxDocs] [--db <đường dẫn>]");
    process.exitCode = 1;
  } finally {
    db.db.close();
  }
}

if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { exportEdges, importEdges, stats };
