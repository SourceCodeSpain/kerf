/**
 * import "@kerfcss/kerf/tabs" in a bundled app (Vite, webpack) instead of
 * loading kerf.js: wires up every s="tabs" on the page once it's parsed.
 */
import { enhanceTabs } from "./tabs.js";

export { enhanceTabs };

if (typeof document !== "undefined") {
  const run = () => enhanceTabs(document);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
}
