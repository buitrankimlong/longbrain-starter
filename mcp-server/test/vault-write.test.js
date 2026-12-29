"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { writeVault } = require("../vault-write");

test("writeVault che khoá trước khi ghi file vault", () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vault-")), "bai-hoc.md");
  const key = "sk-FAKEtestKEY0123456789abcdefGHIJ";
  writeVault(f, `## Source Code\nOPENAI_API_KEY=${key}\n`);
  const out = fs.readFileSync(f, "utf8");
  assert.ok(!out.includes(key));
  assert.match(out, /OPENAI_API_KEY=sk-…\[ĐÃ CHE\]/);
});

test("server.js không còn ghi vault trực tiếp bằng fs.writeFileSync", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.equal((src.match(/fs\.writeFileSync\(/g) || []).length, 0);
});
