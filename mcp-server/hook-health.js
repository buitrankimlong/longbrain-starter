/**
 * Longbrain — Hook health check
 * Công cụ khác có thể ghi đè ~/.claude/settings.json làm mất hook mà không ai biết.
 * MCP server báo ngay trong get_context_for_task.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const REQUIRED_HOOKS = [
  { event: "UserPromptSubmit", file: "longbrain-context.js" },
  { event: "PreToolUse", file: "longbrain-pretool.js" },
  { event: "PostToolUse", file: "longbrain-autosave.js" },
  { event: "Stop", file: "longbrain-stop-hook.js" },
];

const DEFAULT_SETTINGS = path.join(os.homedir(), ".claude", "settings.json");
const DEFAULT_REPO = path.join(__dirname, "..");
const VAULT_BRANCH = "main";
const CONTROL_CHAR = /[\x00-\x1f]/;
const LONGBRAIN_HOOK_PATH = /"([^"]*[\\/]\.claude[\\/]hooks(?:[\\/](?:longbrain-|vault-)|[\x00-\x1f])[^"]*\.js)"/;

function readHooks(settingsPath) {
  return JSON.parse(fs.readFileSync(settingsPath, "utf-8")).hooks || {};
}

function findMissingHooks(settingsPath = DEFAULT_SETTINGS) {
  const hooks = readHooks(settingsPath);
  return REQUIRED_HOOKS.filter(({ event, file }) => !JSON.stringify(hooks[event] || []).includes(file));
}

function brokenReason(file) {
  if (CONTROL_CHAR.test(file)) return "đường dẫn có ký tự điều khiển (thiếu dấu \\ trong JSON)";
  return fs.existsSync(file) ? null : "file không tồn tại";
}

/** Hook Longbrain có đăng ký nhưng không chạy được. */
function findBrokenHooks(settingsPath = DEFAULT_SETTINGS) {
  return Object.entries(readHooks(settingsPath))
    .flatMap(([event, groups]) => groups.flatMap((g) => (g.hooks || []).map((h) => ({ event, file: LONGBRAIN_HOOK_PATH.exec(h.command || "")?.[1] }))))
    .filter((h) => h.file)
    .map((h) => ({ ...h, reason: brokenReason(h.file) }))
    .filter((h) => h.reason);
}

function vaultBranch(repo = DEFAULT_REPO) {
  const head = fs.readFileSync(path.join(repo, ".git", "HEAD"), "utf-8").trim();
  return head.match(/^ref: refs\/heads\/(.+)$/)?.[1] ?? "(detached HEAD)";
}

function settingsWarning(settingsPath) {
  try {
    const missing = findMissingHooks(settingsPath);
    const broken = findBrokenHooks(settingsPath);
    const missingText = missing.length === 0 ? "" :
      `> [LONGBRAIN-WARNING] Hook chua dang ky trong ~/.claude/settings.json: ${missing.map((m) => `${m.event} → ${m.file}`).join(", ")}. ` +
      `Auto-context/Never-Again/auto-learning dang TAT — bao user chay lai: node scripts/install.js\n\n`;
    const brokenText = broken.length === 0 ? "" :
      `> [LONGBRAIN-WARNING] Hook không chạy được: ${broken.map((b) => `${b.event} → ${JSON.stringify(b.file)}: ${b.reason}`).join("; ")}.\n\n`;
    return missingText + brokenText;
  } catch (e) {
    return `> [LONGBRAIN-WARNING] Khong doc duoc ~/.claude/settings.json de kiem tra hook: ${e.message}\n\n`;
  }
}

/** Hai máy chỉ trao đổi kiến thức khi cùng ở main. */
function branchWarning(repo) {
  try {
    const branch = vaultBranch(repo);
    if (branch === VAULT_BRANCH) return "";
    return `> [LONGBRAIN-WARNING] Vault đang ở nhánh ${branch}, không phải ${VAULT_BRANCH}: máy này và máy khác KHÔNG nhận được kiến thức của nhau. ` +
      `Gộp vào ${VAULT_BRANCH} rồi git switch ${VAULT_BRANCH}.\n\n`;
  } catch {
    return ""; // bản sao không có git: không có gì để đồng bộ
  }
}

function hookWarning(settingsPath = DEFAULT_SETTINGS, { repo = DEFAULT_REPO } = {}) {
  return settingsWarning(settingsPath) + branchWarning(repo);
}

module.exports = { findMissingHooks, findBrokenHooks, vaultBranch, hookWarning, REQUIRED_HOOKS };
