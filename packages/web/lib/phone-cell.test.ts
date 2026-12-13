import { describe, expect, test } from "vitest";
import { mapsUrl, type Business } from "@directory/core";
import { phoneCell, phoneToken } from "./phone-cell";
import { decodePhones } from "./phone-token";

const base: Business = {
  placeId: "ChIJtest",
  slug: "test-abc123",
  title: "Test Salon",
  cityId: "dubai",
  area: "deira",
  types: [],
};

const mobile = {
  phoneRaw: "052 669 4225",
  phoneE164: "+971526694225",
  phoneType: "mobile",
} as const;

describe("phoneCell", () => {
  test("shows a number the site publishes", () => {
    const cell = phoneCell(
      { ...base, ...mobile, phoneVerified: true },
      undefined,
    );
    // No digits in the cell: the page reveals them from phoneToken().
    expect(cell).toEqual({ kind: "number" });
  });

  test("sends a hidden number with premises to its Google listing", () => {
    expect(phoneCell({ ...base, ...mobile }, undefined)).toEqual({
      kind: "maps",
      href: mapsUrl(base),
    });
  });

  test("never offers Maps for a service-area business: its page has no map", () => {
    const sab = {
      ...base,
      ...mobile,
      serviceArea: "Dubai, UAE — mobile service, by appointment",
    };
    expect(phoneCell(sab, undefined)).toEqual({ kind: "withheld" });
  });

  test("points a service-area business with a hidden number to its website", () => {
    const sab = {
      ...base,
      ...mobile,
      serviceArea: "Dubai, UAE — mobile service, by appointment",
      website: "https://www.instagram.com/test.salon/",
    };
    expect(phoneCell(sab, "https://www.instagram.com/test.salon/")).toEqual({
      kind: "website",
      href: "https://www.instagram.com/test.salon/",
    });
  });

  test("says nothing was listed when there was no phone at all", () => {
    expect(phoneCell(base, "https://example.ae/")).toEqual({ kind: "none" });
  });
});

describe("phoneToken", () => {
  const landline = {
    ...base,
    phoneRaw: "04 383 0500",
    phoneE164: "+97143830500",
    phoneType: "landline",
  } as const;

  test("carries a published number, and never as digits", () => {
    const token = phoneToken(landline);
    expect(token).toBeDefined();
    expect(token).not.toMatch(/\d/);
    expect(decodePhones(token!, base.slug)).toEqual({
      phone: { raw: "04 383 0500", e164: "+97143830500", type: "landline" },
    });
  });

  test("carries the WhatsApp line pre-formatted, so the browser needs no phone library", () => {
    const token = phoneToken({
      ...base,
      ...mobile,
      phoneVerified: true,
      whatsappE164: "+971524064982",
    });
    expect(decodePhones(token!, base.slug)).toEqual({
      phone: { raw: "052 669 4225", e164: "+971526694225", type: "mobile" },
      whatsapp: { e164: "+971524064982", display: "+971 52 406 4982" },
    });
  });

  test("gives a number hidden by policy no token at all", () => {
    // Not an empty token, not an encoded null: nothing a decoder could open.
    expect(phoneToken({ ...base, ...mobile })).toBeUndefined();
  });

  test("leaves a hidden number out while still carrying a WhatsApp line", () => {
    const token = phoneToken({
      ...base,
      ...mobile,
      whatsappE164: "+971524064982",
    });
    expect(decodePhones(token!, base.slug)).toEqual({
      whatsapp: { e164: "+971524064982", display: "+971 52 406 4982" },
    });
  });

  test("has nothing to carry for a listing with no phone", () => {
    expect(phoneToken(base)).toBeUndefined();
  });
});
