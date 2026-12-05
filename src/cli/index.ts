#!/usr/bin/env node
import { run } from "./run.js";

const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

// In watch mode, Ctrl+C stops cleanly (a second one exits at once).
// Otherwise Node's default applies: exit straight away.
const stop = new AbortController();
const argv = process.argv.slice(2);
if (argv.includes("-w") || argv.includes("--watch") || argv.includes("--live")) {
  process.on("SIGINT", () => {
    if (stop.signal.aborted) process.exit(130);
    stop.abort();
  });
}

run(process.argv.slice(2), {
  cwd: process.cwd(),
  out: (t) => process.stdout.write(t + "\n"),
  err: (t) => process.stderr.write(t + "\n"),
  color,
  signal: stop.signal,
}).then(
  (code) => {
    process.exitCode = code;
    // An editor may hold an IPC channel open as well as stdin: once the
    // language server is told to exit, go.
    if (argv[0] === "lsp") process.exit(code);
  },
  (e) => {
    process.stderr.write(`kerf: unexpected error\n${e instanceof Error ? e.stack : String(e)}\n`);
    process.exitCode = 2;
  },
);
