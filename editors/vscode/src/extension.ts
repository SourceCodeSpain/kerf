import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { commands, window, workspace, type ExtensionContext } from "vscode";
import { LanguageClient, TransportKind, type LanguageClientOptions, type ServerOptions } from "vscode-languageclient/node";

/**
 * Starts `kerf lsp` from the project's own @kerfcss/kerf, so the editor
 * reports exactly what that project's build does, with its version of Kerf.
 * Everything else (checks, completion, hover, fixes) is in the server.
 */

/** `kerf lsp` arrived in this version. */
const MIN_VERSION = [0, 5, 0];

/**
 * Language ids, VS Code's own and those of popular extensions. .phtml is
 * "php" in VS Code. Files whose language extension isn't installed are
 * matched by name (PATTERN).
 */
const LANGUAGES = [
  "html",
  "php",
  "blade",
  "twig",
  "nunjucks",
  "jinja",
  "jinja-html",
  "liquid",
  "erb",
  "ejs",
  "handlebars",
  "mustache",
  "vue",
  "svelte",
  "astro",
  "javascriptreact",
  "typescriptreact",
  // .js and .mjs: Kerf checks them when they use s= in JSX.
  "javascript",
  "css",
];

/** Template files by name, whatever language the editor gives them. */
const PATTERN = "**/*.{njk,jinja,jinja2,liquid,erb,ejs,hbs,handlebars,mustache,twig,blade.php}";

let client: LanguageClient | undefined;

/** The installed Kerf nearest above a config file: its CLI and version. */
function findKerf(configDir: string): { cli: string; version: string } | undefined {
  for (let d = configDir; ; d = dirname(d)) {
    const pkg = join(d, "node_modules", "@kerfcss", "kerf");
    const cli = join(pkg, "dist", "cli", "index.js");
    if (existsSync(cli)) {
      const version = (JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")) as { version: string }).version;
      return { cli, version };
    }
    if (dirname(d) === d) return undefined;
  }
}

const atLeast = (version: string, min: number[]) => {
  const v = version.split(/[.-]/).map(Number);
  for (let i = 0; i < min.length; i++) {
    if ((v[i] ?? 0) !== min[i]) return (v[i] ?? 0) > min[i]!;
  }
  return true;
};

async function start(context: ExtensionContext): Promise<void> {
  const configs = await workspace.findFiles("**/kerf.config.{js,mjs}", "**/node_modules/**", 20);
  if (!configs.length) return;
  const found = configs.map((c) => findKerf(dirname(c.fsPath))).find(Boolean);
  if (!found) {
    void window.showInformationMessage("Kerf: install @kerfcss/kerf in this project to see its checks as you type (npm i -D @kerfcss/kerf).");
    return;
  }
  if (!atLeast(found.version, MIN_VERSION)) {
    void window.showInformationMessage(
      `Kerf: this project has @kerfcss/kerf ${found.version}; checks as you type need ${MIN_VERSION.join(".")} or later (npm i -D @kerfcss/kerf@latest).`,
    );
    return;
  }

  const server: ServerOptions = {
    // Run with the editor's own Node, from the project's Kerf.
    run: { module: found.cli, args: ["lsp"], transport: TransportKind.stdio },
    debug: { module: found.cli, args: ["lsp"], transport: TransportKind.stdio },
  };
  const options: LanguageClientOptions = {
    documentSelector: [
      ...LANGUAGES.map((language) => ({ scheme: "file", language })),
      { scheme: "file", pattern: PATTERN },
    ],
    synchronize: {
      // A config edit, or a partial or stylesheet changed outside the editor.
      fileEvents: workspace.createFileSystemWatcher("**/{kerf.config.js,kerf.config.mjs,*.html,*.css}"),
    },
  };
  client = new LanguageClient("kerf", "Kerf", server, options);
  await client.start();
  context.subscriptions.push(client);
}

export async function activate(context: ExtensionContext): Promise<void> {
  context.subscriptions.push(
    commands.registerCommand("kerf.restart", async () => {
      await client?.stop();
      client = undefined;
      await start(context);
    }),
  );
  await start(context);
}

export async function deactivate(): Promise<void> {
  await client?.stop();
}
