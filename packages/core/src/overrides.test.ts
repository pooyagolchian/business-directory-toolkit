import { describe, expect, test } from "vitest";
import {
  applyOverrides,
  isSharedHost,
  parseOverrides,
  type Override,
} from "./overrides";
import { publicPhone } from "./public-phone";
import type { Business } from "./types";

/**
 * ProFit Swimming School, shaped as the crawl returned it. The street address,
 * coordinates and data id are synthetic on purpose: the business asked for the
 * walk-in address to be removed, and a test fixture in public git history is
 * one place no override or takedown can reach (ADR 0002).
 *
 * It is a mobile service-area business: the coaches travel to the client's
 * pool. Google nonetheless shows a walk-in Al Quoz address and lists the
 * WhatsApp line as the phone. A recrawl returns the same thing, which is why
 * the correction lives in a committed file applied at every load.
 */
const profit: Business = {
  placeId: "ChIJm2WoykZrXz4R1Kgphukujfg",
  slug: "profit-swimming-school-dubai-aqg83x",
  title: "ProFit Swimming School Dubai",
  cityId: "dubai",
  area: "al-barsha",
  types: [
    "Swimming instructor",
    "Baby swimming school",
    "Personal trainer",
    "Swim club",
    "Swimming pool",
    "Swimming school",
  ],
  address: "1 Example Street - Al Quoz - Dubai",
  lat: 25.1,
  lng: 55.2,
  phoneRaw: "052 406 4982",
  phoneE164: "+971524064982",
  phoneType: "mobile",
  website:
    "https://www.profitswimming.ae/?utm_source=google&utm_medium=organic&utm_campaign=gbp",
  domain: "profitswimming.ae",
  rating: 4.9,
  reviews: 35,
  openHours: {
    friday: "7 AM–9 PM",
    saturday: "7 AM–9 PM",
    sunday: "7 AM–9 PM",
    monday: "7 AM–9 PM",
    tuesday: "7 AM–9 PM",
    wednesday: "7 AM–9 PM",
    thursday: "7 AM–9 PM",
  },
  dataId: "0x0:0x0",
  accessibility: [
    "wheelchair-accessible-entrance",
    "wheelchair-accessible-seating",
    "wheelchair-accessible-toilet",
  ],
  payments: ["credit-cards", "debit-cards", "nfc-mobile-payments"],
  services: ["online-classes", "on-site-services"],
  l1: "Education",
  l2: "Schools",
  lastSeenAt: "2026-11-22T22:05:21.561Z",
};

const other: Business = {
  placeId: "ChIJother",
  slug: "other-cafe-abc123",
  title: "Other Cafe",
  cityId: "dubai",
  area: "deira",
  types: ["Cafe"],
};

/** Spec §2, byte for byte — including the em dash in the label. */
const profitEntry = {
  city: "dubai",
  source: "https://www.profitswimming.ae/contact",
  verifiedAt: "2026-12-13",
  phone: "+971 52 669 4225",
  whatsapp: "+971 52 406 4982",
  serviceArea: { label: "Dubai, UAE — mobile service, by appointment" },
};
const profitJson = JSON.stringify({ ChIJm2WoykZrXz4R1Kgphukujfg: profitEntry });

/** A fixed instant, so "not in the future" does not depend on the day the suite runs. */
const NOW = new Date("2026-12-13T12:00:00Z");
const dubai = { city: "dubai", region: "AE", now: NOW } as const;

/** One entry with a field replaced or removed, for the rejection cases. */
function entryWith(patch: Record<string, unknown>, drop: string[] = []) {
  const entry: Record<string, unknown> = {
    city: "dubai",
    source: "https://example.ae/contact",
    verifiedAt: "2026-12-13",
    phone: "+971 52 669 4225",
    ...patch,
  };
  for (const key of drop) delete entry[key];
  return JSON.stringify({ ChIJbad: entry });
}

/**
 * The file is hand-edited when a business writes in, so every way of getting
 * an entry wrong must fail the load and name the entry — a correction that
 * silently does nothing is indistinguishable from one that worked.
 */
describe("parseOverrides", () => {
  test("reads the spec's ProFit entry", () => {
    const map = parseOverrides(profitJson, dubai);
    expect(map.get("ChIJm2WoykZrXz4R1Kgphukujfg")).toEqual(profitEntry);
  });

  test("an empty object is an empty map", () => {
    expect(parseOverrides("{}", dubai).size).toBe(0);
  });

  test("throws when the top level is not an object", () => {
    expect(() => parseOverrides("[]", dubai)).toThrow(/object/);
  });

  test("throws on a missing source, naming the placeId", () => {
    expect(() => parseOverrides(entryWith({}, ["source"]), dubai)).toThrow(
      /ChIJbad.*source/,
    );
  });

  test("throws on a source that is not an https URL", () => {
    expect(() =>
      parseOverrides(entryWith({ source: "http://example.ae" }), dubai),
    ).toThrow(/ChIJbad.*source/);
    expect(() =>
      parseOverrides(entryWith({ source: "their instagram" }), dubai),
    ).toThrow(/ChIJbad.*source/);
  });

  test("throws on a missing verifiedAt, naming the placeId", () => {
    expect(() => parseOverrides(entryWith({}, ["verifiedAt"]), dubai)).toThrow(
      /ChIJbad.*verifiedAt/,
    );
  });

  test("throws on a verifiedAt that is not YYYY-MM-DD", () => {
    expect(() =>
      parseOverrides(entryWith({ verifiedAt: "13/12/2026" }), dubai),
    ).toThrow(/ChIJbad.*verifiedAt/);
  });

  test("throws on a verifiedAt that is not a real calendar date", () => {
    // Both match the YYYY-MM-DD shape; neither is a day anyone checked anything.
    for (const verifiedAt of ["9999-99-99", "2026-02-30", "2026-13-01"]) {
      expect(() => parseOverrides(entryWith({ verifiedAt }), dubai)).toThrow(
        /ChIJbad.*verifiedAt/,
      );
    }
  });

  test("throws on a verifiedAt more than one day ahead of the UTC date", () => {
    expect(() =>
      parseOverrides(entryWith({ verifiedAt: "2026-12-15" }), dubai),
    ).toThrow(/ChIJbad.*verifiedAt.*future/);
  });

  test("accepts a verifiedAt one day ahead of UTC, for an entry written east of Greenwich", () => {
    // 00:30 in Dubai on the 14th is still the 13th in UTC.
    const lateNight = { ...dubai, now: new Date("2026-12-13T20:30:00Z") };
    expect(
      parseOverrides(entryWith({ verifiedAt: "2026-12-14" }), lateNight).size,
    ).toBe(1);
    expect(() =>
      parseOverrides(entryWith({ verifiedAt: "2026-12-15" }), lateNight),
    ).toThrow(/ChIJbad.*verifiedAt.*future/);
  });

  test("accepts a verifiedAt of today and of the past", () => {
    expect(
      parseOverrides(entryWith({ verifiedAt: "2026-12-13" }), dubai).size,
    ).toBe(1);
    expect(
      parseOverrides(entryWith({ verifiedAt: "2024-02-29" }), dubai).size,
    ).toBe(1);
  });

  test("throws on an unparseable phone, naming the placeId", () => {
    expect(() =>
      parseOverrides(entryWith({ phone: "not a number" }), dubai),
    ).toThrow(/ChIJbad.*phone/);
  });

  test("throws on an unparseable whatsapp, naming the placeId", () => {
    expect(() =>
      parseOverrides(entryWith({ whatsapp: "not a number" }), dubai),
    ).toThrow(/ChIJbad.*whatsapp/);
  });

  test("throws on a phone from another country", () => {
    // The same rule as crawled phones: never coerce a +44 into an AE index.
    expect(() =>
      parseOverrides(entryWith({ phone: "+44 20 7946 0958" }), dubai),
    ).toThrow(/ChIJbad.*phone/);
  });

  test("throws on a number that is neither mobile nor landline", () => {
    // 800 is UAE toll-free and 600 a shared-cost line: valid, but not a number
    // a business would publish as "call us" on its own contact page, and the
    // one class of number a bad actor would want to inject.
    expect(() =>
      parseOverrides(entryWith({ phone: "800 4663" }), dubai),
    ).toThrow(/ChIJbad.*phone.*mobile or landline/);
    expect(() =>
      parseOverrides(entryWith({ whatsapp: "600 522222" }), dubai),
    ).toThrow(/ChIJbad.*whatsapp.*mobile or landline/);
  });

  test("throws on a serviceArea without a label", () => {
    expect(() =>
      parseOverrides(entryWith({ serviceArea: { label: "" } }), dubai),
    ).toThrow(/ChIJbad.*serviceArea/);
    expect(() =>
      parseOverrides(entryWith({ serviceArea: "Dubai" }), dubai),
    ).toThrow(/ChIJbad.*serviceArea/);
  });

  test("throws on an unknown field, so a typo cannot be ignored", () => {
    expect(() =>
      parseOverrides(entryWith({ phnoe: "+971 52 669 4225" }), dubai),
    ).toThrow(/ChIJbad.*phnoe/);
  });

  describe("city scoping", () => {
    test("throws on a missing city, naming the placeId", () => {
      expect(() => parseOverrides(entryWith({}, ["city"]), dubai)).toThrow(
        /ChIJbad.*city/,
      );
    });

    test("throws on a city that is not a config id", () => {
      expect(() => parseOverrides(entryWith({ city: "Dubai" }), dubai)).toThrow(
        /ChIJbad.*city/,
      );
      expect(() =>
        parseOverrides(entryWith({ city: "../dubai" }), dubai),
      ).toThrow(/ChIJbad.*city/);
    });

    test("returns only the entries for the city being loaded", () => {
      const json = JSON.stringify({
        ChIJm2WoykZrXz4R1Kgphukujfg: profitEntry,
        ChIJmanchester: { ...profitEntry, city: "manchester" },
      });
      expect([...parseOverrides(json, dubai).keys()]).toEqual([
        "ChIJm2WoykZrXz4R1Kgphukujfg",
      ]);
    });

    test("a GB load does not validate AE phones on Dubai's entries", () => {
      // The bug this pins: every load parsed every entry with its own region,
      // so the committed Dubai entry made `pnpm load --city manchester` abort.
      const gb = { city: "manchester", region: "GB", now: NOW } as const;
      expect(parseOverrides(profitJson, gb).size).toBe(0);
    });

    test("another city's entry still needs a source and a past verifiedAt", () => {
      // Phones are checked by the load for that city, against its region, but
      // provenance has no region and a bad entry should fail wherever it is read.
      const gb = { city: "manchester", region: "GB", now: NOW } as const;
      expect(() => parseOverrides(entryWith({}, ["source"]), gb)).toThrow(
        /ChIJbad.*source/,
      );
      expect(() =>
        parseOverrides(entryWith({ verifiedAt: "2027-01-01" }), gb),
      ).toThrow(/ChIJbad.*verifiedAt/);
    });
  });

  describe("source kinds", () => {
    test("accepts a Google Business Profile source with a reason", () => {
      const map = parseOverrides(
        entryWith({
          sourceKind: "google-business-profile",
          reason: "The business has no website; its GBP was checked.",
        }),
        dubai,
      );
      expect(map.get("ChIJbad")?.sourceKind).toBe("google-business-profile");
    });

    test("throws on a sourceKind without a reason, or a reason without a sourceKind", () => {
      expect(() =>
        parseOverrides(
          entryWith({ sourceKind: "google-business-profile" }),
          dubai,
        ),
      ).toThrow(/ChIJbad.*reason/);
      expect(() =>
        parseOverrides(entryWith({ reason: "trust me" }), dubai),
      ).toThrow(/ChIJbad.*sourceKind/);
      expect(() =>
        parseOverrides(
          entryWith({ sourceKind: "google-business-profile", reason: "  " }),
          dubai,
        ),
      ).toThrow(/ChIJbad.*reason/);
    });

    test("throws on an unknown sourceKind", () => {
      expect(() =>
        parseOverrides(
          entryWith({ sourceKind: "whatsapp-chat", reason: "they said so" }),
          dubai,
        ),
      ).toThrow(/ChIJbad.*sourceKind/);
    });
  });

  describe("suppression", () => {
    test("throws on an override for a suppressed business, without printing its numbers", () => {
      // A takedown removes the business. Keeping its phone numbers in a
      // committed file next to its place_id would republish exactly what the
      // owner asked us to drop, so the two may never coexist.
      let message = "";
      try {
        parseOverrides(profitJson, {
          ...dubai,
          suppressed: new Set(["ChIJm2WoykZrXz4R1Kgphukujfg"]),
        });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/ChIJm2WoykZrXz4R1Kgphukujfg.*suppress/);
      expect(message).not.toMatch(/669|406|4225|4982/);
    });

    test("applies to another city's entries too", () => {
      const gb = {
        city: "manchester",
        region: "GB",
        now: NOW,
        suppressed: new Set(["ChIJm2WoykZrXz4R1Kgphukujfg"]),
      } as const;
      expect(() => parseOverrides(profitJson, gb)).toThrow(/suppress/);
    });

    test("is checked before the phone, so a bad number on a suppressed entry is not echoed", () => {
      expect(() =>
        parseOverrides(entryWith({ phone: "+971 99 secret" }), {
          ...dubai,
          suppressed: new Set(["ChIJbad"]),
        }),
      ).toThrow(/^(?!.*secret).*suppress/);
    });
  });
});

describe("applyOverrides", () => {
  const overrides = parseOverrides(profitJson, dubai);

  function corrected(): Business {
    const out = applyOverrides([other, profit], overrides, "AE");
    const b = out.businesses.find((x) => x.placeId === profit.placeId);
    if (!b) throw new Error("ProFit vanished");
    return b;
  }

  test("replaces the phone with the business's published calls number", () => {
    const b = corrected();
    expect(b.phoneRaw).toBe("+971 52 669 4225");
    expect(b.phoneE164).toBe("+971526694225");
    expect(b.phoneType).toBe("mobile");
  });

  test("marks an override-set phone as verified", () => {
    expect(corrected().phoneVerified).toBe(true);
  });

  test("verifies the phone even with no website, so publicPhone shows it", () => {
    // The case the flag exists for: a sole trader with no site whose mobile a
    // person checked on their Google Business Profile.
    const {
      website: _website,
      domain: _domain,
      ...noSite
    } = { ...profit, placeId: "ChIJnosite" };
    const map = new Map<string, Override>([
      [
        "ChIJnosite",
        {
          city: "dubai",
          source: "https://maps.app.goo.gl/abc",
          verifiedAt: "2026-12-13",
          sourceKind: "google-business-profile",
          reason: "No website; owner-verified profile.",
          phone: "+971 52 669 4225",
        },
      ],
    ]);
    const [b] = applyOverrides([noSite], map, "AE").businesses;
    expect(b?.phoneVerified).toBe(true);
    expect(b && publicPhone(b)?.e164).toBe("+971526694225");
  });

  test("a WhatsApp-only override does not verify the crawled phone", () => {
    const map = new Map<string, Override>([
      [
        profit.placeId,
        {
          city: "dubai",
          source: "https://www.profitswimming.ae/contact",
          verifiedAt: "2026-12-13",
          whatsapp: "+971 52 406 4982",
        },
      ],
    ]);
    const [b] = applyOverrides([profit], map, "AE").businesses;
    expect(b?.phoneVerified).toBeUndefined();
    expect(b && "phoneVerified" in b).toBe(false);
  });

  test("records the WhatsApp line separately, in E.164", () => {
    expect(corrected().whatsappE164).toBe("+971524064982");
  });

  test("sets the service-area label", () => {
    expect(corrected().serviceArea).toBe(
      "Dubai, UAE — mobile service, by appointment",
    );
  });

  test("a service-area business loses its walk-in address, pin and accessibility", () => {
    const b = corrected();
    expect(b.address).toBeUndefined();
    expect(b.lat).toBeUndefined();
    expect(b.lng).toBeUndefined();
    expect(b.accessibility).toBeUndefined();
    // Absent, not present-and-undefined: exactOptionalPropertyTypes and the
    // JSON writer both treat those differently.
    expect("address" in b).toBe(false);
    expect("lat" in b).toBe(false);
  });

  test("drops on-site-services and keeps the rest", () => {
    expect(corrected().services).toEqual(["online-classes"]);
  });

  test("leaves hours, website and rating alone", () => {
    const b = corrected();
    expect(b.openHours).toEqual(profit.openHours);
    expect(b.website).toBe(profit.website);
    expect(b.rating).toBe(profit.rating);
    expect(b.slug).toBe(profit.slug);
  });

  test("reports one applied and nothing unmatched", () => {
    const out = applyOverrides([other, profit], overrides, "AE");
    expect(out.applied).toBe(1);
    expect(out.unmatched).toEqual([]);
  });

  test("leaves businesses without an override untouched", () => {
    const out = applyOverrides([other, profit], overrides, "AE");
    expect(out.businesses[0]).toEqual(other);
    expect(out.businesses).toHaveLength(2);
  });

  test("never mutates its input", () => {
    const before = structuredClone(profit);
    applyOverrides([profit], overrides, "AE");
    expect(profit).toEqual(before);
  });

  test("is idempotent on an already-corrected record, and still counts it", () => {
    // A dry run rewrites businesses.json, so the next --carry-over feeds a
    // corrected record back in. Applied means "matched", not "changed".
    const once = applyOverrides([profit], overrides, "AE");
    const twice = applyOverrides(once.businesses, overrides, "AE");
    expect(twice.businesses).toEqual(once.businesses);
    expect(twice.applied).toBe(1);
  });

  test("an override for a placeId not in the dataset is unmatched, not an error", () => {
    // Taken down, or not crawled yet. The load reports it and carries on.
    const unknown = new Map<string, Override>([
      [
        "ChIJunknown",
        { city: "dubai", source: "https://x.ae", verifiedAt: "2026-12-13" },
      ],
    ]);
    const out = applyOverrides([other, profit], unknown, "AE");
    expect(out.applied).toBe(0);
    expect(out.unmatched).toEqual(["ChIJunknown"]);
    expect(out.businesses).toEqual([other, profit]);
  });

  test("an empty map returns the input unchanged", () => {
    const out = applyOverrides([other, profit], new Map(), "AE");
    expect(out.businesses).toEqual([other, profit]);
    expect(out.applied).toBe(0);
    expect(out.unmatched).toEqual([]);
    expect(out.changes).toEqual([]);
    expect(out.stale).toEqual([]);
  });

  test("throws on a bad phone in a map that bypassed the parser", () => {
    const bad = new Map<string, Override>([
      [
        profit.placeId,
        {
          city: "dubai",
          source: "https://www.profitswimming.ae/contact",
          verifiedAt: "2026-12-13",
          phone: "not a number",
        },
      ],
    ]);
    expect(() => applyOverrides([profit], bad, "AE")).toThrow(
      new RegExp(profit.placeId),
    );
  });

  describe("source must be the business's own site", () => {
    function withSource(source: string, extra: Partial<Override> = {}) {
      return new Map<string, Override>([
        [
          profit.placeId,
          { city: "dubai", source, verifiedAt: "2026-12-13", ...extra },
        ],
      ]);
    }

    test("accepts the crawled domain, with or without www, and its subdomains", () => {
      for (const source of [
        "https://profitswimming.ae/contact",
        "https://www.profitswimming.ae/contact",
        "https://book.profitswimming.ae/",
        "https://WWW.ProFitSwimming.ae/contact",
      ]) {
        expect(applyOverrides([profit], withSource(source), "AE").applied).toBe(
          1,
        );
      }
    });

    test("throws on a source on someone else's domain, naming the placeId", () => {
      // Anyone can publish a page claiming to be a business. The crawled
      // website is the one link Google itself attributes to it.
      for (const source of [
        "https://linktr.ee/profitswimming",
        "https://profitswimming.ae.evil.example/contact",
        "https://notprofitswimming.ae/contact",
      ]) {
        expect(() =>
          applyOverrides([profit], withSource(source), "AE"),
        ).toThrow(new RegExp(`${profit.placeId}.*source`));
      }
    });

    test("throws when the record has no crawled website to compare against", () => {
      const { domain: _domain, website: _website, ...noSite } = profit;
      expect(() =>
        applyOverrides(
          [noSite],
          withSource("https://www.profitswimming.ae/contact"),
          "AE",
        ),
      ).toThrow(new RegExp(`${profit.placeId}.*source`));
    });

    describe("shared platforms are never the business's own site", () => {
      // Anyone can open an Instagram account or a Linktree named after a
      // business, so a crawled "website" on one proves nothing about who
      // wrote the page the source points at.
      test("throws when the crawled domain is a shared platform", () => {
        for (const domain of ["instagram.com", "linktr.ee", "wa.me"]) {
          const onPlatform: Business = {
            ...profit,
            domain,
            website: `https://${domain}/profitswimming`,
          };
          expect(() =>
            applyOverrides(
              [onPlatform],
              withSource(`https://www.${domain}/profitswimming`),
              "AE",
            ),
          ).toThrow(new RegExp(`${profit.placeId}.*source`));
        }
      });

      test("throws when the source is on a shared platform's subdomain, even if it matches", () => {
        const onWix: Business = {
          ...profit,
          domain: "profitswimming.wixsite.com",
          website: "https://profitswimming.wixsite.com/home",
        };
        expect(() =>
          applyOverrides(
            [onWix],
            withSource("https://profitswimming.wixsite.com/contact"),
            "AE",
          ),
        ).toThrow(new RegExp(`${profit.placeId}.*source`));
        const onSites: Business = {
          ...profit,
          domain: "sites.google.com",
        };
        expect(() =>
          applyOverrides(
            [onSites],
            withSource("https://sites.google.com/view/profit"),
            "AE",
          ),
        ).toThrow(new RegExp(`${profit.placeId}.*source`));
      });

      test("sourceKind and reason still unlock a shared-platform source", () => {
        const onPlatform: Business = { ...profit, domain: "instagram.com" };
        const out = applyOverrides(
          [onPlatform],
          withSource("https://www.instagram.com/profitswimming", {
            sourceKind: "google-business-profile",
            reason: "Number confirmed on the owner-verified profile.",
          }),
          "AE",
        );
        expect(out.applied).toBe(1);
      });

      test("a business's own domain that merely contains a platform name passes", () => {
        const own: Business = { ...profit, domain: "notinstagram.com" };
        expect(
          applyOverrides(
            [own],
            withSource("https://notinstagram.com/contact"),
            "AE",
          ).applied,
        ).toBe(1);
      });
    });

    test("a sourceKind with a reason is exempt from the domain check", () => {
      const out = applyOverrides(
        [profit],
        withSource("https://maps.app.goo.gl/abc", {
          sourceKind: "google-business-profile",
          reason: "Owner-verified profile; the website omits the number.",
        }),
        "AE",
      );
      expect(out.applied).toBe(1);
    });
  });

  describe("change log", () => {
    test("reports old -> new for each field an override touches", () => {
      const out = applyOverrides([other, profit], overrides, "AE");
      expect(out.changes).toEqual([
        {
          placeId: profit.placeId,
          field: "phone",
          from: "052 406 4982",
          to: "+971 52 669 4225",
        },
        {
          placeId: profit.placeId,
          field: "whatsapp",
          from: undefined,
          to: "+971524064982",
        },
        {
          placeId: profit.placeId,
          field: "serviceArea",
          from: undefined,
          to: "Dubai, UAE — mobile service, by appointment",
        },
        {
          placeId: profit.placeId,
          field: "address",
          from: "1 Example Street - Al Quoz - Dubai",
          to: undefined,
        },
        {
          placeId: profit.placeId,
          field: "coordinates",
          from: "25.1,55.2",
          to: undefined,
        },
      ]);
    });

    test("on an already-corrected record, old and new are equal", () => {
      const once = applyOverrides([profit], overrides, "AE");
      const twice = applyOverrides(once.businesses, overrides, "AE");
      const phone = twice.changes.find((c) => c.field === "phone");
      expect(phone).toEqual({
        placeId: profit.placeId,
        field: "phone",
        from: "+971 52 669 4225",
        to: "+971 52 669 4225",
      });
      expect(twice.changes.find((c) => c.field === "address")).toBeUndefined();
    });
  });

  describe("stale corrections", () => {
    test("reports a record carrying a correction that no override backs any more", () => {
      // An entry removed from overrides.json leaves its effect on the carried
      // record until that record is retired. Nothing would look wrong.
      const once = applyOverrides([profit], overrides, "AE");
      const out = applyOverrides([other, ...once.businesses], new Map(), "AE");
      expect(out.stale).toEqual([profit.placeId]);
    });

    test("a whatsapp alone is enough to count", () => {
      const out = applyOverrides(
        [{ ...other, whatsappE164: "+971524064982" }],
        new Map(),
        "AE",
      );
      expect(out.stale).toEqual([other.placeId]);
    });

    test("a verified phone alone is enough to count", () => {
      // It is what publishes a mobile with no website, so a leftover one keeps
      // a number public that nobody is vouching for any more.
      const out = applyOverrides(
        [{ ...other, phoneVerified: true }],
        new Map(),
        "AE",
      );
      expect(out.stale).toEqual([other.placeId]);
    });

    test("a correction backed by an override is not stale", () => {
      const once = applyOverrides([profit], overrides, "AE");
      expect(applyOverrides(once.businesses, overrides, "AE").stale).toEqual(
        [],
      );
    });
  });
});

describe("isSharedHost", () => {
  test.each([
    "instagram.com",
    "www.instagram.com",
    "https://www.instagram.com/some.salon/",
    "wa.me",
    "https://wa.me/971526694225",
    "mysalon.wixsite.com",
    "https://foo.business.site",
    "LINKTR.EE",
  ])("%s is a shared platform", (value) => {
    expect(isSharedHost(value)).toBe(true);
  });

  test.each([
    "profitswimming.ae",
    "https://www.profitswimming.ae/?utm_source=google",
    // Whole labels only: a look-alike is not the platform.
    "notinstagram.com",
    "instagram.com.evil.ae",
    "",
    "not a url at all",
  ])("%s is not", (value) => {
    expect(isSharedHost(value)).toBe(false);
  });
});
