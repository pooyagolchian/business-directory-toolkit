import { describe, expect, test } from "vitest";
import { mapsUrl } from "./maps-url";

describe("mapsUrl", () => {
  const shamiat = {
    title: "Shamiat Restaurant مطعم شاميات - Dubai",
    placeId: "ChIJpabd1tppXz4RjwONpXIjsp8",
  };

  test("opens the business's own listing, keyed on its place_id", () => {
    const url = new URL(mapsUrl(shamiat));
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://www.google.com/maps/search/",
    );
    expect(url.searchParams.get("api")).toBe("1");
    expect(url.searchParams.get("query_place_id")).toBe(
      "ChIJpabd1tppXz4RjwONpXIjsp8",
    );
  });

  test("carries a bilingual title as the query, percent-encoded", () => {
    const raw = mapsUrl(shamiat);
    // Neither a space nor an Arabic letter may reach the href unencoded.
    expect(raw).not.toMatch(/[\s؀-ۿ]/);
    expect(new URL(raw).searchParams.get("query")).toBe(shamiat.title);
  });

  test("does not let an ampersand in a title split the query", () => {
    const url = new URL(mapsUrl({ title: "Fish & Chips", placeId: "ChIJx" }));
    expect(url.searchParams.get("query")).toBe("Fish & Chips");
    expect(url.searchParams.get("query_place_id")).toBe("ChIJx");
  });
});
