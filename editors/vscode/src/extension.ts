import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { commands, window, workspace, type ExtensionContext } from "vscode";
import { LanguageClient, TransportKind, type LanguageClientOptions, type ServerOptions } from "vscode-languageclient/node";

/**
 * Starts `kerf lsp` from the project's own @kerfcss/kerf, so the editor
 * reports exactly what that project's build does, with its version of Kerf.
 * Without one (no Node in the project), the standalone kerf binary on PATH
 * or in ~/.kerf/bin. Everything else (checks, completion, hover, fixes) is
 * in the server.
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
  "edge",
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
const PATTERN = "**/*.{njk,jinja,jinja2,liquid,erb,ejs,hbs,handlebars,mustache,twig,blade.php,edge}";

let client: LanguageClient | undefined;

type Found = { cli: string; version: string } | { binary: string; version: string };

/** The standalone binary (install.sh, install.ps1): on PATH, or where they put it. */
function findBinary(): Found | undefined {
  const name = process.platform === "win32" ? "kerf.exe" : "kerf";
  const dirs = [...(process.env.PATH ?? "").split(delimiter), join(process.env.KERF_INSTALL ?? join(homedir(), ".kerf"), "bin")];
  for (const dir of dirs) {
    const binary = dir && join(dir, name);
    if (!binary || !existsSync(binary)) continue;
    try {
      const version = execFileSync(binary, ["--version"], { encoding: "utf8", timeout: 10_000 }).trim();
      // Anything that answers with a version: the binary, or a global npm install.
      if (/^\d+\.\d+\.\d+/.test(version)) return { binary, version };
    } catch {
      // Not runnable: try the next.
    }
  }
  return undefined;
}

/** The installed Kerf nearest above a config file: its CLI and version. */
function findKerf(configDir: string): Found | undefined {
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
  const found = configs.map((c) => findKerf(dirname(c.fsPath))).find(Boolean) ?? findBinary();
  if (!found) {
    void window.showInformationMessage(
      "Kerf: install Kerf to see its checks as you type: npm i -D @kerfcss/kerf in this project, or without Node, from kerfcss.dev/docs/#install.",
    );
    return;
  }
  if (!atLeast(found.version, MIN_VERSION)) {
    void window.showInformationMessage(
      `Kerf: this project has @kerfcss/kerf ${found.version}; checks as you type need ${MIN_VERSION.join(".")} or later (npm i -D @kerfcss/kerf@latest).`,
    );
    return;
  }

  const server: ServerOptions =
    "cli" in found
      ? {
          // Run with the editor's own Node, from the project's Kerf.
          run: { module: found.cli, args: ["lsp"], transport: TransportKind.stdio },
          debug: { module: found.cli, args: ["lsp"], transport: TransportKind.stdio },
        }
      : {
          run: { command: found.binary, args: ["lsp"], transport: TransportKind.stdio },
          debug: { command: found.binary, args: ["lsp"], transport: TransportKind.stdio },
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
