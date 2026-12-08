import { describe, expect, test } from "vitest";
import { buildSystem, defineConfig } from "../src/index.js";

test("defineConfig returns the config unchanged", () => {
  const c = { brand: { hue: 250 } };
  expect(defineConfig(c)).toBe(c);
});

describe("config values a typo would turn into a default", () => {
  test("are errors", () => {
    const { diagnostics } = buildSystem({
      brand: { hue: 400 },
      space: [0, -4, 8, 8],
      text: { base: 0, ratio: 0.5, mobileRatio: 3, steps: ["sm", "base", "sm"] },
      rules: { contrast: "aaa" as never, tapTarget: -1, css: "eror" as never },
    });
    expect(diagnostics.filter((d) => d.severity === "error").map((d) => d.message.split(" — ")[0])).toEqual(
      expect.arrayContaining(["brand.hue", "space", "text.base", "text.ratio", "text.mobileRatio", "text.steps", "rules.contrast", "rules.tapTarget", "rules.css"]),
    );
    expect(diagnostics.find((d) => d.message.startsWith("rules.contrast"))?.suggestion).toBe(`"AAA"`);
  });
});


describe("line height", async () => {
  const { lineHeightFor } = await import("../src/compiler/system.js");
  test("roomy for reading text, a lead paragraph included; tighter as headings grow", () => {
    expect([16, 20, 21, 24, 26, 32, 40, 60].map(lineHeightFor)).toEqual([1.5, 1.5, 1.4, 1.4, 1.25, 1.25, 1.1, 1]);
  });
});
