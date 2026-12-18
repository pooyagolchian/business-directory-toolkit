/**
 * Meta descriptions for the hub and facet pages.
 *
 * They used to be one clause long ("1,934 restaurants in Dubai, by
 * neighbourhood."), which left the search result and any answer engine quoting
 * it with a count and nothing else. Each one now answers the question the page
 * exists for, in the order a reader needs it: how many, where most of them are,
 * and how old the data is. Every figure is derived from the deployment's own
 * data, so a fork serving another city gets its own numbers (ADR 0005).
 *
 * The retrieval date is in every description on purpose. Local listings change
 * monthly, and a snippet that carries its own date lets anyone who quotes it say
 * when it was true, which is what /llms.txt asks of them anyway.
 *
 * Pure functions with no data access, so they are tested directly; the pages
 * gather the inputs.
 */

/** "A", "A and B", "A, B and C". */
export function listJoin(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function asOf(crawled: string | null): string {
  return crawled ? ` Google Maps data as of ${crawled}.` : "";
}

export function categoryDescription(input: {
  label: string;
  count: number;
  city: string;
  areaCount: number;
  topAreas: string[];
  crawled: string | null;
}): string {
  const { label, count, city, areaCount, topAreas, crawled } = input;
  // The label is used attributively for n=1, so it never has to be inflected
  // into a singular (the reasoning is in category/[l2]/page.tsx).
  if (count === 1)
    return `One ${label.toLowerCase()} listing in ${city}.${asOf(crawled)}`;

  const lead = `${count.toLocaleString()} ${label.toLowerCase()} in ${city}`;
  if (areaCount <= 1 && topAreas[0]) {
    return `${lead}, all in ${topAreas[0]}.${asOf(crawled)}`;
  }
  const spread = topAreas.length
    ? ` across ${areaCount} neighbourhoods, most in ${listJoin(topAreas)}`
    : "";
  return `${lead}${spread}.${asOf(crawled)}`;
}

export function areaDescription(input: {
  area: string;
  count: number;
  city: string;
  categoryCount: number;
  topCategories: string[];
  crawled: string | null;
}): string {
  const { area, count, city, categoryCount, topCategories, crawled } = input;
  if (count === 1) {
    return `The one business listed in ${area}, ${city}.${asOf(crawled)}`;
  }
  // Category labels keep their case here. Lower-casing a list of them turns
  // "IT services" into "it services", and unlike the single-label case above
  // there is no sentence position that makes the capital look wrong.
  const spread = topCategories.length
    ? `, across ${categoryCount} categories, led by ${listJoin(topCategories)}`
    : "";
  return `${count.toLocaleString()} businesses in ${area}, ${city}${spread}.${asOf(crawled)}`;
}

export function areaCategoryDescription(input: {
  label: string;
  count: number;
  area: string;
  city: string;
  crawled: string | null;
}): string {
  const { label, count, area, city, crawled } = input;
  // "with ratings and addresses" because that is what a list row renders. It
  // must not promise phone numbers: rows stopped carrying them on 2026-12-13.
  return `${count.toLocaleString()} ${label.toLowerCase()} in ${area}, ${city}, with ratings and addresses.${asOf(crawled)}`;
}

export function indexDescription(input: {
  noun: "categories" | "neighbourhoods";
  total: number;
  city: string;
  facetCount: number;
  top: Array<{ label: string; count: number }>;
  crawled: string | null;
}): string {
  const { noun, total, city, facetCount, top, crawled } = input;
  const named = top.length
    ? `, largest first: ${listJoin(top.map((t) => `${t.label} (${t.count.toLocaleString()})`))}`
    : "";
  return `${total.toLocaleString()} ${city} businesses in ${facetCount} ${noun}${named}.${asOf(crawled)}`;
}
