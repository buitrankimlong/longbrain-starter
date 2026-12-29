"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cpLib = require("../../.claude/hooks/lib/checkpoint");

function dirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lb-cp-"));
  return { checkpointDir: path.join(root, "cp"), stateDir: path.join(root, "state") };
}

const PROJECT = "C:\\du-an\\WebBanHang";
const base = (over = {}) => ({
  session_id: "aaaa1111-old", cwd: PROJECT, project: "WebBanHang", timestamp: new Date().toISOString(),
  what_was_done: ["Dựng trang duyệt ảnh"], summary: "Xong trang duyệt ảnh, còn phân quyền.",
  next_steps: ["Thêm RLS cho bảng comments"], files_modified: ["C:\\du-an\\WebBanHang\\src\\a.ts", "C:\\Users\\x\\AppData\\Local\\Temp\\claude\\s\\scratchpad\\t.js"],
  ...over,
});

test("generic roots are recognised", () => {
  for (const p of ["C:\\", "C:\\Projects", "c:\\projects", os.homedir(), "C:\\viec\\Projects"]) {
    assert.equal(cpLib.isGenericRoot(p), true, p);
  }
  assert.equal(cpLib.isGenericRoot(PROJECT), false);
});

test("checkpoint keys use the full path, so same-named folders do not collide", () => {
  assert.notEqual(cpLib.checkpointKey("C:\\du-an\\app"), cpLib.checkpointKey("C:\\viec\\app"));
});

test("shows the previous session's checkpoint once, on the first prompt of a new session", () => {
  const d = dirs();
  cpLib.saveCheckpoint(PROJECT, base(), d);
  const first = cpLib.checkpointBlockFor({ cwd: PROJECT, sessionId: "bbbb2222-new", ...d });
  assert.match(first, /LONGBRAIN-CHECKPOINT/);
  assert.match(first, /Thêm RLS/);
  assert.doesNotMatch(first, /scratchpad/, "scratchpad files are noise");
  assert.equal(cpLib.checkpointBlockFor({ cwd: PROJECT, sessionId: "bbbb2222-new", ...d }), "", "only once per session");
});

test("never shows a checkpoint written by the current session", () => {
  const d = dirs();
  cpLib.saveCheckpoint(PROJECT, base({ session_id: "same-session" }), d);
  assert.equal(cpLib.checkpointBlockFor({ cwd: PROJECT, sessionId: "same-session", ...d }), "");
});

test("never shows checkpoints in a shared root folder", () => {
  const d = dirs();
  cpLib.saveCheckpoint("C:\\Projects", base({ cwd: "C:\\Projects" }), d);
  assert.equal(cpLib.checkpointBlockFor({ cwd: "C:\\Projects", sessionId: "new", ...d }), "");
});

test("ignores checkpoints older than 7 days", () => {
  const d = dirs();
  cpLib.saveCheckpoint(PROJECT, base({ timestamp: new Date(Date.now() - 8 * 86400000).toISOString() }), d);
  assert.equal(cpLib.checkpointBlockFor({ cwd: PROJECT, sessionId: "new", ...d }), "");
});
