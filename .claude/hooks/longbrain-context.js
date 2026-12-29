#!/usr/bin/env node
/**
 * Longbrain Auto-Context Hook
 * UserPromptSubmit hook - tự động search vault trước mỗi message
 *
 * Input (stdin): JSON từ Claude Code { prompt, cwd, session_id, ... }
 * Output (stdout): Context text → Claude nhận qua <user-prompt-submit-hook>
 */

"use strict";
const fs = require("fs");
const path = require("path");
const LB = require(path.join(__dirname, "..", "..", "mcp-server", "config"));
const { logAudit } = require("./longbrain-audit");

// --- Config ---
const VAULT_DIR = LB.VAULT_DIR;
const NEVER_AGAIN_INDEX = path.join(VAULT_DIR, "00-NEVER-AGAIN", "index.md");

const KNOWLEDGE_CATS = [
  "01-AI-FOUNDATIONS", "02-AGENT-FRAMEWORKS", "03-LLM-MODELS",
  "04-PROTOCOLS", "05-PLATFORMS", "06-KNOWLEDGE-MEMORY",
  "07-MARKETING", "08-SALES", "09-CONTENT-PRODUCTION", "10-EMAIL-MARKETING",
  "11-SYSTEM-DESIGN", "12-DEPLOYMENT", "13-PACKAGING", "14-CLAUDE-CODE",
  "15-OBSIDIAN-BRAIN", "16-VIETNAM-MARKET", "17-AI-MODELS-CATALOG",
  "18-TOOLS-CATALOG", "19-BUSINESS-AGENCY", "20-TRENDS-RESOURCES",
];

// Stop words (Vietnamese + English)
const STOP = new Set([
  // English
  "the","a","an","is","it","to","do","how","what","where","when","why",
  "can","could","should","would","will","for","with","this","that","from",
  "into","about","and","or","but","in","on","at","by","of","up","as","be",
  "my","me","i","we","you","he","she","they","are","was","were","has","have",
  "had","not","get","use","all","new","add","fix","run","let","now","one",
  "make","help","need","want","try","see","also","just","more","then","than",
  "its","our","their","there","here","does","did","very","too","only","any",
  "so","no","yes","ok","hi","hey","please","thanks","hello",
  // Vietnamese common
  "tôi","bạn","của","và","là","có","cho","với","trong","một","các","này",
  "đó","như","làm","hãy","được","không","hay","thì","vào","ra","lại","đã",
  "sẽ","đây","khi","nếu","thế","nào","gì","xem","tất","cả","để","về","bị",
  "theo","từ","trên","dưới","sau","trước","nên","vì","đến","cần","muốn",
  "mình","họ","ta","chúng","còn","rồi","nhưng","mà","hoặc","cũng","vẫn",
  "giúp","hỏi","nói","thêm","xóa","tìm","tạo","update","build","check",
]);

// --- Helpers ---
function extractKeywords(text) {
  return text
    .toLowerCase()
    .replace(/[^\w\s\u00C0-\u024F\u1E00-\u1EFF]/g, " ")
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOP.has(w))
    .slice(0, 10);
}

// File cache with mtime-based invalidation (avoids re-reading on every message)
const _fileCache = new Map(); // path -> { mtime, content }
function readSafe(filePath) {
  try {
    const stat = fs.statSync(filePath);
    const cached = _fileCache.get(filePath);
    if (cached && cached.mtime >= stat.mtimeMs) return cached.content;
    const content = fs.readFileSync(filePath, "utf-8");
    _fileCache.set(filePath, { mtime: stat.mtimeMs, content });
    return content;
  } catch { return null; }
}

function getSnippet(content, keywords) {
  const lines = content.split("\n");
  for (const line of lines) {
    const l = line.trim();
    if (l.length < 10 || l.startsWith("---") || l.startsWith("tags:") || l.startsWith("#")) continue;
    if (keywords.some(kw => l.toLowerCase().includes(kw))) {
      return l.length > 160 ? l.substring(0, 157) + "..." : l;
    }
  }
  // Fallback: first non-header line with content
  for (const line of lines) {
    const l = line.trim();
    if (l.length > 20 && !l.startsWith("---") && !l.startsWith("#") && !l.startsWith("tags:")) {
      return l.length > 160 ? l.substring(0, 157) + "..." : l;
    }
  }
  return "";
}

function searchDir(dirPath, keywords, categoryLabel) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;

  let files;
  try { files = fs.readdirSync(dirPath); } catch { return results; }

  for (const file of files) {
    // Skip MOC files (e.g. "01 Nen Tang AI.md") and non-md files
    if (!file.endsWith(".md") && !file.endsWith(".txt")) continue;
    if (/^\d{2}\s/.test(file)) continue; // skip MOC files like "01 Nen Tang AI.md"

    const content = readSafe(path.join(dirPath, file));
    if (!content) continue;

    const lower = content.toLowerCase();
    const nameLower = file.toLowerCase();
    let score = 0;
    const matched = new Set();

    for (const kw of keywords) {
      if (nameLower.includes(kw)) { score += 12; matched.add(kw); }
      const count = (lower.match(new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length;
      if (count > 0) { score += Math.min(count * 2, 8); matched.add(kw); }
    }

    // Must match at least 1 keyword meaningfully, or 2+ keywords
    if (matched.size === 0) continue;
    if (matched.size === 1 && score < 12) continue;

    results.push({
      file: file.replace(/(-Knowledge)?\.md$/, "").replace(/-/g, " "),
      filename: file,
      score,
      snippet: getSnippet(content, keywords),
      category: categoryLabel,
    });
  }

  return results;
}

// v8.0: Intent Classifier — detect what user is doing
const INTENTS = {
  debug:    { pattern: /fix|bug|error|why\s|crash|fail|broken|not working|lỗi|sửa|hỏng|không chạy|không hoạt động/i, tags: ["bug","fix","error"], focusLearnings: true },
  deploy:   { pattern: /deploy|vps|server|ssh|pm2|nginx|docker|scp|build\s+prod|triển khai/i, tags: ["deploy","vps","server"], focusLearnings: true },
  impl:     { pattern: /build|create|implement|setup|add\s+feature|tạo|xây dựng|thêm/i, tags: ["project","implementation"], focusLearnings: false },
  arch:     { pattern: /design|refactor|structure|organize|architect|thiết kế|cấu trúc/i, tags: ["architecture","design"], focusLearnings: false },
  perf:     { pattern: /faster|slower|performance|bottleneck|optimize|tối ưu|chậm/i, tags: ["performance","optimization"], focusLearnings: true },
  research: { pattern: /research|tìm hiểu|learn|study|what is|giải thích|explain/i, tags: ["knowledge","research"], focusLearnings: false },
};

function classifyIntent(prompt) {
  const p = prompt.toLowerCase();
  for (const [name, config] of Object.entries(INTENTS)) {
    if (config.pattern.test(p)) {
      return { intent: name, ...config };
    }
  }
  return { intent: "general", tags: [], focusLearnings: false };
}

// v8.0: Recency boost — files with recent dates rank higher
function getFileRecency(filename) {
  const dateMatch = filename.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dateMatch) return 0;
  const fileDate = new Date(dateMatch[1], dateMatch[2] - 1, dateMatch[3]);
  const daysOld = (Date.now() - fileDate.getTime()) / (1000 * 60 * 60 * 24);
  return Math.exp(-0.023 * Math.max(0, daysOld)); // 30-day half-life
}

function searchVault(keywords, maxResults = 5, intent = null) {
  const all = [];

  // v8.0: Intent-aware search order
  // For debug/deploy/perf → search learnings FIRST (more relevant)
  if (intent && intent.focusLearnings) {
    all.push(...searchDir(path.join(VAULT_DIR, "32-LEARNINGS"), keywords, "learning"));
    // Also search decisions (may have relevant deploy/arch decisions)
    all.push(...searchDir(path.join(VAULT_DIR, "35-DECISIONS"), keywords, "decision"));
    // Then knowledge
    for (const cat of KNOWLEDGE_CATS) {
      all.push(...searchDir(path.join(VAULT_DIR, cat), keywords, "knowledge"));
    }
    all.push(...searchDir(path.join(VAULT_DIR, "30-PROJECTS"), keywords, "project"));
  } else {
    // Default: search knowledge first, then projects, then learnings
    for (const cat of KNOWLEDGE_CATS) {
      all.push(...searchDir(path.join(VAULT_DIR, cat), keywords, "knowledge"));
    }
    all.push(...searchDir(path.join(VAULT_DIR, "30-PROJECTS"), keywords, "project"));
    all.push(...searchDir(path.join(VAULT_DIR, "32-LEARNINGS"), keywords, "learning"));
  }

  // v8.0: Apply intent tag boost + recency boost
  if (intent && intent.tags.length > 0) {
    for (const r of all) {
      // Tag boost: if filename/content contains intent tags
      const nameLower = (r.filename || "").toLowerCase();
      const snippetLower = (r.snippet || "").toLowerCase();
      for (const tag of intent.tags) {
        if (nameLower.includes(tag) || snippetLower.includes(tag)) {
          r.score += 5; // boost for intent tag match
        }
      }
      // Recency boost
      r.recency = getFileRecency(r.filename || "");
      r.score += r.recency * 8; // recency adds up to 8 points
    }
  }

  return all.sort((a, b) => b.score - a.score).slice(0, maxResults);
}

// Detect "new project" intent — match both Unicode and ASCII-folded variants
function isNewProjectIntent(prompt) {
  const p = prompt.toLowerCase();
  // Normalize: remove diacritics for ASCII comparison
  const ascii = p.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  const patterns = [
    // Vietnamese (normalized)
    /bat\s*dau\s*du\s*an/,
    /khoi\s*tao\s*(project|du\s*an)/,
    /tao\s*(moi\s*)?(project|du\s*an)/,
    // English
    /start\s*new\s*project/,
    /init\s*(project|new)/,
    /new\s*project/,
    /create\s*(new\s*)?project/,
  ];
  return patterns.some(r => r.test(ascii));
}

// --- Skill/Agent Auto-Router ---
// Map natural language → skill/agent recommendations
const SKILL_ROUTES = [
  // Security
  { keywords: ["security","bảo mật","xss","injection","owasp","token leak","secret","vulnerability","lỗ hổng"],
    skill: "security-review", agent: "security-reviewer", label: "Security review & OWASP checklist" },
  // Build errors
  { keywords: ["build fail","build error","typescript error","type error","compile","tsc","lỗi build","không build được"],
    skill: null, agent: "build-error-resolver", label: "Fix build errors (1 lỗi/lần, không refactor oan)" },
  // Code review
  { keywords: ["review code","code review","kiểm tra code","xem lại code","review pr","pull request"],
    skill: null, agent: "typescript-reviewer", label: "Code review với severity levels", command: "/code-review" },
  // Planning
  { keywords: ["plan","lên kế hoạch","thiết kế","architecture","kiến trúc","design system","feature mới","tính năng mới"],
    skill: null, agent: "planner", label: "Implementation plan (Opus, sized phases)", command: "/plan" },
  // Database
  { keywords: ["database","postgresql","prisma","migration","schema","query slow","n+1","index","sql"],
    skill: "prisma-patterns", agent: "database-reviewer", label: "Database review & Prisma patterns" },
  // Deploy
  { keywords: ["deploy","vps","docker","ci/cd","production","rollback","pm2","nginx","ssl"],
    skill: "deployment-patterns", agent: null, label: "Deployment patterns & Docker" },
  // API design
  { keywords: ["api","endpoint","rest","pagination","response format","route","controller"],
    skill: "api-design", agent: null, label: "REST API design conventions" },
  // Testing
  { keywords: ["test","tdd","coverage","jest","pytest","vitest","e2e","playwright test"],
    skill: "tdd-workflow", agent: null, label: "TDD workflow (RED→GREEN→REFACTOR)" },
  // Refactor
  { keywords: ["refactor","dead code","cleanup","dọn code","xóa code thừa","unused"],
    skill: null, agent: "refactor-cleaner", label: "Dead code detection & safe removal", command: "/refactor-clean" },
  // Python review
  { keywords: ["python review","review python","kiểm tra python","ruff","mypy","bandit"],
    skill: "python-patterns", agent: "python-reviewer", label: "Python review (ruff/mypy/bandit)" },
  // Facebook / Social
  { keywords: ["facebook","fanpage","fb post","social media","đăng bài","auto post","spy","đối thủ"],
    skill: "content-engine", agent: null, label: "Content engine & social publishing" },
  // Scraping
  { keywords: ["scrape","cào","crawl","selenium","playwright scrape","beautifulsoup","apify"],
    skill: "data-scraper-agent", agent: null, label: "Web scraping agent patterns" },
  // LLM / AI cost
  { keywords: ["cost","chi phí","tiết kiệm","token","budget","model routing","giá","đắt","rẻ"],
    skill: "cost-aware-llm-pipeline", agent: null, label: "LLM cost optimization & model routing" },
  // Content writing
  { keywords: ["viết bài","content","article","blog","rewrite","viết lại","copywriting","marketing content"],
    skill: "article-writing", agent: null, label: "Article writing & brand voice" },
  // Docker
  { keywords: ["docker","compose","container","dockerfile","volume","network docker"],
    skill: "docker-patterns", agent: null, label: "Docker Compose patterns & security" },
  // Git workflow
  { keywords: ["git","commit","branch","merge","conflict","rebase","cherry-pick"],
    skill: "git-workflow", agent: null, label: "Git workflow & conventional commits" },
  // Frontend
  { keywords: ["react","nextjs","next.js","component","tailwind","frontend","ui","css","layout"],
    skill: "frontend-patterns", agent: null, label: "React/Next.js frontend patterns" },
  // Backend
  { keywords: ["backend","server","middleware","cache","redis","queue","rate limit","auth"],
    skill: "backend-patterns", agent: null, label: "Backend patterns (cache, auth, queue)" },
  // MCP
  { keywords: ["mcp","mcp server","tool server","protocol","context protocol"],
    skill: "mcp-server-patterns", agent: null, label: "MCP server build patterns" },
  // Automation loops
  { keywords: ["automation","tự động","pipeline","loop","batch","schedule","cron","chạy tự động"],
    skill: "autonomous-loops", agent: "loop-operator", label: "Autonomous loop patterns" },
  // Silent failures
  { keywords: ["silent fail","catch rỗng","empty catch","lỗi ẩn","không báo lỗi","swallow error"],
    skill: null, agent: "silent-failure-hunter", label: "Hunt silent failures & empty catches" },
  // Session management
  { keywords: ["save session","lưu session","tiếp tục","resume","context mất","compact"],
    skill: "strategic-compact", agent: null, label: "Strategic compact & session save", command: "/save-session" },
  // Design / UI
  { keywords: ["design","figma","design system","color","typography","spacing","design.md","brand"],
    skill: "design-system", agent: null, label: "Design system & DESIGN.md format" },
  // FastAPI
  { keywords: ["fastapi","uvicorn","pydantic","async api"],
    skill: "fastapi-patterns", agent: null, label: "FastAPI patterns & security" },
  // Redis
  { keywords: ["redis","cache","caching","session store","pub sub"],
    skill: "redis-patterns", agent: null, label: "Redis caching patterns" },
  // SEO
  { keywords: ["seo","search engine","meta tag","sitemap","ranking","google search"],
    skill: "seo", agent: null, label: "SEO optimization patterns" },
  // Video
  { keywords: ["video","ffmpeg","remotion","manim","render video","edit video"],
    skill: "video-editing", agent: null, label: "Video editing & generation" },
];

// Khớp NGUYÊN TỪ trên chuỗi đã bỏ dấu. Trước đây dùng includes() nên "giá" (→ "gia")
// khớp cả "giải", "giao", "giám"; "rẻ" (→ "re") khớp "trên"; "ui" khớp "build"…
// → skill cost-aware-llm-pipeline bị gợi ý sai rất nhiều.
function hasWholeWord(textNorm, kwNorm) {
  const esc = kwNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(textNorm);
}

function matchSkillRoutes(prompt) {
  const p = prompt.toLowerCase();
  // Normalize Vietnamese diacritics for matching
  const pNorm = p.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");

  const matches = [];
  for (const route of SKILL_ROUTES) {
    let score = 0;
    for (const kw of route.keywords) {
      const kwNorm = kw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
      if (hasWholeWord(pNorm, kwNorm)) score += kw.includes(" ") ? 3 : 2; // multi-word = higher score
    }
    if (score >= 2) matches.push({ ...route, score });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 3);
}

// --- Related knowledge: SQLite FTS + IDF relevance bar (lib/vault-search.js) ---
// Falls back to the old regex file scan only if the DB can't be opened.
const { searchVaultFts } = require("./lib/vault-search");
const { isSaveCommand, buildSaveBlock } = require("./lib/save-command");
const { handlePrompt } = require("./lib/autopilot");
const CATEGORY_LABEL = { "32-LEARNINGS": "learning", "30-PROJECTS": "project", "35-DECISIONS": "decision" };

function findRelated(prompt, fallbackKeywords, intent) {
  const fts = searchVaultFts(prompt, 5);
  if (fts !== null) {
    return {
      results: fts.map((r) => ({ file: r.title, snippet: r.snippet, score: r.score, recency: r.recency, category: CATEGORY_LABEL[r.category] || "knowledge" })),
      kwDisplay: [...new Set(fts.flatMap((r) => r.matched))].slice(0, 6).join(", "),
    };
  }
  return { results: searchVault(fallbackKeywords, 5, intent), kwDisplay: fallbackKeywords.slice(0, 5).join(", ") };
}

// --- Never-Again: only what is relevant to this prompt (IDF scoring, see lib/never-again.js) ---
// Injecting all items cost ~17KB per prompt (43 items).
const { parseNeverAgain, buildNeverAgainBlock } = require("./lib/never-again");

const { isFollowUp, cleanResults, loadSeen, saveSeen } = require("./lib/inject-filter");

function loadNeverAgainWarnings(prompt = "", exclude = new Set()) {
  try {
    return buildNeverAgainBlock(parseNeverAgain(fs.readFileSync(NEVER_AGAIN_INDEX, "utf-8")), prompt, undefined, { exclude });
  } catch {
    return "";
  }
}

// v8.2: session continuity — see lib/checkpoint.js (per-path key, first prompt only, no shared roots)
const { checkpointBlockFor } = require("./lib/checkpoint");

// --- Main ---
async function main() {
  let input = "";
  process.stdin.setEncoding("utf-8");
  for await (const chunk of process.stdin) input += chunk;

  let prompt = "", cwd = "", sessionId = "", permissionMode = "";
  try {
    const data = JSON.parse(input);
    prompt = data.prompt || data.message || "";
    cwd = data.cwd || "";
    sessionId = data.session_id || "";
    permissionMode = data.permission_mode || "";
  } catch {
    process.exit(0);
  }

  // v8.4: từ khoá "tulam" / "tự làm" → CHẾ ĐỘ TỰ LÀM qua đêm (lib/autopilot.js)
  const autopilotBlock = handlePrompt(prompt, sessionId, permissionMode, Date.now());
  if (autopilotBlock) {
    process.stdout.write(autopilotBlock, () => process.exit(0));
    return;
  }

  // v8.3: từ khoá "longbrain" / "long-brain" → lệnh LƯU TOÀN BỘ PHIÊN (lib/save-command.js)
  if (isSaveCommand(prompt)) {
    process.stdout.write(buildSaveBlock(), () => process.exit(0));
    return;
  }

  // Skip trivial prompts (lowered from 10 to 5 for short queries like "cache?")
  if (prompt.trim().length < 5) process.exit(0);

  // Câu nối tiếp ngắn ("gửi", "ok làm tiếp đi") → không chèn; mục đã chèn trong phiên → không chèn lại
  if (isFollowUp(prompt)) process.exit(0);
  const seen = loadSeen(sessionId);

  const neverAgainBlock = loadNeverAgainWarnings(prompt, seen.na);
  for (const id of neverAgainBlock.match(/^! \[(NA-\d+)\]/gm) || []) seen.na.add(id.slice(3, -1));

  // v8.0: Load session checkpoint for continuity (if first message in session)
  const checkpointBlock = checkpointBlockFor({ cwd, sessionId });

  // --- Detect "new project" intent → inject folder name ---
  if (isNewProjectIntent(prompt) && cwd) {
    const folderName = path.basename(cwd);
    let out = neverAgainBlock;
    out += `[LONGBRAIN] PHAT HIEN Y DINH TAO DU AN MOI\n`;
    out += `TEN_FOLDER_HIEN_TAI: "${folderName}"\n`;
    out += `DUONG_DAN: ${cwd}\n\n`;
    out += `→ Dung folderName nay lam ten du an, KHONG hoi user.\n`;
    out += `→ Goi ngay: init_project("${folderName}", mo_ta, stack, client)\n`;
    out += `→ Sau do: get_context_for_task(mo_ta) de tim kien thuc lien quan.`;
    process.stdout.write(out);
    return;
  }

  const keywords = extractKeywords(prompt);

  // v8.0: Classify intent
  const intent = classifyIntent(prompt);

  // If no useful keywords but have warnings, still inject them
  if (keywords.length < 1) {
    saveSeen(sessionId, seen);
    if (neverAgainBlock) {
      process.stdout.write(neverAgainBlock, () => process.exit(0));
    } else {
      process.exit(0);
    }
    return;
  }

  // v8.0: Add intent tags to keywords for better search
  const searchKeywords = [...keywords];
  if (intent.tags.length > 0) {
    for (const tag of intent.tags) {
      if (!searchKeywords.includes(tag)) searchKeywords.push(tag);
    }
  }

  const found = findRelated(prompt, searchKeywords, intent);
  const results = cleanResults(found.results, seen.files);
  const kwDisplay = found.kwDisplay;
  for (const r of results) seen.files.add(r.file);
  saveSeen(sessionId, seen);

  // Build output
  let out = neverAgainBlock + checkpointBlock;

  if (results.length > 0) {
    out += `[LONGBRAIN] Tim thay kien thuc lien quan (tu khoa: "${kwDisplay}"):\n`;

    for (const r of results) {
      const icon = { learning: "L", project: "P", decision: "D" }[r.category] || "K";
      out += `\n[${icon}] ${r.file}`;
      if (r.snippet) out += `\n    ${r.snippet}`;
    }

    out += `\n(Bai cu co the da loi thoi: luat trong rules/bo nho thang. Doc them: get_knowledge_file.)`;
  }

  // --- v8.0: Smarter skill routing (less spammy) ---
  // Only suggest skills when confidence is high (score >= 3)
  const skillMatches = matchSkillRoutes(prompt).filter(m => m.score >= 3);
  if (skillMatches.length > 0 && skillMatches.length <= 2) { // Max 2 suggestions
    out += `\n\n[SKILL-ROUTER] CHI THI BAT BUOC — doc CLAUDE.md quy tac [SKILL-ROUTER]:`;
    for (const m of skillMatches) {
      const parts = [];
      if (m.skill) parts.push(`PHAI doc: ~/.claude/skills/ecc/${m.skill}/SKILL.md`);
      if (m.agent) parts.push(`PHAI dung agent: ${m.agent}`);
      if (m.command) parts.push(`command: ${m.command}`);
      out += `\n  → ${m.label}`;
      out += `\n    ${parts.join(" | ")}`;
    }
    out += `\n  KHONG hoi user, CU LAM THEO — user da cau hinh san.`;
  }

  // v8.0: Audit logging — record what was injected
  if (sessionId) {
    if (neverAgainBlock) {
      logAudit(sessionId, "never_again_injected", { warning_count: (neverAgainBlock.match(/^!/gm) || []).length });
    }
    if (results.length > 0) {
      logAudit(sessionId, "context_injected", {
        intent: intent.intent,
        keyword_count: searchKeywords.length,
        results: results.map(r => ({ file: r.file, category: r.category, score: r.score, recency: r.recency || 0 })),
      });
    }
    if (skillMatches.length > 0) {
      logAudit(sessionId, "skill_suggested", {
        skills: skillMatches.map(m => ({ label: m.label, score: m.score, skill: m.skill, agent: m.agent })),
      });
    }
  }

  if (out.trim()) {
    process.stdout.write(out, () => process.exit(0));
  } else {
    process.exit(0);
  }
}

if (require.main === module) {
  main().catch(e => { process.stderr.write(`[longbrain-context] ${e.message}\n`); process.exit(0); });
}

module.exports = { parseNeverAgain, buildNeverAgainBlock, extractKeywords, matchSkillRoutes, hasWholeWord };
