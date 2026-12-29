"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { redactSecrets, redactDeep } = require("../../.claude/hooks/lib/redact-secrets");

test("masks API keys pasted in chat, keeping a short prefix for recognition", () => {
  const out = redactSecrets("Đây là key: sk-ant-usr-FAKEfakeFAKEfake0123456789_abc-def và sk-FAKEtestKEY0123456789abcdefGHIJ");
  assert.ok(!out.includes("FAKEfakeFAKE"));
  assert.ok(!out.includes("FAKEtestKEY"));
  assert.match(out, /Đây là key: sk-ant-…\[ĐÃ CHE\] và sk-…\[ĐÃ CHE\]/);
});

test("masks other common token formats", () => {
  const samples = [
    "ghp_" + "a".repeat(36),
    "github_pat_" + "B".repeat(40),
    "AIza" + "c".repeat(35),
    "xox" + "b-1234567890-abcdefghijkl",
    "AKIA" + "ABCDEFGHIJKLMNOP",
    "7712345678:AAH" + "x".repeat(32),
    "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.abcDEF123_-xyz",
    "EAANUH" + "Zz9".repeat(40), // Facebook Graph token
    "sk_" + "0123456789abcdef".repeat(3), // ElevenLabs
  ];
  for (const s of samples) assert.ok(!redactSecrets(`token ${s} end`).includes(s), s);
});

test("masks env-style password/secret/token assignments, keeps variables and placeholders", () => {
  const out = redactSecrets("SHOP_ADMIN_PASSWORD=Abc123xyz\nDB_SECRET='abc12345678'\nZALO_TOKEN=\"tok_live_99887766\"");
  assert.ok(!/Abc123xyz|abc12345678|tok_live_99887766/.test(out), out);
  assert.match(out, /SHOP_ADMIN_PASSWORD=\[ĐÃ CHE\]/);
  const keep = "DB_PASSWORD=$PASS\nAPI_KEY=os.environ['API_KEY']\nTOKEN=${TOKEN}\nPASSWORD=<mật khẩu>\nSECRET_KEY=process.env.SECRET";
  assert.equal(redactSecrets(keep), keep);
});

test("masks RunPod, sk_, HuggingFace, Replicate keys", () => {
  for (const s of ["rpa_" + "A1b2C3d4".repeat(6), "sk_" + "aB3dE5fG7hJ9".repeat(5), "hf_" + "Zq8Wx7Vy6".repeat(4), "r8_" + "Kp4Lm5Nn6".repeat(4)]) {
    assert.ok(!redactSecrets(`KEY = "${s}"`).includes(s), s);
  }
});

test("does NOT mask code that reads secrets from env", () => {
  const code = [
    'const WEBHOOK_SECRET = requireEnv("MY_WEBHOOK_SECRET");',
    'const APP_TOKEN = Deno.env.get("MY_APP_TOKEN") ?? "";',
    "const DEV_TOKEN = import.meta.env.VITE_MY_TOKEN as string | undefined;",
    "const match = env.match(/^MY_APP_TOKEN=(.*)$/m);",
    'const BOT_TOKEN = "123456:TEST-token";',
    "DB_PASSWORD=secretpassword",
  ].join("\n");
  assert.equal(redactSecrets(code), code);
});

test("masks a Telegram token glued to 'bot' in an API URL and Instagram tokens", () => {
  const tg = "7712345678:AAH" + "x".repeat(32);
  const out = redactSecrets(`curl https://api.telegram.org/bot${tg}/sendMessage`);
  assert.ok(!out.includes(tg), out);
  assert.match(out, /telegram\.org\/bot…\[ĐÃ CHE\]\/sendMessage/);
  for (const ig of ["IGAA" + "Zz9_".repeat(40), "IGQVJ" + "a1Bc".repeat(40)]) {
    assert.ok(!redactSecrets(`access_token=${ig}&x=1`).includes(ig), ig);
  }
});

test("leaves ordinary text alone", () => {
  const text = "skill-router, sk-1 ngắn, task-list, model claude-haiku-5-5, file sk_test.js";
  assert.equal(redactSecrets(text), text);
});

test("redactDeep cleans nested message content without mutating the input", () => {
  const msg = { type: "tool_use", input: { command: "K='sk-FAKEtestKEY0123456789abcdefGHIJ' curl" } };
  const out = redactDeep(msg);
  assert.ok(!JSON.stringify(out).includes("FAKEtestKEY"));
  assert.ok(msg.input.command.includes("FAKEtestKEY"));
});
