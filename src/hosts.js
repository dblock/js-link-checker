import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * @typedef {object} HostState
 * @property {number} active Requests in flight, including those waiting for their start time.
 * @property {(() => void)[]} waiting Requests waiting for a free slot, oldest first.
 * @property {number} nextStart The earliest start of the next request, for `minHostInterval`.
 * @property {number} pausedUntil The end of the current rate limit pause.
 * @property {number} backoff The number of rate limit pauses since the host last answered otherwise.
 */

/**
 * @typedef {object} HostLimits
 * @property {number | null} maxConcurrencyPerHost
 * @property {number} minHostInterval
 * @property {number} rateLimitBackoff
 * @property {number} maxRateLimitDelay
 */

/**
 * Limits the requests to each host: how many are in flight, how far apart they start, and pauses after rate limits.
 * Hosts are URL host names, which ignore the scheme and port and are lowercase.
 */
export class HostLimiter {
  /** @type {HostLimits} */
  #limits;

  /** @type {() => number} */
  #now;

  /** @type {Map<string, HostState>} */
  #hosts = new Map();

  /**
   * @param {HostLimits} limits
   * @param {() => number} [now] A monotonic clock in milliseconds.
   */
  constructor(limits, now = () => performance.now()) {
    this.#limits = limits;
    this.#now = now;
  }

  /**
   * Waits until a request to the host may start, and reserves it; call `release` when it ends.
   *
   * @param {string} host
   * @returns {Promise<void>}
   */
  async acquire(host) {
    const state = this.#state(host);
    const max = this.#limits.maxConcurrencyPerHost;
    if (max !== null && state.active >= max) {
      await new Promise((resolve) => state.waiting.push(() => resolve(undefined)));
    } else {
      state.active += 1;
    }
    for (;;) {
      const now = this.#now();
      const start = Math.max(state.pausedUntil, state.nextStart);
      if (start <= now) {
        if (this.#limits.minHostInterval > 0) {
          state.nextStart = now + this.#limits.minHostInterval;
        }
        return;
      }
      await sleep(start - now);
    }
  }

  /**
   * Ends a request to the host and hands its slot to the oldest waiting request.
   *
   * @param {string} host
   */
  release(host) {
    const state = this.#state(host);
    const next = state.waiting.shift();
    if (next) {
      next();
    } else {
      state.active -= 1;
    }
  }

  /**
   * Pauses every request to the host after a rate-limited response and returns the pause. The pause starts at
   * `rateLimitBackoff` and doubles with each further rate-limited response, except those that arrive while the host is
   * already paused, such as the rest of a burst. `Retry-After` lengthens it, and `maxRateLimitDelay` caps it.
   *
   * @param {string} host
   * @param {number} retryAfter The `Retry-After` delay, or 0.
   * @returns {number}
   */
  pause(host, retryAfter) {
    const state = this.#state(host);
    const now = this.#now();
    if (!(state.pausedUntil > now && state.backoff > 0)) {
      state.backoff += 1;
    }
    const { rateLimitBackoff, maxRateLimitDelay } = this.#limits;
    const delay = Math.min(Math.max(rateLimitBackoff * 2 ** (state.backoff - 1), retryAfter), maxRateLimitDelay);
    state.pausedUntil = Math.max(state.pausedUntil, now + delay);
    return delay;
  }

  /**
   * Resets the rate limit backoff of the host after a response that was not rate limited.
   *
   * @param {string} host
   */
  reset(host) {
    this.#state(host).backoff = 0;
  }

  /**
   * @param {string} host
   * @returns {HostState}
   */
  #state(host) {
    let state = this.#hosts.get(host);
    if (!state) {
      state = { active: 0, waiting: [], nextStart: 0, pausedUntil: 0, backoff: 0 };
      this.#hosts.set(host, state);
    }
    return state;
  }
}
