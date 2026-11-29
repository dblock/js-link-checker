import assert from "node:assert/strict";
import test from "node:test";
import { MockAgent } from "undici";
import { checkUrls, LinkChecker, MemoryStore, npmFallbacks } from "../src/index.js";
import { routes, serve } from "./support/server.js";

/**
 * @typedef {import("../src/index.js").Fallbacks} Fallbacks
 */

const accept = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*";

/**
 * @param {string} name
 * @returns {{ url: string, headers: Record<string, string> }}
 */
function registry(name) {
  return { url: `https://registry.npmjs.org/${name}`, headers: { accept } };
}

/**
 * @param {{ requests: import("node:http").IncomingMessage[] }} server
 * @returns {string[]}
 */
function requests(server) {
  return server.requests.map((request) => `${request.method} ${request.url}`);
}

test("npmFallbacks maps npm package pages to their registry documents", () => {
  for (const url of ["https://www.npmjs.com/package/eslint", "https://npmjs.com/package/eslint/",
    "https://www.npmjs.com/eslint", "http://npmjs.com/eslint#readme", "https://www.npmjs.com/package/eslint?tab=x"]) {
    assert.deepEqual([...npmFallbacks(new URL(url))], [registry("eslint")], url);
  }
  for (const url of ["https://www.npmjs.com/package/@eslint/js", "https://npmjs.com/@eslint/js/"]) {
    assert.deepEqual([...npmFallbacks(new URL(url))], [registry("@eslint/js")], url);
  }
});

test("npmFallbacks maps npmtrends comparisons to the registry documents of every package", () => {
  for (const url of ["https://npmtrends.com/eslint-vs-prettier", "https://www.npmtrends.com/eslint-vs-prettier/"]) {
    assert.deepEqual([...npmFallbacks(new URL(url))], [registry("eslint"), registry("prettier")], url);
  }
  assert.deepEqual([...npmFallbacks(new URL("https://npmtrends.com/@eslint/js"))], [registry("@eslint/js")]);
});

test("npmFallbacks has no fallbacks for other pages", () => {
  for (const url of ["https://www.npmjs.com/", "https://www.npmjs.com/package/eslint/v/9.0.0",
    "https://www.npmjs.com/@eslint", "https://npmtrends.com/", "https://docs.npmjs.com/cli",
    "https://example.com/package/eslint"]) {
    assert.deepEqual([...npmFallbacks(new URL(url))], [], url);
  }
});

test("an npm package page succeeds from its registry document without being requested", async (t) => {
  const agent = new MockAgent();
  agent.disableNetConnect();
  t.after(() => agent.close());
  agent.get("https://registry.npmjs.org").intercept({ path: "/eslint", method: "HEAD", headers: { accept } })
    .reply(200, "");
  const [result] = await checkUrls(["https://www.npmjs.com/package/eslint#readme"], { dispatcher: agent });
  assert.deepEqual(result, {
    url: "https://www.npmjs.com/package/eslint#readme",
    resultUrl: "https://www.npmjs.com/package/eslint#readme",
    state: "success",
    reason: "Fallback",
    method: undefined,
    status: undefined,
    headers: undefined,
    redirects: [],
    permanentRedirect: false,
    error: undefined,
    errorType: undefined,
    challenge: undefined,
    cached: false,
    missingFragment: undefined,
    invalidMetaRefresh: undefined,
    fallbacks: ["https://registry.npmjs.org/eslint"],
    metadata: 0,
  });
  agent.assertNoPendingInterceptors();
});

test("a link is checked itself when any fallback does not succeed, or none are usable", async (t) => {
  const server = await serve(routes({ "/page": [200], "/ok": [200], "/gone": [404] }));
  t.after(server.close);
  /** @type {Record<string, import("../src/index.js").Fallback[]>} */
  const map = {
    "/page": [{ url: `${server.url}/ok` }, { url: `${server.url}/gone` }],
    "/page?invalid": [{ url: "http://[bad" }],
    "/page?scheme": [{ url: "ftp://example.com/" }],
    "/page?none": [],
  };
  /** @type {Fallbacks} */
  const fallbacks = (url) => map[`${url.pathname}${url.search}`];
  const results = await checkUrls(Object.keys(map).map((path) => `${server.url}${path}`), { fallbacks, methods: ["GET"] });
  assert.deepEqual(results.map((result) => [result.state, result.reason, result.fallbacks]),
    Array.from({ length: 4 }, () => ["success", "HTTP 200", []]));
  assert.deepEqual(requests(server).sort(),
    ["GET /gone", "GET /ok", "GET /page", "GET /page?invalid", "GET /page?none", "GET /page?scheme"]);
});

test("fallbacks are requested without their fragment, with headers that replace the checker headers", async (t) => {
  const server = await serve(routes({ "/registry": [200] }));
  t.after(server.close);
  /** @type {Fallbacks} */
  const fallbacks = (url) => url.hostname === "example.invalid" ?
    [{ url: new URL(`${server.url}/registry#x`), headers: { "user-agent": "fallback", "X-Extra": "1" } }] : [];
  const [result] = await checkUrls(["http://example.invalid/#install"], { fallbacks, headers: { "X-Extra": "0" } });
  assert.deepEqual([result.state, result.fallbacks], ["success", [`${server.url}/registry`]]);
  assert.deepEqual(server.requests.map((request) => [request.url, request.headers["user-agent"], request.headers["x-extra"]]),
    [["/registry", "fallback", "1"]]);
});

test("a fallbacks function that throws is an error result of its link", async () => {
  const [result] = await checkUrls(["http://example.invalid/"], {
    fallbacks: () => {
      throw new RangeError("nope");
    },
  });
  assert.deepEqual([result.state, result.reason, result.error?.message, result.fallbacks],
    ["error", "Error (RangeError)", "nope", []]);
});

test("fallbacks null checks npm links themselves", async () => {
  const agent = new MockAgent();
  agent.disableNetConnect();
  agent.get("https://www.npmjs.com").intercept({ path: "/package/eslint", method: "HEAD" }).reply(403, "");
  const [result] = await checkUrls(["https://www.npmjs.com/package/eslint"], { dispatcher: agent, fallbacks: null,
    methods: ["HEAD"] });
  await agent.close();
  assert.deepEqual([result.state, result.fallbacks], ["blocked", []]);
});

test("fallback checks are shared within a checker only when their headers match", async (t) => {
  const server = await serve(routes({ "/registry": [200] }));
  t.after(server.close);
  /** @type {Record<string, string>} */
  const headers = { Accept: "x", "X-B": "y" };
  /** @type {Fallbacks} */
  const fallbacks = (url) => url.pathname === "/registry" ? [] :
    [{ url: `${server.url}/registry`, headers: url.pathname === "/a" ? {} : headers }];
  const checker = new LinkChecker({ fallbacks });
  for (const path of ["/a", "/b", "/c"]) {
    checker.check(`http://example.invalid${path}`);
  }
  checker.check(`${server.url}/registry`);
  const { success } = await checker.run();
  assert.equal(success.length, 4);
  // `/a` shares the check of the plain link, and `/b` and `/c` share a check with their headers.
  assert.equal(server.requests.length, 2);
});

test("fallback results are cached with their headers", async (t) => {
  const server = await serve(routes({ "/registry": [200] }));
  t.after(server.close);
  const store = new MemoryStore();
  /** @type {(accept: string) => Fallbacks} */
  const fallbacks = (value) => () => [{ url: `${server.url}/registry`, headers: { accept: value } }];
  const options = { cache: { ttl: 60_000, store }, deduplicate: false };
  const [first] = await checkUrls(["http://example.invalid/"], { ...options, fallbacks: fallbacks("a") });
  const [second] = await checkUrls(["http://example.invalid/"], { ...options, fallbacks: fallbacks("a") });
  const [other] = await checkUrls(["http://example.invalid/"], { ...options, fallbacks: fallbacks("b") });
  assert.deepEqual([first.cached, second.cached, other.cached], [false, true, false]);
  assert.equal(server.requests.length, 2);
});

test("checkUrls resolves to results in the order of the links, with their indexes as metadata", async (t) => {
  const server = await serve((request, response) => {
    // Earlier links answer later, so results arrive in reverse order.
    setTimeout(() => response.writeHead(request.url === "/gone" ? 404 : 200).end(), request.url === "/0" ? 30 : 0);
  });
  t.after(server.close);
  function* urls() {
    yield `${server.url}/0`;
    yield new URL(`${server.url}/gone`);
    yield "mailto:a@example.com";
  }
  const results = await checkUrls(urls(), { methods: ["GET"] });
  assert.deepEqual(results.map((result) => [result.url, result.state, result.metadata]), [
    [`${server.url}/0`, "success", 0],
    [`${server.url}/gone`, "failure", 1],
    ["mailto:a@example.com", "error", 2],
  ]);
  assert.deepEqual(await checkUrls([]), []);
});
