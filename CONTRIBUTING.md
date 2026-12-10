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

## Issues

Pick a form: bug, feature or docs. Each starts the title with its type (`fix: `, `feat: `, `docs: `); keep it and add a short summary, like `fix: pad-x 13 suggests only 12`. Answer the questions with enough to act on: what happened and what you expected, or what you're trying to do, with the smallest piece of markup that shows it.

An issue without a type in its title, or without enough detail, gets the `needs details` label and a comment saying what to add. Edit the issue and both go away.

## Pull requests

Start the title with what kind of change it is, a colon and a space:

| Type | For | Example |
|---|---|---|
| `feat` | something new | `feat: warn when a table has no caption` |
| `fix` | something that doesn't work as documented | `fix: pad-x 13 suggests 12 or 16` |
| `docs` | the README, comments or messages only | `docs: explain the space scale` |
| `hotfix` | something broken in the latest release that can't wait for the next one | `hotfix: kerf build crashes on an empty file` |
| `chore` | tooling, CI and dependencies | `chore: test on Node 26` |

A scope is fine too: `feat(lsp): …`.

The description says what the change does and why, under **What and why** in the template: a sentence or two is enough, and link the issue if there is one.

A check labels the pull request from the title, and fails if the type or the description is missing, with a comment that explains what to add; edit the pull request and it runs again. Pull requests are squash-merged, so the title becomes the commit message on `main`, and the release notes are grouped by type.

Kerf releases at most once a day, so people aren't asked to update every few hours. Finished work goes out in the next release; `hotfix` is the exception, for a release that is broken.

By contributing you agree that your work is released under the MIT licence.

## Releases (maintainers)

1. Bump `version` in package.json on `main` and push. Within 20 hours of the last release the release workflow stops unless that commit's message starts with "Hotfix".
2. Tag that commit `v<version>` and push the tag.
3. Approve the `npm` deployment in the Actions run. The release workflow checks the tag is on `main` and matches package.json, runs typecheck, tests and build, and publishes with npm trusted publishing (no tokens).
