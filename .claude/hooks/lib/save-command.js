"use strict";
/**
 * Longbrain — từ khoá "longbrain".
 * Người dùng nhập ĐÚNG "longbrain" hoặc "long-brain" (không phân biệt hoa thường, cho phép khoảng trắng /
 * dấu chấm, chấm than ở cuối) → hook chèn [LONGBRAIN-SAVE]: Claude rà cả phiên và lưu hết ngay.
 * Chữ "longbrain" nằm TRONG một câu thì KHÔNG tính. Muốn vừa lưu vừa nói thêm thì nhắn riêng một tin.
 */
const { ROOT, VAULT_DIR } = require("../../../mcp-server/config");

const EXACT = /^\s*long-?brain\s*[.!]*\s*$/i;
const posix = (p) => p.replace(/\\/g, "/");

function isSaveCommand(prompt) {
  return EXACT.test(String(prompt || ""));
}

function buildSaveBlock() {
  const vault = posix(VAULT_DIR);
  return [
    "[LONGBRAIN-SAVE] Người dùng nhập đúng từ khoá \"longbrain\" → LƯU TOÀN BỘ PHIÊN NGAY. Không hỏi lại, không làm việc khác trước, không nói \"để tôi lưu\" rồi dừng.",
    "",
    "Quy trình bắt buộc, đúng thứ tự:",
    "1. RÀ PHIÊN (từ đầu phiên, hoặc từ lần \"longbrain\" trước): (a) lỗi đã fix; (b) lệnh/config/cách làm chạy được lần đầu; (c) cách đã thử nhưng thất bại; (d) quyết định kỹ thuật A thay vì B; (e) kiến thức research được; (f) dự án/tính năng đã build; (g) lỗi nghiêm trọng (mất >1h hoặc ảnh hưởng người dùng).",
    "2. ĐỐI CHIẾU: mục nào trong phiên đã gọi add_learning/add_knowledge/add_decision/add_project/log_progress rồi → ghi \"đã có từ trước\", không lưu lại. Không chắc → search_learnings(tiêu đề) trước khi thêm, tránh trùng.",
    "3. LƯU từng mục còn lại bằng đúng tool: (a)(b)(c) add_learning, BẮT BUỘC source_code (code trước/sau, lệnh, config đã chạy); (d) add_decision; (e) add_knowledge; (f) init_project → add_project → log_progress (init TRƯỚC, nếu không init sẽ đè file add_project); (g) add_never_again.",
    `4. KIỂM CHỨNG bằng Bash, không tin câu "Da luu": ls -t "${vault}/32-LEARNINGS" | head -5 rồi wc -c từng file vừa ghi (thêm 30-PROJECTS, 35-DECISIONS nếu có ghi). Với dự án: wc -c cả 30-PROJECTS/<tên>.md VÀ <tên>/progress.md, architecture.md, resources.md. File không thấy, < 500 byte, hoặc chỉ là khung mẫu → điền/lưu lại rồi kiểm lần nữa.`,
    `5. ĐẨY GITHUB: chạy Bash node "${posix(ROOT)}/.claude/hooks/vault-sync.js" --force và chép NGUYÊN các dòng 📤 ✅/❌ nó in. "đồng bộ đang TẮT" là bình thường, không phải lỗi. "CHƯA ĐẨY" hoặc ❌ → báo người dùng nguyên văn lý do; không tự đổi remote, không đẩy bằng lệnh khác.`,
    "6. BÁO CÁO: bảng 3 cột Mục | Tool | Trạng thái (đã lưu mới / đã có từ trước / không đáng lưu). Kết bằng ĐÚNG MỘT dòng, chỉ viết sau khi bước 4–5 xong: 📚 Longbrain: ĐÃ LƯU XONG, N mục mới, M đã có từ trước (thêm \"đã đẩy GitHub\" chỉ khi có dòng ✅). Không có gì mới → 📚 Longbrain: phiên này không có bài học mới. KHÔNG bịa mục đã lưu.",
    "",
    "KHÔNG lưu: câu hỏi vặt, tra cứu không ra kết quả mới, bí mật (token, mật khẩu, API key → dùng add_credential nếu cần).",
    "",
  ].join("\n");
}

module.exports = { isSaveCommand, buildSaveBlock, EXACT };
