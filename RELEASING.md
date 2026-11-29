# Releasing

Release automation is not set up yet; these instructions are provisional. Do not publish any version manually.

Releases will use [npm-package-release](https://github.com/dblock/npm-package-release) and its reusable workflow, publishing through npm Trusted Publishing from a manually dispatched `release.yml`. The checked-in version stays at the unpublished `0.1.0` until the first release. Because npm configures a trusted publisher only for an existing package, a deprecated `0.0.0` placeholder reserves the name first.

Publishing, reserving the name, tags, GitHub Releases, authentication, and trusted-publisher setup each require explicit authorization from the maintainer. A focused pull request will add the release workflow, its configuration, and a simulated release test, and replace this page with the full procedure.
