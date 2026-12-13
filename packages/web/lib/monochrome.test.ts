import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * The design is strictly black and white — ADR 0004, amendment 2026-12-13.
 *
 * A hue never arrives as a decision; it arrives as one shadcn component pasted
 * in with `text-red-500`, or one chart that borrows a palette. So the rule is
 * pinned here rather than left to review: every colour literal in the
 * stylesheet and in every component must be achromatic. This reads source
 * files rather than rendering anything, so it stays offline and fast.
 */

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");

function sources(): { path: string; text: string }[] {
  const tsx = ["app", "components"].flatMap((dir) =>
    readdirSync(join(WEB, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => join(WEB, dir, f)),
  );
  // lib/*.ts builds class strings and inline styles too (rows.ts, the chart
  // helpers), so a hue there reaches the page as surely as one in a component.
  const libTs = readdirSync(join(WEB, "lib"), { encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => join(WEB, "lib", f));
  return [join(WEB, "app/globals.css"), ...tsx, ...libTs].map((path) => ({
    path: relative(WEB, path),
    text: readFileSync(path, "utf8"),
  }));
}

/** Every match of `re` in every source, as `file:line  match` for the report. */
function offenders(re: RegExp, isBad: (m: RegExpExecArray) => boolean) {
  const found: string[] = [];
  for (const { path, text } of sources()) {
    for (const m of text.matchAll(re)) {
      if (!isBad(m)) continue;
      const line = text.slice(0, m.index).split("\n").length;
      found.push(`${path}:${line}  ${m[0]}`);
    }
  }
  return found;
}

describe("strict monochrome", () => {
  it("finds the files it is meant to police", () => {
    // Guards the guard: a wrong path would make every assertion below pass
    // vacuously.
    const paths = sources().map((s) => s.path);
    expect(paths).toContain("app/globals.css");
    expect(paths).toContain("components/rating-explorer.tsx");
  });

  it("gives every oklch() colour a chroma of zero", () => {
    // oklch(L C H [/ A]) — the second channel is chroma; zero is grey.
    const bad = offenders(
      /oklch\(\s*[^\s)]+\s+([^\s)/]+)/g,
      (m) => Number.parseFloat(m[1]!) !== 0,
    );
    expect(bad).toEqual([]);
  });

  it("uses no 6-digit hex colour unless R, G and B are equal", () => {
    const bad = offenders(
      /#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})\b/gi,
      (m) =>
        m[1]!.toLowerCase() !== m[2]!.toLowerCase() ||
        m[2]!.toLowerCase() !== m[3]!.toLowerCase(),
    );
    expect(bad).toEqual([]);
  });

  it("uses no 3-digit hex colour unless R, G and B are equal", () => {
    // Anchored so it does not match the first three digits of a 6-digit hex,
    // nor a fragment like "#faq" in an href.
    const bad = offenders(
      /#([0-9a-f])([0-9a-f])([0-9a-f])(?![0-9a-z-])/gi,
      (m) =>
        m[1]!.toLowerCase() !== m[2]!.toLowerCase() ||
        m[2]!.toLowerCase() !== m[3]!.toLowerCase(),
    );
    expect(bad).toEqual([]);
  });

  it("uses no hsl/lab/lch/color() with a non-zero saturation or chroma", () => {
    // hsl(H S L): saturation is the second channel. lab(L a b): any non-zero
    // a or b is a hue. lch(L C H): chroma second. color(): always a hue risk,
    // so it is banned outright rather than parsed.
    const hsl = offenders(
      /hsla?\(\s*[^\s,)]+[\s,]+([^\s,)%]+)/g,
      (m) => Number.parseFloat(m[1]!) !== 0,
    );
    const lab = offenders(
      /\blab\(\s*[^\s)]+\s+([^\s)]+)\s+([^\s)/]+)/g,
      (m) => Number.parseFloat(m[1]!) !== 0 || Number.parseFloat(m[2]!) !== 0,
    );
    const lch = offenders(
      /\blch\(\s*[^\s)]+\s+([^\s)/]+)/g,
      (m) => Number.parseFloat(m[1]!) !== 0,
    );
    const color = offenders(/\bcolor\(/g, () => true);
    expect([...hsl, ...lab, ...lch, ...color]).toEqual([]);
  });

  it("uses no rgb() colour unless R, G and B are equal", () => {
    // Space- or comma-separated; any alpha after them is irrelevant to hue.
    const bad = offenders(
      /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/g,
      (m) => m[1] !== m[2] || m[2] !== m[3],
    );
    expect(bad).toEqual([]);
  });

  it("uses no Tailwind hue utility", () => {
    const bad = offenders(
      /\b(bg|text|border|fill|stroke|ring|outline|accent|decoration|caret|shadow|divide|placeholder|from|via|to)-(red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate)-\d/g,
      () => true,
    );
    expect(bad).toEqual([]);
  });
});
