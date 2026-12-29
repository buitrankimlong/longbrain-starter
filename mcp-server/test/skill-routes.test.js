"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { matchSkillRoutes, hasWholeWord } = require(path.join(__dirname, "..", "..", ".claude", "hooks", "longbrain-context"));

const skillsOf = (p) => matchSkillRoutes(p).map((m) => m.skill || m.agent);

test("hasWholeWord khớp nguyên từ, không khớp chuỗi con", () => {
  assert.ok(hasWholeWord("xem gia cua model", "gia"));
  assert.ok(!hasWholeWord("giai thich cho toi", "gia"));
  assert.ok(!hasWholeWord("chay tren vps", "re"));
  assert.ok(!hasWholeWord("npm run build", "ui"));
  assert.ok(hasWholeWord("sua ui trang chu", "ui"));
  assert.ok(hasWholeWord("chi  phi token", "chi phi"), "nhiều khoảng trắng vẫn khớp");
  assert.ok(hasWholeWord("dung next.js di", "next.js"), "dấu chấm trong từ khoá được escape");
});

test("câu không nói về chi phí thì KHÔNG gợi ý cost-aware-llm-pipeline", () => {
  for (const p of [
    "giải thích cho tôi cách hook hoạt động",
    "giao việc này cho agent khác",
    "kiểm tra hệ thống giám sát trên vps",
    "chạy lại script backtest trên dữ liệu mới",
    "Rồi bây giờ hãy kiểm tra log và hệ thống long-brain xem 2 bữa nay nó có hoạt động tốt không",
  ]) assert.ok(!skillsOf(p).includes("cost-aware-llm-pipeline"), `không được gợi ý cost cho: ${p}`);
});

test("câu thật sự về chi phí / token vẫn được gợi ý", () => {
  assert.ok(skillsOf("tối ưu chi phí token cho pipeline viết bài").includes("cost-aware-llm-pipeline"));
  assert.ok(skillsOf("model này giá bao nhiêu, có rẻ hơn gpt-4.1-mini không").includes("cost-aware-llm-pipeline"));
});

test("các route khác vẫn khớp như cũ", () => {
  assert.ok(skillsOf("deploy lên vps bằng docker rồi reload nginx").includes("deployment-patterns"));
  assert.ok(skillsOf("viết test tdd cho module này").includes("tdd-workflow"));
  assert.ok(skillsOf("cào dữ liệu bằng playwright").includes("data-scraper-agent"));
  assert.deepStrictEqual(skillsOf("hôm nay trời đẹp"), []);
});
