/**
 * Names HTML and ARIA accept, for the checks that catch a typo the browser
 * would silently ignore: a role, an aria-* attribute, an autocomplete token,
 * a lang tag.
 */

import { has } from "../util.js";

/**
 * Roles from WAI-ARIA 1.2, the 1.3 draft (comment, suggestion, mark,
 * sectionheader, sectionfooter...), Graphics ARIA and DPub ARIA.
 * https://www.w3.org/TR/wai-aria-1.3/#role_definitions
 */
export const ROLES: ReadonlySet<string> = new Set([
  "alert", "alertdialog", "application", "article", "banner", "blockquote", "button", "caption", "cell",
  "checkbox", "code", "columnheader", "combobox", "comment", "complementary", "contentinfo", "definition",
  "deletion", "dialog", "directory", "document", "emphasis", "feed", "figure", "form", "generic", "grid",
  "gridcell", "group", "heading", "image", "img", "insertion", "link", "list", "listbox", "listitem", "log",
  "main", "mark", "marquee", "math", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio",
  "meter", "navigation", "none", "note", "option", "paragraph", "presentation", "progressbar", "radio",
  "radiogroup", "region", "row", "rowgroup", "rowheader", "scrollbar", "search", "searchbox",
  "sectionfooter", "sectionheader", "separator", "slider", "spinbutton", "status", "strong", "subscript",
  "suggestion", "superscript", "switch", "tab", "table", "tablist", "tabpanel", "term", "textbox", "time",
  "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",
  "graphics-document", "graphics-object", "graphics-symbol",
  ...[
    "abstract", "acknowledgments", "afterword", "appendix", "backlink", "biblioentry", "bibliography",
    "biblioref", "chapter", "colophon", "conclusion", "cover", "credit", "credits", "dedication", "endnote",
    "endnotes", "epigraph", "epilogue", "errata", "example", "footnote", "foreword", "glossary", "glossref",
    "index", "introduction", "noteref", "notice", "pagebreak", "pagefooter", "pageheader", "pagelist", "part",
    "preface", "prologue", "pullquote", "qna", "subtitle", "tip", "toc",
  ].map((r) => `doc-${r}`),
]);

/** States and properties from WAI-ARIA 1.2 and the 1.3 draft. */
export const ARIA_ATTRS: ReadonlySet<string> = new Set(
  [
    "actions", "activedescendant", "atomic", "autocomplete", "braillelabel", "brailleroledescription", "busy",
    "checked", "colcount", "colindex", "colindextext", "colspan", "controls", "current", "describedby",
    "description", "details", "disabled", "dropeffect", "errormessage", "expanded", "flowto", "grabbed",
    "haspopup", "hidden", "invalid", "keyshortcuts", "label", "labelledby", "level", "live", "modal",
    "multiline", "multiselectable", "orientation", "owns", "placeholder", "posinset", "pressed", "readonly",
    "relevant", "required", "roledescription", "rowcount", "rowindex", "rowindextext", "rowspan", "selected",
    "setsize", "sort", "valuemax", "valuemin", "valuenow", "valuetext",
  ].map((a) => `aria-${a}`),
);

/** Roles a keyboard user has to be able to reach: on an element that isn't focusable, it needs tabindex. */
export const WIDGET_ROLES: ReadonlySet<string> = new Set([
  "button", "link", "checkbox", "switch", "slider", "spinbutton", "textbox", "searchbox", "combobox",
]);

/**
 * Elements whose role (generic, paragraph, code, emphasis...) can't have a
 * name: ARIA 1.2 prohibits aria-label on them, and screen readers often
 * skip it. https://www.w3.org/TR/wai-aria-1.2/#namefromprohibited
 */
export const UNNAMED_ELEMENTS: ReadonlySet<string> = new Set([
  "div", "span", "p", "b", "i", "u", "s", "small", "em", "strong", "code", "kbd", "samp", "var", "del", "ins",
  "sub", "sup", "mark", "q", "cite", "data", "bdi", "bdo", "caption", "pre", "abbr", "time",
]);

/** Field names for autocomplete (https://html.spec.whatwg.org/#autofill-field). */
const FIELDS = [
  "name", "honorific-prefix", "given-name", "additional-name", "family-name", "honorific-suffix", "nickname",
  "username", "new-password", "current-password", "one-time-code", "organization-title", "organization",
  "street-address", "address-line1", "address-line2", "address-line3", "address-level4", "address-level3",
  "address-level2", "address-level1", "country", "country-name", "postal-code", "cc-name", "cc-given-name",
  "cc-additional-name", "cc-family-name", "cc-number", "cc-exp", "cc-exp-month", "cc-exp-year", "cc-csc",
  "cc-type", "transaction-currency", "transaction-amount", "language", "bday", "bday-day", "bday-month",
  "bday-year", "sex", "url", "photo",
];
/** Field names that can follow home, work, mobile, fax or pager. */
const CONTACT_FIELDS = [
  "tel", "tel-country-code", "tel-national", "tel-area-code", "tel-local", "tel-local-prefix",
  "tel-local-suffix", "tel-extension", "email", "impp",
];
export const AUTOCOMPLETE_TOKENS: readonly string[] = [...FIELDS, ...CONTACT_FIELDS];

/**
 * Why an autocomplete value isn't one browsers understand, and the token it
 * probably meant; undefined when it's fine.
 * Grammar: [section-*] [shipping|billing] [home|work|mobile|fax|pager] field [webauthn], or on/off.
 */
export function badAutocomplete(value: string): { token: string } | undefined {
  const tokens = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return undefined;
  if (tokens.length === 1 && (tokens[0] === "on" || tokens[0] === "off")) return undefined;
  if (tokens.at(-1) === "webauthn") tokens.pop();
  const field = tokens.pop();
  if (!field) return { token: "webauthn" };
  let i = 0;
  if (tokens[i]?.startsWith("section-")) i++;
  if (tokens[i] === "shipping" || tokens[i] === "billing") i++;
  const contact = ["home", "work", "mobile", "fax", "pager"].includes(tokens[i] ?? "");
  if (contact) i++;
  if (i < tokens.length) return { token: tokens[i]! };
  if (contact ? CONTACT_FIELDS.includes(field) : AUTOCOMPLETE_TOKENS.includes(field)) return undefined;
  return { token: field };
}

/** Language names people write in lang= instead of the code. */
export const LANGUAGE_CODES: Readonly<Record<string, string>> = {
  english: "en", spanish: "es", espanol: "es", "español": "es", french: "fr", "français": "fr", german: "de",
  deutsch: "de", italian: "it", italiano: "it", portuguese: "pt", "português": "pt", dutch: "nl",
  nederlands: "nl", catalan: "ca", "català": "ca", basque: "eu", galician: "gl", polish: "pl", swedish: "sv",
  danish: "da", norwegian: "no", finnish: "fi", greek: "el", turkish: "tr", russian: "ru", ukrainian: "uk",
  arabic: "ar", hebrew: "he", hindi: "hi", chinese: "zh", japanese: "ja", korean: "ko", welsh: "cy",
  irish: "ga", czech: "cs", hungarian: "hu", romanian: "ro",
};

/**
 * Is this a well-formed language tag (BCP 47): "en", "en-GB", "zh-Hant-TW",
 * "x-klingon"? Returns the tag it probably meant when it isn't.
 */
export function badLang(value: string): { fix?: string } | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (/^(?:[a-z]{2,3}|[a-z]{5,8})(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?:-(?:[a-z\d]{5,8}|\d[a-z\d]{3}))*(?:-[a-wyz\d](?:-[a-z\d]{2,8})+)*(?:-x(?:-[a-z\d]{1,8})+)?$/i.test(v) && !/^[a-z]{5,8}$/i.test(v)) {
    return undefined;
  }
  if (/^(x|i)-[a-z\d-]+$/i.test(v)) return undefined;
  const lower = v.toLowerCase();
  if (has(LANGUAGE_CODES, lower)) return { fix: LANGUAGE_CODES[lower] };
  // en_GB, en-gb_x: underscores instead of hyphens.
  if (/_/.test(v)) {
    const fixed = v.replace(/_/g, "-");
    return badLang(fixed) ? {} : { fix: fixed };
  }
  return {};
}
