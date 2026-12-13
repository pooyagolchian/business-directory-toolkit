import { describe, expect, test } from "vitest";
import { resolveQuery } from "./query";

/**
 * A slice of the real Dubai vocabulary, in the count order categories() and
 * areas() hand it over in. The order matters: it is the tie-break when one
 * word could name two entries.
 */
const vocabulary = {
  categories: [
    { slug: "restaurants", label: "Restaurants" },
    { slug: "clinics", label: "Clinics" },
    { slug: "pharmacies", label: "Pharmacies" },
    { slug: "veterinary", label: "Veterinary" },
    { slug: "auto-repair", label: "Auto Repair" },
    { slug: "banking-exchange", label: "Banking & Exchange" },
    { slug: "bakeries", label: "Bakeries" },
    { slug: "car-wash", label: "Car Wash" },
    { slug: "car-rental", label: "Car Rental" },
  ],
  areas: [
    { slug: "al-satwa", label: "Al Satwa" },
    { slug: "al-barsha", label: "Al Barsha" },
    { slug: "dubai-marina", label: "Dubai Marina" },
    { slug: "jumeirah", label: "Jumeirah" },
    { slug: "palm-jumeirah", label: "Palm Jumeirah" },
    { slug: "bur-dubai", label: "Bur Dubai" },
    { slug: "international-city", label: "International City" },
    { slug: "motor-city", label: "Motor City" },
    { slug: "dubai-internet-city", label: "Dubai Internet City" },
  ],
  stopwords: ["dubai"],
};

describe("the reported query", () => {
  test("“clinic satwa” is a category and an area, not two name words", () => {
    expect(resolveQuery("clinic satwa", vocabulary)).toEqual({
      category: "clinics",
      area: "al-satwa",
      rest: [],
    });
  });

  test("word order does not matter", () => {
    expect(resolveQuery("satwa clinics", vocabulary)).toMatchObject({
      category: "clinics",
      area: "al-satwa",
    });
  });

  test("connecting words and the city's own name are dropped, not matched", () => {
    // Left in, "in" and "dubai" go to name matching and match almost nothing:
    // the phrasing people actually type would return less than the terse one.
    expect(resolveQuery("clinics in al satwa, dubai", vocabulary)).toEqual({
      category: "clinics",
      area: "al-satwa",
      rest: [],
    });
  });
});

describe("categories", () => {
  test.each([
    ["clinic", "clinics"],
    ["clinics", "clinics"],
    ["pharmacy", "pharmacies"],
    ["bakery", "bakeries"],
    ["restaurant", "restaurants"],
    ["Veterinary", "veterinary"],
  ])("“%s” resolves to %s, singular or plural", (query, slug) => {
    expect(resolveQuery(query, vocabulary).category).toBe(slug);
  });

  test("a multi-word label needs every word, so “car” alone is not Car Wash", () => {
    expect(resolveQuery("car", vocabulary).category).toBeUndefined();
    expect(resolveQuery("car wash", vocabulary).category).toBe("car-wash");
    expect(resolveQuery("car rentals", vocabulary).category).toBe("car-rental");
  });

  test("an ampersand in a label is not a word the reader has to type", () => {
    expect(resolveQuery("banking exchange", vocabulary).category).toBe(
      "banking-exchange",
    );
  });
});

describe("areas", () => {
  test("a leading article is optional", () => {
    expect(resolveQuery("satwa", vocabulary).area).toBe("al-satwa");
    expect(resolveQuery("al satwa", vocabulary).area).toBe("al-satwa");
  });

  test("a leading city name is optional, so “marina” is Dubai Marina", () => {
    expect(resolveQuery("marina", vocabulary).area).toBe("dubai-marina");
  });

  test("the longest match wins: “palm jumeirah” is not Jumeirah", () => {
    expect(resolveQuery("palm jumeirah", vocabulary)).toEqual({
      area: "palm-jumeirah",
      rest: [],
    });
    expect(resolveQuery("jumeirah", vocabulary).area).toBe("jumeirah");
  });

  test("a word shared by several areas names none of them", () => {
    // "city" is the tail of International City, Motor City and Dubai Internet
    // City. Resolving it to any one would be a guess presented as an answer.
    expect(resolveQuery("city", vocabulary)).toEqual({ rest: ["city"] });
  });

  test("an article or the city name on its own is never an area", () => {
    expect(resolveQuery("al", vocabulary).area).toBeUndefined();
    expect(resolveQuery("dubai", vocabulary)).toEqual({ rest: [] });
  });

  test("“bur dubai” keeps its city word, because there it is the name", () => {
    expect(resolveQuery("bur dubai", vocabulary).area).toBe("bur-dubai");
  });
});

describe("what is left over", () => {
  test("goes back as name words, in order", () => {
    expect(resolveQuery("italian restaurant marina", vocabulary)).toEqual({
      category: "restaurants",
      area: "dubai-marina",
      rest: ["italian"],
    });
  });

  test("is the whole query when nothing resolves", () => {
    expect(resolveQuery("Trèsind Studio", vocabulary)).toEqual({
      rest: ["tresind", "studio"],
    });
  });

  test("only the first category is taken; a second one stays a name word", () => {
    expect(resolveQuery("clinic pharmacy", vocabulary)).toEqual({
      category: "clinics",
      rest: ["pharmacy"],
    });
  });

  test("an empty query resolves to nothing", () => {
    expect(resolveQuery("   ", vocabulary)).toEqual({ rest: [] });
  });
});

describe("typeahead: the last word may still be being typed", () => {
  test("is off by default", () => {
    expect(resolveQuery("clinic sat", vocabulary).area).toBeUndefined();
  });

  test("completes the last word against the last word of a label", () => {
    expect(
      resolveQuery("clinic sat", vocabulary, { partialLast: true }),
    ).toEqual({ category: "clinics", area: "al-satwa", rest: [] });
    expect(
      resolveQuery("satwa clin", vocabulary, { partialLast: true }),
    ).toMatchObject({ category: "clinics", area: "al-satwa" });
  });

  test("needs three letters before it guesses", () => {
    expect(
      resolveQuery("clinic sa", vocabulary, { partialLast: true }).area,
    ).toBeUndefined();
  });

  test("completes the last word of a multi-word label", () => {
    expect(
      resolveQuery("car ren", vocabulary, { partialLast: true }).category,
    ).toBe("car-rental");
  });

  test("an ambiguous prefix completes nothing", () => {
    const two = {
      categories: [
        { slug: "printing", label: "Printing" },
        { slug: "private-tutors", label: "Private Tutors" },
        { slug: "prisms", label: "Prisms" },
      ],
      areas: [],
    };
    expect(resolveQuery("pri", two, { partialLast: true })).toEqual({
      rest: ["pri"],
    });
    expect(resolveQuery("prin", two, { partialLast: true }).category).toBe(
      "printing",
    );
  });

  test("a whole word is never re-read as a prefix of a longer one", () => {
    const bars = {
      categories: [
        { slug: "bars", label: "Bars" },
        { slug: "barbers", label: "Barbers" },
      ],
      areas: [],
    };
    expect(resolveQuery("bar", bars, { partialLast: true }).category).toBe(
      "bars",
    );
  });
});
