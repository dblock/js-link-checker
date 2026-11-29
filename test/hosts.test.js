import assert from "node:assert/strict";
import test from "node:test";
import { HostLimiter } from "../src/hosts.js";

const limits = { maxConcurrencyPerHost: null, minHostInterval: 0, rateLimitBackoff: 10, maxRateLimitDelay: 100 };

test("pause doubles with each rate limit, except during a pause, and reset restarts it", () => {
  let clock = 0;
  const hosts = new HostLimiter(limits, () => clock);
  assert.equal(hosts.pause("a", 0), 10);
  clock = 5;
  assert.equal(hosts.pause("a", 0), 10);
  clock = 20;
  assert.equal(hosts.pause("a", 0), 20);
  clock = 100;
  assert.equal(hosts.pause("a", 0), 40);
  clock = 200;
  assert.equal(hosts.pause("a", 0), 80);
  clock = 300;
  assert.equal(hosts.pause("a", 0), 100);
  assert.equal(hosts.pause("b", 0), 10);
  hosts.reset("a");
  clock = 500;
  assert.equal(hosts.pause("a", 0), 10);
  clock = 600;
  assert.equal(hosts.pause("a", 50), 50);
  clock = 700;
  assert.equal(hosts.pause("a", 1000), 100);
});

test("a pause delays requests to its host only", async () => {
  const hosts = new HostLimiter({ ...limits, rateLimitBackoff: 50 });
  hosts.pause("a", 0);
  const started = performance.now();
  await hosts.acquire("b");
  assert.ok(performance.now() - started < 40);
  hosts.release("b");
  await hosts.acquire("a");
  assert.ok(performance.now() - started >= 45);
  hosts.release("a");
});

test("maxConcurrencyPerHost hands a released slot to the oldest waiting request", async () => {
  const hosts = new HostLimiter({ ...limits, maxConcurrencyPerHost: 1 });
  /** @type {string[]} */
  const order = [];
  await hosts.acquire("a");
  const second = hosts.acquire("a").then(() => order.push("second"));
  const third = hosts.acquire("a").then(() => order.push("third"));
  await hosts.acquire("b");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, []);
  hosts.release("a");
  await second;
  assert.deepEqual(order, ["second"]);
  hosts.release("a");
  await third;
  assert.deepEqual(order, ["second", "third"]);
});
