/**
 * Longbrain — shared config
 * Đọc <repo>/.env (không cần dotenv) và tính các đường dẫn tương đối theo vị trí repo,
 * để hệ thống chạy được ở bất kỳ thư mục / máy nào.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf-8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith("#")) continue;
    const value = m[2].replace(/^["']|["']$/g, "");
    if (process.env[m[1]] === undefined && value) process.env[m[1]] = value;
  }
}
loadDotEnv(path.join(ROOT, ".env"));

const VAULT_ROOT = path.resolve(process.env.AI_KNOWLEDGE_VAULT || ROOT);

module.exports = {
  ROOT,
  VAULT_ROOT,
  VAULT_DIR: path.join(VAULT_ROOT, "AI Knowledge Build"),
  CLAUDE_DIR: path.join(ROOT, ".claude"),
  MCP_DIR: path.join(ROOT, "mcp-server"),
  // OpenAI-compatible API (embeddings + tóm tắt session). Không có key → chỉ dùng keyword search.
  API_KEY: process.env.LONGBRAIN_API_KEY || process.env.OPENAI_API_KEY || "",
  API_HOST: process.env.LONGBRAIN_API_HOST || "api.openai.com",
  EMBEDDING_MODEL: process.env.LONGBRAIN_EMBEDDING_MODEL || "text-embedding-3-small",
  CHAT_MODEL: process.env.LONGBRAIN_CHAT_MODEL || "gpt-4o-mini",
};
