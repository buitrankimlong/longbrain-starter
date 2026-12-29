/**
 * Longbrain v8.0 — Hybrid Search with 3-Factor Ranking
 * FTS5 (BM25) + sqlite-vec (cosine) + RRF fusion
 * + Recency boost + Frequency boost + Intent-aware routing
 */
"use strict";
const { embedQuery } = require("./embeddings");
const { buildFtsQuery } = require("./text-utils");
const { isAutoLearning } = require("./doc-meta");

// RRF k: 60 (paper default) makes scores almost flat (#1 = 1/61, #10 = 1/70), so ANY
// boost reorders freely. k=10 keeps rank differences meaningful. Tuned with eval/search-eval.js.
const RRF_K = 10;

// Reciprocal Rank Fusion (Cormack et al.)
function rrfFusion(ftsResults, vecResults, k = RRF_K) {
  const scores = new Map();

  ftsResults.forEach((r, idx) => {
    const id = Number(r.id);
    scores.set(id, {
      rrf: 1 / (k + idx + 1),
      fts_rank: idx + 1,
      vec_rank: null,
      fts_score: r.rank,
      vec_distance: null,
    });
  });

  vecResults.forEach((r, idx) => {
    const id = Number(r.id);
    const existing = scores.get(id) || {
      rrf: 0, fts_rank: null, vec_rank: null, fts_score: null, vec_distance: null,
    };
    existing.rrf += 1 / (k + idx + 1);
    existing.vec_rank = idx + 1;
    existing.vec_distance = r.distance;
    scores.set(id, existing);
  });

  return Array.from(scores.entries())
    .map(([id, s]) => ({ id, ...s }))
    .sort((a, b) => b.rrf - a.rrf);
}

// Query classification for routing
function classifyQuery(query) {
  const q = query.trim();
  const wordCount = q.split(/\s+/).length;

  if (wordCount === 1) return "KEYWORD";
  if (/[{}()\[\];=<>]/.test(q)) return "KEYWORD";
  if (/\.\w{2,4}$/.test(q) || /[/\\]/.test(q)) return "KEYWORD";
  if (/\?$/.test(q)) return "HYBRID";
  if (/^(what|how|why|when|where|who|which|cách|tại sao|làm sao|ở đâu|khi nào|thế nào)/i.test(q)) return "HYBRID";

  return "HYBRID";
}

// v8.2: relevance × bounded boosts (was an additive mix where recency could outweigh relevance)
const RECENCY_HALF_LIFE_DAYS = 180; // lessons stay valid for months, not 30 days
const RECENCY_BOOST = 0.3;          // newest doc gets at most +30%
const FREQUENCY_BOOST = 0.15;       // most-used doc gets at most +15%
const AUTO_LEARNING_FACTOR = 0.5;   // stop-hook dumps rank below curated knowledge

function computeFinalScore(rrfScore, doc, maxUsage) {
  const daysOld = Math.max(0, doc.days_old || 0);
  const recency = Math.exp(-Math.LN2 * daysOld / RECENCY_HALF_LIFE_DAYS);
  const usage = doc.usage_count || 0;
  const frequency = maxUsage > 0 ? Math.log1p(usage) / Math.log1p(maxUsage) : 0;
  const quality = isAutoLearning(doc.content) ? AUTO_LEARNING_FACTOR : 1;
  return rrfScore * (1 + RECENCY_BOOST * recency) * (1 + FREQUENCY_BOOST * frequency) * quality;
}

// Main search function with 3-factor ranking
async function hybridSearch(db, query, options = {}) {
  const { limit = 10, category = null, boostTags = null, embed = embedQuery } = options;
  if (!query || !query.trim()) return { results: [], total: 0 };
  const strategy = classifyQuery(query);

  let ftsResults = [];
  let vecResults = [];

  // Step 1: FTS5 search (always)
  ftsResults = db.searchFTS(buildFtsQuery(query) || query, 100, category);

  // Step 2: Vector search (HYBRID only)
  if (strategy === "HYBRID") {
    try {
      const queryEmbedding = await embed(query);
      vecResults = db.searchVector(queryEmbedding, 100, category);
    } catch (e) {
      process.stderr.write(`[Longbrain] Vector search failed, falling back to FTS: ${e.message}\n`);
    }
  }

  // Step 3: Merge via RRF
  let merged;
  if (vecResults.length === 0) {
    merged = ftsResults.map((r, idx) => ({
      id: Number(r.id),
      rrf: 1 / (RRF_K + idx + 1),
      fts_rank: idx + 1,
      vec_rank: null,
    }));
  } else if (ftsResults.length === 0) {
    merged = vecResults.map((r, idx) => ({
      id: Number(r.id),
      rrf: 1 / (RRF_K + idx + 1),
      fts_rank: null,
      vec_rank: idx + 1,
    }));
  } else {
    merged = rrfFusion(ftsResults, vecResults);
  }

  // Step 4: v8.0 — Apply 3-factor ranking
  const maxUsage = db.getMaxUsageCount();
  const results = [];

  for (const m of merged) {
    const doc = db.getDocumentWithUsage(m.id);
    if (!doc) continue;
    if (category && doc.category !== category) continue;

    // Tag boost: if doc matches intent tags, boost relevance
    let tagBoost = 0;
    if (boostTags && doc.content) {
      const contentLower = doc.content.toLowerCase();
      for (const tag of boostTags) {
        if (contentLower.includes(tag.toLowerCase())) tagBoost += 0.05;
      }
    }

    const finalScore = computeFinalScore(m.rrf, doc, maxUsage) * (1 + Math.min(0.15, tagBoost));

    results.push({
      id: m.id,
      path: doc.path,
      title: doc.title,
      category: doc.category,
      final_score: finalScore,
      rrf_score: m.rrf,
      fts_rank: m.fts_rank,
      vec_rank: m.vec_rank,
      days_old: Math.round(doc.days_old || 0),
      usage_count: doc.usage_count || 0,
      snippet: doc.content.substring(0, 500),
    });
  }

  // Sort by final_score (3-factor) instead of RRF alone
  results.sort((a, b) => b.final_score - a.final_score);

  return {
    query,
    strategy,
    total: Math.min(results.length, limit),
    results: results.slice(0, limit),
  };
}

// Quick FTS-only search (for hooks, fast path)
function quickSearch(db, query, limit = 10) {
  const ftsResults = db.searchFTS(buildFtsQuery(query) || query, limit);
  return ftsResults.map(r => {
    const doc = db.getDocumentById(Number(r.id));
    return doc ? { id: r.id, path: doc.path, title: doc.title, category: doc.category } : null;
  }).filter(Boolean);
}

module.exports = { hybridSearch, quickSearch, classifyQuery, rrfFusion, computeFinalScore };
