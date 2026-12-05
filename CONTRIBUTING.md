# Contributing

Thanks for helping with Kerf. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

Questions go to [Discussions](https://github.com/SourceCodeSpain/kerf/discussions); bugs and feature requests to [Issues](https://github.com/SourceCodeSpain/kerf/issues/new/choose).

## Setup

Node 20 or later.

```sh
npm install
npm test            # vitest
npm run typecheck
npm run build       # dist/, what npm publishes
```

## Changes

- Open an issue first for anything larger than a fix, so we can agree on the approach.
- Add or update tests in `test/` for what you change. Pull requests run typecheck, tests and build on Node 20, 22 and 24.
- Error messages say what is wrong and how to fix it, in plain words: `pad 13 — not in space scale → nearest: 12 or 16`.
- Keep the generated CSS minimal: nothing is emitted unless a page uses it.

By contributing you agree that your work is released under the MIT licence.

## Releases (maintainers)

1. Bump `version` in package.json on `main` and push.
2. Tag that commit `v<version>` and push the tag.
3. Approve the `npm` deployment in the Actions run. The release workflow checks the tag is on `main` and matches package.json, runs typecheck, tests and build, and publishes with npm trusted publishing (no tokens).
