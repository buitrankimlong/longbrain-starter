"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseNeverAgain, buildNeverAgainBlock } = require("../../.claude/hooks/longbrain-context");

// ~40 filler items so IDF behaves like the real list (43 items): common words are common
const FILLER = Array.from({ length: 40 }, (_, i) =>
  `## [NA-${200 + i}] Lỗi hệ thống số ${i} khi làm việc\n**Sai lam**: không kiểm tra kỹ, chạy lên server\n**Phong tranh**: kiểm tra trước ${i}`).join("\n\n");

const INDEX = `# Never Again List

## [NA-001] Unicode regex khong match tieng Viet
**Sai lam**: regex
**Phong tranh**: Luon normalize NFD

## [NA-004] KHONG copy .next/ tu Windows sang Linux deploy
**Sai lam**: Build Next.js tren Windows roi copy len VPS
**Phong tranh**: Build TREN VPS

## [NA-005] Content tiếng Việt PHẢI có dấu
**Sai lam**: viet khong dau
**Phong tranh**: Viết có dấu

## [NA-032] Bảng bật RLS mà KHÔNG có policy nào
**Sai lam**: Dùng anon key đọc bảng Supabase
**Phong tranh**: Kiểm tra policy trước

${FILLER}

---
## Liên kết
[[00 Never Again]]
`;

test("parseNeverAgain extracts every item with id, title and prevention", () => {
  const items = parseNeverAgain(INDEX);
  assert.equal(items.length, 44);
  assert.deepEqual(items.slice(0, 4).map((i) => i.id), ["NA-001", "NA-004", "NA-005", "NA-032"]);
  assert.equal(items[1].prevention, "Build TREN VPS");
});

test("only relevant warnings are expanded", () => {
  const block = buildNeverAgainBlock(parseNeverAgain(INDEX), "deploy nextjs len vps windows linux");
  assert.match(block, /NA-004/);
  assert.doesNotMatch(block, /NA-005/); // không chèn mỗi tin nữa
  assert.doesNotMatch(block, /NA-032/);
  assert.match(block, /44 LOI/); // total count still announced
  assert.match(block, /list_never_again/);
});

test("matching ignores Vietnamese diacritics (NA-001)", () => {
  const block = buildNeverAgainBlock(parseNeverAgain(INDEX), "doc bang supabase bang anon key khong co policy");
  assert.match(block, /NA-032/);
});

test("vague prompts get no block at all", () => {
  for (const q of ["Vậy hệ thống có nên nâng cấp gì nữa không", "Làm hết đi", "kiểm tra xem có lỗi không"]) {
    assert.equal(buildNeverAgainBlock(parseNeverAgain(INDEX), q), "", q);
  }
});

test("items already shown this session are not repeated", () => {
  const items = parseNeverAgain(INDEX);
  const q = "deploy nextjs len vps windows linux";
  assert.equal(buildNeverAgainBlock(items, q, undefined, { exclude: new Set(["NA-004"]) }), "");
});

test("long prevention text is shortened", () => {
  const long = "x ".repeat(400);
  const idx = INDEX.replace("Build TREN VPS", long);
  const block = buildNeverAgainBlock(parseNeverAgain(idx), "deploy nextjs len vps windows linux");
  assert.ok(block.length < 700, String(block.length));
});

test("block stays small even when many items match", () => {
  const many = Array.from({ length: 40 }, (_, i) =>
    `## [NA-${100 + i}] deploy vps nginx loi ${i}\n**Sai lam**: deploy vps nginx\n**Phong tranh**: cẩn thận ${i}`).join("\n\n");
  const block = buildNeverAgainBlock(parseNeverAgain(many + "\n\n" + FILLER), "deploy vps nginx");
  assert.ok((block.match(/^! \[NA-/gm) || []).length <= 3);
});
