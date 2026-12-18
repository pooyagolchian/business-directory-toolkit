import {
  areas,
  categories,
  cityName,
  crawledAt,
  formatCrawlDate,
  indexableCombinations,
  MIN_FOR_INDEX,
  stats,
} from "@/lib/data";
import { buildLlmsFull } from "@/lib/llms-full";
import { REPO_URL, SITE_URL, TAKEDOWN_URL } from "@/lib/site";

/**
 * /llms-full.txt: the long form of /llms.txt, with no business records in it.
 * What it holds and why it stops there is in lib/llms-full.ts and ADR 0019.
 */
export const dynamic = "force-static";

export function GET() {
  const s = stats();
  const crawled = crawledAt();

  const body = buildLlmsFull({
    city: cityName(),
    siteUrl: SITE_URL,
    repoUrl: REPO_URL,
    takedownUrl: TAKEDOWN_URL,
    crawled: crawled ? formatCrawlDate(crawled) : null,
    businesses: s.businesses,
    phonePercent: Math.round((100 * s.withPhone) / Math.max(s.businesses, 1)),
    minForIndex: MIN_FOR_INDEX,
    categories: categories(),
    areas: areas(),
    combinations: indexableCombinations(),
  });

  return new Response(body, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
