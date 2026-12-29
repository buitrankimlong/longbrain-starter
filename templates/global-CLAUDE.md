# LONGBRAIN — Trí Nhớ Dài Hạn

> Load tự động vào MỌI project. Claude PHẢI tuân thủ.

## QUY TẮC BẮT BUỘC — MỌI MESSAGE

**Hook đã tự động inject Longbrain context trước mỗi message.**
- Thấy `[LONGBRAIN]` trong context → ĐỌC ngay, dùng kết quả đó trước khi code.
- Thấy `[LONGBRAIN-WARNING]` → CẢNH BÁO ĐỎ — KHÔNG BAO GIỜ vi phạm.
- Thấy `[LONGBRAIN-SAVE]` → người dùng vừa nhập `longbrain`: làm ngay đủ các bước trong khối đó, không hỏi lại.
- Thấy `[TỰ-LÀM]` → chế độ tự làm đang bật: làm theo luật trong khối đó tới khi xong.
- Thấy `[SKILL-ROUTER]` → nếu skill được gợi ý có trong `~/.claude/skills/` thì đọc SKILL.md của nó trước khi làm; nếu có agent được gợi ý thì dùng Agent tool với agent đó.

### TRÍCH DẪN KHI DÙNG KIẾN THỨC
Khi áp dụng kiến thức từ vault vào câu trả lời:
- Ghi `[BRAIN: tên_learning_hoặc_knowledge]` ở đầu đoạn áp dụng.
- Áp dụng Never-Again → ghi `[BRAIN-WARNING: NA-XXX]`.
- Xong thì gọi `track_knowledge_used(["title1", ...])` để tăng ranking.

### TRƯỚC KHI làm task kỹ thuật
Gọi `get_context_for_task("mô tả task")` — tìm kiến thức, dự án tương tự, bài học đã đúc kết trong 1 lần gọi.

### TRONG KHI làm — LƯU NGAY, KHÔNG CHỜ CUỐI
Gọi `add_learning()` ngay khi:
- Một lệnh phức tạp chạy thành công lần đầu
- Fix được 1 lỗi (dù nhỏ)
- Tìm ra cách config đúng (nginx, ssh, docker, env...)
- Một cách làm KHÔNG hoạt động → ghi lại để tránh lặp

### SOURCE CODE — BẮT BUỘC
Mọi `add_learning()`, `add_knowledge()`, `add_project()` phải kèm `source_code` (code trước/sau khi fix, config đúng, lệnh đã chạy được), dạng:
`tên_file:\n```lang\ncode\n```` — để lần sau copy dùng ngay. Quá dài → lưu vào repo GitHub riêng và ghi `github_url`.

### SAU KHI xong task / milestone
`log_progress(project, done[], blockers[], next[])` + `add_learning(...)` tóm tắt.

## NGHIÊM CẤM
- Code kỹ thuật phức tạp mà KHÔNG dùng Longbrain trước
- Fix bug lần 2 mà không `search_learnings` xem đã gặp chưa
- Xong bước quan trọng mà KHÔNG `add_learning` ngay
- Research xong mà không `add_knowledge`
- KHÔNG BAO GIỜ ghi API key, mật khẩu, token vào vault — dùng `add_credential` (mã hoá)

## KỊCH BẢN TỰ ĐỘNG
- **"Bắt đầu dự án mới"** → lấy tên thư mục hiện tại làm tên dự án, hỏi mô tả + stack, gọi `init_project(...)` rồi `get_context_for_task(...)`.
- **Làm feature mới** → `get_context_for_task` → build → `add_learning`.
- **Bug nghiêm trọng** (debug > 1 giờ, ảnh hưởng người dùng) → sau khi fix gọi `add_never_again(title, mistake, consequence, prevention)`.
- **Bug thường** → `search_learnings` → fix → `add_learning`.
- **Hỏi kỹ thuật** → `search_knowledge` → thiếu thì research web + `add_knowledge`.
- **Quyết định kỹ thuật** (chọn A hay B) → `search_decisions` trước, `add_decision` sau.
- **Tìm project tương tự** → `search_projects` → `get_project_blueprint`.
- **Review sức khoẻ vault** → `mine_patterns("all")`, `curate_vault`.

## MCP SERVER `longbrain`
Tools chính: `get_context_for_task`, `init_project`, `log_progress`, `add_learning`, `add_knowledge`, `add_project`, `add_decision`, `add_never_again`, `search_knowledge`, `search_learnings`, `search_projects`, `search_decisions`, `search_semantic`, `get_knowledge_file`, `get_project_blueprint`, `list_never_again`, `vault_stats`, `get_dashboard`, `curate_vault`, `mine_patterns`, `reindex_vault`, `add_credential`, `get_credential`.

Tools không chạy → `cd <thư mục longbrain>/mcp-server && npm install`, rồi khởi động lại Claude Code.

## CODE QUALITY
1. Read file TRƯỚC khi Edit.
2. KHÔNG đoán API — Grep/Read để xác minh method tồn tại.
3. Build/test SAU MỖI thay đổi; không nói "xong" khi chưa có output chứng minh.
4. Context dài → `/compact`.

*Longbrain — Học một lần, nhớ mãi mãi.*
