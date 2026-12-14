/**
 * Entry for the standalone binary (no Node needed), compiled with Bun.
 * Configs import "@kerfcss/kerf" for defineConfig; there's no node_modules
 * next to them, so the binary provides that module itself.
 */
import * as kerf from "../index.js";
// axe-core for Kerf Studio (MPL-2.0, unchanged), built into the binary as text.
import axe from "axe-core/axe.min.js" with { type: "text" };

globalThis.__kerfAxe = axe;

declare const Bun: {
  plugin(plugin: { name: string; setup(build: { module(specifier: string, callback: () => { exports: Record<string, unknown>; loader: "object" }): void }): void }): void;
};

Bun.plugin({
  name: "kerf",
  setup(build) {
    build.module("@kerfcss/kerf", () => ({ exports: { ...kerf }, loader: "object" }));
  },
});

await import("./index.js");
