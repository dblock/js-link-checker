/**
 * A pattern that a URL without its fragment, or a fragment, must match: a string matches exactly, and a regular
 * expression anywhere unless it is anchored.
 *
 * @typedef {string | RegExp} FragmentPattern
 * @typedef {[FragmentPattern, FragmentPattern]} FragmentToSkip
 */

/**
 * Skips GitHub source line anchors, such as `#L10`, which only JavaScript renders.
 *
 * @type {readonly FragmentToSkip[]}
 */
export const defaultFragmentsToSkip = Object.freeze([
  /** @type {FragmentToSkip} */ (Object.freeze([/^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\//u, /^L\d+/u])),
]);

/**
 * @param {FragmentPattern} pattern
 * @param {string} value
 * @returns {boolean}
 */
function matches(pattern, value) {
  return typeof pattern === "string" ? pattern === value : value.search(pattern) !== -1;
}

/**
 * The decoded fragment to look for on a page, or `undefined` when there is nothing to check: no fragment, `#top`, a
 * text fragment, or a fragment that `fragmentsToSkip` matches.
 *
 * @param {string} url The URL without its fragment.
 * @param {string} fragment The fragment as written, without its `#`.
 * @param {readonly FragmentToSkip[]} fragmentsToSkip
 * @returns {string | undefined}
 */
export function fragmentTarget(url, fragment, fragmentsToSkip) {
  const directive = fragment.split(":~:", 1)[0];
  let target = directive;
  try {
    target = decodeURIComponent(directive);
  } catch {
    // A malformed escape is looked for as written.
  }
  if (target === "" || target.toLowerCase() === "top") {
    return undefined;
  }
  const skipped = fragmentsToSkip.some(([urlPattern, fragmentPattern]) => matches(urlPattern, url) &&
    (matches(fragmentPattern, target) || matches(fragmentPattern, fragment)));
  return skipped ? undefined : target;
}

/**
 * The fragment, as written, that a page does not contain, or `undefined`. GitHub prefixes the ids of rendered Markdown
 * headings with `user-content-` and scrolls to them with JavaScript, so those match too.
 *
 * @param {URL} url The final URL, with the fragment to look for.
 * @param {ReadonlySet<string>} anchors
 * @param {readonly FragmentToSkip[]} fragmentsToSkip
 * @returns {string | undefined}
 */
export function missingFragment(url, anchors, fragmentsToSkip) {
  const fragment = url.hash.slice(1);
  const page = new URL(url);
  page.hash = "";
  const target = fragmentTarget(page.href, fragment, fragmentsToSkip);
  if (target === undefined || anchors.has(target) || anchors.has(fragment) || anchors.has(`user-content-${target}`)) {
    return undefined;
  }
  return fragment;
}
