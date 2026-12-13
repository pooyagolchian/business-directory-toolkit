import Link from "next/link";
import { Search } from "lucide-react";
import { breadcrumbJsonLd, serializeJsonLd } from "@directory/core";

import { crawledAt, formatCrawlDate } from "@/lib/data";
import { SITE_URL } from "@/lib/site";
import { Disclaimer, MakerCredit } from "./about";
import { SearchApiWordmark } from "./search-api-logo";

/**
 * Nav targets: 44px on a phone, 24px from `sm` (WCAG 2.5.8 asks for 24; 44 is
 * where a thumb stops missing). The text was 17px tall before this.
 *
 * The negative margin hands back exactly what the height adds, so the targets
 * grow into the space around the text and the header's layout is unchanged —
 * the nav row is one line at every width this applies to, so no two targets
 * overlap.
 */
const NAV_LINK =
  "-my-3.5 inline-flex min-h-11 items-center hover:text-[var(--fg)] sm:-my-1 sm:min-h-6";

export function Header() {
  return (
    <header className="border-b border-[var(--rule)]">
      {/*
        flex-wrap so the nav drops under the masthead rather than off the edge.
        Measured at 320px before this: the row ran to x=345, so "Source" sat
        behind a horizontal scrollbar — a WCAG 1.4.10 (reflow) failure on every
        page of the site.
      */}
      <div className="mx-auto flex max-w-5xl flex-wrap items-baseline gap-x-8 gap-y-3 px-6 py-5">
        {/* flex-1 below `sm` so the search icon can sit at the masthead's
            right edge, on the line the nav does not use. */}
        <div className="flex flex-1 items-baseline gap-3 sm:flex-none">
          {/*
            A masthead, not a nav item.

            At 22px next to a 12px mono nav the wordmark read as a fourth link
            that happened to be serif. Size is the whole separation here — the
            design has no colour and Instrument Serif has no weight axis — so
            it takes a full step above the section headings to register as the
            one fixed thing on every page.

            Tracking is pulled tighter than the -0.01em the 2xl step carries by
            default. Display serifs are drawn with display spacing already built
            in; at wordmark size the default gaps read as a word that was typed
            rather than one that was set.
          */}
          <Link
            href="/"
            className="font-[family-name:var(--font-display)] text-2xl tracking-[-0.022em] whitespace-nowrap transition-opacity hover:opacity-60"
          >
            Directory
          </Link>
          {/*
            The one mark in a design that otherwise has none — see the
            amendment in docs/adr/0004-design-system.md. It is inside the
            masthead group rather than in the nav because it is a statement
            about what this is built on, not a place to go; the rule and the
            muted ink are what keep it from reading as a fourth link.

            Hidden below `sm` on space alone: at 375px the masthead and nav
            already use the full column. The footer credit carries the
            attribution on small screens.
          */}
          <a
            href="https://www.searchapi.io/"
            className="label hidden min-h-6 items-center gap-2 border-l border-[var(--rule)] pl-3 whitespace-nowrap text-[var(--muted)] transition-opacity hover:opacity-60 sm:flex"
          >
            Built on
            <SearchApiWordmark className="h-[18px] w-auto" />
            <span className="sr-only">SearchApi</span>
          </a>
          {/*
            Search on every page, not only the two that embed the box. Most
            visitors arrive on a listing from a search engine, and the next
            thing they want is usually another listing.

            Two links rather than one restyled: an icon here on a phone, where
            a fifth nav word wraps the nav at 320px, and a word in the nav from
            `sm`. Each is display:none at the other size, so a screen reader
            meets exactly one.
          */}
          <Link
            href="/search"
            aria-label="Search"
            className="-my-2.5 ml-auto inline-flex size-11 items-center justify-center self-center text-[var(--muted)] hover:text-[var(--fg)] sm:hidden"
          >
            <Search aria-hidden="true" strokeWidth={1.5} className="size-5" />
          </Link>
        </div>
        <nav className="label flex flex-wrap gap-x-4 gap-y-1 text-[var(--muted)]">
          <Link
            href="/search"
            // Not NAV_LINK: that sets inline-flex, and two display utilities
            // on one element resolve by stylesheet order, not by intent.
            className="hidden items-center gap-1.5 hover:text-[var(--fg)] sm:-my-1 sm:inline-flex sm:min-h-6"
          >
            <Search aria-hidden="true" strokeWidth={1.5} className="size-3.5" />
            Search
          </Link>
          <Link href="/categories" className={NAV_LINK}>
            Categories
          </Link>
          <Link href="/areas" className={NAV_LINK}>
            Areas
          </Link>
          <Link href="/about" className={NAV_LINK}>
            About
          </Link>
          <a
            href="https://github.com/pooyagolchian/business-directory-toolkit"
            className={NAV_LINK}
          >
            Source
          </a>
        </nav>
      </div>
    </header>
  );
}

const FOOTER_LINK =
  "inline-flex min-h-6 items-center underline underline-offset-4 hover:text-[var(--fg)]";

export function Footer() {
  /*
    The site's only freshness signal, and it goes here because it is true of
    every page: the whole dataset is bundled into the Lambda (ADR 0009), so it
    changes at deploy and at no other time.

    It is a <time> element rather than plain text so the date is machine-readable
    without a second copy in JSON-LD that could drift from what the reader sees.
    Answer engines discount undated local-business content, and local data decays
    monthly — saying nothing was the worse option, and saying "updated today" on
    every render would have been the dishonest one.
  */
  const crawled = crawledAt();

  return (
    <footer className="mt-24 border-t border-[var(--rule)]">
      <div className="mx-auto max-w-5xl px-6 py-8 text-sm text-[var(--muted)]">
        {/*
          What this site is, on every page, because most visitors arrive on a
          listing from search and never see the home page. No heading: in a
          footer of 14px muted text a label above it would only be a kicker,
          and the first words already say what the block is.
        */}
        <div className="max-w-2xl">
          <Disclaimer />
          <MakerCredit className="mt-3" />
        </div>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
          <span>Business listings only. Takedown requests honoured.</span>
          {/*
            The legal pages, on every page, because a business owner arriving
            from search on their own listing needs the takedown route without
            hunting for it. inline-flex + min-h-6 makes each a 24px target
            (WCAG 2.5.8); as inline text these measured under 20px.
          */}
          <Link href="/terms" className={FOOTER_LINK}>
            Terms
          </Link>
          <Link href="/privacy" className={FOOTER_LINK}>
            Privacy
          </Link>
          {crawled && (
            <span>
              Data retrieved from Google Maps on{" "}
              <time dateTime={crawled}>{formatCrawlDate(crawled)}</time>.
            </span>
          )}
          {/* The site's own takedown section rather than TAKEDOWN.md on
              GitHub: a business owner should not need a GitHub page to find
              out how to be removed. The repo doc stays the long form. */}
          <Link href="/terms#takedowns-and-corrections" className={FOOTER_LINK}>
            Request removal
          </Link>
          {/*
            The logo replaces the word here rather than joining it. An underline
            under a wordmark reads as a mistake, so this link drops the footer's
            underline convention and takes the opacity hover the header credit
            uses. `currentColor` means it inherits the muted ink of the footer
            row without a second asset.
          */}
          <span className="ml-auto flex items-center gap-2">
            Data via
            <a
              href="https://www.searchapi.io/"
              className="flex min-h-6 items-center transition-opacity hover:opacity-60"
            >
              <SearchApiWordmark className="h-[18px] w-auto" />
              <span className="sr-only">SearchApi</span>
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
}

/** Consistent page shell: header, constrained column, footer. */
export function Page({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header />
      {/* The skip link's target (app/layout.tsx). tabIndex -1 so focus really
          moves here, and no outline: a ring round the whole page is noise. */}
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-5xl px-6 py-14 outline-none"
      >
        {children}
      </main>
      <Footer />
    </>
  );
}

/**
 * The visible trail AND its BreadcrumbList markup, from one array.
 *
 * They are emitted together deliberately. Marking up a hierarchy the visitor
 * cannot see is a structured-data violation, and two separate call sites would
 * drift — the same reasoning that keeps components/faq.tsx's FAQPage script
 * inside the block it describes.
 *
 * The tier this actually buys something on is /business/<slug>. Those 14,981
 * URLs are flat and state no hierarchy in the path, so the markup is the only
 * place the site says Atlantis is a Hotel in Palm Jumeirah. On the facet tiers
 * Google already reads a trail out of /area/al-barsha/restaurants.
 */
export function Breadcrumbs({
  trail,
}: {
  trail: Array<{ href?: string; label: string }>;
}) {
  const jsonLd = breadcrumbJsonLd(trail, SITE_URL);

  return (
    // leading-6 and mb-6 rather than the label's own 15px line and mb-8: each
    // line is now as tall as a 24px target (WCAG 2.5.8), so a trail that wraps
    // cannot stack two links' targets over each other. Measured against the
    // old trail, the h1 below moved 3px up at 375 and 1px at 1280; a trail
    // that wraps is a few pixels taller, one 24px line per line.
    <nav
      aria-label="Breadcrumb"
      className="label mb-6 leading-6 text-[var(--muted)]"
    >
      {jsonLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      )}
      {trail.map((crumb, i) => (
        <span key={`${crumb.label}-${i}`}>
          {i > 0 && <span className="mx-2">/</span>}
          {crumb.href ? (
            <Link
              href={crumb.href}
              className="inline-flex min-h-6 items-center hover:text-[var(--fg)]"
            >
              {crumb.label}
            </Link>
          ) : (
            <span className="text-[var(--fg)]">{crumb.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function FacetGrid({
  items,
  hrefFor,
}: {
  items: Array<{ slug: string; label: string; count: number }>;
  hrefFor: (slug: string) => string;
}) {
  return (
    <ul className="grid grid-cols-1 gap-px bg-[var(--rule)] sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => (
        <li key={item.slug} className="bg-[var(--bg)]">
          <Link
            href={hrefFor(item.slug)}
            className="flex items-baseline justify-between gap-3 px-5 py-4 transition-opacity hover:opacity-60"
          >
            <span className="min-w-0 truncate text-base">{item.label}</span>
            <span className="tabular shrink-0 text-sm text-[var(--muted)]">
              {item.count.toLocaleString()}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
