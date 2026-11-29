import { createHash } from "node:crypto";
import { mergeHeaders, requestHeaders } from "./headers.js";

/**
 * @typedef {import("./stores.js").CacheStore} CacheStore
 * @typedef {import("./options.js").Settings} Settings
 * @typedef {import("./link-checker.js").SharedResult} SharedResult
 * @typedef {import("./link-checker.js").Redirect} Redirect
 */

/**
 * Cache options. Durations are in milliseconds.
 *
 * @typedef {object} CacheOptions
 * @property {number} ttl How long a success is reused.
 * @property {number} [blockedTtl] How long a blocked result is reused; blocked results are not cached without it.
 * @property {CacheStore} store Where entries are kept, such as a `FileStore` or a `MemoryStore`.
 */

/**
 * @typedef {object} Entry
 * @property {number} version
 * @property {number} checkedAt
 * @property {"success" | "blocked"} state
 * @property {string} method
 * @property {number} status
 * @property {string} resultUrl
 * @property {Redirect[]} redirects
 * @property {string} [challenge]
 * @property {string[] | null} [anchors] The fragment targets of a page that was read, or `null` when it is not HTML.
 */

const version = 1;

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isSafeUrl(value) {
  if (typeof value !== "string" || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === "";
}

/**
 * @param {unknown} value
 * @returns {value is Redirect[]}
 */
function isRedirects(value) {
  return Array.isArray(value) && value.every((hop) => hop !== null && typeof hop === "object" &&
    isSafeUrl(hop.url) && isSafeUrl(hop.to) && Number.isInteger(hop.status) && typeof hop.permanent === "boolean" &&
    typeof hop.metaRefresh === "boolean");
}

/**
 * Reuses successes and, with `blockedTtl`, blocked results across checkers and runs. Failures and errors are never
 * stored, nor results whose URLs contain credentials. A store that fails is treated as empty.
 */
export class ResultCache {
  /** @type {CacheOptions} */
  #options;

  /** @type {Readonly<Settings>} */
  #settings;

  /**
   * The headers sent to each host without extra headers, as sorted `name: value` lines, since every URL of a host
   * shares them.
   *
   * @type {Map<string, string[]>}
   */
  #hostHeaders = new Map();

  /**
   * @param {CacheOptions} options
   * @param {Readonly<Settings>} settings
   */
  constructor(options, settings) {
    this.#options = options;
    this.#settings = settings;
  }

  /**
   * The key of a URL without a fragment: a hash of the URL and the settings that change its result.
   *
   * @param {URL} url
   * @param {Record<string, string>} [extra] Headers that replace those of the settings.
   * @returns {string}
   */
  key(url, extra = {}) {
    const settings = this.#settings;
    const empty = Object.keys(extra).length === 0;
    let headers = empty ? this.#hostHeaders.get(url.hostname) : undefined;
    if (!headers) {
      headers = Object.entries(mergeHeaders([requestHeaders(url, settings), extra]))
        .map(([name, value]) => `${name.toLowerCase()}: ${value}`)
        .sort();
      if (empty) {
        this.#hostHeaders.set(url.hostname, headers);
      }
    }
    const identity = [version, url.href, settings.methods, headers, settings.maxRedirects];
    return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  }

  /**
   * The fresh cached result of a URL without a fragment, or `undefined`.
   *
   * @param {URL} url
   * @param {boolean} read Whether the result must have read the page.
   * @param {Record<string, string>} [extra]
   * @returns {Promise<SharedResult | undefined>}
   */
  async get(url, read, extra) {
    /** @type {unknown} */
    let value;
    try {
      value = await this.#options.store.get(this.key(url, extra));
    } catch {
      return undefined;
    }
    const entry = this.#valid(value);
    if (!entry || (read && entry.anchors === undefined)) {
      return undefined;
    }
    return {
      resultUrl: entry.resultUrl,
      state: entry.state,
      reason: `HTTP ${entry.status}`,
      method: entry.method,
      status: entry.status,
      headers: undefined,
      redirects: entry.redirects.map(({ url: from, status, to, permanent, metaRefresh }) =>
        ({ url: from, status, to, permanent, metaRefresh })),
      permanentRedirect: entry.redirects.some((redirect) => redirect.permanent),
      error: undefined,
      errorType: undefined,
      challenge: entry.challenge,
      cached: true,
      invalidMetaRefresh: undefined,
      anchors: entry.anchors === undefined ? undefined : entry.anchors && new Set(entry.anchors),
    };
  }

  /**
   * Stores a result of a URL without a fragment, if it may be cached.
   *
   * @param {URL} url
   * @param {SharedResult} result
   * @param {Record<string, string>} [extra]
   * @returns {Promise<void>}
   */
  async set(url, result, extra) {
    if (!(result.state === "success" || (result.state === "blocked" && this.#options.blockedTtl !== undefined))) {
      return;
    }
    if (!isSafeUrl(result.resultUrl) || !isRedirects(result.redirects)) {
      return;
    }
    /** @type {Entry} */
    const entry = {
      version,
      checkedAt: Date.now(),
      state: result.state,
      method: /** @type {string} */ (result.method),
      status: /** @type {number} */ (result.status),
      resultUrl: result.resultUrl,
      redirects: result.redirects,
    };
    if (result.challenge !== undefined) {
      entry.challenge = result.challenge;
    }
    if (result.anchors !== undefined) {
      entry.anchors = result.anchors && [...result.anchors];
    }
    try {
      await this.#options.store.set(this.key(url, extra), entry);
    } catch {
      // A cache that cannot be written only means that the link is checked again next time.
    }
  }

  /**
   * The entry, if it is well formed, fresh, and still classified the same way by the current settings.
   *
   * @param {unknown} value
   * @returns {Entry | undefined}
   */
  #valid(value) {
    if (value === null || typeof value !== "object") {
      return undefined;
    }
    const entry = /** @type {Partial<Entry>} */ (value);
    const ttl = entry.state === "blocked" ? this.#options.blockedTtl : this.#options.ttl;
    const now = Date.now();
    if (entry.version !== version || (entry.state !== "success" && entry.state !== "blocked") || ttl === undefined || typeof entry.checkedAt !== "number" ||
      !(entry.checkedAt <= now && now - entry.checkedAt < ttl) || typeof entry.method !== "string" ||
      !Number.isInteger(entry.status) || !isSafeUrl(entry.resultUrl) || !isRedirects(entry.redirects) ||
      !(entry.challenge === undefined || typeof entry.challenge === "string") ||
      !(entry.anchors === undefined || entry.anchors === null ||
        (Array.isArray(entry.anchors) && entry.anchors.every((anchor) => typeof anchor === "string")))) {
      return undefined;
    }
    const status = /** @type {number} */ (entry.status);
    const settings = this.#settings;
    const valid = entry.state === "success" ? status >= 200 && status <= 299 :
      settings.blockedStatusCodes.includes(status) || (settings.detectChallenges && entry.challenge !== undefined);
    return valid ? /** @type {Entry} */ (entry) : undefined;
  }
}
