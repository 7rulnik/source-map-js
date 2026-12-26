# Changesets

A PR that changes what users get (a fix, a new API, a typing or package change) adds a changeset: a Markdown file in this folder that becomes its entry in `CHANGELOG.md`.

CI fails a PR that changes `lib/`, `source-map.js`, `source-map.d.ts` or `package.json` without a changeset (`changedFilePatterns` in `config.json`). If such a change doesn't need an entry, such as a dev dependency bump or a refactoring, add an empty changeset with `pnpm changeset --empty`. PRs that only touch other files, such as tests, CI or benchmarks, need nothing.

## Adding a changeset

Run `pnpm changeset`, or create `.changeset/<any-name>.md` by hand:

```md
---
'source-map-js': patch
---

Fix lookups throwing `RangeError: Maximum call stack size exceeded` on source maps with about 200,000 or more sources

Reported by [@user](https://github.com/user) in #82.
```

- The first line is the entry. Describe what changes for users, not how the code changed.
- Later paragraphs are the details: what was broken, who reported it.
- `#123` becomes a link. The PR link is added at release time, from the commit that added the file.

## Releasing

```sh
pnpm changeset:version
```

This removes the changesets, writes them to `CHANGELOG.md` under the new version and bumps `package.json`. It looks up PR links on GitHub, so it needs a token: it uses `GITHUB_TOKEN`, or `gh auth token` when that is unset.

1. Add a short introduction to `CHANGELOG.md` explaining what changed for users.
2. Commit the release. Push a `vX.Y.Z` tag that matches the version in `package.json`. After CI passes, GitHub Actions stages the tagged files on npm.
3. [Review the staged package](https://docs.npmjs.com/staged-publishing/#review-a-staged-package) on npmjs.com. Approve it with two-factor authentication to publish it.

See the [Changesets docs](https://changesets.dev) for everything else.
