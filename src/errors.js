/**
 * A redirect led back to a URL that the same check had already requested.
 */
export class RedirectLoopError extends Error {
  /**
   * @param {string[]} urls The requested URLs in order, ending with the repeated one.
   */
  constructor(urls) {
    super(`Redirect loop: ${urls.join(" -> ")}.`);
    this.name = "RedirectLoopError";
    /** @type {string[]} */
    this.urls = urls;
  }
}

/**
 * A check followed more redirects than `maxRedirects` allows.
 */
export class RedirectLimitError extends Error {
  /**
   * @param {number} limit The `maxRedirects` setting.
   * @param {string[]} urls The requested URLs in order, ending with the redirect target that was not requested.
   */
  constructor(limit, urls) {
    super(`Redirect limit of ${limit} exceeded: ${urls.join(" -> ")}.`);
    this.name = "RedirectLimitError";
    /** @type {number} */
    this.limit = limit;
    /** @type {string[]} */
    this.urls = urls;
  }
}

/**
 * A URL, or a redirect target, uses a scheme other than `http` or `https`.
 */
export class UnsupportedSchemeError extends Error {
  /**
   * @param {string} url The URL with the unsupported scheme.
   */
  constructor(url) {
    super(`Unsupported scheme: ${url}.`);
    this.name = "UnsupportedSchemeError";
    /** @type {string} */
    this.url = url;
  }
}
