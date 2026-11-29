# Design

js-link-checker checks a list of URLs in the calling Node.js process and classifies each one as a success, failure, error, or blocked result. It ports the behavior of [ruby-link-checker](https://github.com/dblock/ruby-link-checker) 0.6.2 and adds fragment checks, HTML meta refresh redirects, and registry fallbacks from the `no-dead-urls` rule of [eslint-plugin-markdown-links](https://github.com/ota-meshi/eslint-plugin-markdown-links), so that the rule's worker can delegate checking to it.

This document describes the agreed design. Sections are implemented in stacked pull requests; [README](README.md) documents what is available.

## API

A `LinkChecker` queues URLs with `check(url, metadata)`, runs them with `run()`, and emits `result`, `success`, `failure`, `error`, and `blocked` events. Each result carries the caller's metadata, such as a source file and line, the way `check(url, options)` does in ruby-link-checker. `run()` resolves to the results grouped by state.

```js
import { LinkChecker } from "js-link-checker";

const checker = new LinkChecker({ maxConcurrencyPerHost: 2, checkFragments: true });
checker.on("failure", (result) => console.log(result.url, result.status));
checker.check("https://example.com/docs#install", { location: "README.md:12" });
const { success, failure, error, blocked } = await checker.run();
```

Option durations are in milliseconds, following JavaScript conventions, where ruby-link-checker uses seconds; ruby-link-checker's `retry_after` is named `retryDelay`, so that it is not confused with the `Retry-After` header. An `error` result is emitted only to existing `error` listeners, because an `EventEmitter` throws unhandled `error` events. A listener that throws does not stop the run: `run()` rejects with its error once every link has been checked.

`checkUrls(urls, options)` is a convenience for callers that need one result per URL in input order, such as the ESLint rule's worker.

## Behavior

- Requests try `HEAD` and fall back to `GET` (`methods`), with a `timeout`, a default User-Agent that identifies the library, `headers`, and `hostHeaders` that are applied again on every redirect hop. Proxies come from the standard environment variables.
- Redirects are followed manually up to `maxRedirects`, with loop detection, and each hop is recorded with whether it was permanent.
- Retries cover 408, 425, 429, 500, 502, 503, and 504 and connection errors, with exponential backoff, jitter, and a cap, honoring `Retry-After`.
- `maxConcurrencyPerHost` and `minHostInterval` limit requests per host. A 429 pauses every request to that host, not only the one that was rate-limited.
- Blocked results are reported separately from failures: 401, 403, 429, and 999 by default, and Cloudflare challenges (`cf-mitigated: challenge`). A blocked link could not be verified; it is not known to be broken.
- Deduplication checks each URL without its fragment once per checker, and each submission still gets its own result and metadata, with its fragment carried through redirects that do not set their own. URLs with credentials are never deduplicated.
- `checkFragments` verifies that a `#fragment` names an element `id` or an `<a name>` on the final page after redirects, always accepting an empty fragment, `#top`, and text fragments; `fragmentsToSkip` lists exceptions, such as anchors that single-page apps add with JavaScript. Links whose fragment is checked are requested with `GET` instead of `HEAD`, and htmlparser2 scans the page as it streams, so the body is never buffered. A check that read the page serves every submission of its URL, but one that did not cannot serve a submission whose fragment needs it.
- `<meta http-equiv="refresh">` counts as a redirect, following the WHATWG shared declarative refresh steps, on every page that was read: the HTML body of a successful `GET`. `followMetaRefresh` reads every page.
- npm and npmtrends links fall back to the npm registry, which is not behind bot protection; fallbacks are an option that can be replaced or disabled. As in `no-dead-urls`, fallbacks are checked instead of the link, which is requested only when any of them does not succeed, so that a bot challenge is not met at all. Fallback checks are ordinary checks with headers of their own, which are part of their deduplication and cache keys.

## Caching

Caching is off by default. With `cache: { ttl, blockedTtl, store }`, successes are stored for `ttl`, and blocked results for `blockedTtl` when it is set; failures and errors are never stored. A cached blocked result is reused only while the current settings would still classify it as blocked. Cache keys hash the URL without its fragment, the methods, the request headers for its host, and `maxRedirects`, so changing them causes a new check. Entries are validated when read, and a malformed or stale entry, or a store that fails, is a miss. URLs with credentials, in the link or its redirects, are never stored.

A store is any object with asynchronous `get` and `set`. `FileStore(directory)` writes one file per entry and renames a temporary file into place, so concurrent ESLint worker threads and processes never read a partial entry and need no lock; `MemoryStore` serves tests and single runs, and keeps each value as JSON like a `FileStore`, which is faster than cloning it on every read. Cache keys hash the URL with its request headers, which each cache computes once per host. ruby-link-checker's single locked JSON file was not ported because Node.js has no built-in file lock and every writer would wait on it.

## Dependencies

- [undici](https://github.com/nodejs/undici) for HTTP, with manual redirects and `EnvHttpProxyAgent` for proxies. eslint-plugin-markdown-links already depends on it, and one transport replaces ruby-link-checker's three.
- [htmlparser2](https://github.com/fb55/htmlparser2) for fragments and meta refresh. Its streaming parser reports opening tags without building a document, so reading can stop once the fragment is found, and it tolerates malformed HTML.

The source is JavaScript with JSDoc types. `tsc --checkJs` type-checks it in lint, and `tsc --emitDeclarationOnly` generates the published `types/` declarations when packing, so published code is the code that runs and tests.

## Benchmarks

`bench/index.js` uses [tinybench](https://github.com/tinylibs/tinybench), a maintained benchmark library with no dependencies, rather than hand-rolled timers. It times HTML scanning alone, and `checkUrls` end to end against a local server that answers after 2 ms, for plain links, links to fragments on a few pages, and links answered from a warm `MemoryStore` cache, at 100, 1,000, and 5,000 links. Inputs come from a seeded generator, so every run checks the same links, and every scenario is run once and must succeed before it is timed. Every link goes to one local host, so the benchmarks raise `concurrency` to 50 and measure how the checker schedules many requests to one host.

Profiling `checkUrls` on 5,000 plain links with `node --cpu-prof` showed that most of its time went to opening connections, because undici closes the connection after every `HEAD` request (<https://github.com/nodejs/undici/issues/258>): some servers send a body with a `HEAD` response, which would corrupt the next response on a reused connection. The checker sends every request with the `reset: false` request option of undici, which keeps the connection open after `HEAD` too and checks 5,000 links on one host about 37% faster. This is what libcurl does, and so Typhoeus and ruby-link-checker: it closes a connection when a body arrives for a request without one, and does not reuse an idle connection with input pending (RFC 9112, section 9.2). undici guards the same way, so a body that arrives with the `HEAD` response or while the connection is idle drops the connection rather than corrupting the next response: it waits an event loop turn before it reuses a connection, and destroys a connection that receives data without a request in flight. A body that arrives only after the next request was sent is read as the start of that request's response, as it is with libcurl: it is usually not a valid response, so that link is an error, but a body that is itself a complete response would be taken for the response of that link (<https://github.com/nodejs/undici/pull/6272> tests the latter).

Checking real sites is bound by the network, not the checker. On an M3 Pro Mac with Node.js 26.13.0, checking the 100 URLs of ruby-link-checker's benchmark list (`benchmarks/data/opensearch.org/small.txt`, 43 of them on GitHub) with a 5-second timeout, twice in a row, every run reported the same 95 successes, 2 failures, 2 blocked links, and 1 error:

| Checker | Wall | CPU |
| --- | --- | --- |
| js-link-checker, `concurrency: 10` (the default) | 4.95 s, 1.52 s | 0.3–0.5 s |
| js-link-checker, `concurrency: 50` | 0.92 s, 1.72 s | 0.2 s |
| js-link-checker, `concurrency: 200` | 0.77 s, 5.01 s | 0.2 s |
| ruby-link-checker, `Typhoeus::Hydra` | 5.56 s, 1.34 s | 0.3–0.5 s |
| ruby-link-checker, `Async::HTTP` | 1.36 s, 2.16 s | 0.3 s |

The slowest link sets the wall time: the runs of about 5 seconds, in both languages, waited for the one link that errors to time out. Otherwise 100 links take about 1 to 1.5 seconds, using a fraction of a second of CPU.

## Logo

`assets/logo.svg` is artwork made for this project: two interlocking chain links on a JavaScript-yellow tile, the lower link broken, with "JS" in the corner. The J and S are the glyph paths of the [community JavaScript logo](https://github.com/voodootikigod/logo.js), scaled down, so the letters match the familiar logo and render without fonts; they are under the MIT License, whose notice is in [the asset license](assets/LICENSE) and in a comment of the generated logo. `scripts/logo.js` generates it; run `npm run logo` after changing the script, and `test/logo.test.js` fails when the committed asset is out of date. `.gitattributes` keeps the asset at LF line endings so the comparison passes on Windows.

## Out of Scope

Crawling or extracting links from HTML or Markdown, a command-line interface, browsers, out-of-process checkers, a synchronous API, ESLint-specific behavior, and schemes other than `http` and `https`.
