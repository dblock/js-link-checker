import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ResultCache } from "../src/cache.js";
import { FileStore, LinkChecker, MemoryStore } from "../src/index.js";
import { resolveOptions } from "../src/options.js";
import { routes, serve } from "./support/server.js";

/**
 * @typedef {import("../src/index.js").LinkCheckerOptions} LinkCheckerOptions
 * @typedef {import("../src/index.js").LinkCheckResult} LinkCheckResult
 */

/**
 * Checks links with one checker and returns their results in submission order.
 *
 * @param {[string, unknown?][]} links
 * @param {LinkCheckerOptions} [options]
 * @returns {Promise<LinkCheckResult[]>}
 */
async function checkAll(links, options) {
  const checker = new LinkChecker(options);
  /** @type {LinkCheckResult[]} */
  const results = [];
  checker.on("result", (/** @type {LinkCheckResult} */ result) => results.push(result));
  for (const [url, metadata] of links) {
    checker.check(url, metadata);
  }
  await checker.run();
  return results.sort((a, b) => links.findIndex(([url, metadata]) => url === a.url && metadata === a.metadata) -
    links.findIndex(([url, metadata]) => url === b.url && metadata === b.metadata));
}

test("links that differ only by fragment share one check, and each keeps its fragment and metadata", async (t) => {
  const server = await serve(routes({ "/old": [301, { location: "/new" }], "/new": [200] }));
  t.after(server.close);
  const results = await checkAll([[`${server.url}/old#a`, 1], [`${server.url}/old#b`, 2], [`${server.url}/old`, 3]]);
  assert.equal(server.requests.length, 2);
  assert.deepEqual(results.map((result) => [result.metadata, result.resultUrl, result.redirects[0].to]), [
    [1, `${server.url}/new#a`, `${server.url}/new#a`],
    [2, `${server.url}/new#b`, `${server.url}/new#b`],
    [3, `${server.url}/new`, `${server.url}/new`],
  ]);
  assert.deepEqual(results.map((result) => result.redirects[0].url),
    [`${server.url}/old#a`, `${server.url}/old#b`, `${server.url}/old`]);
});

test("a redirect that sets a fragment replaces the submitted one", async (t) => {
  const server = await serve(routes({ "/a": [302, { location: "/b#set" }], "/b": [302, { location: "/c" }], "/c": [200] }));
  t.after(server.close);
  const [result] = await checkAll([[`${server.url}/a#mine`]]);
  assert.deepEqual(result.redirects.map((redirect) => [redirect.url, redirect.to]), [
    [`${server.url}/a#mine`, `${server.url}/b#set`],
    [`${server.url}/b#set`, `${server.url}/c#set`],
  ]);
  assert.equal(result.resultUrl, `${server.url}/c#set`);
});

test("a checker checks each link once across runs, unless deduplicate is false", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const checker = new LinkChecker();
  checker.check(`${server.url}/`);
  await checker.run();
  checker.check(`${server.url}/`);
  const results = await checker.run();
  assert.equal(results.success.length, 2);
  assert.equal(server.requests.length, 1);
  await checkAll([[`${server.url}/`], [`${server.url}/#x`]], { deduplicate: false });
  assert.equal(server.requests.length, 3);
});

test("links with credentials are never deduplicated or cached", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const url = server.url.replace("http://", "http://user:secret@");
  const store = new MemoryStore();
  const options = { cache: { ttl: 60_000, store } };
  await checkAll([[`${url}/`], [`${url}/`]], options);
  await checkAll([[`${url}/`]], options);
  assert.equal(server.requests.length, 3);
});

test("a cached success is reused by other checkers without a request", async (t) => {
  const server = await serve(routes({ "/old": [308, { location: "/new" }], "/new": [200] }));
  t.after(server.close);
  const options = { cache: { ttl: 60_000, store: new MemoryStore() }, checkFragments: false };
  const [live] = await checkAll([[`${server.url}/old`]], options);
  assert.equal(live.cached, false);
  const [cached] = await checkAll([[`${server.url}/old#part`, "metadata"]], options);
  assert.equal(server.requests.length, 2);
  assert.deepEqual(cached, {
    url: `${server.url}/old#part`,
    resultUrl: `${server.url}/new#part`,
    state: "success",
    reason: "HTTP 200",
    method: "HEAD",
    status: 200,
    headers: undefined,
    redirects: [
      { url: `${server.url}/old#part`, status: 308, to: `${server.url}/new#part`, permanent: true, metaRefresh: false },
    ],
    permanentRedirect: true,
    error: undefined,
    errorType: undefined,
    challenge: undefined,
    cached: true,
    missingFragment: undefined,
    invalidMetaRefresh: undefined,
    fallbacks: [],
    metadata: "metadata",
  });
});

test("failures and errors are not cached, and blocked results are cached only with blockedTtl", async (t) => {
  const server = await serve(routes({ "/missing": [404], "/blocked": [403, { "cf-mitigated": "challenge" }] }));
  t.after(server.close);
  const store = new MemoryStore();
  const links = /** @type {[string][]} */ ([[`${server.url}/missing`], [`${server.url}/blocked`]]);
  await checkAll(links, { cache: { ttl: 60_000, store }, methods: ["GET"] });
  await checkAll(links, { cache: { ttl: 60_000, store }, methods: ["GET"] });
  assert.equal(server.requests.length, 4);
  await checkAll(links, { cache: { ttl: 60_000, blockedTtl: 60_000, store }, methods: ["GET"] });
  const results = await checkAll(links, { cache: { ttl: 60_000, blockedTtl: 60_000, store }, methods: ["GET"] });
  assert.equal(server.requests.length, 7);
  assert.deepEqual(results.map((result) => [result.state, result.cached, result.challenge]),
    [["failure", false, undefined], ["blocked", true, "Cloudflare"]]);
});

test("a cached blocked result is reused only while the settings still block it", async (t) => {
  const server = await serve(routes({ "/forbidden": [403], "/challenge": [503, { "cf-mitigated": "challenge" }] }));
  t.after(server.close);
  const cache = { ttl: 60_000, blockedTtl: 60_000, store: new MemoryStore() };
  const links = /** @type {[string][]} */ ([[`${server.url}/forbidden`], [`${server.url}/challenge`]]);
  await checkAll(links, { cache, methods: ["GET"] });
  assert.equal(server.requests.length, 2);
  const unblocked = await checkAll(links, { cache, methods: ["GET"], blockedStatusCodes: [], detectChallenges: false });
  assert.deepEqual(unblocked.map((result) => [result.state, result.cached]), [["failure", false], ["failure", false]]);
  const challenged = await checkAll(links, { cache, methods: ["GET"], blockedStatusCodes: [] });
  assert.deepEqual(challenged.map((result) => [result.state, result.cached]), [["failure", false], ["blocked", true]]);
  assert.equal(server.requests.length, 5);
});

test("expired entries and changed request settings are checked again", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const store = new MemoryStore();
  await checkAll([[`${server.url}/`]], { cache: { ttl: 1, store } });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await checkAll([[`${server.url}/`]], { cache: { ttl: 1, store } });
  assert.equal(server.requests.length, 2);
  await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store }, headers: { Accept: "text/html" } });
  await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store }, headers: { accept: "text/html" } });
  assert.equal(server.requests.length, 3);
  await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store }, methods: ["GET"] });
  assert.equal(server.requests.length, 4);
});

test("a store that fails is treated as empty", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const store = {
    get: async () => {
      throw new Error("unreadable");
    },
    set: async () => {
      throw new Error("unwritable");
    },
  };
  const [result] = await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store } });
  assert.equal(result.state, "success");
});

test("malformed entries are ignored", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const source = new MemoryStore();
  await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store: source } });
  /** @type {Record<string, unknown>} */
  let entry = {};
  const capture = { get: async () => undefined, set: async (/** @type {string} */ key, /** @type {any} */ value) => {
    entry = value;
  } };
  await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store: capture } });
  const hop = { url: `${server.url}/a`, status: 301, to: `${server.url}/b`, permanent: true, metaRefresh: false };
  const variants = [
    null, "entry", { ...entry, version: 0 }, { ...entry, state: "failure" }, { ...entry, checkedAt: "now" },
    { ...entry, checkedAt: Date.now() + 60_000 }, { ...entry, method: 1 }, { ...entry, status: 404 },
    { ...entry, status: 2.5 }, { ...entry, resultUrl: "ftp://example.com/" }, { ...entry, resultUrl: "not a url" },
    { ...entry, resultUrl: "http://user@example.com/" }, { ...entry, redirects: {} },
    { ...entry, redirects: [null] }, { ...entry, redirects: [{ ...hop, status: "301" }] },
    { ...entry, redirects: [{ ...hop, permanent: 1 }] }, { ...entry, redirects: [{ ...hop, to: 1 }] },
    { ...entry, redirects: [{ ...hop, metaRefresh: "no" }] }, { ...entry, challenge: 1 },
    { ...entry, state: "blocked", status: 404 }, { ...entry, anchors: "a" }, { ...entry, anchors: [1] },
  ];
  const requests = server.requests.length;
  for (const value of variants) {
    const store = { get: async () => value, set: async () => {} };
    const [result] = await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, blockedTtl: 60_000, store } });
    assert.equal(result.cached, false, JSON.stringify(value));
  }
  assert.equal(server.requests.length, requests + variants.length);
  const store = { get: async () => ({ ...entry, redirects: [hop] }), set: async () => {} };
  const [result] = await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store } });
  assert.equal(result.cached, true);
  assert.equal(result.permanentRedirect, true);
});

test("results with credentials in their redirects are not cached", async (t) => {
  /** @type {unknown[]} */
  const written = [];
  const store = { get: async () => undefined, set: async (/** @type {string} */ key, /** @type {unknown} */ value) => {
    written.push(value);
  } };
  const target = await serve(routes({ "/": [200] }));
  t.after(target.close);
  const redirecting = await serve(routes({ "/": [302, { location: target.url.replace("http://", "http://user:secret@") }] }));
  t.after(redirecting.close);
  const [result] = await checkAll([[`${redirecting.url}/`]], { cache: { ttl: 60_000, store } });
  assert.equal(result.state, "success");
  assert.deepEqual(written, []);
});

test("FileStore keeps each entry in a JSON file of its directory", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "js-link-checker-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new FileStore(join(root, "cache"));
  assert.equal(store.directory, join(root, "cache"));
  assert.equal(await store.get("ab12"), undefined);
  await store.set("ab12", { value: 1 });
  await store.set("ab12", { value: 2 });
  assert.deepEqual(await store.get("ab12"), { value: 2 });
  assert.deepEqual(await readdir(join(root, "cache")), ["ab12.json"]);
  assert.deepEqual(JSON.parse(await readFile(join(root, "cache", "ab12.json"), "utf8")), { value: 2 });
  await writeFile(join(root, "cache", "cd34.json"), "{");
  await assert.rejects(store.get("cd34"), SyntaxError);
  await assert.rejects(store.get("../x"), /^TypeError: Invalid cache key: \.\.\/x\.$/u);
  assert.throws(() => new FileStore(""), /^TypeError: The cache directory must be a non-empty string\.$/u);
  await writeFile(join(root, "file"), "");
  await assert.rejects(new FileStore(join(root, "file")).set("ab", {}));
  await assert.rejects(new FileStore(join(root, "cache", "ab12.json")).set("ab", {}));
});

test("FileStore removes its temporary file when the rename fails", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "js-link-checker-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(root, "ab.json"));
  await writeFile(join(root, "ab.json", "occupied"), "");
  await assert.rejects(new FileStore(root).set("ab", {}));
  assert.deepEqual(await readdir(root), ["ab.json"]);
});

test("checkers share results through a FileStore", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "js-link-checker-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const options = { cache: { ttl: 60_000, store: new FileStore(root) } };
  await checkAll([[`${server.url}/`]], options);
  const [result] = await checkAll([[`${server.url}/`]], { cache: { ttl: 60_000, store: new FileStore(root) } });
  assert.equal(result.cached, true);
  assert.equal(server.requests.length, 1);
  assert.equal((await readdir(root)).length, 1);
});

test("MemoryStore copies values", async () => {
  const store = new MemoryStore();
  const value = { list: [1] };
  await store.set("a", value);
  value.list.push(2);
  const read = /** @type {{ list: number[] }} */ (await store.get("a"));
  read.list.push(3);
  assert.deepEqual(await store.get("a"), { list: [1] });
  assert.equal(await store.get("b"), undefined);
});

test("cache keys depend on the headers of each host and on extra headers", () => {
  const settings = resolveOptions({ hostHeaders: [["a.example.com", { Authorization: "token" }]] });
  const cache = new ResultCache({ ttl: 60_000, store: new MemoryStore() }, settings);
  const a = new URL("https://a.example.com/page");
  const b = new URL("https://b.example.com/page");
  const key = cache.key(a);
  assert.equal(cache.key(new URL(a)), key);
  assert.notEqual(cache.key(b), key);
  assert.notEqual(cache.key(a, { Accept: "text/html" }), key);
  assert.equal(cache.key(a), key);
  assert.equal(cache.key(b), cache.key(new URL(b)));
});
