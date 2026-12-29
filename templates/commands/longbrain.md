---
description: Lưu toàn bộ bài học, kiến thức, quyết định, tiến độ của phiên này vào Longbrain ngay (tương đương nhập đúng một chữ "longbrain")
---

Người dùng gõ `/longbrain` → LƯU TOÀN BỘ PHIÊN NGAY. Không hỏi lại, không làm việc khác trước.

Lấy quy trình đầy đủ bằng Bash rồi làm theo đúng thứ tự khối `[LONGBRAIN-SAVE]` nó in ra:

```
node -e "process.stdout.write(require('{{LONGBRAIN_DIR}}/.claude/hooks/lib/save-command').buildSaveBlock())"
```
