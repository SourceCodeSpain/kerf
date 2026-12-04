# Contributing

Thanks for helping with Kerf.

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
