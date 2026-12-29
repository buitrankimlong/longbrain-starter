"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const g = require(path.join(__dirname, "..", "..", ".claude", "hooks", "lib", "autopilot-git"));

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function makeRepo({ commit = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tulam-repo-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  fs.writeFileSync(path.join(dir, ".gitignore"), ".env\n*.db\nnode_modules/\n");
  fs.writeFileSync(path.join(dir, "a.txt"), "gốc\n");
  if (commit) { git(dir, "add", "-A"); git(dir, "commit", "-qm", "init"); }
  return dir;
}
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "tulam-bk-"));

test("repoRoot: tìm gốc repo từ file con; ngoài git → null", () => {
  const r = makeRepo();
  fs.mkdirSync(path.join(r, "src"));
  assert.strictEqual(path.resolve(g.repoRoot(path.join(r, "src", "x.js"))), path.resolve(r));
  assert.strictEqual(g.repoRoot(tmpDir()), null);
});

test("prepareRepo: chụp cả thay đổi chưa commit + file mới vào ref, sao lưu .env/.db, sang nhánh tulam, KHÔNG đổi file đang làm", () => {
  const r = makeRepo();
  fs.writeFileSync(path.join(r, "a.txt"), "đang sửa dở\n");
  fs.writeFileSync(path.join(r, "moi.txt"), "file mới chưa track\n");
  fs.writeFileSync(path.join(r, ".env"), "KEY=bi-mat\n");
  fs.writeFileSync(path.join(r, "app.db"), "sqlite");
  fs.mkdirSync(path.join(r, "node_modules", "x"), { recursive: true });
  fs.writeFileSync(path.join(r, "node_modules", "x", "y.db"), "rác");
  const bk = tmpDir();

  const info = g.prepareRepo(r, "2026-10-24-abc", bk);

  assert.strictEqual(info.baseBranch, "main");
  assert.strictEqual(info.branch, "tulam/2026-10-24-abc");
  assert.strictEqual(git(r, "branch", "--show-current"), "tulam/2026-10-24-abc");
  assert.strictEqual(fs.readFileSync(path.join(r, "a.txt"), "utf8"), "đang sửa dở\n", "file đang làm giữ nguyên");
  assert.strictEqual(git(r, "show", `${info.snapshot}:a.txt`), "đang sửa dở");
  assert.strictEqual(git(r, "show", `${info.snapshot}:moi.txt`), "file mới chưa track");
  assert.throws(() => git(r, "show", `${info.snapshot}:.env`), "ref chụp không chứa .env");
  assert.strictEqual(git(r, "rev-parse", "main"), info.baseHead, "nhánh main không đổi");
  assert.ok(fs.existsSync(path.join(info.backupDir, ".env")));
  assert.ok(fs.existsSync(path.join(info.backupDir, "app.db")));
  assert.ok(!fs.existsSync(path.join(info.backupDir, "node_modules")), "không sao lưu node_modules");
});

test("prepareRepo: vault Longbrain dùng chung nhiều máy KHÔNG sang nhánh tulam, vẫn chụp ref để quay lại", () => {
  const r = makeRepo();
  fs.mkdirSync(path.join(r, "AI Knowledge Build"));
  fs.mkdirSync(path.join(r, ".claude", "hooks", "lib"), { recursive: true });
  fs.writeFileSync(path.join(r, ".claude", "hooks", "lib", "vault-sync.js"), "");

  const info = g.prepareRepo(r, "run-vault", tmpDir());

  assert.strictEqual(git(r, "branch", "--show-current"), "main", "không được đổi nhánh");
  assert.strictEqual(info.branch, "main");
  assert.strictEqual(info.sharedVault, true);
  assert.strictEqual(git(r, "show", `${info.snapshot}:a.txt`), "gốc");
  assert.strictEqual(g.push(info).pushed, false, "vault-sync lo việc đẩy, tự làm không đẩy thẳng main");
  assert.match(g.restoreGuide("run-vault", [info]), /không tạo nhánh tulam/);
});

test("prepareRepo: vault đang detached HEAD thì vẫn sang nhánh tulam, không commit lên HEAD rời", () => {
  const r = makeRepo();
  fs.mkdirSync(path.join(r, "AI Knowledge Build"));
  fs.mkdirSync(path.join(r, ".claude", "hooks", "lib"), { recursive: true });
  fs.writeFileSync(path.join(r, ".claude", "hooks", "lib", "vault-sync.js"), "");
  git(r, "checkout", "-q", "--detach");

  const info = g.prepareRepo(r, "run-detached", tmpDir());

  assert.strictEqual(info.sharedVault, undefined);
  assert.strictEqual(git(r, "branch", "--show-current"), "tulam/run-detached");
});

test("prepareRepo: đang ở nhánh tulam rồi thì giữ nguyên; repo chưa có commit vẫn chạy", () => {
  const r = makeRepo();
  const bk = tmpDir();
  g.prepareRepo(r, "run1", bk);
  const again = g.prepareRepo(r, "run1", bk);
  assert.strictEqual(again.branch, "tulam/run1");
  assert.strictEqual(again.baseBranch, "main", "vẫn nhớ nhánh gốc là main");

  const fresh = makeRepo({ commit: false });
  const info = g.prepareRepo(fresh, "run2", tmpDir());
  assert.strictEqual(git(fresh, "branch", "--show-current"), "tulam/run2");
  assert.strictEqual(git(fresh, "show", `${info.snapshot}:a.txt`), "gốc");
});

test("autoCommit: commit mọi thay đổi trên nhánh tulam; không có gì thì thôi", () => {
  const r = makeRepo();
  const info = g.prepareRepo(r, "run3", tmpDir());
  assert.deepStrictEqual(g.autoCommit(info, "lượt 1").committed, false);
  fs.writeFileSync(path.join(r, "b.txt"), "mới\n");
  const res = g.autoCommit(info, "lượt 2");
  assert.strictEqual(res.committed, true);
  assert.match(git(r, "log", "-1", "--format=%s"), /^tulam: lượt 2/);
  assert.strictEqual(git(r, "status", "--porcelain"), "");
});

test("autoCommit: có file nhạy cảm chưa ignore → KHÔNG commit, báo tên file", () => {
  const r = makeRepo();
  const info = g.prepareRepo(r, "run4", tmpDir());
  fs.writeFileSync(path.join(r, "server.pem"), "-----BEGIN");
  fs.writeFileSync(path.join(r, "c.txt"), "x");
  const res = g.autoCommit(info, "lượt");
  assert.strictEqual(res.committed, false);
  assert.deepStrictEqual(res.sensitive, ["server.pem"]);
});

test("autoCommit: anh/Claude đã rời nhánh tulam → không commit vào nhánh khác", () => {
  const r = makeRepo();
  const info = g.prepareRepo(r, "run5", tmpDir());
  git(r, "switch", "-q", "main");
  fs.writeFileSync(path.join(r, "d.txt"), "x");
  const res = g.autoCommit(info, "lượt");
  assert.strictEqual(res.committed, false);
  assert.match(res.error, /nhánh/);
});

test("push: không có remote → bỏ qua; có remote → đẩy đúng nhánh tulam", () => {
  const r = makeRepo();
  const info = g.prepareRepo(r, "run6", tmpDir());
  assert.strictEqual(g.push(info).pushed, false);
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "tulam-remote-"));
  git(bare, "init", "-q", "--bare");
  git(r, "remote", "add", "origin", bare);
  fs.writeFileSync(path.join(r, "e.txt"), "x");
  g.autoCommit(info, "lượt");
  const res = g.push(info);
  assert.strictEqual(res.pushed, true, res.error);
  assert.strictEqual(git(bare, "rev-parse", "tulam/run6"), git(r, "rev-parse", "HEAD"));
  assert.throws(() => git(bare, "rev-parse", "--verify", "-q", "refs/heads/main^{commit}"), "không đẩy main");
});

test("backupFile: file ngoài git được chép 1 lần trước lần sửa đầu", () => {
  const d = tmpDir();
  const f = path.join(d, "ghi-chu.md");
  fs.writeFileSync(f, "bản gốc");
  const bk = tmpDir();
  const dest = g.backupFile(f, bk);
  fs.writeFileSync(f, "đã sửa");
  assert.strictEqual(g.backupFile(f, bk), dest, "lần 2 không ghi đè bản gốc");
  assert.strictEqual(fs.readFileSync(dest, "utf8"), "bản gốc");
  assert.strictEqual(g.backupFile(path.join(d, "chua-co.md"), bk), null, "file mới tạo thì không cần sao lưu");
});

test("sáng dậy: chạy đúng lệnh 'BỎ hết' trong hướng dẫn → về y nguyên trước khi chạy, kể cả phần chưa commit", () => {
  const r = makeRepo();
  fs.writeFileSync(path.join(r, "a.txt"), "anh sửa dở\n");
  fs.writeFileSync(path.join(r, "nhap.txt"), "nháp của anh\n");
  const info = g.prepareRepo(r, "run8", tmpDir());
  // đêm qua Claude làm hỏng
  fs.writeFileSync(path.join(r, "a.txt"), "Claude ghi đè\n");
  fs.unlinkSync(path.join(r, "nhap.txt"));
  fs.writeFileSync(path.join(r, "rac.txt"), "file Claude tạo\n");
  g.autoCommit(info, "lượt cuối");
  // buổi sáng
  git(r, "switch", "-q", "main");
  git(r, "restore", "--source", info.snapshot, "--worktree", "--", ".");
  const read = (f) => fs.readFileSync(path.join(r, f), "utf8").replace(/\r\n/g, "\n"); // core.autocrlf trên Windows
  assert.strictEqual(read("a.txt"), "anh sửa dở\n");
  assert.strictEqual(read("nhap.txt"), "nháp của anh\n");
  assert.ok(!fs.existsSync(path.join(r, "rac.txt")), "file Claude tạo không còn trên main");
});

test("restoreGuide: có đủ lệnh xem, giữ, bỏ, khôi phục nguyên trạng", () => {
  const r = makeRepo();
  const info = g.prepareRepo(r, "run7", tmpDir());
  const md = g.restoreGuide("run7", [info], ["C:/x/files"]);
  for (const s of ["git log --oneline main..tulam/run7", "git merge tulam/run7", "git switch main", info.snapshot, "C:/x/files"]) {
    assert.ok(md.includes(s), s);
  }
});
