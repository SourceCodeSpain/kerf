// Runs inside VS Code: open a page, then ask VS Code what the extension provides.
const vscode = require("vscode");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

exports.run = async function run() {
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const out = {};
  try {
    const ext = vscode.extensions.all.find((e) => e.id.toLowerCase().endsWith(".kerf"));
    out.extension = ext && { id: ext.id, active: ext.isActive };
    const doc = await vscode.workspace.openTextDocument(join(root, "src/index.html"));
    const editor = await vscode.window.showTextDocument(doc);
    for (let i = 0; i < 100 && !vscode.languages.getDiagnostics(doc.uri).length; i++) await wait(100);
    out.diagnostics = vscode.languages.getDiagnostics(doc.uri).map((d) => ({ text: doc.getText(d.range), message: d.message, source: d.source }));

    const d = vscode.languages.getDiagnostics(doc.uri)[0];
    const actions = await vscode.commands.executeCommand("vscode.executeCodeActionProvider", doc.uri, d.range);
    out.actions = actions.map((a) => a.title);
    await vscode.workspace.applyEdit(actions.find((a) => a.title === "Change to pad 16").edit);
    for (let i = 0; i < 50 && vscode.languages.getDiagnostics(doc.uri).length; i++) await wait(100);
    out.afterFix = { line: doc.lineAt(2).text, diagnostics: vscode.languages.getDiagnostics(doc.uri).length };

    // Type a new word and ask for completions at the end of "pad ".
    const line = doc.lineAt(2).text;
    const at = line.indexOf('">');
    await editor.edit((e) => e.insert(new vscode.Position(2, at), " gap "));
    const list = await vscode.commands.executeCommand("vscode.executeCompletionItemProvider", doc.uri, new vscode.Position(2, at + 5));
    out.completion = list.items.filter((i) => i.detail || /^\d+$/.test(typeof i.label === "string" ? i.label : i.label.label)).map((i) => (typeof i.label === "string" ? i.label : i.label.label)).slice(0, 12);

    const hovers = await vscode.commands.executeCommand("vscode.executeHoverProvider", doc.uri, new vscode.Position(2, line.indexOf("stack") + 1));
    out.hover = hovers.flatMap((h) => h.contents.map((c) => c.value ?? String(c))).join("\n");
  } catch (e) {
    out.error = String(e && e.stack || e);
  }
  writeFileSync(process.env.KERF_TEST_OUT, JSON.stringify(out, null, 2));
};
