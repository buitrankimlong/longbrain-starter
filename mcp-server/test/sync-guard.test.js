"use strict";
/** Chốt an toàn đồng bộ: vault riêng tư không được lên repo mẫu hay repo công khai — lib/sync-guard.js */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const LIB = path.join(__dirname, "..", "..", ".claude", "hooks", "lib");
const { syncEnabled, anonymousUrl, remoteVisibility, syncBlockReason } = require(path.join(LIB, "sync-guard"));
const { syncVault, pullVault, startSync } = require(path.join(LIB, "vault-sync"));

const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
function repoWith(origin) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "sg-"));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t");
  git(repo, "config", "user.name", "t");
  fs.writeFileSync(path.join(repo, "a.md"), "x\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "init");
  if (origin) git(repo, "remote", "add", "origin", origin);
  return repo;
}
const failWith = (stderr) => () => { throw Object.assign(new Error("git"), { stderr }); };

test("mặc định TẮT; chỉ bật khi LONGBRAIN_SYNC là 1/true/on", () => {
  for (const v of [undefined, "", "0", "false", "no"]) assert.equal(syncEnabled({ LONGBRAIN_SYNC: v }), false, String(v));
  for (const v of ["1", "true", "ON", " 1 "]) assert.equal(syncEnabled({ LONGBRAIN_SYNC: v }), true, v);
});

test("đang tắt → không commit, không kéo, không đẩy", () => {
  const repo = repoWith("https://github.com/toi/kho.git");
  fs.writeFileSync(path.join(repo, "moi.md"), "riêng tư\n");
  for (const f of [syncVault, pullVault, startSync]) assert.equal(f(repo, { enabled: false, force: true }).status, "off");
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "1");
});

test("origin là repo mẫu (https, ssh, có tài khoản trong URL) → từ chối dù đã bật", () => {
  for (const url of ["https://github.com/ai-do/longbrain-starter.git", "https://github.com/ai-do/longbrain-starter", "git@github.com:ai-do/longbrain-starter.git", "https://x@github.com/ai-do/longbrain-starter/"]) {
    assert.match(syncBlockReason(repoWith(url), { enabled: true }), /repo mẫu/, url);
  }
  assert.match(syncBlockReason(repoWith(null), { enabled: true }), /origin/);
});

test("repo đích công khai hoặc không xác định được → có commit trên máy nhưng KHÔNG đẩy", () => {
  for (const [v, re] of [["public", /CÔNG KHAI/], ["unknown", /chưa xác định/]]) {
    const repo = repoWith("https://github.com/toi/kho.git");
    fs.writeFileSync(path.join(repo, "moi.md"), "riêng tư\n");
    const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sg-state-")), "s.json");
    const r = syncVault(repo, { enabled: true, force: true, stateFile, visibility: () => v });
    assert.equal(r.status, "blocked");
    assert.match(r.detail, re);
  }
});

test("URL ẩn danh bỏ tài khoản, đổi ssh sang https; thư mục trên máy → null", () => {
  assert.equal(anonymousUrl("https://toi:tok@github.com/toi/kho.git"), "https://github.com/toi/kho.git");
  assert.equal(anonymousUrl("git@github.com:toi/kho.git"), "https://github.com/toi/kho.git");
  assert.equal(anonymousUrl("ssh://git@github.com:22/toi/kho.git"), "https://github.com/toi/kho.git");
  for (const p of ["C:\\kho\\a", "/srv/kho.git", "../kho", "file:///srv/kho"]) assert.equal(anonymousUrl(p), null, p);
});

test("đọc ẩn danh được → public; bị đòi đăng nhập → private; lỗi mạng → unknown", () => {
  const url = "https://github.com/toi/kho.git";
  assert.equal(remoteVisibility(url, () => ""), "public");
  assert.equal(remoteVisibility(url, failWith("fatal: could not read Username for 'https://github.com': terminal prompts disabled")), "private");
  assert.equal(remoteVisibility(url, failWith("remote: Repository not found.")), "private");
  assert.equal(remoteVisibility(url, failWith("fatal: unable to access: Could not resolve host: github.com")), "unknown");
  assert.equal(remoteVisibility("/srv/kho.git", failWith("x")), "local");
});
