/**
 * A URL to check instead of a link, with the headers to send to it.
 *
 * @typedef {object} Fallback
 * @property {string | URL} url
 * @property {Record<string, string>} [headers] Headers that replace those the checker sends.
 */

/**
 * Maps a link to the URLs to check instead of it. When every one of them succeeds, the link succeeds without being
 * requested; when there are none, or any of them does not succeed, the link itself is checked.
 *
 * @typedef {(url: URL) => Iterable<Fallback>} Fallbacks
 */

const npmAccept = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";

/**
 * @param {string} name
 * @returns {Fallback}
 */
function registry(name) {
  return { url: `https://registry.npmjs.org/${name}`, headers: { accept: npmAccept } };
}

/**
 * Checks npm package pages and npmtrends comparisons, which bot protection often blocks, with the npm registry
 * documents of their packages.
 *
 * @type {Fallbacks}
 */
export function npmFallbacks(url) {
  if (url.hostname === "www.npmtrends.com" || url.hostname === "npmtrends.com") {
    const match = /^\/(.+?)\/?$/u.exec(url.pathname);
    return match ? match[1].split("-vs-").map(registry) : [];
  }
  if (url.hostname === "www.npmjs.com" || url.hostname === "npmjs.com") {
    const match = /^\/(?:package\/)?(@[^/]+\/[^/]+|[^/@][^/]*)\/?$/u.exec(url.pathname);
    return match ? [registry(match[1])] : [];
  }
  return [];
}
