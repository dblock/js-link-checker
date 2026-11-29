import { request } from "undici";

/**
 * @typedef {import("undici").Dispatcher} Dispatcher
 * @typedef {Record<string, string | string[] | undefined>} ResponseHeaders
 * @typedef {"timeout" | "connection" | "other"} ErrorType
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
 * Sends one request without following redirects and discards its body.
 *
 * @param {URL} url The URL to request; its fragment is not sent.
 * @param {string} method
 * @param {Record<string, string>} headers
 * @param {number} timeout The time allowed for the request and its body, in milliseconds.
 * @param {Dispatcher} dispatcher
 * @returns {Promise<{ status: number, headers: ResponseHeaders }>}
 */
export async function send(url, method, headers, timeout, dispatcher) {
  const target = new URL(url);
  target.hash = "";
  const response = await request(target, { method, headers, dispatcher, signal: AbortSignal.timeout(timeout) });
  await response.body.dump();
  return { status: response.statusCode, headers: response.headers };
}
