/**
 * Longbrain hooks — session checkpoints (written by the Stop hook, shown by the context hook).
 *
 * Checkpoints used to be keyed by folder NAME, and many sessions start in one
 * shared parent folder, so every session overwrote one file and the next prompt was shown
 * another session's work. Now: keyed by full path, never shown in shared roots, never the
 * current session's own checkpoint, and only on the first prompt of a session.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { CLAUDE_DIR } = require("../../../mcp-server/config");

const DEFAULT_DIRS = {
  checkpointDir: path.join(CLAUDE_DIR, "checkpoints"),
  stateDir: path.join(CLAUDE_DIR, "session-state"),
};
const MAX_AGE_DAYS = 7;
// Folders that hold many unrelated projects — a "previous session" there means nothing
const GENERIC_DIR_NAMES = new Set(["projects", "desktop", "documents", "downloads", "users", "source", "repos", "code"]);
const SCRATCH_PATH = /[\\/](AppData[\\/]Local[\\/]Temp|tmp)[\\/]/i;

const norm = (p) => path.resolve(String(p || "")).replace(/[\\/]+$/, "").toLowerCase();

function isGenericRoot(cwd) {
  const p = norm(cwd);
  // Drive root: "C:\" normalises to "c:" (don't resolve "c:" again — on Windows that means "cwd of drive C")
  if (!p || /^[a-z]:$/.test(p) || p === "/") return true;
  if (p === norm(os.homedir())) return true;
  return GENERIC_DIR_NAMES.has(path.basename(p));
}

function checkpointKey(cwd) {
  return norm(cwd).replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").slice(-120);
}

function saveCheckpoint(cwd, checkpoint, dirs = DEFAULT_DIRS) {
  fs.mkdirSync(dirs.checkpointDir, { recursive: true });
  const key = checkpointKey(cwd);
  const day = new Date().toISOString().slice(0, 10);
  const json = JSON.stringify(checkpoint, null, 2);
  // Dated history copy always; "latest" only where it can be shown
  fs.writeFileSync(path.join(dirs.checkpointDir, `${day}-${key}-${String(checkpoint.session_id || "").slice(0, 8)}.json`), json, "utf-8");
  if (!isGenericRoot(cwd)) fs.writeFileSync(path.join(dirs.checkpointDir, `${key}-latest.json`), json, "utf-8");
}

// Returns true the first time a session is seen
function markSessionSeen(sessionId, stateDir) {
  if (!sessionId) return true;
  fs.mkdirSync(stateDir, { recursive: true });
  const marker = path.join(stateDir, sessionId.replace(/[^a-z0-9-]/gi, "") + ".seen");
  if (fs.existsSync(marker)) return false;
  fs.writeFileSync(marker, new Date().toISOString());
  pruneMarkers(stateDir);
  return true;
}

function pruneMarkers(stateDir) {
  const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
  for (const f of fs.readdirSync(stateDir)) {
    const p = path.join(stateDir, f);
    try { if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p); } catch { /* ignore */ }
  }
}

function readLatest(cwd, checkpointDir) {
  const file = path.join(checkpointDir, `${checkpointKey(cwd)}-latest.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf-8"));
  // Legacy name-keyed file: only trust it if it was written for this exact folder
  const legacy = path.join(checkpointDir, `${path.basename(cwd)}-latest.json`);
  if (!fs.existsSync(legacy)) return null;
  const cp = JSON.parse(fs.readFileSync(legacy, "utf-8"));
  return norm(cp.cwd) === norm(cwd) ? cp : null;
}

function formatCheckpoint(cp, daysOld) {
  let out = `[LONGBRAIN-CHECKPOINT] Phien truoc o thu muc nay (${cp.project}, ${Math.round(daysOld * 24)}h truoc):\n`;
  if (cp.summary) out += `  Tom tat: ${cp.summary}\n`;
  else if (cp.what_was_done?.length) out += `  Da lam: ${cp.what_was_done.slice(0, 3).join("; ")}\n`;
  if (cp.next_steps?.length) out += `  Buoc tiep: ${cp.next_steps.slice(0, 3).join("; ")}\n`;
  if (cp.blockers?.length) out += `  Vuong: ${cp.blockers.slice(0, 2).join("; ")}\n`;
  const files = (cp.files_modified || []).filter((f) => !SCRATCH_PATH.test(f)).slice(0, 5);
  if (files.length) out += `  Files: ${files.join(", ")}\n`;
  return out + "\n";
}

function checkpointBlockFor({ cwd, sessionId, checkpointDir = DEFAULT_DIRS.checkpointDir, stateDir = DEFAULT_DIRS.stateDir }) {
  try {
    if (!cwd || isGenericRoot(cwd)) return "";
    if (!markSessionSeen(sessionId, stateDir)) return "";
    const cp = readLatest(cwd, checkpointDir);
    if (!cp || (sessionId && cp.session_id === sessionId)) return "";
    const daysOld = (Date.now() - new Date(cp.timestamp).getTime()) / 86400000;
    if (!(daysOld <= MAX_AGE_DAYS)) return "";
    return formatCheckpoint(cp, daysOld);
  } catch {
    return "";
  }
}

module.exports = { isGenericRoot, checkpointKey, saveCheckpoint, checkpointBlockFor, markSessionSeen };
