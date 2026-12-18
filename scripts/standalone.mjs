// Builds the standalone kerf binary (no Node needed) with Bun, and packs it
// with the licence: kerf-<target>.tar.gz, or .zip for Windows.
//
//   node scripts/standalone.mjs                  this machine's target
//   node scripts/standalone.mjs linux-x64 linux-arm64
//
// Targets: linux-x64, linux-arm64, linux-x64-musl, linux-arm64-musl,
// darwin-x64, darwin-arm64, windows-x64. Needs bun on PATH. macOS binaries
// are signed (ad hoc) when built on macOS, which Apple Silicon requires.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { arch, platform } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const out = join(root, "standalone");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const host = `${platform() === "win32" ? "windows" : platform()}-${arch()}`;
const targets = process.argv.slice(2).length ? process.argv.slice(2) : [host];

// No shell: it would strip the quotes from the version passed to --define.
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: "inherit" });

for (const target of targets) {
  const windows = target.startsWith("windows");
  const dir = join(out, target);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const bin = windows ? "kerf.exe" : "kerf";
  run("bun", [
    "build", "--compile", "--minify",
    `--target=bun-${target}`,
    `--define`, `__KERF_STANDALONE__=${JSON.stringify(version)}`,
    `--define`, `__KERF_VERSION__=${JSON.stringify(version)}`,
    "src/cli/standalone.ts",
    "--outfile", join(dir, bin),
  ]);
  if (target.startsWith("darwin") && platform() === "darwin") run("codesign", ["--force", "--sign", "-", join(dir, bin)]);
  copyFileSync(join(root, "LICENSE"), join(dir, "LICENSE"));
  // axe-core, built in for Kerf Studio, is MPL-2.0: its licence goes with it.
  copyFileSync(join(root, "node_modules", "axe-core", "LICENSE"), join(dir, "axe-core-LICENSE.txt"));
  const archive = join(out, `kerf-${target}${windows ? ".zip" : ".tar.gz"}`);
  rmSync(archive, { force: true });
  // Windows' own tar writes zip with -a; elsewhere zip does.
  const files = [bin, "LICENSE", "axe-core-LICENSE.txt"];
  if (!windows) run("tar", ["-czf", archive, ...files], dir);
  else if (platform() === "win32") run("tar", ["-a", "-cf", archive, ...files], dir);
  else run("zip", ["-q", archive, ...files], dir);
  console.log(`✓ ${archive}`);
}
