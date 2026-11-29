import assert from "node:assert/strict";
import test from "node:test";
import { Agent } from "undici";
import { defaultFragmentsToSkip, LinkChecker, MemoryStore, npmFallbacks } from "../src/index.js";

test("options default to the documented values", () => {
  const { options } = new LinkChecker();
  assert.deepEqual({ ...options, userAgent: undefined }, {
    methods: ["HEAD", "GET"],
    timeout: 30_000,
    userAgent: undefined,
    headers: {},
    hostHeaders: [],
    maxRedirects: 20,
    concurrency: 10,
    retries: 0,
    retryStatusCodes: [408, 425, 429, 500, 502, 503, 504],
    retryDelay: 0,
    retryBackoff: 1,
    retryJitter: 0,
    maxRetryDelay: 60_000,
    respectRetryAfter: false,
    maxConcurrencyPerHost: null,
    minHostInterval: 0,
    rateLimitRetries: 2,
    rateLimitStatusCodes: [429],
    rateLimitBackoff: 1000,
    maxRateLimitDelay: 30_000,
    blockedStatusCodes: [401, 403, 429, 999],
    detectChallenges: true,
    deduplicate: true,
    cache: undefined,
    checkFragments: true,
    fragmentsToSkip: defaultFragmentsToSkip,
    followMetaRefresh: false,
    fallbacks: npmFallbacks,
    dispatcher: undefined,
  });
  assert.ok(Object.isFrozen(options));
});

test("undefined options keep their defaults, and options are copied", () => {
  const headers = { Accept: "text/html" };
  const codes = [500];
  const { options } = new LinkChecker({ timeout: undefined, headers, retryStatusCodes: codes, hostHeaders: new Map([["a", {}]]) });
  headers.Accept = "changed";
  codes.push(501);
  assert.equal(options.timeout, 30_000);
  assert.deepEqual(options.headers, { Accept: "text/html" });
  assert.deepEqual(options.retryStatusCodes, [500]);
  assert.deepEqual(options.hostHeaders, [["a", {}]]);
  assert.equal(new LinkChecker({ retryStatusCodes: null }).options.retryStatusCodes, null);
  assert.equal(new LinkChecker({ maxConcurrencyPerHost: 2 }).options.maxConcurrencyPerHost, 2);
  const dispatcher = new Agent();
  assert.equal(new LinkChecker({ dispatcher }).options.dispatcher, dispatcher);
});

/** @type {[unknown, RegExp][]} */
const invalid = [
  [null, /^Options must be an object\.$/u],
  [[], /^Options must be an object\.$/u],
  [{ timout: 1 }, /^Unknown option: timout\.$/u],
  [{ methods: [] }, /^Option methods must be a non-empty array of HTTP method names\.$/u],
  [{ methods: ["GE T"] }, /methods/u],
  [{ methods: "GET" }, /methods/u],
  [{ timeout: 0 }, /^Option timeout must be a number at least 1, got 0\.$/u],
  [{ timeout: Infinity }, /timeout/u],
  [{ timeout: "1" }, /timeout/u],
  [{ maxRedirects: 1.5 }, /^Option maxRedirects must be an integer at least 0, got 1\.5\.$/u],
  [{ concurrency: 0 }, /concurrency/u],
  [{ retries: -1 }, /retries/u],
  [{ retryDelay: -1 }, /retryDelay/u],
  [{ retryBackoff: 0.5 }, /retryBackoff/u],
  [{ retryJitter: 2 }, /^Option retryJitter must be a number from 0 to 1, got 2\.$/u],
  [{ maxRetryDelay: Number.NaN }, /maxRetryDelay/u],
  [{ retryStatusCodes: [99] }, /^Option retryStatusCodes must be null or an array of status codes from 100 to 999\.$/u],
  [{ retryStatusCodes: 500 }, /retryStatusCodes/u],
  [{ userAgent: 1 }, /^Option userAgent must be a string\.$/u],
  [{ respectRetryAfter: "yes" }, /^Option respectRetryAfter must be a boolean\.$/u],
  [{ headers: { Accept: 1 } }, /^Option headers must be an object of header names and string values\.$/u],
  [{ headers: new Map() }, /headers/u],
  [{ hostHeaders: "example.com" }, /^Option hostHeaders must be an object keyed by host or an iterable/u],
  [{ hostHeaders: [["example.com"]] }, /^Option hostHeaders must pair each host name or regular expression with headers\.$/u],
  [{ hostHeaders: [[1, {}]] }, /pair each host/u],
  [{ hostHeaders: { "example.com": { A: 1 } } }, /^Option hostHeaders\[example\.com\] must be an object/u],
  [{ maxConcurrencyPerHost: 0 }, /^Option maxConcurrencyPerHost must be an integer at least 1, got 0\.$/u],
  [{ minHostInterval: -1 }, /minHostInterval/u],
  [{ rateLimitRetries: 0.5 }, /rateLimitRetries/u],
  [{ rateLimitBackoff: -1 }, /rateLimitBackoff/u],
  [{ maxRateLimitDelay: -1 }, /maxRateLimitDelay/u],
  [{ rateLimitStatusCodes: null }, /^Option rateLimitStatusCodes must be an array of status codes from 100 to 999\.$/u],
  [{ blockedStatusCodes: [1000] }, /^Option blockedStatusCodes must be an array of status codes/u],
  [{ detectChallenges: 1 }, /^Option detectChallenges must be a boolean\.$/u],
  [{ deduplicate: "no" }, /^Option deduplicate must be a boolean\.$/u],
  [{ cache: true }, /^Option cache must be an object with ttl and store\.$/u],
  [{ cache: { ttl: 1, store: new MemoryStore(), file: "x" } }, /^Unknown cache option: file\.$/u],
  [{ cache: { ttl: 1 } }, /^Option cache\.store must be an object with get and set methods\.$/u],
  [{ cache: { ttl: 1, store: { get() {} } } }, /cache\.store/u],
  [{ cache: { ttl: 0, store: new MemoryStore() } }, /^Option cache\.ttl must be a positive number, got 0\.$/u],
  [{ cache: { ttl: 1, blockedTtl: Infinity, store: new MemoryStore() } }, /^Option cache\.blockedTtl must be a positive number/u],
  [{ checkFragments: 1 }, /^Option checkFragments must be a boolean\.$/u],
  [{ fallbacks: {} }, /^Option fallbacks must be a function or null\.$/u],
  [{ followMetaRefresh: "yes" }, /^Option followMetaRefresh must be a boolean\.$/u],
  [{ fragmentsToSkip: null }, /^Option fragmentsToSkip must be an iterable of \[urlPattern, fragmentPattern\] pairs/u],
  [{ fragmentsToSkip: [["a"]] }, /^Option fragmentsToSkip must be an iterable/u],
  [{ fragmentsToSkip: [["a", 1]] }, /^Option fragmentsToSkip must be an iterable/u],
  [{ fragmentsToSkip: 5 }, /^Option fragmentsToSkip must be an iterable/u],
  [{ dispatcher: {} }, /^Option dispatcher must be an undici Dispatcher\.$/u],
  [{ dispatcher: null }, /dispatcher/u],
];

for (const [options, message] of invalid) {
  test(`invalid options throw: ${JSON.stringify(options) ?? String(options)}`, () => {
    assert.throws(() => new LinkChecker(/** @type {any} */ (options)), (error) => {
      assert.ok(error instanceof TypeError || error instanceof RangeError);
      assert.match(/** @type {Error} */ (error).message, message);
      return true;
    });
  });
}
