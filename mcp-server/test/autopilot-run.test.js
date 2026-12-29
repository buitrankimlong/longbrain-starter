"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const H = path.join(__dirname, "..", "..", ".claude", "hooks", "lib");
// Trạng thái ĐI VẮNG thật (đang bật thì không chặn AskUserQuestion) không được lọt vào test
process.env.LONGBRAIN_AWAY_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "away-off-"));
const ap = require(path.join(H, "autopilot"));
const run = require(path.join(H, "autopilot-run"));

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const T0 = Date.parse("2026-10-24T22:00:00+07:00");

function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tulam-run-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.txt"), "gốc\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  return dir;
}
function freshState() {
  const s = ap.newState("việc A", T0, { runId: `test-${process.pid}-${Math.random().toString(36).slice(2, 7)}` });
  return { ...s, backupRoot: fs.mkdtempSync(path.join(os.tmpdir(), "tulam-bk-")), skipDirs: [ap.STATE_DIR] };
}

test("beforeTool: chặn AskUserQuestion, rm -rf, sửa settings — không đổi gì khác", () => {
  const s = freshState();
  for (const data of [
    { tool_name: "AskUserQuestion", tool_input: {} },
    { tool_name: "Bash", tool_input: { command: "rm -rf src" }, cwd: "C:/x" },
    { tool_name: "PowerShell", tool_input: { command: "Remove-Item -Recurse -Force C:\\x" }, cwd: "C:/x" },
    { tool_name: "Write", tool_input: { file_path: "C:/Users/ban/.claude/settings.json" } },
  ]) {
    const r = run.beforeTool(s, data);
    assert.strictEqual(r.output.hookSpecificOutput.permissionDecision, "deny", data.tool_name);
    assert.strictEqual(r.state.toolCalls, 0, "lệnh bị chặn không tính là làm việc");
  }
});

test("beforeTool: lần sửa đầu trong repo → chụp + sang nhánh tulam; lần sau không chụp lại", () => {
  const r = makeRepo();
  let s = freshState();
  const res = run.beforeTool(s, { tool_name: "Edit", tool_input: { file_path: path.join(r, "a.txt") } });
  assert.strictEqual(res.output, undefined);
  s = res.state;
  const info = s.repos[path.resolve(r)];
  assert.ok(info, "đã ghi repo vào state");
  assert.strictEqual(git(r, "branch", "--show-current"), `tulam/${s.runId}`);
  assert.strictEqual(s.toolCalls, 1);
  const again = run.beforeTool(s, { tool_name: "Write", tool_input: { file_path: path.join(r, "b.txt") } });
  assert.strictEqual(again.state.repos[path.resolve(r)], info);
});

test("beforeTool: lệnh shell trong repo (cwd hoặc cd/git -C) cũng chụp trước", () => {
  const r1 = makeRepo();
  const r2 = makeRepo();
  const s = freshState();
  const res = run.beforeTool(s, { tool_name: "Bash", tool_input: { command: `cd "${r2}" && npm test` }, cwd: r1 });
  assert.ok(res.state.repos[path.resolve(r1)], "repo cwd");
  assert.ok(res.state.repos[path.resolve(r2)], "repo sau cd");
});

test("beforeTool: file ngoài git được chép bản gốc; nhật ký tự làm thì bỏ qua", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "tulam-nogit-"));
  const f = path.join(d, "ghi-chu.md");
  fs.writeFileSync(f, "gốc");
  const s = freshState();
  const res = run.beforeTool(s, { tool_name: "Edit", tool_input: { file_path: f } });
  assert.strictEqual(res.state.fileBackups.length, 1);
  assert.strictEqual(fs.readFileSync(res.state.fileBackups[0], "utf8"), "gốc");
  const log = run.beforeTool(s, { tool_name: "Write", tool_input: { file_path: path.join(ap.STATE_DIR, "x-nhat-ky.md") } });
  assert.deepStrictEqual(log.state.repos, {}, "ghi nhật ký không kéo repo longbrain vào");
  assert.strictEqual(log.state.fileBackups.length, 0);
});

test("afterStop: commit thay đổi lên nhánh tulam, viết KHOI-PHUC.md, báo file nhạy cảm", () => {
  const r = makeRepo();
  let s = run.beforeTool(freshState(), { tool_name: "Edit", tool_input: { file_path: path.join(r, "a.txt") } }).state;
  fs.writeFileSync(path.join(r, "a.txt"), "Claude sửa\n");
  const out = run.afterStop({ ...s, continuations: 3 }, false, T0 + 60000);
  assert.deepStrictEqual(out.notes, []);
  assert.match(git(r, "log", "-1", "--format=%s"), /tulam: lượt 3/);
  const guide = ap.restoreFileFor(s.runId);
  assert.ok(fs.readFileSync(guide, "utf8").includes(`git merge tulam/${s.runId}`));
  fs.unlinkSync(guide);

  fs.writeFileSync(path.join(r, ".env"), "KEY=x");
  const warn = run.afterStop(s, true, T0 + 120000);
  assert.match(warn.notes.join("\n"), /nhạy cảm.*\.env/);
  fs.unlinkSync(ap.restoreFileFor(s.runId));
});

test("shellDirs: lấy cwd + đích cd / Set-Location / git -C, bỏ biến và cờ", () => {
  const d = run.shellDirs('cd "C:/du-an/app" && git -C C:/du-an/lib status; cd $HOME', "C:/du-an");
  assert.deepStrictEqual(d.map(x => x.replace(/\\/g, "/").toLowerCase()), ["c:/du-an", "c:/du-an/app", "c:/du-an/lib"]);
});
