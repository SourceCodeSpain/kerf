/**
 * The `s` attribute on every HTML and SVG element, for React and Next.js
 * with TypeScript. Kerf compiles it to `className` before React sees it.
 *
 * Add to a .d.ts file in your project (kerf init writes kerf-env.d.ts):
 *   /// <reference types="@kerfcss/kerf/jsx" />
 */
import "react";

declare module "react" {
  interface HTMLAttributes<T> {
    /** Kerf: layout, spacing, type, colour and components, e.g. "stack 16 pad 24 bg-surface-raised". */
    s?: string;
  }
  interface SVGAttributes<T> {
    /** Kerf: layout, spacing, type, colour and components. */
    s?: string;
  }
}
