#!/usr/bin/env node
/**
 * Longbrain Stop Hook — CHẾ ĐỘ TỰ LÀM (lib/autopilot.js + lib/autopilot-run.js)
 * Mỗi lần Claude định dừng: commit + push nhánh tulam ở mọi repo đã chạm, cập nhật KHOI-PHUC.md.
 * Chưa ghi [TỰ-LÀM-XONG] / [TỰ-LÀM-DỪNG] → trả {"decision":"block","reason":...} để Claude làm tiếp.
 * Phiên không tự làm → thoát im lặng.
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

  const now = Date.now();
  const d = ap.decideStop(state, data.last_assistant_message || "", now);
  const final = !d.block || (d.state && d.state.finalizing);

  const { afterStop } = require("./lib/autopilot-run");
  const saved = afterStop(d.state || state, final, now);

  if (d.state) ap.writeState(ap.STATE_DIR, sessionId, { ...d.state, lastPushAt: saved.state.lastPushAt });
  else ap.clearState(ap.STATE_DIR, sessionId);

  if (!d.block) process.exit(0);
  const reason = saved.notes.length ? `${d.reason}\n\nLƯỚI GIT báo:\n- ${saved.notes.join("\n- ")}` : d.reason;
  process.stdout.write(JSON.stringify({ decision: "block", reason }), () => process.exit(0));
}

main().catch(e => { process.stderr.write(`[longbrain-autopilot-stop] ${e.message}\n`); process.exit(0); });
