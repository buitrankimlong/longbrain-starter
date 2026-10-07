#!/usr/bin/env node
/**
 * Longbrain v8.0 — Audit Logger
 * Shared utility for all hooks to log actions to session audit file.
 *
 * Audit file: .claude/audit/YYYY-MM-DD-<session>.jsonl
 * Each line = 1 JSON event with timestamp, type, details
 */
"use strict";
const fs = require("fs");
const path = require("path");
const LB = require(path.join(__dirname, "..", "..", "mcp-server", "config"));

const AUDIT_DIR = path.join(LB.CLAUDE_DIR, "audit");

function ensureAuditDir() {
  if (!fs.existsSync(AUDIT_DIR)) {
    fs.mkdirSync(AUDIT_DIR, { recursive: true });
  }
}

function getAuditFilePath(sessionId) {
  const date = new Date().toISOString().slice(0, 10);
  const sid = (sessionId || "unknown").substring(0, 8);
  return path.join(AUDIT_DIR, `${date}-${sid}.jsonl`);
}

/**
 * Log an audit event
 * @param {string} sessionId - Claude Code session ID
 * @param {string} eventType - Type: context_injected, skill_suggested, knowledge_retrieved, tool_used, session_summary
 * @param {object} details - Event-specific data
 */
function logAudit(sessionId, eventType, details) {
  try {
    ensureAuditDir();
    const entry = {
      timestamp: new Date().toISOString(),
      session_id: sessionId,
      event: eventType,
      ...details,
    };
    const filePath = getAuditFilePath(sessionId);
    fs.appendFileSync(filePath, JSON.stringify(entry) + "\n");
  } catch (e) {
    process.stderr.write(`[longbrain-audit] Error: ${e.message}\n`);
  }
}

/**
 * Read audit events for a session
 */
function readAudit(sessionId) {
  try {
    const filePath = getAuditFilePath(sessionId);
    if (!fs.existsSync(filePath)) return [];
    return fs.readFileSync(filePath, "utf-8")
      .trim().split("\n")
      .filter(Boolean)
      .map(line => JSON.parse(line));
  } catch { return []; }
}

/**
 * Generate human-readable audit summary
 */
function generateAuditSummary(sessionId) {
  const events = readAudit(sessionId);
  if (events.length === 0) return "No audit events recorded.";

  const injected = events.filter(e => e.event === "context_injected");
  const skills = events.filter(e => e.event === "skill_suggested");
  const warnings = events.filter(e => e.event === "never_again_injected");

  let summary = `## Longbrain Audit Report — Session ${sessionId}\n\n`;
  summary += `Total events: ${events.length}\n`;
  summary += `Time range: ${events[0].timestamp} → ${events[events.length-1].timestamp}\n\n`;

  if (warnings.length > 0) {
    summary += `### Never-Again Warnings Injected: ${warnings.length}\n`;
    for (const w of warnings) {
      summary += `- ${w.warning_count} warnings injected at ${w.timestamp}\n`;
    }
    summary += "\n";
  }

  if (injected.length > 0) {
    summary += `### Knowledge Injected: ${injected.length} times\n`;
    const allDocs = new Map();
    for (const ev of injected) {
      if (ev.results) {
        for (const r of ev.results) {
          const key = r.file || r.title || "unknown";
          allDocs.set(key, (allDocs.get(key) || 0) + 1);
        }
      }
    }
    for (const [doc, count] of allDocs) {
      summary += `- [${count}x] ${doc}\n`;
    }
    summary += "\n";
  }

  if (skills.length > 0) {
    summary += `### Skills Suggested: ${skills.length} times\n`;
    for (const s of skills) {
      if (s.skills) {
        for (const sk of s.skills) {
          summary += `- ${sk.label} (score: ${sk.score})\n`;
        }
      }
    }
    summary += "\n";
  }

  summary += `### Intent Distribution:\n`;
  const intentCounts = {};
  for (const ev of injected) {
    const intent = ev.intent || "general";
    intentCounts[intent] = (intentCounts[intent] || 0) + 1;
  }
  for (const [intent, count] of Object.entries(intentCounts)) {
    summary += `- ${intent}: ${count} times\n`;
  }

  return summary;
}

/**
 * List recent audit files
 */
function listRecentAudits(days = 7) {
  try {
    ensureAuditDir();
    const files = fs.readdirSync(AUDIT_DIR).filter(f => f.endsWith(".jsonl"));
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);

    return files
      .filter(f => {
        const dateStr = f.substring(0, 10);
        return new Date(dateStr) >= cutoff;
      })
      .sort()
      .reverse()
      .map(f => {
        const events = fs.readFileSync(path.join(AUDIT_DIR, f), "utf-8")
          .trim().split("\n").filter(Boolean);
        return { file: f, event_count: events.length };
      });
  } catch { return []; }
}

module.exports = { logAudit, readAudit, generateAuditSummary, listRecentAudits, AUDIT_DIR };
