"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { embedTexts, embedQuery, QUERY_TIMEOUT_MS } = require("../embeddings");

const fakeResponse = (n) => ({
  data: Array.from({ length: n }, (_, index) => ({ index, embedding: new Array(512).fill(0.1) })),
  usage: { total_tokens: 1 },
});

test("embedTexts gives up at the total deadline when the API hangs", async () => {
  const hang = () => new Promise(() => {});
  const started = Date.now();
  await assert.rejects(
    embedTexts(["x"], { retries: 2, timeoutMs: 100, backoffMs: 10, call: hang }),
    /timeout/i,
  );
  assert.ok(Date.now() - started < 1000, "should fail fast, not wait for the socket timeout");
});

test("embedTexts retries and succeeds on a later attempt", async () => {
  let calls = 0;
  const flaky = async (texts) => {
    calls++;
    if (calls === 1) throw new Error("boom");
    return fakeResponse(texts.length);
  };
  const { embeddings } = await embedTexts(["a", "b"], { retries: 2, timeoutMs: 100, backoffMs: 1, call: flaky });
  assert.equal(calls, 2);
  assert.equal(embeddings.length, 2);
  assert.ok(embeddings[0] instanceof Float32Array);
});

test("embedQuery uses a short deadline suitable for interactive search", async () => {
  assert.ok(QUERY_TIMEOUT_MS <= 10000, `QUERY_TIMEOUT_MS=${QUERY_TIMEOUT_MS} too long`);
  const vec = await embedQuery("hello", { call: async () => fakeResponse(1) });
  assert.equal(vec.length, 512);
});
