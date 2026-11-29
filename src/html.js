import { Parser } from "htmlparser2";

const mediaTypes = new Set(["text/html", "application/xhtml+xml"]);

// ASCII whitespace, as defined by the WHATWG Infra standard.
const whitespace = "\\t\\n\\f\\r ";
const time = new RegExp(`^[${whitespace}]*[0-9.]+`, "u");
const separator = new RegExp(`^[;,${whitespace}]`, "u");
const leading = new RegExp(`^[${whitespace}]*[;,]?[${whitespace}]*`, "u");
const urlPrefix = new RegExp(`^url[${whitespace}]*=[${whitespace}]*`, "iu");
const surrounding = new RegExp(`^[${whitespace}]+|[${whitespace}]+$`, "gu");

/**
 * Whether a `Content-Type` header value is an HTML media type.
 *
 * @param {string | string[] | undefined} contentType
 * @returns {boolean}
 */
export function isHtml(contentType) {
  const value = Array.isArray(contentType) ? contentType[0] : contentType;
  return mediaTypes.has(String(value ?? "").split(";")[0].trim().toLowerCase());
}

/**
 * The URL of the content of a declarative refresh, an empty string when it has none, or `undefined` when the content
 * is invalid, following https://html.spec.whatwg.org/multipage/semantics.html#shared-declarative-refresh-steps.
 *
 * @param {string} content
 * @returns {string | undefined}
 */
export function refreshUrl(content) {
  const match = time.exec(content);
  if (!match) {
    return undefined;
  }
  let rest = content.slice(match[0].length);
  if (rest === "") {
    return "";
  }
  if (!separator.test(rest)) {
    return undefined;
  }
  rest = rest.replace(leading, "");
  const prefix = urlPrefix.exec(rest);
  if (prefix) {
    rest = rest.slice(prefix[0].length);
  } else if (/^u/iu.test(rest)) {
    return rest.replace(surrounding, "");
  }
  const quote = rest[0];
  if (quote === '"' || quote === "'") {
    const end = rest.indexOf(quote, 1);
    rest = rest.slice(1, end === -1 ? undefined : end);
  }
  return rest.replace(surrounding, "");
}

/**
 * What a page links to: its fragment targets and the target of its first valid refresh.
 *
 * @typedef {object} Page
 * @property {string[]} anchors Element ids and the names of `<a>` elements, without duplicates.
 * @property {string | undefined} refresh The URL of the first valid `<meta http-equiv="refresh">`, as written, or
 *   `undefined` when the page has none or refreshes itself.
 */

/**
 * Scans an HTML page as it streams, without running scripts.
 */
export class PageScanner {
  /** @type {Set<string>} */
  #anchors = new Set();

  /** @type {string | undefined} */
  #refresh;

  #refreshed = false;

  #decoder = new TextDecoder();

  /** @type {Parser} */
  #parser;

  constructor() {
    this.#parser = new Parser({
      onopentag: (name, attributes) => {
        if (attributes.id) {
          this.#anchors.add(attributes.id);
        }
        if (name === "a" && attributes.name) {
          this.#anchors.add(attributes.name);
        }
        if (!this.#refreshed && name === "meta" && attributes.content !== undefined &&
          attributes["http-equiv"]?.trim().toLowerCase() === "refresh") {
          const url = refreshUrl(attributes.content);
          if (url !== undefined) {
            // A refresh without a URL reloads the page itself, and later refreshes are ignored.
            this.#refreshed = true;
            this.#refresh = url === "" ? undefined : url;
          }
        }
      },
    });
  }

  /**
   * @param {Uint8Array} chunk
   */
  write(chunk) {
    this.#parser.write(this.#decoder.decode(chunk, { stream: true }));
  }

  /**
   * @returns {Page}
   */
  end() {
    this.#parser.end(this.#decoder.decode());
    return { anchors: [...this.#anchors], refresh: this.#refresh };
  }
}

/**
 * Scans a whole page.
 *
 * @param {string} html
 * @returns {Page}
 */
export function scanPage(html) {
  const scanner = new PageScanner();
  scanner.write(new TextEncoder().encode(html));
  return scanner.end();
}
