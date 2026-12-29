"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ss = require("../../.claude/hooks/lib/session-summary");

const stateDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "lb-ss-"));
const reply = (obj) => async () => ({ choices: [{ message: { content: "```json\n" + JSON.stringify(obj) + "\n```" } }] });

test("parses the model's JSON (even inside a code fence) and cleans the title", async () => {
  const r = await ss.summarizeSession("Mục tiêu: sửa hook", { request: reply({ title: "Sửa hook\n\"Longbrain\"", summary: "Đã sửa.", next_steps: ["commit"] }) });
  assert.equal(r.title, "Sửa hook Longbrain");
  assert.deepEqual(r.next_steps, ["commit"]);
});

test("readBody keeps Vietnamese intact when a character is split across network chunks", async () => {
  const { PassThrough } = require("stream");
  const res = new PassThrough();
  const reading = ss.readBody(res);
  const bytes = Buffer.from("cấu hình");
  res.write(bytes.subarray(0, 2)); // cắt giữa chữ "ấ" (3 byte)
  res.end(bytes.subarray(2));
  assert.equal(await reading, "cấu hình");
});

test("heuristicTitle drops pasted_content tags but keeps the text the user pasted", () => {
  const title = ss.heuristicTitle(['<pasted_content id="0010">Làm tiếp việc viết tài liệu</pasted_content>'], "x", "2026-11-09");
  assert.equal(title, "Làm tiếp việc viết tài liệu");
});

test("returns null when the API fails or returns junk", async () => {
  assert.equal(await ss.summarizeSession("x", { request: async () => { throw new Error("timeout"); } }), null);
  assert.equal(await ss.summarizeSession("x", { request: async () => ({ choices: [{ message: { content: "no json" } }] }) }), null);
});

test("summary is cached per session for 10 minutes (Stop fires after EVERY reply)", async () => {
  const dir = stateDir();
  let calls = 0;
  const request = async () => { calls++; return (await reply({ title: "T", summary: "S" })()); };
  await ss.summarizeSessionCached("sid-1", "text", { request, stateDir: dir });
  await ss.summarizeSessionCached("sid-1", "text", { request, stateDir: dir });
  assert.equal(calls, 1);
  await ss.summarizeSessionCached("sid-2", "text", { request, stateDir: dir });
  assert.equal(calls, 2);
});

test("heuristicTitle falls back to the first user goal, then project + date", () => {
  assert.equal(ss.heuristicTitle(["Tôi dùng hệ thống long-brain đã lâu rồi,\nbạn hãy thử xem log"], "du-an", "2026-10-07"),
    "Tôi dùng hệ thống long-brain đã lâu rồi, bạn hãy thử xem log");
  assert.equal(ss.heuristicTitle([], "WebBanHang", "2026-10-07"), "Phiên WebBanHang 2026-10-07");
  assert.ok(ss.heuristicTitle(["x".repeat(300)], "p", "d").length <= 90);
});
