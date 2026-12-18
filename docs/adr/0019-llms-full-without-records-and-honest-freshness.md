# ADR 0019: Publish llms-full.txt as a full map with no records, and date pages by the crawl

- **Status:** Accepted
- **Date:** 2026-12-19
- **Amends:** the `/llms.txt` route's own note that there would never be an `llms-full.txt`

## Context

`/llms.txt` is a short map for language models. It samples the corpus: the 40
largest categories and neighbourhoods and the 60 densest neighbourhood x
category pages, then points at `sitemap.xml` for the rest. Its route said there
would never be an `llms-full.txt`, because in the llms.txt proposal that file
is the complete text a model would otherwise follow links to read, and for this
site the complete text of the listings is the dataset. ADR 0002 forbids
redistributing it, and the takedown promise stops being enforceable once a copy
exists that cannot be withdrawn.

That left models with two bad options for the full structure of the site: a
sample, or a sitemap of ~25,000 bare URLs with no labels, counts or policy.

Two smaller problems turned up in the same audit of the live site on
2026-12-19:

- Every sitemap URL carried the build time as `lastmod`, so each deploy claimed
  that every page had changed at once. Google ignores `lastmod` from a sitemap
  whose dates prove unreliable.
- Hub and facet descriptions were one clause long: "1,934 restaurants in Dubai,
  by neighbourhood." and "Browse Dubai businesses by category." A search
  snippet or an answer engine quoting one got a count and nothing else, and no
  date.

## Decision

**`/llms-full.txt` is complete for everything that is not a record.** It holds
the site's sourcing, refresh, ranking, citation and takedown policy in full,
and every category, neighbourhood and indexable neighbourhood x category page
with its count, grouped by neighbourhood. It names no business, links no
`/business/` page and carries no phone number, address or rating. A section
titled "What this file leaves out" says so and says why. `lib/llms-full.test.ts`
fails if a business link or a phone-shaped string ever appears in it.

The body is built by a pure function (`lib/llms-full.ts`) so that guarantee is
tested on the function the route serves. `/llms.txt` links to it.

**One list of indexable combinations.** `indexableCombinations()` in
`lib/data.ts` replaces three copies of the same loop, in `sitemap.ts`,
`/llms.txt` and now `/llms-full.txt`. A page that one of them lists and another
omits is a page the site contradicts itself about.

**Sitemap `lastmod` comes from the data.** A business page uses its record's
`lastSeenAt`, the last crawl that saw it. A record carried over by ADR 0016 has
not been refreshed since, and its date says so. Every other page uses the crawl
date from `crawledAt()`. On the 2026-12-13 dataset that is 20,586 business
pages dated by that crawl and 3,312 carried-over pages with an older date,
instead of every URL dated by the build.

**Descriptions answer first and carry their date.** `lib/seo-copy.ts` builds
the category, neighbourhood, combination and index descriptions: how many, where
most of them are or which categories lead, and "Google Maps data as of" the
crawl date. Every figure comes from the deployment's own data, so a fork gets
its own city's numbers (ADR 0005). The combination description still promises
only what a list row renders: ratings and addresses, never phone numbers.

## Consequences

- A model can read the full structure of the site in one request (about 136 KB
  for Dubai, measured on the 2026-12-13 dataset) without the site handing out
  its records. A model that wants a specific business still has to read that
  business's page, which is the page a takedown removes.
- `llms-full.txt` grows with the number of indexable combinations (1,133 for
  Dubai). A city several times larger would make it large enough to want
  splitting. It is not split now, because no consumer of the format is
  documented to read more than one file.
- The llms.txt proposal is unratified, and no major AI crawler is documented as
  requesting either path. Both files are cheap, and neither should be described
  as a traffic lever.
- `lastmod` now changes only when a crawl is deployed. A deploy that changes
  page templates but not data leaves every date as it was. That is correct for
  the content Google cares about, but it means a template-only fix is not
  signalled through the sitemap.
- Descriptions are longer, up to about 160 characters. Google may still rewrite
  any of them.
