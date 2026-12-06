// The rules every pull request and issue follows: a title that starts with its
// type, and a description. Used by pr-check.yml (the required check),
// pr-labels.yml (labels and the comment that explains a problem) and
// issues.yml (the same for issues).

const TYPES = {
  feat: { label: "enhancement", for: "something new" },
  fix: { label: "bug", for: "something that doesn't work as documented" },
  docs: { label: "documentation", for: "the README, comments or messages only" },
  hotfix: { label: "hotfix", for: "something broken in the latest release that can't wait for the next one" },
  chore: { label: "chore", for: "tooling, CI and dependencies" },
};
const MIN_DESCRIPTION = 40;

/** The type at the start of a title, or undefined. */
function typeOf(title) {
  const m = /^(\w+)(\([\w./-]+\))?!?: \S/.exec(title ?? "");
  return m && m[1] in TYPES ? m[1] : undefined;
}

/** The text someone wrote under "What and why" (or anywhere, without the template's heading). */
function description(body) {
  const text = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\r/g, "");
  const section = /^##\s*What and why\s*$([\s\S]*?)(?=^##\s|$(?![\s\S]))/im.exec(text);
  return (section ? section[1] : text.replace(/^#+ .*$|^\s*- \[[ x]\] .*$/gim, "")).trim();
}

/** What's wrong with a pull request, in plain words: an empty list when nothing is. */
function problems(pr) {
  const out = [];
  if (!typeOf(pr.title)) {
    out.push(`The title "${pr.title}" needs to start with what kind of change it is, then a colon and a space: for example \`fix: pad-x 13 suggests 12 or 16\`.`);
  }
  if (description(pr.body).replace(/\s+/g, " ").length < MIN_DESCRIPTION) {
    out.push(`The description needs to say what this changes and why, under **What and why**: a sentence or two is enough, and link the issue if there is one.`);
  }
  return out;
}

const TABLE = ["| Type | For |", "|---|---|", ...Object.entries(TYPES).map(([t, v]) => `| \`${t}\` | ${v.for} |`)].join("\n");

/** The text someone wrote in an issue: without the form's headings and empty answers. */
function issueText(body) {
  return (body ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^###? .*$/gm, "")
    .replace(/^_No response_$/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** What's wrong with an issue: an empty list when nothing is. */
function issueProblems(issue) {
  const out = [];
  if (!typeOf(issue.title)) {
    out.push(`The title "${issue.title}" needs to start with what kind of issue it is, then a colon and a space: for example \`fix: pad-x 13 suggests only 12\`.`);
  }
  if (issueText(issue.body).length < MIN_DESCRIPTION) {
    out.push("The description needs more detail: what happened and what you expected, or what you're trying to do. A few sentences and a piece of markup are usually enough.");
  }
  return out;
}

/** The comment that explains the problems. */
function explain(list, contributing, what = "pull request") {
  return [
    `Thanks for the ${what}! Before it can be ${what === "issue" ? "looked at" : "merged"}:`,
    "",
    ...list.map((p) => `- ${p}`),
    "",
    "The types for the title:",
    "",
    TABLE,
    "",
    `Edit the ${what} and ${what === "issue" ? "it's checked" : "the check runs"} again; this comment goes away once everything passes. More in [CONTRIBUTING.md](${contributing}).`,
  ].join("\n");
}

module.exports = { TYPES, typeOf, description, problems, issueText, issueProblems, explain };
