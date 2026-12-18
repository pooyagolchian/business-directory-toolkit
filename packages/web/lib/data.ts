import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  Business,
  QueryVocabulary,
  ResolvedQuery,
  ResolvedSlug,
  SlugIndex,
} from "@directory/core";
import {
  buildSlugIndex,
  publicPhone,
  resolveQuery,
  resolveSlug,
  toCategorySlug,
  toSlug,
} from "@directory/core";
import { withoutPhoneText } from "./phone-text";

/**
 * Data access for the site.
 *
 * Every query below is a linear scan of the crawl output, loaded once per
 * container. That is Milestone 1's stopgap, not the architecture — this
 * package has no DynamoDB client at all — and the dataset itself is never
 * committed (ADR 0002).
 *
 * The signatures are kept index-shaped so Milestone 2 can swap the backend
 * without rewriting a single page. Each one already has a table index waiting
 * for it, written by packages/pipeline:
 *
 *   bySlug / byArea / byCategory  -> GSI2  CAT#{l2}#AREA#{area}
 *   typeahead                     -> PFX#{prefix} partitions
 *
 * There is deliberately no phone lookup. Search used to take a number and
 * return the business behind it, which for a sole trader's mobile is a lookup
 * on a person. See packages/pipeline/src/items.ts.
 */

let businessCache: Business[] | null = null;
let areaNameCache: Map<string, string> | null = null;

/**
 * Resolve a bundled data file.
 *
 * Everything the site reads is copied into `.data/` by scripts/bundle-data.mjs,
 * which runs at both `predev` and `prebuild`, and reaches the server bundle via
 * `outputFileTracingIncludes` in next.config.ts.
 *
 * There is deliberately no fallback to the repo root, and the single static
 * path is the whole point. Next traces the files a route needs by reading the
 * source: a path it cannot resolve statically makes it give up and wildcard the
 * directory instead. With a `process.cwd()/../..` fallback here it did exactly
 * that — `page.js.nft.json` listed 1,679 files, 1,400 of them raw crawl archive
 * carrying 20,226 verbatim Google review snippets, some naming individual
 * employees. None of it is read by any code, all of it would have shipped
 * inside the Lambda, and republishing it is the thing packages/core/src/reviews.ts
 * refuses to do on purpose.
 */
function dataFile(bundled: string): string {
  return join(process.cwd(), ".data", bundled);
}

function scrubPhoneText(b: Business): Business {
  const title = withoutPhoneText(b.title);
  const address = b.address && withoutPhoneText(b.address);
  if (title === b.title && address === b.address) return b;
  // A number in the title is in the slug too ("altaif-laundry-dubai-04-2559562-
  // 3vnw39"), and so in every URL, link and the sitemap. Re-deriving it from
  // the clean title keeps the place_id suffix, so the old URL still resolves
  // and 308s here through the same path as a Google rename (resolveSlug).
  const slug = title === b.title ? b.slug : toSlug(title, b.placeId);
  return {
    ...b,
    title,
    slug: slug.endsWith(b.slug.slice(-7)) ? slug : b.slug,
    ...(address !== undefined && { address }),
  };
}

export function allBusinesses(): Business[] {
  if (businessCache) return businessCache;
  try {
    // Numbers typed into the title or address come out here, once, so no
    // page, row, markup or search sees them (lib/phone-text.ts). The phone
    // fields themselves are untouched: the reveal button and the counts read
    // them.
    businessCache = (
      JSON.parse(
        readFileSync(dataFile("businesses.json"), "utf8"),
      ) as Business[]
    ).map(scrubPhoneText);
  } catch {
    // No crawl has run yet. An empty directory is a valid state — pages render
    // an honest empty state rather than crashing the build.
    businessCache = [];
  }
  return businessCache;
}

/**
 * Human-readable neighbourhood names, from the committed city config.
 *
 * DIRECTORY_CITY selects which city this deployment serves, so the same app
 * builds for any city the toolkit supports (ADR 0005).
 */
export const CITY_ID = process.env.DIRECTORY_CITY ?? "dubai";

export function areaNames(): Map<string, string> {
  if (areaNameCache) return areaNameCache;
  areaNameCache = new Map();
  try {
    const parsed = JSON.parse(readFileSync(dataFile("city.json"), "utf8")) as {
      tiles: Array<{ id: string; name: string }>;
    };
    for (const tile of parsed.tiles) areaNameCache.set(tile.id, tile.name);
  } catch {
    /* fall back to the slug itself */
  }
  return areaNameCache;
}

export function areaLabel(area: string): string {
  return areaNames().get(area) ?? titleCase(area);
}

let cityNameCache: string | null = null;

/**
 * The city this deployment serves, by name.
 *
 * Read from the committed city config rather than written into copy, because
 * ADR 0005 says a city is data: the homepage description, the OG card and the
 * JSON-LD all need this string, and a fork must not inherit "Dubai" from any of
 * them. Falls back to the id so an unconfigured deployment still renders.
 */
export function cityName(): string {
  if (cityNameCache) return cityNameCache;
  try {
    const parsed = JSON.parse(readFileSync(dataFile("city.json"), "utf8")) as {
      name?: string;
    };
    cityNameCache = parsed.name ?? titleCase(CITY_ID);
  } catch {
    cityNameCache = titleCase(CITY_ID);
  }
  return cityNameCache;
}

/**
 * The date this deployment's corpus was last crawled: the newest `lastSeenAt`
 * in the dataset, falling back to the city config's verification block
 * ("2026-08-20") for a dataset loaded before carry-over existed, or null if
 * this city has never been crawled.
 *
 * Why the data and not the config: the config date is set by hand, and after
 * the 2026-11-22 re-crawl it went on claiming "20 August 2026" for a set where
 * 20,586 of 23,898 listings were retrieved that day. `lastSeenAt` is stamped by
 * load only when a crawl actually returned the business (ADR 0016), so the
 * newest one is the last real retrieval — and it cannot be refreshed by a
 * deploy, only by a crawl.
 *
 * Local business data decays monthly, and answer engines discount undated local
 * content. The site had no freshness signal anywhere: no dateModified, no
 * visible "last updated", no <time> element on any route. This is the honest
 * one to publish, because it is the date the data was actually retrieved rather
 * than the date the page was rendered — a render timestamp would refresh itself
 * every deploy while the underlying listings sat still, which is the dishonest
 * version of this signal.
 */
export function crawledAt(): string | null {
  if (crawledAtCache !== undefined) return crawledAtCache;
  let newest: string | undefined;
  for (const business of allBusinesses()) {
    // ISO 8601 UTC strings order correctly as plain strings.
    if (business.lastSeenAt && (!newest || business.lastSeenAt > newest)) {
      newest = business.lastSeenAt;
    }
  }
  if (newest) {
    crawledAtCache = newest.slice(0, 10);
    return crawledAtCache;
  }
  try {
    const parsed = JSON.parse(readFileSync(dataFile("city.json"), "utf8")) as {
      verification?: { crawledAt?: string };
    };
    crawledAtCache = parsed.verification?.crawledAt ?? null;
  } catch {
    crawledAtCache = null;
  }
  return crawledAtCache;
}

let crawledAtCache: string | null | undefined;

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * "2026-08-20" -> "20 August 2026".
 *
 * Formatted from the string's own parts rather than through Date. Parsing a
 * bare ISO date yields UTC midnight, and any locale-aware formatter then
 * renders it a day early in every timezone behind UTC — which, for a site whose
 * whole audience sits at UTC+4, would be wrong in the one place it is read.
 */
export function formatCrawlDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  const name = MONTHS[Number(month) - 1];
  // `day` must be validated, not merely present. A full timestamp splits to
  // "20T10:00:00Z", and Number() of that is NaN — which rendered as
  // "NaN August 2026" in the footer of every page. The city config carries a
  // bare date today, but `pnpm cities generate` writes ISO timestamps, so the
  // shape this receives is one config change away from being wrong.
  const dayNumber = Number(day);
  if (!year || !name || !Number.isInteger(dayNumber) || dayNumber < 1) {
    return iso;
  }
  return `${dayNumber} ${name} ${year}`;
}

let countryCodeCache: string | null | undefined;

/**
 * ISO 3166-1 alpha-2 for the city this deployment serves, from its own config.
 *
 * "AE" was a literal in the LocalBusiness markup. On a toolkit whose central
 * claim is that a city is data (ADR 0005), a hard-coded country code means a
 * fork crawling Lisbon publishes every Portuguese address as Emirati.
 */
export function countryCode(): string | null {
  if (countryCodeCache !== undefined) return countryCodeCache;
  try {
    const parsed = JSON.parse(readFileSync(dataFile("city.json"), "utf8")) as {
      countryCode?: string;
    };
    countryCodeCache = parsed.countryCode ?? null;
  } catch {
    countryCodeCache = null;
  }
  return countryCodeCache;
}

let timeZoneCache: string | undefined;

/**
 * The IANA timezone opening hours are read in, from the city config.
 *
 * The config does not carry one yet — every SearchApi result has a `timezone`
 * field, but the city schema has never stored it — so Dubai's zone is the
 * fallback for now. That is a hard-coded city, which ADR 0005 forbids
 * downstream, and it is confined to this one line on purpose: adding
 * `"timezone"` to data/cities/<id>.json is the fix, and this function already
 * prefers it.
 */
export function cityTimeZone(): string {
  if (timeZoneCache !== undefined) return timeZoneCache;
  try {
    const parsed = JSON.parse(readFileSync(dataFile("city.json"), "utf8")) as {
      timezone?: string;
    };
    timeZoneCache = parsed.timezone ?? "Asia/Dubai";
  } catch {
    timeZoneCache = "Asia/Dubai";
  }
  return timeZoneCache;
}

function titleCase(slug: string): string {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Category slug.
 *
 * One definition, in core, because the search facets have to produce byte-identical
 * slugs to the ones already in /category/ URLs — two implementations would
 * drift and take every category link with them.
 */
export const slugify = toCategorySlug;

// ---------------------------------------------------------------- lookups

let slugIndex: SlugIndex<Business> | undefined;

/** Exact slug match only. Pages that may receive a renamed slug use resolveBusinessSlug. */
export function getBySlug(slug: string): Business | undefined {
  const resolved = resolveBusinessSlug(slug);
  return resolved?.canonical ? resolved.business : undefined;
}

/**
 * Exact slug, or a business Google renamed since the URL was published.
 *
 * `canonical: false` means the slug's readable half is stale and the caller
 * should permanently redirect to `business.slug`. The index is built once per
 * server instance, like the dataset cache it reads from.
 */
export function resolveBusinessSlug(
  slug: string,
): ResolvedSlug<Business> | undefined {
  slugIndex ??= buildSlugIndex(allBusinesses());
  return resolveSlug(slug, slugIndex);
}

/**
 * Whether a business belongs on a neighbourhood surface at all.
 *
 * A service-area business (data/overrides.json) has no premises: its address
 * and coordinates were removed because customers cannot go there. Its `area`
 * is still set — it is the crawl tile that happened to surface it, and the
 * rest of the record expects one — but an area is a claim about where a
 * business IS, derived from coordinates it no longer has. Listing ProFit
 * Swimming School under Al Barsha is the exact error its owner wrote in about,
 * so every area-scoped query below asks this first. Category pages do not:
 * the business really is a school, it just comes to you.
 */
function hasPremises(b: Business): boolean {
  return b.serviceArea === undefined;
}

export function byArea(area: string): Business[] {
  return allBusinesses().filter((b) => b.area === area && hasPremises(b));
}

export function byCategory(l2Slug: string): Business[] {
  return allBusinesses().filter((b) => b.l2 && slugify(b.l2) === l2Slug);
}

export function byAreaCategory(area: string, l2Slug: string): Business[] {
  return allBusinesses().filter(
    (b) =>
      b.area === area && hasPremises(b) && b.l2 && slugify(b.l2) === l2Slug,
  );
}

// ---------------------------------------------------------------- facets

/**
 * Below this many listings, a facet page has nothing to say and stays out of the
 * index — reachable, crawlable, but not submitted and not indexable.
 *
 * One definition, because it was three: area/[area]/[l2] enforced it, sitemap.ts
 * declared its own copy and applied it to ONE of its three facet loops, and the
 * /category and /area hubs enforced it nowhere — so nine categories and four
 * neighbourhoods with one or two listings were indexable at priority 0.7,
 * carrying descriptions like "1 catering in Dubai, by neighbourhood."
 *
 * Thirteen URLs of ~15,900 is not a thin-content emergency. It is fixed here so
 * the rule the code already states in a comment — "thousands of one-result pages
 * drag down a whole domain, not just themselves" — is actually the rule the code
 * applies, on every tier, from one constant.
 */
export const MIN_FOR_INDEX = 3;

export interface Facet {
  slug: string;
  label: string;
  count: number;
}

let categoryCache: Facet[] | null = null;
let areaCache: Facet[] | null = null;

/**
 * Both facet lists are memoised, and the reason is the root layout.
 *
 * It emits the Organization/WebSite graph on EVERY page, and that calls
 * stats(), which calls categories() and areas() — each a full linear scan of
 * the 14,981-record corpus. Measured: stats() is ~7ms, so the 1,413 pages
 * prerendered at build spent ~10s doing nothing but rescanning, and every
 * on-demand render and ISR revalidation pays it again.
 *
 * A copy is returned rather than the cached array itself. The scan is the
 * expensive part; copying 81 entries is not, and handing out the cache would
 * let one caller's in-place `.sort()` silently reorder every other caller's
 * facets.
 */
export function categories(): Facet[] {
  if (categoryCache) return [...categoryCache];
  const counts = new Map<string, { label: string; count: number }>();
  for (const b of allBusinesses()) {
    if (!b.l2) continue;
    const slug = slugify(b.l2);
    const entry = counts.get(slug) ?? { label: b.l2, count: 0 };
    entry.count++;
    counts.set(slug, entry);
  }
  categoryCache = [...counts.entries()]
    .map(([slug, v]) => ({ slug, label: v.label, count: v.count }))
    .sort((a, b) => b.count - a.count);
  return [...categoryCache];
}

export function areas(): Facet[] {
  if (areaCache) return [...areaCache];
  const counts = new Map<string, number>();
  for (const b of allBusinesses()) {
    if (!hasPremises(b)) continue;
    counts.set(b.area, (counts.get(b.area) ?? 0) + 1);
  }
  areaCache = [...counts.entries()]
    .map(([slug, count]) => ({ slug, label: areaLabel(slug), count }))
    .sort((a, b) => b.count - a.count);
  return [...areaCache];
}

export function categoriesInArea(area: string): Facet[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const b of byArea(area)) {
    if (!b.l2) continue;
    const slug = slugify(b.l2);
    const entry = counts.get(slug) ?? { label: b.l2, count: 0 };
    entry.count++;
    counts.set(slug, entry);
  }
  return [...counts.entries()]
    .map(([slug, v]) => ({ slug, label: v.label, count: v.count }))
    .sort((a, b) => b.count - a.count);
}

export interface Combination {
  area: { slug: string; label: string };
  category: { slug: string; label: string };
  count: number;
}

/**
 * Every neighbourhood x category page this site asks to have indexed.
 *
 * One definition for the three places that enumerate them: sitemap.ts,
 * /llms.txt and /llms-full.txt. Each used to carry its own copy of this loop,
 * and a page that one lists and another omits is a page the site is
 * contradicting itself about.
 */
export function indexableCombinations(): Combination[] {
  const out: Combination[] = [];
  for (const area of areas()) {
    for (const category of categoriesInArea(area.slug)) {
      if (category.count < MIN_FOR_INDEX) continue;
      out.push({
        area: { slug: area.slug, label: area.label },
        category: { slug: category.slug, label: category.label },
        count: category.count,
      });
    }
  }
  return out;
}

export function areasInCategory(l2Slug: string): Facet[] {
  const counts = new Map<string, number>();
  for (const b of byCategory(l2Slug)) {
    if (!hasPremises(b)) continue;
    counts.set(b.area, (counts.get(b.area) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([slug, count]) => ({ slug, label: areaLabel(slug), count }))
    .sort((a, b) => b.count - a.count);
}

// ---------------------------------------------------------------- search

/** Strip diacritics and case so "Trèsind" matches a plain "tresind" query. */
function fold(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

export interface SearchResult {
  businesses: Business[];
  total: number;
}

/**
 * The words this directory already knows the meaning of: its own category and
 * neighbourhood names, plus the city's name as a word that adds nothing.
 */
function vocabulary(): QueryVocabulary {
  return {
    categories: categories(),
    areas: areas(),
    stopwords: [cityName()],
  };
}

/**
 * Whether a business satisfies the browse half of a resolved query: in the
 * category, in the area, and carrying every leftover word somewhere in its name
 * or categories.
 */
function matchesResolved(b: Business, resolved: ResolvedQuery): boolean {
  if (resolved.category && (!b.l2 || slugify(b.l2) !== resolved.category)) {
    return false;
  }
  // hasPremises for the same reason byArea asks it: a service-area business is
  // not in the neighbourhood its crawl tile is named after.
  if (resolved.area && (b.area !== resolved.area || !hasPremises(b))) {
    return false;
  }
  if (resolved.rest.length === 0) return true;
  const haystack = fold(
    [b.title, b.l3 ?? "", b.l2 ?? "", ...b.types].join(" "),
  );
  return resolved.rest.every((word) => haystack.includes(word));
}

/**
 * Every business matching a query, in relevance order.
 *
 * Two matchers, OR-ed. The phrase matcher scores the whole query against each
 * title, category and area name — the only reading this had until "clinic
 * satwa" returned 2 businesses beside an /area/al-satwa/clinics page listing 68.
 * The browse matcher resolves category and area words into filters first
 * (packages/core/src/query.ts) and matches only what is left as a name.
 *
 * OR rather than replacing one with the other, so resolving a word can only add
 * results: a business whose NAME is the query still ranks first, a one-word
 * query finds at least what it always did, and a resolver that misreads a word
 * costs some extra rows rather than the listing somebody typed the name of.
 *
 * Deliberately uncapped. The page shows 50 at a time, but the filters and their
 * counts run over the whole match set — "restaurant" matches 1,496 businesses,
 * and a filter that saw only the rendered 50 would be narrowing 3% of the
 * answer while looking like it narrowed all of it. Truncation is the caller's
 * decision, taken after filtering, by paginate().
 */
export function search(query: string): SearchResult {
  const trimmed = query.trim();
  if (!trimmed) return { businesses: [], total: 0 };

  // A typed phone number is plain text like any other query: it matches a
  // name that contains those digits and nothing else. Nothing below reads a
  // phone field, on purpose — see the note at the top of this file.
  const needle = fold(trimmed);
  const resolved = resolveQuery(trimmed, vocabulary());
  const browsing = Boolean(resolved.category || resolved.area);
  const scored: Array<{ business: Business; score: number }> = [];

  for (const b of allBusinesses()) {
    const title = fold(b.title);
    let score = 0;
    if (title === needle) score = 1000;
    else if (title.startsWith(needle)) score = 500;
    else if (title.includes(needle)) score = 250;
    else if (b.l2 && fold(b.l2).includes(needle)) score = 100;
    else if (b.l3 && fold(b.l3).includes(needle)) score = 100;
    else if (b.types.some((t) => fold(t).includes(needle))) score = 50;
    // Only for a business with premises: a service-area one is not in the
    // neighbourhood its crawl tile is named after (see hasPremises).
    else if (hasPremises(b) && fold(areaLabel(b.area)).includes(needle)) {
      score = 25;
    }
    // Ranked as a category match: below any title hit, above a stray type.
    if (score < 100 && browsing && matchesResolved(b, resolved)) score = 100;
    if (score === 0) continue;
    // Popularity breaks ties, so a well-reviewed match outranks an obscure one.
    scored.push({
      business: b,
      score: score + Math.log10((b.reviews ?? 0) + 1),
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return {
    businesses: scored.map((s) => s.business),
    total: scored.length,
  };
}

export interface Suggestion {
  slug: string;
  title: string;
  label: string;
  /**
   * Set only on a browse suggestion — a category, area, or area×category page.
   * A business suggestion leaves it out and links to /business/<slug>.
   */
  href?: string;
}

/**
 * The browse page a query names outright, if it names one.
 *
 * Only when EVERY word resolved: "aster clinic" is somebody looking for Aster,
 * and offering them all clinics above it would be answering a different
 * question. The area×category link is checked against the data, because that
 * route 404s for a pair with no listings.
 */
function browseSuggestion(prefix: string): Suggestion | undefined {
  const resolved = resolveQuery(prefix, vocabulary(), { partialLast: true });
  if (resolved.rest.length > 0) return undefined;
  const { category, area } = resolved;
  const categoryLabel = categories().find((c) => c.slug === category)?.label;

  if (category && area && categoryLabel) {
    const count = byAreaCategory(area, category).length;
    if (count > 0) {
      return {
        slug: `/area/${area}/${category}`,
        title: `${categoryLabel} in ${areaLabel(area)}`,
        label: `${count.toLocaleString()} ${count === 1 ? "listing" : "listings"}`,
        href: `/area/${area}/${category}`,
      };
    }
  }
  if (category && categoryLabel) {
    const count = byCategory(category).length;
    return {
      slug: `/category/${category}`,
      title: categoryLabel,
      label: `${count.toLocaleString()} ${count === 1 ? "listing" : "listings"}`,
      href: `/category/${category}`,
    };
  }
  if (area) {
    const count = byArea(area).length;
    return {
      slug: `/area/${area}`,
      title: areaLabel(area),
      label: `${count.toLocaleString()} ${count === 1 ? "listing" : "listings"}`,
      href: `/area/${area}`,
    };
  }
  return undefined;
}

/** Search-as-you-type. Mirrors the PFX# partitions the loader writes. */
export function typeahead(prefix: string, limit = 8): Suggestion[] {
  const needle = fold(prefix.trim());
  if (needle.length < 2) return [];

  const browse = browseSuggestion(prefix);

  const starts: Business[] = [];
  const contains: Business[] = [];
  for (const b of allBusinesses()) {
    const title = fold(b.title);
    if (title.startsWith(needle)) starts.push(b);
    else if (title.includes(needle)) contains.push(b);
    if (starts.length >= limit) break;
  }

  const byReviews = (a: Business, b: Business) =>
    (b.reviews ?? 0) - (a.reviews ?? 0);

  const businesses = [...starts.sort(byReviews), ...contains.sort(byReviews)]
    .slice(0, browse ? limit - 1 : limit)
    .map((b) => ({
      slug: b.slug,
      title: b.title,
      label: [b.l2, hasPremises(b) ? areaLabel(b.area) : undefined]
        .filter(Boolean)
        .join(" · "),
    }));
  if (!browse) return businesses;
  if (!leansOnCityName(prefix)) return [browse, ...businesses];
  // "dubai mall" resolves to Malls only because the city's name is dropped as
  // a filler word — and that is exactly how a name like The Dubai Mall reads.
  // So when the city's name did the work, businesses whose names start with
  // what was typed come first and the browse link follows them.
  const named = Math.min(starts.length, businesses.length);
  return [...businesses.slice(0, named), browse, ...businesses.slice(named)];
}

/** Whether a query only resolves completely because the city's name was dropped. */
function leansOnCityName(prefix: string): boolean {
  const strict = resolveQuery(
    prefix,
    { ...vocabulary(), stopwords: [] },
    { partialLast: true },
  );
  return strict.rest.length > 0;
}

export function stats() {
  const all = allBusinesses();
  return {
    businesses: all.length,
    // Published phones only (publicPhone), so "N% list a phone number" is a
    // claim a reader can check on the pages.
    withPhone: all.filter((b) => publicPhone(b) !== null).length,
    categories: categories().length,
    areas: areas().length,
  };
}
