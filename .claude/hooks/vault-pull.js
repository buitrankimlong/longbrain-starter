#!/usr/bin/env node
/**
 * Kéo kiến thức từ máy khác về đầu lượt chat (pullVault, tối đa 3 phút/lần). Chỉ chạy khi LONGBRAIN_SYNC=1.
 * Lỗi mạng không được chặn gì cả. Đụng độ thì in ra; chỉ mục MCP tự cập nhật trong server.js.
 */
"use strict";

const { VAULT_ROOT } = require("../../mcp-server/config");
const { pullVault } = require("./lib/vault-sync");

const force = process.argv.includes("--force");
const r = pullVault(VAULT_ROOT, { force });
if (r.status === "conflict") console.log(`[LONGBRAIN-SYNC] ${r.detail}. Cần gộp tay rồi chạy vault-sync.js --force.`);
if (force) console.log(`Longbrain kéo về: ${r.status}${r.detail ? ` — ${r.detail}` : ""}`);
process.exit(0);
