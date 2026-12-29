/**
 * Longbrain v8.0 — Credential Vault
 * Encrypted storage for API keys, passwords, tokens.
 * Uses AES-256-GCM with a local key file.
 * NEVER logs or outputs full secrets — always masked.
 */
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const LB = require("./config");

// Kho khoá nằm cạnh vault đang dùng (AI_KNOWLEDGE_VAULT), không ghi lẫn giữa hai vault.
const VAULT_PATH = path.join(LB.VAULT_ROOT, ".claude", "credentials.vault.json");
const KEY_PATH = path.join(LB.VAULT_ROOT, ".claude", "vault.key");

// --- Key Management ---

function getOrCreateKey() {
  if (fs.existsSync(KEY_PATH)) {
    return Buffer.from(fs.readFileSync(KEY_PATH, "utf-8").trim(), "hex");
  }
  const key = crypto.randomBytes(32);
  const dir = path.dirname(KEY_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(KEY_PATH, key.toString("hex"), "utf-8");
  return key;
}

// --- Encryption ---

function encrypt(text) {
  const key = getOrCreateKey();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString("hex"),
    tag: tag.toString("hex"),
    data: encrypted.toString("hex"),
  };
}

function decrypt(encrypted) {
  const key = getOrCreateKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(encrypted.iv, "hex")
  );
  decipher.setAuthTag(Buffer.from(encrypted.tag, "hex"));
  return decipher.update(encrypted.data, "hex", "utf-8") + decipher.final("utf-8");
}

// --- Vault CRUD ---

function loadVault() {
  if (!fs.existsSync(VAULT_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(VAULT_PATH, "utf-8"));
  } catch {
    return {};
  }
}

function saveVault(vault) {
  const dir = path.dirname(VAULT_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(VAULT_PATH, JSON.stringify(vault, null, 2), "utf-8");
}

/**
 * Add or update a credential
 * @param {string} service - e.g., "openai", "github", "supabase"
 * @param {string} key - e.g., "page_token", "ip", "api_key"
 * @param {string} value - the actual secret value
 * @param {string} note - optional description
 */
function addCredential(service, key, value, note = "") {
  const vault = loadVault();
  if (!vault[service]) vault[service] = {};
  vault[service][key] = {
    encrypted: encrypt(value),
    note,
    updated_at: new Date().toISOString(),
  };
  saveVault(vault);
  return { service, key, masked: maskValue(value) };
}

/**
 * Get a credential (decrypted)
 */
function getCredential(service, key) {
  const vault = loadVault();
  if (!vault[service] || !vault[service][key]) return null;
  const entry = vault[service][key];
  return {
    service,
    key,
    value: decrypt(entry.encrypted),
    note: entry.note,
    updated_at: entry.updated_at,
  };
}

/**
 * List all credentials (masked values)
 */
function listCredentials() {
  const vault = loadVault();
  const result = [];
  for (const [service, keys] of Object.entries(vault)) {
    for (const [key, entry] of Object.entries(keys)) {
      let maskedValue = "***";
      try {
        const val = decrypt(entry.encrypted);
        maskedValue = maskValue(val);
      } catch { /* decryption failed */ }
      result.push({
        service,
        key,
        masked_value: maskedValue,
        note: entry.note || "",
        updated_at: entry.updated_at,
      });
    }
  }
  return result;
}

/**
 * Delete a credential
 */
function deleteCredential(service, key) {
  const vault = loadVault();
  if (vault[service] && vault[service][key]) {
    delete vault[service][key];
    if (Object.keys(vault[service]).length === 0) delete vault[service];
    saveVault(vault);
    return true;
  }
  return false;
}

/**
 * Mask a value for safe display
 * "EAAGm0PX4ZCps..." → "EAAGm0...s (52 chars)"
 */
function maskValue(value) {
  if (!value) return "***";
  if (value.length <= 8) return "***";
  const head = value.substring(0, 6);
  const tail = value.substring(value.length - 1);
  return `${head}...${tail} (${value.length} chars)`;
}

module.exports = {
  addCredential,
  getCredential,
  listCredentials,
  deleteCredential,
  maskValue,
  VAULT_PATH,
  KEY_PATH,
};
