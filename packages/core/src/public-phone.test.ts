import { describe, expect, test } from "vitest";
import { publicPhone } from "./public-phone";
import type { Business } from "./types";

/**
 * Which phone numbers the site publishes.
 *
 * Under the UAE PDPL a sole trader's mobile is personal data, and in this
 * corpus a mobile with no website is the shape a one-person business takes. The
 * dataset keeps every number — the load's quality gates count them — and this
 * decides only what leaves it.
 */
const base: Business = {
  placeId: "ChIJtest",
  slug: "test-abc123",
  title: "Test",
  cityId: "dubai",
  area: "deira",
  types: [],
};

const mobile = {
  phoneRaw: "052 669 4225",
  phoneE164: "+971526694225",
  phoneType: "mobile",
} as const;

describe("publicPhone", () => {
  test("publishes a landline, with or without a website", () => {
    const b = {
      ...base,
      phoneRaw: "04 383 0500",
      phoneE164: "+97143830500",
      phoneType: "landline" as const,
    };
    expect(publicPhone(b)).toEqual({
      raw: "04 383 0500",
      e164: "+97143830500",
      type: "landline",
    });
  });

  test("publishes a mobile when the business has a website", () => {
    const b = { ...base, ...mobile, website: "https://example.ae/" };
    expect(publicPhone(b)?.e164).toBe("+971526694225");
  });

  test("publishes a mobile when the business has a domain", () => {
    const b = { ...base, ...mobile, domain: "example.ae" };
    expect(publicPhone(b)?.e164).toBe("+971526694225");
  });

  test("publishes a mobile a verified override set", () => {
    const b = { ...base, ...mobile, phoneVerified: true as const };
    expect(publicPhone(b)?.raw).toBe("052 669 4225");
  });

  test("hides a mobile with no website and no verification", () => {
    expect(publicPhone({ ...base, ...mobile })).toBeNull();
  });

  test("hides a number of unknown type with no website", () => {
    const b = { ...base, ...mobile, phoneType: "unknown" as const };
    expect(publicPhone(b)).toBeNull();
  });

  test("hides a number with no type at all", () => {
    const { phoneType: _phoneType, ...untyped } = mobile;
    expect(publicPhone({ ...base, ...untyped })).toBeNull();
  });

  test("hides a WhatsApp line alone: it is not the phone it verifies", () => {
    // An override can set whatsapp without phone. That says nothing about the
    // crawled number beside it, so it must not unlock it.
    const b = { ...base, ...mobile, whatsappE164: "+971524064982" };
    expect(publicPhone(b)).toBeNull();
  });

  test("returns null for a raw number libphonenumber could not place", () => {
    // No E.164 means nothing downstream can dial or mark it up, even with a
    // website.
    const b = {
      ...base,
      phoneRaw: "12345",
      website: "https://example.ae/",
    };
    expect(publicPhone(b)).toBeNull();
  });

  test("returns null when there is no phone", () => {
    expect(publicPhone({ ...base, website: "https://example.ae/" })).toBeNull();
  });

  test.each([
    ["website", "https://www.instagram.com/some.salon/"],
    ["website", "https://wa.me/971526694225"],
    ["domain", "mysalon.wixsite.com"],
    ["domain", "linktr.ee"],
  ])("a %s on a shared platform (%s) does not count", (field, value) => {
    // Anyone can open an Instagram page or a wa.me link in a minute, so it
    // says nothing about whether the number is a business line.
    expect(publicPhone({ ...base, ...mobile, [field]: value })).toBeNull();
  });

  test("an own domain beside a shared-platform website still counts", () => {
    const b = {
      ...base,
      ...mobile,
      website: "https://www.instagram.com/example/",
      domain: "example.ae",
    };
    expect(publicPhone(b)?.e164).toBe("+971526694225");
  });

  test("a shared-platform website does not hide a landline", () => {
    const b = {
      ...base,
      phoneRaw: "04 383 0500",
      phoneE164: "+97143830500",
      phoneType: "landline" as const,
      website: "https://www.instagram.com/example/",
    };
    expect(publicPhone(b)?.type).toBe("landline");
  });
});
