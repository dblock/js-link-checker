import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { EnvHttpProxyAgent } from "undici";
import { ResultCache } from "./cache.js";
import { RedirectLimitError, RedirectLoopError, UnsupportedSchemeError } from "./errors.js";
import { mergeHeaders, requestHeaders } from "./headers.js";
import { missingFragment, fragmentTarget } from "./fragments.js";
import { HostLimiter } from "./hosts.js";
import { resolveOptions } from "./options.js";
import { errorType, send } from "./request.js";
import { parseRetryAfter, retryDelay } from "./retry.js";

/**
 * @typedef {import("./options.js").LinkCheckerOptions} LinkCheckerOptions
 * @typedef {import("./options.js").Settings} Settings
 * @typedef {import("./request.js").ResponseHeaders} ResponseHeaders
 * @typedef {import("./request.js").ErrorType} ErrorType
 * @typedef {import("undici").Dispatcher} Dispatcher
 * @typedef {import("./fallbacks.js").Fallback} Fallback
 * @typedef {Record<string, string>} Headers
 */

/**
 * What the requests of one run share.
 *
 * @typedef {object} Run
 * @property {Dispatcher} dispatcher
 * @property {HostLimiter} hosts
 */

/**
 * The outcome of a check. A `blocked` link answered with a status or bot challenge that bot protection uses, such as
 * 403 or 429, so it could not be verified; it is not known to be broken.
 *
 * @typedef {"success" | "failure" | "error" | "blocked"} ResultState
 */

/**
 * A redirect that a check followed.
 *
 * @typedef {object} Redirect
 * @property {string} url The URL that redirected.
 * @property {number} status The redirect status code, or the status of the page whose meta refresh it was.
 * @property {string} to The resolved URL that it redirected to.
 * @property {boolean} permanent Whether the redirect was permanent (301 or 308).
 * @property {boolean} metaRefresh Whether the redirect was a `<meta http-equiv="refresh">` of a page.
 */

/**
 * The result of checking one link.
 *
 * @typedef {object} LinkCheckResult
 * @property {string} url The URL as submitted.
 * @property {string} resultUrl The URL of the final response, after redirects; it keeps the submitted fragment unless a
 *   redirect replaced it.
 * @property {ResultState} state
 * @property {string} reason A stable explanation, such as `HTTP 200`, `HTTP 404`, `Timeout`, or `Redirect loop`.
 * @property {string | undefined} method The HTTP method of the final request, or `undefined` when none was sent.
 * @property {number | undefined} status The final status code, or `undefined` for an error.
 * @property {ResponseHeaders | undefined} headers The final response headers, or `undefined` for an error.
 * @property {Redirect[]} redirects The redirects of the final request, oldest first.
 * @property {boolean} permanentRedirect Whether any of the redirects was permanent.
 * @property {Error | undefined} error The error, for an `error` result.
 * @property {ErrorType | undefined} errorType Whether the error was a timeout, a connection error, or another error.
 * @property {string | undefined} challenge The name of the bot challenge that the final response carries, such as
 *   `Cloudflare`, or `undefined`.
 * @property {boolean} cached Whether the result came from the cache; a cached result has no `headers`.
 * @property {string | undefined} missingFragment The fragment, without its `#`, that the final page lacks, or
 *   `undefined`.
 * @property {string | undefined} invalidMetaRefresh The target of the final page's meta refresh, as written, when it is
 *   not a valid HTTP or HTTPS URL, or `undefined`.
 * @property {string[]} fallbacks The fallback URLs whose success the result is, without requesting the link; empty
 *   when the link itself was checked.
 * @property {unknown} metadata The metadata submitted with the link.
 */

/**
 * The results of a checker, grouped by state.
 *
 * @typedef {Record<ResultState, LinkCheckResult[]>} LinkCheckResults
 */

/**
 * What one method's request, with its redirects, ended with.
 *
 * @typedef {object} Attempt
 * @property {URL | string} url The last URL requested, or the submitted URL when it could not be parsed.
 * @property {string | undefined} method
 * @property {number} [status]
 * @property {ResponseHeaders} [headers]
 * @property {Error} [error]
 * @property {Redirect[]} redirects
 * @property {ReadonlySet<string> | null} [anchors] The fragment targets of a page that was read, or `null` when it
 *   is not HTML.
 * @property {string} [invalidMetaRefresh]
 */

/**
 * The result of a check of a URL without a fragment, shared by its submissions, with the fragment targets of its page
 * when it was read.
 *
 * @typedef {Omit<LinkCheckResult, "url" | "metadata" | "missingFragment" | "fallbacks"> & {
 *   anchors: ReadonlySet<string> | null | undefined }} SharedResult
 */

const redirectCodes = new Set([301, 302, 303, 307, 308]);

/**
 * @param {URL} url
 * @returns {string}
 */
function withoutFragment(url) {
  const copy = new URL(url);
  copy.hash = "";
  return copy.href;
}

/**
 * @param {URL} url
 * @returns {boolean}
 */
function hasCredentials(url) {
  return url.username !== "" || url.password !== "";
}

/**
 * The result of a check of a URL without a fragment, for a submission with a fragment: the fragment carries over each
 * redirect that does not set its own, the way it does when the submitted URL is requested.
 *
 * @param {Omit<SharedResult, "anchors">} shared
 * @param {string} url
 * @param {string} fragment The submitted fragment, with its `#`, or an empty string.
 * @param {unknown} metadata
 * @returns {Omit<LinkCheckResult, "missingFragment" | "fallbacks">}
 */
function forSubmission(shared, url, fragment, metadata) {
  /**
   * @param {string} href
   * @param {string} inherited
   * @returns {URL}
   */
  const withFragment = (href, inherited) => {
    const target = new URL(href);
    if (!target.hash && inherited) {
      target.hash = inherited;
    }
    return target;
  };
  // The fragment of each URL in the chain: the submitted one, then each redirect's own or the one before it.
  const fragments = [fragment];
  const redirects = shared.redirects.map((redirect, index) => {
    const to = withFragment(redirect.to, fragments[index]);
    fragments.push(to.hash);
    return { ...redirect, url: withFragment(redirect.url, fragments[index]).href, to: to.href };
  });
  const last = shared.redirects.at(-1);
  // A result ends at the last redirect's target, or at its origin when following it failed.
  const ended = last && shared.resultUrl !== last.to ? fragments.length - 2 : fragments.length - 1;
  return { ...shared, url, resultUrl: withFragment(shared.resultUrl, fragments[ended]).href, redirects, metadata };
}

/**
 * @param {URL} url
 * @returns {boolean}
 */
function isHttp(url) {
  return url.protocol === "http:" || url.protocol === "https:";
}

/**
 * Known bot challenges: their name, and the response header and value that identify them.
 *
 * @type {[string, string, string][]}
 */
const challenges = [
  // https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/
  ["Cloudflare", "cf-mitigated", "challenge"],
];

/**
 * @param {ResponseHeaders} headers
 * @returns {string | undefined}
 */
function challenge(headers) {
  const found = challenges.find(([, header, value]) => {
    const given = headers[header];
    return given !== undefined && [given].flat().join(",").split(",").some((part) => part.trim() === value);
  });
  return found?.[0];
}

/**
 * @param {unknown} error
 * @returns {Error}
 */
function toError(error) {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * @param {Error} error
 * @param {ErrorType} type
 * @returns {string}
 */
function errorReason(error, type) {
  if (error instanceof RedirectLoopError) {
    return "Redirect loop";
  }
  if (error instanceof RedirectLimitError) {
    return "Too many redirects";
  }
  if (error instanceof UnsupportedSchemeError) {
    return "Unsupported scheme";
  }
  if (/** @type {{ code?: unknown }} */ (error).code === "ERR_INVALID_URL") {
    return "Invalid URL";
  }
  if (type === "timeout") {
    return "Timeout";
  }
  return type === "connection" ? "Connection error" : `Error (${error.name})`;
}

/**
 * Checks lists of HTTP and HTTPS links in process.
 *
 * Results are emitted as `result` and then as their state: `success`, `failure`, `blocked`, or `error`. An `error` result is
 * emitted only when there are `error` listeners, so that it is never thrown the way an `EventEmitter` throws unhandled
 * `error` events; it is a link that could not be checked, not a failure of the checker.
 */
export class LinkChecker extends EventEmitter {
  /** @type {Readonly<Settings>} */
  #settings;

  /** @type {{ url: string, metadata: unknown }[]} */
  #queue = [];

  /** @type {LinkCheckResults} */
  #results = { success: [], failure: [], error: [], blocked: [] };

  /** @type {Promise<LinkCheckResults> | undefined} */
  #running;

  /** @type {unknown[]} */
  #listenerErrors = [];

  /** @type {Map<string, Promise<SharedResult>>} */
  #checks = new Map();

  /** @type {ResultCache | undefined} */
  #cache;

  /**
   * The request limits and rate limit pauses of each host, kept across runs.
   *
   * @type {HostLimiter}
   */
  #hosts;

  /**
   * @param {LinkCheckerOptions} [options]
   */
  constructor(options) {
    super();
    this.#settings = resolveOptions(options);
    this.#hosts = new HostLimiter(this.#settings);
    if (this.#settings.cache) {
      this.#cache = new ResultCache(this.#settings.cache, this.#settings);
    }
  }

  /**
   * The validated options with their defaults.
   *
   * @returns {Readonly<Settings>}
   */
  get options() {
    return this.#settings;
  }

  /**
   * Every result so far, grouped by state.
   *
   * @returns {LinkCheckResults}
   */
  get results() {
    return {
      success: [...this.#results.success],
      failure: [...this.#results.failure],
      error: [...this.#results.error],
      blocked: [...this.#results.blocked],
    };
  }

  /**
   * Queues a link. It is checked by the current run, if one is in progress, or else by the next one.
   *
   * @param {string | URL} url
   * @param {unknown} [metadata] Any value, such as a source location, that is returned with the result.
   * @returns {this}
   */
  check(url, metadata) {
    if (typeof url !== "string" && !(url instanceof URL)) {
      throw new TypeError("The URL must be a string or a URL.");
    }
    this.#queue.push({ url: String(url), metadata });
    return this;
  }

  /**
   * Checks the queued links, including links queued while it runs, and resolves to every result of this checker.
   * Calling it again while it runs returns the same promise. It rejects with the error that a listener threw, after
   * the other links have been checked, or with an `AggregateError` when several listeners threw.
   *
   * @returns {Promise<LinkCheckResults>}
   */
  run() {
    this.#running ??= this.#run().finally(() => {
      this.#running = undefined;
    });
    return this.#running;
  }

  /**
   * @returns {Promise<LinkCheckResults>}
   */
  async #run() {
    const dispatcher = this.#settings.dispatcher ?? new EnvHttpProxyAgent();
    /** @type {Run} */
    const run = { dispatcher, hosts: this.#hosts };
    try {
      while (this.#queue.length > 0) {
        const workers = Math.min(this.#settings.concurrency, this.#queue.length);
        await Promise.all(Array.from({ length: workers }, () => this.#work(run)));
      }
    } finally {
      if (!this.#settings.dispatcher) {
        await dispatcher.close();
      }
    }
    const errors = this.#listenerErrors.splice(0);
    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(errors, "Result listeners threw errors.");
    }
    return this.results;
  }

  /**
   * @param {Run} run
   * @returns {Promise<void>}
   */
  async #work(run) {
    for (let item = this.#queue.shift(); item; item = this.#queue.shift()) {
      const result = await this.#checkLink(item.url, item.metadata, run);
      this.#results[result.state].push(result);
      this.#emit("result", result);
      this.#emit(result.state, result);
    }
  }

  /**
   * @param {string} event
   * @param {LinkCheckResult} result
   */
  #emit(event, result) {
    if (event === "error" && this.listenerCount("error") === 0) {
      return;
    }
    try {
      this.emit(event, result);
    } catch (error) {
      this.#listenerErrors.push(error);
    }
  }

  /**
   * @param {string} url
   * @param {unknown} metadata
   * @param {Run} run
   * @returns {Promise<LinkCheckResult>}
   */
  async #checkLink(url, metadata, run) {
    /** @type {URL} */
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      return this.#invalid(url, metadata, toError(error));
    }
    if (!isHttp(parsed)) {
      return this.#invalid(url, metadata, new UnsupportedSchemeError(url));
    }
    const fallback = await this.#fallback(parsed, url, metadata, run);
    if (fallback) {
      return fallback;
    }
    const target = new URL(parsed);
    target.hash = "";
    const read = this.#needsPage(target, parsed.hash);
    return this.#forSubmission(await this.#shared(target, read, {}, run), url, parsed.hash, metadata);
  }

  /**
   * The check of a URL without a fragment, shared by its submissions unless deduplication is off or it has
   * credentials. A check that read the page serves every submission, and one that did not serves those that do not
   * need it; checks with other headers are separate.
   *
   * @param {URL} target
   * @param {boolean} read
   * @param {Headers} extra Headers that replace those of the settings.
   * @param {Run} run
   * @returns {Promise<SharedResult>}
   */
  #shared(target, read, extra, run) {
    if (!this.#settings.deduplicate || hasCredentials(target)) {
      return this.#checkCached(target, read, extra, run);
    }
    const names = Object.keys(extra).length === 0 ? [] :
      Object.entries(mergeHeaders([extra])).map(([name, value]) => [name.toLowerCase(), value]).sort();
    const prefix = names.length > 0 ? `${JSON.stringify(names)} ` : "";
    let check = this.#checks.get(`${prefix}GET ${target.href}`) ??
      (read ? undefined : this.#checks.get(`${prefix}${target.href}`));
    if (!check) {
      check = this.#checkCached(target, read, extra, run);
      this.#checks.set(`${prefix}${read ? "GET " : ""}${target.href}`, check);
    }
    return check;
  }

  /**
   * The success of a link whose fallbacks all succeeded, or `undefined` when it has none or any of them did not
   * succeed, including one that is not a valid HTTP or HTTPS URL.
   *
   * @param {URL} parsed
   * @param {string} url
   * @param {unknown} metadata
   * @param {Run} run
   * @returns {Promise<LinkCheckResult | undefined>}
   */
  async #fallback(parsed, url, metadata, run) {
    const fallbacks = this.#settings.fallbacks;
    if (!fallbacks) {
      return undefined;
    }
    /** @type {Fallback[]} */
    let list;
    try {
      list = [...fallbacks(new URL(parsed))];
    } catch (error) {
      return this.#invalid(url, metadata, toError(error));
    }
    const targets = list.map(({ url: href }) => URL.canParse(String(href)) ? new URL(String(href)) : undefined);
    if (list.length === 0 || !targets.every((target) => target && isHttp(target))) {
      return undefined;
    }
    const urls = /** @type {URL[]} */ (targets);
    for (const target of urls) {
      target.hash = "";
    }
    const results = await Promise.all(urls.map((target, index) =>
      this.#shared(target, false, list[index].headers ?? {}, run)));
    if (!results.every((result) => result.state === "success")) {
      return undefined;
    }
    return {
      url,
      resultUrl: url,
      state: "success",
      reason: "Fallback",
      method: undefined,
      status: undefined,
      headers: undefined,
      redirects: [],
      permanentRedirect: false,
      error: undefined,
      errorType: undefined,
      challenge: undefined,
      cached: results.every((result) => result.cached),
      missingFragment: undefined,
      invalidMetaRefresh: undefined,
      fallbacks: urls.map((target) => target.href),
      metadata,
    };
  }

  /**
   * The error result of a link that cannot be requested.
   *
   * @param {string} url
   * @param {unknown} metadata
   * @param {Error} error
   * @returns {LinkCheckResult}
   */
  #invalid(url, metadata, error) {
    const { anchors, ...shared } = this.#result({ url, method: undefined, error, redirects: [] });
    return { ...shared, url, missingFragment: undefined, fallbacks: [], metadata };
  }

  /**
   * Whether checking a link needs its page: to follow every meta refresh or to look for its fragment.
   *
   * @param {URL} target The URL without its fragment.
   * @param {string} fragment
   * @returns {boolean}
   */
  #needsPage(target, fragment) {
    const settings = this.#settings;
    return settings.followMetaRefresh || (settings.checkFragments &&
      fragmentTarget(target.href, fragment.slice(1), settings.fragmentsToSkip) !== undefined);
  }

  /**
   * The result of a submission from a shared result, which fails when its page lacks the fragment.
   *
   * @param {SharedResult} shared
   * @param {string} url
   * @param {string} fragment
   * @param {unknown} metadata
   * @returns {LinkCheckResult}
   */
  #forSubmission(shared, url, fragment, metadata) {
    const { anchors, ...rest } = shared;
    const result = forSubmission(rest, url, fragment, metadata);
    const missing = this.#settings.checkFragments && result.state === "success" && anchors ?
      missingFragment(new URL(result.resultUrl), anchors, this.#settings.fragmentsToSkip) : undefined;
    if (missing === undefined) {
      return { ...result, missingFragment: undefined, fallbacks: [] };
    }
    return { ...result, state: "failure", reason: `Missing fragment #${missing}`, missingFragment: missing,
      fallbacks: [] };
  }

  /**
   * Checks a URL without a fragment, or reuses its cached result.
   *
   * @param {URL} target
   * @param {boolean} read Whether the check must read the page.
   * @param {Headers} extra
   * @param {Run} run
   * @returns {Promise<SharedResult>}
   */
  async #checkCached(target, read, extra, run) {
    const cache = hasCredentials(target) ? undefined : this.#cache;
    const cached = await cache?.get(target, read, extra);
    if (cached) {
      return cached;
    }
    const result = await this.#request(target, read, extra, run);
    await cache?.set(target, result, extra);
    return result;
  }

  /**
   * Checks a URL with every method, retries, and rate limit pauses. Reading the page skips `HEAD`, unless `GET` is not
   * one of the methods.
   *
   * @param {URL} parsed
   * @param {boolean} read
   * @param {Headers} extra
   * @param {Run} run
   * @returns {Promise<SharedResult>}
   */
  async #request(parsed, read, extra, run) {
    const settings = this.#settings;
    const withoutHead = settings.methods.filter((method) => method !== "HEAD");
    const methods = read && withoutHead.includes("GET") ? withoutHead : settings.methods;
    let retriesLeft = settings.retries;
    let rateLimitRetriesLeft = settings.rateLimitRetries;
    let retryCount = 0;
    /** @type {Attempt | undefined} */
    let attempt;
    for (const method of methods) {
      attempt = await this.#follow(parsed, method, extra, run);
      while (!this.#succeeded(attempt)) {
        const retryAfter = parseRetryAfter(attempt.headers?.["retry-after"]);
        if (rateLimitRetriesLeft > 0 && this.#rateLimited(attempt)) {
          // The pause delays this retry and every other request to the host.
          rateLimitRetriesLeft -= 1;
          run.hosts.pause(/** @type {URL} */ (attempt.url).hostname, retryAfter);
        } else if (retriesLeft > 0 && this.#retryable(attempt)) {
          retriesLeft -= 1;
          retryCount += 1;
          const delay = retryDelay(settings, retryCount, retryAfter);
          if (delay > 0) {
            await sleep(delay);
          }
        } else {
          break;
        }
        attempt = await this.#follow(parsed, method, extra, run);
      }
      if (this.#succeeded(attempt)) {
        break;
      }
    }
    return this.#result(/** @type {Attempt} */ (attempt));
  }

  /**
   * @param {Attempt} attempt
   * @returns {boolean}
   */
  #succeeded(attempt) {
    return attempt.status !== undefined && attempt.status >= 200 && attempt.status <= 299 &&
      attempt.invalidMetaRefresh === undefined;
  }

  /**
   * @param {Attempt} attempt
   * @returns {boolean}
   */
  #rateLimited(attempt) {
    return attempt.status !== undefined && this.#settings.rateLimitStatusCodes.includes(attempt.status);
  }

  /**
   * @param {Attempt} attempt
   * @returns {boolean}
   */
  #blocked(attempt) {
    const settings = this.#settings;
    return settings.blockedStatusCodes.includes(/** @type {number} */ (attempt.status)) ||
      (settings.detectChallenges && challenge(/** @type {ResponseHeaders} */ (attempt.headers)) !== undefined);
  }

  /**
   * @param {Attempt} attempt
   * @returns {boolean}
   */
  #retryable(attempt) {
    const codes = this.#settings.retryStatusCodes;
    if (codes === null) {
      return true;
    }
    if (attempt.error) {
      const type = errorType(attempt.error);
      return type === "timeout" || type === "connection";
    }
    return codes.includes(/** @type {number} */ (attempt.status));
  }

  /**
   * Requests a URL with one method and follows its redirects.
   *
   * @param {URL} start
   * @param {string} method
   * @param {Headers} extra Headers that replace those of the settings on every hop.
   * @param {Run} run
   * @returns {Promise<Attempt>}
   */
  async #follow(start, method, extra, run) {
    const settings = this.#settings;
    /** @type {Redirect[]} */
    const redirects = [];
    const requested = [withoutFragment(start)];
    let url = start;
    for (;;) {
      /** @type {Awaited<ReturnType<typeof send>>} */
      let response;
      const host = url.hostname;
      await run.hosts.acquire(host);
      try {
        response = await send(url, method, mergeHeaders([requestHeaders(url, settings), extra]), settings.timeout, run.dispatcher,
          method === "GET");
      } catch (error) {
        return { url, method, error: toError(error), redirects };
      } finally {
        run.hosts.release(host);
      }
      if (!settings.rateLimitStatusCodes.includes(response.status)) {
        run.hosts.reset(host);
      }
      const { status, headers, page } = response;
      const location = headers.location;
      /** @type {URL} */
      let target;
      let metaRefresh = false;
      if (redirectCodes.has(status) && location !== undefined) {
        try {
          target = new URL(Array.isArray(location) ? location[0] : location, url);
        } catch (error) {
          return { url, method, error: toError(error), redirects };
        }
      } else if (page?.refresh !== undefined) {
        const refresh = page.refresh;
        const parsed = URL.canParse(refresh, url.href) ? new URL(refresh, url) : undefined;
        if (!parsed || !isHttp(parsed)) {
          return { url, method, status, headers, redirects, invalidMetaRefresh: refresh };
        }
        target = parsed;
        metaRefresh = true;
      } else {
        const anchors = page === undefined ? undefined : page && new Set(page.anchors);
        return { url, method, status, headers, redirects, anchors };
      }
      // A redirect without a fragment keeps the fragment of the URL that redirected (RFC 9110, section 10.2.2).
      if (!target.hash && url.hash) {
        target.hash = url.hash;
      }
      const permanent = status === 301 || status === 308;
      redirects.push({ url: url.href, status, to: target.href, permanent, metaRefresh });
      /** @type {Error | undefined} */
      let error;
      if (!isHttp(target)) {
        error = new UnsupportedSchemeError(target.href);
      } else if (requested.includes(withoutFragment(target))) {
        error = new RedirectLoopError([...requested, withoutFragment(target)]);
      } else if (redirects.length > settings.maxRedirects) {
        error = new RedirectLimitError(settings.maxRedirects, [...requested, withoutFragment(target)]);
      }
      if (error) {
        return { url, method, error, redirects };
      }
      requested.push(withoutFragment(target));
      url = target;
    }
  }

  /**
   * @param {Attempt} attempt
   * @returns {SharedResult}
   */
  #result(attempt) {
    const common = {
      resultUrl: String(attempt.url),
      method: attempt.method,
      redirects: attempt.redirects,
      permanentRedirect: attempt.redirects.some((redirect) => redirect.permanent),
      cached: false,
      invalidMetaRefresh: attempt.invalidMetaRefresh,
      anchors: attempt.anchors,
    };
    if (attempt.error) {
      const type = errorType(attempt.error);
      return {
        ...common,
        state: "error",
        reason: errorReason(attempt.error, type),
        status: undefined,
        headers: undefined,
        error: attempt.error,
        errorType: type,
        challenge: undefined,
      };
    }
    /** @type {ResultState} */
    let state = "failure";
    if (attempt.invalidMetaRefresh !== undefined) {
      return { ...common, state, reason: "Invalid meta refresh URL", status: attempt.status, headers: attempt.headers,
        error: undefined, errorType: undefined, challenge: undefined };
    }
    if (this.#succeeded(attempt)) {
      state = "success";
    } else if (this.#blocked(attempt)) {
      state = "blocked";
    }
    return {
      ...common,
      state,
      reason: `HTTP ${attempt.status}`,
      status: attempt.status,
      headers: attempt.headers,
      error: undefined,
      errorType: undefined,
      challenge: challenge(/** @type {ResponseHeaders} */ (attempt.headers)),
    };
  }
}

/**
 * Checks links with a new `LinkChecker` and resolves to their results in the order of the links. The metadata of each
 * result is the index of its link.
 *
 * @param {Iterable<string | URL>} urls
 * @param {LinkCheckerOptions} [options]
 * @returns {Promise<LinkCheckResult[]>}
 */
export async function checkUrls(urls, options) {
  const checker = new LinkChecker(options);
  let count = 0;
  for (const url of urls) {
    checker.check(url, count);
    count += 1;
  }
  /** @type {LinkCheckResult[]} */
  const results = new Array(count);
  checker.on("result", (result) => {
    results[/** @type {number} */ (result.metadata)] = result;
  });
  await checker.run();
  return results;
}
