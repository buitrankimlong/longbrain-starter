---
description: Bật CHẾ ĐỘ TỰ LÀM — làm liên tục tới khi xong, không hỏi lại, gặp khó tự gỡ, sáng có báo cáo (tương đương nhập đúng một chữ "tulam")
argument-hint: "[việc cần làm — bỏ trống = làm tiếp việc đang dở trong phiên]"
---

Người dùng gõ `/tulam $ARGUMENTS` → BẬT CHẾ ĐỘ TỰ LÀM.

Hook UserPromptSubmit (`{{LONGBRAIN_DIR}}/.claude/hooks/lib/autopilot.js`) đã bật trạng thái và chèn khối `[TỰ-LÀM]` với luật đầy đủ. Làm theo khối đó.

Nếu KHÔNG thấy khối `[TỰ-LÀM]` trong context (hook không chạy với lệnh slash), tự bật bằng Bash rồi làm theo khối nó in ra:

```
node -e "const ap=require('{{LONGBRAIN_DIR}}/.claude/hooks/lib/autopilot');process.stdout.write(ap.handlePrompt('tulam: ' + process.argv[1], process.argv[2], 'auto', Date.now()) || '')" "$ARGUMENTS" "<session_id lấy từ tên file transcript của phiên>"
```

Việc: $ARGUMENTS (trống = toàn bộ việc người dùng đã giao trong phiên mà còn dở).
