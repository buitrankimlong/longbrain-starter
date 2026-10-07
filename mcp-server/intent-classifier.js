/**
 * Longbrain v8.0 — Intent Classifier
 * Detects user task type from message to route knowledge retrieval
 */
"use strict";

const INTENTS = {
  debug: {
    pattern: /fix|bug|error|why\s|crash|fail|broken|not working|lỗi|sửa|hỏng|không chạy|không hoạt động/i,
    tags: ["bug", "fix", "error", "debug"],
    category: "32-LEARNINGS",
    priority: "high",
  },
  deploy: {
    pattern: /deploy|vps|server|ssh|pm2|nginx|docker|scp|build\s+prod|production|triển khai/i,
    tags: ["deploy", "vps", "server", "production"],
    category: null, // search all
    priority: "high",
  },
  impl: {
    pattern: /build|create|implement|setup|add\s+feature|tạo|xây dựng|thêm|how to|làm sao|cách/i,
    tags: ["project", "implementation", "feature"],
    category: null,
    priority: "medium",
  },
  arch: {
    pattern: /design|refactor|structure|organize|architect|thiết kế|cấu trúc|tổ chức/i,
    tags: ["architecture", "design", "refactor"],
    category: null,
    priority: "medium",
  },
  perf: {
    pattern: /faster|slower|performance|bottleneck|optimize|tối ưu|chậm|nhanh/i,
    tags: ["performance", "optimization"],
    category: "32-LEARNINGS",
    priority: "medium",
  },
  research: {
    pattern: /research|tìm hiểu|learn|study|understand|giải thích|explain|what is/i,
    tags: ["knowledge", "research"],
    category: null,
    priority: "low",
  },
};

// Detect project from current working directory or message
function detectProject(message, cwd) {
  // Extract from cwd
  if (cwd) {
    const parts = cwd.replace(/\\/g, "/").split("/");
    const knownProjects = []; // thêm tên project hay làm vào đây nếu muốn
    for (const p of knownProjects) {
      if (parts.some(part => part.toLowerCase() === p.toLowerCase())) return p;
    }
    // Use last meaningful folder
    const last = parts.filter(p => p && !p.match(/^[A-Z]:$/)).pop();
    if (last) return last;
  }
  return null;
}

function classifyIntent(message) {
  if (!message || typeof message !== "string") return { intent: "general", confidence: 0, tags: [] };

  const msgLower = message.toLowerCase();
  let bestIntent = "general";
  let bestConfidence = 0;
  let bestTags = [];
  let bestCategory = null;
  let bestPriority = "low";

  for (const [name, config] of Object.entries(INTENTS)) {
    const matches = msgLower.match(config.pattern);
    if (matches) {
      // Confidence based on number of keyword matches
      const allMatches = msgLower.match(new RegExp(config.pattern.source, "gi")) || [];
      const confidence = Math.min(1.0, 0.5 + allMatches.length * 0.15);

      if (confidence > bestConfidence) {
        bestIntent = name;
        bestConfidence = confidence;
        bestTags = config.tags;
        bestCategory = config.category;
        bestPriority = config.priority;
      }
    }
  }

  return {
    intent: bestIntent,
    confidence: bestConfidence,
    tags: bestTags,
    category: bestCategory,
    priority: bestPriority,
  };
}

// Build search queries from intent
function buildSearchQueries(message, intent) {
  const queries = [];

  // Primary: original message (truncated)
  const msgShort = message.substring(0, 200).trim();
  queries.push({ query: msgShort, category: intent.category, boostTags: intent.tags });

  // Secondary: intent-specific keywords
  if (intent.tags.length > 0) {
    queries.push({ query: intent.tags.join(" "), category: intent.category, boostTags: intent.tags });
  }

  return queries;
}

module.exports = { classifyIntent, buildSearchQueries, detectProject, INTENTS };
