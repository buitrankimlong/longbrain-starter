#!/usr/bin/env node
/**
 * Longbrain SessionStart (chạy đồng bộ, chờ ≤ 5 s): kéo vault từ máy khác → nạp bài mới vào DB → in khối nhắc.
 * Chỉ chạy khi LONGBRAIN_SYNC=1. Mất mạng hoặc quá giờ thì bỏ qua, không chặn phiên.
 */
"use strict";

const fs = require("fs");
const LB = require("../../mcp-server/config");
const { startSync } = require("./lib/vault-sync");
const { indexPulled, buildStartReport } = require("./lib/start-sync");

const BUDGET_MS = 5000;

function readStdin() {
  try { return JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch { return {}; }
}

function main() {
  if (readStdin().source === "compact") return; // nén ngữ cảnh giữa phiên, không phải phiên mới
  const r = startSync(LB.VAULT_ROOT, { budgetMs: BUDGET_MS });
  if (r.status === "off") return;
  let indexed = 0;
  try { indexed = indexPulled(LB.VAULT_ROOT, r.changed); } catch (e) { process.stderr.write(`[vault-pull-start] nạp DB lỗi: ${e.message}\n`); }
  const text = buildStartReport(r, { repo: LB.VAULT_ROOT, indexed });
  if (text) process.stdout.write(text + "\n");
}

try { main(); } catch (e) { process.stderr.write(`[vault-pull-start] ${e.message}\n`); }
process.exitCode = 0;
