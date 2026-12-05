#!/usr/bin/env node
import { run } from "./run.js";

const color = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

// In watch mode, Ctrl+C (or a process manager's SIGTERM) stops cleanly, so
// --live can take its script out of the pages; a second signal exits at once.
// Otherwise Node's default applies: exit straight away.
const stop = new AbortController();
const argv = process.argv.slice(2);
if (argv.includes("-w") || argv.includes("--watch") || argv.includes("--live")) {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (stop.signal.aborted) process.exit(signal === "SIGINT" ? 130 : 143);
      stop.abort();
    });
  }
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
