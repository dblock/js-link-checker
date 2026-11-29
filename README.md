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

Link checking is not implemented yet. The [design](DESIGN.md) describes the planned API.

## Contributing

See [Contributing](CONTRIBUTING.md), [Design](DESIGN.md), [Releasing](RELEASING.md), and the [Changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
