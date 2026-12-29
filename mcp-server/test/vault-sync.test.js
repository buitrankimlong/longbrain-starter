"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const vs = require(path.join(__dirname, "..", "..", ".claude", "hooks", "lib", "vault-sync"));
const syncVault = (repo, o) => vs.syncVault(repo, { enabled: true, ...o });
const pullVault = (repo, o) => vs.pullVault(repo, { enabled: true, ...o });

const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const T0 = Date.parse("2026-10-24T20:00:00+07:00");
const FAKE_KEY = "sk-" + "FAKEtestKEY0123456789abcdefGHIJ"; // ghép chuỗi để bộ quét không chặn chính file test

function setup() {
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), "vs-remote-"));
  git(remote, "init", "-q", "--bare", "-b", "main");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "vs-repo-"));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t");
  git(repo, "config", "user.name", "t");
  fs.mkdirSync(path.join(repo, "AI Knowledge Build", "32-LEARNINGS"), { recursive: true });
  fs.writeFileSync(path.join(repo, "README.md"), "x\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "init");
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "-q", "-u", "origin", "main");
  const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vs-state-")), "sync.json");
  return { repo, remote, stateFile };
}
const learn = (repo, name, text) => {
  const dir = path.join(repo, "AI Knowledge Build", "32-LEARNINGS"); // thư mục trống không đi qua git
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
};
const readLf = (...p) => fs.readFileSync(path.join(...p), "utf8").replace(/\r\n/g, "\n"); // core.autocrlf trên Windows

test("bài học mới → commit + đẩy lên GitHub, remote khớp local", () => {
  const { repo, remote, stateFile } = setup();
  learn(repo, "a.md", "# Bài học A\n");
  const r = syncVault(repo, { force: true, now: T0, stateFile });
  assert.equal(r.status, "pushed", r.detail);
  assert.equal(git(remote, "rev-parse", "main"), git(repo, "rev-parse", "HEAD"));
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.match(git(repo, "log", "-1", "--format=%s"), /^vault: /);
});

test("không có gì mới và đã khớp remote → nothing", () => {
  const { repo, stateFile } = setup();
  assert.equal(syncVault(repo, { force: true, now: T0, stateFile }).status, "nothing");
});

test("cuối lượt (không force) trong vòng 10 phút → commit nhưng hoãn đẩy; quá 10 phút → đẩy cả phần tồn", () => {
  const { repo, remote, stateFile } = setup();
  learn(repo, "a.md", "A\n");
  assert.equal(syncVault(repo, { now: T0, stateFile }).status, "pushed");
  learn(repo, "b.md", "B\n");
  const r = syncVault(repo, { now: T0 + 5 * 60000, stateFile });
  assert.equal(r.status, "committed");
  assert.notEqual(git(remote, "rev-parse", "main"), git(repo, "rev-parse", "HEAD"));
  const later = syncVault(repo, { now: T0 + 11 * 60000, stateFile });
  assert.equal(later.status, "pushed");
  assert.equal(git(remote, "rev-parse", "main"), git(repo, "rev-parse", "HEAD"));
});

test("khoá bí mật trong bài học → tự che trước khi commit, không bao giờ lên GitHub", () => {
  const { repo, remote, stateFile } = setup();
  const key = FAKE_KEY;
  learn(repo, "k.md", `OPENAI_API_KEY=${key}\n`);
  assert.equal(syncVault(repo, { force: true, now: T0, stateFile }).status, "pushed");
  const onRemote = git(remote, "show", "main:AI Knowledge Build/32-LEARNINGS/k.md");
  assert.ok(!onRemote.includes(key));
  assert.match(onRemote, /\[ĐÃ CHE\]/);
});

test("khoá bí mật NGOÀI vault (code, cấu hình) → dừng, không commit, báo tên file", () => {
  const { repo, remote, stateFile } = setup();
  const before = git(remote, "rev-parse", "main");
  fs.writeFileSync(path.join(repo, "config.js"), `const k = '${FAKE_KEY}';\n`);
  const r = syncVault(repo, { force: true, now: T0, stateFile });
  assert.equal(r.status, "blocked-secret");
  assert.match(r.detail, /config\.js/);
  assert.equal(git(remote, "rev-parse", "main"), before);
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "1", "không commit");
});

test("đẩy lỗi (mất mạng/remote hỏng) → error, commit vẫn giữ trên máy để lần sau đẩy", () => {
  const { repo, stateFile } = setup();
  git(repo, "remote", "set-url", "origin", path.join(os.tmpdir(), "khong-ton-tai-" + process.pid));
  learn(repo, "c.md", "C\n");
  const r = syncVault(repo, { force: true, now: T0, stateFile });
  assert.equal(r.status, "error");
  assert.equal(git(repo, "status", "--porcelain"), "");
  assert.equal(git(repo, "rev-list", "--count", "HEAD"), "2");
});

// Máy thứ hai: clone cùng remote, có state riêng
function secondMachine(remote) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "vs-may2-"));
  git(repo, "clone", "-q", remote, ".");
  git(repo, "config", "user.email", "t2@t");
  git(repo, "config", "user.name", "t2");
  const stateFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vs-state2-")), "sync.json");
  return { repo, stateFile };
}
const has = (repo, name) => fs.existsSync(path.join(repo, "AI Knowledge Build", "32-LEARNINGS", name));

test("máy A đẩy bài học → máy B kéo về thấy file", () => {
  const a = setup();
  const b = secondMachine(a.remote);
  learn(a.repo, "a.md", "A\n");
  syncVault(a.repo, { force: true, now: T0, stateFile: a.stateFile });
  const r = pullVault(b.repo, { force: true, now: T0, stateFile: b.stateFile });
  assert.equal(r.status, "pulled", r.detail);
  assert.ok(has(b.repo, "a.md"));
});

test("chỉ xoá file (không có file mới) → vẫn commit, máy kia cũng mất file đó", () => {
  const a = setup();
  const b = secondMachine(a.remote);
  learn(a.repo, "a.md", "A\n");
  syncVault(a.repo, { force: true, now: T0, stateFile: a.stateFile });
  pullVault(b.repo, { force: true, now: T0, stateFile: b.stateFile });
  fs.rmSync(path.join(a.repo, "AI Knowledge Build", "32-LEARNINGS", "a.md"));
  assert.equal(syncVault(a.repo, { force: true, now: T0, stateFile: a.stateFile }).status, "pushed");
  pullVault(b.repo, { force: true, now: T0, stateFile: b.stateFile });
  assert.ok(!has(b.repo, "a.md"));
});

test("không có gì mới trên remote → current", () => {
  const a = setup();
  assert.equal(pullVault(a.repo, { force: true, now: T0, stateFile: a.stateFile }).status, "current");
});

test("vừa kéo chưa đủ 3 phút → skipped, không gọi mạng", () => {
  const a = setup();
  pullVault(a.repo, { now: T0, stateFile: a.stateFile });
  git(a.repo, "remote", "set-url", "origin", path.join(os.tmpdir(), "khong-ton-tai-" + process.pid));
  assert.equal(pullVault(a.repo, { now: T0 + 60000, stateFile: a.stateFile }).status, "skipped");
  assert.equal(pullVault(a.repo, { now: T0 + 4 * 60000, stateFile: a.stateFile }).status, "error");
});

test("hai máy cùng lưu file khác nhau → cả hai đẩy được, hai bên đủ cả hai file", () => {
  const a = setup();
  const b = secondMachine(a.remote);
  learn(a.repo, "a.md", "A\n");
  learn(b.repo, "b.md", "B\n");
  assert.equal(syncVault(a.repo, { force: true, now: T0, stateFile: a.stateFile }).status, "pushed");
  const r = syncVault(b.repo, { force: true, now: T0, stateFile: b.stateFile });
  assert.equal(r.status, "pushed", r.detail);
  pullVault(a.repo, { force: true, now: T0, stateFile: a.stateFile });
  for (const m of [a.repo, b.repo]) assert.ok(has(m, "a.md") && has(m, "b.md"));
});

test("đang có file chưa commit khi kéo về → giữ nguyên file đó", () => {
  const a = setup();
  const b = secondMachine(a.remote);
  learn(a.repo, "a.md", "A\n");
  syncVault(a.repo, { force: true, now: T0, stateFile: a.stateFile });
  fs.writeFileSync(path.join(b.repo, "README.md"), "đang sửa\n");
  assert.equal(pullVault(b.repo, { force: true, now: T0, stateFile: b.stateFile }).status, "pulled");
  assert.equal(readLf(b.repo, "README.md"), "đang sửa\n");
});

test("hai máy sửa cùng file khác nhau → conflict, không mất bài nào, không kẹt giữa rebase", () => {
  const a = setup();
  const b = secondMachine(a.remote);
  learn(a.repo, "x.md", "gốc\n");
  syncVault(a.repo, { force: true, now: T0, stateFile: a.stateFile });
  pullVault(b.repo, { force: true, now: T0, stateFile: b.stateFile });
  learn(a.repo, "x.md", "bản A\n");
  syncVault(a.repo, { force: true, now: T0, stateFile: a.stateFile });
  learn(b.repo, "x.md", "bản B\n");
  const r = syncVault(b.repo, { force: true, now: T0, stateFile: b.stateFile });
  assert.equal(r.status, "conflict");
  assert.match(r.detail, /x\.md/);
  assert.ok(!fs.existsSync(path.join(b.repo, ".git", "rebase-merge")));
  assert.equal(readLf(b.repo, "AI Knowledge Build", "32-LEARNINGS", "x.md"), "bản B\n");
  assert.equal(git(a.remote, "show", "main:AI Knowledge Build/32-LEARNINGS/x.md"), "bản A");
});
