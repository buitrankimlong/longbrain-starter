/**
 * Longbrain Stop hook — tóm tắt phiên bằng LLM (tiêu đề, tóm tắt, bước tiếp theo) qua API OpenAI-compatible.
 * Không có API key → bỏ qua, dùng tiêu đề suy ra từ câu hỏi. Lưu tạm 10 phút mỗi phiên vì Stop chạy sau mỗi câu trả lời.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");

const LB = require("../../../mcp-server/config");

const API_HOST = LB.API_HOST;
const MODEL = LB.CHAT_MODEL;
const TIMEOUT_MS = 12000;
const CACHE_MINUTES = 10;
const MAX_TITLE = 90;
const DEFAULT_STATE_DIR = path.join(LB.CLAUDE_DIR, "session-state");

function loadApiKey() {
  if (LB.API_KEY) return LB.API_KEY;
  try {
    return require("../../../mcp-server/credential-vault").getCredential("embedding_api", "api_key")?.value || null;
  } catch { return null; }
}

/** setEncoding giữ trọn chữ tiếng Việt khi một ký tự nằm vắt qua hai mảnh mạng (không thì thành U+FFFD). */
function readBody(res) {
  return new Promise((resolve, reject) => {
    let buf = "";
    res.setEncoding("utf8");
    res.on("data", (c) => (buf += c));
    res.on("end", () => resolve(buf));
    res.on("error", reject);
  });
}

function httpRequest(body) {
  const apiKey = loadApiKey();
  if (!apiKey) return Promise.reject(new Error("no API key"));
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: API_HOST, path: "/v1/chat/completions", method: "POST", timeout: TIMEOUT_MS,
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
    }, (res) => {
      readBody(res).then((buf) => { try { resolve(JSON.parse(buf)); } catch { reject(new Error("bad JSON")); } }, reject);
    });
    const hardStop = setTimeout(() => req.destroy(new Error("timeout")), TIMEOUT_MS);
    req.on("close", () => clearTimeout(hardStop));
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

const PASTED_TAG = /<\/?pasted_content\b[^>]*>/g;
const cleanTitle = (t) => String(t || "").replace(PASTED_TAG, " ").replace(/[\r\n"`#*]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
const cleanList = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 5) : []);

async function summarizeSession(sessionText, { request = httpRequest } = {}) {
  try {
    const res = await request({
      model: MODEL,
      temperature: 0.2,
      max_tokens: 400,
      messages: [
        { role: "system", content: "Tóm tắt phiên làm việc thành JSON. Chỉ trả JSON. Viết tiếng Việt có dấu đầy đủ." },
        { role: "user", content: `Phiên làm việc:\n${String(sessionText).slice(0, 6000)}\n\nTrả JSON: {"title":"tiêu đề cụ thể ≤ 12 từ nêu việc chính","summary":"1-2 câu đã làm gì, kết quả","next_steps":["..."],"blockers":["..."],"key_decisions":["..."],"technologies":["..."]}` },
      ],
    });
    const content = res?.choices?.[0]?.message?.content || "";
    const m = content.match(/\{[\s\S]*\}/);
    if (!m) return null;
    const j = JSON.parse(m[0]);
    const title = cleanTitle(j.title);
    if (!title) return null;
    return {
      title, summary: String(j.summary || "").trim(),
      next_steps: cleanList(j.next_steps), blockers: cleanList(j.blockers),
      key_decisions: cleanList(j.key_decisions), technologies: cleanList(j.technologies),
    };
  } catch {
    return null;
  }
}

async function summarizeSessionCached(sessionId, sessionText, { request, stateDir = DEFAULT_STATE_DIR } = {}) {
  const file = path.join(stateDir, `${String(sessionId).replace(/[^a-z0-9-]/gi, "")}.summary.json`);
  try {
    const cached = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (Date.now() - cached.at < CACHE_MINUTES * 60000) return cached.summary;
  } catch { /* no cache */ }
  const summary = await summarizeSession(sessionText, { request });
  if (summary) {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ at: Date.now(), summary }));
    } catch { /* cache is optional */ }
  }
  return summary;
}

function heuristicTitle(userGoals, projectName, date) {
  const goal = (userGoals || []).map((g) => cleanTitle(g)).find((g) => g.length >= 8);
  if (!goal) return `Phiên ${projectName} ${date}`;
  return goal.length <= MAX_TITLE ? goal : goal.slice(0, MAX_TITLE - 1).replace(/\s+\S*$/, "") + "…";
}

module.exports = { summarizeSession, summarizeSessionCached, heuristicTitle, readBody, MODEL, API_HOST };
