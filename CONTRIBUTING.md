# Contributing

Read [Design](DESIGN.md) and [Automated Contributor Instructions](AGENTS.md) first.

## Setup and Validation

Use Node.js `26.13.1` from `.nvmrc` for development. The package supports Node.js `^22.19.0 || >=24.0.0`; `@types/node` stays on the 22.x line so type checks reject APIs newer than the supported minimum. Verify and prefer current stable releases when selecting or updating dependencies while preserving supported-runtime compatibility.

```sh
npm ci
npm test
npm run lint
npm run test:coverage
npm run package:check
```

Run `npm test` and `npm run lint` before every push, including updates to a PR. Run final checks before committing and reuse their results for the push when tested content and configuration have not changed. `npm test` includes the packed-consumer test; `npm run package:check` runs it alone. `PACKAGE_ARCHIVE` selects an existing archive for that test; an unset or empty value packs a fresh one. `test/release.test.js` runs a simulated release of `npr.config.js` against local Git remotes and a simulated registry, and never publishes.

- `npm run lint:code` checks source, tests, and embedded JavaScript examples with ESLint.
- `npm run lint:types` type-checks the JSDoc-annotated source and tests with `tsc --checkJs`.
- `npm run lint:markdown` uses ESLint for Markdown structure, prose, spelling, single-line paragraphs, title-case headings, local link targets and fragments, and reachability from README. It combines `@eslint/markdown`, `eslint-plugin-markdown-preferences`, `eslint-plugin-markdown-preferences-paragraph` with `width: "nowrap"`, `eslint-plugin-prose-spellcheck` with US English, software terminology, and `.spellcheck.txt`, `eslint-plugin-markdown-links`, and `eslint-plugin-markdown-links-unlinked`. Local rules in `scripts/documentation-plugin.js` require a first-level first heading and a final newline.
- `npm run build:types` writes declarations to `types/`, which is generated and ignored; `npm pack` runs it through `prepack`.

Keep human-readable Markdown headings and YAML workflow, job, and step display names in title case, preserving proper names, acronyms, and code identifiers. Keep each Markdown paragraph on one source line. Add reviewed vocabulary to `.spellcheck.txt` and fix typos instead of suppressing them.

Test, Lint, and Package are separate CI workflows. The Test matrix uses explicit inline `matrix.entry` records, without `include` or `exclude`, covering the minimum Node.js 22 release, Node.js 24, and the current release; a Coverage job reports to Coveralls. Package validates the packed consumer on Linux, macOS, and Windows with the bundled npm, and on Linux with the npm version that `release.yml` publishes with; keep that entry in sync with the workflow. Each workflow's `concurrency` group cancels superseded pull request runs but never `master` runs. No Danger checks are configured.

## Tests

Tests use `node --test` under `test/`:

- `test/index.test.js` covers the public exports.
- `test/link-checker.test.js` checks links against local HTTP servers started by each test, including a local proxy.
- `test/options.test.js`, `test/retry.test.js`, `test/request.test.js`, and `test/hosts.test.js` cover option validation, retry delays, error classification, and per-host limits and pauses.
- `test/cache.test.js` covers deduplication, the result cache, and its stores.
- `test/fragments.test.js` covers fragment checks and meta refreshes against local servers, and `test/html.test.js` covers the page scanner, the refresh parser, and fragment matching.
- `test/fallbacks.test.js` covers `npmFallbacks`, with undici `MockAgent` for the npm hosts, custom fallbacks against local servers, and `checkUrls`.
- `test/support/server.js` starts those servers and clears proxy environment variables; `npm test` runs only `test/*.test.js`.
- `test/package.test.js` packs the archive, inspects its contents, installs it in a temporary consumer, imports it, and type-checks a TypeScript consumer against the published declarations.

Tests must not reach the real network: HTTP behavior is tested against local servers started by the tests. Aim for coverage close to 100% of project-owned runtime code with meaningful behavioral tests, including errors and edge cases, and inspect `npm run test:coverage` output rather than excluding real code.

## Pull Requests

Start changes on a `<username>/<topic>` branch in the existing checkout, for example `git switch -c dblock/topic master`; use a sibling worktree only for work that runs in parallel. Split larger work into small stacked PRs, each branching from and targeting the PR below it. Keep each PR to one coherent commit relative to its base, and merge PRs with rebase merges only. Amend task-owned branches and push them with `--force-with-lease`; never force-push `master`.

Update affected documentation. Add CHANGELOG entries for features, improvements, and fixes, but not minor typos or the initial scaffold, as `- [#123](https://github.com/dblock/js-link-checker/pull/123): Description - [@dblock](https://github.com/dblock).` above `- Your contribution here.` in the Next section. The version stays at the unpublished `0.1.0` until the first release; afterward features increment the minor version (resetting patch for `0.x`), and you must ask before a major bump. Keep `package.json` and `package-lock.json` synchronized.

Include your tool's AI co-author trailer in AI-assisted commits, and disclose AI authorship on behalf of `@dblock` in PR descriptions and comments. Use closing issue references. Do not merge, publish, tag, or create releases without explicit authorization; see [Releasing](RELEASING.md).

After a PR merges, fetch with pruning, verify the merge on GitHub, and remove only clean, no-longer-needed topic branches and worktrees.
