/**
 * Mọi lần MCP server ghi file vào vault đi qua đây: che khoá bí mật trước khi ghi.
 * Khoá hay lọt vào source_code của bài học, mà vault có thể được đẩy lên GitHub.
 * Khoá thật để trong .env của dự án hoặc add_credential (kho mã hoá), không bao giờ trong .md.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { redactSecrets } = require(path.join(__dirname, "..", ".claude", "hooks", "lib", "redact-secrets"));

function writeVault(filePath, text, encoding = "utf-8") {
  fs.writeFileSync(filePath, redactSecrets(String(text)), encoding);
}

module.exports = { writeVault };
