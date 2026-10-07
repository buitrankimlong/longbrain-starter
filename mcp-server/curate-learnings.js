#!/usr/bin/env node
/**
 * Longbrain v8.1 — Auto-Learning Curation Script
 * Phân tích 144 auto-learning files, xóa noise, giữ giá trị.
 *
 * Noise patterns:
 * - "Fix: Runtime error" (generic, no context)
 * - "SSH config" / "Environment variables (.env)" / "Config file" (repetitive)
 * - Decisions that are just pattern-matched fragments
 * - Files with only 0-1 items
 *
 * Quality scoring:
 * - Each item starts at 1 point
 * - Noise items = 0 points
 * - Specific bug fixes (with actual error + fix) = 2 points
 * - Learnings with commands/context = 2 points
 * - File score = sum(item scores) / total items
 * - Delete if score < 0.3 (>70% noise)
 */

"use strict";
const fs = require("fs");
const path = require("path");
const LB = require("./config");

const LEARNINGS_DIR = path.join(LB.VAULT_DIR, "32-LEARNINGS");

// ─── Noise Patterns ───────────────────────────────────────────────────────────

const NOISE_TITLES = [
  /^Fix: Runtime error$/,
  /^Fix error in: cd\b/,
  /^Fix error in: git\b/,
  /^Fix error in: node -e\b/,
  /^Fix exit code \d+: node -e/,
  /^Fix exit code \d+: cd /,
  /^SSH config$/,
  /^Environment variables \(\.env\)$/,
  /^Config file$/,
  /^Config: .*$/,  // Generic config titles
  /^npm install/,  // Just npm install logs
];

const NOISE_DECISIONS = [
  /^- \[ \]/,           // Unchecked checkbox = not a real decision
  /^\| Component \|/,   // Table header, not a decision
  /^Câu hỏi rất hay/,   // Question, not decision
  /^1\. \*\*V98/,       // Question about V98
];

const DUPLICATE_NOISE = new Set([
  "Fix: Runtime error",
  "SSH config",
  "Environment variables (.env)",
  "Config file",
]);

// ─── Analysis ─────────────────────────────────────────────────────────────────

function analyzeFile(filePath) {
  const content = fs.readFileSync(filePath, "utf-8");
  const filename = path.basename(filePath);

  // Only process auto-learnings
  if (!content.includes("auto-learning")) {
    return { filename, type: "manual", action: "keep", reason: "manual learning" };
  }

  // Extract items
  const items = [];
  const itemRegex = /^## \[(\w+)\] (.+)$/gm;
  let match;
  while ((match = itemRegex.exec(content)) !== null) {
    items.push({ type: match[1], title: match[2].trim() });
  }

  // Check metadata sections
  const hasGoals = /^## Mục tiêu session/m.test(content);
  const hasFiles = /^## Files đã thay đổi/m.test(content);
  const hasMcp = /^## Longbrain tools đã dùng/m.test(content);
  const mcpCount = (content.match(/^- `\w+`:/gm) || []).length;
  const fileCount = (content.match(/^- `(?:Write|Edit|NotebookEdit)`/gm) || []).length;

  if (items.length === 0) {
    // File with only metadata (goals, files, mcp tools)
    if (mcpCount >= 2 || fileCount >= 3) {
      return { filename, type: "auto", items: 0, action: "keep", reason: "useful metadata (MCP tools/file changes)", score: 0.5 };
    }
    return { filename, type: "auto", items: 0, action: "delete", reason: "no items, minimal metadata", score: 0 };
  }

  // Score each item
  let totalScore = 0;
  let noiseCount = 0;
  const itemDetails = [];

  for (const item of items) {
    let score = 1; // base
    let isNoise = false;

    // Check noise patterns
    if (item.type === "BugFix") {
      if (NOISE_TITLES.some(p => p.test(item.title))) {
        score = 0;
        isNoise = true;
      } else if (item.title.length > 30) {
        score = 2; // specific bug fix
      }
    } else if (item.type === "Config") {
      if (DUPLICATE_NOISE.has(item.title)) {
        score = 0;
        isNoise = true;
      }
    } else if (item.type === "Decision") {
      if (NOISE_DECISIONS.some(p => p.test(item.title))) {
        score = 0;
        isNoise = true;
      }
    } else if (item.type === "Learning") {
      if (item.title.length > 40) {
        score = 2; // specific learning
      }
    } else if (item.type === "BashSuccess") {
      score = 0.5; // low value — just a command that ran
    }

    if (isNoise) noiseCount++;
    totalScore += score;
    itemDetails.push({ ...item, score, isNoise });
  }

  const avgScore = totalScore / items.length;
  const noiseRatio = noiseCount / items.length;

  // Decision logic
  let action, reason;
  if (noiseRatio >= 0.8 && items.length <= 3) {
    action = "delete";
    reason = `${Math.round(noiseRatio*100)}% noise (${noiseCount}/${items.length} items)`;
  } else if (noiseRatio >= 0.7 && avgScore < 0.3) {
    action = "delete";
    reason = `low quality (avg score ${avgScore.toFixed(2)}, ${Math.round(noiseRatio*100)}% noise)`;
  } else if (noiseCount > 0) {
    action = "clean";  // Remove noise items, keep good ones
    reason = `${Math.round(noiseRatio*100)}% noise — remove ${noiseCount} noise items, keep ${items.length - noiseCount} good`;
  } else {
    action = "keep";
    reason = `clean (${items.length} items, no noise)`;
  }

  return {
    filename, type: "auto", items: items.length,
    noiseCount, noiseRatio: Math.round(noiseRatio * 100),
    avgScore: avgScore.toFixed(2), action, reason,
    itemDetails,
  };
}

function cleanFile(filePath, analysis) {
  const content = fs.readFileSync(filePath, "utf-8");
  const lines = content.split("\n");
  const noiseTitles = new Set(
    analysis.itemDetails.filter(i => i.isNoise).map(i => `## [${i.type}] ${i.title}`)
  );

  // Remove noise sections (from ## [Type] to next ## or ---)
  const cleanedLines = [];
  let skipping = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith("## [")) {
      if (noiseTitles.has(line.trim())) {
        skipping = true;
        continue;
      } else {
        skipping = false;
      }
    } else if (skipping && (line.startsWith("## ") || line === "---")) {
      skipping = false;
      // Keep separator if it's before a non-noise section
      if (line === "---" && i + 1 < lines.length && lines[i + 1].startsWith("## [")) {
        const nextTitle = lines[i + 1].trim();
        if (noiseTitles.has(nextTitle)) {
          continue; // skip separator too
        }
      }
    }

    if (!skipping) {
      cleanedLines.push(line);
    }
  }

  // Remove consecutive blank lines and separators
  const finalLines = [];
  for (let i = 0; i < cleanedLines.length; i++) {
    const line = cleanedLines[i];
    const prev = finalLines[finalLines.length - 1];
    if (line === "---" && prev === "---") continue;
    if (line === "" && prev === "") continue;
    if (line === "---" && prev === "") continue;
    finalLines.push(line);
  }

  // Update item count in header
  const remaining = analysis.items - analysis.noiseCount;
  const result = finalLines.join("\n")
    .replace(/Items: \d+/, `Items: ${remaining} (curated from ${analysis.items})`);

  fs.writeFileSync(filePath, result, "utf-8");
  return remaining;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

function main() {
  const files = fs.readdirSync(LEARNINGS_DIR)
    .filter(f => f.endsWith(".md"))
    .map(f => path.join(LEARNINGS_DIR, f));

  console.log(`Analyzing ${files.length} learning files...\n`);

  const results = files.map(f => analyzeFile(f));

  const autoFiles = results.filter(r => r.type === "auto");
  const toDelete = autoFiles.filter(r => r.action === "delete");
  const toClean = autoFiles.filter(r => r.action === "clean");
  const toKeep = autoFiles.filter(r => r.action === "keep");
  const manual = results.filter(r => r.type === "manual");

  console.log("=== CURATION PLAN ===");
  console.log(`Manual learnings (untouched): ${manual.length}`);
  console.log(`Auto-learnings analyzed: ${autoFiles.length}`);
  console.log(`  DELETE (pure noise): ${toDelete.length}`);
  console.log(`  CLEAN (remove noise items): ${toClean.length}`);
  console.log(`  KEEP (good quality): ${toKeep.length}`);

  // Show what will be deleted
  if (toDelete.length > 0) {
    console.log("\n--- FILES TO DELETE ---");
    toDelete.forEach(r => console.log(`  ${r.filename} — ${r.reason}`));
  }

  if (toClean.length > 0) {
    console.log("\n--- FILES TO CLEAN ---");
    toClean.forEach(r => console.log(`  ${r.filename} — ${r.reason}`));
  }

  // Execute with --execute flag
  if (process.argv.includes("--execute")) {
    console.log("\n=== EXECUTING CURATION ===");

    let deleted = 0, cleaned = 0, itemsRemoved = 0;

    for (const r of toDelete) {
      const fp = path.join(LEARNINGS_DIR, r.filename);
      fs.unlinkSync(fp);
      deleted++;
    }

    for (const r of toClean) {
      const fp = path.join(LEARNINGS_DIR, r.filename);
      const remaining = cleanFile(fp, r);
      cleaned++;
      itemsRemoved += r.noiseCount;
    }

    console.log(`\nDone!`);
    console.log(`  Files deleted: ${deleted}`);
    console.log(`  Files cleaned: ${cleaned}`);
    console.log(`  Noise items removed: ${itemsRemoved}`);
    console.log(`  Total files remaining: ${files.length - deleted}`);
  } else {
    console.log("\nDry run. Use --execute to apply changes.");
  }
}

main();
