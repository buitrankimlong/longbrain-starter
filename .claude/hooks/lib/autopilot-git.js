"use strict";
/**
 * Longbrain — LƯỚI GIT cho chế độ TỰ LÀM.
 * Trước lần sửa đầu tiên ở mỗi repo (hook PreToolUse gọi prepareRepo):
 *   1. Chụp toàn bộ cây làm việc (cả thay đổi chưa commit + file mới) vào refs/tulam/truoc-<run>
 *      bằng index tạm — KHÔNG đụng index/cây làm việc của người dùng. (git stash create bỏ sót file chưa track.)
 *   2. Sao lưu file bị ignore nhưng quý (.env*, *.db, *.sqlite) ra ngoài repo.
 *   3. Sang nhánh tulam/<run>; nhánh gốc của người dùng giữ nguyên.
 * Mỗi lần Claude dừng (Stop hook): autoCommit lên nhánh tulam, push nhánh đó nếu repo có remote.
 * /rewind của Claude Code KHÔNG hoàn tác thay đổi do Bash → git là lưới duy nhất phủ được shell.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const PRECIOUS_IGNORED = /(^|\/)\.env(\.[^/]*)?$|\.(db|sqlite|sqlite3)(-wal|-shm|-journal)?$/i;
const SKIP_DIRS = /(^|\/)(node_modules|\.venv|venv|\.next|dist|build)\//;
const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const SENSITIVE = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.(pem|key|p12|pfx|keystore)|id_(rsa|ed25519)[^/]*|credentials[^/]*\.json|[^/]*secret[^/]*)$/i;
const BOT = { GIT_AUTHOR_NAME: "Claude tulam", GIT_AUTHOR_EMAIL: "tulam@localhost", GIT_COMMITTER_NAME: "Claude tulam", GIT_COMMITTER_EMAIL: "tulam@localhost" };

function run(cwd, args, opts = {}) {
  return execFileSync("git", args, {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: opts.timeout || 20000,
    env: { ...process.env, ...(opts.env || {}) }, windowsHide: true,
  }).trim();
}

function tryRun(cwd, args, opts) {
  try { return run(cwd, args, opts); } catch { return null; }
}

function repoRoot(p) {
  let dir = path.resolve(String(p || "."));
  while (dir && !fs.existsSync(dir)) dir = path.dirname(dir);
  if (dir && fs.statSync(dir).isFile()) dir = path.dirname(dir);
  const top = tryRun(dir, ["rev-parse", "--show-toplevel"]);
  return top ? path.resolve(top) : null;
}

/** Commit cây làm việc hiện tại (trừ file ignore) vào ref riêng, qua index tạm. */
function snapshot(root, ref, message) {
  const idx = path.join(os.tmpdir(), `tulam-index-${process.pid}-${Date.now()}`);
  try {
    const env = { ...BOT, GIT_INDEX_FILE: idx };
    run(root, ["add", "-A"], { env, timeout: 60000 });
    const tree = run(root, ["write-tree"], { env });
    const head = tryRun(root, ["rev-parse", "--verify", "-q", "HEAD"]);
    const commit = run(root, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", message], { env });
    run(root, ["update-ref", ref, commit]);
    return commit;
  } finally {
    try { fs.unlinkSync(idx); } catch { /* không có thì thôi */ }
  }
}

function backupIgnored(root, destDir) {
  const out = tryRun(root, ["ls-files", "--others", "--ignored", "--exclude-standard"], { timeout: 60000 }) || "";
  const saved = [];
  for (const rel of out.split("\n").map(s => s.trim()).filter(Boolean)) {
    if (!PRECIOUS_IGNORED.test(rel) || SKIP_DIRS.test(rel)) continue;
    const src = path.join(root, rel);
    try {
      if (fs.statSync(src).size > MAX_BACKUP_BYTES) continue;
      const dest = path.join(destDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
      saved.push(rel);
    } catch { /* file đang khoá/biến mất: bỏ qua, không chặn việc */ }
  }
  return saved;
}

/** Vault Longbrain đồng bộ giữa các máy qua main: tự làm mà đổi nhánh thì các máy tách nhau. */
function isSharedVault(root) {
  return fs.existsSync(path.join(root, "AI Knowledge Build")) &&
    fs.existsSync(path.join(root, ".claude", "hooks", "lib", "vault-sync.js"));
}

function prepareRepo(root, runId, backupRoot) {
  const branch = `tulam/${runId}`;
  const ref = `refs/tulam/truoc-${runId}`;
  const current = tryRun(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const backupDir = path.join(backupRoot, path.basename(root));
  const existing = tryRun(root, ["rev-parse", "--verify", "-q", ref]);

  if (current === branch && existing) {
    const base = tryRun(root, ["config", "--get", `branch.${branch}.tulam-base`]) || "";
    return { root, branch, snapshot: ref, baseBranch: base, baseHead: tryRun(root, ["rev-parse", "-q", "--verify", base]) || "", backupDir, backups: [] };
  }

  const baseHead = tryRun(root, ["rev-parse", "--verify", "-q", "HEAD"]) || "";
  snapshot(root, ref, `tulam: trạng thái trước khi tự làm (${runId})`);
  const backups = backupIgnored(root, backupDir);
  if (current && isSharedVault(root)) return { root, branch: current, snapshot: ref, baseBranch: current || "", baseHead, backupDir, backups, sharedVault: true };
  if (current !== branch) run(root, ["checkout", "-q", "-b", branch]);
  if (current && current !== branch) run(root, ["config", `branch.${branch}.tulam-base`, current]);
  return { root, branch, snapshot: ref, baseBranch: current || "", baseHead, backupDir, backups };
}

function changedFiles(root) {
  const out = run(root, ["status", "--porcelain", "-uall"]);
  return out ? out.split("\n").map(l => l.slice(3).replace(/^"|"$/g, "").split(" -> ").pop()) : [];
}

function autoCommit(info, label) {
  try {
    const cur = tryRun(info.root, ["symbolic-ref", "--short", "-q", "HEAD"]);
    if (cur !== info.branch) return { committed: false, error: `đang ở nhánh ${cur || "(detached)"}, không phải ${info.branch}` };
    const files = changedFiles(info.root);
    if (files.length === 0) return { committed: false };
    const sensitive = files.filter(f => SENSITIVE.test(f));
    if (sensitive.length) return { committed: false, sensitive };
    run(info.root, ["add", "-A"], { timeout: 60000 });
    run(info.root, ["commit", "-q", "-m", `tulam: ${label}`], { env: BOT, timeout: 60000 });
    return { committed: true, files: files.length };
  } catch (e) {
    return { committed: false, error: String(e.stderr || e.message).trim().slice(0, 300) };
  }
}

function push(info) {
  if (info.sharedVault) return { pushed: false, reason: "vault-sync tự đẩy" };
  if (!tryRun(info.root, ["remote", "get-url", "origin"])) return { pushed: false, reason: "không có remote" };
  try {
    run(info.root, ["push", "-q", "-u", "origin", info.branch], { timeout: 45000 });
    return { pushed: true };
  } catch (e) {
    return { pushed: false, error: String(e.stderr || e.message).trim().slice(0, 300) };
  }
}

/** File ngoài git: chép bản gốc 1 lần trước lần sửa đầu. Trả đường dẫn bản sao, hoặc null nếu file chưa tồn tại. */
function backupFile(filePath, backupRoot) {
  const src = path.resolve(filePath);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) return null;
  const dest = path.join(backupRoot, "files", src.replace(/^([A-Za-z]):/, "$1").replace(/^[\\/]+/, ""));
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  return dest;
}

function restoreGuide(runId, repos, fileBackupDirs = []) {
  const lines = [
    `# Khôi phục sau lượt tự làm ${runId}`,
    "",
    "Nhánh gốc của người dùng KHÔNG bị đụng tới. Mọi việc đêm qua nằm trên nhánh `tulam/…`, mỗi lần dừng là một commit.",
    "",
  ];
  for (const r of repos) {
    if (r.sharedVault) {
      lines.push(
        `## ${r.root}`,
        `- Vault dùng chung nhiều máy: vẫn ở nhánh \`${r.branch}\`, không tạo nhánh tulam (vault-sync tự đẩy).`,
        `- Về đúng như trước khi chạy: \`git restore --source ${r.snapshot} --worktree -- .\``,
        "",
      );
      continue;
    }
    const base = r.baseBranch || "<nhánh gốc>";
    lines.push(
      `## ${r.root}`,
      `- Xem đã làm gì: \`git log --oneline ${base}..${r.branch}\` · xem khác biệt: \`git diff ${base}...${r.branch}\``,
      `- GIỮ hết: \`git switch ${base}\` rồi \`git merge ${r.branch}\``,
      `- Giữ tới một mốc: \`git switch ${base}\` rồi \`git merge <mã commit>\``,
      `- BỎ hết, về đúng như trước khi chạy (cả phần người dùng chưa commit): \`git switch ${base}\` rồi \`git restore --source ${r.snapshot} --worktree -- .\``,
      `- Ảnh chụp trước khi chạy: \`${r.snapshot}\` · nhánh: \`${r.branch}\``,
      r.backups && r.backups.length ? `- Bản sao file bị ignore (.env, .db): \`${r.backupDir}\` (${r.backups.join(", ")})` : "- Không có .env/.db cần sao lưu.",
      "",
    );
  }
  if (fileBackupDirs.length) {
    lines.push("## File ngoài git", ...fileBackupDirs.map(d => `- Bản gốc trước khi sửa: \`${d}\` (chép đè lại nếu muốn quay về)`), "");
  }
  return lines.join("\n");
}

module.exports = { repoRoot, prepareRepo, autoCommit, push, backupFile, restoreGuide, snapshot, SENSITIVE };
