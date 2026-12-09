# Kerf for JetBrains IDEs

[Kerf](https://kerfcss.dev) checks your design system and accessibility when you build. This plugin shows the same checks as you type, in WebStorm, PhpStorm, PyCharm, IntelliJ IDEA Ultimate, RubyMine, GoLand, Rider and the other JetBrains IDEs with language server support (2025.2 or later).

- **Checks as you type**: off-scale values, WCAG contrast in light and dark mode, small tap targets, fields without labels, images without alt or size, and the rest of `kerf check`, underlined where they are.
- **Quick fixes** (Alt+Enter): `pad 13` → `pad 12` or `pad 16`, a typo to the word it meant, a text colour that fails contrast to the one that passes.
- **Completion in `s="…"`**: words, scale values, colour roles, component variants and breakpoints, from your own `kerf.config.js`.
- **CSS on hover**: what an item turns into, exactly as a build writes it.

Works in HTML, PHP, Blade, Edge, Twig, Nunjucks, Jinja, Liquid, ERB, EJS, Handlebars, Mustache, Vue, Svelte, Astro, JSX/TSX and your own `.css` files, in any project with a `kerf.config.js`.

Install it from [JetBrains Marketplace](https://plugins.jetbrains.com/plugin/37065-kerf), or search for **Kerf** in **Settings → Plugins → Marketplace**.

## Requirements

A project with `kerf.config.js` and `@kerfcss/kerf` 0.5.0 or later installed (and Node on your PATH):

```sh
npm install --save-dev @kerfcss/kerf
npx kerf init
```

Or, for a project without Node, the standalone `kerf` binary:

```sh
curl -fsSL https://kerfcss.dev/install.sh | sh        # Linux, macOS
irm https://kerfcss.dev/install.ps1 | iex             # Windows (PowerShell)
```

The plugin runs your project's own Kerf (`kerf lsp`), so the editor reports exactly what your build does. Without one in `node_modules`, it uses the `kerf` on your PATH or in `~/.kerf/bin`. After updating Kerf, run **Tools → Kerf: Restart**.

The free IntelliJ IDEA and PyCharm Community builds before the unified PyCharm, and Android Studio, have no language server support, so the plugin does not run there.

## Building

```sh
./gradlew buildPlugin     # build/distributions/kerf-jetbrains-<version>.zip
./gradlew verifyPlugin    # checks against current IDE releases
./gradlew runIde          # a sandboxed WebStorm with the plugin
```

Install the zip with **Settings → Plugins → ⚙ → Install Plugin from Disk**.

[Docs](https://kerfcss.dev/docs/tools/#editor) · [Source](https://github.com/SourceCodeSpain/kerf)
