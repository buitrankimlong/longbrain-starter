"use strict";
/**
 * Longbrain — tự commit + đẩy vault lên repo GitHub RIÊNG TƯ của bạn. Tắt mặc định (xem lib/sync-guard.js). Gọi từ:
 *   - lệnh "longbrain" (bước đẩy, force) qua CLI .claude/hooks/vault-sync.js --force
 *   - Stop hook cuối mỗi lượt (commit luôn, đẩy tối đa 10 phút/lần)
 * Trước khi commit: che khoá trong file vault (AI Knowledge Build/); khoá nằm NGOÀI vault → dừng, không commit.
 * Nhiều máy: GitHub là trung tâm. Trước khi đẩy kéo phần máy khác về bằng rebase;
 * .claude/hooks/vault-pull.js kéo về đầu mỗi lượt chat. Đụng độ → huỷ rebase, báo tên file, không ghi đè.
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { redactSecrets } = require("./redact-secrets");
const { syncBlockReason } = require("./sync-guard");

const PUSH_EVERY_MS = 10 * 60 * 1000;
const PULL_EVERY_MS = 3 * 60 * 1000;
const VAULT_PREFIX = "AI Knowledge Build/";
const MAX_SCAN_BYTES = 2 * 1024 * 1024;
const TEXT_FILE = /\.(md|txt|json|js|mjs|cjs|ts|py|ya?ml|env|sh|ps1|bat|canvas|csv|html?)$/i;

function git(repo, args, timeout = 30000) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout, windowsHide: true }).trim();
}

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; }
}

function writeState(file, state) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
  } catch { /* không chặn việc vì file trạng thái */ }
}

function statusEntries(repo) {
  return git(repo, ["status", "--porcelain", "-uall", "-z"]).split("\0").filter(Boolean);
}

function changedFiles(entries) {
  return entries.filter(e => e[0] !== "D" && e[1] !== "D").map(e => e.slice(3));
}

/** Che khoá trong file vault; trả danh sách file ngoài vault còn chứa khoá. */
function cleanSecrets(repo, files) {
  const leaks = [];
  for (const rel of files) {
    if (!TEXT_FILE.test(rel)) continue;
    const abs = path.join(repo, rel);
    let text;
    try {
      if (fs.statSync(abs).size > MAX_SCAN_BYTES) continue;
      text = fs.readFileSync(abs, "utf8");
    } catch { continue; }
    const clean = redactSecrets(text);
    if (clean === text) continue;
    if (rel.startsWith(VAULT_PREFIX)) fs.writeFileSync(abs, clean, "utf8");
    else leaks.push(rel);
  }
  return leaks;
}

function aheadOfRemote(repo) {
  try { return Number(git(repo, ["rev-list", "--count", "@{u}..HEAD"])) > 0; } catch { return true; }
}

function unmergedFiles(repo) {
  return git(repo, ["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
}

const STALE_REBASE_MS = 5 * 60 * 1000;

/** Rebase dở dang quá 5 phút (lệnh pull bị cắt vì quá giờ) → huỷ, không thì mọi lần kéo sau đều hỏng. */
function abortStaleRebase(repo, maxAgeMs = STALE_REBASE_MS) {
  for (const d of ["rebase-merge", "rebase-apply"]) {
    const dir = path.join(repo, ".git", d);
    let st;
    try { st = fs.statSync(dir); } catch { continue; }
    if (Date.now() - st.mtimeMs < maxAgeMs) return false; // có thể phiên khác đang rebase thật
    try { git(repo, ["rebase", "--abort"]); } catch { try { git(repo, ["rebase", "--quit"]); } catch { /* bỏ qua */ } }
    return true;
  }
  return false;
}

/** Kéo về bằng rebase; đụng độ → huỷ rebase, giữ nguyên bài của máy này, trả danh sách file. */
function pullRebase(repo) {
  abortStaleRebase(repo);
  const before = git(repo, ["rev-parse", "HEAD"]);
  try {
    git(repo, ["pull", "-q", "--rebase", "--autostash", "origin", git(repo, ["branch", "--show-current"])], 20000);
  } catch (e) {
    const clash = unmergedFiles(repo);
    if (!clash.length) { abortStaleRebase(repo, 0); throw e; } // quá giờ giữa chừng: không để rebase treo
    git(repo, ["rebase", "--abort"]);
    return { conflict: clash };
  }
  const clash = unmergedFiles(repo); // autostash trả lại đụng độ thì rebase đã xong, chỉ còn file dang dở
  if (clash.length) return { conflict: clash };
  return { changed: git(repo, ["rev-parse", "HEAD"]) !== before };
}

/**
 * Kéo kiến thức máy khác về, gọi đầu mỗi lượt chat, tối đa 3 phút/lần.
 * → { status: "pulled" | "current" | "skipped" | "conflict" | "error", detail? }
 * opts: force (bỏ giới hạn 3 phút), now, stateFile
 */
function pullVault(repo, opts = {}) {
  const off = syncBlockReason(repo, opts);
  if (off) return { status: "off", detail: off };
  const now = opts.now ?? Date.now();
  const stateFile = opts.stateFile || path.join(repo, ".claude", "session-state", "vault-sync.json");
  const state = readState(stateFile);
  if (!opts.force && now - (state.lastPullAt || 0) < PULL_EVERY_MS) return { status: "skipped" };
  writeState(stateFile, { ...state, lastPullAt: now });
  try {
    const r = pullRebase(repo);
    if (r.conflict) return { status: "conflict", detail: `hai máy sửa khác nhau: ${r.conflict.join(", ")}` };
    return { status: r.changed ? "pulled" : "current" };
  } catch (e) {
    return { status: "error", detail: String(e.stderr || e.message).trim().slice(0, 300) };
  }
}

/**
 * → { status: "nothing" | "committed" | "pushed" | "blocked-secret" | "off" | "blocked" | "conflict" | "error", commit?, detail? }
 * opts: force (đẩy ngay, bỏ giới hạn 10 phút), now, stateFile, message, enabled + visibility (test)
 */
function syncVault(repo, opts = {}) {
  const off = syncBlockReason(repo, opts);
  if (off) return { status: "off", detail: off };
  const now = opts.now ?? Date.now();
  const stateFile = opts.stateFile || path.join(repo, ".claude", "session-state", "vault-sync.json");
  const state = readState(stateFile);
  try {
    const unmerged = unmergedFiles(repo);
    if (unmerged.length) return { status: "conflict", detail: `hai máy sửa khác nhau: ${unmerged.join(", ")}` };
    const entries = statusEntries(repo);
    if (entries.length) {
      const leaks = cleanSecrets(repo, changedFiles(entries));
      if (leaks.length) return { status: "blocked-secret", detail: `có khoá bí mật ngoài vault, chưa commit: ${leaks.join(", ")}` };
      git(repo, ["add", "-A"], 60000);
      const stamp = new Date(now + 7 * 3600000).toISOString().slice(0, 16).replace("T", " ");
      git(repo, ["commit", "-q", "-m", opts.message || `vault: tự lưu ${stamp}`], 60000);
    }
    const commit = git(repo, ["rev-parse", "--short", "HEAD"]);
    if (!aheadOfRemote(repo)) return entries.length ? { status: "committed", commit } : { status: "nothing", commit };
    if (!opts.force && now - (state.lastPushAt || 0) < PUSH_EVERY_MS) return { status: "committed", commit };
    const unsafe = syncBlockReason(repo, { ...opts, push: true });
    if (unsafe) return { status: "blocked", commit, detail: unsafe };
    const pulled = pullRebase(repo);
    if (pulled.conflict) return { status: "conflict", commit, detail: `hai máy sửa khác nhau: ${pulled.conflict.join(", ")}` };
    git(repo, ["push", "-q", "origin", "HEAD"], 60000);
    const pushed = git(repo, ["rev-parse", "--short", "HEAD"]);
    writeState(stateFile, { ...state, lastPushAt: now, lastCommit: pushed });
    return { status: "pushed", commit: pushed };
  } catch (e) {
    return { status: "error", detail: String(e.stderr || e.message).trim().slice(0, 300) };
  }
}

/**
 * Kéo đầu phiên, CHỜ xong trong ngân sách thời gian để câu đầu phiên đã thấy bài của máy kia.
 * fetch có hạn giờ (mất mạng → offline, không treo), rồi rebase tại chỗ.
 * → { status: "pulled" | "current" | "offline" | "conflict" | "error", changed: [{status, path}], detail? }
 * opts: budgetMs (mặc định 5000), stateFile, now
 */
function startSync(repo, opts = {}) {
  const off = syncBlockReason(repo, opts);
  if (off) return { status: "off", changed: [], detail: off };
  const now = opts.now ?? Date.now();
  const budget = opts.budgetMs ?? 5000;
  const stateFile = opts.stateFile || path.join(repo, ".claude", "session-state", "vault-sync.json");
  try {
    const branch = git(repo, ["branch", "--show-current"]);
    const before = git(repo, ["rev-parse", "HEAD"]);
    try {
      git(repo, ["fetch", "-q", "origin", branch], budget);
    } catch (e) {
      return { status: "offline", changed: [], detail: String(e.stderr || e.message).trim().split(/\r?\n/)[0].slice(0, 200) };
    }
    writeState(stateFile, { ...readState(stateFile), lastPullAt: now });
    const behind = Number(git(repo, ["rev-list", "--count", `HEAD..origin/${branch}`]));
    if (behind > 0) {
      try {
        git(repo, ["rebase", "-q", "--autostash", `origin/${branch}`], 30000);
      } catch (e) {
        const clash = unmergedFiles(repo);
        if (!clash.length) throw e;
        try { git(repo, ["rebase", "--abort"]); } catch { /* autostash pop lỗi: không có rebase dở */ }
        return { status: "conflict", changed: [], detail: `hai máy sửa khác nhau: ${clash.join(", ")}` };
      }
      const clash = unmergedFiles(repo);
      if (clash.length) return { status: "conflict", changed: [], detail: `hai máy sửa khác nhau: ${clash.join(", ")}` };
    }
    const after = git(repo, ["rev-parse", "HEAD"]);
    const changed = after === before ? [] : git(repo, ["diff", "--name-status", "--no-renames", "-z", before, after])
      .split("\0").filter(Boolean).reduce((acc, x, i, arr) => (i % 2 === 0 ? acc.concat({ status: x, path: arr[i + 1] }) : acc), []);
    return { status: behind > 0 ? "pulled" : "current", changed };
  } catch (e) {
    return { status: "error", changed: [], detail: String(e.stderr || e.message).trim().slice(0, 300) };
  }
}

/** So commit trên GitHub với HEAD máy này (lệnh "longbrain" chỉ báo đã đẩy xong khi khớp). */
function verifyRemote(repo) {
  try {
    const branch = git(repo, ["branch", "--show-current"]);
    const local = git(repo, ["rev-parse", "HEAD"]);
    const remote = (git(repo, ["ls-remote", "origin", `refs/heads/${branch}`], 20000).split(/\s+/)[0]) || "";
    return { ok: local === remote, local, remote, branch };
  } catch (e) {
    return { ok: false, local: "", remote: "", detail: String(e.stderr || e.message).trim().slice(0, 200) };
  }
}

module.exports = { syncVault, pullVault, startSync, verifyRemote, PUSH_EVERY_MS, PULL_EVERY_MS };
