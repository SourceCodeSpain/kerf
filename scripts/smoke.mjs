// Runs a kerf binary the way someone without Node would: init, build, check,
// --version, the language server and --live, in an empty temporary folder.
//
//   node scripts/smoke.mjs standalone/linux-x64/kerf
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const kerf = resolve(process.argv[2]);
const expected = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).version;
const cwd = mkdtempSync(join(tmpdir(), "kerf-smoke-"));
const fail = (what, detail = "") => {
  console.error(`✗ ${what}\n${detail}`);
  process.exit(1);
};
const kerfSync = (...args) => spawnSync(kerf, args, { cwd, encoding: "utf8" });
const step = (what, ok, detail) => (ok ? console.log(`✓ ${what}`) : fail(what, detail));

try {
  let r = kerfSync("--version");
  step(`--version is ${expected}`, r.stdout.trim() === expected, r.stdout + r.stderr);

  r = kerfSync("init");
  step("init", r.status === 0 && existsSync(join(cwd, "kerf.config.mjs")), r.stdout + r.stderr);
  step("AGENTS.md says kerf, not npx kerf", !readFileSync(join(cwd, "AGENTS.md"), "utf8").includes("npx"));

  // The config imports "@kerfcss/kerf" and there's no node_modules: the binary provides it.
  r = kerfSync("build");
  step("build", r.status === 0 && existsSync(join(cwd, "dist", "kerf.css")), r.stdout + r.stderr);

  writeFileSync(join(cwd, "src", "bad.html"), `<p s="pad 13">x</p>\n`);
  r = kerfSync("check", "--json");
  step("check finds pad 13", r.status === 1 && JSON.parse(r.stdout).diagnostics[0]?.message.includes("pad 13"), r.stdout + r.stderr);

  // The language server reports the same error for an open buffer.
  await new Promise((done) => {
    const p = spawn(kerf, ["lsp", "--stdio"], { cwd });
    const send = (m) => {
      const body = JSON.stringify({ jsonrpc: "2.0", ...m });
      p.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    };
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => (p.kill(), fail("lsp reports pad 13", "no diagnostics in 15s")), 15_000);
    p.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const end = buffer.indexOf("\r\n\r\n");
        if (end < 0) return;
        const length = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, end).toString())[1]);
        if (buffer.length < end + 4 + length) return;
        const m = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString());
        buffer = buffer.subarray(end + 4 + length);
        if (m.method === "textDocument/publishDiagnostics" && m.params.diagnostics.some((d) => d.message.includes("pad 14"))) {
          clearTimeout(timer);
          p.kill();
          step("lsp reports pad 14", true);
          done();
        }
      }
    });
    const uri = pathToFileURL(join(cwd, "src", "bad.html")).href;
    send({ id: 1, method: "initialize", params: { processId: null, rootUri: pathToFileURL(cwd).href, capabilities: {} } });
    send({ method: "initialized", params: {} });
    send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId: "html", version: 1, text: `<p s="pad 14">x</p>\n` } } });
  });

  // --live: the script is in the pages while it runs, and gone after Ctrl+C.
  // Windows has no Ctrl+C for a child process, so only the first half there.
  writeFileSync(join(cwd, "src", "bad.html"), `<p s="pad 16">x</p>\n`);
  await new Promise((done) => {
    const p = spawn(kerf, ["build", "--live", "--port", "0"], { cwd });
    let log = "";
    p.stdout.on("data", (d) => (log += d));
    p.stderr.on("data", (d) => (log += d));
    const timer = setTimeout(() => (p.kill("SIGKILL"), fail("--live", log)), 15_000);
    const page = () => readFileSync(join(cwd, "dist", "index.html"), "utf8");
    const poll = setInterval(() => {
      if (!/✓/.test(log)) return;
      clearInterval(poll);
      step("--live adds the script", page().includes("/__kerf/live.js"), log);
      if (process.platform === "win32") {
        clearTimeout(timer);
        p.on("exit", () => done());
        return p.kill();
      }
      p.on("exit", () => {
        clearTimeout(timer);
        step("Ctrl+C removes it", !page().includes("/__kerf/live.js"), log);
        done();
      });
      p.kill("SIGINT");
    }, 50);
  });
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 10 });
}
