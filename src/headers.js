/**
 * @typedef {Record<string, string>} Headers
 * @typedef {string | RegExp} HostPattern
 * @typedef {[HostPattern, Headers]} HostHeaders
 */

/**
 * Whether a host pattern matches a lowercase host name: a string matches it exactly, ignoring case, and a regular
 * expression matches anywhere in it.
 *
 * @param {HostPattern} pattern
 * @param {string} host
 * @returns {boolean}
 */
function matches(pattern, host) {
  return typeof pattern === "string" ? pattern.toLowerCase() === host : host.search(pattern) !== -1;
}

/**
 * Merges header objects in order. A later header replaces an earlier one with the same name, ignoring case.
 *
 * @param {Headers[]} sources
 * @returns {Headers}
 */
export function mergeHeaders(sources) {
  /** @type {Map<string, [string, string]>} */
  const merged = new Map();
  for (const source of sources) {
    for (const [name, value] of Object.entries(source)) {
      const key = name.toLowerCase();
      merged.delete(key);
      merged.set(key, [name, value]);
    }
  }
  return Object.fromEntries(merged.values());
}

/**
 * The headers to send to a URL: the User-Agent, then the global headers, then the headers of every matching host
 * entry in order.
 *
 * @param {URL} url
 * @param {{ userAgent: string, headers: Headers, hostHeaders: HostHeaders[] }} settings
 * @returns {Headers}
 */
export function requestHeaders(url, settings) {
  const host = url.hostname.toLowerCase();
  const hostHeaders = settings.hostHeaders.filter(([pattern]) => matches(pattern, host)).map(([, headers]) => headers);
  return mergeHeaders([{ "User-Agent": settings.userAgent }, settings.headers, ...hostHeaders]);
}
