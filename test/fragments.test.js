import assert from "node:assert/strict";
import test from "node:test";
import { LinkChecker, MemoryStore } from "../src/index.js";
import { routes, serve } from "./support/server.js";

/**
 * @typedef {import("../src/index.js").LinkCheckerOptions} LinkCheckerOptions
 * @typedef {import("../src/index.js").LinkCheckResult} LinkCheckResult
 */

const html = { "content-type": "text/html; charset=utf-8" };

/**
 * Checks links with one checker and returns their results in submission order.
 *
 * @param {string[]} urls
 * @param {LinkCheckerOptions} [options]
 * @returns {Promise<LinkCheckResult[]>}
 */
async function checkAll(urls, options) {
  const checker = new LinkChecker(options);
  urls.forEach((url, index) => checker.check(url, index));
  const results = Object.values(await checker.run()).flat();
  return results.sort((a, b) => Number(a.metadata) - Number(b.metadata));
}

/**
 * @param {{ requests: import("node:http").IncomingMessage[] }} server
 * @returns {string[]}
 */
function requests(server) {
  return server.requests.map((request) => `${request.method} ${request.url}`);
}

test("a fragment is looked for on the page with GET, and a missing one fails", async (t) => {
  const server = await serve(routes({ "/": [200, html, `<h2 id="usage">Usage</h2><a name="old">`] }));
  t.after(server.close);
  const results = await checkAll([`${server.url}/#usage`, `${server.url}/#old`, `${server.url}/#nope`, `${server.url}/`]);
  assert.deepEqual(results.map((result) => [result.state, result.reason, result.missingFragment]), [
    ["success", "HTTP 200", undefined],
    ["success", "HTTP 200", undefined],
    ["failure", "Missing fragment #nope", "nope"],
    ["success", "HTTP 200", undefined],
  ]);
  assert.equal(results[2].status, 200);
  // The page read for the fragments also serves the link without one.
  assert.deepEqual(requests(server), ["GET /"]);
});

test("a link without a fragment that is checked first does not read the page for later fragments", async (t) => {
  const server = await serve(routes({ "/": [200, html, `<p id="here">`] }));
  t.after(server.close);
  const checker = new LinkChecker();
  checker.check(`${server.url}/`);
  await checker.run();
  checker.check(`${server.url}/#here`);
  checker.check(`${server.url}/`);
  const { success } = await checker.run();
  // A run resolves to every result of the checker, including those of earlier runs.
  assert.equal(success.length, 3);
  assert.deepEqual(requests(server), ["HEAD /", "GET /"]);
});

test("fragments are not checked on pages that are not HTML, with checkFragments false, or with only HEAD", async (t) => {
  const server = await serve(routes({ "/pdf": [200, { "content-type": "application/pdf" }, "%PDF"], "/": [200, html, ""] }));
  t.after(server.close);
  const [pdf] = await checkAll([`${server.url}/pdf#page=3`]);
  assert.equal(pdf.state, "success");
  const [off] = await checkAll([`${server.url}/#nope`], { checkFragments: false });
  const [head] = await checkAll([`${server.url}/#nope`], { methods: ["HEAD"] });
  assert.deepEqual([off.state, head.state], ["success", "success"]);
  assert.deepEqual(requests(server), ["GET /pdf", "HEAD /", "HEAD /"]);
});

test("skipped, empty, top, and text fragments are checked with HEAD", async (t) => {
  const server = await serve(routes({ "/": [200, html, ""] }));
  t.after(server.close);
  const results = await checkAll([`${server.url}/#`, `${server.url}/#top`, `${server.url}/#:~:text=x`, `${server.url}/#L1`],
    { fragmentsToSkip: [[`${server.url}/`, /^L\d+$/u]] });
  assert.deepEqual(results.map((result) => result.state), ["success", "success", "success", "success"]);
  assert.deepEqual(requests(server), ["HEAD /"]);
});

test("the fragment is looked for on the final page, unless a redirect sets its own", async (t) => {
  const server = await serve(routes({
    "/old": [301, { location: "/new" }],
    "/moved": [302, { location: "/new#there" }],
    "/new": [200, html, `<p id="there">`],
  }));
  t.after(server.close);
  const results = await checkAll([`${server.url}/old#there`, `${server.url}/old#gone`, `${server.url}/moved#gone`]);
  assert.deepEqual(results.map((result) => [result.state, result.missingFragment, result.resultUrl]), [
    ["success", undefined, `${server.url}/new#there`],
    ["failure", "gone", `${server.url}/new#gone`],
    ["success", undefined, `${server.url}/new#there`],
  ]);
});

test("a page that is not successful has no fragment to miss", async (t) => {
  const server = await serve(routes({ "/": [404, html, `<p id="x">`] }));
  t.after(server.close);
  const [result] = await checkAll([`${server.url}/#nope`]);
  assert.deepEqual([result.state, result.reason, result.missingFragment], ["failure", "HTTP 404", undefined]);
});

test("a fragment check falls back to HEAD only when GET is not one of the methods", async (t) => {
  const server = await serve(routes({ "/": [200, html, `<p id="x">`] }));
  t.after(server.close);
  await checkAll([`${server.url}/#x`], { methods: ["HEAD", "POST"] });
  assert.deepEqual(requests(server), ["HEAD /"]);
});

test("a meta refresh on a page that was read is followed as a redirect", async (t) => {
  const server = await serve(routes({
    "/old": [200, html, `<meta http-equiv="refresh" content="0; url=/new"><p id="old">`],
    "/new": [200, html, `<p id="new">`],
  }));
  t.after(server.close);
  const [result] = await checkAll([`${server.url}/old#new`]);
  assert.equal(result.state, "success");
  assert.equal(result.resultUrl, `${server.url}/new#new`);
  assert.deepEqual(result.redirects,
    [{ url: `${server.url}/old#new`, status: 200, to: `${server.url}/new#new`, permanent: false, metaRefresh: true }]);
  assert.deepEqual(requests(server), ["GET /old", "GET /new"]);
});

test("meta refreshes are followed for every link only with followMetaRefresh", async (t) => {
  const server = await serve(routes({
    "/old": [200, html, `<meta http-equiv="refresh" content="0; url=/new">`],
    "/new": [200, html, ""],
  }));
  t.after(server.close);
  const [plain] = await checkAll([`${server.url}/old`]);
  assert.deepEqual(plain.redirects, []);
  const [followed] = await checkAll([`${server.url}/old`], { followMetaRefresh: true, checkFragments: false });
  assert.equal(followed.resultUrl, `${server.url}/new`);
  assert.deepEqual(requests(server), ["HEAD /old", "GET /old", "GET /new"]);
});

test("a GET after a failed HEAD follows the refresh of the page it reads", async (t) => {
  const server = await serve(routes({
    "/old": (request, response) => {
      response.writeHead(request.method === "HEAD" ? 405 : 200, html).end(`<meta http-equiv=refresh content="0;url=/new">`);
    },
    "/new": [404],
  }));
  t.after(server.close);
  const [result] = await checkAll([`${server.url}/old`]);
  assert.deepEqual([result.state, result.status, result.resultUrl], ["failure", 404, `${server.url}/new`]);
});

test("a meta refresh to an invalid URL or another scheme fails", async (t) => {
  const server = await serve(routes({
    "/scheme": [200, html, `<meta http-equiv=refresh content="0; url=mailto:a@example.com">`],
    "/invalid": [200, html, `<meta http-equiv=refresh content="0; url=http://[bad">`],
  }));
  t.after(server.close);
  const results = await checkAll([`${server.url}/scheme`, `${server.url}/invalid`], { followMetaRefresh: true });
  assert.deepEqual(results.map((result) => [result.state, result.reason, result.status, result.invalidMetaRefresh]), [
    ["failure", "Invalid meta refresh URL", 200, "mailto:a@example.com"],
    ["failure", "Invalid meta refresh URL", 200, "http://[bad"],
  ]);
});

test("meta refreshes count toward maxRedirects and loops", async (t) => {
  const server = await serve(routes({
    "/a": [200, html, `<meta http-equiv=refresh content="0;url=/b">`],
    "/b": [200, html, `<meta http-equiv=refresh content="0;url=/a">`],
  }));
  t.after(server.close);
  const [loop] = await checkAll([`${server.url}/a`], { followMetaRefresh: true });
  const [limit] = await checkAll([`${server.url}/a`], { followMetaRefresh: true, maxRedirects: 0 });
  assert.deepEqual([loop.reason, limit.reason], ["Redirect loop", "Too many redirects"]);
});

test("cached pages keep their anchors, and a cached check that did not read the page is not reused for fragments",
  async (t) => {
    const server = await serve(routes({ "/": [200, html, `<p id="here">`], "/pdf": [200, {}, "x"] }));
    t.after(server.close);
    const options = { cache: { ttl: 60_000, store: new MemoryStore() } };
    await checkAll([`${server.url}/`], options);
    await checkAll([`${server.url}/#here`, `${server.url}/pdf#x`], options);
    const results = await checkAll([`${server.url}/#here`, `${server.url}/#nope`, `${server.url}/pdf#y`], options);
    assert.deepEqual(results.map((result) => [result.state, result.cached, result.missingFragment]),
      [["success", true, undefined], ["failure", true, "nope"], ["success", true, undefined]]);
    assert.deepEqual(requests(server), ["HEAD /", "GET /", "GET /pdf"]);
  });
