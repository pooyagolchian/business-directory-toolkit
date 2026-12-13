import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/*
 * No page, route or component may read a phone number into its output — the
 * business page reveals numbers on a click, from a token (lib/phone-token.ts).
 *
 * Rendering every route under Vitest is not possible here (no `@/` alias, and
 * the pages read the dataset off disk), so this is the cheap half of the
 * guarantee: a source scan, in the style of monochrome.test.ts, that fails the
 * moment anything outside the files below touches a phone field. The other
 * half scans what the build actually emitted: scripts/check-no-phones.mjs.
 */

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The only files allowed to read a number, and why each is safe:
 * - phone-cell.ts builds the reveal token and decides the cell's kind;
 * - business-jsonld.ts reads the digits to withhold a website that spells
 *   them out;
 * - data.ts and the area page count publicPhone() results, emitting a number
 *   of businesses, never a business's number.
 */
const ALLOWED = new Set([
  "lib/phone-cell.ts",
  "lib/business-jsonld.ts",
  "lib/data.ts",
  "app/area/[area]/[l2]/page.tsx",
]);

const FIELD =
  /\b(phoneRaw|phoneE164|whatsappE164|formatInternational)\b|publicPhone\(|\btelephone\s*:/g;

function sources(): { path: string; text: string }[] {
  return ["app", "components", "lib"].flatMap((dir) =>
    readdirSync(join(WEB, dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f))
      .map((f) => {
        const path = join(WEB, dir, f);
        return { path: relative(WEB, path), text: readFileSync(path, "utf8") };
      }),
  );
}

describe("no phone number reaches rendered output", () => {
  it("finds the files it is meant to police", () => {
    const paths = sources().map((s) => s.path);
    expect(paths).toContain("app/business/[slug]/page.tsx");
    expect(paths).toContain("components/business-row.tsx");
    expect(paths).toContain("app/api/search/route.ts");
  });

  it("reads phone fields only in the allowed files", () => {
    const found: string[] = [];
    for (const { path, text } of sources()) {
      if (ALLOWED.has(path)) continue;
      for (const m of text.matchAll(FIELD)) {
        const line = text.slice(0, m.index).split("\n").length;
        found.push(`${path}:${line}  ${m[0]}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("never marks up a telephone in JSON-LD", () => {
    const jsonld = readFileSync(join(WEB, "lib/business-jsonld.ts"), "utf8");
    expect(jsonld).not.toMatch(/\btelephone\s*:/);
  });

  it("keeps `phone` off the row types that cross to the client", () => {
    // A row is serialised into the page and returned by /api/search.
    for (const file of [
      "components/business-row.tsx",
      "components/filterable.tsx",
    ]) {
      const text = readFileSync(join(WEB, file), "utf8");
      expect(text, file).not.toMatch(/^\s*phone\??:/m);
    }
  });
});
