"use strict";
/**
 * Longbrain — chốt an toàn cho tự đồng bộ vault. Vault là dữ liệu riêng, nên chỉ đồng bộ khi ĐỦ cả ba:
 *   1. Người dùng tự bật LONGBRAIN_SYNC=1 trong .env (mặc định tắt).
 *   2. origin KHÔNG phải repo mẫu longbrain-starter.
 *   3. Trước khi đẩy: origin KHÔNG đọc được ẩn danh. Không xác định được (mất mạng...) cũng coi là không an toàn.
 */
const os = require("os");
const { execFileSync } = require("child_process");
require("../../../mcp-server/config"); // nạp .env

const STARTER = /\/longbrain-starter(\.git)?\/?$/i;
const PRIVATE_ERROR = /could not read (username|password)|authentication failed|terminal prompts disabled|not found|access denied|\b40[134]\b/i;

function syncEnabled(env = process.env) {
  return /^(1|true|on)$/i.test(String(env.LONGBRAIN_SYNC || "").trim());
}

function originUrl(repo) {
  try {
    return execFileSync("git", ["remote", "get-url", "--push", "origin"], { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
  } catch { return ""; }
}

/** URL https không kèm tài khoản để thử đọc ẩn danh; null = remote là thư mục trên máy. */
function anonymousUrl(url) {
  const web = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(url);
  if (web) return `https://${web[1]}/${web[2]}`;
  if (/^[A-Za-z]:[\\/]/.test(url) || /^(\/|\.|file:)/.test(url)) return null;
  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(url); // git@github.com:toi/kho.git
  return scp ? `https://${scp[1]}/${scp[2]}` : null;
}

/** → "public" | "private" | "local" | "unknown" */
function remoteVisibility(url, run = execFileSync) {
  const target = anonymousUrl(url);
  if (!target) return "local";
  try {
    run("git", ["-c", "credential.helper=", "-c", "core.askPass=", "ls-remote", "--heads", target], {
      cwd: os.tmpdir(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000, windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", GCM_INTERACTIVE: "never", LC_ALL: "C" },
    });
    return "public";
  } catch (e) {
    return PRIVATE_ERROR.test(String(e.stderr || e.message)) ? "private" : "unknown";
  }
}

/** Lý do KHÔNG được đồng bộ; null = được. push=true thì kiểm thêm repo đích có công khai không. */
function syncBlockReason(repo, { enabled = syncEnabled(), push = false, visibility = remoteVisibility } = {}) {
  if (!enabled) return "chưa bật đồng bộ (đặt LONGBRAIN_SYNC=1 trong .env, xem README)";
  const url = originUrl(repo);
  if (!url) return "chưa có remote origin";
  if (STARTER.test(url)) return "origin đang là repo mẫu longbrain-starter, hãy trỏ origin sang repo riêng tư của bạn";
  if (!push) return null;
  const v = visibility(url);
  if (v === "public") return "origin đang CÔNG KHAI, đẩy lên là lộ vault. Chuyển repo sang private rồi chạy lại";
  if (v === "unknown") return "chưa xác định được origin là riêng tư hay công khai (mất mạng?), chưa đẩy";
  return null;
}

module.exports = { syncEnabled, anonymousUrl, remoteVisibility, syncBlockReason };
