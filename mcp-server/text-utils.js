/**
 * Longbrain — shared text utilities (MCP server + hooks)
 * Vietnamese-aware: diacritic folding (NA-001) and two-syllable phrases, because a
 * single Vietnamese syllable ("lên", "năng", "bảng") matches far too much (NA-031).
 */
"use strict";

function foldText(s) {
  return String(s || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d").replace(/Đ/g, "D")
    .toLowerCase();
}

// Filler words (stored folded). Meaning comes from IDF, this only removes pure noise.
const STOP_WORDS = new Set([
  // English
  "the", "a", "an", "is", "it", "to", "do", "how", "what", "where", "when", "why", "can", "could",
  "should", "would", "will", "for", "with", "this", "that", "from", "into", "about", "and", "or",
  "but", "in", "on", "at", "by", "of", "up", "as", "be", "my", "me", "i", "we", "you", "he", "she",
  "they", "are", "was", "were", "has", "have", "had", "get", "use", "all", "new", "add",
  "fix", "run", "let", "now", "one", "make", "help", "need", "want", "try", "see", "also", "just",
  "more", "then", "than", "its", "our", "their", "there", "here", "does", "did", "very", "too",
  "only", "any", "so", "no", "yes", "ok", "okay", "hi", "hey", "please", "thanks", "hello",
  // Vietnamese (folded). NOT here on purpose: ban/chi/dang/thu/bao/dung — after folding
  // they collide with meaningful words (bán hàng, chi tiêu, đăng bài, thư, báo cáo, dùng)
  "toi", "cua", "va", "la", "co", "cho", "voi", "trong", "mot", "cac", "nay", "do", "nhu",
  "lam", "hay", "duoc", "khong", "ko", "thi", "vao", "ra", "lai", "da", "se", "day", "khi", "neu",
  "the", "nao", "gi", "xem", "tat", "ca", "de", "ve", "bi", "theo", "tu", "tren", "duoi", "sau",
  "truoc", "nen", "vi", "den", "can", "muon", "minh", "ho", "ta", "chung", "con", "roi", "nhung",
  "ma", "hoac", "cung", "van", "giup", "hoi", "noi", "them", "di", "em", "anh", "nhe", "a",
  "oi", "nha", "luon", "het", "nua", "vay", "lam", "tot", "lam", "cam", "on", "tiep", "tuc", "nhe",
  "biet", "phai", "rat", "nhieu", "it", "moi", "bay", "gio", "ok",
  "full", "ne", "u", "uh", "vang", "chua", "sao",
]);

// Everyday Vietnamese task vocabulary: statistically as rare as tech terms ("hoạt động" df≈27
// vs "nextjs" df≈30) but says nothing about WHICH topic. Scored lightly, never counts as a topic.
const GENERIC_PHRASES = new Set([
  "hoat dong", "hieu qua", "kiem tra", "cai dat", "su dung", "thuc hien", "van de", "tot hon",
  "nang cap", "cap nhat", "tim hieu", "giai thich", "huong dan", "chuc nang", "he thong",
  "thong tin", "ket qua", "du an", "cong viec", "xu ly", "toi uu", "binh thuong", "on dinh",
  "chinh xac", "day du", "lien quan", "can thiet", "quan trong", "dam bao", "thay doi",
  "bat dau", "hoan thanh", "tiep theo", "lam viec", "co the", "chac chan", "nhu the",
  "bay gio", "hom nay", "ngay mai", "cho toi", "giup toi", "mot chut", "tat ca", "moi thu",
  "trien khai", "xay dung", "phat trien", "sua loi", "bi loi", "loi gi", "van hanh",
]);
const isGeneric = (unit) => GENERIC_PHRASES.has(unit);

const MIN_TOKEN_LEN = 2;

// Ordered tokens with a flag; pairs are only formed between ADJACENT kept tokens
function tokenize(text) {
  return foldText(text).split(/[^a-z0-9_]+/).filter(Boolean)
    .map((t) => ({ t, keep: t.length >= MIN_TOKEN_LEN && !STOP_WORDS.has(t) && !/^\d+$/.test(t) }));
}

function queryUnits(text) {
  const toks = tokenize(text);
  const unigrams = [...new Set(toks.filter((x) => x.keep).map((x) => x.t))];
  const pair = (i) => `${toks[i].t} ${toks[i + 1].t}`;
  // Positions inside an everyday phrase ("hoạt động") must not pair with a neighbour:
  // "hoạt động hiệu quả" would otherwise yield the rare-looking junk pair "động hiệu".
  const inGeneric = new Set();
  for (let i = 0; i + 1 < toks.length; i++) {
    if (isGeneric(pair(i))) { inGeneric.add(i); inGeneric.add(i + 1); }
  }
  const bigrams = [];
  for (let i = 0; i + 1 < toks.length; i++) {
    if (!toks[i].keep || !toks[i + 1].keep) continue;
    const p = pair(i);
    if (!isGeneric(p) && (inGeneric.has(i) || inGeneric.has(i + 1))) continue;
    bigrams.push(p);
  }
  return { unigrams, bigrams: [...new Set(bigrams)] };
}

const ftsQuote = (s) => `"${s.replace(/"/g, '""')}"`;

// The FTS index uses unicode61 remove_diacritics, which strips tone marks but KEEPS "đ"
// (it is a letter, not d + mark). Units are folded đ→d, so each d-initial syllable must be
// searched as both d and đ — otherwise "đăng", "động", "đọc" never match.
const MAX_VARIANTS = 8;
function ftsUnitExpr(unit) {
  let variants = [""];
  for (const syl of unit.split(" ")) {
    const forms = syl.startsWith("d") ? [syl, "đ" + syl.slice(1)] : [syl];
    variants = variants.flatMap((v) => forms.map((f) => (v ? v + " " + f : f))).slice(0, MAX_VARIANTS);
  }
  return variants.length === 1 ? ftsQuote(variants[0]) : "(" + variants.map(ftsQuote).join(" OR ") + ")";
}

// OR of phrases + terms: BM25 still ranks docs matching more units higher,
// but one paraphrased word ("mất" vs "xoá") no longer returns zero results.
function buildFtsQuery(text) {
  const { unigrams, bigrams } = queryUnits(text);
  return [...bigrams, ...unigrams].map(ftsUnitExpr).join(" OR ");
}

// Standard BM25 IDF (always > 0)
function bm25Idf(totalDocs, docFreq) {
  return Math.log(1 + (totalDocs - docFreq + 0.5) / (docFreq + 0.5));
}

// Does folded text contain the unit as whole word(s)?
function containsUnit(foldedText, unit) {
  return new RegExp(`(^|[^a-z0-9_])${unit.replace(/ /g, "[^a-z0-9_]+")}($|[^a-z0-9_])`).test(foldedText);
}

module.exports = { ftsUnitExpr, isGeneric, GENERIC_PHRASES, foldText, tokenize, queryUnits, buildFtsQuery, bm25Idf, containsUnit, ftsQuote, STOP_WORDS };
