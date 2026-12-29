"use strict";
/**
 * Longbrain — nối RÀO CHẶN (autopilot-guard) + LƯỚI GIT (autopilot-git) vào vòng đời chế độ TỰ LÀM.
 *  beforeTool: gọi từ PreToolUse — chặn lệnh nguy hiểm, chụp repo/sao lưu file trước lần sửa đầu, đếm tool.
 *  afterStop:  gọi từ Stop — commit + push nhánh tulam ở mọi repo đã chạm, viết file KHOI-PHUC.md.
 * Hàm thuần theo state (trả state mới), hook lo đọc/ghi file trạng thái.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const ap = require("./autopilot");
const guard = require("./autopilot-guard");
const gitNet = require("./autopilot-git");

const ASK_TOOLS = new Set(["AskUserQuestion"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const PUSH_EVERY_MS = 15 * 60 * 1000;

function under(p, dir) {
  const a = path.resolve(p).toLowerCase();
  const b = path.resolve(dir).toLowerCase();
  return a === b || a.startsWith(b + path.sep);
}

/** Không chụp/sao lưu: thư mục trạng thái tự làm (nhật ký) và thư mục tạm (scratchpad nằm trong %TEMP%). */
function isScratch(p, skipDirs = [ap.STATE_DIR, os.tmpdir()]) {
  return skipDirs.some(d => under(p, d));
}

/** Thư mục mà lệnh shell sẽ chạm: cwd + đích của cd / Set-Location / git -C. */
function shellDirs(command, cwd) {
  const dirs = cwd ? [cwd] : [];
  const re = /(?:^|[;&|(]\s*)(?:cd|Set-Location|Push-Location|sl)\s+("[^"]+"|'[^']+'|[^\s;&|)]+)|\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/gi;
  let m;
  while ((m = re.exec(String(command || "")))) {
    const raw = (m[1] || m[2]).replace(/^["']|["']$/g, "");
    if (/^[-$~]/.test(raw)) continue;
    dirs.push(path.resolve(cwd || ".", guard.normPath(raw).replace(/^([a-z]):/, (_, d) => `${d.toUpperCase()}:`)));
  }
  return dirs;
}

function denyOut(reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

/** → { output?: JSON cho Claude Code (deny), state } */
function beforeTool(state, data) {
  const tool = data.tool_name || "";
  const input = data.tool_input || {};
  if (ASK_TOOLS.has(tool)) return { output: ap.denyAskOutput(tool), state };

  let targets = [];
  let filePath = null;
  if (SHELL_TOOLS.has(tool)) {
    const reason = guard.checkBash(input.command);
    if (reason) return { output: denyOut(reason), state };
    targets = shellDirs(input.command, data.cwd);
  } else if (FILE_TOOLS.has(tool)) {
    filePath = input.file_path || input.notebook_path || "";
    const reason = guard.checkWrite(filePath);
    if (reason) return { output: denyOut(reason), state };
    targets = [filePath];
  }

  let next = ap.recordToolCall(state);
  for (const t of targets) {
    if (!t || isScratch(t, next.skipDirs)) continue;
    const root = gitNet.repoRoot(t);
    if (root) {
      if (next.repos[root]) continue;
      try {
        const info = gitNet.prepareRepo(root, next.runId, next.backupRoot);
        next = { ...next, repos: { ...next.repos, [root]: info } };
      } catch (e) {
        const msg = String(e.stderr || e.message).trim().slice(0, 200);
        return { output: denyOut(`[TỰ-LÀM] Chưa chụp được repo ${root} nên chưa cho sửa (${msg}). Ghi vào 'Chờ người dùng' rồi làm phần khác.`), state: next };
      }
    } else if (filePath && t === filePath) {
      const dest = gitNet.backupFile(filePath, next.backupRoot);
      if (dest && !next.fileBackups.includes(dest)) next = { ...next, fileBackups: [...next.fileBackups, dest] };
    }
  }
  return { state: next };
}

/** final = lần dừng cuối (đã có dấu xong / đang kết thúc). → { notes: string[], state } */
function afterStop(state, final, now) {
  const notes = [];
  let lastPushAt = state.lastPushAt || 0;
  const label = final ? "kết thúc lượt tự làm" : `lượt ${state.continuations}`;
  const dueToPush = final || now - lastPushAt >= PUSH_EVERY_MS;
  let pushedAny = false;
  for (const info of Object.values(state.repos || {})) {
    const c = gitNet.autoCommit(info, label);
    if (c.sensitive) notes.push(`${info.root}: KHÔNG commit vì có file nhạy cảm chưa ignore (${c.sensitive.join(", ")}) → thêm vào .gitignore hoặc chuyển ra ngoài repo.`);
    if (c.error) notes.push(`${info.root}: chưa commit được — ${c.error}`);
    if (dueToPush) {
      const p = gitNet.push(info);
      if (p.pushed) pushedAny = true;
      else if (p.error) notes.push(`${info.root}: chưa đẩy được nhánh ${info.branch} — ${p.error}`);
    }
  }
  if (pushedAny || (dueToPush && Object.keys(state.repos || {}).length)) lastPushAt = now;
  writeRestoreGuide(state);
  return { notes, state: { ...state, lastPushAt } };
}

function writeRestoreGuide(state) {
  const repos = Object.values(state.repos || {});
  if (!state.runId || (!repos.length && !(state.fileBackups || []).length)) return;
  const dirs = state.fileBackups.length ? [path.join(state.backupRoot, "files")] : [];
  try {
    fs.mkdirSync(ap.STATE_DIR, { recursive: true });
    fs.writeFileSync(ap.restoreFileFor(state.runId), gitNet.restoreGuide(state.runId, repos, dirs));
  } catch { /* không chặn việc vì file hướng dẫn */ }
}

module.exports = { beforeTool, afterStop, shellDirs, isScratch, denyOut };
