# ADR 0018 — Correct listings from the business's own source, and add businesses the crawl cannot reach

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Two business-owner emails on 2026-12-13 exposed two kinds of listing error that
a re-crawl cannot fix, because the crawl faithfully returns what Google holds.

**ProFit Swimming School is a service-area business with a walk-in address.**
Google shows it at an address in Al Quoz and lists its WhatsApp line as the
phone. Its own contact page (`profitswimming.ae/contact`, read 2026-12-13) gives
a mobile number, a separate WhatsApp number and "All areas in Dubai with private
pools". Every crawl will keep returning the Google data, and the directory would
keep sending parents to a building the school does not have. The `area` on its
record is only the tile whose query surfaced it (ADR 0011,
`0011-area-from-coordinates-not-provenance.md`), so it also appeared on an area
page for a neighbourhood it does not serve from.

**ELEMENTAL Day Surgical Center is absent.** Jumeirah × `clinics` hit its
5-page cap with all 100 slots full, so the business ranks past result 100 for
that query. Re-running the same plan misses it again. Raising the page cap
globally would fix this one business by adding requests to every dense tile in
every city.

Both are cheap to describe and expensive to get wrong. An override that anyone
can request is a way to publish a stranger's phone number under a business's
name. An inclusion that trusts the requester's text is a way to inject a listing
Google does not hold. The decision is mostly about those two doors.

## Decision

**A listing is corrected only to match a source the business itself controls.
A business the crawl cannot reach is fetched individually from Maps, and what is
published comes from Maps, never from the person who asked.**

### Overrides — `packages/core/src/overrides.ts`, `data/overrides.json`

A JSON object keyed by `place_id`. Each entry carries:

- `city`: the id of its `data/cities/<id>.json`. The file is shared by every
  city, but a phone can only be validated against its own city's region, so
  `parseOverrides(json, { city, region, now, suppressed })` checks provenance on
  every entry and phones and labels only on the loading city's. Plan B's
  per-city loading (`docs/superpowers/plans/2026-12-13-uae-multi-city.md`)
  needs nothing more.
- `source` (https) and `verifiedAt` (a real `YYYY-MM-DD`, not in the future).
  One calendar day past UTC is tolerated, because a correct entry written in
  Dubai between 00:00 and 04:00 is already "tomorrow" in UTC.
- Optionally `phone`, `whatsapp` (mobile or landline only; toll-free and
  premium-rate numbers are refused) and `serviceArea: { label }`.

`applyOverrides` runs in `load` **after carry-over**, so fresh and carried
records are both corrected and a correction survives every recrawl. Setting a
`serviceArea` removes `address`, `lat`, `lng`, `accessibility` and the
`on-site-services` flag, and logs each removal.

**The source must be on the business's own domain.** `checkSource` requires the
`source` host to be the crawled `domain` or a subdomain of it. The reason is that
the crawled website link is the one thing a third party cannot fake from
outside: anyone can publish a page saying "ProFit's number is X", but only
ProFit controls `profitswimming.ae`. A crawled domain, or a source, on a shared
platform (`SHARED_HOSTS`: Instagram, Facebook, Linktree, `wixsite.com`,
`business.site` and the like) never counts as "own", because anyone can open a
page there in a minute. The one exception is explicit and reviewable: an entry
may set `sourceKind: "google-business-profile"` (a closed list, `SOURCE_KINDS`)
with a non-empty `reason`. "They told us on WhatsApp" is the requester's own
channel, which is what verification exists to get past, and is not on the list.

Everything else fails the load rather than skipping the entry: unknown fields, a
bad date, an unparseable number, a source off the domain, and an override for a
suppressed `place_id` (a takedown outranks a correction, ADR 0007,
`0007-enforce-the-takedown-promise.md`). A skipped entry looks exactly like an
applied one from the outside. An override for an id not in the dataset is
reported as `unmatched`, not thrown, because the business may simply not be
crawled yet. The policy is stated for business owners in `TAKEDOWN.md`,
"Corrections".

A service-area business is stored with a `serviceArea` label in place of an
address. `packages/pipeline/src/items.ts` writes it to GSI2 partition
`CAT#{l2}#SERVICE-AREA` instead of `CAT#{l2}#AREA#{area}`, and
`packages/web/lib/data.ts` filters it from every area query through
`hasPremises`. It stays on category pages.

### Inclusions — `packages/core/src/inclusions.ts`, `packages/pipeline/src/firecrawl.ts`, `pnpm include`

`data/inclusions.json` is an array of `{ query, cid, city, requestedAt,
locality? }`. It holds a search and an identity, never listing data.

- **`cid` is required**, as a decimal string (a 64-bit CID loses digits as a
  JSON number). A Maps hit is accepted only with Maps' own `exact` or `close`
  name verdict **and** the entry's exact CID, read from `maps_url` or from the
  second half of `feature_id`. Name similarity alone would admit "Elemental Gym".
  The hit must also have a `place_id`, coordinates (area comes from coordinates,
  ADR 0011), pass `isInCity`, and not be permanently closed. At most one hit is
  accepted per entry, and `exact` beats `close` wherever it sits in the list.
- **`pnpm include --dry-run`** prints the request count and credits and needs no
  key. **`--yes`** spends. Each entry is one Firecrawl Maps `businesses/search`
  call at **10 Firecrawl credits** (`FIRECRAWL_CREDITS_PER_SEARCH`), page one
  only. The raw response is archived under `data/raw/<runId>/firecrawl/` before
  anything is parsed; the accepted record, mapped to the crawl's own
  `RawLocalResult` shape, goes to `data/raw/<runId>/inclusions/`.
- **The request id is derived per run date** (`firecrawlRequestId`: query,
  country, locality, `cid` and the UTC day). A retry on the same day replays
  free; a run on a later day is a real fetch. This matters because only a real
  fetch should renew the clock below.
- **On load, an inclusion joins the merge as a carried record, aged from its
  fetch time** (`inclusionBusinesses`, `withInclusions`). It is not a fresh
  sighting: a fresh record is stamped `now` on every load, which would keep a
  closed business alive forever. So an inclusion is subject to ADR 0016's
  56-day window (`0016-carry-over-businesses-between-crawls.md`), and to
  suppression, like any carried record.
- **An inclusion is withdrawn by removing its entry.** `readInclusionArchive`
  only returns archives whose city and CID are still listed, and
  `withdrawnInclusions` removes a previous copy whose `lastSeenAt` is the
  archived run time, so `--carry-over` cannot keep it for another 56 days. A
  copy the crawl itself published carries a load time, not a run time, and is
  left alone.
- Overrides apply to included records as to any other, so a business can be
  both included and corrected.

### Firecrawl is a gap-filler, not a second crawler

At 10 Firecrawl credits per 20-result page against SearchApi's one credit per
request, a city-wide Firecrawl crawl costs about 10x for the same
Google-derived records. It would also turn a SearchApi toolkit into a
two-vendor one. ADR 0005 (`0005-toolkit-not-directory.md`) promises a toolkit
a user can run with one key and their own city; that promise survives because
Firecrawl is optional, off the default path, and spent only on a short
hand-written list. A fork with no `FIRECRAWL_API_KEY` and an empty
`data/inclusions.json` loses nothing. `pnpm include` is gated like every
other spend (`--dry-run`, then `--yes`) and is listed in `CLAUDE.md` hard rule 4.

## Consequences

**Good:**

- A listing wrong on Google can be made right without waiting on Google, and the
  correction survives recrawl, carry-over and re-load. Each entry can be
  re-checked by opening one URL.
- Nobody can inject contact data or a listing by asking. Overrides need the
  business's own domain; inclusions publish what Maps holds for an exact CID.
- A takedown beats both. Suppression is applied to inclusions in the merge and
  refuses an override for the same `place_id`.
- ELEMENTAL costs 10 Firecrawl credits, not +5 requests on every dense tile.
- An inclusion that is never refreshed retires on its own.

**Bad:**

- **Every inclusion needs a real fetch within every 56-day window**, or it
  retires. Because the request id includes the run date, "re-confirming" is a
  genuine 10-credit call each time, and nothing schedules it. Crawls are run by
  hand (ADR 0016's update), so an owner who forgets to run `pnpm include --yes`
  before a long-gap crawl loses the business's page. The load report shows
  the `Inclusions` count; nothing fails on a lapsing one.
- **Overrides put business-published phone numbers in public git.**
  `data/overrides.json` is committed, unlike the suppression list's opaque ids.
  It is within "business listings only" because the numbers are ones the
  business published for exactly this purpose, but they sit in history for good.
  An owner who later asks for removal gets the entry deleted, not the history.
- **Service-area businesses leave every area surface.** `hasPremises` removes
  them from area pages and area search, and `items.ts` leaves the area off their
  typeahead label. Nothing queries `CAT#{l2}#SERVICE-AREA` today, because the web app reads the bundled dataset (ADR 0009). A visitor browsing
  "pools in Al Barsha" will not find a school that serves Al Barsha.
- **A stale correction is only reported.** If an entry is deleted, a carried
  record keeps its service area and WhatsApp line until it retires, and the load
  prints a `WARNING` line (`OverrideResult.stale`) without failing. Nothing
  re-checks that a business's page still says what the entry says; `verifiedAt`
  records when someone last looked.
- **The own-domain rule fails closed for businesses with no website.** A business
  with no crawled domain, or one whose only "website" is an Instagram page,
  cannot be corrected through `source`. It needs the `sourceKind` exception,
  which is one value long.
- **The Firecrawl address format is unconfirmed.** `cityFromAddress` accepts
  both `-` and comma separators because no recorded Firecrawl response fixed
  the format yet. A format it cannot read leaves the record rejected and counted,
  not admitted, so the failure is a missing business rather than a wrong one.
  `opening_hours` is dropped for the same reason: a guessed mapping would publish
  wrong hours.
- **Firecrawl asks the account owner to accept third-party data terms.** The
  tool stops with the dashboard URL and does not work around it.

## Alternatives considered

- **Raise `PAGE_CAP` globally to reach ELEMENTAL.** Rejected. It adds requests to
  every dense tile in every city to find one business, and still would not find
  the next one past result 100.
- **Firecrawl as a full second crawler.** Rejected on cost (about 10x) and on
  ADR 0005's one-key toolkit framing.
- **Take the correction on the requester's word, or from a third-party page.**
  Rejected. It is the impersonation path: anyone can claim to be a business, and
  premium-rate numbers are exactly what someone would slip in.
- **Take the listing data from the email for an inclusion.** Rejected for the
  same reason, and because it would put hand-typed records beside crawled ones.
- **Match an inclusion on name, with the CID optional.** Rejected. "Close" is
  where lookalikes live.
- **Re-fetch inclusions on every load.** Rejected. A load must stay free and
  offline (hard rule 3). The cost is the first Bad item.
- **Overrides as one file per city.** Deferred. A single file keyed by
  `place_id` is simpler to review today; the `city` field keeps the move cheap.
