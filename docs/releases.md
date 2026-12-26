# Releasing Pythia

The [release workflow](../.github/workflows/publish.yml) publishes two unscoped public packages to npmjs.org from one immutable Git tag.

- [pythia-plugin](https://www.npmjs.com/package/pythia-plugin) contains the ATLAS browser bundle. Copy the contents of `dist/` to the host’s existing Pythia plugin directory.
- [pythia-agent](https://www.npmjs.com/package/pythia-agent) contains the Trex agent, tools and evaluations. Deploy the **contents of `plugin/`** to the Trex plugin directory. The inner manifest retains `@ohdsi/pythia-agent` for authentication and routing at `/plugins/ohdsi/pythia`.

The scoped packages on GitHub Packages are historical releases. Update consumers to use the new names and paths. No Azure Artifacts credentials are needed.

## Publishing access

Store the npm token as `NPMJS` in the GitHub environment `npm`. The token must support unattended public publishing and creation of both names on first release. Restrict access to the environment and protect release tags. The GitHub token creates the GitHub release only.

Before uploading either package the workflow checks both names on npmjs.org. An HTTP 404 allows an initial publication attempt. Only a successful publish claims a name. For an existing name the token owner must be listed as a maintainer. A registry error or conflicting version stops the release.

## Choose a tag

Use a reviewed commit that includes the new workflow and is reachable from `develop` or `main`. The tag determines the version and channel on either branch. Ordinary branch pushes no longer publish snapshots. Consumers following the old `develop` or `main` npm channels should switch to an exact version, `next` or `latest`.

| Example Git tag | Package version | npm channel | GitHub release |
| --- | --- | --- | --- |
| `v0.2.0-alpha.1` | `0.2.0-alpha.1` | `next` | Prerelease |
| `v0.2.0-beta.1` | `0.2.0-beta.1` | `next` | Prerelease |
| `v0.2.0-rc.1` | `0.2.0-rc.1` | `next` | Prerelease |
| `v0.2.0` | `0.2.0` | `latest` | Stable |

Use increasing versions and wait for each release to finish before pushing the next tag. This example follows the current default branch, including after a rename from `develop` to `main`. The final command starts publication.

```sh
git fetch origin --prune --tags
git remote set-head origin --auto
git log -1 origin/HEAD
git tag -a v0.2.0-rc.1 origin/HEAD -m "Pythia 0.2.0 release candidate 1"
git push origin refs/tags/v0.2.0-rc.1
```

The workflow builds and checks both packages before granting the publish job write permissions. It attaches both tarballs and `SHA256SUMS` to the GitHub release. After downloading them to the same directory, run `sha256sum -c SHA256SUMS`.

## Renaming the default branch

Use GitHub’s branch rename operation on `develop` to retain its history and retarget open pull requests. The workflows accept either branch name, even when only one exists. Renaming does not publish a package. Verify any external branch rules, deployment policies and downstream references after the rename.

For an existing clone with a local `develop` branch and no local `main`, update tracking after the remote rename.

```sh
git branch -m develop main
git fetch origin --prune
git branch --set-upstream-to=origin/main main
git remote set-head origin --auto
```

## Local checks and recovery

Run `node --test scripts/release/packages.test.mjs` from the repository root. To inspect a release locally after building the panel and agent, use an empty output directory.

```sh
out=$(mktemp -d)
GITHUB_REF_NAME=v0.2.0-rc.1 node scripts/release/packages.mjs pack "$out"
(cd "$out" && sha256sum -c SHA256SUMS)
```

Publishing is not atomic. If one package fails, rerun the failed job from the original workflow run to reuse its exact archives. Both registry entries are checked before upload. A version already present is skipped only if its SHA-512 integrity matches. If metadata is unavailable, check npm registry availability and publisher permissions. If the contents differ, investigate and release a fresh version. Never move a published tag.
