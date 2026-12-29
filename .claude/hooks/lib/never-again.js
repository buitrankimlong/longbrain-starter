/**
 * Longbrain hook — pick the Never-Again items relevant to this prompt.
 * Same scoring idea as vault-search: IDF over the 43+ items (a word that appears in many
 * items says little), two-syllable phrases, everyday phrases never count as a topic.
 */
"use strict";
const path = require("path");

const { MCP_DIR } = require("../../../mcp-server/config");
const { queryUnits, foldText, bm25Idf, containsUnit, isGeneric } = require(path.join(MCP_DIR, "text-utils"));

// Mục muốn nhắc ở MỌI tin (vd "NA-005"). Mặc định trống: mục áp dụng mọi việc nên ghi vào CLAUDE.md cho đỡ tốn token.
const NA_ALWAYS = new Set();
const NA_MAX_RELEVANT = 3;
const { shorten } = require("./inject-filter");
const PARAMS = {
  minScore: 5,      // sum of IDF of matched units (title counts double)
  topicIdf: 1.5,    // unit in ≲10 of 43 items counts as a topic
  rareIdf: 3.0,     // unit unique to one item is enough on its own
  genericWeight: 0.3,
};

function parseNeverAgain(content) {
  return content.split(/\n(?=## \[NA-)/)
    .map((block) => {
      const title = block.match(/^## \[(NA-\d+)\] (.+)$/m);
      if (!title) return null;
      // Stop at the next non-NA heading/separator so footer links are not part of the item
      const body = block.split(/\n(?:---|## (?!\[NA-))/)[0];
      const prevention = (body.match(/\*\*Phong tranh\*\*: (.+)/) || [])[1] || "";
      return { id: title[1], title: title[2].trim(), prevention, foldedTitle: foldText(title[2]), foldedBody: foldText(body) };
    })
    .filter(Boolean);
}

function scoreItems(items, prompt, params = PARAMS) {
  const { unigrams, bigrams } = queryUnits(prompt);
  const units = [...bigrams, ...unigrams];
  const weights = units
    .map((u) => ({ unit: u, df: items.filter((it) => containsUnit(it.foldedBody, u)).length }))
    .filter((w) => w.df > 0)
    .map((w) => ({ ...w, idf: bm25Idf(items.length, w.df) }));

  return items.map((it) => {
    let score = 0, topics = 0, maxTopicIdf = 0;
    const covered = new Set();
    for (const { unit, idf } of weights) {
      if (!unit.includes(" ") && covered.has(unit)) continue;
      const inTitle = containsUnit(it.foldedTitle, unit);
      if (!inTitle && !containsUnit(it.foldedBody, unit)) continue;
      const generic = isGeneric(unit);
      score += idf * (inTitle ? 2 : 1) * (generic ? params.genericWeight : 1);
      if (unit.includes(" ")) unit.split(" ").forEach((s) => covered.add(s));
      if (!generic && idf >= params.topicIdf) { topics++; maxTopicIdf = Math.max(maxTopicIdf, idf); }
    }
    const relevant = score >= params.minScore && (topics >= 2 || maxTopicIdf >= params.rareIdf);
    return { it, score, relevant };
  });
}

function selectRelevant(items, prompt, params = PARAMS) {
  return scoreItems(items, prompt, params)
    .filter((s) => s.relevant && !NA_ALWAYS.has(s.it.id))
    .sort((a, b) => b.score - a.score)
    .slice(0, NA_MAX_RELEVANT)
    .map((s) => s.it);
}

function buildNeverAgainBlock(items, prompt, params = PARAMS, opts = {}) {
  if (!items.length) return "";
  const exclude = opts.exclude || new Set();
  const shown = [...items.filter((it) => NA_ALWAYS.has(it.id)), ...selectRelevant(items, prompt, params)]
    .filter((it) => !exclude.has(it.id));
  if (!shown.length) return "";

  let out = `[LONGBRAIN-WARNING] CANH BAO: ${items.length} LOI KHONG BAO GIO LAP LAI — hien ${shown.length} muc lien quan:\n`;
  for (const it of shown) {
    out += `\n! [${it.id}] ${it.title}`;
    if (it.prevention) out += `\n  → ${shorten(it.prevention)}`;
  }
  out += `\n\n(Cac muc khac: goi list_never_again() khi task dung toi deploy/DB/xoa du lieu/API ngoai.)\n`;
  return out;
}

module.exports = { parseNeverAgain, buildNeverAgainBlock, selectRelevant, scoreItems, PARAMS, NA_ALWAYS };
