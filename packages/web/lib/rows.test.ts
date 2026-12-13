import { describe, expect, test, vi } from "vitest";
import type { Business } from "@directory/core";

/**
 * rows.ts resolves area labels through data.ts, which reads the city config
 * off disk. With no config to read, labels fall back to the title-cased slug —
 * enough to tell whether a row names a neighbourhood at all.
 */
vi.mock("node:fs", () => ({
  readFileSync: (path: string) => {
    throw new Error(`no fixture for ${String(path)}`);
  },
}));

const { toRow } = await import("./rows");

const base: Business = {
  placeId: "ChIJm2WoykZrXz4R1Kgphukujfg",
  slug: "profit-swimming-school-dubai-aqg83x",
  title: "ProFit Swimming School Dubai",
  cityId: "dubai",
  area: "al-barsha",
  l2: "Schools",
  types: [],
};

describe("toRow", () => {
  test("names the neighbourhood of a business with premises", () => {
    expect(toRow(base).meta).toBe("Schools · Al Barsha");
  });

  test("names none for a service-area business", () => {
    // Its `area` is the crawl tile that surfaced it, not a place to visit.
    const row = toRow({
      ...base,
      serviceArea: "Dubai, UAE — mobile service, by appointment",
    });
    expect(row.meta).toBe("Schools");
  });

  test("carries no phone, not even a published landline", () => {
    // A row is a client component's prop, serialised into the page as RSC
    // data, and a list page holds up to 120 of them: a ready-made harvest. The
    // number is revealed on the business page, on a click.
    for (const phone of [
      {
        phoneRaw: "04 383 0500",
        phoneE164: "+97143830500",
        phoneType: "landline",
      },
      {
        phoneRaw: "052 669 4225",
        phoneE164: "+971526694225",
        phoneType: "mobile",
      },
    ] as const) {
      const row = toRow({ ...base, ...phone, website: "https://example.ae/" });
      expect(row).not.toHaveProperty("phone");
      const json = JSON.stringify(row);
      expect(json).not.toContain(phone.phoneE164.slice(-7));
      expect(json.replace(/\s/g, "")).not.toContain(
        phone.phoneRaw.replace(/\s/g, ""),
      );
    }
  });
});
