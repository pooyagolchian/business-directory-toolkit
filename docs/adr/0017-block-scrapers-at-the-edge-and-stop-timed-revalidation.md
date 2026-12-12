# ADR 0017 — Block scrapers at the edge, and stop revalidating pages that cannot change

- **Status:** Accepted
- **Date:** 2026-12-12

## Context

On 2026-12-11 the AWS account's free tier for Lambda requests and SQS requests
(1M each per month) was exhausted, and CloudFront Functions stood at 1.96M of
2M. The site was the cause. CloudWatch for 2026-12-11 showed 143k CloudFront
requests a day on the production distribution, against **139k invocations of
the server function**. Nearly every request was reaching the origin, with about
46k messages a day on the revalidation queue.

There were no access logs, so the traffic could not be attributed. CloudFront
standard logging (v2, delivered to S3) was switched on for a sample. In ten
minutes, 1,192 requests broke down as follows:

| Share    | Source                                                              | What it was                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 33%      | 347 addresses in `43.172–43.173.x`, 24 different Chrome user agents | One scraper. `whois` puts the range in `43.160.0.0/12`, held by Aceville Pte Ltd, Tencent Cloud's Singapore entity. Most of its requests were `?_rsc=` URLs that returned 404, and a 404 is never cached. |
| 23%      | `meta-webindexer` from `57.141.x` (Meta Platforms)                  | Meta's AI search indexer, walking `/business/*`.                                                                                                                                                          |
| 24%      | `HEAD` with no user agent, from AWS `us-east-1` addresses           | **The site requesting itself.** This is the ISR revalidation that `revalidate = 86_400` triggers on every stale page.                                                                                     |
| the rest | Real browsers and other crawlers                                    |                                                                                                                                                                                                           |

The third row is waste whoever is visiting. The dataset is copied into the
server function at build time (ADR 0009,
`0009-bundle-the-dataset-into-the-lambda.md`). Takedowns are applied on the load
path (ADR 0007, `0007-enforce-the-takedown-promise.md`). No page reads the clock;
only `sitemap.ts` does. A timed revalidation can therefore only re-render
byte-identical HTML, and with 25,153 URLs in the sitemap and crawlers touching
most of them daily, it ran on roughly every page every day.

## Decision

**Turn the scraper and Meta's indexer away in the CloudFront viewer-request
function, and render the four dynamic page routes once per deploy.**

- `packages/web/lib/edge-block.ts` exports `EDGE_BLOCK_INJECTION`, which
  `sst.config.ts` passes to the `Nextjs` component as
  `edge.viewerRequest.injection`. SST places it ahead of its own router code. It
  returns `403` when the viewer address is IPv4 inside `43.160.0.0/12`, or when
  the user agent matches `/meta-webindexer/i`. A missing user agent never matches,
  because the revalidation traffic in the sample sends none.
  `packages/web/lib/edge-block.test.ts` runs the injected string as a function
  body, so it is exercised the way CloudFront will run it.
- `packages/web/app/robots.ts` adds `Disallow: /` for `meta-webindexer`. It is
  the polite half: a compliant crawler stops asking, and the edge rule covers
  the time until it re-reads the file.
- `revalidate` goes from `86_400` to `false` on `/area/[area]`,
  `/area/[area]/[l2]`, `/category/[l2]` and `/business/[slug]`.
  `dynamicParams` stays `true`, so a page outside `generateStaticParams` still
  renders on first request and is then cached until the next deploy.

## Consequences

### Good

- A blocked request is answered at the edge and never invokes the server
  function, so it never queues a revalidation or writes to the cache bucket.
  In the sample that covered 56% of requests.
- The site stops calling itself. That removes the 24% `HEAD` traffic, and with
  it the revalidation queue's work and the cache writes behind it.
- The block list is a reviewed constant with a test, not a console setting that
  drifts away from the code.

### Bad

- **A blocked request still costs a CloudFront request and a CloudFront Function
  invocation.** The function runs on every request already, so this ADR does
  nothing for the Functions tier that was at 1.96M of 2M. It only saves what sits
  behind the edge.
- **Address blocking is a guess about the future.** `43.160.0.0/12` is a whole
  cloud provider's block, chosen from a ten-minute sample. A real visitor on a
  Tencent Cloud VPN gets a bare 403 with no explanation. A scraper that moves to
  another provider is not caught at all.
- **A data change now reaches visitors only through a deploy, and only if the
  deploy invalidates CloudFront.** That includes a takedown. Pages are cached at
  the edge with `s-maxage=31536000`, so a deploy whose invalidation silently fails
  keeps serving a removed business. Before this change, the daily revalidation
  would have healed that within a day. The site therefore sets
  `invalidation: { paths: "all", wait: true }`, so a stalled invalidation fails
  the deploy rather than passing it silently.
- **Native IPv6 is not matched.** IPv4-mapped addresses (`::ffff:43.x`) are
  unwrapped, but Tencent's IPv6 ranges were absent from the sample, so a scraper
  that switches address family gets through.
- **The list is this deployment's, not the toolkit's.** It is injected only on
  the reference production stage (no `DIRECTORY_SITE_URL` set). A fork opts in
  with `DIRECTORY_EDGE_BLOCK=on`, ideally with a list drawn from its own logs.
  `/robots.txt` is always served, because RFC 9309 reads a 4xx there as "no
  restrictions" and the Disallow would never reach the crawler it names.
- **The `?_rsc=` 404s are still unexplained.** Real browsers get them as well as
  the scraper, which points to a compatibility problem between Next 16.4 and
  SST 4.17.2's adapter, not anything bot-related. Blocking the scraper hides most
  of the cost without fixing the cause.

## Alternatives considered

- **AWS WAF with Bot Control.** Rejected on cost: the web ACL, the rule and the
  Bot Control subscription come to more each month than the traffic it would stop.
- **Block by user agent only.** Rejected: the largest source forges a different
  Chrome string from each of hundreds of addresses.
- **A longer timed revalidation, such as a week.** Rejected: it still re-renders
  identical HTML, just less often. `false` matches how the data actually changes.
- **Rate limiting by address.** Deferred. CloudFront Functions keep no state
  between requests, so it would need WAF; the same cost objection applies.
- **Fix the `?_rsc=` 404s.** Deferred to separate work, because it is a
  correctness bug for real visitors and needs its own diagnosis.
