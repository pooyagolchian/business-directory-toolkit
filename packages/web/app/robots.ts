import type { MetadataRoute } from "next";
import { SITE_URL as BASE } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // /search generates unlimited query-string permutations with nothing
        // unique to index — exactly the crawl-budget sink that hurts a
        // programmatic site. Keep crawlers on the pages that matter.
        disallow: ["/search", "/api/"],
      },
      {
        // Meta's AI search indexer was a quarter of all requests and sends no
        // visitors back. The edge also blocks it (ADR 0017); this is the polite
        // half that a well-behaved crawler reads first.
        userAgent: "meta-webindexer",
        disallow: "/",
      },
    ],
    sitemap: `${BASE}/sitemap.xml`,
  };
}
