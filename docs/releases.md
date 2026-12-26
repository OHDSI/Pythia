# Releasing Pythia

The [release workflow](../.github/workflows/publish.yml) publishes two npm packages to GitHub Packages from one immutable Git tag.

- [@ohdsi/pythia-plugin](https://github.com/orgs/OHDSI/packages/npm/package/pythia-plugin) contains the ATLAS browser bundle.
- [@ohdsi/pythia-agent](https://github.com/orgs/OHDSI/packages/npm/package/pythia-agent) contains the Trex agent, tools and evaluations.

The workflow does not publish to npmjs.org or Azure Artifacts. GitHub Actions uses the repository's token. Grant the repository write access to both packages and restrict who can create or move release tags.

## Choose a tag

Use a reviewed commit that includes the new workflow and is reachable from `develop` or `main`. The tag determines the version and channel on either branch. Ordinary branch pushes no longer publish snapshots. Consumers following the old `develop` or `main` npm channels should switch to an exact version, `next` or `latest`.

| Example Git tag | Package version | npm channel | GitHub release |
| --- | --- | --- | --- |
| `v0.2.0-alpha.1` | `0.2.0-alpha.1` | `next` | Prerelease |
| `v0.2.0-beta.1` | `0.2.0-beta.1` | `next` | Prerelease |
| `v0.2.0-rc.1` | `0.2.0-rc.1` | `next` | Prerelease |
| `v0.2.0` | `0.2.0` | `latest` | Stable |

Use increasing versions and wait for each release to finish before pushing the next tag. An example candidate release from develop is shown below. The final command starts publication.

```sh
git fetch origin develop main --tags
git log -1 origin/develop
git tag -a v0.2.0-rc.1 origin/develop -m "Pythia 0.2.0 release candidate 1"
git push origin refs/tags/v0.2.0-rc.1
```

The workflow builds and checks both packages before granting the publish job write permissions. It attaches both tarballs and `SHA256SUMS` to the GitHub release. After downloading them to the same directory, run `sha256sum -c SHA256SUMS`.

## Local checks and recovery

Run `node --test scripts/release/packages.test.mjs` from the repository root. To inspect a release locally after building the panel and agent, use an empty output directory.

```sh
out=$(mktemp -d)
GITHUB_REF_NAME=v0.2.0-rc.1 node scripts/release/packages.mjs pack "$out"
(cd "$out" && sha256sum -c SHA256SUMS)
```

Publishing is not atomic. If one package fails, rerun the failed job from the original workflow run to reuse its exact archives. Both registry entries are checked before upload. A version already present is skipped only if its SHA-512 integrity matches. If metadata is unavailable, check package read access. If the contents differ, investigate and release a fresh version. Never move a published tag.
