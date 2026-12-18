import type { MetadataRoute } from "next";
import { SITE_URL as BASE } from "@/lib/site";
import {
  allBusinesses,
  areas,
  categories,
  crawledAt,
  indexableCombinations,
  MIN_FOR_INDEX,
} from "@/lib/data";

/**
 * Only submit what we are willing to have indexed.
 *
 * Padding a sitemap with thin pages wastes crawl budget and teaches Google that
 * the sitemap is unreliable — so the /search route and any area x category page
 * below the threshold are deliberately absent.
 *
 * Google's limit is 50,000 URLs per sitemap; at ~10k businesses this fits in
 * one file, but generateSitemaps() is the split point when it stops fitting.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  // The date the data was retrieved, not the date of the build. Every URL here
  // used to carry the build time, so each deploy told Google that ~25,000 pages
  // had all changed at once. Google ignores lastmod from a sitemap it finds to
  // be consistently wrong, so a false date was worse than none. The pages are
  // rendered from the dataset, so the crawl is when their content last moved.
  const crawled = crawledAt();
  const now = crawled ? new Date(crawled) : new Date();

  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${BASE}/categories`, lastModified: now, priority: 0.8 },
    { url: `${BASE}/areas`, lastModified: now, priority: 0.8 },
    { url: `${BASE}/about`, lastModified: now, priority: 0.3 },
    // Submitted so the takedown route is findable from search too: a business
    // owner looking for "remove my listing" should land on the policy.
    { url: `${BASE}/terms`, lastModified: now, priority: 0.2 },
    { url: `${BASE}/privacy`, lastModified: now, priority: 0.2 },
  ];

  // Filtered on the same threshold as the money pages below. Submitting a URL
  // whose own metadata says noindex teaches Google the sitemap is unreliable,
  // which costs more than the thin page itself ever would.
  const categoryPages: MetadataRoute.Sitemap = categories()
    .filter((c) => c.count >= MIN_FOR_INDEX)
    .map((c) => ({
      url: `${BASE}/category/${c.slug}`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.7,
    }));

  const areaPages: MetadataRoute.Sitemap = areas()
    .filter((a) => a.count >= MIN_FOR_INDEX)
    .map((a) => ({
      url: `${BASE}/area/${a.slug}`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.7,
    }));

  const moneyPages: MetadataRoute.Sitemap = indexableCombinations().map(
    ({ area, category }) => ({
      url: `${BASE}/area/${area.slug}/${category.slug}`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9, // the pages that match how people actually search
    }),
  );

  // Per business, the last crawl that saw it. A listing carried over from an
  // earlier crawl (ADR 0016) has not been refreshed since, and its date says so.
  const businessPages: MetadataRoute.Sitemap = allBusinesses().map((b) => ({
    url: `${BASE}/business/${b.slug}`,
    lastModified: b.lastSeenAt ? new Date(b.lastSeenAt) : now,
    changeFrequency: "monthly",
    priority: 0.6,
  }));

  return [
    ...staticPages,
    ...moneyPages,
    ...categoryPages,
    ...areaPages,
    ...businessPages,
  ];
}
