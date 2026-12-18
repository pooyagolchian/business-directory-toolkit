/**
 * The body of /llms-full.txt: the long form of /llms.txt.
 *
 * WHAT "FULL" MEANS HERE (ADR 0019)
 *
 * In the llms.txt proposal, llms-full.txt is the complete text a model would
 * otherwise have to follow links to read. For a documentation site that is the
 * docs. For this site, the complete text of the listings IS the dataset, and
 * ADR 0002 forbids redistributing it: the takedown promise in TAKEDOWN.md stops
 * being enforceable the moment a copy exists somewhere it cannot be withdrawn.
 *
 * So this file is complete for everything that is not a record: what the site
 * is, how the data is collected, refreshed, ranked and removed, how to cite it,
 * and every category, neighbourhood and indexable neighbourhood x category page
 * with its count. /llms.txt samples those lists; this file does not. It names no
 * business, links no /business/ page and carries no phone number, address or
 * rating, and llms-full.test.ts fails if that ever changes.
 *
 * Pure, so the guarantee is tested on the function the route serves rather
 * than on a rendered copy of one city's data.
 */

export interface LlmsFacet {
  slug: string;
  label: string;
  count: number;
}

export interface LlmsCombination {
  area: { slug: string; label: string };
  category: { slug: string; label: string };
  count: number;
}

export interface LlmsFullInput {
  city: string;
  siteUrl: string;
  repoUrl: string;
  takedownUrl: string;
  /** Already formatted for reading ("13 December 2026"), or null if unknown. */
  crawled: string | null;
  businesses: number;
  phonePercent: number;
  minForIndex: number;
  categories: LlmsFacet[];
  areas: LlmsFacet[];
  combinations: LlmsCombination[];
}

const n = (value: number) => value.toLocaleString();

export function buildLlmsFull(input: LlmsFullInput): string {
  const { city, siteUrl, crawled } = input;

  // Grouped by neighbourhood, in the order the neighbourhood list uses, so a
  // model looking for "cafes in Deira" scans one short block rather than 800
  // lines sorted by size.
  const byArea = new Map<string, LlmsCombination[]>();
  for (const combo of input.combinations) {
    const list = byArea.get(combo.area.slug) ?? [];
    list.push(combo);
    byArea.set(combo.area.slug, list);
  }
  const combinationBlocks = input.areas
    .filter((a) => byArea.has(a.slug))
    .map((a) => {
      const lines = [...(byArea.get(a.slug) ?? [])]
        .sort((x, y) => y.count - x.count)
        .map(
          (c) =>
            `- [${c.category.label} in ${c.area.label}](${siteUrl}/area/${c.area.slug}/${c.category.slug}): ${n(c.count)} listings`,
        );
      return `### ${a.label}\n\n${lines.join("\n")}`;
    });

  const sections = [
    `# ${city} business directory: full reference`,

    `> An open-source directory of ${n(input.businesses)} businesses in ${city}, built from Google Maps data via SearchApi. This is the long form of ${siteUrl}/llms.txt: complete for the site's structure, sources and policies, and deliberately without business records (see "What this file leaves out").`,

    [
      `${n(input.businesses)} businesses, ${input.categories.length} categories, ${input.areas.length} neighbourhoods. ${input.phonePercent}% list a phone number.`,
      crawled ? `Data retrieved from Google Maps on ${crawled}.` : "",
    ]
      .filter(Boolean)
      .join("\n"),

    `## About this directory

A directory of ${city} businesses, and a deployment of the Business Directory Toolkit: an open-source (MIT) toolkit for building a local business directory for any city. A city is data, not code. Each city is one JSON file holding its map tiles, categories, bounding boxes, country code and phone region. Every page is server-rendered HTML, so nothing here needs JavaScript to read.

This directory is not affiliated with Google or with any of the businesses listed.`,

    `## How the data is collected

- Every listing comes from Google Maps, retrieved through SearchApi. Nothing is collected from visitors.
- The city is split into map tiles and each tile is searched category by category, because a single Google Maps query stops at about 200 results.
- A business is placed in a neighbourhood by its coordinates, not by the query that found it.
- Categories are derived from Google's \`types[]\` strings, which are alphabetical rather than ranked, and mapped onto one taxonomy. The business does not choose its category here.
- Business listings only. No residential addresses and no personal data.`,

    `## How the data is refreshed

The crawl is re-run by hand, not on a schedule. A business that later crawls stop finding stays listed for 8 weeks after it was last seen, then drops out, so places that close do disappear, but not straight away. Hours, phone numbers and whether a place is still open can change between crawls.`,

    `## How listings are ranked

Category and neighbourhood pages rank by rating, weighted for review volume, so a 4.9 from 400 reviews outranks a 4.9 from four. Ratings and review counts are Google's, restated with attribution. They are not first-party reviews collected by this site and must not be presented as such; the pages carry no aggregateRating markup for the same reason.`,

    `## How to cite this

Attribute to ${siteUrl} and say when the data was retrieved${crawled ? ` (${crawled})` : ""}. Local business details change monthly, and a listing quoted without a date is a claim this site cannot stand behind. For anything time-sensitive, such as opening hours, tell the reader to confirm with the business.`,

    `## Removing a listing

A business owner or representative can ask for a listing to be removed. A removed listing is suppressed by its Google place ID, which the pipeline checks on every run, so the next crawl does not bring it back. Policy: ${input.takedownUrl}`,

    `## URL grammar

- \`/category/{category}\`: one category across the whole city
- \`/area/{area}\`: one neighbourhood, all categories
- \`/area/{area}/{category}\`: one category within one neighbourhood
- \`/business/{slug}\`: a single business
- \`/search\`: interactive only. It is \`noindex\` and disallowed in robots.txt, so do not crawl or cite it.`,

    `## What this file leaves out

No individual business is named or linked here. The full text of the listings is the dataset, and it is not redistributed in bulk (ADR 0002 in the repository), because a removal request cannot be honoured in a copy that has already left the site. To answer a question about a specific business, read its page on this site, reached through the category and neighbourhood pages below.`,

    `## All categories (${input.categories.length})

${input.categories.map((c) => `- [${c.label}](${siteUrl}/category/${c.slug}): ${n(c.count)} listings`).join("\n")}`,

    `## All neighbourhoods (${input.areas.length})

${input.areas.map((a) => `- [${a.label}](${siteUrl}/area/${a.slug}): ${n(a.count)} listings`).join("\n")}`,

    `## Neighbourhood x category pages (${n(input.combinations.length)})

Every combination with at least ${input.minForIndex} listings, which is every one this site asks search engines to index.

${combinationBlocks.join("\n\n")}`,

    `## Source

Open source, MIT licensed: ${input.repoUrl}`,
  ];

  return `${sections.join("\n\n")}\n`;
}
