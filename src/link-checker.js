import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { EnvHttpProxyAgent } from "undici";
import { ResultCache } from "./cache.js";
import { RedirectLimitError, RedirectLoopError, UnsupportedSchemeError } from "./errors.js";
import { requestHeaders } from "./headers.js";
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
 * @property {number} status The redirect status code.
 * @property {string} to The resolved URL that it redirected to.
 * @property {boolean} permanent Whether the redirect was permanent (301 or 308).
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
 * @param {Omit<LinkCheckResult, "url" | "metadata">} shared
 * @param {string} url
 * @param {string} fragment The submitted fragment, with its `#`, or an empty string.
 * @param {unknown} metadata
 * @returns {LinkCheckResult}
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

  /** @type {Map<string, Promise<Omit<LinkCheckResult, "url" | "metadata">>>} */
  #checks = new Map();

  /** @type {ResultCache | undefined} */
  #cache;

  /**
   * @param {LinkCheckerOptions} [options]
   */
  constructor(options) {
    super();
    this.#settings = resolveOptions(options);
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
    const run = { dispatcher, hosts: new HostLimiter(this.#settings) };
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
      return this.#result(url, metadata, { url, method: undefined, error: toError(error), redirects: [] });
    }
    if (!isHttp(parsed)) {
      const error = new UnsupportedSchemeError(url);
      return this.#result(url, metadata, { url, method: undefined, error, redirects: [] });
    }
    const target = new URL(parsed);
    target.hash = "";
    if (!this.#settings.deduplicate || hasCredentials(target)) {
      return forSubmission(await this.#checkCached(target, run), url, parsed.hash, metadata);
    }
    let check = this.#checks.get(target.href);
    if (!check) {
      check = this.#checkCached(target, run);
      this.#checks.set(target.href, check);
    }
    return forSubmission(await check, url, parsed.hash, metadata);
  }

  /**
   * Checks a URL without a fragment, or reuses its cached result.
   *
   * @param {URL} target
   * @param {Run} run
   * @returns {Promise<Omit<LinkCheckResult, "url" | "metadata">>}
   */
  async #checkCached(target, run) {
    const cache = hasCredentials(target) ? undefined : this.#cache;
    const cached = await cache?.get(target);
    if (cached) {
      return cached;
    }
    const result = await this.#request(target, run);
    await cache?.set(target, result);
    return result;
  }

  /**
   * Checks a URL with every method, retries, and rate limit pauses.
   *
   * @param {URL} parsed
   * @param {Run} run
   * @returns {Promise<LinkCheckResult>}
   */
  async #request(parsed, run) {
    const settings = this.#settings;
    let retriesLeft = settings.retries;
    let rateLimitRetriesLeft = settings.rateLimitRetries;
    let retryCount = 0;
    /** @type {Attempt | undefined} */
    let attempt;
    for (const method of settings.methods) {
      attempt = await this.#follow(parsed, method, run);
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
        attempt = await this.#follow(parsed, method, run);
      }
      if (this.#succeeded(attempt)) {
        break;
      }
    }
    return this.#result(parsed.href, undefined, /** @type {Attempt} */ (attempt));
  }

  /**
   * @param {Attempt} attempt
   * @returns {boolean}
   */
  #succeeded(attempt) {
    return attempt.status !== undefined && attempt.status >= 200 && attempt.status <= 299;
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
   * @param {Run} run
   * @returns {Promise<Attempt>}
   */
  async #follow(start, method, run) {
    const settings = this.#settings;
    /** @type {Redirect[]} */
    const redirects = [];
    const requested = [withoutFragment(start)];
    let url = start;
    for (;;) {
      /** @type {{ status: number, headers: ResponseHeaders }} */
      let response;
      const host = url.hostname;
      await run.hosts.acquire(host);
      try {
        response = await send(url, method, requestHeaders(url, settings), settings.timeout, run.dispatcher);
      } catch (error) {
        return { url, method, error: toError(error), redirects };
      } finally {
        run.hosts.release(host);
      }
      if (!settings.rateLimitStatusCodes.includes(response.status)) {
        run.hosts.reset(host);
      }
      const location = response.headers.location;
      if (!redirectCodes.has(response.status) || location === undefined) {
        return { url, method, status: response.status, headers: response.headers, redirects };
      }
      /** @type {URL} */
      let target;
      try {
        target = new URL(Array.isArray(location) ? location[0] : location, url);
      } catch (error) {
        return { url, method, error: toError(error), redirects };
      }
      // A redirect without a fragment keeps the fragment of the URL that redirected (RFC 9110, section 10.2.2).
      if (!target.hash && url.hash) {
        target.hash = url.hash;
      }
      const permanent = response.status === 301 || response.status === 308;
      redirects.push({ url: url.href, status: response.status, to: target.href, permanent });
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
   * @param {string} url
   * @param {unknown} metadata
   * @param {Attempt} attempt
   * @returns {LinkCheckResult}
   */
  #result(url, metadata, attempt) {
    const common = {
      url,
      resultUrl: String(attempt.url),
      method: attempt.method,
      redirects: attempt.redirects,
      permanentRedirect: attempt.redirects.some((redirect) => redirect.permanent),
      cached: false,
      metadata,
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
