import { enhanceTabs } from "./tabs.js";

/**
 * kerf.js: what Kerf's words need in the browser, which HTML can't do on
 * its own. Today that's tabs. `kerf build` writes it next to kerf.css when a
 * page uses them; load it with <script src="/kerf.js" defer></script>.
 */
export const KERF_JS = `/* kerf.js: tabs (https://kerfcss.dev/docs/interactive/#tabs) */
(function () {
  var enhanceTabs = ${enhanceTabs.toString()};
  var run = function () { enhanceTabs(document); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();
`;
