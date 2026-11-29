<img src="assets/logo.svg" alt="js-link-checker logo: two chain links on a yellow tile, the lower one broken, with JS in the corner" width="160">

# js-link-checker

[![npm](https://img.shields.io/npm/v/js-link-checker.svg)](https://www.npmjs.com/package/js-link-checker) [![Test](https://github.com/dblock/js-link-checker/actions/workflows/test.yml/badge.svg)](https://github.com/dblock/js-link-checker/actions/workflows/test.yml) [![Lint](https://github.com/dblock/js-link-checker/actions/workflows/lint.yml/badge.svg)](https://github.com/dblock/js-link-checker/actions/workflows/lint.yml) [![Package](https://github.com/dblock/js-link-checker/actions/workflows/package.yml/badge.svg)](https://github.com/dblock/js-link-checker/actions/workflows/package.yml) [![Coverage](https://coveralls.io/repos/github/dblock/js-link-checker/badge.svg?branch=master)](https://coveralls.io/github/dblock/js-link-checker?branch=master)

An in-process JavaScript checker for lists of URLs. It is a port of [ruby-link-checker](https://github.com/dblock/ruby-link-checker) that limits requests per host, backs off when a host rate-limits it, reports bot-walled links as blocked rather than broken, and can check that a `#fragment` exists on the page. It checks the URLs you give it and does not crawl. Anecdotal benchmarking on an M3 Pro Mac checks about 50 to 100 URLs per second from real sites, on par with ruby-link-checker and `Typhoeus::Hydra`.

## Installation

Install it from [npm](https://www.npmjs.com/package/js-link-checker):

```sh
npm install js-link-checker
```

Requires Node.js `^22.19.0 || >=24.0.0`. The package is ESM-only and includes TypeScript declarations.

## Usage

Queue links with `check(url, metadata)`, then `run()` the checker. Each result is emitted twice, as a `result` event and as an event named after its state (`success`, `failure`, `blocked`, or `error`), and `run()` resolves to every result grouped by state.

```js
import { LinkChecker } from "js-link-checker";

const checker = new LinkChecker({ retries: 2, retryDelay: 1000, retryBackoff: 2 });
checker.on("failure", (result) => console.log(`${result.metadata}: ${result.url} (${result.reason})`));
checker.check("https://example.com/", "README.md:3");
checker.check("https://example.com/missing", "README.md:7");
const { success, failure, blocked, error } = await checker.run();
```

To check a list of URLs at once, `checkUrls(urls, options)` resolves to their results in the same order, each with its index as `metadata`.

```js
import { checkUrls } from "js-link-checker";

const results = await checkUrls(["https://example.com/", "https://example.com/missing"]);
```

A link succeeds when a request answers with a 2xx status, fails when it doesn't, and is blocked when bot protection kept it from being verified (see [Blocked Links](#blocked-links)). An invalid URL, a scheme other than `http` and `https`, a timeout, or a connection error is an `error` result, never an exception. The `error` event is emitted only when it has listeners, so it is never thrown like an unhandled `EventEmitter` error.

Each result has these properties.

| Property | Description |
| --- | --- |
| `url`, `metadata` | The URL and metadata as submitted. |
| `state` | `success`, `failure`, `blocked`, or `error`. |
| `reason` | A stable explanation, such as `HTTP 404`, `Timeout`, `Redirect loop`, `Missing fragment #install`, or `Fallback`. |
| `status`, `method`, `headers` | The final status, method, and response headers; `undefined` for an error. |
| `resultUrl` | The final URL after redirects, with the submitted fragment unless a redirect replaced it. |
| `redirects`, `permanentRedirect` | The redirects followed, oldest first, as `{ url, status, to, permanent, metaRefresh }`, and whether any was permanent. |
| `missingFragment` | The fragment, without `#`, that the final page lacks. |
| `invalidMetaRefresh` | A meta refresh target that is not a valid HTTP or HTTPS URL. |
| `fallbacks` | The fallback URLs whose success the result is; empty when the link itself was checked. |
| `error`, `errorType` | For an error, the error and whether it was a `timeout`, a `connection` error, or `other`. Redirect loops, too many redirects, and unsupported schemes are a `RedirectLoopError`, a `RedirectLimitError`, and an `UnsupportedSchemeError`, which the package exports. |
| `challenge` | The name of a bot challenge on the final response, such as `Cloudflare`. |
| `cached` | Whether the result came from the cache; cached results have no `headers`. |

The package also exports its `version`.

## Configuration

Pass options to `new LinkChecker(options)` or `checkUrls(urls, options)`. Durations are in milliseconds.

| Option | Default | Description |
| --- | --- | --- |
| `methods` | `["HEAD", "GET"]` | Methods to try in order until one succeeds. |
| `timeout` | `30000` | The time allowed for each request, including its body. |
| `userAgent` | `js-link-checker/<version> (+https://github.com/dblock/js-link-checker)` | The User-Agent header. |
| `headers` | `{}` | Headers sent with every request. |
| `hostHeaders` | `{}` | Headers for matching hosts, as `{ "example.com": headers }` or `[[pattern, headers]]` pairs whose pattern is a host name or a regular expression. They are matched again on each redirect and replace earlier headers of the same name. |
| `maxRedirects` | `20` | The most redirects to follow for one request. |
| `concurrency` | `10` | The most links checked at the same time. |
| `retries` | `0` | Retries for a link, shared by its methods. |
| `retryStatusCodes` | `[408, 425, 429, 500, 502, 503, 504]` | Statuses to retry, besides timeouts and connection errors; `null` retries every failure and error. |
| `retryDelay` | `0` | The delay before the first retry. |
| `retryBackoff` | `1` | The factor that multiplies the delay before each further retry. |
| `retryJitter` | `0` | The largest random fraction, from 0 to 1, added to each retry delay. |
| `maxRetryDelay` | `60000` | The longest retry delay. |
| `respectRetryAfter` | `false` | Whether a longer `Retry-After` delay replaces the computed retry delay. |
| `maxConcurrencyPerHost` | `null` | The most requests in flight to one host; `null` is unlimited. |
| `minHostInterval` | `0` | The shortest time between the starts of requests to one host. |
| `rateLimitRetries` | `2` | Retries of a link after rate-limited responses, besides `retries`; `0` disables rate limit pauses. |
| `rateLimitStatusCodes` | `[429]` | Statuses that pause their host. |
| `rateLimitBackoff` | `1000` | The first pause of a rate-limited host. |
| `maxRateLimitDelay` | `30000` | The longest pause of a rate-limited host. |
| `blockedStatusCodes` | `[401, 403, 429, 999]` | Final statuses reported as blocked rather than failed; `[]` reports them as failures. |
| `detectChallenges` | `true` | Whether an unsuccessful response with a known bot challenge is blocked whatever its status. |
| `deduplicate` | `true` | Whether a checker checks each URL without its fragment once; `false` checks every submission. |
| `cache` | none | Reuses results across checkers as `{ ttl, blockedTtl, store }`: successes for `ttl`, blocked results for `blockedTtl` if set, in a store with `get` and `set`. |
| `checkFragments` | `true` | Whether a link fails when its final HTML page lacks its fragment. |
| `fragmentsToSkip` | `defaultFragmentsToSkip` | `[urlPattern, fragmentPattern]` pairs of fragments not to check; strings match exactly and regular expressions anywhere, against the URL without its fragment and the fragment decoded or as written. |
| `followMetaRefresh` | `false` | Whether every link is requested with `GET` so that every meta refresh is followed. |
| `fallbacks` | `npmFallbacks` | A function that maps a URL to `{ url, headers }` fallbacks to check instead, or `null`. |
| `dispatcher` | an `EnvHttpProxyAgent` per run | The [undici](https://github.com/nodejs/undici) dispatcher. The default uses the `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` environment variables. |

### Requests and Retries

Each link is requested with `HEAD` and, if that fails, with `GET`, following redirects manually and retrying the configured statuses, timeouts, and connection errors. A checker checks each URL once, however many times it is queued and whatever its fragment, and each submission still gets its own result with its own `url`, `metadata`, and fragment carried through the redirects. URLs with credentials are always checked on their own.

### Rate Limits

A rate-limited response (429) pauses every request to its host for `rateLimitBackoff`, doubling with each further rate-limited response, or longer when `Retry-After` asks for it, up to `maxRateLimitDelay`. Rate-limited responses that arrive during a pause, such as the rest of a burst, do not lengthen it, and any other response from the host resets the backoff. Each link is retried `rateLimitRetries` times after rate limits, and then `retries` applies. `maxConcurrencyPerHost` and `minHostInterval` keep bursts to one host small; hosts ignore the scheme and port, and the limits apply to every request, including redirects and retries. These limits, pauses, and their backoff carry over to later runs of the same checker, so a checker that checks links in batches, such as one batch per file, keeps waiting on a host that rate-limits it.

### Blocked Links

Bot protection often answers automated requests with 401, 403, 429, or a non-standard status, such as LinkedIn's 999, although the page exists. A link whose final status is in `blockedStatusCodes`, or whose response carries the `cf-mitigated: challenge` header of a Cloudflare challenge, is `blocked`: it could not be verified, but it is not known to be broken. Errors are never blocked.

### Caching

Results can be reused across checkers and runs with a cache, which stores successes for `ttl` and, when `blockedTtl` is set, blocked results; failures, errors, and URLs with credentials are never stored. A store is any object with asynchronous `get` and `set`, such as a `FileStore`, which keeps one JSON file per entry and is safe for parallel processes, or a `MemoryStore`.

```js
import { FileStore, LinkChecker } from "js-link-checker";

const store = new FileStore("node_modules/.cache/js-link-checker");
const checker = new LinkChecker({ cache: { ttl: 24 * 60 * 60 * 1000, blockedTtl: 60 * 60 * 1000, store } });
```

### Fragments

A link with a fragment fails when its final HTML page has no element with that `id` and no `<a>` with that `name`: its `reason` is, for example, `Missing fragment #install`, and its `missingFragment` is `install`. Such links are requested with `GET` instead of `HEAD`, and pages are scanned as they stream without running JavaScript. Fragments are percent-decoded, links to the rendered Markdown headings of GitHub match its `user-content-` ids, and a redirect with its own fragment replaces the submitted one. Empty fragments, `#top`, [text fragments](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Text_fragments), pages that are not HTML, and fragments that `fragmentsToSkip` matches pass without a check; by default, it skips GitHub source line anchors such as `#L10`.

```js
import { defaultFragmentsToSkip, LinkChecker } from "js-link-checker";

const checker = new LinkChecker({ fragmentsToSkip: [...defaultFragmentsToSkip, [/^https:\/\/app\.example\.com\//u, /./u]] });
```

### Meta Refresh

A `<meta http-equiv="refresh">` of a page that was read is followed like a redirect, recorded with `metaRefresh: true` and the status of the page; a refresh to an invalid URL or another scheme fails with `Invalid meta refresh URL`. Pages are read for successful `GET` requests only, so set `followMetaRefresh` to request every link with `GET` and follow every refresh.

### Fallbacks

Bot protection blocks npm package pages and npmtrends comparisons, so by default they are checked with the npm registry documents of their packages instead: when every one succeeds, the link succeeds with the reason `Fallback`, the registry URLs in `fallbacks`, and no request to the link, its fragment, or a `status`. Otherwise, the link itself is checked. `fallbacks` replaces `npmFallbacks` with any function that maps a URL to `{ url, headers }` fallbacks, whose `headers` replace those of the checker, and `null` turns fallbacks off.

```js
import { LinkChecker, npmFallbacks } from "js-link-checker";

const fallbacks = (url) => url.hostname === "pypi.org" ?
  [{ url: `https://pypi.org/pypi/${url.pathname.split("/")[2]}/json` }] : npmFallbacks(url);
const checker = new LinkChecker({ fallbacks });
```

## Contributing

See [Contributing](CONTRIBUTING.md), [Design](DESIGN.md), [Releasing](RELEASING.md), and the [Changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
