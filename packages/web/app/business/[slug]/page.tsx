import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import {
  businessDescription,
  isolateArabicRuns,
  mapsUrl,
  serializeJsonLd,
} from "@directory/core";
import { Bilingual } from "@/components/bilingual";
import { SITE_URL } from "@/lib/site";
import { listingRequestMailto } from "@/lib/listing-request";
import { phoneCell, phoneToken } from "@/lib/phone-cell";
import { businessFacts, businessJsonLd } from "@/lib/business-jsonld";
import { BusinessList } from "@/components/business-card";
import { OpeningHours } from "@/components/opening-hours";
import { PhoneReveal } from "@/components/phone-reveal";
import { PlaceMap } from "@/components/place-map";
import { TagList } from "@/components/tag-list";
import { byRank } from "@/lib/rows";
import { Breadcrumbs, Page } from "@/components/chrome";
import {
  allBusinesses,
  areaLabel,
  byAreaCategory,
  byCategory,
  cityName,
  cityTimeZone,
  countryCode,
  resolveBusinessSlug,
  slugify,
} from "@/lib/data";

const DAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

/**
 * One cell of the contact card. Renders "Not listed" when it has nothing to say.
 *
 * All four cells always render. A listing with no phone or website used to
 * collapse to two cells, which read as a broken layout rather than as missing
 * data — and said nothing about whether the page or the listing was at fault.
 * "Not listed" states the fact: Google's record for this business has no value.
 */
function Fact({
  label,
  children,
}: {
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="bg-[var(--bg)] p-6">
      <dt className="label text-[var(--muted)]">{label}</dt>
      {children ?? <dd className="mt-2 text-[var(--muted)]">Not listed</dd>}
    </div>
  );
}

/**
 * An address, laid out left-to-right with each Arabic run isolated.
 *
 * NOT `dir="auto"`, which is right for titles and wrong here. 79 addresses in
 * the Dubai corpus open with an Arabic word — Aster Hospital's is
 * "الرفاعة Kuwait Street ,Al Raffa - … - Mankhool - Dubai" — so auto resolved
 * the whole line right-to-left: it right-aligned, and the Latin segments that
 * make up most of it came out in reverse order. An address on an English page
 * is read in the page's direction; the Arabic part is a phrase inside it.
 *
 * Each Arabic run goes in a `<bdi>`, which keeps its letters in their own order
 * and places it as one unit, and carries `lang="ar"` for the same screen-reader
 * reason Bilingual exists. isolateArabicRuns keeps the separators at a run's
 * edges outside the isolate — inside it, "الكرامة - " would draw its dash on
 * the wrong side.
 */
function Address({ text }: { text: string }) {
  return (
    <dd dir="ltr" className="mt-2">
      {isolateArabicRuns(text).map((run, i) =>
        run.lang ? (
          // Derived from one string and never reordered, as in Bilingual.
          <bdi key={i} lang={run.lang}>
            {run.text}
          </bdi>
        ) : (
          run.text
        ),
      )}
    </dd>
  );
}

/**
 * The business for a slug, or a permanent redirect if Google renamed it.
 *
 * Called from BOTH generateMetadata and the page. Metadata can resolve before
 * the body streams, and a redirect thrown once streaming has started degrades
 * to a client-side meta refresh — which search engines do not treat as a 308.
 * Redirecting from the first of the two to run keeps it a real HTTP redirect.
 */
function businessOrRedirect(slug: string) {
  const resolved = resolveBusinessSlug(slug);
  if (!resolved) return undefined;
  if (!resolved.canonical) {
    permanentRedirect(`/business/${resolved.business.slug}`);
  }
  return resolved.business;
}

/**
 * Prerender only the most-reviewed listings at build time.
 *
 * Building all ~10,000 pages would make deploys unmanageable. The long tail
 * renders on first request and is then cached at the edge — which is what keeps
 * the site feeling local despite a us-east-1 origin (ADR 0003).
 */
export async function generateStaticParams() {
  return allBusinesses()
    .slice(0, 500)
    .map((b) => ({ slug: b.slug }));
}

export const dynamicParams = true;
// Rendered once per deploy, then served from cache. The dataset is bundled at
// build (ADR 0009) and takedowns apply at load (ADR 0007), so a timed
// revalidation can only re-render identical HTML. It was 24% of all requests
// before this (ADR 0017).
export const revalidate = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const business = businessOrRedirect(slug);
  if (!business) return { title: "Not found" };

  // A service-area business is in the city, not in the crawl tile that
  // happened to surface it — see `neighbourhood` in the page below.
  const where = business.serviceArea ? undefined : areaLabel(business.area);
  const what = business.l3 ?? business.l2;
  return {
    title: `${business.title} — ${what ?? "Business"} in ${where ?? cityName()}`,
    // Built in core so the length cap and the plural-agreement fix are tested.
    // The old frame here read "Atlantis - The Palm is a hotels in Palm
    // Jumeirah" on 9,102 of these 14,981 pages.
    description: businessDescription({
      title: business.title,
      what,
      area: where,
      city: cityName(),
      // No phone: a snippet is read by every crawler and quoted on results
      // pages, which is exactly the bulk collection the page's reveal button
      // exists to stop. businessDescription still accepts one, for a fork that
      // weighs this differently.
      address: business.address,
    }),
    alternates: { canonical: `/business/${business.slug}` },
  };
}

export default async function BusinessPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const business = businessOrRedirect(slug);
  if (!business) notFound();

  const categorySlug = business.l2 ? slugify(business.l2) : null;
  /**
   * The neighbourhood this page may name, or null when it may name none.
   *
   * A service-area business (data/overrides.json) keeps an `area`, but only as
   * the crawl tile that surfaced it: the coordinates it was derived from were
   * removed because there is nowhere to go. Naming it in the breadcrumb or
   * subtitle would repeat the walk-in claim the override exists to retract,
   * and link to an area page that — by design — does not list this business.
   */
  const neighbourhood = business.serviceArea ? null : areaLabel(business.area);
  /**
   * Recommendations: the same category, the same neighbourhood, ranked.
   *
   * Ordered by rankScore rather than by whatever order the data happened to be
   * in — a recommendation list that leads with a 5.0 from three reviews is
   * worse than none. SearchApi's google_maps_place returns a
   * `people_also_search_for` block that would fill this from Google's own
   * co-visitation data; that is a 1-credit-per-business upgrade to the same
   * slot, not a rewrite.
   */
  /*
    A service-area business gets the same list scoped to the whole city
    instead. It has no neighbourhood to share, and with no list at all its page
    was the one dead end on the site: ProFit Swimming School linked to nothing
    but the Schools category in the breadcrumb.
  */
  const nearby = categorySlug
    ? byRank(
        (neighbourhood
          ? byAreaCategory(business.area, categorySlug)
          : byCategory(categorySlug)
        ).filter((b) => b.placeId !== business.placeId),
      ).slice(0, 6)
    : [];

  // Derived once, rendered below AND marked up — see BusinessFacts.
  const facts = businessFacts(business);
  const { website, accessibility, payments, services } = facts;
  // What the Phone cell shows; the rules are in lib/phone-cell.ts, tested.
  const cell = phoneCell(business, website);
  // The numbers the reveal button may show, as a token — never as text in
  // this page. Undefined for a number hidden by policy (lib/phone-cell.ts).
  const token = phoneToken(business);
  const jsonLd = businessJsonLd(business, facts, {
    siteUrl: SITE_URL,
    city: cityName(),
    countryCode: countryCode(),
    areaName: areaLabel(business.area),
  });

  const hasHours = DAYS.some((d) => business.openHours?.[d]);
  const hasFacts =
    accessibility.length > 0 ||
    payments.length > 0 ||
    services.length > 0 ||
    business.types.length > 0;

  return (
    <Page>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <Breadcrumbs
        trail={[
          { href: "/", label: "Home" },
          ...(neighbourhood
            ? [{ href: `/area/${business.area}`, label: neighbourhood }]
            : []),
          ...(categorySlug && business.l2
            ? [
                {
                  // With no neighbourhood the category page is the parent:
                  // it is the one browse surface a service-area business is on.
                  href: neighbourhood
                    ? `/area/${business.area}/${categorySlug}`
                    : `/category/${categorySlug}`,
                  label: business.l2,
                },
              ]
            : []),
          { label: business.title },
        ]}
      />

      <article>
        <h1
          dir="auto"
          className="font-[family-name:var(--font-display)] text-3xl sm:text-5xl"
        >
          <Bilingual text={business.title} />
        </h1>

        <p className="mt-3 label text-[var(--muted)]">
          {[business.l3, business.l2, neighbourhood]
            .filter(Boolean)
            .join(" · ")}
        </p>

        {/*
          -mx-6 cancels the cells' p-6, so a cell's text starts on the same
          edge as the h1 above and the h2s below while the hairline rules run
          past it to the gutter. With the padding left in place, every fact sat
          24px inside the column — a second left edge for no reason, in a
          design where alignment is most of the hierarchy. At 320px the gutter
          is exactly 24px, so the rules reach the viewport edge and no further.
        */}
        <dl className="-mx-6 mt-10 grid gap-px bg-[var(--rule)] sm:grid-cols-2">
          <Fact label="Phone">
            {cell.kind !== "none" || token ? (
              <>
                {/* Not "Not listed": the business did list a number, and saying
                    otherwise would be false. The Maps link is keyed on
                    place_id, so it opens this business's own Google listing. */}
                {(cell.kind === "maps" || cell.kind === "website") && (
                  <dd className="mt-2 text-xl">
                    <a
                      href={cell.href}
                      className="underline underline-offset-4"
                      rel="nofollow noopener noreferrer"
                      target="_blank"
                    >
                      {cell.kind === "maps"
                        ? "Call via Google Maps"
                        : "Contact via their website"}
                    </a>
                  </dd>
                )}
                {(cell.kind === "maps" ||
                  cell.kind === "website" ||
                  cell.kind === "withheld") && (
                  <dd className="mt-2 text-sm text-[var(--muted)]">
                    This number may be personal, so it is not shown here.
                  </dd>
                )}
                {/* A published number, a WhatsApp line from an override, or
                    both — behind a click, so the HTML holds neither. Only the
                    token and the slug it is keyed to cross to the client. */}
                {token && (
                  <PhoneReveal
                    token={token}
                    seed={business.slug}
                    label={
                      cell.kind === "number"
                        ? "Show phone number"
                        : "Show WhatsApp number"
                    }
                  />
                )}
              </>
            ) : undefined}
          </Fact>

          <Fact label="Rating">
            {business.rating !== undefined ? (
              <>
                <dd className="tabular mt-2 text-xl">
                  {business.rating.toFixed(1)}
                  {business.reviews !== undefined && (
                    <span className="text-base text-[var(--muted)]">
                      {" "}
                      from {business.reviews.toLocaleString()} reviews
                    </span>
                  )}
                </dd>
                <dd className="mt-2 text-sm text-[var(--muted)]">
                  Rating from Google, not collected here.
                </dd>
              </>
            ) : undefined}
          </Fact>

          {/*
            A service-area business has no premises, so the cell states where it
            works instead of where it is, and offers no map: there is no place
            to open. Otherwise the link is keyed on place_id, so Maps opens this
            business's own listing rather than a bare pin at its coordinates.
          */}
          <Fact label={business.serviceArea ? "Service area" : "Address"}>
            {business.serviceArea ? (
              <dd className="mt-2">{business.serviceArea}</dd>
            ) : business.address ? (
              <>
                <Address text={business.address} />
                <dd className="mt-2">
                  <a
                    href={mapsUrl(business)}
                    // inline-flex + min-h-6: as inline text it measured 19px,
                    // under the 24px WCAG 2.5.8 asks of a target.
                    className="inline-flex min-h-6 items-center text-sm underline underline-offset-4"
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Open in Maps
                  </a>
                </dd>
              </>
            ) : undefined}
          </Fact>

          <Fact label="Website">
            {facts.websiteWithheld ? (
              // Mostly wa.me links, each spelling out a mobile number, so
              // printing one would undo the reveal button (businessFacts).
              <dd className="mt-2 text-[var(--muted)]">
                Its link contains a phone number, so it is not shown here.
              </dd>
            ) : website ? (
              <dd className="mt-2">
                {/* inline-block so the target is the 24px line box, not the
                    22px glyph box; it carries the truncation itself, since an
                    atomic box inside a truncating parent clips without an
                    ellipsis. */}
                <a
                  href={website}
                  className="inline-block max-w-full truncate align-top underline underline-offset-4"
                  rel="nofollow noopener noreferrer"
                  target="_blank"
                >
                  {business.domain ?? business.website}
                </a>
              </dd>
            ) : undefined}
          </Fact>
        </dl>

        {/* Renders nothing without a key or for a service-area business —
            the rules live in lib/place-map.ts, where they are tested. Only
            the three fields it reads are passed: a client component's props
            are serialised into the page, and the whole record would ship. */}
        <PlaceMap
          business={{
            placeId: business.placeId,
            title: business.title,
            serviceArea: business.serviceArea,
          }}
          className="mt-12"
        />

        {/*
          One rhythm for every section: 48px above a section, 16px from its
          heading to what it heads, 12px between a section's caveat and its
          list. More space above a heading than below is what binds the heading
          to its own content rather than to the section before it.

          From lg the hours sit beside the other facts instead of above them.
          Stacked, a seven-row table of short times left the right half of a
          976px column empty and pushed everything else a screen further down.

          Equal columns, not a narrower hours column, because of the card
          above: its right-hand cells start at the column's midpoint, and with
          gap-12 the second column here starts there too (to within half a
          pixel). A 28rem hours column put the facts 17px left of the RATING
          and WEBSITE labels — two edges a few hundred pixels apart, which in
          this design reads as a mistake. The table keeps its max-w-md, so the
          times stay close to their days.

          The two-column template applies only when both sides have something
          in them, so a listing with no hours does not leave an empty column.
        */}
        {(hasHours || hasFacts) && (
          <div
            className={`mt-12 grid gap-12 ${hasHours && hasFacts ? "lg:grid-cols-2" : ""}`}
          >
            {hasHours && (
              <section>
                <h2 className="font-[family-name:var(--font-display)] text-2xl">
                  Opening hours
                </h2>
                {/* Only the seven day strings cross to the client, not the
                    record — the same rule as PlaceMap's props above. */}
                <OpeningHours
                  openHours={Object.fromEntries(
                    DAYS.flatMap((d) => {
                      const value = business.openHours?.[d];
                      return value ? [[d, value]] : [];
                    }),
                  )}
                  timeZone={cityTimeZone()}
                />
              </section>
            )}

            {hasFacts && (
              <div className="grid content-start gap-12">
                {accessibility.length > 0 && (
                  <section>
                    <h2 className="font-[family-name:var(--font-display)] text-2xl">
                      Accessibility
                    </h2>
                    <p className="mt-4 max-w-xl text-[var(--muted)]">
                      Reported on Google by this business. Absence of a feature
                      here means it was not reported, not that it is missing —
                      confirm before travelling.
                    </p>
                    <TagList items={accessibility} className="mt-3" />
                  </section>
                )}

                {(payments.length > 0 || services.length > 0) && (
                  <section>
                    <h2 className="font-[family-name:var(--font-display)] text-2xl">
                      Payments and services
                    </h2>
                    {/* Self-contained on purpose: this used to open "As with
                        accessibility", on pages that have no accessibility
                        section for it to refer to. */}
                    <p className="mt-4 max-w-xl text-[var(--muted)]">
                      Reported on Google by this business. An option missing
                      from this list was not reported, which is not the same as
                      refused.
                    </p>
                    <TagList
                      items={[...payments, ...services]}
                      className="mt-3"
                    />
                  </section>
                )}

                {business.types.length > 0 && (
                  <section>
                    <h2 className="font-[family-name:var(--font-display)] text-2xl">
                      Categories on Google
                    </h2>
                    <p className="mt-4 max-w-xl text-[var(--muted)]">
                      Google returns these unranked and alphabetised. The
                      taxonomy above is derived from them.
                    </p>
                    <TagList items={business.types} className="mt-3" />
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        {/*
          The route TAKEDOWN.md and the terms promise, on the page it concerns.
          Muted and small: it is for one reader in thousands, and it must not
          read as part of the listing's own facts above.
        */}
        <p className="mt-12 text-sm text-[var(--muted)]">
          <a
            href={listingRequestMailto({
              title: business.title,
              slug: business.slug,
              pageUrl: `${SITE_URL}/business/${business.slug}`,
            })}
            className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-[var(--fg)]"
          >
            Is this your business? Correct or remove it
          </a>
          <span aria-hidden="true" className="mx-2">
            ·
          </span>
          <Link
            href="/terms#takedowns-and-corrections"
            className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-[var(--fg)]"
          >
            How requests are handled
          </Link>
        </p>

        {nearby.length > 0 && business.l2 && (
          <section className="mt-12">
            <h2 className="font-[family-name:var(--font-display)] text-2xl">
              Other {business.l2.toLowerCase()} in {neighbourhood ?? cityName()}
            </h2>
            <BusinessList businesses={nearby} />
            <Link
              href={
                neighbourhood
                  ? `/area/${business.area}/${categorySlug}`
                  : `/category/${categorySlug}`
              }
              className="mt-4 label inline-flex min-h-6 items-center text-[var(--muted)] hover:text-[var(--fg)]"
            >
              See all →
            </Link>
          </section>
        )}
      </article>
    </Page>
  );
}
