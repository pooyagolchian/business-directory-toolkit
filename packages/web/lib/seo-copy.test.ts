import { describe, expect, it } from "vitest";
import {
  areaCategoryDescription,
  areaDescription,
  categoryDescription,
  indexDescription,
  listJoin,
} from "./seo-copy";

const DATE = "13 December 2026";

describe("listJoin", () => {
  it("joins with commas and a final 'and'", () => {
    expect(listJoin([])).toBe("");
    expect(listJoin(["A"])).toBe("A");
    expect(listJoin(["A", "B"])).toBe("A and B");
    expect(listJoin(["A", "B", "C"])).toBe("A, B and C");
  });
});

describe("categoryDescription", () => {
  it("leads with the count, names where most listings are, and dates the data", () => {
    expect(
      categoryDescription({
        label: "Restaurants",
        count: 1934,
        city: "Dubai",
        areaCount: 40,
        topAreas: ["Al Barsha", "Deira", "Business Bay"],
        crawled: DATE,
      }),
    ).toBe(
      "1,934 restaurants in Dubai across 40 neighbourhoods, most in Al Barsha, Deira and Business Bay. Google Maps data as of 13 December 2026.",
    );
  });

  it("keeps the singular phrasing for one listing and drops the date when unknown", () => {
    expect(
      categoryDescription({
        label: "Catering",
        count: 1,
        city: "Dubai",
        areaCount: 1,
        topAreas: ["Deira"],
        crawled: null,
      }),
    ).toBe("One catering listing in Dubai.");
  });

  it("does not claim a spread across one neighbourhood", () => {
    expect(
      categoryDescription({
        label: "Ferries",
        count: 4,
        city: "Dubai",
        areaCount: 1,
        topAreas: ["Deira"],
        crawled: null,
      }),
    ).toBe("4 ferries in Dubai, all in Deira.");
  });
});

describe("areaDescription", () => {
  it("names the largest categories without lower-casing them", () => {
    expect(
      areaDescription({
        area: "Business Bay",
        count: 1245,
        city: "Dubai",
        categoryCount: 62,
        topCategories: ["Restaurants", "IT services", "Salons"],
        crawled: DATE,
      }),
    ).toBe(
      "1,245 businesses in Business Bay, Dubai, across 62 categories, led by Restaurants, IT services and Salons. Google Maps data as of 13 December 2026.",
    );
  });

  it("keeps the singular phrasing for one listing", () => {
    expect(
      areaDescription({
        area: "Hatta",
        count: 1,
        city: "Dubai",
        categoryCount: 1,
        topCategories: ["Hotels"],
        crawled: DATE,
      }),
    ).toBe(
      "The one business listed in Hatta, Dubai. Google Maps data as of 13 December 2026.",
    );
  });
});

describe("areaCategoryDescription", () => {
  it("says what a row carries and when the data is from", () => {
    expect(
      areaCategoryDescription({
        label: "Cafes",
        count: 1200,
        area: "Deira",
        city: "Dubai",
        crawled: DATE,
      }),
    ).toBe(
      "1,200 cafes in Deira, Dubai, with ratings and addresses. Google Maps data as of 13 December 2026.",
    );
  });
});

describe("indexDescription", () => {
  it("names the total, the facet count and the largest entries with their counts", () => {
    expect(
      indexDescription({
        noun: "categories",
        total: 23899,
        city: "Dubai",
        top: [
          { label: "Restaurants", count: 1934 },
          { label: "Cafes", count: 912 },
          { label: "Salons", count: 840 },
        ],
        facetCount: 84,
        crawled: DATE,
      }),
    ).toBe(
      "23,899 Dubai businesses in 84 categories, largest first: Restaurants (1,934), Cafes (912) and Salons (840). Google Maps data as of 13 December 2026.",
    );
  });
});

describe("all copy", () => {
  it("never uses an em-dash", () => {
    const outputs = [
      categoryDescription({
        label: "X",
        count: 9,
        city: "C",
        areaCount: 3,
        topAreas: ["A", "B"],
        crawled: DATE,
      }),
      areaDescription({
        area: "A",
        count: 9,
        city: "C",
        categoryCount: 3,
        topCategories: ["X"],
        crawled: DATE,
      }),
      areaCategoryDescription({
        label: "X",
        count: 9,
        area: "A",
        city: "C",
        crawled: DATE,
      }),
    ];
    for (const text of outputs) expect(text).not.toMatch(/—/);
  });
});
