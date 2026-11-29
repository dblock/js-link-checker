import { request } from "undici";
import { isHtml, PageScanner } from "./html.js";

/**
 * @typedef {import("undici").Dispatcher} Dispatcher
 * @typedef {Record<string, string | string[] | undefined>} ResponseHeaders
 * @typedef {"timeout" | "connection" | "other"} ErrorType
 * @typedef {import("./html.js").Page} Page
 */

const timeoutCodes = new Set(["UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ETIMEDOUT"]);

const connectionCodes = new Set([
  "UND_ERR_SOCKET", "UND_ERR_CLOSED", "ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "EPIPE", "ENOTFOUND", "EAI_AGAIN",
  "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN",
]);

/**
 * Whether an error is a timeout, a connection error that may not happen again, or something else.
 *
 * @param {unknown} error
 * @returns {ErrorType}
 */
export function errorType(error) {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (current.name === "TimeoutError") {
      return "timeout";
    }
    const code = /** @type {{ code?: unknown }} */ (current).code;
    if (typeof code === "string" && timeoutCodes.has(code)) {
      return "timeout";
    }
    if (typeof code === "string" && connectionCodes.has(code)) {
      return "connection";
    }
  }
  return "other";
}

/**
 * Sends one request without following redirects. With `read`, scans the body of a successful HTML response and
 * returns its `page`, which is `null` for other successful responses; other bodies are discarded.
 *
 * The connection stays open after `HEAD` requests too, unlike the default of undici; see DESIGN.md.
 *
 * @param {URL} url The URL to request; its fragment is not sent.
 * @param {string} method
 * @param {Record<string, string>} headers
 * @param {number} timeout The time allowed for the request and its body, in milliseconds.
 * @param {Dispatcher} dispatcher
 * @param {boolean} read
 * @returns {Promise<{ status: number, headers: ResponseHeaders, page?: Page | null }>}
 */
export async function send(url, method, headers, timeout, dispatcher, read) {
  const target = new URL(url);
  target.hash = "";
  const response = await request(target, { method, headers, dispatcher, reset: false, signal: AbortSignal.timeout(timeout) });
  const status = response.statusCode;
  if (!read || status < 200 || status > 299) {
    await response.body.dump();
    return { status, headers: response.headers };
  }
  if (!isHtml(response.headers["content-type"])) {
    await response.body.dump();
    return { status, headers: response.headers, page: null };
  }
  const scanner = new PageScanner();
  for await (const chunk of response.body) {
    scanner.write(chunk);
  }
  return { status, headers: response.headers, page: scanner.end() };
}
