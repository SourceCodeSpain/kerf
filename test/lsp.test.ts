import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { buildSystem, type KerfConfig } from "../src/index.js";
import { locate } from "../src/lsp/fixes.js";
import { listen, writer, type Message } from "../src/lsp/rpc.js";
import { Server, serve } from "../src/lsp/server.js";
import { completionsAt, groups, hoverAt, rulesFor, sValueAt } from "../src/lsp/words.js";

const config: KerfConfig = { brand: { hue: 250 } };
const sys = buildSystem(config).system!;

/** Text with a | marking the cursor: the text without it, and the offset. */
const at = (marked: string) => ({ text: marked.replace("|", ""), offset: marked.indexOf("|") });
const labels = (marked: string) => {
  const { text, offset } = at(marked);
  const s = sValueAt(text, offset)!;
  return completionsAt(s.value, offset - s.start, sys).items.map((c) => c.label);
};

describe("finding s=", () => {
  test("inside the value, in any quotes, in markup and JSX", () => {
    for (const m of [`<div s="pad |16">`, `<div s='row 8 |'>`, `<Card s="card|" />`, `<div\n  class="x"\n  s="|">`]) {
      const { text, offset } = at(m);
      expect(sValueAt(text, offset), m).toBeDefined();
    }
  });

  test("not outside it, in another attribute, or in template code", () => {
    for (const m of [`<div s="pad 16">|`, `<div class="pad |16">`, `<div xs="|">`, `<div s="{{ |x }}">`]) {
      const { text, offset } = at(m);
      expect(sValueAt(text, offset), m).toBeUndefined();
    }
  });
});

describe("completion", () => {
  test("a new word: components, words, roles, prefixes", () => {
    const all = labels(`<div s="|">`);
    expect(all).toEqual(expect.arrayContaining(["button", "card", "pad", "stack", "prose", "lg", "bold", "text-muted", "bg-accent", "border-border", "md:", "hover:"]));
  });

  test("after a prop, only its values", () => {
    expect(labels(`<div s="pad |">`)).toEqual(sys.space.map(String));
    expect(labels(`<div s="max |">`)).toEqual(sys.widths.map(String));
    expect(labels(`<div s="align |">`)).toEqual(["start", "center", "end", "stretch", "baseline"]);
    expect(labels(`<div s="shadow |">`)).toEqual(["1", "2", "3"]);
    expect(labels(`<div s="md:gap 1|">`)).toEqual(sys.space.map(String));
  });

  test("once the value is there, words again", () => {
    expect(labels(`<div s="pad 16 |">`)).toContain("stack");
  });

  test("a component's variants come first", () => {
    expect(labels(`<a s="button |">`)[0]).toBe("primary");
    expect(labels(`<a s="button primary |">`)).not.toContain("primary");
  });

  test("after a breakpoint, no colours or components; after hover:, only colours, round and shadow", () => {
    const md = labels(`<div s="md:|">`);
    expect(md).toEqual(expect.arrayContaining(["md:row", "md:pad", "md:hide", "md:lg"]));
    expect(md.some((l) => /bg-|button|prose|menu/.test(l))).toBe(false);
    const hover = labels(`<div s="hover:|">`);
    expect(hover).toEqual(expect.arrayContaining(["hover:bg-surface-raised", "hover:text", "hover:round", "hover:shadow"]));
    expect(hover).not.toContain("hover:pad");
  });

  test("colours carry their hex for a swatch, and replace the whole typed word", () => {
    const { text, offset } = at(`<div s="pad 16 bg-acc|">`);
    const s = sValueAt(text, offset)!;
    const r = completionsAt(s.value, offset - s.start, sys);
    expect(s.value.slice(r.from)).toBe("bg-acc");
    expect(r.items.find((c) => c.label === "bg-accent")?.colour).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("hover", () => {
  test("groups items as the compiler does", () => {
    expect(groups("button primary pad 16 md:row 24 round full text-muted", sys).map((g) => g.map((t) => t.text).join(" "))).toEqual([
      "button primary",
      "pad 16",
      "md:row 24",
      "round full",
      "text-muted",
    ]);
  });

  test("shows the CSS a build writes for the item under the cursor", () => {
    const h = hoverAt("stack 16 pad 24", 13, config, sys)!;
    expect(h.contents).toContain(".k-pad-24 {");
    expect(h.contents).not.toContain("k-stack");
    expect([h.start, h.end]).toEqual([9, 15]);
    expect(hoverAt("md:pad 32", 1, config, sys)!.contents).toMatch(/@media \(min-width: [\d.]+em\) \{\n  \.k-md-pad-32 \{/);
  });

  test("colour roles show their light and dark values; problems show the message", () => {
    expect(hoverAt("bg-accent", 2, config, sys)!.contents).toMatch(/`accent`: light #[0-9a-f]{6}, dark #[0-9a-f]{6}/);
    expect(hoverAt("pad 13", 1, config, sys)!.contents).toBe("**pad 13 — not in space scale** → nearest: 12 or 16");
  });

  test("rulesFor keeps only the rules for those classes", () => {
    const css = `.k-a { x: 1; }\n.k-ab { x: 2; }\n@media (min-width: 40em) {\n  .k-a, .k-c { x: 3; }\n  .k-b { x: 4; }\n}`;
    expect(rulesFor(css, ["k-a"])).toBe(`.k-a { x: 1; }\n@media (min-width: 40em) {\n  .k-a, .k-c { x: 3; }\n}`);
  });
});

describe("locating a diagnostic on its line", () => {
  test("underlines the item, and offers each nearest value", () => {
    const line = `  <p s="stack 8 pad 13">x</p>`;
    const r = locate(line, { message: "pad 13 — not in space scale", suggestion: "nearest: 12 or 16" });
    expect(line.slice(r.start, r.end)).toBe("pad 13");
    expect(r.fixes.map((f) => [f.title, line.slice(0, f.start) + f.text + line.slice(f.end)])).toEqual([
      ["Change to pad 12", `  <p s="stack 8 pad 12">x</p>`],
      ["Change to pad 16", `  <p s="stack 8 pad 16">x</p>`],
    ]);
  });

  test("typos, breakpoints and keyword values", () => {
    const typo = `<div s="pdd 16 md:roww 24">`;
    const a = locate(typo, { message: `unknown "md:roww"`, suggestion: "md:row" });
    expect([typo.slice(a.start, a.end), a.fixes.map((f) => f.text)]).toEqual(["md:roww", ["md:row"]]);
    const bp = `<div s="mdd:row 8">`;
    const c = locate(bp, { message: `unknown breakpoint "mdd" (sm, md, lg, xl)`, suggestion: "md:row" });
    expect([bp.slice(c.start, c.end), c.fixes.map((f) => f.text)]).toEqual(["mdd:row", ["md:row"]]);
    const kw = `<div s="row 8 align top">`;
    const b = locate(kw, { message: `align "top" — not a value`, suggestion: "start" });
    expect([kw.slice(b.start, b.end), b.fixes.map((f) => f.text)]).toEqual(["align top", ["align start"]]);
  });

  test("attribute fixes: a wrong id, tabindex, zoom and autocomplete", () => {
    const apply = (line: string, message: string, suggestion: string) => {
      const r = locate(line, { message, suggestion });
      return [line.slice(r.start, r.end), r.fixes.map((f) => line.slice(0, f.start) + f.text + line.slice(f.end))];
    };
    expect(apply(`<label for="emial">Email</label>`, `for="emial" — no element has id="emial"`, `for="email"`)).toEqual([`for="emial"`, [`<label for="email">Email</label>`]]);
    expect(apply(`<button tabindex="2">Save</button>`, `tabindex="2" moves it ahead of everything else in keyboard order`, `tabindex="0", and move it in the page to change the order`)).toEqual([
      `tabindex="2"`,
      [`<button tabindex="0">Save</button>`],
    ]);
    expect(
      apply(`<meta name="viewport" content="width=device-width, user-scalable=no">`, "user-scalable=no stops people zooming in to read", `content="width=device-width"`),
    ).toEqual([`content="width=device-width, user-scalable=no"`, [`<meta name="viewport" content="width=device-width">`]]);
    expect(apply(`<label>Email <input type="email"></label>`, `<input type="email"> has no autocomplete: browsers can't fill it in`, `autocomplete="email"`)).toEqual([
      `<input type="email">`,
      [`<label>Email <input autocomplete="email" type="email"></label>`],
    ]);
    // A suggestion with a placeholder in it isn't a fix.
    expect(locate(`<img src="a.png">`, { message: "<img> has no alt", suggestion: `alt="what it shows", or alt="" if it's decoration` }).fixes).toEqual([]);
  });

  test("gap with stack: one fix drops the gap and moves its value to the stack", () => {
    const line = `<div s="pad 8 stack 16 md:grid 3 gap 24">`;
    const r = locate(line, { message: "gap 24 with stack 16 — stack already sets the gap", suggestion: "stack 24" });
    expect(line.slice(r.start, r.end)).toBe("gap 24");
    expect(r.fixes.map((f) => [f.title, line.slice(0, f.start) + f.text + line.slice(f.end)])).toEqual([
      ["Change to stack 24", `<div s="pad 8 stack 24 md:grid 3">`],
    ]);
    const bp = `<div s="md:row 8 md:gap 16">`;
    const b = locate(bp, { message: "md:gap 16 with md:row 8 — row already sets the gap", suggestion: "md:row 16" });
    expect(bp.slice(0, b.fixes[0]!.start) + b.fixes[0]!.text + bp.slice(b.fixes[0]!.end)).toBe(`<div s="md:row 16">`);
  });

  const apply = (line: string, f: { start: number; end: number; text: string }) => line.slice(0, f.start) + f.text + line.slice(f.end);

  test("contrast: swaps the text colour written on the element, or adds one", () => {
    const line = `<div s="bg-accent text-muted pad 16">`;
    const r = locate(line, { message: "fg:text-muted on bg:accent — contrast 1.3:1, needs 4.5:1", suggestion: "on-accent" });
    expect([line.slice(r.start, r.end), r.fixes.map((f) => f.title)]).toEqual(["text-muted", ["Change to on-accent"]]);
    const inherited = `<div s="bg-accent pad 16 "><p>x</p></div>`;
    const a = locate(inherited, { message: "fg:text on bg:accent — contrast 2.2:1, needs 4.5:1", suggestion: "fg:on-accent" });
    expect([a.fixes[0]!.title, apply(inherited, a.fixes[0]!)]).toEqual(["Add on-accent", `<div s="bg-accent pad 16 on-accent "><p>x</p></div>`]);
    const hover = `<a href="/" s="card hover:bg-accent">x</a>`;
    const h = locate(hover, { message: "hover: fg:text-link on bg:accent — contrast 1.3:1, needs 4.5:1", suggestion: "hover:on-accent" });
    expect(apply(hover, h.fixes[0]!)).toBe(`<a href="/" s="card hover:bg-accent hover:on-accent">x</a>`);
    // Two s= on the line: which element would take it isn't known, so no fix.
    expect(locate(`<div s="bg-accent"><p s="pad 8">x</p></div>`, { message: "fg:text on bg:accent — x", suggestion: "fg:on-accent" }).fixes).toEqual([]);
  });

  test("otherwise the s= value, or the line's text, with no fix", () => {
    const l1 = `<img s="round" src="a.png">`;
    const r1 = locate(l1, { message: "<img> has no alt", suggestion: `alt="what it shows"` });
    expect([l1.slice(r1.start, r1.end), r1.fixes]).toEqual(["round", []]);
    const l2 = `   <html>`;
    const r2 = locate(l2, { message: "<html> has no lang" });
    expect(l2.slice(r2.start, r2.end)).toBe("<html>");
  });
});

describe("transport", () => {
  test("reads messages split across chunks, with multi-byte text", () => {
    const input = new PassThrough();
    const got: Message[] = [];
    listen(input, (m) => got.push(m));
    const body = JSON.stringify({ jsonrpc: "2.0", method: "x", params: { s: "café — ✓" } });
    const frame = Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    input.write(frame.subarray(0, 10));
    input.write(Buffer.concat([frame.subarray(10), frame]));
    expect(got.map((m) => (m.params as { s: string }).s)).toEqual(["café — ✓", "café — ✓"]);
  });

  test("serve answers over streams and stops on exit", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const out: Message[] = [];
    listen(output, (m) => out.push(m));
    const done = serve(input, output);
    const send = writer(input);
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    send({ jsonrpc: "2.0", id: 2, method: "shutdown" });
    send({ jsonrpc: "2.0", method: "exit" });
    expect(await done).toBe(0);
    expect(out[0]).toMatchObject({ id: 1, result: { capabilities: { hoverProvider: true } } });
  });
});

describe("server", () => {
  let root: string;
  let sent: Message[];
  let server: Server;
  const uri = (p: string) => pathToFileURL(join(root, p)).href;
  const diagnosticsFor = (u: string) => sent.filter((m) => m.method === "textDocument/publishDiagnostics" && (m.params as { uri: string }).uri === u).at(-1)?.params as
    | { diagnostics: Array<{ range: { start: { line: number; character: number } }; message: string; code: string; data?: { fixes: string[] } }> }
    | undefined;
  const request = async (method: string, params: unknown) => {
    const id = sent.length + 1000;
    await server.handle({ jsonrpc: "2.0", id, method, params });
    return sent.find((m) => m.id === id)?.result as any;
  };
  const published = (u: string) => sent.filter((m) => m.method === "textDocument/publishDiagnostics" && (m.params as { uri: string }).uri === u).length;
  /**
   * Diagnostics are published after a short pause, so typing isn't checked on every key. With a uri, waits
   * (up to 10s) for that file's next diagnostics: a slow runner can take longer than the pause to check a site.
   */
  const settle = async (u?: string) => {
    if (!u) return new Promise((r) => setTimeout(r, 400));
    const before = published(u);
    for (let waited = 0; published(u) === before && waited < 10_000; waited += 25) await new Promise((r) => setTimeout(r, 25));
  };

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "kerf-lsp-")));
    await writeFile(join(root, "kerf.config.js"), `export default { brand: { hue: 250 } };\n`);
    await mkdir(join(root, "src/_partials"), { recursive: true });
    await writeFile(join(root, "src/index.html"), `<!doctype html>\n<html lang="en">\n<main s="stack 16">ok</main>\n</html>\n`);
    sent = [];
    server = new Server((m) => sent.push(m));
    await server.handle({ jsonrpc: "2.0", id: 0, method: "initialize", params: { rootUri: pathToFileURL(root).href } });
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  test("checks unsaved text as you type, with ranges and quick fixes", async () => {
    const text = `<!doctype html>\n<html lang="en">\n<main s="stack 16 pad 13">ok</main>\n</html>\n`;
    await server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: uri("src/index.html"), text } } });
    await settle(uri("src/index.html"));
    const d = diagnosticsFor(uri("src/index.html"))!.diagnostics;
    expect(d).toEqual([
      expect.objectContaining({
        code: "syntax",
        message: "pad 13 — not in space scale → nearest: 12 or 16",
        range: { start: { line: 2, character: 18 }, end: { line: 2, character: 24 } },
        data: { fixes: [expect.objectContaining({ text: "pad 12" }), expect.objectContaining({ text: "pad 16" })] },
      }),
    ]);
    const actions = await request("textDocument/codeAction", { textDocument: { uri: uri("src/index.html") }, context: { diagnostics: d } });
    expect(actions.map((a: { title: string }) => a.title)).toEqual(["Change to pad 12", "Change to pad 16"]);
    expect(actions[0].edit.changes[uri("src/index.html")][0]).toEqual({ range: { start: { line: 2, character: 18 }, end: { line: 2, character: 24 } }, newText: "pad 12" });

    // Fixed: the diagnostics are cleared.
    await server.handle({
      jsonrpc: "2.0",
      method: "textDocument/didChange",
      params: { textDocument: { uri: uri("src/index.html") }, contentChanges: [{ text: text.replace("pad 13", "pad 12") }] },
    });
    await settle(uri("src/index.html"));
    expect(diagnosticsFor(uri("src/index.html"))!.diagnostics).toEqual([]);
  });

  test("a partial is checked through the pages that include it", async () => {
    await writeFile(join(root, "src/index.html"), `<!doctype html>\n<html lang="en">\n<kerf-include src="_partials/a.html"></kerf-include>\n</html>\n`);
    await writeFile(join(root, "src/_partials/a.html"), `<p>x</p>\n`);
    await server.handle({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: { textDocument: { uri: uri("src/_partials/a.html"), text: `<p>x</p>\n<p s="pdd 4">y</p>\n` } },
    });
    await settle(uri("src/_partials/a.html"));
    expect(diagnosticsFor(uri("src/_partials/a.html"))!.diagnostics.map((x) => [x.range.start.line, x.message])).toEqual([[1, `unknown "pdd" → try pad`]]);
  });

  test("files outside the input folder (a Vite app's components) are checked on their own", async () => {
    await mkdir(join(root, "app"));
    await server.handle({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: { textDocument: { uri: uri("app/Card.jsx"), text: `export const Card = () => <div s="card pad 13" />;\n` } },
    });
    await settle(uri("app/Card.jsx"));
    expect(diagnosticsFor(uri("app/Card.jsx"))!.diagnostics.map((x) => x.message)).toEqual(["pad 13 — not in space scale → nearest: 12 or 16"]);
  });

  test(".js files are checked when they use s= in JSX", async () => {
    await mkdir(join(root, "app"));
    const open = async (p: string, text: string) => {
      await server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: uri(p), text } } });
      await settle();
      return diagnosticsFor(uri(p))?.diagnostics.map((x) => x.message);
    };
    expect(await open("app/page.js", `export default () => <div s="pad 13" />;\n`)).toEqual(["pad 13 — not in space scale → nearest: 12 or 16"]);
    expect(await open("app/util.js", `export const html = '<div s="pad 13">';\n`)).toBeUndefined();
    await writeFile(join(root, "src/widget.mjs"), "");
    expect(await open("src/widget.mjs", `export const W = () => <p s="pdd 4">x</p>;\n`)).toEqual([`unknown "pdd" → try pad`]);
  });

  test("a broken config is reported on the config file", async () => {
    await writeFile(join(root, "kerf.config.js"), `export default { brand: {} };\n`);
    await server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: uri("src/index.html"), text: "<p>x</p>" } } });
    await settle(uri("kerf.config.js"));
    expect(diagnosticsFor(uri("kerf.config.js"))!.diagnostics[0]!.message).toContain("brand.hue must be a number");
  });

  test("completion and hover inside s=", async () => {
    const text = `<main s="stack 16 pad ">x</main>`;
    await server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: uri("src/index.html"), text } } });
    const c = await request("textDocument/completion", { textDocument: { uri: uri("src/index.html") }, position: { line: 0, character: 22 } });
    expect(c.items.map((i: { label: string }) => i.label)).toEqual(sys.space.map(String));
    const h = await request("textDocument/hover", { textDocument: { uri: uri("src/index.html") }, position: { line: 0, character: 11 } });
    expect(h.contents.value).toContain(".k-stack-16 {");
    expect(h.range).toEqual({ start: { line: 0, character: 9 }, end: { line: 0, character: 17 } });
    expect(await request("textDocument/hover", { textDocument: { uri: uri("src/index.html") }, position: { line: 0, character: 26 } })).toBeNull();
  });
});

describe("compiler suggestion", () => {
  test("fg-<role> suggests the role alone", async () => {
    const { compile } = await import("../src/index.js");
    const r = compile(config, [{ path: "a.html", source: `<p s="fg-text-muted">x</p>` }]);
    expect(r.diagnostics.map((d) => [d.message, d.suggestion])).toEqual([[`unknown "fg-text-muted"`, "text-muted"]]);
  });
});

describe("parallax with an amount", () => {
  test("is one item, offers amounts, and says what the number is", () => {
    expect(groups("cover parallax 12 round", sys).map((g) => g.map((t) => t.text).join(" "))).toEqual(["cover", "parallax 12", "round"]);
    const r = completionsAt("cover parallax ", 15, sys);
    expect(r.items.map((c) => c.label)).toEqual(expect.arrayContaining(["8", "12", "16"]));
  });
});

