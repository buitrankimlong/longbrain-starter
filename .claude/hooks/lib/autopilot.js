"use strict";
/**
 * Longbrain — chế độ TỰ LÀM.
 * Người dùng đi ngủ, việc còn dài → nhắn "tự làm: <việc>" → Claude làm liên tục tới khi xong,
 * không hỏi lại, gặp khó tự gỡ, sáng ra có báo cáo.
 *
 * Ba hook dùng chung module này:
 *  - UserPromptSubmit (longbrain-context.js): bật/tắt, chèn khối chỉ thị [TỰ-LÀM].
 *  - Stop (longbrain-autopilot-stop.js): chưa có dấu [TỰ-LÀM-XONG] / [TỰ-LÀM-DỪNG] → chặn dừng.
 *  - PreToolUse (longbrain-autopilot-pretool.js): chặn AskUserQuestion / ExitPlanMode.
 * Trạng thái lưu theo session_id trong STATE_DIR, nên phiên khác không bị ảnh hưởng.
 */

const fs = require("fs");
const path = require("path");
const { CLAUDE_DIR } = require("../../../mcp-server/config");

const STATE_DIR = path.join(CLAUDE_DIR, "autopilot");
const DEFAULT_MAX_HOURS = 10;
const DEFAULT_MAX_CONTINUATIONS = 150;
const MAX_IDLE_STOPS = 3; // dừng liên tiếp chừng này lần mà không gọi tool nào = kẹt

const DONE_MARK = "[TỰ-LÀM-XONG]";
const STOP_MARK = "[TỰ-LÀM-DỪNG";

// Một chữ, giống "longbrain": "tulam" / "tự làm" / "/tulam" đứng riêng = làm tiếp việc đang dở trong phiên.
// "tulam: <việc>" / "/tulam <việc>" = giao việc cụ thể. Nằm lẫn trong câu thì không tính.
const KEYWORD = String.raw`(?:tu-?lam|t[ựu]\s+l[àa]m(?:\s+qua\s+[đd][êe]m)?|autopilot)`;
const BARE = new RegExp(String.raw`^\s*\/?${KEYWORD}\s*[.!:]*\s*$`, "iu");
const WITH_GOAL = new RegExp(String.raw`^\s*(?:\/tu-?lam\s+|\/?${KEYWORD}\s*:)([\s\S]*)$`, "iu");
const DEACTIVATE = /^\s*(?:(?:d[ừu]ng|t[ắa]t)\s+t[ựu]\s+l[àa]m|\/?tu-?lam\s+off)\s*[.!]*\s*$/iu;

const CURRENT_WORK = "Toàn bộ việc người dùng đã giao trong phiên này mà còn dở (đọc lại các tin nhắn của người dùng, kế hoạch đã nêu)";

function isDeactivation(prompt) {
  return DEACTIVATE.test(String(prompt || ""));
}

/** null = không phải lệnh bật; { goal } = bật, goal là việc người dùng giao hoặc CURRENT_WORK khi gõ trơn. */
function parseActivation(prompt) {
  const text = String(prompt || "");
  if (isDeactivation(text)) return null;
  if (BARE.test(text)) return { goal: CURRENT_WORK, bare: true };
  const m = WITH_GOAL.exec(text);
  if (!m) return null;
  const goal = m[1].trim();
  return goal ? { goal, bare: false } : { goal: CURRENT_WORK, bare: true };
}

// ─── Trạng thái theo phiên ───────────────────────────────────────────────────

function stateFile(dir, sessionId) {
  const safe = String(sessionId || "unknown").replace(/[^A-Za-z0-9_-]/g, "_");
  return path.join(dir, `${safe}.json`);
}

function newState(goal, now, opts = {}) {
  return {
    goal,
    startedAt: now,
    maxHours: opts.maxHours || DEFAULT_MAX_HOURS,
    maxContinuations: opts.maxContinuations || DEFAULT_MAX_CONTINUATIONS,
    continuations: 0,
    idleStops: 0,
    toolCalls: 0,
    toolCallsAtLastStop: 0,
    finalizing: false,
    logFile: opts.logFile || null,
    runId: opts.runId || null,
    backupRoot: opts.runId ? path.join(STATE_DIR, "backup", opts.runId) : null,
    repos: {},        // gốc repo → thông tin prepareRepo (autopilot-git.js)
    fileBackups: [],  // file ngoài git đã chép bản gốc
    lastPushAt: 0,
  };
}

function readState(dir, sessionId) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(dir, sessionId), "utf8"));
  } catch {
    return null;
  }
}

function writeState(dir, sessionId, state) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stateFile(dir, sessionId), JSON.stringify(state, null, 2));
}

function clearState(dir, sessionId) {
  try { fs.unlinkSync(stateFile(dir, sessionId)); } catch { /* đã không có */ }
}

// ─── Đếm tool (PreToolUse ghi, Stop đọc) ─────────────────────────────────────
// Không đọc transcript: docs Claude Code nói file transcript có thể ghi trễ hơn lượt hiện tại.

function recordToolCall(state) {
  return { ...state, toolCalls: (state.toolCalls || 0) + 1 };
}

function hasEndMark(text) {
  const t = String(text || "");
  return t.includes(DONE_MARK) || t.includes(STOP_MARK);
}

/** Stop hook lưu auto-learning bỏ qua các lần dừng giữa chừng khi đang tự làm (tránh hàng trăm lượt LLM + rác). */
function isMidAutopilot(state, lastAssistantText) {
  return !!state && !state.finalizing && !hasEndMark(lastAssistantText);
}

// ─── Quyết định khi Claude định dừng ─────────────────────────────────────────

function finalizeReason(state, why) {
  return [
    `[TỰ-LÀM] ${why} DỪNG LÀM VIỆC MỚI. Ngay bây giờ:`,
    `1. Ghi vào nhật ký${state.logFile ? ` ${state.logFile}` : ""}: đã xong gì, còn gì, vướng gì, bước tiếp theo.`,
    "2. Viết báo cáo sáng cho người dùng (mục 'Báo cáo sáng' trong khối chỉ thị lúc bật).",
    "3. Kết thúc bằng dòng [TỰ-LÀM-DỪNG: <lý do ngắn>].",
  ].join("\n");
}

function decideStop(state, lastAssistantText, now) {
  if (hasEndMark(lastAssistantText)) return { block: false, state: null };
  if (state.finalizing) return { block: false, state: null };

  const hours = (now - state.startedAt) / 3600000;
  const toolCalls = state.toolCalls || 0;
  const working = toolCalls > (state.toolCallsAtLastStop || 0);
  const next = {
    ...state,
    continuations: state.continuations + 1,
    idleStops: working ? 0 : state.idleStops + 1,
    toolCallsAtLastStop: toolCalls,
  };

  let limit = null;
  if (hours >= state.maxHours) limit = `Đã hết giờ cho phép (${state.maxHours} giờ).`;
  else if (state.continuations >= state.maxContinuations) limit = `Đã dùng hết ${state.maxContinuations} lượt làm tiếp.`;
  else if (next.idleStops > MAX_IDLE_STOPS) limit = `Có vẻ đang kẹt: ${MAX_IDLE_STOPS + 1} lần định dừng liền mà không làm gì.`;
  if (limit) return { block: true, reason: finalizeReason(state, limit), state: { ...next, finalizing: true } };

  const reason = [
    `[TỰ-LÀM] Chưa xong việc: "${state.goal}". Người dùng đang ngủ, KHÔNG dừng, KHÔNG chờ người dùng trả lời.`,
    `(lượt ${next.continuations}/${state.maxContinuations}, đã chạy ${hours.toFixed(1)}/${state.maxHours} giờ)`,
    `- Đọc lại nhật ký${state.logFile ? ` ${state.logFile}` : ""} và danh sách việc, chọn bước tiếp theo rồi LÀM NGAY.`,
    "- Gặp lỗi: đọc kỹ lỗi, search_learnings, research, thử cách khác. Không hỏi người dùng.",
    "- Cần người dùng quyết: chọn phương án an toàn, đảo ngược được; ghi lý do vào nhật ký rồi làm tiếp.",
    "- Phần nào bắt buộc phải có người dùng (tiền, gửi tin cho người thật, đăng nhập, tạo hình/video): bỏ qua, ghi vào 'Chờ người dùng', làm phần khác.",
    `- Chỉ khi ĐÃ kiểm chứng xong toàn bộ: viết báo cáo sáng rồi ghi ${DONE_MARK}. Hết việc làm được mà phần còn lại đều chờ người dùng: báo cáo rồi ghi [TỰ-LÀM-DỪNG: lý do].`,
  ].join("\n");
  return { block: true, reason, state: next };
}

// ─── Khối chỉ thị khi bật ────────────────────────────────────────────────────

function buildActivationBlock(goal, logFile, state) {
  return [
    `[TỰ-LÀM] Người dùng bật CHẾ ĐỘ TỰ LÀM rồi đi ngủ. Việc: "${goal}"`,
    `Giới hạn: ${state.maxHours} giờ, ${state.maxContinuations} lượt làm tiếp. Stop hook sẽ không cho dừng tới khi có dấu xong.`,
    "",
    "LƯỚI AN TOÀN (hook tự làm, không cần tự nhớ):",
    `- Trước lần sửa đầu ở mỗi repo: chụp toàn bộ code (cả phần người dùng chưa commit) vào refs/tulam/truoc-${state.runId}, sao lưu .env/.db ra ngoài, rồi sang nhánh tulam/${state.runId}. Nhánh gốc của người dùng giữ nguyên. File ngoài git được chép bản gốc trước khi sửa.`,
    "- Mỗi lần dừng: tự commit lên nhánh tulam (có file nhạy cảm như .env/.pem chưa ignore thì KHÔNG commit, sẽ báo), tự đẩy nhánh tulam lên GitHub nếu repo có remote. Không bao giờ đẩy main.",
    `- Hướng dẫn quay lại cho người dùng: ${restoreFileFor(state.runId)}`,
    "- Bị CHẶN cứng: xoá đệ quy (trừ node_modules/dist/build/.next/.cache…), xoá theo mẫu/biến, git reset --hard/clean/restore ./force push/xoá nhánh, DROP/TRUNCATE/DELETE không WHERE, reset schema, deploy production, publish, schtasks, sửa settings/hook/luật của Claude. Bị chặn thì KHÔNG tìm đường vòng: ghi vào 'Chờ người dùng'.",
    "- Muốn bỏ một file: đổi tên/di chuyển vào thư mục _cho-xoa/ trong repo thay vì xoá. Sửa database: sao lưu file .db bằng sqlite3 .backup trước.",
    "",
    "LUẬT:",
    "1. KHÔNG hỏi người dùng bất cứ điều gì (AskUserQuestion đã bị chặn). MỌI chỗ cần người dùng chọn — kể cả khi đề bài/kế hoạch ghi 'hỏi người dùng' — là chỗ TỰ CHỌN phương án hợp lý, an toàn, đảo ngược được, theo quy ước sẵn có trong code/vault; ghi 'Quyết định: … vì …' vào nhật ký rồi làm tiếp. Chỉ những việc ở mục 6 mới được để lại cho người dùng.",
    "2. Mở đầu: get_context_for_task, chia việc thành các bước kiểm chứng được, ghi kế hoạch vào nhật ký.",
    `3. Nhật ký: ${logFile}. Ghi sau MỖI bước xong (đã làm, kết quả, file). Máy tắt giữa chừng thì phiên sau đọc nhật ký này làm tiếp.`,
    "4. Gặp khó: đọc kỹ lỗi → search_learnings → research (WebSearch, docs) → thử cách khác. Không lặp cùng một cách quá 3 lần. Sửa lỗi xong thì add_learning.",
    "5. Mỗi thay đổi phải kiểm chứng (test/build/chạy thật). Chưa kiểm chứng = chưa xong.",
    "6. KHÔNG tự làm khi chưa có người dùng, chuyển vào mục 'Chờ người dùng' rồi làm phần khác: tiêu tiền thật / nạp tiền / mua; gửi tin, email, bài đăng tới người thật; tạo hình/video AI; xoá dữ liệu không khôi phục được; force push, đổi production; nhập mật khẩu, đăng nhập mới.",
    "7. Không có gì phải chờ người dùng mà vẫn còn việc → làm tiếp. Không viết 'tôi sẽ…' rồi dừng.",
    "",
    "Báo cáo sáng (cuối cùng, ngắn): Đã xong | Kết quả & đường dẫn | Quyết định tự chốt | Chờ người dùng | Lỗi chưa gỡ được.",
    `Kết thúc: xong hết và đã kiểm chứng → dòng cuối ${DONE_MARK}. Phần còn lại đều chờ người dùng → [TỰ-LÀM-DỪNG: lý do]. Người dùng nhắn "dừng tự làm" để tắt bất cứ lúc nào.`,
    "",
  ].join("\n");
}

const UNATTENDED_MODES = ["auto", "bypassPermissions"];

function permissionWarning(mode) {
  if (!mode || UNATTENDED_MODES.includes(mode)) return "";
  return [
    `⚠️ PHIÊN ĐANG Ở CHẾ ĐỘ QUYỀN "${mode}": lệnh nào cần xin phép sẽ treo cả đêm chờ người dùng bấm.`,
    "VIỆC ĐẦU TIÊN: nhắc người dùng chuyển sang chế độ auto (bấm chỉ báo chế độ dưới ô nhập, hoặc Shift+Tab) TRƯỚC khi đi ngủ, rồi mới bắt đầu làm.",
    "",
  ].join("\n");
}

/** UserPromptSubmit: trả khối chữ cần chèn (bật/tắt), hoặc null nếu tin nhắn không phải lệnh tự làm. */
function handlePrompt(prompt, sessionId, permissionMode, now, dir = STATE_DIR) {
  if (isDeactivation(prompt)) {
    const had = readState(dir, sessionId);
    clearState(dir, sessionId);
    return had
      ? `[TỰ-LÀM] Người dùng đã TẮT chế độ tự làm. Dừng lại, báo ngắn đã làm tới đâu (nhật ký: ${had.logFile}).`
      : "[TỰ-LÀM] Chế độ tự làm đang không bật. Báo người dùng một câu là không có gì để tắt.";
  }
  const act = parseActivation(prompt);
  if (!act) return null;
  const logFile = logFileFor(sessionId, now);
  const prev = readState(dir, sessionId);
  const state = prev
    ? { ...prev, goal: act.bare ? prev.goal : act.goal, finalizing: false, idleStops: 0 }
    : newState(act.goal, now, { logFile, runId: runIdFor(sessionId, now) });
  writeState(dir, sessionId, state);
  return permissionWarning(permissionMode) + buildActivationBlock(state.goal, state.logFile, state);
}

function denyAskOutput(toolName) {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason:
        `[TỰ-LÀM] Người dùng đang ngủ, không trả lời được ${toolName}. Hãy tự quyết theo phương án an toàn, đảo ngược được; ghi 'Quyết định: … vì …' vào nhật ký rồi làm tiếp. Việc bắt buộc cần người dùng thì ghi vào 'Chờ người dùng'.`,
    },
  };
}

function runIdFor(sessionId, now) {
  const d = new Date(now + 7 * 3600000).toISOString().slice(0, 10); // ngày giờ VN
  const safe = String(sessionId || "unknown").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 8);
  return `${d}-${safe}`;
}

function logFileFor(sessionId, now) {
  return path.join(STATE_DIR, `${runIdFor(sessionId, now)}-nhat-ky.md`).replace(/\\/g, "/");
}

function restoreFileFor(runId) {
  return path.join(STATE_DIR, `${runId}-KHOI-PHUC.md`).replace(/\\/g, "/");
}

module.exports = {
  STATE_DIR, MAX_IDLE_STOPS, DONE_MARK, STOP_MARK, CURRENT_WORK,
  parseActivation, isDeactivation,
  newState, readState, writeState, clearState,
  recordToolCall, hasEndMark, isMidAutopilot,
  decideStop, buildActivationBlock, denyAskOutput, logFileFor, runIdFor, restoreFileFor,
  permissionWarning, handlePrompt,
};
