# Cài Longbrain bằng AI — copy & dán

Mở **Claude Code** (terminal, VS Code hoặc app desktop), ở thư mục nào cũng được, rồi dán nguyên khối dưới đây vào. AI sẽ tự kiểm tra máy, tải về, cài đặt và kiểm tra giúp bạn — bạn chỉ cần bấm "Allow" khi nó hỏi quyền.

> Repo đang để private: trước khi dán, hãy chấp nhận lời mời vào repo trong email GitHub (hoặc tại https://github.com/notifications).

---

```text
Hãy cài đặt hệ thống Longbrain (bộ nhớ dài hạn cho Claude Code) lên máy tôi, tự làm từ đầu đến cuối, chỉ hỏi tôi khi thật sự cần.

Repo: https://github.com/buitrankimlong/longbrain-starter (private — tôi đã được mời)

Các bước:
1. Kiểm tra máy có: git, Node.js >= 18 (`node -v`), và lệnh `claude`. Thiếu cái nào thì hướng dẫn tôi cài (hoặc tự cài nếu làm được bằng winget/brew/apt), rồi kiểm tra lại.
2. Clone repo về một thư mục cố định, không bị xoá, đường dẫn KHÔNG có dấu tiếng Việt:
   - Windows: C:\longbrain
   - macOS/Linux: ~/longbrain
   Nếu clone báo không có quyền: kiểm tra `gh auth status`; nếu chưa đăng nhập thì chạy `gh auth login` (hoặc nhắc tôi chấp nhận lời mời repo trên GitHub), rồi thử lại.
   Nếu thư mục đã tồn tại và là repo này → `git pull` thay vì clone.
3. Đọc README.md của repo để hiểu hệ thống.
4. Chạy bộ cài: `node scripts/install.js` trong thư mục repo. Bộ cài sẽ backup rồi tự cấu hình ~/.claude/CLAUDE.md, hooks trong ~/.claude/settings.json, MCP server "longbrain", agents, và chạy smoke test. Nó không xoá cấu hình cũ của tôi.
   Nếu có lỗi: đọc log, sửa nguyên nhân (ví dụ npm install lỗi do thiếu build tools của better-sqlite3), rồi chạy lại cho tới khi thấy "SMOKE TEST PASSED".
5. Hỏi tôi có API key OpenAI (hoặc nhà cung cấp OpenAI-compatible) không:
   - Có → ghi vào file .env của repo: LONGBRAIN_API_KEY=... (và LONGBRAIN_API_HOST nếu không phải OpenAI). KHÔNG in key ra màn hình, không ghi key vào chỗ nào khác.
   - Không → bỏ qua, hệ thống vẫn chạy với keyword search.
6. Cài Obsidian để tôi xem bộ não dạng sơ đồ: chạy `node scripts/setup-obsidian.js` trong thư mục repo. Script tự cài Obsidian (winget / brew / flatpak), đăng ký thư mục "AI Knowledge Build" làm vault, tô màu Graph view và mở Obsidian lên.
   - Nếu báo "Obsidian đang mở" → nhắc tôi đóng hẳn Obsidian rồi chạy lại.
   - Nếu không tự cài được → đưa tôi link https://obsidian.md/download, chờ tôi cài xong rồi chạy lại script.
7. Báo tôi kết quả từng bước, rồi dặn tôi: thoát hẳn Claude Code và mở lại, gõ /mcp xem "longbrain" đã connected, sau đó hỏi "gọi vault_stats" để xác nhận. Trong Obsidian bấm Ctrl/Cmd + G để xem Graph.
```

---

## Sau khi cài xong

Thử nói với Claude:

- `gọi vault_stats` → xem vault đã kết nối
- `Bắt đầu dự án mới` → Claude tự tạo hồ sơ dự án trong vault
- Làm việc bình thường — Claude tự tra cứu bài học cũ trước mỗi tin nhắn và tự lưu bài học mới khi fix được lỗi.

Vault (bộ não) của bạn nằm ở `<thư mục repo>/AI Knowledge Build/` và đã mở sẵn trong Obsidian. Càng dùng Claude nhiều, Graph view càng dày: đỏ = Never Again, xanh lá = bài học, xanh dương = dự án, cam = quyết định, vàng = ý tưởng.
