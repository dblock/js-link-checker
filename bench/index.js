// Benchmarks the expensive phases and the public entry point. `npm run bench` runs every size; `npm run bench:quick`
// runs the smallest size briefly, as CI does. Timings are reported, not asserted, because machines vary.
import assert from "node:assert/strict";
import { appendFile } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { Bench } from "tinybench";
import { checkUrls, MemoryStore } from "../src/index.js";
import { scanPage } from "../src/html.js";

const quick = process.argv.includes("--quick");
const sizes = quick ? [100] : [100, 1000, 5000];
// Each response waits this long, like a fast remote host, so the benchmarks measure concurrency as well as CPU.
const latency = 2;
const pages = 10;

/**
 * A small seeded generator, so every run checks the same links.
 *
 * @param {number} seed
 * @returns {() => number}
 */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates an HTML page with `count` elements, each with an id, and some named anchors.
 *
 * @param {number} count
 * @param {() => number} next
 * @returns {string}
 */
function page(count, next) {
  const tags = ["div", "section", "p", "h2", "span", "li"];
  const body = [];
  for (let index = 0; index < count; index += 1) {
    const tag = tags[Math.floor(next() * tags.length)];
    body.push(index % 10 === 0
      ? `<a name="anchor-${index}" href="#section-${index}">Link ${index}</a>`
      : `<${tag} id="section-${index}" class="item">Text ${index} ${"lorem ipsum ".repeat(1 + Math.floor(next() * 4))}</${tag}>`);
  }
  return `<!doctype html><html><head><title>Page</title></head><body>${body.join("\n")}</body></html>`;
}

const next = random(42);
const html = page(1000, next);
const server = createServer(async (request, response) => {
  await delay(latency);
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  if (path.startsWith("/page/")) {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(request.method === "HEAD" ? undefined : html);
  } else {
    response.writeHead(200, { "content-type": "text/plain" }).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
const origin = `http://127.0.0.1:${port}`;

// The checker limits requests per host name, and every link here goes to one local host, so let it run in parallel.
const options = { concurrency: 50, fallbacks: null };

/**
 * @param {number} size
 * @returns {string[]}
 */
function links(size) {
  return Array.from({ length: size }, (_, index) => `${origin}/file/${index}?q=${Math.floor(next() * 1e9)}`);
}

/**
 * @param {number} size
 * @returns {string[]}
 */
function fragments(size) {
  return Array.from({ length: size }, (_, index) => {
    // The served page has an id on every tenth element but the first of each ten, which is a named anchor instead.
    const element = Math.floor(next() * 1000);
    return `${origin}/page/${index % pages}#${element % 10 === 0 ? "anchor" : "section"}-${element}`;
  });
}

/**
 * Checks that every link succeeded before timing, so a benchmark cannot measure broken behavior.
 *
 * @param {string[]} urls
 * @param {object} [extra]
 */
async function verify(urls, extra = {}) {
  const results = await checkUrls(urls, { ...options, ...extra });
  const failures = results.filter((result) => result.state !== "success");
  assert.equal(failures.length, 0, `Unexpected results: ${failures.slice(0, 3).map((result) => result.reason).join(", ")}.`);
}

const bench = new Bench(quick ? { time: 200, iterations: 5, warmupIterations: 1 } : { time: 2000, iterations: 10 });

for (const size of sizes) {
  const pageHtml = page(size, random(size));
  assert.ok(scanPage(pageHtml).anchors.length >= size);
  bench.add(`scanPage: ${size} elements`, () => {
    scanPage(pageHtml);
  });

  const plain = links(size);
  await verify(plain);
  bench.add(`checkUrls: ${size} links`, async () => {
    await checkUrls(plain, options);
  });

  const anchored = fragments(size);
  await verify(anchored);
  bench.add(`checkUrls: ${size} links to fragments on ${pages} pages`, async () => {
    await checkUrls(anchored, options);
  });

  const store = new MemoryStore();
  const cache = { ttl: 60 * 60 * 1000, store };
  await verify(plain, { cache });
  bench.add(`checkUrls: ${size} links from a warm cache`, async () => {
    await checkUrls(plain, { ...options, cache });
  });
}

await bench.run();
server.close();

const table = bench.table();
console.log(`Node.js ${process.version} on ${os.cpus()[0]?.model ?? "an unknown CPU"}, ${latency} ms of response latency.`);
console.table(table);

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = table.filter((row) => row !== null);
  const columns = Object.keys(rows[0] ?? {});
  await appendFile(process.env.GITHUB_STEP_SUMMARY, [
    "## Benchmarks",
    "",
    `Node.js ${process.version} on ${os.cpus()[0]?.model ?? "an unknown CPU"}, ${latency} ms of response latency.`,
    "",
    `| ${columns.join(" | ")} |`,
    `| ${columns.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${columns.map((column) => String(row[column])).join(" | ")} |`),
    "",
  ].join("\n"));
}
