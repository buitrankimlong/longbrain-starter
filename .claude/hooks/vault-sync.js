#!/usr/bin/env node
/**
 * Đẩy vault Longbrain lên repo GitHub riêng tư của bạn (bật bằng LONGBRAIN_SYNC=1 trong .env).
 * Dùng: node .claude/hooks/vault-sync.js [--force]
 * In: 📤 kết quả đẩy · ✅/❌ GitHub có khớp commit máy này không (git ls-remote).
 * Mã thoát 1 khi bị chặn (repo công khai, khoá bí mật, lỗi, đụng độ) hoặc GitHub chưa khớp.
 */
"use strict";

const { VAULT_ROOT } = require("../../mcp-server/config");
const { syncVault, verifyRemote } = require("./lib/vault-sync");

const force = process.argv.includes("--force");
const r = syncVault(VAULT_ROOT, { force });
const LABEL = {
  off: `đồng bộ đang TẮT: ${r.detail}. Vault vẫn nằm đầy đủ trên máy này.`,
  pushed: `ĐÃ ĐẨY lên GitHub (commit ${r.commit})`,
  committed: `đã commit ${r.commit} trên máy, sẽ đẩy ở lượt sau (tối đa 10 phút/lần)`,
  nothing: `không có gì mới, GitHub đã khớp (commit ${r.commit})`,
  blocked: `CHƯA ĐẨY — ${r.detail}`,
  "blocked-secret": `CHƯA ĐẨY — ${r.detail}`,
  error: `LỖI khi đẩy — ${r.detail}`,
  conflict: `CHƯA ĐẨY — ${r.detail}`,
};
console.log(`📤 Longbrain GitHub: ${LABEL[r.status]}`);

let ok = !["blocked", "blocked-secret", "error", "conflict"].includes(r.status);
if (force && ok && r.status !== "off") {
  const v = verifyRemote(VAULT_ROOT);
  ok = v.ok;
  if (v.ok) console.log(`✅ GitHub khớp máy này: ${v.branch} = ${v.local.slice(0, 8)} (git ls-remote)`);
  else console.log(`❌ GitHub CHƯA khớp máy này: máy ${v.local.slice(0, 8) || "?"} ≠ GitHub ${v.remote.slice(0, 8) || "?"}${v.detail ? ` — ${v.detail}` : ""}.`);
}
process.exit(ok ? 0 : 1);
