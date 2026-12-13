import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Business } from "@directory/core";

/**
 * data.ts reads the bundled dataset off disk and memoises it per module, so
 * `node:fs` is replaced with an in-memory corpus and the module is re-imported
 * for every test. No file is read; the city config "fails" to load, which is
 * the state data.ts already treats as valid (area labels fall back to the slug).
 */
let corpus: Business[] = [];

vi.mock("node:fs", () => ({
  readFileSync: (path: string) => {
    if (String(path).endsWith("businesses.json")) return JSON.stringify(corpus);
    throw new Error(`no fixture for ${String(path)}`);
  },
}));

async function load() {
  vi.resetModules();
  return import("./data");
}

const walkIn = (slug: string, area: string, l2: string): Business => ({
  placeId: `ChIJ${slug}`,
  slug,
  title: slug,
  cityId: "dubai",
  area,
  l2,
  types: [],
  address: "Al Barsha 1 - Dubai",
  lat: 25.11,
  lng: 55.2,
});

/**
 * ProFit Swimming School after its override. `area` still says al-barsha —
 * the tile the crawl found it in — but there is nowhere in Al Barsha to go.
 */
const profit: Business = {
  placeId: "ChIJm2WoykZrXz4R1Kgphukujfg",
  slug: "profit-swimming-school-dubai-aqg83x",
  title: "ProFit Swimming School Dubai",
  cityId: "dubai",
  area: "al-barsha",
  l2: "Schools",
  types: ["Swimming school"],
  serviceArea: "Dubai, UAE — mobile service, by appointment",
};

describe("service-area businesses stay off area surfaces", () => {
  beforeEach(() => {
    corpus = [
      walkIn("al-barsha-school", "al-barsha", "Schools"),
      walkIn("al-barsha-cafe", "al-barsha", "Cafes"),
      profit,
    ];
  });

  test("byArea excludes them", async () => {
    const { byArea } = await load();
    expect(byArea("al-barsha").map((b) => b.slug)).toEqual([
      "al-barsha-school",
      "al-barsha-cafe",
    ]);
  });

  test("byAreaCategory excludes them", async () => {
    const { byAreaCategory } = await load();
    expect(byAreaCategory("al-barsha", "schools").map((b) => b.slug)).toEqual([
      "al-barsha-school",
    ]);
  });

  test("areas() does not count them", async () => {
    const { areas } = await load();
    expect(areas()).toEqual([
      { slug: "al-barsha", label: "Al Barsha", count: 2 },
    ]);
  });

  test("an area holding only service-area businesses is not an area at all", async () => {
    corpus = [profit];
    const { areas } = await load();
    expect(areas()).toEqual([]);
  });

  test("categoriesInArea does not count them", async () => {
    const { categoriesInArea } = await load();
    expect(categoriesInArea("al-barsha")).toContainEqual({
      slug: "schools",
      label: "Schools",
      count: 1,
    });
  });

  test("areasInCategory does not count them", async () => {
    const { areasInCategory } = await load();
    expect(areasInCategory("schools")).toEqual([
      { slug: "al-barsha", label: "Al Barsha", count: 1 },
    ]);
  });

  test("they stay in their category", async () => {
    const { byCategory } = await load();
    expect(byCategory("schools").map((b) => b.slug)).toContain(profit.slug);
  });

  test("typeahead names no neighbourhood for them", async () => {
    const { typeahead } = await load();
    expect(typeahead("profit")).toEqual([
      { slug: profit.slug, title: profit.title, label: "Schools" },
    ]);
  });

  test("search does not match them on the neighbourhood's name", async () => {
    const { search } = await load();
    const slugs = search("barsha").businesses.map((b) => b.slug);
    expect(slugs).toContain("al-barsha-school");
    expect(slugs).not.toContain(profit.slug);
  });
});

describe("search reads category and area words as filters", () => {
  const named = (slug: string, title: string, area: string, l2: string) => ({
    ...walkIn(slug, area, l2),
    title,
  });

  beforeEach(() => {
    corpus = [
      named("satwa-1", "Aster Medical Centre", "al-satwa", "Clinics"),
      named("satwa-2", "Prime Health", "al-satwa", "Clinics"),
      named("satwa-3", "Dr. Ismail Polyclinic", "al-satwa", "Clinics"),
      named("barsha-clinic", "Barsha Medical", "al-barsha", "Clinics"),
      named("satwa-cafe", "Satwa Tea", "al-satwa", "Cafes"),
      // A title that IS the phrase, in another category and area: the name
      // matcher still finds it, so resolving the words never loses a name hit.
      named("phrase", "Clinic Satwa Pharmacy", "al-karama", "Pharmacies"),
      named("life-care", "Life Care", "al-karama", "Pharmacies"),
      { ...profit, slug: "mobile-clinic", area: "al-satwa", l2: "Clinics" },
    ];
  });

  const slugs = (r: { businesses: Business[] }) =>
    r.businesses.map((b) => b.slug).sort();

  test("“clinic satwa” returns every clinic in Al Satwa", async () => {
    const { search } = await load();
    expect(slugs(search("clinic satwa"))).toEqual(
      ["phrase", "satwa-1", "satwa-2", "satwa-3"].sort(),
    );
  });

  test("a whole-title match still ranks first", async () => {
    const { search } = await load();
    expect(search("clinic satwa").businesses[0]?.slug).toBe("phrase");
  });

  test("“clinics in satwa, dubai” is the same question", async () => {
    const { search } = await load();
    // Without the title hit, which only the terse phrasing spells out.
    expect(slugs(search("clinics in satwa, dubai"))).toEqual([
      "satwa-1",
      "satwa-2",
      "satwa-3",
    ]);
  });

  test("an area filter keeps service-area businesses out", async () => {
    const { search } = await load();
    expect(slugs(search("clinic satwa"))).not.toContain("mobile-clinic");
  });

  test("leftover words narrow the filtered set by name", async () => {
    const { search } = await load();
    expect(slugs(search("aster clinic satwa"))).toEqual(["satwa-1"]);
  });

  test("a plural the old substring match missed now finds the category", async () => {
    const { search } = await load();
    // "pharmacies" does not contain "pharmacy", so this used to find only the
    // businesses with the word in their name.
    expect(slugs(search("pharmacy"))).toContain("life-care");
  });

  test("a single category word still finds what it always did", async () => {
    const { search } = await load();
    const hits = slugs(search("clinic"));
    for (const slug of [
      "satwa-1",
      "satwa-2",
      "satwa-3",
      "barsha-clinic",
      "phrase",
      "mobile-clinic",
    ]) {
      expect(hits).toContain(slug);
    }
  });
});

describe("typeahead offers the browse page first", () => {
  beforeEach(() => {
    corpus = [
      walkIn("satwa-1", "al-satwa", "Clinics"),
      walkIn("satwa-2", "al-satwa", "Clinics"),
      walkIn("karama-cafe", "al-karama", "Cafes"),
    ];
  });

  test("category and area together link to the area×category page", async () => {
    const { typeahead } = await load();
    expect(typeahead("clinic satwa")[0]).toEqual({
      slug: "/area/al-satwa/clinics",
      title: "Clinics in Al Satwa",
      label: "2 listings",
      href: "/area/al-satwa/clinics",
    });
  });

  test("completes the word still being typed", async () => {
    const { typeahead } = await load();
    expect(typeahead("clinic sat")[0]?.href).toBe("/area/al-satwa/clinics");
  });

  test("a category alone links to the category page", async () => {
    const { typeahead } = await load();
    expect(typeahead("clinics")[0]).toMatchObject({
      title: "Clinics",
      href: "/category/clinics",
    });
  });

  test("an area alone links to the area page", async () => {
    const { typeahead } = await load();
    expect(typeahead("satwa")[0]).toMatchObject({
      title: "Al Satwa",
      href: "/area/al-satwa",
    });
  });

  test("never links to an area×category page that would 404", async () => {
    const { typeahead } = await load();
    const hrefs = typeahead("clinic karama").map((s) => s.href);
    expect(hrefs).not.toContain("/area/al-karama/clinics");
    expect(hrefs).toContain("/category/clinics");
  });

  test("a business whose name starts with the query outranks the browse link", async () => {
    // "dubai mall" resolves to Malls once the city's name is dropped, but the
    // reader is typing The Dubai Mall's name, not asking for every mall.
    corpus = [
      {
        ...walkIn("dubai-mall", "downtown-dubai", "Malls"),
        title: "Dubai Mall",
      },
      walkIn("other-mall", "al-barsha", "Malls"),
    ];
    const { typeahead } = await load();
    const hits = typeahead("dubai mall");
    expect(hits[0]?.slug).toBe("dubai-mall");
    expect(hits[1]?.href).toBe("/category/malls");
  });

  test("a name word left over means a name query: no browse link", async () => {
    const { typeahead } = await load();
    expect(typeahead("aster clinic").some((s) => s.href)).toBe(false);
  });
});

describe("search never looks a business up by its phone number", () => {
  /*
   * Number in, business out is a lookup on whoever owns the number, and many
   * of these are a sole trader's own mobile. A typed number is plain text: it
   * matches a name that contains it, and nothing else.
   */
  const sole: Business = {
    ...walkIn("sole-trader", "deira", "Salons"),
    title: "Sole Trader Salon",
    phoneRaw: "052 669 4225",
    phoneE164: "+971526694225",
    phoneType: "mobile",
  };
  const office: Business = {
    ...walkIn("office", "deira", "Clinics"),
    title: "Elemental",
    phoneRaw: "04 383 0500",
    phoneE164: "+97143830500",
    phoneType: "landline",
    website: "https://elemental.ae/",
  };

  beforeEach(() => {
    corpus = [sole, office];
  });

  test.each([
    "0526694225",
    "052 669 4225",
    "+971526694225",
    "00971526694225",
    "04 383 0500",
  ])("%s matches nothing", async (q) => {
    const { search } = await load();
    expect(search(q).businesses).toEqual([]);
    expect(search(q).total).toBe(0);
  });

  test("the module no longer exports a phone lookup", async () => {
    const data: Record<string, unknown> = await load();
    expect(data.byPhone).toBeUndefined();
    expect(data.looksLikePhone).toBeUndefined();
    expect(data.phoneQueryToE164).toBeUndefined();
  });

  test("stats() counts only the phones the site publishes", async () => {
    const { stats } = await load();
    expect(stats().withPhone).toBe(1);
  });
});

describe("a number typed into a title or address never reaches the site", () => {
  // The real record: the number is in its name, and so in its slug.
  const laundry: Business = {
    ...walkIn(
      "altaif-laundry-dubai-04-2559562-3vnw39",
      "festival-city",
      "Laundry",
    ),
    placeId: "ChIJd4Va12VnXz4RGJMWqUbL2RA",
    title: "ALTAIF LAUNDRY DUBAI 04-2559562",
    address: "04-4429945 - Wadi Al Safa 5 - Dubai",
    phoneRaw: "04 255 9562",
    phoneE164: "+97142559562",
    phoneType: "landline",
  };

  beforeEach(() => {
    corpus = [laundry];
  });

  test("the title, address and slug come out clean", async () => {
    const { allBusinesses } = await load();
    const [b] = allBusinesses();
    expect(b?.title).toBe("ALTAIF LAUNDRY DUBAI");
    expect(b?.address).toBe("Wadi Al Safa 5 - Dubai");
    expect(b?.slug).toBe("altaif-laundry-dubai-3vnw39");
    // The phone fields are untouched: the reveal button reads them.
    expect(b?.phoneE164).toBe("+97142559562");
  });

  test("the old URL still resolves, as a rename to redirect", async () => {
    const { resolveBusinessSlug } = await load();
    const resolved = resolveBusinessSlug(
      "altaif-laundry-dubai-04-2559562-3vnw39",
    );
    expect(resolved?.canonical).toBe(false);
    expect(resolved?.business.slug).toBe("altaif-laundry-dubai-3vnw39");
  });

  test("search on the digits finds nothing", async () => {
    const { search } = await load();
    expect(search("2559562").total).toBe(0);
    expect(search("4429945").total).toBe(0);
  });
});
