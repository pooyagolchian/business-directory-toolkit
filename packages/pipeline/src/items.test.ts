import { describe, expect, test } from "vitest";
import { toItems, typeaheadPrefixes } from "./items";
import type { Business } from "./normalize";

const business: Business = {
  placeId: "ChIJpabd1tppXz4RjwONpXIjsp8",
  slug: "the-maine-land-brasserie-abc123",
  title: "The MAINE Land Brasserie",
  cityId: "dubai",
  area: "business-bay",
  phoneRaw: "04 577 6680",
  phoneE164: "+97145776680",
  phoneType: "landline",
  rating: 4.8,
  reviews: 2060,
  l1: "Food & Drink",
  l2: "Restaurants",
  l3: "Seafood",
  types: ["Restaurant", "Seafood restaurant"],
};

const mainItem = (b: Business) => toItems(b).find((i) => i.SK === "A#META")!;

describe("toItems", () => {
  test("keys the business on its place_id", () => {
    expect(mainItem(business).PK).toBe("BIZ#ChIJpabd1tppXz4RjwONpXIjsp8");
  });

  test("writes no reverse phone lookup, even for a listing with a phone", () => {
    // Number in, business out is a lookup for whoever owns the number — and
    // for a sole trader that is a person. See items.ts.
    for (const item of toItems(business)) {
      expect(item).not.toHaveProperty("GSI1PK");
      expect(item).not.toHaveProperty("GSI1SK");
      expect(Object.values(item).some((v) => String(v).startsWith("PH#"))).toBe(
        false,
      );
    }
  });

  test("carries a published phone: a landline", () => {
    const item = mainItem(business);
    expect(item.phoneRaw).toBe("04 577 6680");
    expect(item.phoneE164).toBe("+97145776680");
    expect(item.phoneType).toBe("landline");
  });

  test("leaves out a phone the site does not publish: a mobile with no website", () => {
    const item = mainItem({
      ...business,
      phoneRaw: "052 669 4225",
      phoneE164: "+971526694225",
      phoneType: "mobile",
    });
    expect(item).not.toHaveProperty("phoneRaw");
    expect(item).not.toHaveProperty("phoneE164");
    expect(item).not.toHaveProperty("phoneType");
  });

  test("carries a mobile when the business has a website", () => {
    const item = mainItem({
      ...business,
      phoneRaw: "052 669 4225",
      phoneE164: "+971526694225",
      phoneType: "mobile",
      website: "https://example.ae/",
    });
    expect(item.phoneE164).toBe("+971526694225");
  });

  test("indexes category and area together for the SEO browse pages", () => {
    expect(mainItem(business).GSI2PK).toBe("CAT#Restaurants#AREA#business-bay");
  });

  test("sorts popular businesses first within a browse page", () => {
    // DynamoDB sorts ascending, so the sort key must invert review count.
    const popular = mainItem(business).GSI2SK!;
    const quiet = mainItem({ ...business, reviews: 12 }).GSI2SK!;
    expect(popular < quiet).toBe(true);
  });

  test("still sorts a business that has no reviews, placing it last", () => {
    const { reviews, ...noReviews } = business;
    void reviews;
    const withReviews = mainItem(business).GSI2SK!;
    const without = mainItem(noReviews as Business).GSI2SK!;
    expect(withReviews < without).toBe(true);
  });

  test("omits the browse index when the taxonomy is unmapped", () => {
    const { l2, ...unmapped } = business;
    void l2;
    expect(mainItem(unmapped as Business).GSI2PK).toBeUndefined();
  });

  test("never emits an undefined attribute value, which DynamoDB rejects", () => {
    const { phoneE164, l2, rating, ...sparse } = business;
    void phoneE164;
    void l2;
    void rating;
    for (const item of toItems(sparse as Business)) {
      for (const [key, value] of Object.entries(item)) {
        expect(value, `${key} was undefined`).toBeDefined();
      }
    }
  });

  test("emits typeahead items alongside the business", () => {
    const prefixItems = toItems(business).filter((i) =>
      String(i.PK).startsWith("PFX#"),
    );
    expect(prefixItems.length).toBeGreaterThan(0);
  });

  test("denormalises enough onto a typeahead item to render with no extra read", () => {
    const prefixItem = toItems(business).find((i) =>
      String(i.PK).startsWith("PFX#"),
    )!;
    expect(prefixItem.title).toBe("The MAINE Land Brasserie");
    expect(prefixItem.slug).toBe("the-maine-land-brasserie-abc123");
  });

  test("carries the city on the business and every typeahead item", () => {
    // An area id is only unique within a city (Dubai and Sharjah both have an
    // al-nahda). The key shapes are unchanged for now; the attribute is what
    // a city-scoped reader, and a "· Sharjah" suggestion label, will need.
    const sharjah = { ...business, cityId: "sharjah" };
    const items = toItems(sharjah);
    expect(items.length).toBeGreaterThan(1);
    for (const item of items) expect(item.cityId).toBe("sharjah");
    expect(mainItem(sharjah).GSI2PK).toBe("CAT#Restaurants#AREA#business-bay");
  });
});

/**
 * ProFit Swimming School after its override (data/overrides.json): no address,
 * no coordinates, a separate WhatsApp line. Its `area` is the crawl tile that
 * surfaced it, which says nothing about where it is.
 */
const serviceArea: Business = {
  placeId: "ChIJm2WoykZrXz4R1Kgphukujfg",
  slug: "profit-swimming-school-dubai-aqg83x",
  title: "ProFit Swimming School Dubai",
  cityId: "dubai",
  area: "al-barsha",
  phoneRaw: "+971 52 669 4225",
  phoneE164: "+971526694225",
  phoneType: "mobile",
  phoneVerified: true,
  whatsappE164: "+971524064982",
  serviceArea: "Dubai, UAE — mobile service, by appointment",
  reviews: 35,
  l1: "Education",
  l2: "Schools",
  types: ["Swimming school"],
};

describe("toItems for a service-area business", () => {
  test("carries the override's fields onto the business item", () => {
    const item = mainItem(serviceArea);
    expect(item.whatsappE164).toBe("+971524064982");
    // Verified by the override, so published although it is a mobile.
    expect(item.phoneE164).toBe("+971526694225");
    expect(item.serviceArea).toBe(
      "Dubai, UAE — mobile service, by appointment",
    );
  });

  test("is never written under an area's browse partition", () => {
    const keys = toItems(serviceArea).map((i) => String(i.GSI2PK ?? ""));
    expect(keys.some((k) => k.includes("#AREA#"))).toBe(false);
  });

  test("stays browsable by category, in its own partition", () => {
    const item = mainItem(serviceArea);
    expect(item.GSI2PK).toBe("CAT#Schools#SERVICE-AREA");
    // Same popularity order as any other listing, so a category query that
    // merges this partition with the area ones needs no special casing.
    const { serviceArea: _label, ...walkIn } = serviceArea;
    void _label;
    expect(item.GSI2SK).toBe(mainItem(walkIn).GSI2SK);
  });

  test("stays in typeahead, but names no neighbourhood there", () => {
    const prefixItems = toItems(serviceArea).filter((i) =>
      String(i.PK).startsWith("PFX#"),
    );
    expect(prefixItems.length).toBeGreaterThan(0);
    for (const item of prefixItems) {
      expect(item).not.toHaveProperty("area");
      expect(item.l2).toBe("Schools");
    }
  });

  test("a walk-in business carries neither field", () => {
    const item = mainItem(business);
    expect(item).not.toHaveProperty("whatsappE164");
    expect(item).not.toHaveProperty("serviceArea");
  });
});

describe("typeaheadPrefixes", () => {
  test("indexes 2-to-4 character prefixes of each word", () => {
    expect(typeaheadPrefixes("Dunes Cafe")).toEqual(
      expect.arrayContaining(["du", "dun", "dune", "ca", "caf", "cafe"]),
    );
  });

  test("indexes Arabic tokens, since Dubai titles are bilingual", () => {
    // "Shamiat Restaurant مطعم شاميات"
    const prefixes = typeaheadPrefixes("Shamiat مطعم");
    expect(prefixes.some((p) => /[؀-ۿ]/.test(p))).toBe(true);
  });

  test("ignores one-character words, which match far too much", () => {
    expect(typeaheadPrefixes("A Cafe")).not.toContain("a");
  });

  test("deduplicates prefixes shared by two words", () => {
    const prefixes = typeaheadPrefixes("Cafe Cafeteria");
    expect(prefixes.filter((p) => p === "caf")).toHaveLength(1);
  });

  test("caps output so one long title cannot flood the index", () => {
    const long =
      "The Great Big Wonderful Amazing Spectacular Dubai Restaurant Company Limited";
    expect(typeaheadPrefixes(long).length).toBeLessThanOrEqual(30);
  });

  test("returns nothing for an empty title", () => {
    expect(typeaheadPrefixes("")).toEqual([]);
  });
});
