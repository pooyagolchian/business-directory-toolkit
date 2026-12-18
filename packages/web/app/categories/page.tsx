import type { Metadata } from "next";
import { Breadcrumbs, Page } from "@/components/chrome";
import { FilterableFacetGrid } from "@/components/filterable";
import { categories, cityName, crawledAt, formatCrawlDate } from "@/lib/data";
import { indexDescription } from "@/lib/seo-copy";

export async function generateMetadata(): Promise<Metadata> {
  const all = categories();
  const crawled = crawledAt();
  return {
    title: "All categories",
    description: indexDescription({
      noun: "categories",
      // The sum of the facets, not stats().businesses: a listing with no
      // category is in none of them, so the overall count would
      // overstate what this page links to.
      total: all.reduce((sum, f) => sum + f.count, 0),
      city: cityName(),
      facetCount: all.length,
      top: all.slice(0, 3),
      crawled: crawled ? formatCrawlDate(crawled) : null,
    }),
    alternates: { canonical: "/categories" },
  };
}

export default function CategoriesPage() {
  const all = categories();
  return (
    <Page>
      <Breadcrumbs
        trail={[{ href: "/", label: "Home" }, { label: "Categories" }]}
      />
      <h1 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl">
        {all.length} categories
      </h1>
      <div className="mt-8">
        <FilterableFacetGrid
          items={all}
          hrefPrefix="/category"
          noun="categories"
          placeholder="Filter categories — try spa, pharmacy, laundry"
        />
      </div>
    </Page>
  );
}
