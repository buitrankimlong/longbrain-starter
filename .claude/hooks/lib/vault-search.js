/**
 * Longbrain hook — vault search over the SQLite FTS index (replaces per-prompt regex file scan).
 *
 * Why: the old scan matched single Vietnamese syllables, so vague prompts ("làm hết đi")
 * always injected 5 unrelated docs. Here every word / two-syllable phrase is weighted by IDF,
 * and a doc must clear a relevance bar — otherwise NOTHING is injected.
 * Read-only, no API calls (runs on every prompt). Returns null if the DB can't be opened.
 */
"use strict";
const path = require("path");

const { MCP_DIR } = require("../../../mcp-server/config");
const { queryUnits, foldText, bm25Idf, containsUnit, ftsUnitExpr, isGeneric } = require(path.join(MCP_DIR, "text-utils"));
const { isAutoLearning } = require(path.join(MCP_DIR, "doc-meta"));

const DEFAULT_DB = path.join(MCP_DIR, "longbrain.db");
const CANDIDATES = 40;
const MIN_SCORE = 7;        // sum of IDF of matched units (title counts double)
const TOPIC_IDF = 2.5;      // a unit this specific (df ≲ 8%) counts as a topic
const RARE_IDF = 4.5;       // a single topic this rare (df ≲ 1%) is enough on its own
const GENERIC_WEIGHT = 0.3; // "hoạt động", "kiểm tra"... add a little, never a topic
const RELATIVE_CUT = 0.4;   // drop the weak tail: keep docs scoring ≥ 40% of the best one
const AUTO_FACTOR = 0.5;
const RECENCY_BOOST = 0.3;
const RECENCY_HALF_LIFE_DAYS = 180;
const EXCLUDED_CATEGORIES = new Set(["00-NEVER-AGAIN", "00-HOME"]); // Never-Again is injected separately
const EXCLUDED_FILE = /(^|\/)(checklist|resources|index)\.md$|(^|\/)\d{2} [^/]*\.md$/; // templates, MOC files

function openDb(dbPath) {
  try {
    const Database = require(path.join(MCP_DIR, "node_modules", "better-sqlite3"));
    return new Database(dbPath, { readonly: true, fileMustExist: true });
  } catch {
    return null;
  }
}

function recencyOf(docDate) {
  if (!docDate) return 0;
  const days = (Date.now() - new Date(docDate).getTime()) / 86400000;
  return Number.isFinite(days) ? Math.exp(-Math.LN2 * Math.max(0, days) / RECENCY_HALF_LIFE_DAYS) : 0;
}

// "progress.md" says nothing — show the project folder too
const GENERIC_TITLES = new Set(["progress", "checklist", "resources", "index", "readme"]);
function displayTitle(doc) {
  if (!GENERIC_TITLES.has(String(doc.title).toLowerCase())) return doc.title;
  const parts = doc.path.split("/");
  return parts.length >= 2 ? `${parts[parts.length - 2]} — ${doc.title}` : doc.title;
}

function snippetFor(content, units) {
  const body = content.replace(/^---\n[\s\S]*?\n---\n?/, "");
  for (const line of body.split("\n")) {
    const l = line.trim();
    if (!l || l.startsWith("#") || l.startsWith("```")) continue;
    if (units.some((u) => containsUnit(foldText(l), u))) return l.slice(0, 160);
  }
  return "";
}

function weighUnits(db, units) {
  const total = db.prepare("SELECT COUNT(*) AS n FROM documents").get().n;
  const df = db.prepare("SELECT COUNT(*) AS n FROM docs_fts WHERE docs_fts MATCH ?");
  return units
    .map((u) => {
      let n = 0;
      try { n = df.get(ftsUnitExpr(u)).n; } catch { n = 0; }
      return { unit: u, idf: n > 0 ? bm25Idf(total, n) : 0 };
    })
    .filter((w) => w.idf > 0);
}

// weights must list bigrams before unigrams (queryUnits order) so a matched phrase
// "covers" its syllables and they are not counted twice
function scoreDoc(doc, weights) {
  const title = foldText(doc.title);
  const content = foldText(doc.content);
  let score = 0, topics = 0, maxTopicIdf = 0;
  const covered = new Set();
  const hit = [];
  for (const { unit, idf } of weights) {
    if (!unit.includes(" ") && covered.has(unit)) continue;
    const inTitle = containsUnit(title, unit);
    if (!inTitle && !containsUnit(content, unit)) continue;
    const generic = isGeneric(unit);
    score += idf * (inTitle ? 2 : 1) * (generic ? GENERIC_WEIGHT : 1);
    if (unit.includes(" ")) unit.split(" ").forEach((s) => covered.add(s));
    if (!generic && idf >= TOPIC_IDF) { topics++; maxTopicIdf = Math.max(maxTopicIdf, idf); }
    hit.push(unit);
  }
  const relevant = score >= MIN_SCORE && (topics >= 2 || maxTopicIdf >= RARE_IDF);
  return { score, relevant, hit };
}

function searchVaultFts(prompt, limit = 5, { dbPath = DEFAULT_DB } = {}) {
  const db = openDb(dbPath);
  if (!db) return null;
  try {
    const { unigrams, bigrams } = queryUnits(prompt);
    const weights = weighUnits(db, [...bigrams, ...unigrams]);
    if (weights.length === 0) return [];

    const rows = db.prepare(`
      SELECT d.id, d.path, d.title, d.category, d.content, d.doc_date
      FROM docs_fts f JOIN documents d ON d.id = f.rowid
      WHERE docs_fts MATCH ?
      ORDER BY bm25(docs_fts, 5.0, 1.0)
      LIMIT ?
    `).all(weights.map((w) => ftsUnitExpr(w.unit)).join(" OR "), CANDIDATES);

    return rows
      .filter((d) => !EXCLUDED_CATEGORIES.has(d.category) && !EXCLUDED_FILE.test(d.path))
      .map((d) => {
        const s = scoreDoc(d, weights);
        const quality = isAutoLearning(d.content) ? AUTO_FACTOR : 1;
        return { ...d, ...s, final: s.score * quality * (1 + RECENCY_BOOST * recencyOf(d.doc_date)) };
      })
      .filter((d) => d.relevant)
      .sort((a, b) => b.final - a.final)
      .filter((d, _, all) => d.final >= RELATIVE_CUT * all[0].final)
      .slice(0, limit)
      .map((d) => ({
        path: d.path, title: displayTitle(d), category: d.category,
        score: Number(d.final.toFixed(2)), recency: Number(recencyOf(d.doc_date).toFixed(3)), matched: d.hit, snippet: snippetFor(d.content, d.hit),
      }));
  } catch {
    return null;
  } finally {
    db.close();
  }
}

module.exports = { searchVaultFts };
