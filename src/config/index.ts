/** Shape of kerf.config.js. See docs/BRIEF.md "Config". */

export type RoleValue = string | { light: string; dark: string };

/**
 * What a component sets. The same vocabulary as `s=` utilities, so a recipe
 * reads like the markup it replaces: { "pad-y": 12, text: "sm", bg: "accent" }.
 */
export interface ComponentProps {
  /** At least the viewport's height. */
  screen?: boolean;
  /** Centre the content both ways. */
  center?: boolean;
  /** Limit line length to a readable 65 characters. */
  measure?: boolean;
  /** Scroll sideways inside the element instead of widening the page. */
  scroll?: boolean;
  /** At most this wide (a value from `widths`), centred in the parent. */
  max?: number;
  pad?: number;
  "pad-x"?: number;
  "pad-y"?: number;
  /** Padding on the top only. */
  "pad-t"?: number;
  /** Padding on the bottom only. */
  "pad-b"?: number;
  gap?: number;
  /** Space between columns only. */
  "gap-x"?: number;
  /** Space between wrapped lines only. */
  "gap-y"?: number;
  stack?: number;
  row?: number;
  /** Offsets of a positioned element, from the space scale. */
  top?: number;
  bottom?: number;
  start?: number;
  end?: number;
  /** Room kept above what the page scrolls to, for a sticky header. */
  "scroll-pad-t"?: number;
  /** Positioned in place, so absolute children sit inside it. */
  relative?: boolean;
  /** Placed over the nearest relative parent. */
  absolute?: boolean;
  /** This tall (a value from `widths`). */
  height?: number;
  /** Long lines wrap instead of scrolling. */
  wrap?: boolean;
  /** Equal grid columns, 1 to 12. */
  grid?: number;
  /** Columns this item spans in a grid. */
  span?: number;
  /** Take the free space in a row (flex-grow). */
  grow?: boolean;
  /** Keep its size when a row is short of space (flex-shrink: 0). */
  "no-shrink"?: boolean;
  /** Cross-axis alignment of the children. */
  align?: "start" | "center" | "end" | "stretch" | "baseline";
  /** Main-axis distribution of the children. */
  justify?: "start" | "center" | "end" | "between";
  /** A text step name, e.g. "sm". */
  text?: string;
  weight?: "normal" | "medium" | "semibold" | "bold";
  /** Italic text. */
  italic?: boolean;
  /** Capital letters. */
  uppercase?: boolean;
  /** Text alignment, following the reading direction: start, center or end. */
  "text-align"?: "start" | "center" | "end";
  /** One line, cut off with an ellipsis. */
  truncate?: boolean;
  /** At most this many lines (1 to 10), cut off with an ellipsis. */
  clamp?: number;
  /** Colour role for text. */
  fg?: string;
  /** Colour role for the background. */
  bg?: string;
  /** Colour role for a 1px border. */
  border?: string;
  /** Colour role for a 1px top border. */
  "border-t"?: string;
  /** Colour role for a 1px bottom border. */
  "border-b"?: string;
  /** Colour role for a 2px rule on the start side (left in English): quotes, callouts. */
  "border-s"?: string;
  /** Stay in view while scrolling (position: sticky). */
  sticky?: boolean;
  /** The monospace font. */
  mono?: boolean;
  /** No underline, for links that stand on their own (not links in a sentence). */
  "no-underline"?: boolean;
  /** A fixed shape, width:height, e.g. "16:9". */
  ratio?: string;
  /** Fill the shape (`ratio`) with the image or video, cropping it. */
  cover?: boolean;
  /** Fit the image or video inside the shape (`ratio`). */
  contain?: boolean;
  /** Rounded corners: true for the brand radius, "full" for a circle or pill. */
  round?: true | "brand" | "full";
  /** A shadow, 1 (a hint of lift) to 3 (a panel floating over the page). */
  shadow?: 1 | 2 | 3;
  /** Back to the element's own display. */
  show?: boolean;
  /** Hidden (display: none). */
  hide?: boolean;
  /** Use the brand radius (the same as `round: true`). */
  radius?: boolean;
  /** Width and height, from the space scale (icons, avatars, number badges). */
  size?: number;
  /** A share of the parent's width. */
  width?: "quarter" | "third" | "half" | "two-thirds" | "three-quarters" | "full";
  /** Grid columns: shares, auto or widths joined by ":", e.g. "3:2". */
  cols?: string;
  /** As many columns as fit, each at least this wide (a value from `widths`). */
  fit?: number;
  /** This item's own cross-axis alignment. */
  self?: "start" | "center" | "end" | "stretch";
  /** First or last in its row, stack or grid. */
  order?: "first" | "last";
  /** Content past the edges is cut off (rounded frames). */
  clip?: boolean;
  /** Scrolls up and down inside itself. */
  "scroll-y"?: boolean;
  /** Text on one line. */
  nowrap?: boolean;
  /** Lines of about the same length, as headings have. */
  balance?: boolean;
  /** No last line of one lonely word, as paragraphs and list items have. */
  pretty?: boolean;
  /** Figures of equal width, for numbers that change or line up. */
  tabular?: boolean;
  /** Struck through. */
  strike?: boolean;
  /** One of your own fonts, by its name under `fonts`. */
  font?: string;
  /** Colour role for an SVG shape's fill. */
  fill?: string;
  /** Colour role for an SVG shape's outline. */
  stroke?: string;
  /** Rises on hover and keyboard focus, with a deeper shadow. */
  lift?: boolean;
}

/** One file of a font: where it's served, and which weights, styles and widths it holds. */
export interface FontFile {
  /** The URL the file is served at, e.g. "/fonts/archivo.woff2". Or give `file`. */
  src?: string;
  /**
   * The font file itself, for fonts that come with a theme:
   * `new URL("./fonts/fraunces.woff2", import.meta.url)`, or an absolute path.
   * `kerf build` copies it next to the stylesheet (kerf-fonts/), and Vite,
   * Next.js and PostCSS bundle it like any file a stylesheet points at.
   */
  file?: string | URL;
  /** "400", or a range for a variable font: "400 800". */
  weight?: string | number;
  style?: "normal" | "italic";
  /** A variable font's widths, e.g. "100% 125%". */
  stretch?: string;
  /** The characters the file covers, for subsets (CSS unicode-range). */
  unicodeRange?: string;
  /**
   * swap (the default): the fallback shows at once and the font swaps in.
   * optional: the font is used only if it's ready in time, so nothing ever
   * moves (for a preloaded font where even a resized fallback would shift).
   */
  display?: "swap" | "optional";
}

/**
 * A font of your own. Kerf writes its @font-face rules and, with `fallback`,
 * a local font resized to the same metrics, so text takes the same room
 * before the file arrives as after (no layout shift when it swaps in).
 */
export interface FontDef {
  /** The family name, e.g. "Archivo". */
  family: string;
  files?: FontFile[];
  /** What's used until the file arrives, and if it never does. */
  generic?: "sans-serif" | "serif" | "monospace";
  fallback?: {
    /** Local fonts to resize, first found wins, e.g. ["Arial", "Liberation Sans"]. */
    local: string[];
    /**
     * How much to scale the local font so its letters take the same width
     * as yours, in %, measured against the first local font.
     */
    sizeAdjust?: number;
    /**
     * Your font's ascent, descent and line gap, in % of the font size,
     * divided by sizeAdjust (the browser scales these too). Newsreader's
     * ascent is 1470 of 2000 units, 73.5%; with sizeAdjust 92 that is
     * 79.9. Without ascent and descent the fallback keeps its own line
     * height, so the page moves when the font swaps in, and Kerf warns.
     */
    ascent?: number;
    descent?: number;
    lineGap?: number;
    /** Only for these weights or this style, when the fallback is a bold or italic face. */
    weight?: string | number;
    style?: "normal" | "italic";
  };
}

export interface ComponentDef {
  base?: ComponentProps;
  variants?: Record<string, ComponentProps>;
  /**
   * Interactive components (buttons, links styled as buttons) get a derived
   * hover/active background, a focus ring, and the tap-target check.
   */
  interactive?: boolean;
  /** Shades the background moves on hover (default 1; active is one more). */
  hover?: number;
}

/** One layer of a shadow, in px; alpha is how strong its colour is, 0 to 1 (in light mode). */
export interface ShadowLayer {
  x?: number;
  y: number;
  blur: number;
  spread?: number;
  alpha: number;
}

export interface ShadowsConfig {
  /** The colour shadows are made of: a palette step, e.g. "brand.950". */
  tint?: string;
  1?: ShadowLayer[];
  2?: ShadowLayer[];
  3?: ShadowLayer[];
}

export interface KerfConfig {
  /**
   * A theme made with defineTheme: its brand, fonts, palettes, colour roles,
   * type and components come first, and anything set here wins over them.
   * `theme: harbour` after `import harbour from "<the theme's package>"`.
   */
  theme?: KerfTheme;
  /**
   * The Kerf versions this project is made for, npm style: ">=0.17.0",
   * "^0.17.0". A template sets it, so a Kerf outside it says so before
   * anything else.
   */
  requires?: string;
  brand: {
    hue: number;
    chroma?: number;
    radius?: number;
    /** The page font: one family (given a system fallback) or a full stack. */
    font?: string;
    /** Monospace font for code and the `mono` utility, the same way. */
    mono?: string;
    /**
     * Font for h1 to h6, the same way (one family, a full stack, or a name
     * from `fonts`). `font headings` in s= gives it to anything else.
     */
    headings?: string;
  };
  /**
   * Shadows 1 to 3 (`shadow 2` in s=), each a list of layers. Kerf colours
   * them with `tint` (default "neutral.950") and makes them stronger in dark
   * mode, where a faint shadow disappears. A level left out keeps Kerf's.
   */
  shadows?: ShadowsConfig;
  /**
   * Your own fonts, by name: `font <name>` in s= uses one, and brand.font or
   * brand.mono may name one. Kerf writes the @font-face rules.
   */
  fonts?: Record<string, FontDef>;
  /**
   * Colour roles: a palette step ("brand.600"), an exact colour ("#1663b0"),
   * "white" or "black", or { light, dark } with one of those for each mode.
   * A single step is mirrored for dark mode (600 becomes 400); a single
   * exact colour stays the same, so give exact colours as { light, dark }.
   */
  color?: Record<string, RoleValue>;
  /**
   * More palettes, made like brand from a hue and chroma, for roles to use as
   * "<name>.<step>": `palettes: { green: { hue: 150, chroma: 0.12 } }` makes
   * green.50 to green.950.
   */
  palettes?: Record<string, { hue: number; chroma?: number }>;
  space?: number[];
  text?: {
    base?: number;
    ratio?: number;
    steps?: string[];
    /**
     * Ratio on narrow screens (360px). When set, steps above base are fluid:
     * they grow from this ratio to `ratio` at 1280px. Checks use the smaller size.
     */
    mobileRatio?: number;
    /**
     * Steps with a size of their own, in px, fixed at every width: a step
     * named in `steps` takes this size instead of the ratio's, and a new name
     * is added where its size falls (`sizes: { md: 15 }` puts md between sm
     * and base). For a design whose sizes don't sit on one ratio.
     */
    sizes?: Record<string, number>;
  };
  rules?: {
    contrast?: "AA" | "AAA";
    tapTarget?: number;
    /** Your own .css files: off-scale values and raw colours are warnings (default) or errors. */
    css?: "warning" | "error";
  };
  components?: Record<string, ComponentDef>;
  /**
   * Class names Kerf can't see whole, because code puts them together at
   * runtime ("k-text-" + status) or a CMS or database supplies them: their
   * CSS is written anyway. `keep: ["k-text-success", "k-text-danger"]`; the
   * k- can be left off.
   */
  keep?: string[];
  /**
   * Put Kerf's CSS in cascade layers: kerf.base, kerf.components and
   * kerf.utilities (true), or the same under a name of your own ("kerf"
   * by default). CSS outside a layer, yours, a theme's or a plugin's, then
   * wins over Kerf's whatever order the stylesheets load in.
   */
  layer?: boolean | string;
  /**
   * Mobile-first breakpoints, min-width in px (default sm 640, md 768,
   * lg 1024, xl 1280). Used as prefixes in s=: "stack 16 md:row 24".
   */
  breakpoints?: Record<string, number>;
  /** Allowed max widths in px, for `max N` (default 320, 480, 640, 768, 1024, 1280). */
  widths?: number[];
  /** Folder with the site's source (default "src"). HTML and templates (PHP, Blade, Twig, ERB, Handlebars, Vue, Svelte, Astro, JSX) are compiled, everything else copied. */
  input?: string;
  /** Folder `kerf build` writes to (default "dist"). */
  outDir?: string;
  /** Stylesheet file name inside outDir (default "kerf.css"). */
  css?: string;
}

/** The theme format this Kerf reads. A theme says which one it was made for in `kerf`. */
export const THEME_FORMAT = "1";

/**
 * What a theme may set: the look (brand, fonts, palettes, colour roles,
 * type sizes, components, shadows). The names templates write in s= (space values,
 * text step names, widths, breakpoints, shadow 1 to 3) belong to Kerf, not
 * the theme, so any template works with any theme.
 */
export interface KerfTheme {
  /** The theme format it was made for: "1". */
  kerf: typeof THEME_FORMAT;
  /** The Kerf versions it's made for, npm style: ">=0.17.0". */
  requires: string;
  meta: {
    /** Lowercase letters, digits and hyphens: "harbour". */
    id: string;
    name: string;
    /** The theme's own version, semver: "1.0.0". */
    version: string;
    author: { name: string; url?: string };
    license: "free" | "personal" | "commercial" | "extended";
    description?: string;
    /** Words for finding it: "restaurant", "editorial", "saas". */
    tags?: string[];
  };
  brand: KerfConfig["brand"];
  fonts?: KerfConfig["fonts"];
  palettes?: KerfConfig["palettes"];
  color?: KerfConfig["color"];
  /** Sizes, not names: the step names stay Kerf's. */
  text?: Pick<NonNullable<KerfConfig["text"]>, "base" | "ratio" | "mobileRatio" | "sizes">;
  components?: KerfConfig["components"];
  shadows?: KerfConfig["shadows"];
  rules?: Pick<NonNullable<KerfConfig["rules"]>, "contrast">;
}

/** The keys a theme may have; anything else is reported, not used. */
export const THEME_KEYS: ReadonlySet<string> = new Set(["kerf", "requires", "meta", "brand", "fonts", "palettes", "color", "text", "components", "shadows", "rules"]);

/** A config that takes its brand from a theme may leave brand out, or set only part of it. */
export type KerfUserConfig =
  | KerfConfig
  | (Omit<KerfConfig, "brand" | "theme"> & { theme: KerfTheme; brand?: Partial<KerfConfig["brand"]> });

/**
 * The config with its theme put underneath: the theme's values first, the
 * config's over them (per role, palette, font and component). The theme
 * stays on `theme` for its name and checks. Doing it twice changes nothing.
 */
export function applyTheme(config: KerfUserConfig): KerfConfig {
  const t = config.theme;
  if (!t || typeof t !== "object") return config as KerfConfig;
  const under = <T extends object>(a: T | undefined, b: T | undefined): T | undefined => (a || b ? { ...a, ...b } as T : undefined);
  const out: KerfConfig = {
    ...config,
    brand: { ...t.brand, ...config.brand } as KerfConfig["brand"],
  };
  const fonts = under(t.fonts, config.fonts);
  const palettes = under(t.palettes, config.palettes);
  const color = under(t.color, config.color);
  const components = under(t.components, config.components);
  const rules = under(t.rules, config.rules);
  const shadows = under(t.shadows, config.shadows);
  const text = t.text || config.text ? { ...t.text, ...config.text, sizes: under(t.text?.sizes, config.text?.sizes) } : undefined;
  if (text && !text.sizes) delete text.sizes;
  for (const [key, value] of Object.entries({ fonts, palettes, color, components, shadows, rules, text })) {
    if (value) (out as unknown as Record<string, unknown>)[key] = value;
  }
  return out;
}

export function defineConfig(config: KerfUserConfig): KerfConfig {
  return applyTheme(config);
}

export function defineTheme(theme: KerfTheme): KerfTheme {
  return theme;
}
