/**
 * Longbrain — document metadata helpers shared by indexer, DB backfill and ranking.
 */
"use strict";

const ISO_DATE = /(\d{4}-\d{2}-\d{2})/;

// Real date of the knowledge (not the index time — a full reindex rewrote updated_at for every doc)
function extractDocDate(content, relPath = "") {
  const fm = String(content || "").match(/^---\n([\s\S]*?)\n---/);
  if (fm) {
    for (const key of ["date", "created", "started", "updated"]) {
      const m = fm[1].match(new RegExp(`^${key}:\\s*"?(\\d{4}-\\d{2}-\\d{2})`, "m"));
      if (m) return m[1];
    }
  }
  const base = String(relPath).split(/[\\/]/).pop() || "";
  const m = base.match(/^(\d{4}-\d{2}-\d{2})/) || base.match(ISO_DATE);
  return m ? m[1] : null;
}

function isAutoLearning(content) {
  return /^tags:\s*\[[^\]]*auto-learning/m.test(String(content || "").slice(0, 400));
}

module.exports = { extractDocDate, isAutoLearning };
