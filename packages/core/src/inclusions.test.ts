import { describe, expect, test } from "vitest";
import { acceptCandidate, parseInclusions } from "./inclusions";

// ELEMENTAL Day Surgical Center, Jumeirah 1. Its Google CID exceeds 2^53,
// which is why every test below carries it as a string.
const CID = "8647792673359695300";
const elemental = {
  query: "ELEMENTAL Day Surgical Center Jumeirah Dubai",
  cid: CID,
  city: "dubai",
  locality: "Jumeirah",
  requestedAt: "2026-12-13",
};

describe("parseInclusions", () => {
  test("parses a valid entry", () => {
    expect(parseInclusions(JSON.stringify([elemental]))).toEqual([elemental]);
  });

  test("accepts an entry without a locality", () => {
    const { locality: _l, ...bare } = elemental;
    expect(parseInclusions(JSON.stringify([bare]))).toEqual([bare]);
  });

  test("throws on a missing cid: a name alone could match a lookalike", () => {
    // Without the CID the only identity check left is Maps' fuzzy name
    // verdict, and "close" is exactly where "Elemental Gym" lives.
    const { cid: _c, ...noCid } = elemental;
    expect(() => parseInclusions(JSON.stringify([noCid]))).toThrow(/cid/);
  });

  test.each(["../dubai", "../../etc/passwd", "Dubai", "du bai", "dubai/x", ""])(
    "throws on a city id that is not a plain slug: %j",
    (city) => {
      // The id becomes a path (data/cities/<id>.json); a "../" must never
      // reach the filesystem.
      expect(() =>
        parseInclusions(JSON.stringify([{ ...elemental, city }])),
      ).toThrow(/city/);
    },
  );

  test("throws on a missing city", () => {
    const { city: _city, ...noCity } = elemental;
    expect(() => parseInclusions(JSON.stringify([noCity]))).toThrow(/city/);
  });

  test("throws on a missing query", () => {
    const { query: _q, ...noQuery } = elemental;
    expect(() => parseInclusions(JSON.stringify([noQuery]))).toThrow(/query/);
  });

  test("throws on a requestedAt that is not YYYY-MM-DD", () => {
    expect(() =>
      parseInclusions(JSON.stringify([{ ...elemental, requestedAt: "13/12" }])),
    ).toThrow(/requestedAt/);
  });

  test("throws on a cid written as a JSON number, which would already be rounded", () => {
    // JSON.parse turns 8647792673359695300 into 8647792673359695000 before
    // the parser ever sees it, so a number can never be trusted here.
    const json = `[{"query":"x","city":"dubai","requestedAt":"2026-12-13","cid":${CID}}]`;
    expect(() => parseInclusions(json)).toThrow(/cid/);
  });

  test("throws on a cid that is not all digits", () => {
    expect(() =>
      parseInclusions(JSON.stringify([{ ...elemental, cid: "0x77ff" }])),
    ).toThrow(/cid/);
  });

  test("throws on an unknown field, so a typo is never silently ignored", () => {
    expect(() =>
      parseInclusions(JSON.stringify([{ ...elemental, loclaity: "x" }])),
    ).toThrow(/loclaity/);
  });

  test("throws on two entries for the same business in the same city", () => {
    // They would share an identity in the archive, so one would silently
    // shadow the other.
    const reworded = { ...elemental, query: "Elemental Surgical Dubai" };
    expect(() =>
      parseInclusions(JSON.stringify([elemental, reworded])),
    ).toThrow(/duplicate.*8647792673359695300/i);
  });

  test("throws when the file is not an array", () => {
    expect(() => parseInclusions(JSON.stringify(elemental))).toThrow(/array/);
  });
});

describe("acceptCandidate", () => {
  const inc = parseInclusions(JSON.stringify([elemental]))[0]!;
  const mapsUrl = `https://maps.google.com/?cid=${CID}`;

  test("accepts an exact name match whose maps_url carries the requested cid", () => {
    expect(
      acceptCandidate(inc, { name_match: "exact", maps_url: mapsUrl }),
    ).toBe(true);
  });

  test("rejects name_match none, even with the right cid", () => {
    expect(
      acceptCandidate(inc, { name_match: "none", maps_url: mapsUrl }),
    ).toBe(false);
  });

  test("rejects a close match whose cid differs", () => {
    expect(
      acceptCandidate(inc, {
        name_match: "close",
        maps_url: "https://maps.google.com/?cid=1234567890123456789",
      }),
    ).toBe(false);
  });

  test("compares the cid exactly, not as a substring", () => {
    // A longer CID that merely contains ours is a different business.
    expect(
      acceptCandidate(inc, {
        name_match: "exact",
        maps_url: `https://maps.google.com/?cid=${CID}1`,
      }),
    ).toBe(false);
  });

  test("rejects when a cid was requested but the candidate offers no way to confirm it", () => {
    expect(acceptCandidate(inc, { name_match: "exact" })).toBe(false);
  });

  test("confirms the cid from feature_id when maps_url has none", () => {
    // feature_id is "0x<hex>:0x<hex>"; the second half is the CID in hex.
    const featureId = `0x3e5f43496ad9c645:0x${BigInt(CID).toString(16)}`;
    expect(
      acceptCandidate(inc, {
        name_match: "close",
        maps_url: "https://www.google.com/maps/place/?q=place_id:ChIJabc",
        feature_id: featureId,
      }),
    ).toBe(true);
  });

  test("rejects a candidate with no name verdict at all", () => {
    expect(acceptCandidate(inc, { maps_url: mapsUrl })).toBe(false);
  });
});
