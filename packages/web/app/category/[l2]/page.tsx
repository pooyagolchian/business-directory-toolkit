import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FilterableBusinessList } from "@/components/filterable";
import { byRank, toRow } from "@/lib/rows";
import { Breadcrumbs, FacetGrid, Page } from "@/components/chrome";
import { Faq } from "@/components/faq";
import { buildFaq, itemListJsonLd, serializeJsonLd } from "@directory/core";
import { SITE_URL } from "@/lib/site";
import {
  areasInCategory,
  byCategory,
  categories,
  cityName,
  MIN_FOR_INDEX,
} from "@/lib/data";

export async function generateStaticParams() {
  return categories().map((c) => ({ l2: c.slug }));
}

/**
 * How many rows to hand the client filter.
 *
 * The filter narrows what is on the page, so the page has to hold enough to be
 * worth narrowing — but shipping 1,164 restaurants as JSON to filter in the
 * browser is a payload, not a feature. Beyond this, the real search is offered.
 */
const PAGE_SIZE = 120;

export const dynamicParams = true;
// Rendered once per deploy, then served from cache. The dataset is bundled at
// build (ADR 0009) and takedowns apply at load (ADR 0007), so a timed
// revalidation can only re-render identical HTML. It was 24% of all requests
// before this (ADR 0017).
export const revalidate = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ l2: string }>;
}): Promise<Metadata> {
  const { l2 } = await params;
  const facet = categories().find((c) => c.slug === l2);
  if (!facet) return { title: "Not found" };
  return {
    title: `${facet.label} in ${cityName()}`,
    // Formatted, and phrased so n=1 does not need a singular. This read
    // "1 catering in Dubai" before.
    //
    // "One <label> listing" rather than "the one <singular label>", because
    // deriving a singular from a taxonomy label means guessing at English
    // morphology with a regex: `.replace(/s$/, "")` turns "Buses" into "Buse"
    // and leaves mass nouns like "Catering" untouched only by luck. The label
    // is used attributively instead, so the count noun carries the number and
    // the label is never inflected at all.
    description:
      facet.count === 1
        ? `One ${facet.label.toLowerCase()} listing in ${cityName()}.`
        : `${facet.count.toLocaleString()} ${facet.label.toLowerCase()} in ${cityName()}, by neighbourhood.`,
    alternates: { canonical: `/category/${l2}` },
    // Same guard the money pages have carried all along. Nine categories have
    // fewer than three listings; they stay reachable and out of the index.
    ...(facet.count < MIN_FOR_INDEX && {
      robots: { index: false, follow: true },
    }),
  };
}

export default async function CategoryPage({
  params,
}: {
  params: Promise<{ l2: string }>;
}) {
  const { l2 } = await params;
  const facet = categories().find((c) => c.slug === l2);
  if (!facet) notFound();

  const businesses = byCategory(l2);
  const areaFacets = areasInCategory(l2);
  const faq = buildFaq({ city: cityName(), category: facet.label, businesses });

  // AFTER the slice, deliberately. This page knows two numbers about itself —
  // facet.count, which can be 1,164, and PAGE_SIZE, which is 120 — and only the
  // second is true of the document a crawler fetches. Marking up the larger one
  // would be the same class of false claim as publishing Google's ratings as
  // first-party review data, which this codebase already refuses to do.
  const rows = byRank(businesses).slice(0, PAGE_SIZE).map(toRow);
  const itemList = itemListJsonLd(
    rows.map((r) => ({ name: r.title, url: r.href })),
    SITE_URL,
    { name: `${facet.label} in ${cityName()}` },
  );

  return (
    <Page>
      {itemList && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(itemList) }}
        />
      )}

      <Breadcrumbs
        trail={[
          { href: "/", label: "Home" },
          { href: "/categories", label: "Categories" },
          { label: facet.label },
        ]}
      />

      <h1 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl">
        {facet.label} in {cityName()}
      </h1>
      <p className="mt-3 text-[var(--muted)]">
        <span className="tabular">{facet.count.toLocaleString()}</span> listings
        across <span className="tabular">{areaFacets.length}</span>{" "}
        {areaFacets.length === 1 ? "neighbourhood" : "neighbourhoods"}.
      </p>

      {areaFacets.length > 1 && (
        <section className="mt-10">
          <h2 className="label text-[var(--muted)]">By neighbourhood</h2>
          <div className="mt-3">
            <FacetGrid
              items={areaFacets}
              hrefFor={(slug) => `/area/${slug}/${l2}`}
            />
          </div>
        </section>
      )}

      <section className="mt-12">
        {/*
          The heading is rendered by the list, because it follows the sort:
          "Listings" by default, "Top rated" only once the reader sorts by
          rating. It was a fixed "Top rated" over a list ordered by byRank() —
          and before that "Most reviewed", which was false the same way:
          measured on /category/restaurants, 73 of the 120 rows shown are NOT
          among the 120 most reviewed (ADR 0010).
        */}
        <FilterableBusinessList
          rows={rows}
          noun="shown"
          heading="visible"
          intro={
            <p>
              Showing {rows.length} of {facet.count.toLocaleString()}, ranked by
              rating and weighted for review volume — so a 4.9 from 400 reviews
              outranks a 4.9 from four. Narrow by neighbourhood above, or filter
              this list.
            </p>
          }
          placeholder={`Filter the ${rows.length} shown`}
          searchAllHref={`/search?q=${encodeURIComponent(facet.label)}`}
          facetLinks={areaFacets.map((a) => ({
            label: `${facet.label} in ${a.label}`,
            match: a.label,
            href: `/area/${a.slug}/${l2}`,
            count: a.count,
          }))}
        />
      </section>
      <Faq entries={faq} />
    </Page>
  );
}
