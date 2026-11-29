import assert from "node:assert/strict";
import test from "node:test";
import { parseRetryAfter, retryDelay } from "../src/retry.js";

const now = Date.parse("2026-01-01T00:00:00Z");

test("parseRetryAfter reads delta-seconds and HTTP dates", () => {
  assert.equal(parseRetryAfter("120", now), 120_000);
  assert.equal(parseRetryAfter([" 2 ", "9"], now), 2000);
  assert.equal(parseRetryAfter("Thu, 01 Jan 2026 00:00:30 GMT", now), 30_000);
});

test("parseRetryAfter treats missing, invalid, negative, and past values as no delay", () => {
  for (const value of [undefined, "", "soon", "-5", "1.5", "Wed, 31 Dec 2025 23:59:00 GMT"]) {
    assert.equal(parseRetryAfter(value, now), 0, String(value));
  }
  assert.equal(typeof parseRetryAfter("1"), "number");
});

const settings = { retryDelay: 100, retryBackoff: 2, retryJitter: 0, maxRetryDelay: 1000, respectRetryAfter: false };

test("retryDelay backs off exponentially up to maxRetryDelay", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((count) => retryDelay(settings, count, 0)), [100, 200, 400, 800, 1000]);
});

test("retryDelay uses a longer Retry-After only when respected", () => {
  assert.equal(retryDelay(settings, 1, 500), 100);
  assert.equal(retryDelay({ ...settings, respectRetryAfter: true }, 1, 500), 500);
  assert.equal(retryDelay({ ...settings, respectRetryAfter: true }, 2, 50), 200);
  assert.equal(retryDelay({ ...settings, respectRetryAfter: true }, 1, 5000), 1000);
});

test("retryDelay adds up to retryJitter of random delay", () => {
  const jittered = { ...settings, retryJitter: 0.5 };
  assert.equal(retryDelay(jittered, 1, 0, () => 0), 100);
  assert.equal(retryDelay(jittered, 1, 0, () => 0.5), 125);
  assert.ok(retryDelay(jittered, 1, 0) < 150);
});
