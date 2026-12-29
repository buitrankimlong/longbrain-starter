"use strict";
/**
 * Longbrain — phần việc của hook SessionStart vault-pull-start.js:
 *   1. nạp ngay bài vừa kéo về vào DB (chỉ FTS; vector + liên kết do MCP server bù sau), để câu đầu phiên tìm thấy;
 *   2. dựng khối nhắc các bài học mới.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { MCP_DIR } = require("../../../mcp-server/config");

const VAULT_PREFIX = "AI Knowledge Build/";
const LEARNING_PREFIX = `${VAULT_PREFIX}32-LEARNINGS/`;
function frontmatterTitle(text, fallback) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const t = m && m[1].match(/^title:\s*["']?(.+?)["']?\s*$/m);
  if (t) return t[1];
  const h = text.match(/^#\s+(.+?)\s*$/m); // bài học add_learning không có title:, chỉ có dòng "# tiêu đề"
  return h ? h[1] : fallback;
}

/**
 * Đưa tệp vault vừa kéo về vào DB (thêm/sửa/xoá). Trả số tệp đã nạp.
 * changed: [{status: "A"|"M"|"D", path: "AI Knowledge Build/..."}]
 */
function indexPulled(repo, changed, { dbPath } = {}) {
  const docs = changed.filter(c => c.path.startsWith(VAULT_PREFIX) && c.path.endsWith(".md")
    && !c.path.slice(VAULT_PREFIX.length).split("/").some(p => p.startsWith(".")));
  if (!docs.length) return 0;
  const { LongbrainDB } = require(path.join(MCP_DIR, "db.js"));
  const { parseFrontmatter, getCategoryFromPath } = require(path.join(MCP_DIR, "indexer.js"));
  const vaultDir = path.join(repo, "AI Knowledge Build");
  const db = new LongbrainDB(dbPath || path.join(MCP_DIR, "longbrain.db"));
  let n = 0;
  try {
    db.db.pragma("busy_timeout = 2000"); // MCP server có thể đang ghi cùng lúc
    for (const c of docs) {
      const rel = c.path.slice(VAULT_PREFIX.length);
      const abs = path.join(vaultDir, ...rel.split("/"));
      if (c.status === "D" || !fs.existsSync(abs)) { db.deleteDocument(rel); n++; continue; }
      const content = fs.readFileSync(abs, "utf8");
      const hash = crypto.createHash("sha256").update(content).digest("hex");
      const { metadata } = parseFrontmatter(content);
      const title = metadata.title || path.basename(abs, ".md").replace(/-/g, " ");
      db.upsertDocument(rel, title, getCategoryFromPath(abs, vaultDir), content, hash);
      n++;
    }
  } finally {
    try { db.db.close(); } catch { /* đã đóng */ }
  }
  return n;
}

/** Khối chữ đưa vào ngữ cảnh đầu phiên; rỗng khi không có gì đáng nói. r: kết quả startSync. */
function buildStartReport(r, { repo, indexed = 0 }) {
  if (r.status === "offline") return `[LONGBRAIN-SYNC] Không kéo được GitHub (mất mạng hoặc quá giờ): đang dùng bản trên máy này. ${r.detail || ""}`.trim();
  if (r.status === "conflict" || r.status === "error") {
    return `[LONGBRAIN-SYNC] Kéo GitHub ${r.status === "conflict" ? "ĐỤNG ĐỘ" : "LỖI"}: ${r.detail}. Cần gộp tay rồi chạy vault-sync.js --force.`;
  }
  const docs = (r.changed || []).filter(c => c.path.startsWith(VAULT_PREFIX));
  if (!docs.length) return "";
  const out = [`[LONGBRAIN-SYNC] Đầu phiên đã kéo GitHub: máy kia vừa đổi ${docs.length} tệp vault. Đã nạp ${indexed} tệp vào DB tìm kiếm.`];
  const learnings = docs.filter(c => c.status === "A" && c.path.startsWith(LEARNING_PREFIX) && c.path.endsWith(".md"));
  if (learnings.length) out.push(`Bài học mới từ máy kia (${learnings.length}):`);
  for (const c of learnings.slice(0, 8)) {
    let title = path.basename(c.path, ".md");
    try { title = frontmatterTitle(fs.readFileSync(path.join(repo, ...c.path.split("/")), "utf8"), title); } catch { /* đã xoá */ }
    out.push(`  - ${title}`);
  }
  return out.join("\n");
}

module.exports = { indexPulled, buildStartReport };
