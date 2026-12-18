import { describe, expect, it } from "vitest";
import { buildLlmsFull, type LlmsFullInput } from "./llms-full";

function input(overrides: Partial<LlmsFullInput> = {}): LlmsFullInput {
  return {
    city: "Dubai",
    siteUrl: "https://directory.example.com",
    repoUrl: "https://github.com/example/toolkit",
    takedownUrl: "https://github.com/example/toolkit/blob/main/TAKEDOWN.md",
    crawled: "13 December 2026",
    businesses: 23899,
    phonePercent: 72,
    minForIndex: 3,
    categories: [
      { slug: "restaurants", label: "Restaurants", count: 1934 },
      { slug: "cafes", label: "Cafes", count: 912 },
    ],
    areas: [
      { slug: "deira", label: "Deira", count: 3100 },
      { slug: "business-bay", label: "Business Bay", count: 1245 },
    ],
    combinations: [
      {
        area: { slug: "deira", label: "Deira" },
        category: { slug: "restaurants", label: "Restaurants" },
        count: 400,
      },
      {
        area: { slug: "business-bay", label: "Business Bay" },
        category: { slug: "cafes", label: "Cafes" },
        count: 90,
      },
      {
        area: { slug: "deira", label: "Deira" },
        category: { slug: "cafes", label: "Cafes" },
        count: 120,
      },
    ],
    ...overrides,
  };
}

describe("buildLlmsFull", () => {
  it("lists every category, neighbourhood and indexable combination, not a sample", () => {
    const body = buildLlmsFull(input());
    expect(body).toContain(
      "- [Restaurants](https://directory.example.com/category/restaurants): 1,934 listings",
    );
    expect(body).toContain(
      "- [Cafes](https://directory.example.com/category/cafes): 912 listings",
    );
    expect(body).toContain(
      "- [Business Bay](https://directory.example.com/area/business-bay): 1,245 listings",
    );
    expect(body).toContain(
      "- [Cafes in Business Bay](https://directory.example.com/area/business-bay/cafes): 90 listings",
    );
    expect(body).toContain("## All categories (2)");
    expect(body).toContain("## All neighbourhoods (2)");
  });

  it("groups combinations under their neighbourhood, densest first within it", () => {
    const body = buildLlmsFull(input());
    const deira = body.indexOf("### Deira");
    const restaurants = body.indexOf("[Restaurants in Deira]");
    const cafes = body.indexOf("[Cafes in Deira]");
    expect(deira).toBeGreaterThan(-1);
    expect(restaurants).toBeGreaterThan(deira);
    expect(cafes).toBeGreaterThan(restaurants);
  });

  // ADR 0002 and ADR 0019: the long-form file is a full map of the site, never
  // a copy of the corpus. These are the cheap checks that it stays that way.
  it("contains no business pages, so it can never become the dataset", () => {
    // The URL grammar may describe `/business/{slug}`; no real slug may follow.
    expect(buildLlmsFull(input())).not.toMatch(/\/business\/[a-z0-9]/i);
  });

  it("contains nothing shaped like a phone number", () => {
    expect(buildLlmsFull(input())).not.toMatch(/\+?\d[\d ]{7,}\d/);
  });

  it("points at the takedown policy and the source", () => {
    const body = buildLlmsFull(input());
    expect(body).toContain(
      "https://github.com/example/toolkit/blob/main/TAKEDOWN.md",
    );
    expect(body).toContain("https://github.com/example/toolkit");
  });

  it("omits the retrieval date rather than inventing one", () => {
    const body = buildLlmsFull(input({ crawled: null }));
    expect(body).not.toMatch(/retrieved from Google Maps on/);
    expect(body).not.toMatch(/null|undefined/);
  });

  it("never uses an em-dash", () => {
    expect(buildLlmsFull(input())).not.toMatch(/—/);
  });
});
