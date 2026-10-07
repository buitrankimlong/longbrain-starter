/**
 * Longbrain v8.0 — Auto-Link Engine
 * Automatically creates edges between related documents in the knowledge graph.
 * Called after add_learning / add_knowledge to link new doc to existing ones.
 */
"use strict";

const { embedSingle } = require("./embeddings");

/**
 * Find and create edges for a newly added/updated document
 * @param {LongbrainDB} db - Database instance
 * @param {number} docId - The new document's ID
 * @param {object} options - { maxEdges: 5, minConfidence: 0.65 }
 */
async function autoLinkDocument(db, docId, options = {}) {
  const { maxEdges = 5, minConfidence = 0.65 } = options;

  const doc = db.getDocumentById(docId);
  if (!doc || !doc.content || doc.content.length < 50) return { linked: 0 };

  let linked = 0;

  // Strategy 1: Vector similarity (if embeddings available)
  if (db.hasEmbedding(docId)) {
    try {
      const docVec = db.db.prepare("SELECT embedding FROM docs_vec WHERE rowid = ?").get(BigInt(docId));
      if (docVec) {
        const similarDocs = db.searchVector(docVec.embedding, 20);
        for (const sim of similarDocs) {
          const simId = Number(sim.id);
          if (simId === docId) continue;

          // Convert distance to confidence (cosine distance: 0=identical, 2=opposite)
          const confidence = 1.0 - (sim.distance / 2.0);
          if (confidence < minConfidence) continue;

          db.addEdge(docId, simId, "relates_to", confidence);
          linked++;
          if (linked >= maxEdges) break;
        }
      }
    } catch (e) {
      process.stderr.write(`[auto-link] Vector linking failed: ${e.message}\n`);
    }
  }

  // Strategy 2: Tag/category matching (always works, no embeddings needed)
  if (linked < maxEdges && doc.content) {
    const docTags = extractTags(doc.content);
    if (docTags.length > 0) {
      // Find docs with matching tags via FTS
      const tagQuery = docTags.slice(0, 3).join(" ");
      const ftsResults = db.searchFTS(tagQuery, 20);

      for (const fts of ftsResults) {
        const ftsId = Number(fts.id);
        if (ftsId === docId) continue;
        if (linked >= maxEdges) break;

        // Check if edge already exists
        const existing = db.db.prepare(
          "SELECT id FROM kg_edges WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)"
        ).get(docId, ftsId, ftsId, docId);
        if (existing) continue;

        // Use FTS rank as rough confidence (normalize)
        const confidence = Math.min(0.8, 0.5 + Math.abs(fts.rank) * 0.01);
        if (confidence < minConfidence) continue;

        db.addEdge(docId, ftsId, "tag_match", confidence);
        linked++;
      }
    }
  }

  return { linked };
}

/**
 * Extract tags from markdown frontmatter
 */
function extractTags(content) {
  const match = content.match(/^tags:\s*\[([^\]]+)\]/m);
  if (match) {
    return match[1].split(",").map(t => t.trim().replace(/['"]/g, "")).filter(Boolean);
  }
  // Fallback: extract from content keywords
  const words = content.toLowerCase()
    .replace(/[^\w\s\u00C0-\u024F\u1E00-\u1EFF]/g, " ")
    .split(/\s+/)
    .filter(w => w.length >= 4);

  // Count word frequency, return top 5
  const freq = {};
  for (const w of words) freq[w] = (freq[w] || 0) + 1;
  return Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => w);
}

/**
 * Batch auto-link all documents that have no edges yet.
 * Processes up to maxDocs in one call, skips docs that can't be linked.
 */
async function autoLinkAll(db, options = {}) {
  const { maxDocs = 500 } = options;
  const attempted = new Set();
  let totalLinked = 0;
  let totalProcessed = 0;

  while (totalProcessed < maxDocs) {
    const docs = db.db.prepare(`
      SELECT d.id FROM documents d
      LEFT JOIN kg_edges e ON e.from_id = d.id OR e.to_id = d.id
      WHERE e.id IS NULL
      LIMIT 100
    `).all();

    // Filter out already-attempted docs
    const toProcess = docs.filter(d => !attempted.has(d.id));
    if (toProcess.length === 0) break;

    for (const doc of toProcess) {
      attempted.add(doc.id);
      const result = await autoLinkDocument(db, doc.id, options);
      totalLinked += result.linked;
      totalProcessed++;
      if (totalProcessed >= maxDocs) break;
    }
  }

  return { processed: totalProcessed, totalLinked, skipped: attempted.size - totalProcessed };
}

module.exports = { autoLinkDocument, autoLinkAll, extractTags };
