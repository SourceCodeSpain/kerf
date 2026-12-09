import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * axe-core (Deque Systems, MPL-2.0), the checks Studio runs in the page.
 * Kerf ships its axe.min.js unchanged: in the npm package as
 * dist/studio/axe.min.js with its licence next to it, and in the standalone
 * binary built in (see cli/standalone.ts).
 */
declare global {
  // Set by the standalone binary, which has no files beside it.
  var __kerfAxe: string | undefined;
}

let cached: string | undefined;

export function axeSource(): string {
  if (cached) return cached;
  if (globalThis.__kerfAxe) return (cached = globalThis.__kerfAxe);
  // From dist/<chunk>.js or dist/cli/index.js: walk up to the package's dist/studio.
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    const file = join(dir, "studio", "axe.min.js");
    if (existsSync(file)) return (cached = readFileSync(file, "utf8"));
    dir = dirname(dir);
  }
  // Running from the source (tests): the devDependency.
  try {
    return (cached = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8"));
  } catch {
    throw new Error("axe-core is missing from this Kerf install: reinstall @kerfcss/kerf");
  }
}

/** The version in the file's first line: "/*! axe v4.14.1". */
export function axeVersion(): string | undefined {
  return /axe v([\d.]+)/.exec(axeSource().slice(0, 100))?.[1];
}
