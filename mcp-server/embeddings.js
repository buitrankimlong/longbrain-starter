/**
 * Longbrain — OpenAI-compatible Embeddings API Wrapper
 * text-embedding-3-small, 512 dims, batch 5
 */
"use strict";
const https = require("https");

const LB = require("./config");

// Key lấy từ .env (LONGBRAIN_API_KEY / OPENAI_API_KEY), nếu không có thì thử credential vault
let API_KEY = LB.API_KEY;
if (!API_KEY) {
  try {
    const credVault = require("./credential-vault");
    const cred = credVault.getCredential("embedding_api", "api_key");
    if (cred) {
      API_KEY = cred.value;
      process.stderr.write("[Longbrain] API key loaded from credential vault.\n");
    }
  } catch { /* vault not available */ }
}
if (!API_KEY) {
  process.stderr.write("[Longbrain] WARNING: LONGBRAIN_API_KEY not set. Semantic search disabled.\n");
}
const API_HOST = LB.API_HOST;
// ĐỔI MODEL = ĐỔI KHÔNG GIAN VECTOR → phải reindex toàn vault, không trộn vector cũ/mới.
const EMBEDDING_MODEL = LB.EMBEDDING_MODEL;
const EMBEDDING_DIMS = 512;
const MAX_BATCH_SIZE = 5; // Small batches — API has payload limits
const MAX_RETRIES = 3;
const INDEX_TIMEOUT_MS = 60000; // indexing runs in background → can wait
// Interactive search: API occasionally hangs 60–127s (~3-8% of calls).
// Fail fast and let hybrid search fall back to FTS instead of blocking the MCP tool call.
const QUERY_TIMEOUT_MS = 8000;
const QUERY_RETRIES = 2;

function callEmbeddings(texts, timeoutMs = INDEX_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({
      model: EMBEDDING_MODEL,
      input: texts,
      dimensions: EMBEDDING_DIMS,
    });

    const req = https.request({
      hostname: API_HOST,
      path: "/v1/embeddings",
      method: "POST",
      headers: {
        "Authorization": "Bearer " + API_KEY,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(data),
      },
      timeout: timeoutMs,
    }, (res) => {
      let body = "";
      res.on("data", (chunk) => body += chunk);
      res.on("end", () => {
        try {
          const json = JSON.parse(body);
          if (json.error) reject(new Error(json.error.message || JSON.stringify(json.error)));
          else if (!json.data || !Array.isArray(json.data)) reject(new Error(`Unexpected API response: missing data array. Body: ${body.substring(0, 200)}`));
          else resolve(json);
        } catch (e) {
          reject(new Error(`Invalid JSON response: ${body.substring(0, 200)}`));
        }
      });
    });

    // Hard deadline: free the socket even if the server keeps trickling bytes
    const hardStop = setTimeout(() => req.destroy(new Error("Request timeout")), timeoutMs);
    req.on("close", () => clearTimeout(hardStop));
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("Request timeout")); });
    req.write(data);
    req.end();
  });
}

// Total deadline (the https `timeout` option is only an idle-socket timeout,
// a slowly trickling response can exceed it).
function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Embedding request timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * @param {string[]} texts
 * @param {object} [opts]
 * @param {number} [opts.retries]   attempts per batch
 * @param {number} [opts.timeoutMs] total deadline per attempt
 * @param {number} [opts.backoffMs] base for exponential backoff
 * @param {Function} [opts.call]    (texts, timeoutMs) => Promise<apiResponse>; injectable for tests
 */
async function embedTexts(texts, opts = {}) {
  const {
    retries = MAX_RETRIES,
    timeoutMs = INDEX_TIMEOUT_MS,
    backoffMs = 1000,
    call = callEmbeddings,
  } = opts;
  const batches = [];
  for (let i = 0; i < texts.length; i += MAX_BATCH_SIZE) {
    batches.push(texts.slice(i, i + MAX_BATCH_SIZE));
  }

  const allEmbeddings = [];
  let totalTokens = 0;

  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    let lastError;

    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const result = await withDeadline(call(batch, timeoutMs), timeoutMs);

        // Sort by index (API may return out of order)
        const sorted = result.data.sort((a, b) => a.index - b.index);
        allEmbeddings.push(...sorted.map(d => new Float32Array(d.embedding)));
        totalTokens += result.usage?.total_tokens || 0;
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        // Exponential backoff (default 1s, 2s, 4s); no wait after the last attempt
        if (attempt < retries - 1) {
          await new Promise(r => setTimeout(r, backoffMs * Math.pow(2, attempt)));
        }
      }
    }

    if (lastError) {
      throw new Error(`Batch ${bi + 1}/${batches.length} failed after ${retries} retries: ${lastError.message}`);
    }

    // Rate limit delay between batches (200ms)
    if (bi < batches.length - 1) {
      await new Promise(r => setTimeout(r, 200));
    }
  }

  return { embeddings: allEmbeddings, totalTokens };
}

async function embedSingle(text) {
  const { embeddings } = await embedTexts([text]);
  return embeddings[0];
}

// For interactive search: worst case ≈ 2 × 8s + 0.3s, then caller falls back to FTS
async function embedQuery(text, opts = {}) {
  const { embeddings } = await embedTexts([text], {
    retries: QUERY_RETRIES,
    timeoutMs: QUERY_TIMEOUT_MS,
    backoffMs: 300,
    ...opts,
  });
  return embeddings[0];
}

// Prepare text for embedding: strip frontmatter, limit length
function prepareTextForEmbedding(content, title = "") {
  // Strip YAML frontmatter
  let text = content.replace(/^---[\s\S]*?---\n?/, "");

  // Prepend title for better context
  if (title) {
    text = title + "\n\n" + text;
  }

  // Truncate to ~2000 words (~3000 tokens) — safe for batch embedding
  const words = text.split(/\s+/);
  if (words.length > 2000) {
    text = words.slice(0, 2000).join(" ");
  }

  return text.trim();
}

module.exports = { embedTexts, embedSingle, embedQuery, prepareTextForEmbedding, EMBEDDING_DIMS, QUERY_TIMEOUT_MS };
