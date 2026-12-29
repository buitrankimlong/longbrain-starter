#!/usr/bin/env node
/**
 * Longbrain installer (Windows / macOS / Linux)
 * Chạy: node scripts/install.js
 *
 * Việc làm (chạy lại nhiều lần vẫn an toàn, luôn backup trước khi sửa):
 *   1. npm install cho mcp-server
 *   2. Tạo .env từ .env.example (nếu chưa có)
 *   3. Chèn khối quy tắc Longbrain vào ~/.claude/CLAUDE.md (giữ nguyên nội dung cũ)
 *   4. Đăng ký hooks vào ~/.claude/settings.json
 *   5. Đăng ký MCP server "longbrain" (claude mcp add, fallback settings.json)
 *   6. Copy agents vào ~/.claude/agents (không ghi đè agent trùng tên)
 *   7. Copy lệnh /longbrain, /tulam vào ~/.claude/commands (bản cũ khác nội dung thì backup)
 *   8. Chạy smoke test
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync, spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const CLAUDE_DIR = path.join(os.homedir(), ".claude");
const SETTINGS = path.join(CLAUDE_DIR, "settings.json");
const BEGIN = "<!-- LONGBRAIN:BEGIN -->";
const END = "<!-- LONGBRAIN:END -->";
const STAMP = new Date().toISOString().replace(/[:.]/g, "-");

const toPosix = (p) => p.replace(/\\/g, "/");
const step = (n, msg) => console.log(`\n[${n}/8] ${msg}`);

function backup(file) {
  if (fs.existsSync(file)) {
    fs.copyFileSync(file, `${file}.bak-${STAMP}`);
    console.log(`    backup → ${path.basename(file)}.bak-${STAMP}`);
  }
}

function readJson(file) {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, "utf-8").trim();
  return raw ? JSON.parse(raw) : {};
}

function installDeps() {
  step(1, "npm install mcp-server...");
  execSync("npm install --no-audit --no-fund", { cwd: path.join(ROOT, "mcp-server"), stdio: "inherit", shell: true });
}

function setupEnv() {
  step(2, "Tạo .env...");
  const env = path.join(ROOT, ".env");
  if (fs.existsSync(env)) return console.log("    .env đã có — giữ nguyên");
  fs.copyFileSync(path.join(ROOT, ".env.example"), env);
  console.log("    Đã tạo .env (không có API key vẫn chạy, chỉ thiếu semantic search)");
}

function setupClaudeMd() {
  step(3, "Chèn quy tắc Longbrain vào ~/.claude/CLAUDE.md...");
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  const target = path.join(CLAUDE_DIR, "CLAUDE.md");
  const block = `${BEGIN}\n${fs.readFileSync(path.join(ROOT, "templates", "global-CLAUDE.md"), "utf-8").trim()}\n${END}`;
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf-8") : "";
  backup(target);
  const pattern = new RegExp(`${BEGIN}[\\s\\S]*?${END}`);
  const next = pattern.test(current) ? current.replace(pattern, block) : `${block}\n\n${current}`.trimEnd() + "\n";
  fs.writeFileSync(target, next, "utf-8");
  console.log(`    OK → ${target}`);
}

function hookEntry(file, { matcher, timeout = 30, async = false } = {}) {
  const command = `node "${toPosix(path.join(ROOT, ".claude", "hooks", file))}"`;
  return { ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command, timeout, ...(async ? { async } : {}) }] };
}

// Hook của Longbrain ở bất kỳ thư mục nào (bản cũ, chỗ cài cũ) → thay bằng bản này, giữ nguyên hook khác
const OUR_HOOK = /[\\/](longbrain-(context|pretool|autosave|stop-hook|autopilot-pretool|autopilot-stop)|vault-(pull|pull-start|sync))\.js/;

function withoutOurs(entries) {
  return entries
    .map((e) => ({ ...e, hooks: (e.hooks || []).filter((h) => !OUR_HOOK.test(h.command || "")) }))
    .filter((e) => e.hooks.length > 0);
}

function setupHooks() {
  step(4, "Đăng ký hooks vào ~/.claude/settings.json...");
  const settings = readJson(SETTINGS);
  backup(SETTINGS);
  const wanted = {
    // vault-pull*: tự thoát ngay khi chưa bật LONGBRAIN_SYNC
    SessionStart: [hookEntry("vault-pull-start.js")],
    UserPromptSubmit: [hookEntry("longbrain-context.js"), hookEntry("vault-pull.js", { async: true })],
    PreToolUse: [hookEntry("longbrain-pretool.js", { matcher: "Bash|Write|Edit" }), hookEntry("longbrain-autopilot-pretool.js", { timeout: 120 })],
    PostToolUse: [hookEntry("longbrain-autosave.js", { matcher: "Bash" })],
    Stop: [hookEntry("longbrain-stop-hook.js", { timeout: 120 }), hookEntry("longbrain-autopilot-stop.js", { timeout: 120 })],
  };
  const hooks = { ...(settings.hooks || {}) };
  for (const [event, entries] of Object.entries(wanted)) {
    hooks[event] = [...withoutOurs(hooks[event] || []), ...entries];
  }
  fs.writeFileSync(SETTINGS, JSON.stringify({ ...settings, hooks }, null, 2), "utf-8");
  console.log("    OK — SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop");
}

function setupMcp() {
  step(5, "Đăng ký MCP server longbrain...");
  const config = {
    type: "stdio",
    command: "node",
    args: [toPosix(path.join(ROOT, "mcp-server", "server.js"))],
    env: { AI_KNOWLEDGE_VAULT: toPosix(ROOT) },
  };
  const run = (cmd) => spawnSync(cmd, { shell: true, encoding: "utf-8" });
  run("claude mcp remove longbrain --scope user");
  const res = run(
    `claude mcp add longbrain --scope user -e "AI_KNOWLEDGE_VAULT=${config.env.AI_KNOWLEDGE_VAULT}" -- node "${config.args[0]}"`
  );
  if (res.status === 0) return console.log("    OK — qua `claude mcp add` (scope user)");

  console.log("    Không gọi được lệnh `claude` → ghi vào ~/.claude/settings.json");
  const settings = readJson(SETTINGS);
  const { type, ...server } = config;
  fs.writeFileSync(SETTINGS, JSON.stringify({ ...settings, mcpServers: { ...(settings.mcpServers || {}), longbrain: server } }, null, 2), "utf-8");
  console.log("    OK — mcpServers.longbrain");
}

function setupAgents() {
  step(6, "Copy agents vào ~/.claude/agents...");
  const src = path.join(ROOT, ".claude", "agents");
  const dst = path.join(CLAUDE_DIR, "agents");
  fs.mkdirSync(dst, { recursive: true });
  const copied = fs.readdirSync(src).filter((f) => {
    if (fs.existsSync(path.join(dst, f))) return false;
    fs.copyFileSync(path.join(src, f), path.join(dst, f));
    return true;
  });
  console.log(`    Đã copy ${copied.length} agent (bỏ qua agent đã có sẵn cùng tên)`);
}

function setupCommands() {
  step(7, "Copy lệnh /longbrain, /tulam vào ~/.claude/commands...");
  const src = path.join(ROOT, "templates", "commands");
  const dst = path.join(CLAUDE_DIR, "commands");
  fs.mkdirSync(dst, { recursive: true });
  for (const f of fs.readdirSync(src).filter((x) => x.endsWith(".md"))) {
    const text = fs.readFileSync(path.join(src, f), "utf-8").replaceAll("{{LONGBRAIN_DIR}}", toPosix(ROOT));
    const target = path.join(dst, f);
    if (fs.existsSync(target) && fs.readFileSync(target, "utf-8") !== text) backup(target);
    fs.writeFileSync(target, text, "utf-8");
    console.log(`    /${path.basename(f, ".md")}`);
  }
}

function smokeTest() {
  step(8, "Smoke test...");
  const res = spawnSync(process.execPath, [path.join(__dirname, "smoke-test.js")], { stdio: "inherit" });
  if (res.status !== 0) throw new Error("Smoke test thất bại — xem log ở trên");
}

try {
  installDeps();
  setupEnv();
  setupClaudeMd();
  setupHooks();
  setupMcp();
  setupAgents();
  setupCommands();
  smokeTest();
  console.log(`
========================================
  LONGBRAIN ĐÃ CÀI XONG
========================================
  Vault: ${path.join(ROOT, "AI Knowledge Build")}
  1. Thoát hẳn và mở lại Claude Code
  2. Gõ /mcp để kiểm tra "longbrain" đã connected
  3. Hỏi Claude: "gọi vault_stats" để xác nhận
  (Tuỳ chọn) điền LONGBRAIN_API_KEY vào ${path.join(ROOT, ".env")} để bật semantic search
`);
} catch (e) {
  console.error(`\nCÀI ĐẶT LỖI: ${e.message}`);
  process.exit(1);
}
