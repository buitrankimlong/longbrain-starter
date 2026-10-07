#!/usr/bin/env node
/**
 * Longbrain — cài Obsidian và mở "AI Knowledge Build" làm vault (Windows / macOS / Linux)
 * Chạy: node scripts/setup-obsidian.js [--no-install] [--no-open]
 *
 * 1. Cài Obsidian nếu chưa có (winget / brew / flatpak)
 * 2. Tạo cấu hình vault (.obsidian/) với graph tô màu theo loại ghi chú
 * 3. Đăng ký vault vào obsidian.json của Obsidian (backup trước, cần đóng Obsidian)
 * 4. Mở vault
 *
 * Biến môi trường để test: OBSIDIAN_CONFIG_DIR (thư mục chứa obsidian.json)
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const VAULT = path.join(ROOT, "AI Knowledge Build");
const VAULT_NAME = path.basename(VAULT);
const ARGS = new Set(process.argv.slice(2));
const PLATFORM = process.platform;
const sh = (cmd) => spawnSync(cmd, { shell: true, encoding: "utf-8" });

const rgb = (hex) => parseInt(hex.replace("#", ""), 16);
const GRAPH_GROUPS = [
  ["00-NEVER-AGAIN", "#e5484d"],
  ["32-LEARNINGS", "#30a46c"],
  ["30-PROJECTS", "#3e63dd"],
  ["35-DECISIONS", "#f76b15"],
  ["31-JOURNAL", "#8e8c99"],
  ["34-IDEAS", "#e5b800"],
];

function isFlatpakObsidian() {
  return PLATFORM === "linux" && sh("flatpak info md.obsidian.Obsidian").status === 0;
}

function obsidianConfigDir() {
  if (process.env.OBSIDIAN_CONFIG_DIR) return process.env.OBSIDIAN_CONFIG_DIR;
  if (PLATFORM === "win32") return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "obsidian");
  if (PLATFORM === "darwin") return path.join(os.homedir(), "Library", "Application Support", "obsidian");
  if (isFlatpakObsidian()) return path.join(os.homedir(), ".var", "app", "md.obsidian.Obsidian", "config", "obsidian");
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "obsidian");
}

function isInstalled() {
  if (PLATFORM === "win32") {
    const exe = path.join(process.env.LOCALAPPDATA || "", "Programs", "Obsidian", "Obsidian.exe");
    return fs.existsSync(exe) || /Obsidian/i.test(sh("winget list --id Obsidian.Obsidian -e").stdout || "");
  }
  if (PLATFORM === "darwin") return fs.existsSync("/Applications/Obsidian.app") || fs.existsSync(path.join(os.homedir(), "Applications", "Obsidian.app"));
  return sh("command -v obsidian").status === 0 || isFlatpakObsidian() || sh("snap list obsidian").status === 0;
}

function isRunning() {
  if (PLATFORM === "win32") return /Obsidian\.exe/i.test(sh('tasklist /FI "IMAGENAME eq Obsidian.exe"').stdout || "");
  return sh("pgrep -if '[o]bsidian'").status === 0;
}

function install() {
  console.log("[1/4] Cài Obsidian...");
  if (isInstalled()) return console.log("    Đã có sẵn — bỏ qua");
  if (ARGS.has("--no-install")) throw new Error("Chưa có Obsidian (đang chạy với --no-install)");
  const cmd = {
    win32: "winget install -e --id Obsidian.Obsidian --accept-source-agreements --accept-package-agreements --silent",
    darwin: "brew install --cask obsidian",
    linux: "flatpak install -y flathub md.obsidian.Obsidian",
  }[PLATFORM];
  console.log(`    > ${cmd}`);
  const res = spawnSync(cmd, { shell: true, stdio: "inherit" });
  if (res.status !== 0 || !isInstalled()) {
    throw new Error("Không tự cài được. Tải tay tại https://obsidian.md/download rồi chạy lại script này.");
  }
  console.log("    OK");
}

function writeIfMissing(file, data) {
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf-8");
}

function setupVaultConfig() {
  console.log("[2/4] Cấu hình vault...");
  const dir = path.join(VAULT, ".obsidian");
  fs.mkdirSync(dir, { recursive: true });
  writeIfMissing(path.join(dir, "app.json"), { alwaysUpdateLinks: true, newFileLocation: "folder", newFileFolderPath: "34-IDEAS" });
  writeIfMissing(path.join(dir, "graph.json"), {
    showTags: false,
    showOrphans: true,
    colorGroups: GRAPH_GROUPS.map(([folder, color]) => ({ query: `path:"${folder}"`, color: { a: 1, rgb: rgb(color) } })),
  });
  console.log(`    OK → ${dir}`);
  console.log("    Graph: đỏ=Never Again · xanh lá=Learnings · xanh dương=Projects · cam=Decisions · vàng=Ideas");
}

function registerVault() {
  console.log("[3/4] Đăng ký vault với Obsidian...");
  const configDir = obsidianConfigDir();
  const file = path.join(configDir, "obsidian.json");
  const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8") || "{}") : {};
  const vaults = config.vaults || {};
  const same = (p) => path.resolve(p).toLowerCase() === path.resolve(VAULT).toLowerCase();
  if (Object.values(vaults).some((v) => same(v.path))) return console.log("    Vault đã được đăng ký — bỏ qua");

  if (!process.env.OBSIDIAN_CONFIG_DIR && isRunning()) {
    throw new Error("Obsidian đang mở. Hãy đóng hẳn Obsidian (cả ở khay hệ thống) rồi chạy lại script này.");
  }
  fs.mkdirSync(configDir, { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak-${Date.now()}`);
  const closed = Object.fromEntries(Object.entries(vaults).map(([id, v]) => [id, { ...v, open: undefined }]));
  const id = crypto.randomBytes(8).toString("hex");
  const next = { ...config, vaults: { ...closed, [id]: { path: VAULT, ts: Date.now(), open: true } } };
  fs.writeFileSync(file, JSON.stringify(next), "utf-8");
  console.log(`    OK → ${file}`);
}

function openVault() {
  console.log("[4/4] Mở vault...");
  if (ARGS.has("--no-open")) return console.log("    Bỏ qua (--no-open)");
  const uri = `obsidian://open?vault=${encodeURIComponent(VAULT_NAME)}`;
  const cmd = { win32: `start "" "${uri}"`, darwin: `open "${uri}"` }[PLATFORM] || `xdg-open "${uri}"`;
  sh(cmd);
  console.log(`    Đã mở ${uri}`);
}

try {
  install();
  setupVaultConfig();
  registerVault();
  openVault();
  console.log(`\nOBSIDIAN ĐÃ SẴN SÀNG — vault "${VAULT_NAME}" tại ${VAULT}\nMở Graph view: Ctrl/Cmd + G`);
} catch (e) {
  console.error(`\nLỖI: ${e.message}`);
  process.exit(1);
}
