#!/usr/bin/env node
/**
 * Longbrain PreToolUse Hook — CHẾ ĐỘ TỰ LÀM (lib/autopilot-run.js)
 * Phiên đang tự làm: chặn AskUserQuestion + lệnh nguy hiểm (lib/autopilot-guard.js),
 * chụp repo / sao lưu file trước lần sửa đầu (lib/autopilot-git.js), đếm tool để Stop hook phát hiện kẹt.
 * Không trả quyết định cho tool hợp lệ → luồng xin quyền giữ nguyên.
 * Phiên không tự làm → thoát ngay.
 */
"use strict";

const ap = require("./lib/autopilot");

async function main() {
  let input = "";
  process.stdin.setEncoding("utf-8");
  for await (const chunk of process.stdin) input += chunk;

  let data;
  try { data = JSON.parse(input); } catch { process.exit(0); }
  const sessionId = data.session_id || "";
  const state = ap.readState(ap.STATE_DIR, sessionId);
  if (!state) process.exit(0);

  const { beforeTool } = require("./lib/autopilot-run");
  const res = beforeTool(state, data);
  ap.writeState(ap.STATE_DIR, sessionId, res.state);
  if (!res.output) process.exit(0);
  process.stdout.write(JSON.stringify(res.output), () => process.exit(0));
}

// Lỗi trong rào chặn khi đang tự làm → đóng cửa (exit 2 = chặn tool), không để lọt lệnh chưa soi
main().catch(e => { process.stderr.write(`[TỰ-LÀM] Rào chặn lỗi (${e.message}) nên chặn lệnh này. Thử cách khác hoặc ghi 'Chờ người dùng'.\n`); process.exit(2); });
