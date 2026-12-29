"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { findMissingHooks, findBrokenHooks, vaultBranch, hookWarning } = require("../hook-health");

function writeSettings(obj) {
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lb-hooks-")), "settings.json");
  fs.writeFileSync(p, JSON.stringify(obj));
  return p;
}

function fakeRepo(head = "ref: refs/heads/main\n") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-repo-"));
  fs.mkdirSync(path.join(dir, ".git"));
  fs.writeFileSync(path.join(dir, ".git", "HEAD"), head);
  return dir;
}

const HOOKS = path.join(__dirname, "..", "..", ".claude", "hooks");
const cmd = (file) => ({ hooks: [{ type: "command", command: `node "${path.join(HOOKS, file)}"` }] });

test("reports every Longbrain hook missing when only other tools' hooks exist", () => {
  const p = writeSettings({ hooks: { Stop: [{ hooks: [{ type: "command", command: "node pixel.js" }] }] } });
  assert.deepEqual(findMissingHooks(p).map((m) => m.event).sort(), ["PostToolUse", "PreToolUse", "Stop", "UserPromptSubmit"]);
});

test("reports nothing when all hooks are registered on the right events", () => {
  const p = writeSettings({ hooks: {
    UserPromptSubmit: [cmd("longbrain-context.js")],
    PreToolUse: [cmd("longbrain-pretool.js")],
    PostToolUse: [cmd("longbrain-autosave.js")],
    Stop: [cmd("longbrain-stop-hook.js")],
  } });
  assert.deepEqual(findMissingHooks(p), []);
  assert.equal(hookWarning(p, { repo: fakeRepo() }), "");
});

test("flags a Longbrain hook whose path holds a control character from a bad JSON escape (\\r)", () => {
  const p = writeSettings({ hooks: { SessionStart: [{ hooks: [{ type: "command", command: 'node "C:\\longbrain\\.claude\\hooks\vault-pull.js"' }] }] } });
  const broken = findBrokenHooks(p);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].event, "SessionStart");
  assert.match(broken[0].reason, /ký tự điều khiển/);
  assert.match(hookWarning(p, { repo: fakeRepo() }), /LONGBRAIN-WARNING.*ký tự điều khiển/s);
});

test("flags a Longbrain hook pointing at a file that does not exist, ignores other tools' hooks", () => {
  const p = writeSettings({ hooks: { Stop: [
    { hooks: [{ type: "command", command: 'node "C:\\longbrain\\.claude\\hooks\\longbrain-khong-ton-tai.js"' }] },
    { hooks: [{ type: "command", command: 'node "C:\\Users\\x\\.pixel-agents\\hooks\\khong-ton-tai.js"' }] },
  ] } });
  const broken = findBrokenHooks(p);
  assert.equal(broken.length, 1);
  assert.match(broken[0].reason, /không tồn tại/);
});

test("vaultBranch reads the checked-out branch; a tulam branch raises a warning so the two machines cannot split silently", () => {
  assert.equal(vaultBranch(fakeRepo()), "main");
  assert.equal(vaultBranch(fakeRepo("ref: refs/heads/tulam/2026-11-04-abc\n")), "tulam/2026-11-04-abc");
  const p = writeSettings({ hooks: {} });
  assert.match(hookWarning(p, { repo: fakeRepo("ref: refs/heads/tulam/x\n") }), /nhánh tulam\/x/);
  assert.doesNotMatch(hookWarning(p, { repo: fakeRepo() }), /nhánh/);
});

test("a hook registered on the wrong event counts as missing", () => {
  const p = writeSettings({ hooks: { Stop: [cmd("longbrain-context.js")] } });
  assert.ok(findMissingHooks(p).some((m) => m.file === "longbrain-context.js"));
});

test("unreadable settings produce a warning instead of throwing", () => {
  assert.match(hookWarning(path.join(os.tmpdir(), "does-not-exist-settings.json")), /LONGBRAIN-WARNING/);
});
