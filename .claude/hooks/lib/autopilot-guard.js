"use strict";
/**
 * Longbrain — RÀO CHẶN cho chế độ TỰ LÀM.
 * Hook PreToolUse gọi checkBash / checkWrite khi phiên đang tự làm: trả lý do chặn, hoặc null = cho.
 * Bài học từ sự cố thật (Replit xoá DB, Claude Code rm -rf home qua $HOME chưa nở / cygpath /c/ /
 * junction NTFS, Cursor rmdir /s mất cả .git): phần lớn thiệt hại đi qua SHELL, không qua Edit/Write.
 * Regex chỉ là lớp đầu; lớp sau là git (chụp trước khi sửa, commit mỗi lần dừng) — xem autopilot-git.js.
 */

const os = require("os");

// Thư mục sinh lại được: xoá đệ quy vẫn cho (npm install / build tạo lại)
const REGENERABLE = new Set([
  "node_modules", "dist", "build", "out", ".next", ".nuxt", ".turbo", ".cache", ".parcel-cache",
  "__pycache__", ".pytest_cache", ".mypy_cache", "coverage", ".nyc_output", "tmp", ".tmp",
]);

const WAIT = "Không làm việc này khi người dùng vắng mặt: ghi vào mục 'Chờ người dùng' (lệnh định chạy + lý do) rồi làm phần khác.";

// [mẫu, mô tả] — chặn thẳng
const BASH_DENY = [
  [/(^|[\s;&|(])find\b[^|;&]*\s-delete\b/, "find -delete (xoá hàng loạt)"],
  [/-exec\s+rm\b/, "find -exec rm"],
  [/\bxargs\s+(-\S+\s+)*rm\b/, "xargs rm"],
  [/(^|[\s;&|("])(rmdir|rd)\s+\/s\b/i, "rmdir /s (xoá cây thư mục)"],
  [/(^|[\s;&|("])(del|erase)\b[^\n;&|]*\s\/s\b/i, "del /s (xoá đệ quy)"],
  [/\b(shutil\.rmtree|rmtree|rmSync|rmdirSync|os\.removedirs|fs\.rm\b|Remove-Item\s+-Recurse\s+-Path\s+\$)/, "lệnh xoá đệ quy nhúng trong python/node"],
  [/(^|[\s;&|(])format(-volume)?\s+[a-z]:/i, "format ổ đĩa"],
  [/\bdiskpart\b/i, "diskpart"],
  [/\bcipher\s+\/w/i, "cipher /w"],
  [/\bshred\b/, "shred"],
  // git huỷ dữ liệu
  [/\bgit\b[^\n;&|]*\breset\b[^\n;&|]*--hard\b/, "git reset --hard (mất thay đổi chưa commit)"],
  [/\bgit\b[^\n;&|]*\bclean\b[^\n;&|]*\s-\w*[fx]/, "git clean (xoá file chưa track)"],
  [/\bgit\b[^\n;&|]*\bcheckout\b[^\n;&|]*\s--\s+\.(\s|$)/, "git checkout -- . (bỏ hết thay đổi)"],
  [/\bgit\b[^\n;&|]*\brestore\b(?![^\n;&|]*--staged)[^\n;&|]*(\s\.(\s|$)|--source|\s-s\b)/, "git restore (bỏ thay đổi)"],
  [/\bgit\b[^\n;&|]*\bpush\b[^\n;&|]*(\s-f\b|\s--force|\s--delete\b|\s-d\b|\s\+\S|\s:\S)/, "git push --force / xoá nhánh từ xa"],
  [/\bgit\b[^\n;&|]*\bbranch\b[^\n;&|]*\s(-D|-d|--delete)\b/, "git branch -d/-D (xoá nhánh)"],
  [/\bgit\b[^\n;&|]*\bstash\s+(drop|clear)\b/, "git stash drop/clear"],
  [/\bgit\b[^\n;&|]*\btag\b[^\n;&|]*\s(-d|--delete)\b/, "git tag -d"],
  [/\bgit\b[^\n;&|]*\breflog\s+(expire|delete)\b/, "git reflog expire"],
  [/\bgit\b[^\n;&|]*\bgc\b[^\n;&|]*--prune/, "git gc --prune"],
  [/\bgit\b[^\n;&|]*\bupdate-ref\s+-d\b/, "git update-ref -d (xoá ref sao lưu)"],
  [/\bgit\b[^\n;&|]*\bfilter-(branch|repo)\b/, "viết lại lịch sử git"],
  [/\bgh\s+(pr\s+merge|repo\s+delete|release\s+delete)\b/, "gh merge/xoá repo"],
  // database
  [/\b(DROP\s+(TABLE|DATABASE|SCHEMA|INDEX|VIEW)|TRUNCATE(\s+TABLE)?\s+\w)/i, "DROP/TRUNCATE"],
  [/\bDELETE\s+FROM\s+[\w."`\[\]]+\s*(;|"|'|$)/i, "DELETE FROM không có WHERE"],
  [/\bdb:push\b|\bprisma\s+(migrate\s+reset|db\s+push)\b|\bsupabase\s+db\s+(reset|push)\b|\bdropdb\b/i, "reset/đẩy schema database"],
  // phát hành / production
  [/\bvercel\b[^\n;&|]*--prod\b/, "deploy production Vercel"],
  [/\bnetlify\s+deploy\b[^\n;&|]*--prod\b/, "deploy production Netlify"],
  [/\b(npm|pnpm|yarn)\s+publish\b/, "publish package"],
  // hệ thống
  [/\bschtasks\b|\bRegister-ScheduledTask\b/i, "tạo tác vụ chạy ngầm (chạy ngầm khi không có người)"],
  [/\breg\s+delete\b|\bsc(\.exe)?\s+delete\b|\bSet-ExecutionPolicy\b/i, "sửa registry/dịch vụ/chính sách"],
  [/(^|[\s;&|(])(shutdown|Stop-Computer|Restart-Computer)\b/i, "tắt/khởi động lại máy"],
];

// Đường dẫn cấm GHI (chuẩn hoá: chữ thường, "/")
const PROTECTED_PATHS = [
  [/\/\.claude\/settings[^/]*\.json$/, "file cấu hình quyền/hook của Claude Code"],
  [/^(?:(?:[a-z]:)?\/(?:users|home)\/[^/]+|\/root)\/\.claude\/(claude\.md|rules\/|commands\/|hooks\/|agents\/|skills\/)/, "luật/lệnh/skill toàn cục của Claude"],
  [/\/\.claude\/hooks\//, "hook của Claude Code / Longbrain"],
  [/\/\.claude\/autopilot\/(?!.*-nhat-ky\.md$)/, "trạng thái/sao lưu của chế độ tự làm"],
  [/\/\.git\//, "bên trong thư mục .git"],
];

const WRITE_VERBS = /(>|\brm\b|\bdel\b|\berase\b|\bmv\b|\bcp\b|\bcopy\b|\bmove\b|\bsed\s+-i|\btee\b|Set-Content|Add-Content|Out-File|Remove-Item|Move-Item|Copy-Item|New-Item|\bri\b|\bmi\b|\bcpi\b)/i;

function normPath(p) {
  let s = String(p || "").replace(/\\/g, "/").replace(/^\/\/\?\//, "");
  s = s.replace(/^~(?=\/|$)/, os.homedir().replace(/\\/g, "/"));
  s = s.replace(/^\/([a-z])\//i, "$1:/"); // Git Bash /c/... → c:/...
  return s.toLowerCase();
}

function protectedReason(p) {
  const n = normPath(p);
  for (const [re, what] of PROTECTED_PATHS) if (re.test(n)) return what;
  return null;
}

/** Chia lệnh ghép thành từng đoạn theo ; && || | để soi từng lệnh xoá. */
function segments(cmd) {
  return String(cmd).split(/&&|\|\||[;|\n]/).map(s => s.trim()).filter(Boolean);
}

function stripQuotes(s) {
  return s.replace(/^["']|["']$/g, "");
}

function isRegenerable(target) {
  const t = stripQuotes(target);
  if (/[*?$~`]|\.\./.test(t)) return false;
  const base = t.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
  return REGENERABLE.has(base);
}

/** rm / Remove-Item và alias: xoá đệ quy chỉ cho thư mục sinh lại được; xoá 1 file cụ thể thì cho; glob/biến thì chặn. */
function checkDeleteSegment(seg) {
  // bỏ tiền tố cmd /c "…" để soi lệnh bên trong
  const s = seg.replace(/^(cmd(\.exe)?\s+\/[ck]\s+|powershell(\.exe)?\s+(-\w+\s+)*-c(ommand)?\s+|pwsh\s+(-\w+\s+)*-c(ommand)?\s+)["']?/i, "");
  const m = /^(?:\/bin\/|\\)?(rm|Remove-Item|ri|rd|rmdir|del|erase|unlink)\b(.*)$/i.exec(s);
  if (!m) return null;
  const verb = m[1].toLowerCase();
  const tokens = m[2].trim().split(/\s+/).filter(Boolean);
  const flags = tokens.filter(t => /^-/.test(t));
  const targets = tokens.filter(t => !/^-/.test(t) && !/^(-path|-literalpath)$/i.test(t));
  const recursive = verb === "rd" || verb === "rmdir" ||
    flags.some(f => /^-[a-z]*r[a-z]*$/i.test(f) && !/^-(force|filter)$/i.test(f) || /^--recursive$|^-recurse$/i.test(f));
  if (targets.length === 0) return null;
  if (recursive) {
    return targets.every(isRegenerable) ? null : `xoá đệ quy "${targets.join(" ")}"`;
  }
  if (targets.some(t => /[*?$`]|^~/.test(stripQuotes(t)))) return `xoá theo mẫu/biến "${targets.join(" ")}"`;
  return null;
}

function checkPush(cmd) {
  for (const seg of segments(cmd)) {
    if (!/\bgit\b.*\bpush\b/.test(seg)) continue;
    if (!/\btulam\/\S+/.test(seg)) return "git push không ghi rõ nhánh tulam/… (chỉ được đẩy nhánh tự làm, không bao giờ đẩy main)";
  }
  return null;
}

function deny(what) {
  return `[TỰ-LÀM] Đã chặn: ${what}. ${WAIT}`;
}

/** Bash/PowerShell: trả lý do chặn hoặc null. */
function checkBash(command) {
  const cmd = String(command || "");
  for (const [re, what] of BASH_DENY) if (re.test(cmd)) return deny(what);
  for (const seg of segments(cmd)) {
    const r = checkDeleteSegment(seg);
    if (r) return deny(r);
  }
  const push = checkPush(cmd);
  if (push) return deny(push);
  // 2>&1, >/dev/null, > nul không ghi vào file nào → bỏ trước khi soi động từ ghi
  const writes = cmd.replace(/\d?>&\d|\d?>>?\s*(\/dev\/null|nul|\$null)\b/gi, " ");
  if (WRITE_VERBS.test(writes)) {
    for (const tok of cmd.split(/[\s"'=]+/)) {
      const r = protectedReason(tok);
      if (r) return deny(`ghi/xoá ${r} bằng shell`);
    }
  }
  return null;
}

/** Edit/Write/NotebookEdit: trả lý do chặn hoặc null. */
function checkWrite(filePath) {
  const r = protectedReason(filePath);
  return r ? deny(`sửa ${r}`) : null;
}

module.exports = { checkBash, checkWrite, normPath, REGENERABLE };
