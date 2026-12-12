/**
 * Code SST injects at the top of the site's CloudFront viewer-request function
 * (`edge.viewerRequest.injection` in sst.config.ts). A blocked request is
 * answered at the edge, so it never reaches the server Lambda, the
 * revalidation queue or the cache bucket. See docs/adr/0017.
 *
 * It is a string because CloudFront Functions run their own JavaScript runtime
 * (cloudfront-js-2.0), not Node. Keep it to plain syntax that runtime accepts,
 * and keep it self-contained: it is pasted into SST's handler as a function
 * body, so `event` is in scope and a `return` ends the request.
 *
 * Who is blocked, from a CloudFront access-log sample on 2026-12-12:
 *
 *   43.160.0.0/12   Aceville Pte Ltd, Tencent Cloud Singapore. One scraper on
 *                   ~350 rotating addresses with ~24 forged Chrome user agents,
 *                   a third of all traffic. It ignores robots.txt and its user
 *                   agent is meaningless, so it can only be matched by address.
 *   meta-webindexer Meta's AI search indexer, about a quarter of traffic. It
 *                   identifies itself, and robots.txt disallows it as well;
 *                   blocking here covers the time before it re-reads robots.txt.
 *
 * A request with no user agent is never blocked on that basis. The site's own
 * ISR revalidation sends none.
 *
 * Native IPv6 is not matched: Tencent's v6 ranges were absent from the sample,
 * so a scraper that switches address family gets through (ADR 0017, "Bad").
 *
 * This list describes the reference deployment's traffic, not anyone else's,
 * so sst.config.ts injects it only there. A fork turns it on deliberately.
 */
export const EDGE_BLOCK_INJECTION = `
  // robots.txt is always served. RFC 9309 reads a 4xx on it as "no
  // restrictions", so blocking it would hide the very Disallow that is meant
  // to take a named crawler off the edge for good.
  if (event.request.uri !== "/robots.txt") {
    // An IPv4-mapped IPv6 viewer (::ffff:43.172.1.1) is the same address.
    var blockIp = ((event.viewer && event.viewer.ip) || "").replace(/^::ffff:/i, "");
    var blockOctets = blockIp.split(".");
    if (blockOctets.length === 4 && blockOctets[0] === "43") {
      var blockSecond = parseInt(blockOctets[1], 10);
      if (blockSecond >= 160 && blockSecond <= 175) {
        return { statusCode: 403, statusDescription: "Forbidden" };
      }
    }
    var blockUa = event.request.headers["user-agent"];
    if (blockUa && /meta-webindexer/i.test(blockUa.value)) {
      return { statusCode: 403, statusDescription: "Forbidden" };
    }
  }
`;
