# Changelog

## 0.2.0 (Next)

- [#17](https://github.com/dblock/js-link-checker/pull/17): Keep host request limits, and rate limit pauses and backoff across runs of a checker - [@dblock](https://github.com/dblock).
- [#22](https://github.com/dblock/js-link-checker/pull/22): Pin GitHub Actions to commit SHAs, and have Dependabot update npm-package-release and its release workflow in one pull request - [@dblock](https://github.com/dblock).
- Your contribution here.

## 0.1.0 (2026/11/29)

- [#2](https://github.com/dblock/js-link-checker/pull/2): Check links with `HEAD` and `GET`, manual redirects, retries with backoff, headers per host, and proxies - [@dblock](https://github.com/dblock).
- [#3](https://github.com/dblock/js-link-checker/pull/3): Limit requests per host, pause rate-limited hosts, and report blocked links - [@dblock](https://github.com/dblock).
- [#4](https://github.com/dblock/js-link-checker/pull/4): Check each URL once per checker and cache results with `FileStore` or `MemoryStore` - [@dblock](https://github.com/dblock).
- [#5](https://github.com/dblock/js-link-checker/pull/5): Check fragments with htmlparser2 and follow meta refreshes - [@dblock](https://github.com/dblock).
- [#6](https://github.com/dblock/js-link-checker/pull/6): Check npm and npmtrends links with registry fallbacks and add `checkUrls` - [@dblock](https://github.com/dblock).
- [#7](https://github.com/dblock/js-link-checker/pull/7): Release through npm Trusted Publishing with npm-package-release - [@dblock](https://github.com/dblock).
- [#9](https://github.com/dblock/js-link-checker/pull/9): Add a logo - [@dblock](https://github.com/dblock).
- [#10](https://github.com/dblock/js-link-checker/pull/10): Add benchmarks with tinybench - [@dblock](https://github.com/dblock).
- [#11](https://github.com/dblock/js-link-checker/pull/11): Check links from a warm cache about 30% faster - [@dblock](https://github.com/dblock).
- [#12](https://github.com/dblock/js-link-checker/pull/12): Run the packed-consumer test only in package validation and skip the release test on Windows, to speed up CI - [@dblock](https://github.com/dblock).
- [#13](https://github.com/dblock/js-link-checker/pull/13): Reorganize the README for users, with a table of result properties and a section for each behavior - [@dblock](https://github.com/dblock).
- [#14](https://github.com/dblock/js-link-checker/pull/14): Keep connections open after `HEAD` requests, about 37% faster for 5,000 links on one host - [@dblock](https://github.com/dblock).
