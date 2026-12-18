/**
 * The part of live.js that runs while Studio is open: audits the page with
 * axe-core in the browser it's open in, sends the results to Studio, and
 * shows an element when Studio asks. It runs again after the page's DOM
 * changes (code adding content), and after a stylesheet swap.
 */

/** WCAG 2.0 to 2.2, A and AA, and axe's best practices. */
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa", "best-practice"];

export function agentScript(port: number): string {
  return `
  // Kerf Studio: audit this page with axe-core and send the results to Studio.
  const studio = "http://localhost:${port}";
  const studioOrigins = [studio, "http://127.0.0.1:${port}"];
  const ours = (n) => n.nodeType === 1 && (n.localName === "kerf-live-errors" || n.localName === "kerf-studio-mark" || n.hasAttribute?.("data-kerf-studio"));
  let running = false, again = false, timer, observer;

  // typeof run: an element with id="axe" is window.axe too.
  const loadAxe = () => typeof window.axe?.run === "function" ? Promise.resolve() : new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = studio + "/__kerf/axe.js";
    s.setAttribute("data-kerf-studio", "");
    s.onload = ok;
    s.onerror = () => fail(new Error("couldn't load axe-core from Kerf Studio (a Content-Security-Policy may block localhost:${port})"));
    document.head.append(s);
  });

  // An axe target: a selector, or a list going into iframes and shadow roots.
  const find = (target) => {
    let root = document, el = null;
    for (const part of target || []) {
      const selectors = Array.isArray(part) ? part : [part];
      for (const sel of selectors) {
        try { el = (root.shadowRoot || root).querySelector(sel); } catch { el = null; }
        if (!el) return null;
        root = el;
      }
      if (el && el.localName === "iframe") { try { root = el.contentDocument || root; } catch { return el; } }
    }
    return el;
  };

  // kerf-ignore on the element or any element it's in (Studio builds keep the attribute).
  const ignoredBy = (el) => {
    const out = [];
    for (let e = el && el.closest ? el.closest("[kerf-ignore]") : null; e; e = e.parentElement ? e.parentElement.closest("[kerf-ignore]") : null) {
      out.push(e.getAttribute("kerf-ignore"));
    }
    return out.length ? out : undefined;
  };

  const shape = (list) => list.map((r) => ({
    id: r.id, impact: r.impact, help: r.help, helpUrl: r.helpUrl, tags: r.tags,
    nodes: r.nodes.slice(0, 50).map((n) => {
      const el = find(n.target);
      const at = el && el.closest ? el.closest("[data-kerf-src]") : null;
      return {
        target: n.target,
        html: (n.html || "").slice(0, 400),
        summary: n.failureSummary,
        src: at ? at.getAttribute("data-kerf-src") : undefined,
        exact: !!at && at === el,
        ignore: ignoredBy(el),
      };
    }),
  }));

  // Symbols (→, ✗, ★) and single characters carry meaning and need contrast
  // like any text, but axe leaves them to a person by default: measure them.
  // (Colour emoji, which draw in their own colours, axe doesn't check at all.)
  let configured = false;
  const configure = () => {
    if (configured) return;
    configured = true;
    // Options given here replace the check's own (its thresholds too): add to them.
    const own = window.axe._audit?.checks?.["color-contrast"]?.options;
    if (!own) return;
    window.axe.configure({ checks: [{ id: "color-contrast", options: { ...own, ignoreUnicode: false, ignoreLength: true } }] });
  };

  // A selector for an element Kerf found itself, in the form axe gives.
  const pathTo = (el) => {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && e.parentElement; e = e.parentElement) {
      if (e.id && CSS.escape(e.id) === e.id) { parts.unshift("#" + e.id); return parts.join(" > "); }
      const same = [...e.parentElement.children].filter((c) => c.localName === e.localName);
      parts.unshift(same.length > 1 ? e.localName + ":nth-of-type(" + (same.indexOf(e) + 1) + ")" : e.localName);
    }
    return parts.join(" > ");
  };

  // Text spacing (WCAG 1.4.12): with the spacing some readers set for
  // themselves, no text may be cut off. axe doesn't try it: Kerf does, for a
  // moment, in the same task (nothing is drawn in between), and lists the
  // boxes that hide text with it that didn't without.
  const SPACING = "*:not(kerf-live-errors):not(kerf-studio-mark){line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}" +
    "p{margin-block-end:2em!important}";
  const textSpacing = () => {
    const clips = (v) => v === "hidden" || v === "clip";
    const boxes = [];
    for (const el of document.body ? document.body.querySelectorAll("*") : []) {
      if (boxes.length > 3000) break;
      if (ours(el) || el.closest("kerf-live-errors, kerf-studio-mark")) continue;
      const cs = getComputedStyle(el);
      if (!clips(cs.overflowX) && !clips(cs.overflowY)) continue;
      if (!(el.innerText || "").trim() || el.getClientRects().length === 0) continue;
      boxes.push({ el, x: clips(cs.overflowX), y: clips(cs.overflowY), before: [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight] });
    }
    if (!boxes.length) return [];
    const style = document.createElement("style");
    style.setAttribute("data-kerf-studio", "");
    style.textContent = SPACING;
    document.head.append(style);
    const nodes = [];
    try {
      for (const b of boxes) {
        // Already cut off without the spacing (truncate, clamp, visually hidden): not this.
        if ((b.x && b.before[0] > 1) || (b.y && b.before[1] > 1)) continue;
        const over = Math.max(b.x ? b.el.scrollWidth - b.el.clientWidth : 0, b.y ? b.el.scrollHeight - b.el.clientHeight : 0);
        if (over <= 1) continue;
        const at = b.el.closest("[data-kerf-src]");
        nodes.push({
          target: [pathTo(b.el)],
          html: b.el.outerHTML.slice(0, 400),
          summary: "With line height 1.5, letter spacing 0.12em, word spacing 0.16em and 2em after paragraphs, its text needs " + over +
            "px more than the box has, and the rest is cut off: let the box grow (min-height, not height), or scroll (overflow: auto).",
          src: at ? at.getAttribute("data-kerf-src") : undefined,
          exact: !!at && at === b.el,
        });
        if (nodes.length >= 50) break;
      }
    } finally {
      style.remove();
    }
    return nodes.length ? [{
      id: "kerf-text-spacing", impact: "serious", tags: ["wcag21aa", "wcag1412", "kerf"],
      help: "Text is cut off when the reader widens its spacing (WCAG 1.4.12)",
      helpUrl: "https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html",
      nodes,
    }] : [];
  };

  // axe counts heading levels by tag alone; headingoffset (HTML, Firefox so
  // far) changes them, and Kerf's own check counts it. Under one, axe's
  // heading-order would be wrong for every heading after one: on such a page
  // the order is Kerf's to check.
  const withOffsets = (list) => document.querySelector("[headingoffset], [headingreset]") ? list.filter((r) => r.id !== "heading-order") : list;

  const audit = async () => {
    if (running) { again = true; return; }
    running = true;
    try {
      await loadAxe();
      configure();
      if (document.fonts) await document.fonts.ready;
      const result = await window.axe.run(
        { include: [document], exclude: [["kerf-live-errors"], ["kerf-studio-mark"]] },
        { runOnly: { type: "tag", values: ${JSON.stringify(AXE_TAGS)} }, resultTypes: ["violations", "incomplete"] },
      );
      const files = [...new Set([...document.querySelectorAll("[data-kerf-src]")].map((e) => e.getAttribute("data-kerf-src").replace(/:\\d+$/, "")))];
      const report = {
        url: location.href, title: document.title, width: innerWidth, axe: window.axe.version,
        violations: [...shape(withOffsets(result.violations)), ...textSpacing()], incomplete: shape(withOffsets(result.incomplete)), files,
      };
      // text/plain: a simple request, with no preflight to another port.
      await fetch(studio + "/__kerf/report", { method: "POST", body: JSON.stringify(report), headers: { "Content-Type": "text/plain" }, keepalive: false });
      if (parent !== window) parent.postMessage({ kerf: "audited", url: location.href }, "*");
    } catch (e) {
      console.warn("Kerf Studio:", e);
      if (parent !== window) parent.postMessage({ kerf: "audit-failed", url: location.href, message: String(e && e.message || e) }, "*");
    } finally {
      running = false;
      if (again) { again = false; schedule(300); }
    }
  };

  const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(audit, ms); };

  // Content added by code (a CMS block, a component): audit again once it settles.
  const watch = () => {
    observer = new MutationObserver((records) => {
      const real = records.some((r) => !ours(r.target) && ![...r.addedNodes, ...r.removedNodes].every(ours) && !r.target.closest?.("kerf-studio-mark"));
      if (real) schedule(1500);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  };

  // Show an element Studio points at: scrolled into view and outlined.
  let mark;
  const show = (target) => {
    mark?.remove();
    const el = find(target);
    if (!el) return false;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const r = el.getBoundingClientRect();
    mark = document.createElement("kerf-studio-mark");
    const root = mark.attachShadow({ mode: "open" });
    root.innerHTML = '<style>:host{all:initial;position:fixed;z-index:2147483646;pointer-events:none;' +
      'outline:3px solid #e5484d;outline-offset:2px;box-shadow:0 0 0 9999px rgb(0 0 0/.25);border-radius:2px}</style>';
    Object.assign(mark.style, { left: r.left + "px", top: r.top + "px", width: Math.max(r.width, 4) + "px", height: Math.max(r.height, 4) + "px" });
    document.documentElement.append(mark);
    const clear = () => { mark?.remove(); mark = undefined; removeEventListener("scroll", clear); };
    setTimeout(() => addEventListener("scroll", clear, { once: true, passive: true }), 100);
    return true;
  };

  addEventListener("message", (e) => {
    if (!studioOrigins.includes(e.origin) || !e.data || typeof e.data !== "object") return;
    if (e.data.kerf === "show") {
      const found = show(e.data.target);
      e.source?.postMessage({ kerf: "shown", found }, e.origin);
    } else if (e.data.kerf === "audit") audit();
  });

  const start = () => { schedule(200); watch(); };
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
  window.__kerfStudioAudit = audit;
`;
}
