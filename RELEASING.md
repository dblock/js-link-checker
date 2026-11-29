# Releasing

Releases are published only by the manually dispatched [release workflow](.github/workflows/release.yml), which calls the reusable workflow of [npm-package-release](https://github.com/dblock/npm-package-release) and publishes through npm Trusted Publishing. Do not publish any version manually, and do not add an npm token or `NODE_AUTH_TOKEN` to GitHub. Publishing, reserving the package name, tags, GitHub Releases, authentication, repository rule changes, and trusted-publisher setup each require explicit authorization from the maintainer; this page does not grant it.

## How a Release Works

[`npr.config.js`](npr.config.js) configures the release with `IntrideaChangelog`, which dates the `## x.y.z (Next)` section of [CHANGELOG](CHANGELOG.md), and a validator that runs `npm run package:check` against the exact archive that is published, through `PACKAGE_ARCHIVE`. The workflow runs tests and lint, commits the dated changelog, packs and validates the archive, tags `vX.Y.Z`, publishes that archive, creates a GitHub Release with the archive attached, verifies the registry's checksums against it, and pushes a commit that starts the next patch version's `(Next)` section on `master`. `test/release.test.js` exercises this configuration against local Git remotes and a simulated registry.

The checked-in version is the next unreleased version, in the `(Next)` section of [CHANGELOG](CHANGELOG.md). A feature increments the minor version in its pull request (resetting the patch version while in `0.x`), and a major version needs a decision from the maintainer.

## Setup

The package is published on [npm](https://www.npmjs.com/package/js-link-checker), and its [trusted publisher](https://docs.npmjs.com/trusted-publishers/) is the `release.yml` workflow of `dblock/js-link-checker` in the `release` environment, which deploys only from `master`. The default branch ruleset blocks force pushes and deletion with no bypass actors, and doesn't require pull requests, so the workflow can push its release and next-version commits and `vX.Y.Z` tags; ordinary changes still go through pull requests. The deprecated `0.0.0` and `0.0.0-stage` versions are placeholders from reserving the name. Check the trusted publisher with `npm trust list js-link-checker`.

## Releasing a Version

Merge the release notes, confirm that CI passes on `master`, then dispatch the workflow and follow the run:

```sh
gh workflow run release.yml --repo dblock/js-link-checker --ref master
gh run list --repo dblock/js-link-checker --workflow release.yml --limit 5
```

The optional `version` input overrides the checked-in version with another numeric version. A dispatch is not proof of publication. After the run, confirm that the run summary reports verification, that the `vX.Y.Z` tag and GitHub Release exist, that `master` moved to the next `(Next)` version, and that the registry has the version with the checksums of the retained archive:

```sh
npm view js-link-checker@<version> version dist.integrity dist.shasum --json --registry=https://registry.npmjs.org
```

## Recovery

Before retrying a failed or ambiguous run, inspect the registry, the remote tag, the GitHub Release, and the run's retained artifacts, and complete only the missing steps. Reruns of the same version reconcile what already exists; never move or delete a release tag, overwrite a published version, or edit checksums to hide a mismatch. See the npm-package-release [recovery guide](https://github.com/dblock/npm-package-release/blob/v0.4.0/docs/recovery.md).
