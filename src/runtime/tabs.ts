/**
 * Tabs, in the browser. Each element with the k-tabs class (s="tabs") holds
 * a row of buttons first, then a panel for each. This wires them up the way
 * screen readers expect (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/):
 * roles, ids, aria-controls and aria-labelledby, aria-selected, one tab in
 * the Tab order, arrow keys (mirrored right to left), Home and End.
 *
 * The page's address can pick a tab: #yearly opens the tab whose panel has
 * id="yearly" and brings it into view, and picking a tab whose panel has an
 * id of its own writes that id into the address, so it can be shared. Without this script the buttons stay hidden and every panel
 * shows, so nothing is lost.
 *
 * This function is written out on its own into kerf.js (with toString), so
 * it uses nothing from outside itself.
 */
export function enhanceTabs(doc: Document): void {
  let count = 0;
  const wire = (root: HTMLElement) => {
    if (root.hasAttribute("data-k-tabs")) return;
    const kids = Array.from(root.children) as HTMLElement[];
    const list = kids[0];
    if (!list) return;
    const tabs = Array.from(list.children).filter((e): e is HTMLButtonElement => e.tagName === "BUTTON");
    const panels = kids.slice(1);
    if (!tabs.length || tabs.length !== panels.length) return;
    root.setAttribute("data-k-tabs", "");
    const base = root.id || `k-tabs-${++count}`;

    const own = panels.map((p) => !!p.id);

    const select = (i: number, focus: boolean) => {
      tabs.forEach((t, j) => {
        const on = i === j;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        panels[j]!.hidden = !on;
      });
      if (focus) tabs[i]!.focus();
    };

    const pick = (i: number, focus: boolean) => {
      select(i, focus);
      if (own[i]) doc.defaultView?.history.replaceState(doc.defaultView.history.state, "", `#${panels[i]!.id}`);
    };

    tabs.forEach((t, i) => {
      const p = panels[i]!;
      if (!t.id) t.id = `${base}-tab-${i + 1}`;
      if (!p.id) p.id = `${base}-panel-${i + 1}`;
      t.type = "button";
      t.setAttribute("role", "tab");
      t.setAttribute("aria-controls", p.id);
      p.setAttribute("role", "tabpanel");
      p.setAttribute("aria-labelledby", t.id);
      if (!p.hasAttribute("tabindex")) p.tabIndex = 0;
      t.addEventListener("click", () => pick(i, false));
    });
    list.setAttribute("role", "tablist");

    list.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(doc.activeElement as HTMLButtonElement);
      if (i < 0) return;
      const rtl = getComputedStyle(list).direction === "rtl";
      const n = tabs.length;
      const to =
        e.key === "ArrowRight" ? (i + (rtl ? n - 1 : 1)) % n
        : e.key === "ArrowLeft" ? (i + (rtl ? 1 : n - 1)) % n
        : e.key === "Home" ? 0
        : e.key === "End" ? n - 1
        : -1;
      if (to < 0) return;
      e.preventDefault();
      pick(to, true);
    });

    const fromAddress = () => panels.findIndex((p) => p.id && `#${p.id}` === doc.location.hash);
    const written = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
    const first = fromAddress();
    select(first >= 0 ? first : Math.max(0, written), false);
    doc.defaultView?.addEventListener("hashchange", () => {
      const i = fromAddress();
      if (i < 0) return;
      select(i, false);
      // The browser could not go to it while it was hidden.
      panels[i]!.scrollIntoView();
    });
  };
  doc.querySelectorAll<HTMLElement>(".k-tabs").forEach(wire);
}
