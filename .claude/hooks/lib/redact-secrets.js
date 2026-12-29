/**
 * Mask secrets (API keys, tokens) in transcript text before the Stop hook writes
 * learnings/checkpoints or sends the session to the summary LLM.
 */
"use strict";

const MASK = "[ĐÃ CHE]";

// [pattern, visible prefix kept so the reader still knows which kind of key it was]
const PATTERNS = [
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/g, "sk-ant-…"],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, "sk-…"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "github_pat_…"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, "gh…"],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, "AIza…"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "xox…"],
  [/\bAKIA[A-Z0-9]{16}\b/g, "AKIA…"],
  [/\b(?:bot)?\d{8,10}:AA[A-Za-z0-9_-]{30,}/g, "bot…"], // Telegram bot token, kể cả dán liền "bot" trong URL API
  [/\bIG(?:AA|QV)[A-Za-z0-9_-]{60,}/g, "IG…"], // Instagram Graph token
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "jwt…"],
  [/\bEAA[A-Za-z0-9]{60,}/g, "EAA…"], // Facebook Graph token
  [/\bsk_[A-Za-z0-9]{32,}\b/g, "sk_…"], // ElevenLabs…
  [/\brpa_[A-Za-z0-9]{30,}\b/g, "rpa_…"], // RunPod
  [/\bhf_[A-Za-z0-9]{30,}\b/g, "hf_…"], // HuggingFace
  [/\br8_[A-Za-z0-9]{30,}\b/g, "r8_…"], // Replicate
];

// TÊN_PASSWORD=giá-trị kiểu .env.
// Bỏ qua biến ($X, ${X}, os.environ, process.env), placeholder <…> và chỗ đã che.
// Giá trị phải trông như khoá: chỉ chữ/số/_-+/=, có cả chữ lẫn số, kết thúc ở khoảng trắng/dấu câu
// (bỏ qua code đọc env: requireEnv(...), Deno.env.get, import.meta.env, regex (.*), token test "123:TEST").
const ENV_ASSIGN = /\b([A-Z][A-Z0-9_]*(?:PASSWORD|PASSWD|PASS|SECRET|TOKEN|API_KEY|PRIVATE_KEY))(\s*=\s*)(["']?)(?=[A-Za-z0-9_\-+\/=]*\d)(?=[A-Za-z0-9_\-+\/=]*[A-Za-z])([A-Za-z0-9_\-+\/=]{6,})\3(?=[\s;,)\]}]|$)/gm;

function redactSecrets(text) {
  if (typeof text !== "string" || !text) return text;
  const masked = PATTERNS.reduce((out, [re, prefix]) => out.replace(re, prefix + MASK), text);
  return masked.replace(ENV_ASSIGN, (m, name, eq) => `${name}${eq}${MASK}`);
}

// Returns a redacted copy of any JSON-like value (strings anywhere inside are masked)
function redactDeep(value) {
  if (typeof value === "string") return redactSecrets(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)]));
  }
  return value;
}

module.exports = { redactSecrets, redactDeep };
