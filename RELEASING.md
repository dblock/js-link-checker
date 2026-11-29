# Releasing

Releases are published only by the manually dispatched [release workflow](.github/workflows/release.yml), which calls the reusable workflow of [npm-package-release](https://github.com/dblock/npm-package-release) and publishes through npm Trusted Publishing. Do not publish any version manually, and do not add an npm token or `NODE_AUTH_TOKEN` to GitHub. Publishing, reserving the package name, tags, GitHub Releases, authentication, repository rule changes, and trusted-publisher setup each require explicit authorization from the maintainer; this page does not grant it.

## How a Release Works

[`npr.config.js`](npr.config.js) configures the release with `IntrideaChangelog`, which dates the `## x.y.z (Next)` section of [CHANGELOG](CHANGELOG.md), and a validator that runs `npm run package:check` against the exact archive that is published, through `PACKAGE_ARCHIVE`. The workflow runs tests and lint, commits the dated changelog, packs and validates the archive, tags `vX.Y.Z`, publishes that archive, creates a GitHub Release with the archive attached, verifies the registry's checksums against it, and pushes a commit that starts the next patch version's `(Next)` section on `master`. `test/release.test.js` exercises this configuration against local Git remotes and a simulated registry.

The checked-in version stays at the unpublished `0.1.0` until the first release. Afterward, a feature increments the minor version in its pull request (resetting the patch version while in `0.x`), and a major version needs a decision from the maintainer.

## First Release Setup

npm configures a trusted publisher only for an existing package, so the first release reserves the name with a deprecated `0.0.0` placeholder and lets the workflow publish `0.1.0`. A new trusted publisher must publish within [two days](https://docs.npmjs.com/trusted-publishers/) or it expires, so do these steps only when ready to release.

1. In **Settings → Environments**, create a `release` environment that deploys only from `master`, optionally requiring maintainer approval.
2. Allow the workflow to push its release and next-version commits and `vX.Y.Z` tags to `master`: remove the pull request requirement from the ruleset while keeping its force-push and deletion rules and no bypass actors. This lets every writer push fast-forward commits directly; ordinary changes still go through pull requests.
3. From a checkout of `master` using Node.js 26 and npm 12, preview, log in, then reserve the name and add the trusted publisher yourself, completing the two-factor prompts from npm in your own terminal:

   ```sh
   npm ci
   npm exec --offline -- npr bootstrap --dry-run
   npm login --registry=https://registry.npmjs.org
   npm exec --offline -- npr bootstrap
   ```

   `npr bootstrap` runs `npr reserve` and `npr trust`, which can also be run separately, and prints `npm trust list`. Check that the publisher names `dblock/js-link-checker`, the `release.yml` workflow, and the `release` environment.

## Releasing a Version

Merge the release notes, confirm that CI passes on `master`, then dispatch the workflow and follow the run:

```sh
gh workflow run release.yml --repo dblock/js-link-checker --ref master
gh run list --repo dblock/js-link-checker --workflow release.yml --limit 5
```

The optional `version` input overrides the checked-in version with another numeric version. A dispatch is not proof of publication. After the run, confirm that the run summary reports verification, that the `vX.Y.Z` tag and GitHub Release exist, that `master` moved to the next `(Next)` version, and that the registry has the version with the checksums of the retained archive:

```sh
npm view js-link-checker@0.1.0 version dist.integrity dist.shasum --json --registry=https://registry.npmjs.org
```

## Recovery

Before retrying a failed or ambiguous run, inspect the registry, the remote tag, the GitHub Release, and the run's retained artifacts, and complete only the missing steps. Reruns of the same version reconcile what already exists; never move or delete a release tag, overwrite a published version, or edit checksums to hide a mismatch. See the npm-package-release [recovery guide](https://github.com/dblock/npm-package-release/blob/v0.4.0/docs/recovery.md).
