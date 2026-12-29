"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ap = require(path.join(__dirname, "..", "..", ".claude", "hooks", "lib", "autopilot"));

const H = 3600 * 1000;
const T0 = Date.parse("2026-10-24T22:00:00+07:00");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "autopilot-"));

test("gõ trơn MỘT chữ (tulam, tự làm, /tulam...) → bật, làm tiếp việc đang dở trong phiên", () => {
  for (const p of ["tulam", "Tulam", "TULAM", "tu-lam", "/tulam", "/tu-lam", "tự làm", "Tự Làm!", "tu lam", "autopilot", "  tulam  \n", "tự làm qua đêm", "tulam:"]) {
    const r = ap.parseActivation(p);
    assert.ok(r, `phải bật: ${JSON.stringify(p)}`);
    assert.strictEqual(r.bare, true, p);
    assert.strictEqual(r.goal, ap.CURRENT_WORK, p);
  }
});

test("'tulam: <việc>' / '/tulam <việc>' → bật với đúng việc anh giao", () => {
  for (const [p, goal] of [
    ["tulam: dọn kho bài học Longbrain", "dọn kho bài học Longbrain"],
    ["tự làm: dọn kho bài học Longbrain", "dọn kho bài học Longbrain"],
    ["Tự làm : viết test cho WebBanHang", "viết test cho WebBanHang"],
    ["TỰ LÀM QUA ĐÊM: sửa hết lỗi lint", "sửa hết lỗi lint"],
    ["autopilot: refactor server.js", "refactor server.js"],
    ["/tulam xong phần báo cáo", "xong phần báo cáo"],
    ["  tulam:\nviệc dài\nnhiều dòng", "việc dài\nnhiều dòng"],
  ]) assert.deepStrictEqual(ap.parseActivation(p), { goal, bare: false }, p);
});

test("KHÔNG bật khi chữ nằm lẫn trong câu hoặc dính chữ khác", () => {
  for (const p of ["em tự làm: được không", "anh muốn chế độ tự làm việc", "tự làm việc này đi", "tulam đi em", "tulamx", "mytulam", "bật tulam", "", null, undefined]) {
    assert.strictEqual(ap.parseActivation(p), null, JSON.stringify(p));
  }
});

test("tắt khi anh nhắn 'dừng tự làm', 'tắt tự làm', 'tulam off'", () => {
  for (const p of ["dừng tự làm", "Tắt tự làm.", "dung tu lam", "/tulam off", "tulam off", "/tu-lam off"]) {
    assert.ok(ap.isDeactivation(p), p);
    assert.strictEqual(ap.parseActivation(p), null, p);
  }
  for (const p of ["tự làm: dừng server", "không dừng tự làm nhé", "dừng"]) assert.strictEqual(ap.isDeactivation(p), false, p);
});

test("trạng thái ghi/đọc/xoá theo phiên, phiên khác không thấy, id lạ không thoát khỏi thư mục", () => {
  const dir = tmp();
  assert.strictEqual(ap.readState(dir, "s1"), null);
  ap.writeState(dir, "s1", ap.newState("việc A", T0));
  assert.strictEqual(ap.readState(dir, "s1").goal, "việc A");
  assert.strictEqual(ap.readState(dir, "s2"), null);
  ap.writeState(dir, "../../evil", ap.newState("x", T0));
  assert.ok(fs.readdirSync(dir).every(f => !f.includes("..")));
  assert.ok(!fs.existsSync(path.join(dir, "..", "..", "evil.json")));
  ap.clearState(dir, "s1");
  assert.strictEqual(ap.readState(dir, "s1"), null);
});

test("file trạng thái hỏng → coi như không bật, không ném lỗi", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "s1.json"), "{hỏng");
  assert.strictEqual(ap.readState(dir, "s1"), null);
});

test("chưa có dấu xong → chặn dừng, bắt làm tiếp, đếm lượt", () => {
  const s = ap.newState("việc A", T0);
  const d = ap.decideStop(s, "Em đã làm xong bước 2, giờ em dừng ở đây.", T0 + H);
  assert.strictEqual(d.block, true);
  assert.match(d.reason, /\[TỰ-LÀM\]/);
  assert.match(d.reason, /việc A/);
  assert.strictEqual(d.state.continuations, 1);
  assert.strictEqual(s.continuations, 0, "không được sửa state cũ");
});

test("có dấu [TỰ-LÀM-XONG] hoặc [TỰ-LÀM-DỪNG] → cho dừng và tắt chế độ", () => {
  const s = ap.newState("việc A", T0);
  for (const msg of ["Báo cáo...\n[TỰ-LÀM-XONG]", "Phần còn lại cần anh nạp tiền.\n[TỰ-LÀM-DỪNG: cần anh nạp tiền]"]) {
    const d = ap.decideStop(s, msg, T0 + H);
    assert.strictEqual(d.block, false, msg);
    assert.strictEqual(d.state, null);
  }
});

test("hết giờ hoặc hết số lượt → chặn ĐÚNG MỘT lần nữa để viết báo cáo, lần sau cho dừng", () => {
  const s = ap.newState("việc A", T0, { maxHours: 8, maxContinuations: 5 });
  const late = ap.decideStop(s, "đang làm", T0 + 9 * H);
  assert.strictEqual(late.block, true);
  assert.match(late.reason, /hết giờ/i);
  assert.match(late.reason, /báo cáo/);
  assert.strictEqual(late.state.finalizing, true);
  const after = ap.decideStop(late.state, "báo cáo đây", T0 + 9.1 * H);
  assert.strictEqual(after.block, false);
  assert.strictEqual(after.state, null);
  const many = ap.decideStop({ ...s, continuations: 5 }, "đang làm", T0 + H);
  assert.strictEqual(many.block, true);
  assert.match(many.reason, /lượt/i);
});

test("dừng liên tiếp nhiều lần mà không gọi tool nào → coi là kẹt, bắt viết báo cáo", () => {
  let s = ap.newState("việc A", T0);
  s = ap.recordToolCall(s); // lượt đầu có làm việc
  for (let i = 0; i <= ap.MAX_IDLE_STOPS; i++) {
    const d = ap.decideStop(s, "em chờ", T0 + H);
    assert.strictEqual(d.block, true, `lượt ${i}`);
    assert.ok(!d.state.finalizing, `lượt ${i} chưa phải kết thúc`);
    s = d.state;
  }
  const busy = ap.decideStop(ap.recordToolCall(ap.recordToolCall(s)), "em làm tiếp", T0 + H);
  assert.strictEqual(busy.block, true, "có gọi tool thì đếm kẹt về 0");
  assert.strictEqual(busy.state.idleStops, 0);
  const stuck = ap.decideStop(s, "em chờ", T0 + H);
  assert.strictEqual(stuck.block, true);
  assert.match(stuck.reason, /kẹt/i);
  assert.strictEqual(stuck.state.finalizing, true);
});

test("recordToolCall tăng bộ đếm, không sửa state cũ", () => {
  const s = ap.newState("việc A", T0);
  const n = ap.recordToolCall(ap.recordToolCall(s));
  assert.strictEqual(n.toolCalls, 2);
  assert.strictEqual(s.toolCalls, 0);
});

test("stop hook lưu auto-learning chỉ hoãn khi đang tự làm giữa chừng", () => {
  const s = ap.newState("việc A", T0);
  assert.strictEqual(ap.isMidAutopilot(null, "x"), false, "không tự làm → lưu bình thường");
  assert.strictEqual(ap.isMidAutopilot(s, "đang làm bước 2"), true);
  assert.strictEqual(ap.isMidAutopilot(s, "báo cáo\n[TỰ-LÀM-XONG]"), false, "lần dừng cuối → lưu");
  assert.strictEqual(ap.isMidAutopilot({ ...s, finalizing: true }, "x"), false);
});

test("khối chỉ thị bật chế độ có đủ luật chính, có dấu tiếng Việt", () => {
  const b = ap.buildActivationBlock("việc A", "C:/x/nhat-ky.md", ap.newState("việc A", T0));
  assert.ok(b.startsWith("[TỰ-LÀM]"));
  for (const s of ["việc A", "C:/x/nhat-ky.md", "[TỰ-LÀM-XONG]", "[TỰ-LÀM-DỪNG", "KHÔNG hỏi", "tiền", "người thật", "kiểm chứng"]) assert.ok(b.includes(s), s);
});

test("handlePrompt: gõ tulam → ghi trạng thái + trả khối chỉ thị; tin thường → null; tắt → xoá", () => {
  const dir = tmp();
  assert.strictEqual(ap.handlePrompt("sửa giúp anh lỗi này", "s1", "auto", T0, dir), null);
  assert.strictEqual(ap.readState(dir, "s1"), null);

  const on = ap.handlePrompt("tulam", "s1", "auto", T0, dir);
  assert.ok(on.startsWith("[TỰ-LÀM]"), "chế độ auto thì không cảnh báo");
  const st = ap.readState(dir, "s1");
  assert.strictEqual(st.goal, ap.CURRENT_WORK);
  assert.match(st.logFile, /nhat-ky\.md$/);

  const again = ap.handlePrompt("tulam: việc B", "s1", "auto", T0 + H, dir);
  assert.match(again, /việc B/);
  assert.strictEqual(ap.readState(dir, "s1").startedAt, T0, "bật lại giữ giờ bắt đầu và nhật ký cũ");

  const off = ap.handlePrompt("dừng tự làm", "s1", "auto", T0 + H, dir);
  assert.match(off, /TẮT/);
  assert.strictEqual(ap.readState(dir, "s1"), null);
  assert.match(ap.handlePrompt("tulam off", "s1", "auto", T0, dir), /không bật/);
});

test("phiên không ở chế độ auto → khối bật có cảnh báo chuyển chế độ quyền", () => {
  const dir = tmp();
  for (const mode of ["default", "acceptEdits", "plan"]) {
    assert.match(ap.handlePrompt("tulam", `s-${mode}`, mode, T0, dir), /CHẾ ĐỘ QUYỀN/, mode);
  }
  for (const mode of ["auto", "bypassPermissions", undefined]) {
    assert.ok(!/CHẾ ĐỘ QUYỀN/.test(ap.handlePrompt("tulam", `t-${mode}`, mode, T0, dir)), String(mode));
  }
});

test("chặn công cụ hỏi anh khi đang tự làm, kèm hướng dẫn tự quyết", () => {
  const out = ap.denyAskOutput("AskUserQuestion");
  assert.strictEqual(out.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.strictEqual(out.hookSpecificOutput.permissionDecision, "deny");
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /tự quyết/);
});
