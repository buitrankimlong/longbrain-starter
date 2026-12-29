# Longbrain — Bộ não thứ 2 cho Claude Code

> Claude nhớ mọi thứ bạn đã học, đã build, đã fix — xuyên suốt mọi project.

**Cài nhanh nhất:** mở [INSTALL-PROMPT.md](INSTALL-PROMPT.md), copy prompt và dán vào Claude Code. AI tự cài cho bạn.

---

## Longbrain giải quyết gì?

| Không có Longbrain | Có Longbrain |
|---|---|
| Mỗi project mới phải giải thích lại từ đầu | Claude tự tìm dự án tương tự đã làm và dùng làm mẫu |
| Bug đã fix rồi vẫn gặp lại ở project khác | Trước mỗi tin nhắn, hook tự tìm bài học cũ liên quan |
| Research xong không có chỗ lưu | Kiến thức lưu thành Markdown có cấu trúc, tìm lại được |
| Lỗi nghiêm trọng lặp lại | Danh sách **Never Again** được nhắc ở mọi phiên |

## Thành phần

```
longbrain/
├── mcp-server/            MCP server Node.js (31 tools) + SQLite (FTS5 + sqlite-vec)
├── .claude/hooks/         Hooks tự động
│   ├── longbrain-context.js    UserPromptSubmit: tìm kiến thức liên quan, inject Never Again, gợi ý skill/agent
│   ├── longbrain-pretool.js    PreToolUse: chặn/cảnh báo lệnh nguy hiểm (rm -rf /, reset --hard...)
│   ├── longbrain-autosave.js   PostToolUse: tự lưu lệnh Bash phức tạp chạy thành công
│   ├── longbrain-stop-hook.js  Stop: đọc transcript, đúc kết bài học của phiên
│   ├── longbrain-autopilot-*.js  Chế độ tự làm (/tulam): làm tiếp tới khi xong, chặn lệnh nguy hiểm
│   └── vault-*.js              Đồng bộ vault qua repo GitHub riêng tư (tắt mặc định)
├── .claude/agents/        15 agents (planner, code reviewers, deep-researcher, retrospective...)
├── AI Knowledge Build/    VAULT — bộ não của bạn (ban đầu trống)
│   ├── 00-NEVER-AGAIN/    Lỗi nghiêm trọng, cảnh báo đỏ vĩnh viễn
│   ├── 01..20-*/          Kiến thức theo chủ đề
│   ├── 30-PROJECTS/       Dự án + blueprint
│   ├── 31-JOURNAL/        Nhật ký tiến độ
│   ├── 32-LEARNINGS/      Bài học đúc kết (quý nhất)
│   └── 35-DECISIONS/      Quyết định kỹ thuật kèm lý do
├── templates/global-CLAUDE.md   Quy tắc bắt Claude dùng Longbrain ở mọi project
├── scripts/install.js     Bộ cài (Windows/macOS/Linux)
├── scripts/setup-obsidian.js  Cài Obsidian + mở vault
└── scripts/smoke-test.js  Kiểm tra server hoạt động
```

## Cài thủ công

Yêu cầu: Node.js 18+, git, Claude Code.

```bash
git clone https://github.com/buitrankimlong/longbrain-starter.git ~/longbrain   # Windows: C:\longbrain
cd ~/longbrain
node scripts/install.js
```

Bộ cài sẽ (luôn backup `*.bak-<thời gian>` trước khi sửa, chạy lại nhiều lần vẫn an toàn):

1. `npm install` cho MCP server
2. Tạo `.env` từ `.env.example`
3. Chèn khối quy tắc Longbrain vào đầu `~/.claude/CLAUDE.md` (giữ nguyên nội dung cũ)
4. Đăng ký hooks vào `~/.claude/settings.json`
5. Đăng ký MCP server `longbrain` (scope user)
6. Copy agents vào `~/.claude/agents` (không ghi đè agent trùng tên)
7. Copy lệnh `/longbrain`, `/tulam` vào `~/.claude/commands`
8. Chạy smoke test

Sau đó **thoát hẳn và mở lại Claude Code**, gõ `/mcp` để thấy `longbrain` connected.

## Xem bộ não bằng Obsidian

Không bắt buộc (Claude đọc thẳng file Markdown), nhưng rất đáng có để tự xem và sửa ghi chú, xem Graph view:

```bash
node scripts/setup-obsidian.js
```

Script sẽ cài Obsidian nếu chưa có (winget / brew / flatpak), đăng ký `AI Knowledge Build/` làm vault, tô màu graph (đỏ = Never Again, xanh lá = Learnings, xanh dương = Projects, cam = Decisions, vàng = Ideas) rồi mở lên. Cần đóng Obsidian trước khi chạy; file `obsidian.json` được backup trước khi sửa.

## Semantic search (tuỳ chọn)

Không có API key hệ thống vẫn chạy bằng keyword search (FTS5, hỗ trợ tiếng Việt có dấu). Muốn tìm theo nghĩa và tóm tắt phiên bằng LLM, điền vào `.env`:

```env
LONGBRAIN_API_KEY=sk-...
LONGBRAIN_API_HOST=api.openai.com          # hoặc host OpenAI-compatible khác
LONGBRAIN_EMBEDDING_MODEL=text-embedding-3-small
LONGBRAIN_CHAT_MODEL=gpt-4o-mini
```

Rồi trong Claude Code: `gọi reindex_vault`.

## Dùng hằng ngày

Bạn không cần nhớ tool nào — quy tắc trong `CLAUDE.md` khiến Claude tự dùng. Vài câu hữu ích:

| Bạn nói | Claude làm |
|---|---|
| `longbrain` (đúng một chữ, hoặc `/longbrain`) | rà cả phiên, lưu hết bài học, quyết định, tiến độ rồi báo bảng |
| `tulam: <việc>` (hoặc `/tulam <việc>`) | làm liên tục tới khi xong, không hỏi lại; nhắn `dừng tự làm` để tắt |
| "Bắt đầu dự án mới" | `init_project` + tìm kiến thức liên quan |
| "Lưu bài học này lại" | `add_learning` kèm source code |
| "Lỗi này không bao giờ được lặp lại" | `add_never_again` |
| "Tuần này làm được gì?" | đọc journal + learnings |
| "Dọn vault" | `curate_vault`, `mine_patterns` |

API key, mật khẩu: nói Claude dùng `add_credential` — được mã hoá AES-256-GCM bằng khoá `.claude/vault.key` riêng trên máy bạn (đã gitignore).

## Gỡ cài đặt

- Xoá khối giữa `<!-- LONGBRAIN:BEGIN -->` và `<!-- LONGBRAIN:END -->` trong `~/.claude/CLAUDE.md`
- Xoá các hook trỏ tới `longbrain-*.js` và `vault-*.js` trong `~/.claude/settings.json`
- Xoá `longbrain.md`, `tulam.md` trong `~/.claude/commands`
- `claude mcp remove longbrain --scope user`

## Tuỳ chọn: SKILL-ROUTER

Hook context có gợi ý skill theo nội dung tin nhắn (ví dụ `security-review`, `tdd-workflow`) và đọc từ `~/.claude/skills/ecc/<skill>/SKILL.md`. Muốn dùng đủ, cài bộ skills [everything-claude-code](https://github.com/affaan-m/everything-claude-code) vào `~/.claude/skills/ecc/`. Không cài thì gợi ý agent vẫn hoạt động.

## Chế độ tự làm (`tulam`)

Dùng khi việc còn dài mà bạn không ngồi máy. Trước lần sửa đầu ở mỗi repo, hook chụp lại toàn bộ code rồi sang nhánh `tulam/<phiên>`, nhánh gốc của bạn giữ nguyên. Mỗi lần dừng nó tự commit, và **tự đẩy nhánh `tulam/…` lên GitHub nếu repo có remote** (không bao giờ đẩy `main`). Các lệnh xoá đệ quy, force push, `DROP`/`TRUNCATE`, deploy production bị chặn. Giới hạn 10 giờ hoặc 150 lượt làm tiếp. Rào chặn này giảm rủi ro chứ không thay cho sao lưu.

## Cập nhật lên bản mới

```bash
cd <thư mục longbrain>
git pull                    # đã tách origin sang repo riêng thì: git pull starter main
node scripts/install.js     # đăng ký lại hooks, lệnh; giữ nguyên vault và .env
```

Báo đụng độ ở file trong `AI Knowledge Build/` thì giữ bản của bạn: đó là dữ liệu của bạn, không phải mã.

## Sao lưu và đồng bộ

Vault là dữ liệu riêng của bạn. Tạo một repo **private** trên GitHub, rồi trỏ `origin` sang đó (repo mẫu đổi tên thành `starter`):

```bash
git remote rename origin starter
git remote add origin https://github.com/<bạn>/my-longbrain.git
git add -A && git commit -m "vault của tôi"
git push -u origin main
```

Muốn tự đồng bộ sau mỗi lượt, và dùng chung vault giữa nhiều máy, thì thêm vào `.env`:

```env
LONGBRAIN_SYNC=1
```

Mặc định **tắt**. Khi bật, Longbrain vẫn từ chối đẩy nếu `origin` là repo mẫu, nếu repo đích đang **công khai**, hoặc nếu chưa kiểm tra được. API key nằm lẫn trong bài học được che trước khi commit. `.env`, `vault.key`, database đã được gitignore.

## Chạy test

```bash
cd mcp-server && npm test
```

## Tech stack

Node.js 18+ · MCP SDK · better-sqlite3 · FTS5 · sqlite-vec (512 dims) · Reciprocal Rank Fusion (k=60) · OpenAI-compatible embeddings

*Học một lần, nhớ mãi mãi.*
