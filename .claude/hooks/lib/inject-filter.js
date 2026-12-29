/**
 * Longbrain hook — chèn ít mà trúng.
 * Phần hook chèn nằm lại trong lịch sử phiên, nên mỗi byte thừa bị tính lại ở MỌI lượt sau.
 * - Câu nối tiếp ngắn ("gửi", "Bỏ lúc 16:02", "ok làm tiếp đi") → không chèn gì.
 * - Mục đã chèn trong phiên rồi → không chèn lại.
 * - Bài tự lưu tên kiểu "<dự án> <8 hex>" → bỏ; bài trùng tiêu đề → giữ 1; tối đa 3 bài.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const MAX_RESULTS = 3;
const MAX_PREVENTION = 280;
const FOLLOW_UP_MAX_WORDS = 4;
const SEEN_DIR = path.join(os.tmpdir(), "longbrain-hook-seen");
const AUTOSAVE_TITLE = /(^|\s)[0-9a-f]{8}$/i;
const TITLE_KEY_LEN = 22;

const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();

/** @param {string} prompt @returns {boolean} câu ngắn không có từ khoá riêng (tên dự án, từ tiếng Anh dài) */
function isFollowUp(prompt) {
  const words = String(prompt || "").trim().split(/\s+/).filter(Boolean);
  if (words.length > FOLLOW_UP_MAX_WORDS) return false;
  return !/[a-z0-9]{6,}/.test(fold(prompt).replace(/[^a-z0-9\s]/g, " "));
}

/** @param {string} text @param {number} [max] */
function shorten(text, max = MAX_PREVENTION) {
  const s = String(text || "").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

/** @param {{file:string}[]} results @param {Set<string>} [seen] */
function cleanResults(results, seen = new Set()) {
  const keys = new Set();
  const out = [];
  for (const r of results || []) {
    const title = String(r.file || "").trim();
    if (!title || AUTOSAVE_TITLE.test(title) || seen.has(title)) continue;
    const key = fold(title).replace(/^[\d\s]+/, "").slice(0, TITLE_KEY_LEN);
    if (keys.has(key)) continue;
    keys.add(key);
    out.push(r);
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

function seenFile(sessionId, dir) {
  return path.join(dir, `${String(sessionId).replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
}

/** @returns {{na:Set<string>, files:Set<string>}} */
function loadSeen(sessionId, dir = SEEN_DIR) {
  const empty = { na: new Set(), files: new Set() };
  if (!sessionId) return empty;
  try {
    const j = JSON.parse(fs.readFileSync(seenFile(sessionId, dir), "utf8"));
    return { na: new Set(j.na || []), files: new Set(j.files || []) };
  } catch { return empty; }
}

function saveSeen(sessionId, seen, dir = SEEN_DIR) {
  if (!sessionId) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(seenFile(sessionId, dir), JSON.stringify({ na: [...seen.na], files: [...seen.files] }));
  } catch { /* không ghi được thì lần sau chèn lại, không hỏng phiên */ }
}

module.exports = { isFollowUp, shorten, cleanResults, loadSeen, saveSeen, MAX_RESULTS, MAX_PREVENTION, SEEN_DIR };
