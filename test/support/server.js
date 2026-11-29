import { createServer } from "node:http";

/**
 * @typedef {import("node:http").IncomingMessage} IncomingMessage
 * @typedef {import("node:http").ServerResponse} ServerResponse
 * @typedef {(request: IncomingMessage, response: ServerResponse) => void} Handler
 */

/**
 * Starts a local HTTP server and records the requests it receives.
 *
 * @param {Handler} handler
 * @returns {Promise<{ url: string, requests: IncomingMessage[], close: () => Promise<void> }>}
 */
export async function serve(handler) {
  /** @type {IncomingMessage[]} */
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request);
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const address = /** @type {import("node:net").AddressInfo} */ (server.address());
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

/**
 * Handles requests by path with `[status, headers, body]` responses or handlers, and answers 404 for other paths. The
 * body is sent to every method but `HEAD`.
 *
 * @param {Record<string, [number, Record<string, string>?, string?] | Handler>} routes
 * @returns {Handler}
 */
export function routes(routes) {
  return (request, response) => {
    const route = routes[new URL(request.url ?? "/", "http://localhost").pathname];
    if (typeof route === "function") {
      route(request, response);
    } else if (route) {
      response.writeHead(route[0], route[1] ?? {}).end(request.method === "HEAD" ? undefined : route[2]);
    } else {
      response.writeHead(404).end();
    }
  };
}

for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"]) {
  delete process.env[name];
}
