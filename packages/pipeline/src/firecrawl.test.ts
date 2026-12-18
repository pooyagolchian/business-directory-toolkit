import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  parseSuppressionList,
  type Business,
  type Inclusion,
  type TaxonomyMap,
} from "@directory/core";
import {
  FirecrawlInvalidResponseError,
  FirecrawlTermsRequiredError,
  firecrawlRequestId,
  inclusionArchiveName,
  inclusionBusinesses,
  mergeWithInclusions,
  parseFirecrawlPlaces,
  readInclusionArchive,
  safeTerminalText,
  searchFirecrawlMaps,
  selectInclusion,
  toRawLocalResult,
  withdrawnInclusions,
  type FirecrawlPlace,
  archivedRecordProblem,
} from "./firecrawl";
import { toItems } from "./items";
import { normalizeBusiness } from "./normalize";
import { loadCity } from "./plan";

// Synthetic until the first approved run is recorded; see fixtures/firecrawl/README.md.
const fixture: unknown = JSON.parse(
  readFileSync(
    new URL(
      "../../../fixtures/firecrawl/elemental-search.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const places = parseFirecrawlPlaces(fixture);
const elemental = places[0]!;
// The real config, not a hand-built one: the point is that the mapped record
// passes the same in-city check the crawl's records do.
const dubai = loadCity("dubai");
const map = JSON.parse(
  readFileSync(
    new URL("../../../data/taxonomy-map.json", import.meta.url),
    "utf8",
  ),
) as TaxonomyMap;

const query = {
  query: "ELEMENTAL Day Surgical Center Jumeirah Dubai",
  country: "ae",
  locality: "Jumeirah",
};

/** A fetch that records what it was sent and answers with a canned body. Never reaches the network. */
function stubFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return { impl, calls };
}

/** Like stubFetch, but the body is sent verbatim, so it need not be JSON. */
function stubFetchText(status: number, text: string) {
  return (async () =>
    new Response(text, {
      status,
      headers: { "Content-Type": "text/html" },
    })) as unknown as typeof fetch;
}

const options = { apiKey: "test-key", requestId: "req-1" };

const elementalInclusion: Inclusion = {
  query: "ELEMENTAL Day Surgical Center Jumeirah Dubai",
  cid: "8647792673359695300",
  city: "dubai",
  locality: "Jumeirah",
  requestedAt: "2026-12-13",
};

describe("toRawLocalResult", () => {
  test("produces a record normalizeBusiness accepts for Dubai", () => {
    const record = toRawLocalResult(elemental, dubai);
    const business = normalizeBusiness(record, map, "jumeirah", dubai);
    expect(business).not.toBeNull();
    expect(business?.placeId).toBe(elemental.place_id);
    expect(business?.title).toBe("ELEMENTAL Day Surgical Center");
  });

  test("maps the documented fields onto the engine's names", () => {
    const record = toRawLocalResult(elemental, dubai);
    expect(record).toMatchObject({
      place_id: elemental.place_id,
      data_id: elemental.feature_id,
      title: elemental.name,
      address: elemental.address,
      gps_coordinates: {
        latitude: elemental.latitude,
        longitude: elemental.longitude,
      },
      rating: elemental.rating,
      reviews: elemental.review_count,
      types: elemental.categories,
      type: elemental.categories?.[0],
      country_code: "AE",
      city: "Dubai",
    });
  });

  test("derives the city from the record's own address, so a Sharjah hit is still rejected", () => {
    // Dubai's bounding box overlaps Sharjah, so stamping the requested city
    // onto the record would switch off the one check that tells them apart.
    const sharjah: FirecrawlPlace = {
      ...elemental,
      address: "Al Wahda St - Al Qasimia - Sharjah - United Arab Emirates",
      latitude: 25.33,
      longitude: 55.39,
    };
    const record = toRawLocalResult(sharjah, dubai);
    expect(record.city).toBeUndefined();
    expect(normalizeBusiness(record, map, "deira", dubai)).toBeNull();
  });

  test("omits fields Maps returned as null rather than carrying nulls into the record", () => {
    const record = toRawLocalResult(elemental, dubai);
    expect("phone" in record).toBe(false);
    expect("website" in record).toBe(false);
  });
});

describe("toRawLocalResult on wrongly typed third-party fields", () => {
  test("drops a numeric website so it never reaches canonicalWebsite", () => {
    const bad = { ...elemental, website: 12345 } as unknown as FirecrawlPlace;
    const record = toRawLocalResult(bad, dubai);
    expect("website" in record).toBe(false);
    expect(() =>
      normalizeBusiness(record, map, "jumeirah", dubai),
    ).not.toThrow();
  });

  test("drops categories that are not an array of strings", () => {
    for (const categories of ["Surgical center", [1, 2], ["ok", null], {}]) {
      const bad = { ...elemental, categories } as unknown as FirecrawlPlace;
      const record = toRawLocalResult(bad, dubai);
      expect(record.types).toBeUndefined();
      expect(record.type).toBeUndefined();
    }
  });

  test("drops a string rating, a numeric name and non-finite coordinates", () => {
    const bad = {
      ...elemental,
      rating: "4.9",
      review_count: "120",
      name: 42,
      address: ["x"],
      latitude: Number.NaN,
      phone: 45776680,
    } as unknown as FirecrawlPlace;
    const record = toRawLocalResult(bad, dubai);
    expect(record.rating).toBeUndefined();
    expect(record.reviews).toBeUndefined();
    expect(record.title).toBeUndefined();
    expect(record.address).toBeUndefined();
    expect(record.gps_coordinates).toBeUndefined();
    expect(record.phone).toBeUndefined();
  });
});

describe("searchFirecrawlMaps", () => {
  test("sends country ae, the query and the locality to the businesses/search capability", async () => {
    const { impl, calls } = stubFetch(200, fixture);
    await searchFirecrawlMaps(query, impl, options);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(calls[0]!.init.method).toBe("POST");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.alexandria.provider).toBe("firecrawl-maps");
    expect(body.alexandria.capability).toBe("businesses/search");
    expect(body.alexandria.options).toMatchObject({
      query: query.query,
      country: "ae",
      locality: "Jumeirah",
    });
  });

  test("sends the key in the Authorization header and the stable request id", async () => {
    const { impl, calls } = stubFetch(200, fixture);
    await searchFirecrawlMaps(query, impl, options);
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("authorization")).toBe("Bearer test-key");
    expect(headers.get("x-request-id")).toBe("req-1");
  });

  test("returns the result records", async () => {
    const { impl } = stubFetch(200, fixture);
    const found = await searchFirecrawlMaps(query, impl, options);
    expect(found.map((p) => p.name)).toEqual([
      "ELEMENTAL Day Surgical Center",
      "Elemental Gym",
    ]);
  });

  test("surfaces the dashboard URL when third-party data terms are not accepted", async () => {
    const { impl } = stubFetch(403, {
      success: false,
      error: {
        code: "THIRD_PARTY_DATA_TERMS_REQUIRED",
        message: "Accept the terms first.",
      },
      requiresAction: { url: "https://www.firecrawl.dev/app/terms" },
    });
    const error = await searchFirecrawlMaps(query, impl, options).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(FirecrawlTermsRequiredError);
    expect((error as FirecrawlTermsRequiredError).url).toBe(
      "https://www.firecrawl.dev/app/terms",
    );
  });

  test.each([
    "https://evil.example/firecrawl.dev",
    "https://firecrawl.dev.evil.example/app",
    "http://www.firecrawl.dev/app/terms",
    "javascript:alert(1)",
  ])(
    "does not surface a terms URL off firecrawl.dev over https: %s",
    async (url) => {
      const { impl } = stubFetch(403, {
        success: false,
        error: { code: "THIRD_PARTY_DATA_TERMS_REQUIRED", message: "x" },
        requiresAction: { url },
      });
      const error = await searchFirecrawlMaps(query, impl, options).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(FirecrawlTermsRequiredError);
      expect((error as FirecrawlTermsRequiredError).url).toBeUndefined();
      expect((error as Error).message).not.toContain(url);
    },
  );

  test("accepts the bare firecrawl.dev host too", async () => {
    const { impl } = stubFetch(403, {
      error: { code: "THIRD_PARTY_DATA_TERMS_REQUIRED" },
      requiresAction: { url: "https://firecrawl.dev/terms" },
    });
    const error = await searchFirecrawlMaps(query, impl, options).catch(
      (e: unknown) => e,
    );
    expect((error as FirecrawlTermsRequiredError).url).toBe(
      "https://firecrawl.dev/terms",
    );
  });

  test("treats a 200 whose body is not JSON as an error, keeping the text for the archive", async () => {
    const impl = stubFetchText(200, "<html>gateway hiccup</html>");
    const error = await searchFirecrawlMaps(query, impl, options).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(FirecrawlInvalidResponseError);
    expect((error as FirecrawlInvalidResponseError).rawText).toBe(
      "<html>gateway hiccup</html>",
    );
  });

  test("throws on any other HTTP failure", async () => {
    const { impl } = stubFetch(401, { success: false, error: "Unauthorized" });
    await expect(searchFirecrawlMaps(query, impl, options)).rejects.toThrow(
      /401/,
    );
  });

  test("never puts the key in an error message", async () => {
    const { impl } = stubFetch(500, { success: false });
    await expect(searchFirecrawlMaps(query, impl, options)).rejects.not.toThrow(
      /test-key/,
    );
  });
});

describe("parseFirecrawlPlaces", () => {
  test("throws when the outer success flag is false", () => {
    expect(() => parseFirecrawlPlaces({ success: false, data: {} })).toThrow(
      /success/,
    );
  });

  test("throws on an item-level error even when the outer call succeeded", () => {
    // The envelope reports success for the HTTP call; a capability can still
    // fail inside it, and treating that as "no results" would look exactly
    // like a business that does not exist.
    expect(() =>
      parseFirecrawlPlaces({
        success: true,
        data: {
          creditsCost: 0,
          alexandria: [
            { error: { code: "PROVIDER_ERROR", message: "upstream timeout" } },
          ],
        },
      }),
    ).toThrow(/PROVIDER_ERROR.*upstream timeout/);
  });

  test("throws when the payload has no results array", () => {
    expect(() =>
      parseFirecrawlPlaces({
        success: true,
        data: {
          creditsCost: 10,
          alexandria: [{ provider: "firecrawl-maps", data: {} }],
        },
      }),
    ).toThrow(/results/);
  });

  test("returns an empty list for an honest zero-result search", () => {
    expect(
      parseFirecrawlPlaces({
        success: true,
        data: {
          creditsCost: 10,
          alexandria: [
            {
              provider: "firecrawl-maps",
              data: { results: [], has_more: false },
            },
          ],
        },
      }),
    ).toEqual([]);
  });
});

describe("firecrawlRequestId", () => {
  const inc = { ...query, cid: "8647792673359695300" };
  const DAY = "2026-12-13";

  test("is the same for a retry on the same UTC day, so it replays without a second charge", () => {
    expect(firecrawlRequestId(inc, DAY)).toBe(
      firecrawlRequestId({ ...inc }, DAY),
    );
  });

  test("changes on the next day, so a new day's run is a real re-check that may renew lastSeenAt", () => {
    expect(firecrawlRequestId(inc, DAY)).not.toBe(
      firecrawlRequestId(inc, "2026-12-14"),
    );
  });

  test("changes with the cid, the locality and the query", () => {
    const base = firecrawlRequestId(inc, DAY);
    expect(firecrawlRequestId({ ...inc, cid: "1" }, DAY)).not.toBe(base);
    expect(
      firecrawlRequestId({ ...inc, locality: "Jumeirah 2" }, DAY),
    ).not.toBe(base);
    expect(firecrawlRequestId({ ...inc, query: "Elemental" }, DAY)).not.toBe(
      base,
    );
  });

  test("refuses a run date that is not YYYY-MM-DD, so a timestamp cannot defeat replay", () => {
    expect(() => firecrawlRequestId(inc, "2026-12-13T10:00:00.000Z")).toThrow(
      /YYYY-MM-DD/,
    );
  });
});

describe("readInclusionArchive (the load path)", () => {
  const RUN = "2026-12-13T10-00-00-000Z";
  const record = toRawLocalResult(elemental, dubai);

  function archive(
    files: {
      run: string;
      name: string;
      inclusion: unknown;
      records: unknown;
    }[],
  ): string {
    const root = mkdtempSync(join(tmpdir(), "inclusions-"));
    for (const f of files) {
      mkdirSync(join(root, f.run, "inclusions"), { recursive: true });
      writeFileSync(
        join(root, f.run, "inclusions", f.name),
        JSON.stringify({ inclusion: f.inclusion, local_results: f.records }),
      );
    }
    // A tile directory beside it: the reader must not pick crawl pages up.
    mkdirSync(join(root, "2026-01-01T00-00-00-000Z", "deira"), {
      recursive: true,
    });
    writeFileSync(
      join(root, "2026-01-01T00-00-00-000Z", "deira", "cafes-p1.json"),
      JSON.stringify({ local_results: [{ place_id: "ChIJcrawl" }] }),
    );
    return root;
  }

  const one = (
    overrides: Partial<{
      name: string;
      run: string;
      inclusion: unknown;
      records: unknown;
    }> = {},
  ) => ({
    run: RUN,
    name: "dubai-elemental-0000aaaa.json",
    inclusion: elementalInclusion,
    records: [record],
    ...overrides,
  });

  /** Exactly what load.ts does with the archive, minus the disk writes. */
  /** Exactly what load.ts does with the archive, minus the disk writes. */
  function loadPath(
    root: string,
    current: Inclusion[],
    opts: {
      now: Date;
      suppressed?: string[];
      previous?: Business[];
      fresh?: Business[];
    },
  ) {
    const archived = readInclusionArchive(root, current);
    const { businesses } = inclusionBusinesses(archived, map, dubai);
    const result = mergeWithInclusions({
      previous: opts.previous ?? [],
      fresh: opts.fresh ?? [],
      inclusions: businesses,
      withdrawn: withdrawnInclusions(root, current, "dubai"),
      now: opts.now,
      maxUnseenDays: 56,
      suppressed: parseSuppressionList(JSON.stringify(opts.suppressed ?? [])),
    });
    return Object.assign(result.merged, { inclusion: result.inclusion });
  }

  const crawledCopy = (lastSeenAt: string) => ({
    ...normalizeBusiness(record, map, "jumeirah", dubai)!,
    lastSeenAt,
  });

  test("drops an inclusion whose place_id is on the suppression list (Review Focus 3)", () => {
    // The takedown promise outranks a refresh request.
    const root = archive([one()]);
    const merged = loadPath(root, [elementalInclusion], {
      now: new Date("2026-12-14T00:00:00Z"),
      suppressed: [elemental.place_id!],
    });
    expect(merged.businesses).toEqual([]);
    expect(merged.counts.suppressed).toBe(1);
  });

  test("merges only archived inclusions still listed in data/inclusions.json", () => {
    // Removing an entry must unpublish it; the archive alone is not a licence.
    const other: Inclusion = {
      ...elementalInclusion,
      query: "Some Other Clinic Dubai",
      cid: "1234567890",
    };
    const root = archive([
      one(),
      one({
        name: "dubai-some-other-clinic-0000bbbb.json",
        inclusion: other,
        records: [{ ...record, place_id: "ChIJother", title: "Other" }],
      }),
    ]);
    const archived = readInclusionArchive(root, [elementalInclusion]);
    expect(archived.map((a) => a.record.place_id)).toEqual([
      elemental.place_id,
    ]);
  });

  test("a removed entry is unpublished even when the previous dataset still carries it", () => {
    // Without this, --carry-over would keep a withdrawn inclusion live for the
    // whole 56-day grace period.
    const root = archive([one()]);
    const first = loadPath(root, [elementalInclusion], {
      now: new Date("2026-12-14T00:00:00Z"),
    });
    const other = {
      ...crawledCopy("2026-12-13T00:00:00.000Z"),
      placeId: "ChIJkept",
      slug: "k",
    };
    const merged = loadPath(root, [], {
      now: new Date("2026-12-20T00:00:00Z"),
      previous: [...first.businesses, other],
    });
    expect(merged.businesses.map((b) => b.placeId)).toEqual(["ChIJkept"]);
    expect(merged.inclusion.removed).toBe(1);
  });

  test("withdrawing an inclusion that replaced an OLDER crawl copy restores the crawl sighting instead of deleting it", () => {
    // Regression: crawled day 0, missed by later crawls (carried), refreshed
    // by an inclusion run on day 10, entry removed on day 12. Without the
    // inclusion it would be carried to day 56, so withdrawal must put it back
    // on that clock rather than delete it.
    const root = archive([one({ run: "2026-12-11T00-00-00-000Z" })]);
    const day0 = "2026-12-01T00:00:00.000Z";
    const refreshed = loadPath(root, [elementalInclusion], {
      now: new Date("2026-12-11T12:00:00Z"),
      previous: [crawledCopy(day0)],
    });
    expect(refreshed.businesses[0]?.lastSeenAt).toBe(
      "2026-12-11T00:00:00.000Z",
    );

    const withdrawn = loadPath(root, [], {
      now: new Date("2026-12-13T00:00:00Z"),
      previous: refreshed.businesses,
    });
    expect(withdrawn.businesses.map((b) => b.placeId)).toEqual([
      elemental.place_id,
    ]);
    expect(withdrawn.businesses[0]?.lastSeenAt).toBe(day0);
    expect(withdrawn.inclusion.restored).toBe(1);
    expect(withdrawn.inclusion.removed).toBe(0);

    // And it still retires on the crawl's own clock, 56 days after day 0.
    const later = loadPath(root, [], {
      now: new Date("2027-01-27T00:00:00Z"),
      previous: withdrawn.businesses,
    });
    expect(later.businesses).toEqual([]);
  });

  test("an empty inclusion list with an archive present never deletes crawled listings", () => {
    const root = archive([one()]);
    const crawled = Array.from({ length: 5 }, (_, i) => ({
      ...crawledCopy("2026-12-10T00:00:00.000Z"),
      placeId: i === 0 ? elemental.place_id! : `ChIJcrawl${i}`,
      slug: `s${i}`,
    }));
    const merged = loadPath(root, [], {
      now: new Date("2026-12-20T00:00:00Z"),
      previous: crawled,
    });
    expect(merged.businesses).toHaveLength(5);
    expect(merged.inclusion.removed + merged.inclusion.restored).toBe(0);
  });

  test("replacing a crawled copy keeps its slug, so an indexed page never moves", () => {
    const root = archive([one({ run: "2026-12-20T10-00-00-000Z" })]);
    const old = {
      ...crawledCopy("2026-12-01T00:00:00.000Z"),
      slug: "maine-elemental-abc123",
    };
    const merged = loadPath(root, [elementalInclusion], {
      now: new Date("2026-12-21T00:00:00Z"),
      previous: [old],
    });
    expect(merged.businesses[0]?.slug).toBe("maine-elemental-abc123");
    expect(merged.inclusion.replaced).toBe(1);
  });

  test("the internal inclusion marker never reaches a DynamoDB item", () => {
    const root = archive([one()]);
    const merged = loadPath(root, [elementalInclusion], {
      now: new Date("2026-12-14T00:00:00Z"),
    });
    expect("_inclusion" in merged.businesses[0]!).toBe(true);
    for (const item of toItems(merged.businesses[0]!)) {
      expect(JSON.stringify(item)).not.toContain("_inclusion");
      expect(JSON.stringify(item)).not.toContain("crawlSeenAt");
    }
  });

  test("reports suppressed and retired inclusions separately, and how many won the merge", () => {
    const root = archive([
      one(),
      one({
        name: "b.json",
        inclusion: { ...elementalInclusion, cid: "2" },
        records: [{ ...record, place_id: "ChIJsuppressed" }],
      }),
      one({
        run: "2026-10-01T00-00-00-000Z",
        name: "c.json",
        inclusion: { ...elementalInclusion, cid: "3" },
        records: [{ ...record, place_id: "ChIJstale" }],
      }),
    ]);
    const list = ["8647792673359695300", "2", "3"].map((cid) => ({
      ...elementalInclusion,
      cid,
    }));
    const merged = loadPath(root, list, {
      now: new Date("2026-12-14T00:00:00Z"),
      suppressed: ["ChIJsuppressed"],
    });
    expect(merged.inclusion).toMatchObject({
      won: 1,
      suppressed: 1,
      retired: 1,
    });
  });

  test("withdrawn counts places, only this city's, across every run", () => {
    const root = archive([
      one(),
      one({ run: "2026-12-20T10-00-00-000Z" }),
      one({
        name: "ad.json",
        inclusion: { ...elementalInclusion, city: "abu-dhabi", cid: "9" },
        records: [{ ...record, place_id: "ChIJabudhabi" }],
      }),
    ]);
    expect(withdrawnInclusions(root, [], "dubai")).toEqual([
      elemental.place_id,
    ]);
  });

  test("withdrawing an entry never removes a copy the crawl itself published", () => {
    // Same place_id, but its lastSeenAt is a load time, not the archived run
    // time: it came from a crawl, and the entry was only ever a refresh.
    const root = archive([one()]);
    const crawled = {
      ...normalizeBusiness(record, map, "jumeirah", dubai)!,
      lastSeenAt: "2026-12-15T08:00:00.000Z",
    };
    const merged = loadPath(root, [], {
      now: new Date("2026-12-20T00:00:00Z"),
      previous: [crawled],
    });
    expect(merged.businesses.map((b) => b.placeId)).toEqual([
      elemental.place_id,
    ]);
  });

  test("a withdrawn inclusion the crawl itself finds stays, as a fresh record", () => {
    const root = archive([one()]);
    const fresh = normalizeBusiness(record, map, "jumeirah", dubai)!;
    const merged = loadPath(root, [], {
      now: new Date("2026-12-20T00:00:00Z"),
      fresh: [fresh],
    });
    expect(merged.businesses.map((b) => b.placeId)).toEqual([
      elemental.place_id,
    ]);
  });

  test("matches on city and cid, so a reworded query keeps its archive", () => {
    const root = archive([one()]);
    const reworded = { ...elementalInclusion, query: "Elemental Surgical" };
    expect(readInclusionArchive(root, [reworded])).toHaveLength(1);
    expect(
      readInclusionArchive(root, [{ ...elementalInclusion, city: "sharjah" }]),
    ).toHaveLength(0);
  });

  test("stamps lastSeenAt from the run that fetched it, not from the load", () => {
    const root = archive([one()]);
    const merged = loadPath(root, [elementalInclusion], {
      now: new Date("2027-01-10T00:00:00Z"),
    });
    expect(merged.businesses[0]?.lastSeenAt).toBe("2026-12-13T10:00:00.000Z");
  });

  test("retires an inclusion not refreshed within the grace period (ADR 0016)", () => {
    const root = archive([one()]);
    const merged = loadPath(root, [elementalInclusion], {
      now: new Date("2027-03-01T00:00:00Z"), // 78 days after the fetch
    });
    expect(merged.businesses).toEqual([]);
    expect(merged.counts.retired).toBe(1);
  });

  test("a fresh crawl record of the same business wins and is stamped now", () => {
    const root = archive([one()]);
    const now = new Date("2026-12-20T00:00:00Z");
    const fresh = normalizeBusiness(record, map, "jumeirah", dubai)!;
    const merged = loadPath(root, [elementalInclusion], {
      now,
      fresh: [fresh],
    });
    expect(merged.businesses).toHaveLength(1);
    expect(merged.businesses[0]?.lastSeenAt).toBe(now.toISOString());
  });

  test("a newer inclusion fetch replaces an older published copy", () => {
    const root = archive([one({ run: "2026-12-20T10-00-00-000Z" })]);
    const old = {
      ...normalizeBusiness(record, map, "jumeirah", dubai)!,
      title: "old",
      lastSeenAt: "2026-12-01T00:00:00.000Z",
    };
    const merged = loadPath(root, [elementalInclusion], {
      now: new Date("2026-12-21T00:00:00Z"),
      previous: [old],
    });
    expect(merged.businesses[0]?.title).toBe("ELEMENTAL Day Surgical Center");
    expect(merged.businesses[0]?.lastSeenAt).toBe("2026-12-20T10:00:00.000Z");
  });

  test("counts a record refused in two runs once, after place_id dedupe", () => {
    const { gps_coordinates: _g, ...noGps } = record;
    const root = archive([
      one({ records: [noGps] }),
      one({ run: "2026-12-20T10-00-00-000Z", records: [noGps] }),
    ]);
    const result = inclusionBusinesses(
      readInclusionArchive(root, [elementalInclusion]),
      map,
      dubai,
    );
    expect(result.rejected).toBe(1);
  });

  test("puts the newest run first, so the freshest fetch wins", () => {
    const root = archive([
      one({ records: [{ ...record, title: "old" }] }),
      one({
        run: "2026-12-20T10-00-00-000Z",
        records: [{ ...record, title: "new" }],
      }),
    ]);
    const { businesses } = inclusionBusinesses(
      readInclusionArchive(root, [elementalInclusion]),
      map,
      dubai,
    );
    expect(businesses.map((b) => b.title)).toEqual(["new"]);
  });

  test("assigns the area from coordinates and refuses a record without them", () => {
    const { gps_coordinates: _g, ...noGps } = record;
    const root = archive([
      one({ records: [record, { ...noGps, place_id: "ChIJnogps" }] }),
    ]);
    const result = inclusionBusinesses(
      readInclusionArchive(root, [elementalInclusion]),
      map,
      dubai,
    );
    expect(result.businesses.map((b) => b.placeId)).toEqual([
      elemental.place_id,
    ]);
    expect(result.businesses[0]?.area).not.toBe("dubai");
    expect(result.rejected).toBe(1);
  });

  test("reads only inclusions/ directories, never crawl tile pages", () => {
    const root = archive([one()]);
    expect(
      readInclusionArchive(root, [elementalInclusion]).map(
        (a) => a.record.place_id,
      ),
    ).toEqual([elemental.place_id]);
  });

  test.each([
    ["local_results is not an array", { local_results: {} }],
    ["a record has no place_id", { local_results: [{ title: "x" }] }],
    ["a website is a number", { local_results: [{ ...record, website: 1 }] }],
    [
      "types holds a non-string",
      { local_results: [{ ...record, types: [1] }] },
    ],
    ["the inclusion is missing", { local_results: [record] }],
    [
      "a record carries a field toRawLocalResult never writes",
      { local_results: [{ ...record, extensions: [{ x: 1 }] }] },
    ],
    [
      "a record carries a domain its website does not have",
      { local_results: [{ ...record, domain: "evil.example" }] },
    ],
    [
      "a record's domain disagrees with its website",
      {
        local_results: [
          {
            ...record,
            website: "https://elemental.ae/",
            domain: "evil.example",
          },
        ],
      },
    ],
  ])("throws when %s", (_label, body) => {
    const root = mkdtempSync(join(tmpdir(), "inclusions-"));
    mkdirSync(join(root, RUN, "inclusions"), { recursive: true });
    writeFileSync(
      join(root, RUN, "inclusions", "bad.json"),
      JSON.stringify({
        inclusion: elementalInclusion,
        ...body,
        ...(_label === "the inclusion is missing"
          ? { inclusion: undefined }
          : {}),
      }),
    );
    expect(() => readInclusionArchive(root, [elementalInclusion])).toThrow(
      /bad\.json/,
    );
  });

  test("throws on a corrupt inclusion file rather than skipping it", () => {
    const root = mkdtempSync(join(tmpdir(), "inclusions-"));
    mkdirSync(join(root, RUN, "inclusions"), { recursive: true });
    writeFileSync(join(root, RUN, "inclusions", "bad.json"), "{not json");
    expect(() => readInclusionArchive(root, [elementalInclusion])).toThrow(
      /bad\.json/,
    );
  });

  test("throws on a run directory whose name is not a timestamp", () => {
    // The run id IS the fetch time; without it the record cannot age.
    const root = archive([one({ run: "latest" })]);
    expect(() => readInclusionArchive(root, [elementalInclusion])).toThrow(
      /latest/,
    );
  });

  test("returns nothing when there is no archive at all", () => {
    expect(
      readInclusionArchive(join(tmpdir(), "does-not-exist-xyz"), [
        elementalInclusion,
      ]),
    ).toEqual([]);
  });
});

describe("inclusionArchiveName", () => {
  test("adds the request id prefix, so two entries with one slug cannot collide in a run", () => {
    const a = inclusionArchiveName(elementalInclusion, "aaaaaaaa-1111");
    const b = inclusionArchiveName(elementalInclusion, "bbbbbbbb-2222");
    expect(a).not.toBe(b);
  });

  test("differs for the same query and request id when the cid differs", () => {
    // The request id hashes the query, not the cid, so the cid must be in
    // the name too.
    const a = inclusionArchiveName(elementalInclusion, "aaaaaaaa-1111");
    const b = inclusionArchiveName(
      { ...elementalInclusion, cid: "1" },
      "aaaaaaaa-1111",
    );
    expect(a).not.toBe(b);
    expect(a).toMatch(
      /^dubai-elemental-day-surgical-center-jumeirah-dubai-8647792673359695300-aaaaaaaa\.json$/,
    );
  });
});

describe("safeTerminalText", () => {
  test("strips control characters and bidi overrides a third party could plant", () => {
    expect(safeTerminalText("Gym\u001b[2J\u0007\r\nInc\u202e")).toBe(
      "Gym[2JInc",
    );
  });
});

describe("selectInclusion", () => {
  const inc = elementalInclusion;

  test("accepts ELEMENTAL and rejects Elemental Gym on name_match (Review Focus 4)", () => {
    const { accepted, rejected } = selectInclusion(inc, places, dubai);
    expect(accepted?.place_id).toBe(elemental.place_id);
    expect(rejected).toEqual([
      {
        name: "Elemental Gym",
        place_id: places[1]!.place_id,
        reason: 'name_match "none"',
      },
    ]);
  });

  test("rejects a close name whose CID differs", () => {
    const lookalike = {
      ...elemental,
      name_match: "close",
      maps_url: "https://maps.google.com/?cid=1",
      feature_id: "0x1:0x1",
    };
    const { accepted, rejected } = selectInclusion(inc, [lookalike], dubai);
    expect(accepted).toBeNull();
    expect(rejected[0]?.reason).toMatch(/CID/);
  });

  test("rejects a match the load would drop as out of city, rather than reporting it included", () => {
    const sharjah = {
      ...elemental,
      address: "Al Wahda St - Sharjah - United Arab Emirates",
    };
    const { accepted, rejected } = selectInclusion(inc, [sharjah], dubai);
    expect(accepted).toBeNull();
    expect(rejected[0]?.reason).toMatch(/not in dubai/i);
  });

  test("rejects a permanently closed business", () => {
    const closed = { ...elemental, business_status: "permanently_closed" };
    const { accepted, rejected } = selectInclusion(inc, [closed], dubai);
    expect(accepted).toBeNull();
    expect(rejected[0]?.reason).toMatch(/permanently_closed/);
  });

  test("keeps a temporarily closed business, which still exists", () => {
    const paused = { ...elemental, business_status: "temporarily_closed" };
    expect(selectInclusion(inc, [paused], dubai).accepted).not.toBeNull();
  });

  test("prefers an exact name match over an earlier close one", () => {
    // Both carry the right CID (so CID alone cannot separate them); Maps'
    // stronger verdict must win regardless of order.
    const closeGym = {
      ...elemental,
      name: "Elemental Gym",
      place_id: "ChIJgym",
      name_match: "close",
    };
    const { accepted, rejected } = selectInclusion(
      inc,
      [closeGym, elemental],
      dubai,
    );
    expect(accepted?.place_id).toBe(elemental.place_id);
    expect(rejected).toEqual([
      expect.objectContaining({
        name: "Elemental Gym",
        reason: expect.stringMatching(/exact match was preferred/),
      }),
    ]);
  });

  test("accepts only the first of two exact matches", () => {
    const second = { ...elemental, place_id: "ChIJsecond" };
    const { accepted, rejected } = selectInclusion(
      inc,
      [elemental, second],
      dubai,
    );
    expect(accepted?.place_id).toBe(elemental.place_id);
    expect(rejected[0]?.reason).toMatch(/already accepted/);
  });

  test.each([
    ["null", { latitude: null, longitude: null }],
    ["missing", { latitude: undefined, longitude: undefined }],
    ["half", { latitude: 25.2, longitude: null }],
  ])(
    "rejects a candidate with %s coordinates, which would land on /area/dubai",
    (_l, coords) => {
      const { accepted, rejected } = selectInclusion(
        inc,
        [{ ...elemental, ...coords } as unknown as FirecrawlPlace],
        dubai,
      );
      expect(accepted).toBeNull();
      expect(rejected[0]?.reason).toMatch(/coordinates/);
    },
  );
});

describe("a response in the recorded businesses/search shape", () => {
  // The structure of a real 10-credit response from 2026-12-13, with every
  // business value replaced by a synthetic one: no real listing is kept in the
  // repo. It pins the shapes the first synthetic fixture had to guess.
  const recorded: unknown = JSON.parse(
    readFileSync(
      new URL("../../../fixtures/firecrawl/search-shape.json", import.meta.url),
      "utf8",
    ),
  );
  const [place] = parseFirecrawlPlaces(recorded);

  test("parses and is accepted for the requested CID", () => {
    expect(place?.place_id).toBe("ChIJ_synthetic_shape_0001");
    const selection = selectInclusion(
      {
        query: "Example Day Surgical Center Jumeirah Dubai",
        cid: "81985529216486895",
        city: "dubai",
        locality: "Jumeirah",
        requestedAt: "2026-12-13",
      },
      parseFirecrawlPlaces(recorded),
      dubai,
    );
    expect(selection.accepted?.place_id).toBe("ChIJ_synthetic_shape_0001");
  });

  test("maps opening_hours onto the crawl's open_hours shape", () => {
    // The crawl's shape is lowercase day → the day's text, which is what
    // normalize copies into openHours and the schema.org hours read.
    const record = toRawLocalResult(place!, dubai);
    expect(record.open_hours).toEqual({
      sunday: "8 AM–10 PM",
      monday: "8 AM–10 PM",
      tuesday: "8 AM–10 PM",
      wednesday: "8 AM–10 PM",
      thursday: "8 AM–10 PM",
      friday: "8 AM–10 PM",
      saturday: "8 AM–10 PM",
    });
    const business = normalizeBusiness(record, map, "jumeirah", dubai);
    expect(business?.openHours?.monday).toBe("8 AM–10 PM");
  });

  test("derives the bare domain the crawl's records carry, so the page shows clinic.example", () => {
    const record = toRawLocalResult(place!, dubai);
    expect(record.domain).toBe("clinic.example");
    expect(archivedRecordProblem(record)).toBeNull();
  });

  test("an archived record carrying open_hours passes the archive check", () => {
    const record = toRawLocalResult(place!, dubai);
    expect(archivedRecordProblem(record)).toBeNull();
  });
});

describe("opening_hours that are not the recorded shape", () => {
  test("are dropped rather than guessed", () => {
    for (const bad of [
      "8 AM–10 PM",
      [{ day: 1, hours: ["x"] }],
      [{ day: "Funday", hours: ["x"] }],
      [{ day: "Monday", hours: "8 AM" }],
      [{ day: "Monday", hours: [3] }],
    ]) {
      const record = toRawLocalResult(
        { ...elemental, opening_hours: bad } as FirecrawlPlace,
        dubai,
      );
      expect("open_hours" in record).toBe(false);
    }
  });

  test("several ranges in one day are joined, an empty day is left out", () => {
    const record = toRawLocalResult(
      {
        ...elemental,
        opening_hours: [
          { day: "Friday", hours: ["8 AM–12 PM", "2–10 PM"] },
          { day: "Saturday", hours: [] },
        ],
      } as FirecrawlPlace,
      dubai,
    );
    expect(record.open_hours).toEqual({ friday: "8 AM–12 PM, 2–10 PM" });
  });
});

describe("mergeWithInclusions across cities", () => {
  test("forwards onlyCities, so a Sharjah load leaves Dubai unaged", () => {
    // load.ts calls this wrapper, not mergeCarryOver; a scope that stopped
    // here would retire all of Dubai on the first Sharjah-only load.
    const record = toRawLocalResult(elemental, dubai);
    const old = new Date("2026-01-01T00:00:00Z").toISOString();
    const previous = [
      {
        ...normalizeBusiness(record, map, "jumeirah", dubai)!,
        lastSeenAt: old,
      },
    ];
    const result = mergeWithInclusions({
      previous,
      fresh: [],
      inclusions: [],
      withdrawn: [],
      now: new Date("2026-12-14T00:00:00Z"),
      maxUnseenDays: 56,
      suppressed: new Set(),
      onlyCities: new Set(["sharjah"]),
    });
    expect(result.merged.businesses).toHaveLength(1);
    expect(result.merged.businesses[0]?.lastSeenAt).toBe(old);
    expect(result.merged.passedThrough).toBe(1);
    expect(result.inclusion.retired).toBe(0);
  });
});
