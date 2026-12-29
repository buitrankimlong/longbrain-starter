"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { isSaveCommand, buildSaveBlock } = require(path.join(__dirname, "..", "..", ".claude", "hooks", "lib", "save-command"));

test("kích hoạt khi nhập ĐÚNG longbrain hoặc long-brain, mọi kiểu hoa thường, có khoảng trắng hay dấu chấm cuối", () => {
  for (const p of ["longbrain", "Longbrain", "LONGBRAIN", "long-brain", "Long-Brain", "  longbrain  ", "longbrain.", "long-brain!", "longbrain\n"]) {
    assert.ok(isSaveCommand(p), `phải kích hoạt: ${JSON.stringify(p)}`);
  }
});

test("KHÔNG kích hoạt khi từ khoá nằm trong câu, dù câu ngắn hay là câu lưu", () => {
  for (const p of [
    "lưu longbrain",
    "longbrain hết chưa",
    "ok longbrain",
    "xong rồi, long-brain nhé",
    "Rồi bây giờ hãy kiểm tra log và hệ thống long-brain xem 2 bữa nay nó có hoạt động tốt không",
    "tôi đang gặp 1 vấn đề khi dùng long-brain đó là sau khi làm việc xong",
    "longbrain là gì",
  ]) assert.strictEqual(isSaveCommand(p), false, `không được kích hoạt: ${p}`);
});

test("KHÔNG kích hoạt với slash command, từ dính, cách viết khác, rỗng", () => {
  for (const p of ["/longbrain", "longbrainx", "mylongbrain", "long brain", "long_brain", "long--brain", "", null, undefined]) {
    assert.strictEqual(isSaveCommand(p), false, `không được kích hoạt: ${JSON.stringify(p)}`);
  }
});

test("khối chỉ thị có đủ 6 bước, đường dẫn theo nơi cài, và có dấu tiếng Việt", () => {
  const b = buildSaveBlock();
  assert.ok(b.startsWith("[LONGBRAIN-SAVE]"));
  for (const step of ["1. RÀ PHIÊN", "2. ĐỐI CHIẾU", "3. LƯU", "4. KIỂM CHỨNG", "5. ĐẨY GITHUB", "6. BÁO CÁO"]) assert.ok(b.includes(step), step);
  const root = path.resolve(__dirname, "..", "..").replace(/\\/g, "/");
  assert.ok(b.includes(`"${root}/.claude/hooks/vault-sync.js" --force`), "bước đẩy phải chạy vault-sync ở đúng nơi cài");
  for (const s of ["source_code", "init_project → add_project → log_progress", "< 500 byte", "✅", "đồng bộ đang TẮT"]) assert.ok(b.includes(s), s);
  assert.ok(/[ăâêôơưđàáảãạ]/i.test(b), "phải có dấu");
});
