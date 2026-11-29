import { npmFallbacks } from "./fallbacks.js";
import { defaultFragmentsToSkip } from "./fragments.js";
import { version } from "./version.js";

/**
 * @typedef {import("./headers.js").Headers} Headers
 * @typedef {import("./headers.js").HostPattern} HostPattern
 * @typedef {import("./headers.js").HostHeaders} HostHeaders
 * @typedef {import("undici").Dispatcher} Dispatcher
 * @typedef {import("./cache.js").CacheOptions} CacheOptions
 * @typedef {import("./fragments.js").FragmentToSkip} FragmentToSkip
 * @typedef {import("./fallbacks.js").Fallbacks} Fallbacks
 */

/**
 * Options for a `LinkChecker`. Durations are in milliseconds.
 *
 * @typedef {object} LinkCheckerOptions
 * @property {string[]} [methods] HTTP methods to try in order until one succeeds; defaults to `["HEAD", "GET"]`.
 * @property {number} [timeout] The time allowed for each request, including its redirects' requests separately;
 *   defaults to 30000.
 * @property {string} [userAgent] The User-Agent header; defaults to `js-link-checker/<version>` with the project URL.
 * @property {Headers} [headers] Headers sent with every request.
 * @property {Record<string, Headers> | Iterable<HostHeaders>} [hostHeaders] Headers sent to matching hosts, as an
 *   object keyed by host name or as `[pattern, headers]` pairs whose pattern is a host name or a regular expression.
 *   They are matched again on every redirect hop, and later matches replace earlier headers.
 * @property {number} [maxRedirects] The most redirects to follow for one request; defaults to 20.
 * @property {number} [concurrency] The most links checked at the same time; defaults to 10.
 * @property {number} [retries] Retries after a retryable result, shared by all methods of a link; defaults to 0.
 * @property {number[] | null} [retryStatusCodes] Status codes to retry, besides timeouts and connection errors;
 *   defaults to 408, 425, 429, 500, 502, 503, and 504; `null` retries every failure and error.
 * @property {number} [retryDelay] The delay before the first retry; defaults to 0.
 * @property {number} [retryBackoff] The factor, at least 1, that multiplies the delay before each further retry;
 *   defaults to 1.
 * @property {number} [retryJitter] The largest random fraction, from 0 to 1, added to each retry delay; defaults to 0.
 * @property {number} [maxRetryDelay] The longest retry delay; defaults to 60000.
 * @property {boolean} [respectRetryAfter] Whether a longer `Retry-After` delay replaces the computed retry delay;
 *   defaults to `false`.
 * @property {number | null} [maxConcurrencyPerHost] The most requests in flight to one host, or `null` for no limit;
 *   defaults to `null`.
 * @property {number} [minHostInterval] The shortest time between the starts of requests to one host; defaults to 0.
 * @property {number} [rateLimitRetries] Retries of a link after rate-limited responses, besides `retries`; defaults to
 *   2.
 * @property {number[]} [rateLimitStatusCodes] Status codes that pause the host; defaults to 429.
 * @property {number} [rateLimitBackoff] The first pause of a rate-limited host, doubled by each further rate-limited
 *   response; defaults to 1000.
 * @property {number} [maxRateLimitDelay] The longest pause of a rate-limited host; defaults to 30000.
 * @property {number[]} [blockedStatusCodes] Final status codes reported as blocked rather than failed; defaults to 401,
 *   403, 429, and 999.
 * @property {boolean} [detectChallenges] Whether unsuccessful responses with a known bot challenge, such as
 *   Cloudflare's, are blocked whatever their status; defaults to `true`.
 * @property {boolean} [deduplicate] Whether links that differ only by fragment, or not at all, share one check per
 *   checker; defaults to `true`. Links with credentials are never deduplicated.
 * @property {CacheOptions} [cache] Reuses successes, and optionally blocked results, across checkers and runs; off by
 *   default.
 * @property {boolean} [checkFragments] Whether a link with a fragment fails when its final HTML page has no element
 *   with that id and no `<a>` with that name; defaults to `true`. Such links are requested with `GET`.
 * @property {Iterable<FragmentToSkip>} [fragmentsToSkip] `[urlPattern, fragmentPattern]` pairs of fragments that are
 *   not checked, whose patterns are strings that match exactly or regular expressions; URLs are matched without their
 *   fragment, and fragments decoded and as written. Defaults to `defaultFragmentsToSkip`, GitHub source line anchors.
 * @property {boolean} [followMetaRefresh] Whether every link is requested with `GET`, so that every
 *   `<meta http-equiv="refresh">` is followed; defaults to `false`, which follows the refreshes of pages read anyway.
 * @property {Fallbacks | null} [fallbacks] Maps a link to URLs to check instead of it, such as registry documents of
 *   pages behind bot protection; the link succeeds without a request when all of them succeed. Defaults to
 *   `npmFallbacks`; `null` checks every link itself.
 * @property {Dispatcher} [dispatcher] The undici dispatcher for requests. By default each run creates an
 *   `EnvHttpProxyAgent`, which uses the `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` environment variables, and closes
 *   it when the run ends.
 */

/**
 * @typedef {object} Settings
 * @property {string[]} methods
 * @property {number} timeout
 * @property {string} userAgent
 * @property {Headers} headers
 * @property {HostHeaders[]} hostHeaders
 * @property {number} maxRedirects
 * @property {number} concurrency
 * @property {number} retries
 * @property {number[] | null} retryStatusCodes
 * @property {number} retryDelay
 * @property {number} retryBackoff
 * @property {number} retryJitter
 * @property {number} maxRetryDelay
 * @property {boolean} respectRetryAfter
 * @property {number | null} maxConcurrencyPerHost
 * @property {number} minHostInterval
 * @property {number} rateLimitRetries
 * @property {number[]} rateLimitStatusCodes
 * @property {number} rateLimitBackoff
 * @property {number} maxRateLimitDelay
 * @property {number[]} blockedStatusCodes
 * @property {boolean} detectChallenges
 * @property {boolean} deduplicate
 * @property {Readonly<CacheOptions> | undefined} cache
 * @property {boolean} checkFragments
 * @property {readonly FragmentToSkip[]} fragmentsToSkip
 * @property {boolean} followMetaRefresh
 * @property {Fallbacks | null} fallbacks
 * @property {Dispatcher | undefined} dispatcher
 */

/** @type {Omit<Settings, "cache" | "dispatcher">} */
const defaults = {
  methods: ["HEAD", "GET"],
  timeout: 30_000,
  userAgent: `js-link-checker/${version} (+https://github.com/dblock/js-link-checker)`,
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
  checkFragments: true,
  fragmentsToSkip: defaultFragmentsToSkip,
  followMetaRefresh: false,
  fallbacks: npmFallbacks,
};

const names = new Set([...Object.keys(defaults), "cache", "dispatcher"]);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * @param {string} name
 * @param {unknown} value
 * @param {{ minimum?: number, maximum?: number, integer?: boolean }} limits
 * @returns {number}
 */
function number(name, value, { minimum = 0, maximum = Infinity, integer = false }) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < minimum || value > maximum ||
    (integer && !Number.isInteger(value))) {
    const kind = integer ? "an integer" : "a number";
    const range = maximum === Infinity ? `at least ${minimum}` : `from ${minimum} to ${maximum}`;
    throw new RangeError(`Option ${name} must be ${kind} ${range}, got ${String(value)}.`);
  }
  return value;
}

/**
 * @param {string} name
 * @param {unknown} value
 * @returns {Headers}
 */
function headers(name, value) {
  if (!isPlainObject(value) || !Object.values(value).every((header) => typeof header === "string")) {
    throw new TypeError(`Option ${name} must be an object of header names and string values.`);
  }
  return { .../** @type {Headers} */ (value) };
}

/**
 * @param {unknown} value
 * @returns {HostHeaders[]}
 */
function hostHeaders(value) {
  /** @type {unknown[]} */
  let entries;
  if (isPlainObject(value)) {
    entries = Object.entries(value);
  } else if (value !== null && typeof value === "object" && Symbol.iterator in value) {
    entries = [.../** @type {Iterable<unknown>} */ (value)];
  } else {
    throw new TypeError("Option hostHeaders must be an object keyed by host or an iterable of [pattern, headers] pairs.");
  }
  return entries.map((entry) => {
    if (!Array.isArray(entry) || entry.length !== 2 || !(typeof entry[0] === "string" || entry[0] instanceof RegExp)) {
      throw new TypeError("Option hostHeaders must pair each host name or regular expression with headers.");
    }
    return /** @type {HostHeaders} */ ([entry[0], headers(`hostHeaders[${String(entry[0])}]`, entry[1])]);
  });
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function methods(value) {
  if (!Array.isArray(value) || value.length === 0 ||
    !value.every((method) => typeof method === "string" && /^[A-Za-z]+$/u.test(method))) {
    throw new TypeError("Option methods must be a non-empty array of HTTP method names.");
  }
  return value.map((method) => method.toUpperCase());
}

/**
 * @param {string} name
 * @param {unknown} value
 * @returns {number[]}
 */
function statusCodes(name, value) {
  if (!Array.isArray(value) || !value.every((code) => Number.isInteger(code) && code >= 100 && code <= 999)) {
    throw new TypeError(`Option ${name} must be ${name === "retryStatusCodes" ? "null or " : ""}an array of status codes from 100 to 999.`);
  }
  return [...value];
}

/**
 * @param {string} name
 * @param {unknown} value
 * @returns {boolean}
 */
function boolean(name, value) {
  if (typeof value !== "boolean") {
    throw new TypeError(`Option ${name} must be a boolean.`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {readonly FragmentToSkip[]}
 */
function fragmentsToSkip(value) {
  const message = "Option fragmentsToSkip must be an iterable of [urlPattern, fragmentPattern] pairs of strings or " +
    "regular expressions.";
  if (value === null || typeof value !== "object" || !(Symbol.iterator in value)) {
    throw new TypeError(message);
  }
  /** @param {unknown} pattern */
  const isPattern = (pattern) => typeof pattern === "string" || pattern instanceof RegExp;
  const pairs = [.../** @type {Iterable<unknown>} */ (value)];
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(isPattern)) {
      throw new TypeError(message);
    }
  }
  return Object.freeze(/** @type {FragmentToSkip[]} */ (pairs).map((pair) => /** @type {FragmentToSkip} */ (
    Object.freeze([...pair]))));
}

/**
 * @param {string} name
 * @param {unknown} value
 * @returns {number}
 */
function positive(name, value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`Option ${name} must be a positive number, got ${String(value)}.`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {Readonly<CacheOptions> | undefined}
 */
function cache(value) {
  if (value === undefined) {
    return undefined;
  }
  if (!isPlainObject(value)) {
    throw new TypeError("Option cache must be an object with ttl and store.");
  }
  for (const name of Object.keys(value)) {
    if (!["ttl", "blockedTtl", "store"].includes(name)) {
      throw new TypeError(`Unknown cache option: ${name}.`);
    }
  }
  const store = /** @type {{ get?: unknown, set?: unknown } | null | undefined} */ (value.store);
  if (store === null || typeof store !== "object" || typeof store.get !== "function" || typeof store.set !== "function") {
    throw new TypeError("Option cache.store must be an object with get and set methods.");
  }
  return Object.freeze({
    ttl: positive("cache.ttl", value.ttl),
    blockedTtl: value.blockedTtl === undefined ? undefined : positive("cache.blockedTtl", value.blockedTtl),
    store: /** @type {CacheOptions["store"]} */ (store),
  });
}

/**
 * Validates options and fills in defaults.
 *
 * @param {LinkCheckerOptions} [options]
 * @returns {Readonly<Settings>}
 */
export function resolveOptions(options = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError("Options must be an object.");
  }
  for (const name of Object.keys(options)) {
    if (!names.has(name)) {
      throw new TypeError(`Unknown option: ${name}.`);
    }
  }
  /** @type {Record<string, unknown>} */
  const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  const value = { ...defaults, ...given };
  if (typeof value.userAgent !== "string") {
    throw new TypeError("Option userAgent must be a string.");
  }
  const dispatcher = /** @type {unknown} */ (given.dispatcher);
  if (dispatcher !== undefined && (dispatcher === null || typeof dispatcher !== "object" ||
    typeof (/** @type {{ dispatch?: unknown }} */ (dispatcher)).dispatch !== "function")) {
    throw new TypeError("Option dispatcher must be an undici Dispatcher.");
  }
  if (value.fallbacks !== null && typeof value.fallbacks !== "function") {
    throw new TypeError("Option fallbacks must be a function or null.");
  }
  return Object.freeze({
    methods: methods(value.methods),
    timeout: number("timeout", value.timeout, { minimum: 1 }),
    userAgent: value.userAgent,
    headers: headers("headers", value.headers),
    hostHeaders: hostHeaders(value.hostHeaders),
    maxRedirects: number("maxRedirects", value.maxRedirects, { integer: true }),
    concurrency: number("concurrency", value.concurrency, { minimum: 1, integer: true }),
    retries: number("retries", value.retries, { integer: true }),
    retryStatusCodes: value.retryStatusCodes === null ? null : statusCodes("retryStatusCodes", value.retryStatusCodes),
    retryDelay: number("retryDelay", value.retryDelay, {}),
    retryBackoff: number("retryBackoff", value.retryBackoff, { minimum: 1 }),
    retryJitter: number("retryJitter", value.retryJitter, { maximum: 1 }),
    maxRetryDelay: number("maxRetryDelay", value.maxRetryDelay, {}),
    respectRetryAfter: boolean("respectRetryAfter", value.respectRetryAfter),
    maxConcurrencyPerHost: value.maxConcurrencyPerHost === null ? null :
      number("maxConcurrencyPerHost", value.maxConcurrencyPerHost, { minimum: 1, integer: true }),
    minHostInterval: number("minHostInterval", value.minHostInterval, {}),
    rateLimitRetries: number("rateLimitRetries", value.rateLimitRetries, { integer: true }),
    rateLimitStatusCodes: statusCodes("rateLimitStatusCodes", value.rateLimitStatusCodes),
    rateLimitBackoff: number("rateLimitBackoff", value.rateLimitBackoff, {}),
    maxRateLimitDelay: number("maxRateLimitDelay", value.maxRateLimitDelay, {}),
    blockedStatusCodes: statusCodes("blockedStatusCodes", value.blockedStatusCodes),
    detectChallenges: boolean("detectChallenges", value.detectChallenges),
    deduplicate: boolean("deduplicate", value.deduplicate),
    cache: cache(given.cache),
    checkFragments: boolean("checkFragments", value.checkFragments),
    fragmentsToSkip: fragmentsToSkip(value.fragmentsToSkip),
    followMetaRefresh: boolean("followMetaRefresh", value.followMetaRefresh),
    fallbacks: /** @type {Fallbacks | null} */ (value.fallbacks),
    dispatcher: /** @type {Dispatcher | undefined} */ (dispatcher),
  });
}
