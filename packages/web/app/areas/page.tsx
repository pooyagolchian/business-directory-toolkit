import type { Metadata } from "next";
import { Breadcrumbs, Page } from "@/components/chrome";
import { FilterableFacetGrid } from "@/components/filterable";
import { areas, cityName, crawledAt, formatCrawlDate } from "@/lib/data";
import { indexDescription } from "@/lib/seo-copy";

export async function generateMetadata(): Promise<Metadata> {
  const all = areas();
  const crawled = crawledAt();
  return {
    title: "All neighbourhoods",
    description: indexDescription({
      noun: "neighbourhoods",
      // The sum of the facets, not stats().businesses: a listing with no
      // premises in a neighbourhood is in none of them, so the overall count would
      // overstate what this page links to.
      total: all.reduce((sum, f) => sum + f.count, 0),
      city: cityName(),
      facetCount: all.length,
      top: all.slice(0, 3),
      crawled: crawled ? formatCrawlDate(crawled) : null,
    }),
    alternates: { canonical: "/areas" },
  };
}

export default function AreasPage() {
  const all = areas();
  return (
    <Page>
      <Breadcrumbs trail={[{ href: "/", label: "Home" }, { label: "Areas" }]} />
      <h1 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl">
        {all.length} neighbourhoods
      </h1>
      <div className="mt-8">
        <FilterableFacetGrid
          items={all}
          hrefPrefix="/area"
          noun="neighbourhoods"
          placeholder="Filter neighbourhoods — try marina, deira"
        />
      </div>
    </Page>
  );
}
