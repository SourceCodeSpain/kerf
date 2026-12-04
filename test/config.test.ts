import { expect, test } from "vitest";
import { defineConfig } from "../src/index.js";

test("defineConfig returns the config unchanged", () => {
  const c = { brand: { hue: 250 } };
  expect(defineConfig(c)).toBe(c);
});
