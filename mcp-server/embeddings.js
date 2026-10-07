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
const MAX_BATCH_SIZE = 5; // Small batches — API API has payload limits
const MAX_RETRIES = 3;

function callEmbeddings(texts) {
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
      timeout: 60000, // 60s timeout for large batches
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

    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("Request timeout")); });
    req.write(data);
    req.end();
  });
}

async function embedTexts(texts, retries = MAX_RETRIES) {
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
        const result = await callEmbeddings(batch);

        // Sort by index (API may return out of order)
        const sorted = result.data.sort((a, b) => a.index - b.index);
        allEmbeddings.push(...sorted.map(d => new Float32Array(d.embedding)));
        totalTokens += result.usage?.total_tokens || 0;
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        // Exponential backoff: 1s, 2s, 4s
        await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)));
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

module.exports = { embedTexts, embedSingle, prepareTextForEmbedding, EMBEDDING_DIMS };
