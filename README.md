# Kerf

[![npm](https://img.shields.io/npm/v/@kerfcss/kerf)](https://www.npmjs.com/package/@kerfcss/kerf) [![licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

**A CSS framework that enforces your design system and accessibility when you build.** The build fails on off-scale values, low contrast and missing labels, tells you the fix, and ships only the CSS your pages use.

[Website](https://kerfcss.dev) · [Try it in your browser](https://kerfcss.dev/play/) · [Docs](https://kerfcss.dev/docs/) · [Every check](https://kerfcss.dev/docs/checks/) · [Coming from Tailwind](https://kerfcss.dev/docs/tailwind/)

You describe the system once: a brand hue, a spacing scale, a type scale, colour roles and a few components. In markup you write `s="…"` with words from it; Kerf rewrites that to classes and writes a stylesheet with exactly what your pages use.

```html
<main s="max 1024 pad 24 stack 16 md:grid 3">
  <a href="/start" s="button primary">Start</a>
  <p s="text-muted">No account needed.</p>
</main>
```

It checks the work as it goes, with the file, the line and a fix:

```
✗ src/index.html:2  pad 13 — not in space scale → nearest: 12 or 16
✗ src/index.html:4  fg:text on bg:accent — contrast 2.2:1, needs 4.5:1 → try on-accent
```

- **Your scale:** spacing, type and colours that aren't in your system.
- **Contrast:** WCAG contrast against the background each element actually sits on, in light and dark mode.
- **Tap targets:** buttons and other controls below 44px, the WCAG 2.5.5 (AAA) size. AA (2.5.8) asks for 24px: set `rules.tapTarget: 24` to check that instead.
- **Names and labels:** form fields without labels, images without alt, links and buttons with no name, `<iframe>`s without a title.
- **ARIA and the keyboard:** misspelled roles and `aria-*` attributes, controls inside `aria-hidden`, `role="button"` the keyboard can't reach, `tabindex` above 0, `outline: none` with no focus ring.
- **The page:** missing `lang` or `<title>`, blocked zoom, duplicate ids, sound that plays on its own, `<meta http-equiv="refresh">` timers.
- **The markup:** end tags that close nothing, elements left open, `<div/>`, duplicate attributes and a missing doctype: what the browser repairs its own way.
- **Warnings** for skipped heading levels, vague link text, videos without captions, small links packed too close together, and more.

[The full list is on the website.](https://kerfcss.dev/docs/checks/) It works with plain HTML, PHP, WordPress, Vite, Next.js, Astro, Vue, React and Svelte, and in VS Code and JetBrains IDEs as you type.

A check that's new in a release reports a warning first, saying when it becomes an error, so an update never fails a build that passed the day before. When 0.12 added its ARIA checks, a misspelt role printed:

```
! src/index.html:6  role="buton" isn't a role: the browser ignores it (an error from 0.13) → try role="button"
```

When a check is wrong about an element, or the markup isn't yours to change (a third-party embed), `kerf-ignore` turns that check off for the element and what's in it. It has to name the check and say why, and `kerf check` and Studio list every one:

```html
<div kerf-ignore="contrast: the client's brand red, approved in March">…</div>
```

## Start

```sh
npm install --save-dev @kerfcss/kerf
npx kerf init
npx kerf build          # src/ → dist/, with dist/kerf.css
npx kerf build --watch
npx kerf build --live   # --watch, and open pages update as you save
npx kerf studio         # build --live, and every page audited in your browser
npx kerf check --json   # diagnostics as JSON, for CI and AI agents
```

### Without Node

For PHP, Laravel, WordPress, Django, Rails or plain HTML projects without Node, install the standalone `kerf` binary. It has the same commands, and `kerf lsp` for editors:

```sh
curl -fsSL https://kerfcss.dev/install.sh | sh        # Linux, macOS
irm https://kerfcss.dev/install.ps1 | iex             # Windows (PowerShell)
kerf init
kerf build --live
```

Or `brew install sourcecodespain/kerf/kerf` ([tap](https://github.com/SourceCodeSpain/homebrew-kerf)), or with Scoop: `scoop bucket add kerf https://github.com/SourceCodeSpain/scoop-kerf` then `scoop install kerf/kerf`.

The install script puts it in `~/.kerf/bin`, which the script adds to your PATH; run it again to update. For a version: `curl -fsSL https://kerfcss.dev/install.sh | KERF_VERSION=0.8.0 sh`; or download the archives from [GitHub releases](https://github.com/SourceCodeSpain/kerf/releases) (with `SHA256SUMS`). Binaries: Linux x64 and arm64 (glibc, and musl for Alpine, which needs `apk add libstdc++ libgcc`), macOS Apple Silicon and Intel, Windows x64. The Vite, Next.js and PostCSS plugins need the npm package.

With `--live`, pages served by your own server (PHP, Laravel, a static server) connect to Kerf on `localhost:35729` (`--port` to change it): when only CSS changed (your `.css` or the config) the stylesheets are swapped without a reload, when the markup changed (`s=` included) the page reloads, and a failed build shows its errors in the page. The script tag is only added while `--live` runs, and removed when you stop it. Vite and Next.js have their own hot reload.

### Kerf Studio

`kerf studio` builds like `kerf build --live` and opens a page in your browser that lists every page of the site with its problems. The build's checks are joined by [axe-core](https://github.com/dequelabs/axe-core), which audits each page in the browser it's open in: what JavaScript adds, content from a CMS, and real contrast over images. Each problem names the file and line it came from, even inside layouts and partials, and opens it in your editor (VS Code, Cursor, JetBrains IDEs, Zed, Sublime Text; or set `KERF_EDITOR`); "Show in the page" outlines the element in a preview at phone, tablet or desktop width. Pages served by your own server (PHP, Laravel, WordPress) work too: `kerf studio --url http://localhost:8000`. Nothing extra to install: axe-core comes with Kerf, in the npm package and the standalone binary, and runs in your own browser.

`kerf init` also writes an `AGENTS.md`, so AI coding agents write `s=` and run the checks.

In VS Code, the [Kerf extension](https://marketplace.visualstudio.com/items?itemName=kerfcss.kerf), and in WebStorm, PhpStorm and the other JetBrains IDEs, the [Kerf plugin](https://plugins.jetbrains.com/plugin/37065-kerf), show the checks as you type, complete `s=` words from your config, show the CSS on hover and fix problems in one click. Other editors can use `kerf lsp`, a standard language server.

With Vite:

```js
// vite.config.js
import kerf from "@kerfcss/kerf/vite";
export default { plugins: [kerf()] };
```

With Next.js (Turbopack or webpack), run `npx kerf init` in the app, then:

```js
// next.config.mjs
import withKerf from "@kerfcss/kerf/next";
export default withKerf({ /* your Next config */ });
```

```css
/* app/globals.css */
@kerf;
```

`s=` works in server and client components (`.jsx` and `.tsx`, and `.js` or `.mjs` files that use `s=` in JSX; other JavaScript is left alone), errors stop the build and show in the dev overlay, and `kerf-env.d.ts` (from `kerf init`) types the `s` attribute in TSX. With Vite and TypeScript, `kerf init` writes `src/kerf-env.d.ts` the same way; elsewhere, add `/// <reference types="@kerfcss/kerf/jsx" />` to a `.d.ts` file. webpack without Next can use `@kerfcss/kerf/loader` as a `pre` loader, and other tools that run PostCSS `@kerfcss/kerf/postcss` with the same `@kerf;` (it reports CSS problems only: run `npx kerf check` for the markup). From JavaScript, `compile()` from `@kerfcss/kerf` compiles and checks strings ([API](https://kerfcss.dev/docs/tools/#api)).

With Astro:

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import kerf from "@kerfcss/kerf/astro";
export default defineConfig({ integrations: [kerf()] });
```

`s=` compiles in `.astro` components and in the React, Vue and Svelte components under `src/`, errors stop `astro build` and show in the dev overlay, and the stylesheet is added to every page. In the Vite plugin itself, `include: ["src"]` limits the check on start to those folders.

Your own CSS can use the same scales (`var(--k-space-16)`, `var(--k-text-lg)`, `var(--k-text-muted)`), and `.css` files in your project are checked: off-scale spacing, font sizes and raw colours are warnings, with the variable to use.

`menu` turns a list of links into a panel a button opens on phones and a row from a breakpoint up, with the browser's `popover` and no JavaScript. `tabs` is a row of buttons with a panel for each: the build checks its shape, and `kerf.js` (written next to `kerf.css`, or `import "@kerfcss/kerf/tabs"` in a bundled app) adds the roles, ids and arrow keys screen readers expect. Without JavaScript, every panel shows. Buttons that open dialogs and popovers with `command` and `popovertarget` are checked too: a typo or the wrong kind of target is a build error.

`hover:` changes a colour, `round` or `shadow` on hover and keyboard focus (`s="card hover:shadow 2"`), and its contrast is checked too. Changes ease in over 0.15s, and not at all for people who ask for reduced motion.

`prose` styles everything inside it, for content from Markdown or a CMS that can't carry `s=`: headings on your text scale, spacing on your space scale, quotes, lists, code and tables.

Status messages come in four colours, each tinted for light and dark mode and checked for contrast: `alert danger`, `alert success`, `alert warning` and `alert info` for messages, `badge success` and the rest for labels, and `text-success` and the like for text. Their colours only reach the stylesheet when something uses them.

`<dialog>` gets a panel and a dimmed backdrop; a dialog with no name is an error, and one with no close button a warning. Disabled buttons (`disabled` or `aria-disabled="true"`) look disabled, and `disabled` on a link, where it does nothing, is an error.

Images get a shape with `ratio 16:9`, fill it with `cover` or `contain`, and round with `round` (the brand radius) or `round full`.

Plain HTML pages can share layouts and partials: `<kerf-layout src="_layouts/base.html">` wraps a page, `<kerf-include src="_partials/footer.html">` drops one in, and links to the current page get `aria-current="page"`.

Works in HTML, PHP, Blade, Edge (AdonisJS), Twig, Nunjucks, Jinja, Liquid, ERB, EJS, Handlebars, Mustache, Vue, Svelte, Astro and JSX/TSX (and `.js` or `.mjs` files that use `s=` in JSX). Node 20 or later.

## Documentation

https://kerfcss.dev/docs/

## Follow

Kerf is on [Facebook](https://www.facebook.com/kerfcss) and [LinkedIn](https://www.linkedin.com/showcase/kerfcss). Every release, and what changed in it, is in the [changelog](https://kerfcss.dev/docs/changelog/).
