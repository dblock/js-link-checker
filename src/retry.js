/**
 * The delay, in milliseconds, that a `Retry-After` header value asks for: delta-seconds or an HTTP date. Invalid,
 * missing, and past values ask for no delay.
 *
 * @param {string | string[] | undefined} value The header value.
 * @param {number} [now] The current time in milliseconds since the epoch.
 * @returns {number}
 */
export function parseRetryAfter(value, now = Date.now()) {
  const text = (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
  if (/^\d+$/u.test(text)) {
    return Number(text) * 1000;
  }
  const date = Date.parse(text);
  return Number.isNaN(date) ? 0 : Math.max(date - now, 0);
}

/**
 * @typedef {object} RetrySettings
 * @property {number} retryDelay The delay before the first retry, in milliseconds.
 * @property {number} retryBackoff The factor that multiplies the delay before each further retry.
 * @property {number} retryJitter The largest random fraction added to each delay, from 0 to 1.
 * @property {number} maxRetryDelay The longest delay, in milliseconds.
 * @property {boolean} respectRetryAfter Whether a longer `Retry-After` delay replaces the computed one.
 */

/**
 * The delay, in milliseconds, before a retry.
 *
 * @param {RetrySettings} settings
 * @param {number} retryCount The number of the retry, starting at 1.
 * @param {number} retryAfter The delay that the response's `Retry-After` header asked for, in milliseconds.
 * @param {() => number} [random] A source of random numbers in [0, 1).
 * @returns {number}
 */
export function retryDelay(settings, retryCount, retryAfter, random = Math.random) {
  let delay = settings.retryDelay * settings.retryBackoff ** (retryCount - 1);
  if (settings.respectRetryAfter) {
    delay = Math.max(delay, retryAfter);
  }
  if (settings.retryJitter > 0) {
    delay *= 1 + random() * settings.retryJitter;
  }
  return Math.min(delay, settings.maxRetryDelay);
}
