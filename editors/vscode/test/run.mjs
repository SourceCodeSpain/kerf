// Opens a real VS Code on a fixture project with this extension, and reports what it saw.
import { runTests } from "@vscode/test-electron";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ext = resolve(import.meta.dirname, "..");
const kerf = resolve(ext, "../..");
const root = await mkdtemp(join(tmpdir(), "kerf-vscode-"));
await writeFile(join(root, "kerf.config.js"), "export default { brand: { hue: 250 } };\n");
await mkdir(join(root, "src"));
await writeFile(join(root, "src/index.html"), `<!doctype html>\n<html lang="en">\n<main s="stack 16 pad 13">ok</main>\n</html>\n`);
// The project's Kerf: this checkout's build. Or, with KERF_BINARY=<path to
// a standalone kerf>, no node_modules: the extension finds the binary where
// install.sh puts it.
const env = {};
if (process.env.KERF_BINARY) {
  const install = join(root, ".kerf-install");
  await mkdir(join(install, "bin"), { recursive: true });
  await symlink(resolve(process.env.KERF_BINARY), join(install, "bin", process.platform === "win32" ? "kerf.exe" : "kerf"));
  env.KERF_INSTALL = install;
} else {
  const pkg = join(root, "node_modules/@kerfcss/kerf");
  await mkdir(pkg, { recursive: true });
  const meta = JSON.parse(await readFile(join(kerf, "package.json"), "utf8"));
  await writeFile(join(pkg, "package.json"), JSON.stringify({ ...meta, version: process.env.KERF_VERSION ?? meta.version }));
  await symlink(join(kerf, "dist"), join(pkg, "dist"));
}

const out = join(root, "result.json");
process.env.KERF_TEST_OUT = out;
await runTests({
  extensionDevelopmentPath: ext,
  extensionTestsPath: join(ext, "test/suite.cjs"),
  launchArgs: [root, "--disable-extensions", "--disable-gpu", "--skip-welcome", "--skip-release-notes", "--disable-workspace-trust"],
  extensionTestsEnv: { KERF_TEST_OUT: out, ...env },
});
const r = JSON.parse(await readFile(out, "utf8"));
const checks = [
  ["extension active", r.extension?.active === true],
  ["pad 13 underlined", r.diagnostics?.length === 1 && r.diagnostics[0].text === "pad 13" && r.diagnostics[0].source === "kerf"],
  ["quick fixes offered", r.actions?.includes("Change to pad 12") && r.actions?.includes("Change to pad 16")],
  ["fix applied and cleared", r.afterFix?.line.includes("pad 16") && r.afterFix?.diagnostics === 0],
  ["completion offers the space scale", ["0", "16", "64"].every((v) => r.completion?.includes(v))],
  ["hover shows the CSS", r.hover?.includes(".k-stack-16 {")],
];
for (const [name, ok] of checks) console.log(`${ok ? "✓" : "✗"} ${name}`);
if (r.error) console.log(r.error);
process.exitCode = checks.every(([, ok]) => ok) && !r.error ? 0 : 1;
