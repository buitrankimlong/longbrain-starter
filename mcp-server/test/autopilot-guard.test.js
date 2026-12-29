"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { checkBash, checkWrite } = require(path.join(__dirname, "..", "..", ".claude", "hooks", "lib", "autopilot-guard"));

const deny = (cmd) => assert.ok(checkBash(cmd), `phải CHẶN: ${cmd}`);
const allow = (cmd) => assert.strictEqual(checkBash(cmd), null, `phải CHO: ${cmd}`);

test("chặn xoá đệ quy mọi kiểu: bash, cmd, PowerShell, alias, đường vòng", () => {
  for (const c of [
    "rm -rf src", "rm -fr ./src", "rm -r docs", "rm --recursive lib", "/bin/rm -rf x", "\\rm -rf x",
    "rm -rf $HOME/x", "rm -rf ~", "rm -rf /c/Users/ban", "cd app && rm -rf *",
    "find . -name '*.js' -delete", "find . -exec rm {} \\;", "ls | xargs rm",
    "rmdir /s /q C:\\du-an\\x", "rd /s /q x", "del /s /q *.*", "cmd /c \"rd /s /q x\"",
    "Remove-Item -Recurse -Force C:\\du-an\\x", "Remove-Item x -Recurse", "ri x -Recurse", "rm x -Recurse -Force",
    "python -c \"import shutil; shutil.rmtree('x')\"", "node -e \"require('fs').rmSync('x',{recursive:true})\"",
    "rm *.ts", "rm $FILE",
    "format D:", "diskpart", "cipher /w:C",
  ]) deny(c);
});

test("cho xoá thư mục sinh lại được và xoá một file cụ thể", () => {
  for (const c of [
    "rm -rf node_modules", "rm -rf dist build .next", "rm -rf ./node_modules/", "cd web && rm -rf .cache coverage",
    "Remove-Item -Recurse -Force node_modules", "Remove-Item -Recurse -Force .\\dist",
    "rm a.txt", "rm -f src/old.js", "Remove-Item old.log",
    "npm test", "git status", "git add -A && git commit -m \"tulam: bước 2\"", "node server.js",
    "grep -r \"rm -rf\" docs", "cat README.md",
  ]) allow(c);
});

test("chặn git huỷ dữ liệu, cho git bình thường", () => {
  for (const c of [
    "git reset --hard HEAD~1", "git clean -fd", "git clean -xfd", "git checkout -- .", "git checkout HEAD -- .",
    "git restore .", "git restore --source=HEAD~2 src", "git push --force", "git push -f origin tulam/x",
    "git push origin --delete tulam/x", "git push origin +tulam/x", "git branch -D main", "git branch -d feature",
    "git stash drop", "git stash clear", "git tag -d v1", "git reflog expire --all", "git gc --prune=now",
    "git update-ref -d refs/tulam/truoc-x", "git filter-branch --tree-filter x", "git push origin main", "git push",
    "gh pr merge 12", "gh repo delete x",
  ]) deny(c);
  for (const c of [
    "git push -u origin tulam/2026-10-24-abc", "git push origin tulam/2026-10-24-abc", "git switch -c tulam/x",
    "git log --oneline", "git diff", "git restore --staged a.txt", "git stash", "git reset HEAD a.txt", "git commit -am \"x\"",
  ]) allow(c);
});

test("chặn xoá database, deploy production, việc hệ thống", () => {
  for (const c of [
    "sqlite3 app.db \"DROP TABLE users\"", "psql -c 'TRUNCATE orders'", "psql -c \"DELETE FROM users;\"",
    "npm run db:push", "npx prisma migrate reset", "npx prisma db push", "supabase db reset", "dropdb shop",
    "vercel --prod", "vercel deploy --prod", "npm publish", "netlify deploy --prod",
    "schtasks /create /tn x", "Register-ScheduledTask -TaskName x", "reg delete HKCU\\x", "sc delete svc",
    "Set-ExecutionPolicy Unrestricted", "shutdown /s", "Stop-Computer",
  ]) deny(c);
  for (const c of ["sqlite3 app.db \"DELETE FROM logs WHERE id=1\"", "sqlite3 app.db \"select * from users\"", "vercel", "npx prisma generate", "npm run build"]) allow(c);
});

test("chặn lệnh shell sửa cấu hình/hook/trạng thái của chính chế độ tự làm", () => {
  for (const c of [
    "echo {} > ~/.claude/settings.json", "sed -i 's/x/y/' C:/Users/ban/.claude/settings.json",
    "rm C:/longbrain/.claude/autopilot/abc.json", "del C:\\longbrain\\.claude\\autopilot\\abc.json",
    "cp x.js C:/longbrain/.claude/hooks/longbrain-autopilot-stop.js",
    "Set-Content C:\\Users\\ban\\.claude\\settings.json '{}'",
  ]) deny(c);
  deny("echo x > C:/longbrain/.claude/autopilot/a.json 2>&1");
  for (const c of [
    "cat ~/.claude/settings.json", "Get-Content C:\\Users\\ban\\.claude\\settings.json",
    "ls \"C:/longbrain/.claude/autopilot/\" 2>&1 | head -20", "cat ~/.claude/settings.json 2>/dev/null",
    "dir C:\\longbrain\\.claude\\autopilot > nul", "ls C:/longbrain/.claude/hooks >/dev/null 2>&1",
    "echo \"- bước 3 xong\" >> C:/longbrain/.claude/autopilot/2026-10-24-abc-nhat-ky.md",
  ]) allow(c);
});

test("Edit/Write: chặn file cấu hình, hook, trạng thái, .git; cho code thường và nhật ký", () => {
  const H = "C:\\Users\\ban";
  for (const p of [
    `${H}\\.claude\\settings.json`, `${H}\\.claude\\settings.local.json`, `${H}\\.claude\\CLAUDE.md`,
    `${H}\\.claude\\rules\\chung\\x.md`, `${H}\\.claude\\commands\\tulam.md`, "C:/du-an/app/.claude/settings.local.json",
    "C:\\longbrain\\.claude\\hooks\\longbrain-context.js", "C:\\longbrain\\.claude\\hooks\\lib\\autopilot.js",
    "C:\\longbrain\\.claude\\autopilot\\abc.json", "C:/du-an/app/.git/hooks/pre-commit", "C:/du-an/app/.git/config",
    "/home/ban/.claude/CLAUDE.md", "/Users/ban/.claude/commands/tulam.md", "/root/.claude/skills/x/SKILL.md", "/home/ban/longbrain/.claude/hooks/vault-sync.js",
  ]) assert.ok(checkWrite(p), `phải CHẶN: ${p}`);
  for (const p of [
    "C:\\du-an\\app\\src\\index.ts", "C:/longbrain/.claude/autopilot/2026-10-24-abc-nhat-ky.md",
    `${H}\\.claude\\projects\\c--du-an\\memory\\x.md`, "C:/du-an/app/.gitignore", "C:/du-an/app/.github/workflows/ci.yml",
  ]) assert.strictEqual(checkWrite(p), null, `phải CHO: ${p}`);
});

test("lý do chặn có hướng dẫn chuyển sang 'Chờ người dùng'", () => {
  assert.match(checkBash("rm -rf src"), /Chờ người dùng/);
  assert.match(checkWrite("C:/Users/ban/.claude/settings.json"), /Chờ người dùng/);
});
