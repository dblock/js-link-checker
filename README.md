# js-link-checker

[![Test](https://github.com/dblock/js-link-checker/actions/workflows/test.yml/badge.svg)](https://github.com/dblock/js-link-checker/actions/workflows/test.yml) [![Lint](https://github.com/dblock/js-link-checker/actions/workflows/lint.yml/badge.svg)](https://github.com/dblock/js-link-checker/actions/workflows/lint.yml) [![Package](https://github.com/dblock/js-link-checker/actions/workflows/package.yml/badge.svg)](https://github.com/dblock/js-link-checker/actions/workflows/package.yml) [![Coverage](https://coveralls.io/repos/github/dblock/js-link-checker/badge.svg?branch=master)](https://coveralls.io/github/dblock/js-link-checker?branch=master)

An in-process JavaScript checker for lists of URLs. It is a port of [ruby-link-checker](https://github.com/dblock/ruby-link-checker) that limits requests per host, backs off when a host rate-limits it, reports bot-walled links as blocked rather than broken, and can check that a `#fragment` exists on the page. It checks the URLs you give it and does not crawl.

## Installation

This package has not been published yet. Once released, install it with npm:

```sh
npm install js-link-checker
```

Requires Node.js `^22.19.0 || >=24.0.0`. The package is ESM-only and includes TypeScript declarations.

## Usage

Queue links with `check(url, metadata)`, then `run()` the checker. Each result is emitted as `result` and as its state, and `run()` resolves to every result grouped by state.

```js
import { LinkChecker } from "js-link-checker";

const checker = new LinkChecker({ retries: 2, retryDelay: 1000, retryBackoff: 2 });
checker.on("failure", (result) => console.log(`${result.metadata}: ${result.url} (${result.reason})`));
checker.check("https://example.com/", "README.md:3");
checker.check("https://example.com/missing", "README.md:7");
const { success, failure, error } = await checker.run();
```

A result has the submitted `url` and `metadata`, its `state` (`success`, `failure`, or `error`), a stable `reason` such as `HTTP 404`, `Timeout`, or `Redirect loop`, the final `status`, `method`, `headers`, and `resultUrl`, the `redirects` it followed with `permanentRedirect`, and for an error, the `error` and its `errorType` (`timeout`, `connection`, or `other`).

A link succeeds when a request answers with a 2xx status. Each link is requested with `HEAD` and, if that fails, with `GET`, following redirects manually and retrying the configured statuses, timeouts, and connection errors. Invalid URLs and schemes other than `http` and `https` are error results, not exceptions. The `error` event carries such a result and is emitted only when it has listeners, so it is never thrown like an unhandled `EventEmitter` error.

Blocked results, per-host limits, deduplication, caching, fragment checks, and registry fallbacks are planned; see [Design](DESIGN.md).

## Configuration

Durations are in milliseconds.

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
| `dispatcher` | an `EnvHttpProxyAgent` per run | The [undici](https://github.com/nodejs/undici) dispatcher. The default uses the `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` environment variables. |

## Contributing

See [Contributing](CONTRIBUTING.md), [Design](DESIGN.md), [Releasing](RELEASING.md), and the [Changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
