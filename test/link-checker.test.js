import assert from "node:assert/strict";
import diagnostics from "node:diagnostics_channel";
import { createServer } from "node:http";
import net from "node:net";
import test from "node:test";
import { Agent } from "undici";
import { LinkChecker, RedirectLimitError, RedirectLoopError, UnsupportedSchemeError } from "../src/index.js";
import { routes, serve } from "./support/server.js";

/**
 * @typedef {import("../src/index.js").LinkCheckResult} LinkCheckResult
 */

/**
 * Checks one link and returns its result.
 *
 * @param {string} url
 * @param {import("../src/index.js").LinkCheckerOptions} [options]
 * @returns {Promise<LinkCheckResult>}
 */
async function checkOne(url, options) {
  const checker = new LinkChecker(options);
  checker.check(url, "metadata");
  const results = Object.values(await checker.run()).flat();
  assert.equal(results.length, 1);
  return results[0];
}

/**
 * The URL of a local port that refuses connections.
 *
 * @returns {Promise<string>}
 */
async function closedPort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

test("a link that answers HEAD with 200 succeeds", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const result = await checkOne(`${server.url}/`);
  assert.deepEqual({ ...result, headers: undefined }, {
    url: `${server.url}/`,
    resultUrl: `${server.url}/`,
    state: "success",
    reason: "HTTP 200",
    method: "HEAD",
    status: 200,
    headers: undefined,
    redirects: [],
    permanentRedirect: false,
    error: undefined,
    errorType: undefined,
    challenge: undefined,
    cached: false,
    missingFragment: undefined,
    invalidMetaRefresh: undefined,
    fallbacks: [],
    metadata: "metadata",
  });
  assert.equal(typeof result.headers?.date, "string");
  assert.deepEqual(server.requests.map((request) => request.method), ["HEAD"]);
});

test("a link that rejects HEAD falls back to GET", async (t) => {
  const server = await serve((request, response) => {
    response.writeHead(request.method === "HEAD" ? 405 : 200).end("body");
  });
  t.after(server.close);
  const result = await checkOne(`${server.url}/page`);
  assert.equal(result.state, "success");
  assert.equal(result.method, "GET");
  assert.deepEqual(server.requests.map((request) => request.method), ["HEAD", "GET"]);
});

test("a link that fails every method is a failure with the last status", async (t) => {
  const server = await serve(routes({}));
  t.after(server.close);
  const result = await checkOne(`${server.url}/missing`);
  assert.equal(result.state, "failure");
  assert.equal(result.reason, "HTTP 404");
  assert.equal(result.status, 404);
  assert.equal(result.method, "GET");
  assert.equal(result.error, undefined);
});

test("methods selects the methods to try, in order", async (t) => {
  const server = await serve(routes({}));
  t.after(server.close);
  await checkOne(`${server.url}/`, { methods: ["get", "post"] });
  assert.deepEqual(server.requests.map((request) => request.method), ["GET", "POST"]);
});

test("a large GET body is discarded without failing the check", async (t) => {
  const server = await serve((request, response) => {
    response.writeHead(request.method === "HEAD" ? 405 : 200).end("x".repeat(1024 * 1024));
  });
  t.after(server.close);
  assert.equal((await checkOne(`${server.url}/`)).state, "success");
});

test("a refused connection is a connection error", async () => {
  const url = `${await closedPort()}/`;
  const result = await checkOne(url);
  assert.equal(result.state, "error");
  assert.equal(result.reason, "Connection error");
  assert.equal(result.errorType, "connection");
  assert.equal(result.status, undefined);
  assert.equal(result.headers, undefined);
  assert.ok(result.error instanceof Error);
  assert.equal(result.method, "GET");
});

test("a request that does not answer in time is a timeout", async (t) => {
  const server = await serve(() => {});
  t.after(server.close);
  const started = performance.now();
  const result = await checkOne(`${server.url}/`, { timeout: 50, methods: ["GET"] });
  assert.equal(result.state, "error");
  assert.equal(result.reason, "Timeout");
  assert.equal(result.errorType, "timeout");
  assert.ok(performance.now() - started < 5000);
});

test("an invalid URL is an error without a request", async () => {
  const result = await checkOne("not a url");
  assert.equal(result.state, "error");
  assert.equal(result.reason, "Invalid URL");
  assert.equal(result.errorType, "other");
  assert.equal(result.resultUrl, "not a url");
  assert.equal(result.method, undefined);
});

test("a URL with another scheme is an error without a request", async () => {
  const result = await checkOne("mailto:someone@example.com");
  assert.equal(result.state, "error");
  assert.equal(result.reason, "Unsupported scheme");
  assert.ok(result.error instanceof UnsupportedSchemeError);
});

test("a response that is not HTTP is an error of another kind", async (t) => {
  const server = createServer();
  server.on("connection", (socket) => socket.end("not http\r\n\r\n"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const result = await checkOne(`http://127.0.0.1:${port}/`, { methods: ["GET"] });
  assert.equal(result.state, "error");
  assert.match(result.reason, /^(Error \(.+\)|Connection error)$/u);
});

test("redirects are followed and recorded with whether they are permanent", async (t) => {
  const server = await serve(routes({
    "/old": [301, { location: "/temporary" }],
    "/temporary": [302, { location: "/new" }],
    "/new": [200],
  }));
  t.after(server.close);
  const result = await checkOne(`${server.url}/old`);
  assert.equal(result.state, "success");
  assert.equal(result.resultUrl, `${server.url}/new`);
  assert.deepEqual(result.redirects, [
    { url: `${server.url}/old`, status: 301, to: `${server.url}/temporary`, permanent: true, metaRefresh: false },
    { url: `${server.url}/temporary`, status: 302, to: `${server.url}/new`, permanent: false, metaRefresh: false },
  ]);
  assert.equal(result.permanentRedirect, true);
});

test("a redirect keeps the fragment unless it sets its own", async (t) => {
  const server = await serve(routes({
    "/keep": [307, { location: "/target" }],
    "/replace": [308, { location: "/target#other" }],
    "/target": [200],
  }));
  t.after(server.close);
  assert.equal((await checkOne(`${server.url}/keep#section`)).resultUrl, `${server.url}/target#section`);
  const replaced = await checkOne(`${server.url}/replace#section`);
  assert.equal(replaced.resultUrl, `${server.url}/target#other`);
  assert.equal(replaced.permanentRedirect, true);
  assert.ok(server.requests.every((request) => !request.url?.includes("#")));
});

test("a redirect status without a location is the final response", async (t) => {
  const server = await serve(routes({ "/": [302] }));
  t.after(server.close);
  const result = await checkOne(`${server.url}/`);
  assert.equal(result.state, "failure");
  assert.equal(result.reason, "HTTP 302");
  assert.deepEqual(result.redirects, []);
});

test("a redirect loop is an error", async (t) => {
  const server = await serve(routes({ "/a": [302, { location: "/b" }], "/b": [302, { location: "/a#x" }] }));
  t.after(server.close);
  const result = await checkOne(`${server.url}/a`, { methods: ["GET"] });
  assert.equal(result.state, "error");
  assert.equal(result.reason, "Redirect loop");
  assert.ok(result.error instanceof RedirectLoopError);
  assert.deepEqual(result.error.urls, [`${server.url}/a`, `${server.url}/b`, `${server.url}/a`]);
  assert.equal(result.redirects.length, 2);
  assert.equal(result.resultUrl, `${server.url}/b`);
});

test("maxRedirects limits the redirects of one request", async (t) => {
  const server = await serve(routes({
    "/1": [302, { location: "/2" }], "/2": [302, { location: "/3" }], "/3": [200],
  }));
  t.after(server.close);
  assert.equal((await checkOne(`${server.url}/1`, { maxRedirects: 2 })).state, "success");
  const result = await checkOne(`${server.url}/1`, { maxRedirects: 1, methods: ["GET"] });
  assert.equal(result.reason, "Too many redirects");
  assert.ok(result.error instanceof RedirectLimitError);
  assert.equal(result.error.limit, 1);
  assert.equal(result.error.message, `Redirect limit of 1 exceeded: ${server.url}/1 -> ${server.url}/2 -> ${server.url}/3.`);
  assert.equal((await checkOne(`${server.url}/1`, { maxRedirects: 0 })).reason, "Too many redirects");
});

test("a redirect to another scheme or an invalid location is an error", async (t) => {
  const server = await serve(routes({
    "/mail": [302, { location: "mailto:someone@example.com" }],
    "/invalid": [302, { location: "http://[invalid" }],
  }));
  t.after(server.close);
  const mail = await checkOne(`${server.url}/mail`);
  assert.equal(mail.reason, "Unsupported scheme");
  assert.deepEqual(mail.redirects.map((redirect) => redirect.to), ["mailto:someone@example.com"]);
  assert.equal((await checkOne(`${server.url}/invalid`)).reason, "Invalid URL");
});

test("requests send the default User-Agent, headers, and matching host headers on every hop", async (t) => {
  const target = await serve(routes({ "/": [200] }));
  t.after(target.close);
  const start = await serve(routes({ "/": [302, { location: target.url.replace("127.0.0.1", "localhost") + "/" }] }));
  t.after(start.close);
  await checkOne(`${start.url}/`, {
    methods: ["GET"],
    headers: { Accept: "text/html", "X-Global": "global" },
    hostHeaders: [
      ["127.0.0.1", { "x-global": "ip" }],
      [/^local/u, { Authorization: "Bearer token" }],
    ],
  });
  const [first] = start.requests;
  const [second] = target.requests;
  assert.match(first.headers["user-agent"] ?? "", /^js-link-checker\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/dblock\/js-link-checker\)$/u);
  assert.equal(first.headers.accept, "text/html");
  assert.equal(first.headers["x-global"], "ip");
  assert.equal(first.headers.authorization, undefined);
  assert.equal(second.headers["x-global"], "global");
  assert.equal(second.headers.authorization, "Bearer token");
});

test("userAgent and an object of host headers replace the defaults", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  await checkOne(`${server.url}/`, {
    userAgent: "custom/1.0",
    hostHeaders: { "127.0.0.1": { "User-Agent": "host/1.0", "X-Host": "yes" } },
  });
  assert.equal(server.requests[0].headers["user-agent"], "host/1.0");
  assert.equal(server.requests[0].headers["x-host"], "yes");
  await checkOne(`${server.url}/`, { userAgent: "custom/1.0" });
  assert.equal(server.requests[1].headers["user-agent"], "custom/1.0");
});

test("retries repeat retryable status codes and share their count across methods", async (t) => {
  let count = 0;
  const server = await serve((request, response) => {
    count += 1;
    response.writeHead(count < 3 ? 503 : 200).end();
  });
  t.after(server.close);
  const result = await checkOne(`${server.url}/`, { retries: 2 });
  assert.equal(result.state, "success");
  assert.deepEqual(server.requests.map((request) => request.method), ["HEAD", "HEAD", "HEAD"]);

  count = -10;
  const exhausted = await checkOne(`${server.url}/`, { retries: 1 });
  assert.equal(exhausted.status, 503);
  assert.deepEqual(server.requests.slice(3).map((request) => request.method), ["HEAD", "HEAD", "GET"]);
});

test("statuses outside retryStatusCodes are not retried unless it is null", async (t) => {
  const server = await serve(routes({}));
  t.after(server.close);
  await checkOne(`${server.url}/`, { retries: 2, methods: ["GET"] });
  assert.equal(server.requests.length, 1);
  await checkOne(`${server.url}/`, { retries: 2, methods: ["GET"], retryStatusCodes: null });
  assert.equal(server.requests.length, 4);
  await checkOne(`${server.url}/`, { retries: 2, methods: ["GET"], retryStatusCodes: [404] });
  assert.equal(server.requests.length, 7);
});

test("connection errors and timeouts are retried, but other errors are not", async (t) => {
  let connections = 0;
  const flaky = createServer((request, response) => response.writeHead(200).end());
  flaky.on("connection", (socket) => {
    connections += 1;
    if (connections === 1) {
      socket.destroy();
    }
  });
  await new Promise((resolve) => flaky.listen(0, "127.0.0.1", () => resolve(undefined)));
  t.after(() => new Promise((resolve) => {
    flaky.closeAllConnections();
    flaky.close(resolve);
  }));
  const { port } = /** @type {import("node:net").AddressInfo} */ (flaky.address());
  const result = await checkOne(`http://127.0.0.1:${port}/`, { retries: 1, methods: ["GET"], retryDelay: 1 });
  assert.equal(result.state, "success");
  assert.equal(connections, 2);

  let attempts = 0;
  const hanging = await serve(() => {
    attempts += 1;
  });
  t.after(hanging.close);
  await checkOne(`${hanging.url}/`, { retries: 1, methods: ["GET"], timeout: 30 });
  assert.equal(attempts, 2);

  const loop = await serve(routes({ "/": [302, { location: "/" }] }));
  t.after(loop.close);
  await checkOne(`${loop.url}/`, { retries: 2, methods: ["GET"] });
  assert.equal(loop.requests.length, 1);
});

test("respectRetryAfter waits for Retry-After, capped by maxRetryDelay", async (t) => {
  let count = 0;
  const server = await serve((request, response) => {
    count += 1;
    response.writeHead(count === 1 ? 503 : 200, { "retry-after": "60" }).end();
  });
  t.after(server.close);
  const started = performance.now();
  const result = await checkOne(`${server.url}/`, { retries: 1, respectRetryAfter: true, maxRetryDelay: 100 });
  const elapsed = performance.now() - started;
  assert.equal(result.state, "success");
  assert.ok(elapsed >= 90, `waited ${elapsed}ms`);
  assert.ok(elapsed < 5000, `waited ${elapsed}ms`);
});

test("concurrency limits the links checked at the same time", async (t) => {
  let active = 0;
  let most = 0;
  const server = await serve((request, response) => {
    active += 1;
    most = Math.max(most, active);
    setTimeout(() => {
      active -= 1;
      response.writeHead(200).end();
    }, 20);
  });
  t.after(server.close);
  const checker = new LinkChecker({ concurrency: 2 });
  for (let index = 0; index < 6; index += 1) {
    checker.check(`${server.url}/${index}`);
  }
  const results = await checker.run();
  assert.equal(results.success.length, 6);
  assert.equal(most, 2);
});

test("run emits each result and its state, and resolves to every result", async (t) => {
  const server = await serve(routes({ "/ok": [200], "/missing": [404] }));
  t.after(server.close);
  const checker = new LinkChecker({ concurrency: 1 });
  /** @type {string[]} */
  const events = [];
  for (const event of ["result", "success", "failure", "error", "blocked"]) {
    checker.on(event, (/** @type {LinkCheckResult} */ result) => events.push(`${event} ${result.metadata}`));
  }
  checker.check(`${server.url}/ok`, "ok").check(new URL(`${server.url}/missing`), "missing").check("bad", "bad");
  const results = await checker.run();
  assert.deepEqual(events, [
    "result ok", "success ok", "result missing", "failure missing", "result bad", "error bad",
  ]);
  assert.deepEqual(Object.fromEntries(Object.entries(results).map(([state, list]) => [state, list.length])), {
    success: 1, failure: 1, error: 1, blocked: 0,
  });
  assert.deepEqual(checker.results, results);
});

test("error results are not thrown without error listeners", async () => {
  const checker = new LinkChecker();
  checker.check("bad");
  assert.equal((await checker.run()).error.length, 1);
});

test("links queued during a run are checked by it, and a second call joins it", async (t) => {
  const server = await serve(routes({ "/first": [200], "/second": [200] }));
  t.after(server.close);
  const checker = new LinkChecker();
  checker.once("result", () => checker.check(`${server.url}/second`));
  checker.check(`${server.url}/first`);
  const run = checker.run();
  assert.equal(checker.run(), run);
  const results = await run;
  assert.deepEqual(results.success.map((result) => result.url), [`${server.url}/first`, `${server.url}/second`]);
  checker.check(`${server.url}/first`);
  assert.equal((await checker.run()).success.length, 3);
});

test("run rejects with a listener's error after checking every link", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const checker = new LinkChecker({ concurrency: 1 });
  const thrown = new Error("listener");
  checker.on("success", () => {
    throw thrown;
  });
  checker.check(`${server.url}/`);
  await assert.rejects(checker.run(), thrown);
  checker.check(`${server.url}/`).check(`${server.url}/`);
  await assert.rejects(checker.run(), (error) => error instanceof AggregateError && error.errors.length === 2);
  assert.equal(checker.results.success.length, 3);
});

test("a dispatcher option is used and left open", async (t) => {
  const server = await serve(routes({ "/": [200] }));
  t.after(server.close);
  const dispatcher = new Agent();
  t.after(() => dispatcher.close());
  /** @type {string[]} */
  const origins = [];
  const intercepting = dispatcher.compose((dispatch) => (options, handler) => {
    origins.push(String(options.origin));
    return dispatch(options, handler);
  });
  assert.equal((await checkOne(`${server.url}/`, { dispatcher: intercepting })).state, "success");
  assert.deepEqual(origins, [server.url]);
  assert.equal(dispatcher.closed, false);
});

test("requests use the proxy from the environment", async (t) => {
  /** @type {string[]} */
  const proxied = [];
  const proxy = await serve((request, response) => {
    proxied.push(`${request.method} ${request.url}`);
    response.writeHead(200).end();
  });
  t.after(proxy.close);
  process.env.HTTP_PROXY = proxy.url;
  t.after(() => {
    delete process.env.HTTP_PROXY;
  });
  const result = await checkOne("http://example.invalid/page#fragment");
  assert.equal(result.state, "success");
  // The fragment is looked for with GET, and a page that is not HTML has none to look for.
  assert.deepEqual(proxied, ["GET http://example.invalid/page"]);
});

test("check rejects values that are not URLs", () => {
  const checker = new LinkChecker();
  assert.throws(() => checker.check(/** @type {any} */ (42)), { name: "TypeError", message: "The URL must be a string or a URL." });
});

test("a socket closed mid-response is a connection error", async (t) => {
  const server = createServer();
  server.on("connection", (socket) => {
    socket.once("data", () => socket.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const result = await checkOne(`http://127.0.0.1:${port}/`, { methods: ["GET"] });
  assert.equal(result.reason, "Connection error");
});

test("the first of several Location headers is followed", async (t) => {
  const server = await serve((request, response) => {
    if (request.url === "/") {
      response.setHeader("location", ["/first", "/second"]);
      response.writeHead(302).end();
    } else {
      response.writeHead(request.url === "/first" ? 200 : 404).end();
    }
  });
  t.after(server.close);
  assert.equal((await checkOne(`${server.url}/`)).resultUrl, `${server.url}/first`);
});

test("a dispatcher that fails with a value that is not an error is an error result", async (t) => {
  const dispatcher = new Agent();
  t.after(() => dispatcher.close());
  // undici requires interceptors that take the options and the handler.
  // eslint-disable-next-line no-unused-vars
  const failing = dispatcher.compose(() => (options, handler) => {
    throw "boom";
  });
  const result = await checkOne("http://127.0.0.1:1/", { dispatcher: failing, methods: ["GET"] });
  assert.equal(result.state, "error");
  assert.ok(result.error instanceof Error);
  assert.equal(result.error.message, "boom");
  assert.equal(result.reason, "Error (Error)");
});

test("blocked statuses are blocked results, unless blockedStatusCodes leaves them out", async (t) => {
  const server = await serve(routes({ "/forbidden": [403], "/linkedin": [999], "/missing": [404] }));
  t.after(server.close);
  const checker = new LinkChecker();
  /** @type {string[]} */
  const blocked = [];
  checker.on("blocked", (/** @type {LinkCheckResult} */ result) => blocked.push(result.url));
  checker.check(`${server.url}/forbidden`).check(`${server.url}/linkedin`).check(`${server.url}/missing`);
  const results = await checker.run();
  // Results come in the order the checks finish.
  assert.deepEqual(results.blocked.map((result) => [result.reason, result.status]).sort(), [["HTTP 403", 403], ["HTTP 999", 999]]);
  assert.deepEqual(blocked.sort(), [`${server.url}/forbidden`, `${server.url}/linkedin`]);
  assert.deepEqual(results.failure.map((result) => result.reason), ["HTTP 404"]);
  assert.equal((await checkOne(`${server.url}/forbidden`, { blockedStatusCodes: [] })).state, "failure");
});

test("a Cloudflare challenge is blocked whatever its status, unless detectChallenges is false", async (t) => {
  const server = await serve(routes({
    "/challenge": [503, { "cf-mitigated": "other, challenge" }],
    "/passed": [200, { "cf-mitigated": "challenge" }],
  }));
  t.after(server.close);
  const result = await checkOne(`${server.url}/challenge`, { blockedStatusCodes: [] });
  assert.equal(result.state, "blocked");
  assert.equal(result.challenge, "Cloudflare");
  const undetected = await checkOne(`${server.url}/challenge`, { detectChallenges: false });
  assert.equal(undetected.state, "failure");
  assert.equal(undetected.challenge, "Cloudflare");
  assert.equal((await checkOne(`${server.url}/passed`)).state, "success");
  assert.equal((await checkOne(`${server.url}/`)).challenge, undefined);
});

test("errors are never blocked", async () => {
  const result = await checkOne(await closedPort(), { blockedStatusCodes: [403] });
  assert.equal(result.state, "error");
});

test("maxConcurrencyPerHost limits requests in flight to a host, whatever its port", async (t) => {
  let active = 0;
  let most = 0;
  /** @type {import("./support/server.js").Handler} */
  const slow = (request, response) => {
    active += 1;
    most = Math.max(most, active);
    setTimeout(() => {
      active -= 1;
      response.writeHead(200).end();
    }, 20);
  };
  const first = await serve(slow);
  const second = await serve(slow);
  t.after(first.close);
  t.after(second.close);
  const checker = new LinkChecker({ concurrency: 6, maxConcurrencyPerHost: 2, methods: ["GET"] });
  for (let index = 0; index < 3; index += 1) {
    checker.check(`${first.url}/${index}`).check(`${second.url}/${index}`);
  }
  const results = await checker.run();
  assert.equal(results.success.length, 6);
  assert.equal(most, 2);
});

test("minHostInterval spaces the starts of requests to a host", async (t) => {
  /** @type {number[]} */
  const starts = [];
  // Requests are timed as undici creates them, since the first one also waits for its connection on the server.
  const onCreate = () => starts.push(performance.now());
  diagnostics.subscribe("undici:request:create", onCreate);
  t.after(() => diagnostics.unsubscribe("undici:request:create", onCreate));
  const server = await serve(routes({ "/1": [200], "/2": [200], "/3": [200] }));
  t.after(server.close);
  const checker = new LinkChecker({ minHostInterval: 50, methods: ["GET"] });
  checker.check(`${server.url}/1`).check(`${server.url}/2`).check(`${server.url}/3`);
  await checker.run();
  assert.equal(starts.length, 3);
  for (let index = 1; index < starts.length; index += 1) {
    assert.ok(starts[index] - starts[index - 1] >= 40, `started ${starts[index] - starts[index - 1]}ms apart`);
  }
});

test("a rate-limited link pauses its host and is retried without using retries", async (t) => {
  let count = 0;
  const server = await serve((request, response) => {
    count += 1;
    response.writeHead(count === 1 ? 429 : 200).end();
  });
  t.after(server.close);
  const started = performance.now();
  const result = await checkOne(`${server.url}/`, { rateLimitBackoff: 50, methods: ["GET"] });
  const elapsed = performance.now() - started;
  assert.equal(result.state, "success");
  assert.equal(count, 2);
  assert.ok(elapsed >= 40, `waited ${elapsed}ms`);
});

test("a link still rate limited after rateLimitRetries is blocked, or failed without 429 in blockedStatusCodes", async (t) => {
  const server = await serve(routes({ "/": [429, { "retry-after": "60" }] }));
  t.after(server.close);
  const started = performance.now();
  const result = await checkOne(`${server.url}/`, { rateLimitBackoff: 1, maxRateLimitDelay: 20, methods: ["GET"] });
  assert.ok(performance.now() - started < 5000);
  assert.equal(result.state, "blocked");
  assert.equal(result.reason, "HTTP 429");
  assert.equal(server.requests.length, 3);
  const failed = await checkOne(`${server.url}/`, { rateLimitRetries: 0, blockedStatusCodes: [], methods: ["GET"] });
  assert.equal(failed.state, "failure");
  assert.equal(server.requests.length, 4);
});

test("rateLimitStatusCodes selects the statuses that pause a host, which then fall back to retries", async (t) => {
  const server = await serve(routes({ "/": [503] }));
  t.after(server.close);
  const result = await checkOne(`${server.url}/`, {
    rateLimitStatusCodes: [503], rateLimitBackoff: 1, retries: 1, methods: ["GET"],
  });
  assert.equal(result.state, "failure");
  assert.equal(server.requests.length, 4);
});

test("the rate limit backoff of a host carries over to the next run of a checker", async (t) => {
  const server = await serve((request, response) => {
    response.writeHead(String(request.url) === "/b" && server.requests.length > 3 ? 200 : 429).end();
  });
  t.after(server.close);
  const checker = new LinkChecker({ rateLimitBackoff: 40, rateLimitRetries: 1, blockedStatusCodes: [], methods: ["GET"] });
  checker.check(`${server.url}/a`);
  const first = await checker.run();
  assert.equal(first.failure.length, 1);
  checker.check(`${server.url}/b`);
  const started = performance.now();
  await checker.run();
  const elapsed = performance.now() - started;
  assert.deepEqual(checker.results.success.map((result) => result.url), [`${server.url}/b`]);
  // The host was still rate limiting at the end of the first run, so the pause doubles to 80ms rather than starting
  // again at 40ms.
  assert.ok(elapsed >= 70, `waited ${elapsed}ms`);
});

test("minHostInterval spaces requests to a host across runs of a checker", async (t) => {
  /** @type {number[]} */
  const starts = [];
  const server = await serve((request, response) => {
    starts.push(performance.now());
    response.writeHead(200).end();
  });
  t.after(server.close);
  const checker = new LinkChecker({ minHostInterval: 100, methods: ["GET"] });
  await checker.check(`${server.url}/a`).run();
  await checker.check(`${server.url}/b`).run();
  assert.equal(starts.length, 2);
  assert.ok(starts[1] - starts[0] >= 90, `started ${starts[1] - starts[0]}ms apart`);
});

test("a rate limit pause delays the other links to the host", async (t) => {
  /** @type {Record<string, number>} */
  const starts = {};
  let limited = false;
  const server = await serve((request, response) => {
    const path = String(request.url);
    starts[path] ??= performance.now();
    if (path === "/limited" && !limited) {
      limited = true;
      response.writeHead(429).end();
    } else {
      setTimeout(() => response.writeHead(200).end(), path === "/limited" ? 0 : 5);
    }
  });
  t.after(server.close);
  const checker = new LinkChecker({ concurrency: 1, rateLimitBackoff: 80, methods: ["GET"] });
  checker.check(`${server.url}/limited`).check(`${server.url}/other`);
  const started = performance.now();
  const results = await checker.run();
  assert.equal(results.success.length, 2);
  assert.ok(starts["/other"] - started >= 70, `started after ${starts["/other"] - started}ms`);
});

/**
 * Starts a server that answers every request with 200 and a page, and that sends the page with `HEAD` responses too,
 * the way some servers do. Returns the URL of the server, the requests it received, and how many connections it
 * accepted.
 *
 * @param {import("node:test").TestContext} t
 * @returns {Promise<{ url: string, requests: string[], connections: () => number }>}
 */
async function headWithBodyServer(t) {
  const page = "<p>page</p>";
  /** @type {string[]} */
  const requests = [];
  /** @type {Set<import("node:net").Socket>} */
  const sockets = new Set();
  let connections = 0;
  const server = net.createServer((socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let buffered = "";
    socket.on("data", (data) => {
      buffered += data.toString("latin1");
      for (let end = buffered.indexOf("\r\n\r\n"); end !== -1; end = buffered.indexOf("\r\n\r\n")) {
        const head = buffered.slice(0, end);
        buffered = buffered.slice(end + 4);
        const [method, path] = head.split(" ");
        const close = /^connection: close$/imu.test(head);
        requests.push(`${method} ${path}${close ? " close" : ""}`);
        const headers = `HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${page.length}\r\n\r\n`;
        socket.write(headers + page);
        if (close) {
          socket.end();
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  t.after(() => new Promise((resolve) => {
    for (const socket of sockets) {
      socket.destroy();
    }
    server.close(resolve);
  }));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  return { url: `http://127.0.0.1:${port}`, requests, connections: () => connections };
}

test("HEAD requests keep the connection open", async (t) => {
  const server = createServer((_request, response) => response.end("ok"));
  let connections = 0;
  server.on("connection", () => {
    connections += 1;
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const dispatcher = new Agent({ connections: 1 });
  t.after(() => dispatcher.close());
  const checker = new LinkChecker({ concurrency: 1, dispatcher });
  for (const path of ["a", "b", "c", "d"]) {
    checker.check(`http://127.0.0.1:${port}/${path}`);
  }
  const results = await checker.run();
  assert.equal(results.success.length, 4);
  assert.equal(connections, 1);
});

test("a body sent right after a HEAD response drops the connection before the next request", async (t) => {
  const { url, requests, connections } = await headWithBodyServer(t);
  const dispatcher = new Agent({ connections: 1 });
  t.after(() => dispatcher.close());
  const checker = new LinkChecker({ concurrency: 1, dispatcher });
  for (const path of ["a", "b", "c"]) {
    checker.check(`${url}/${path}`);
  }
  const results = await checker.run();
  assert.equal(results.success.length, 3);
  assert.deepEqual(requests, ["HEAD /a", "HEAD /b", "HEAD /c"]);
  assert.equal(connections(), 3);
});

