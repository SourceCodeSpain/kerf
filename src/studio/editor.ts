import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, delimiter, join } from "node:path";

/**
 * Open a file at a line in the person's editor: KERF_EDITOR if set, then the
 * editor whose terminal Studio was started in, then the first GUI editor on
 * the PATH. Terminal editors (vim, nano) are skipped: Studio has no terminal
 * to show them in.
 */

type Args = (file: string, line: number) => string[];

const VSCODE: Args = (f, l) => ["-g", `${f}:${l}`];
const JETBRAINS: Args = (f, l) => ["--line", String(l), f];
const COLON: Args = (f, l) => [`${f}:${l}`];

/** Editor commands Studio knows how to pass a line to. */
const EDITORS: Record<string, Args> = {
  code: VSCODE,
  "code-insiders": VSCODE,
  codium: VSCODE,
  cursor: VSCODE,
  windsurf: VSCODE,
  zed: COLON,
  subl: COLON,
  phpstorm: JETBRAINS,
  webstorm: JETBRAINS,
  idea: JETBRAINS,
  pycharm: JETBRAINS,
  rubymine: JETBRAINS,
  goland: JETBRAINS,
  rider: JETBRAINS,
  clion: JETBRAINS,
  fleet: JETBRAINS,
};

const TERMINAL = new Set(["vi", "vim", "nvim", "nano", "emacs", "micro", "helix", "hx", "ed", "joe", "kak"]);

/** The program on the PATH, or undefined. */
function which(command: string, env: NodeJS.ProcessEnv): string | undefined {
  const exts = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const full = join(dir, command + ext.toLowerCase());
      if (existsSync(full)) return full;
      const upper = join(dir, command + ext);
      if (existsSync(upper)) return upper;
    }
  }
  return undefined;
}

export interface EditorChoice {
  command: string;
  args: Args;
  name: string;
}

export function findEditor(env: NodeJS.ProcessEnv = process.env): EditorChoice | undefined {
  const pick = (command: string): EditorChoice | undefined => {
    const name = basename(command).replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
    if (TERMINAL.has(name)) return undefined;
    const full = existsSync(command) ? command : which(command, env);
    if (!full) return undefined;
    return { command: full, args: EDITORS[name] ?? COLON, name };
  };
  const explicit = env.KERF_EDITOR?.trim();
  if (explicit) return pick(explicit);
  // Started from VS Code's (or Cursor's) own terminal.
  if (env.TERM_PROGRAM === "vscode") {
    const ide = /cursor/i.test(env.VSCODE_GIT_ASKPASS_NODE ?? "") ? "cursor" : "code";
    const found = pick(ide);
    if (found) return found;
  }
  // Started from a JetBrains IDE's terminal.
  if (env.TERMINAL_EMULATOR === "JetBrains-JediTerm") {
    for (const c of ["phpstorm", "webstorm", "idea", "pycharm", "rubymine", "goland", "rider", "clion"]) {
      const found = pick(c);
      if (found) return found;
    }
  }
  for (const c of [env.VISUAL, env.EDITOR].filter((c): c is string => !!c?.trim())) {
    const found = pick(c.trim().split(/\s+/)[0]!);
    if (found) return found;
  }
  for (const c of Object.keys(EDITORS)) {
    const found = pick(c);
    if (found) return found;
  }
  return undefined;
}

/** Characters cmd.exe would act on: such a path isn't passed to a .cmd. */
const CMD_UNSAFE = /["%&|<>^!\r\n]/;

/** Open file:line. Returns the editor's name, or undefined when there is none to open it in. */
export function openInEditor(file: string, line: number, editor = findEditor()): string | undefined {
  if (!editor) return undefined;
  const args = editor.args(file, Math.max(1, Math.floor(line) || 1));
  // Windows can only start .cmd files (code.cmd) through cmd.exe.
  const shell = process.platform === "win32" && /\.(cmd|bat)$/i.test(editor.command);
  if (shell && args.some((a) => CMD_UNSAFE.test(a))) return undefined;
  const child = spawn(shell ? `"${editor.command}"` : editor.command, shell ? args.map((a) => `"${a}"`) : args, {
    detached: true,
    stdio: "ignore",
    shell,
    windowsHide: true,
  });
  child.on("error", () => {});
  child.unref();
  return editor.name;
}

/** Open a URL in the default browser. */
export function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", '""', url]] : ["xdg-open", [url]];
  try {
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // No browser to open: the address is printed.
  }
}
