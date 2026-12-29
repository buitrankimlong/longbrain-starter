"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { isFollowUp, shorten, cleanResults, loadSeen, saveSeen } = require("../../.claude/hooks/lib/inject-filter");

test("câu nối tiếp ngắn không chèn", () => {
  for (const p of ["gửi", "Bỏ lúc 16:02", "Gửi C đi", "ok làm tiếp đi", "Khoan đã"]) assert.equal(isFollowUp(p), true, p);
});

test("câu ngắn có từ khoá riêng hoặc câu dài vẫn chèn", () => {
  for (const p of ["Deploy cua-hang lên VPS", "Check log nginx và redis", "template số 2", "Đổi file docx sang pdf giúp tôi"]) {
    assert.equal(isFollowUp(p), false, p);
  }
});

test("shorten cắt ở khoảng trắng và thêm dấu …", () => {
  assert.equal(shorten("ngắn"), "ngắn");
  const s = shorten("một hai ba bốn năm sáu bảy tám chín mười", 20);
  assert.ok(s.length <= 21 && s.endsWith("…"), s);
});

test("cleanResults bỏ bài tự lưu, bỏ trùng tiêu đề, tối đa 3, bỏ bài đã chèn", () => {
  const rs = [
    { file: "2026 11 10 Admin 3482cd4b" },
    { file: "2026 12 10 Kiểm tra log server  Nginx máy A" },
    { file: "2026 12 10 Kiểm tra log server  Nginx máy B" },
    { file: "2026 12 11 Quy trình deploy bản mới" },
    { file: "2026 12 12 Đã chèn rồi" },
    { file: "2026 12 13 Bài thứ ba" },
    { file: "2026 12 14 Bài thứ tư" },
  ];
  const out = cleanResults(rs, new Set(["2026 12 12 Đã chèn rồi"])).map((r) => r.file);
  assert.deepEqual(out, ["2026 12 10 Kiểm tra log server  Nginx máy A", "2026 12 11 Quy trình deploy bản mới", "2026 12 13 Bài thứ ba"]);
});

test("loadSeen/saveSeen giữ mục đã chèn theo phiên, không có phiên thì rỗng", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zz-seen-"));
  try {
    assert.equal(loadSeen("s1", dir).na.size, 0);
    saveSeen("s1", { na: new Set(["NA-060"]), files: new Set(["x"]) }, dir);
    const got = loadSeen("s1", dir);
    assert.ok(got.na.has("NA-060") && got.files.has("x"));
    assert.equal(loadSeen("", dir).na.size, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
