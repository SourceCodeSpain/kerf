import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import { TEMPLATE_EXTENSIONS } from "../src/index.js";
import { JS_EXTENSIONS } from "../src/compiler/formats.js";

/** The language VS Code gives these extensions: built in, or from the language's own extension (Vue, Svelte, Astro). */
const VSCODE_LANGUAGE: Record<string, string> = {
  ".html": "html",
  ".htm": "html",
  ".php": "php",
  ".phtml": "php",
  ".hbs": "handlebars",
  ".handlebars": "handlebars",
  ".jsx": "javascriptreact",
  ".tsx": "typescriptreact",
  ".js": "javascript",
  ".mjs": "javascript",
  ".vue": "vue",
  ".svelte": "svelte",
  ".astro": "astro",
};

describe("VS Code extension", () => {
  test("every file Kerf compiles is sent to the language server, by language or by name", async () => {
    const src = await readFile(new URL("../editors/vscode/src/extension.ts", import.meta.url), "utf8");
    const languages = JSON.parse(/const LANGUAGES = (\[[^\]]*\])/.exec(src)![1]!.replace(/\/\/.*$/gm, "").replace(/,\s*\]/, "]")) as string[];
    const pattern = /const PATTERN = "\*\*\/\*\.\{([^}]+)\}"/.exec(src)![1]!.split(",").map((e) => `.${e}`);
    for (const lang of ["jinja", "jinja-html", "mustache", "javascript"]) expect(languages).toContain(lang);
    for (const ext of [...TEMPLATE_EXTENSIONS, ...JS_EXTENSIONS, ".css"]) {
      const covered = (VSCODE_LANGUAGE[ext] && languages.includes(VSCODE_LANGUAGE[ext]!)) || pattern.includes(ext) || (ext === ".css" && languages.includes("css"));
      expect(covered, ext).toBe(true);
    }
  });
});
