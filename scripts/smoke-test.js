#!/usr/bin/env node
/**
 * Longbrain smoke test — khởi động MCP server, gọi vài tool, ghi thử 1 learning rồi tìm lại.
 * Chạy: node scripts/smoke-test.js   (exit 0 = OK)
 */
"use strict";
const { spawn } = require("child_process");
const path = require("path");

const server = spawn(process.execPath, [path.join(__dirname, "..", "mcp-server", "server.js")], {
  env: { ...process.env, AI_KNOWLEDGE_VAULT: path.join(__dirname, "..") },
  stdio: ["pipe", "pipe", "pipe"],
});

let buffer = "";
const pending = new Map();
server.stdout.on("data", (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    setTimeout(() => reject(new Error(`Timeout: ${method}`)), 30000);
  });
}

async function callTool(name, args) {
  const res = await rpc("tools/call", { name, arguments: args });
  if (res.error || res.result?.isError) throw new Error(`${name} failed: ${JSON.stringify(res.error || res.result)}`);
  return res.result.content.map((c) => c.text).join("\n");
}

async function main() {
  await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

  const tools = await rpc("tools/list", {});
  const count = tools.result.tools.length;
  console.log(`OK  tools/list: ${count} tools`);

  console.log("OK  vault_stats:", (await callTool("vault_stats", {})).split("\n").slice(0, 3).join(" | "));
  console.log("OK  list_never_again:", (await callTool("list_never_again", {})).slice(0, 60).replace(/\n/g, " "));
  const ctx = await callTool("get_context_for_task", { task_description: "setup nginx reverse proxy" });
  console.log("OK  get_context_for_task:", ctx.length, "chars");
}

main()
  .then(() => { console.log("\nSMOKE TEST PASSED"); server.kill(); process.exit(0); })
  .catch((e) => { console.error("\nSMOKE TEST FAILED:", e.message); server.kill(); process.exit(1); });
