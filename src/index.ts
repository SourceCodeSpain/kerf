export { defineConfig, defineTheme, applyTheme, THEME_FORMAT } from "./config/index.js";
export type { KerfConfig, KerfUserConfig, KerfTheme, ShadowLayer, ShadowsConfig, ComponentDef, ComponentProps, RoleValue } from "./config/index.js";
export * from "./color/index.js";
export * from "./theme/index.js";
export * from "./check/index.js";
export * from "./diagnostics.js";
export {
  compile, buildSystem, compileHtml, buildCss, parseS, parseClasses, textScale, validateAtom,
  DEFAULT_COMPONENTS, DEFAULT_TEXT_STEPS, PROPS, SPACE_PROPS, WEIGHTS,
  formatOf,
  maskTemplate,
  TEMPLATE_EXTENSIONS,
  expandIncludes,
  isPartial,
  pointsAt,
} from "./compiler/index.js";
export type { CompileResult, SourceFile, System, Atom, Item, Usage, Format, Expanded, IncludeHost, Locate } from "./compiler/index.js";
export { KERF_VERSION, satisfies } from "./version.js";
