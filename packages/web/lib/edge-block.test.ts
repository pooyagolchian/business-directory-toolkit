import { describe, expect, test } from "vitest";
import { EDGE_BLOCK_INJECTION } from "./edge-block";

/**
 * The injection is a string that SST pastes into the top of the CloudFront
 * viewer-request function, so nothing else exercises it before production.
 * Evaluating it here as a function body runs the same code CloudFront will.
 * It either returns a 403 response or falls through (undefined), and in that
 * case SST's router code runs next.
 */
const run = new Function("event", EDGE_BLOCK_INJECTION) as (
  event: unknown,
) => { statusCode: number } | undefined;

function event(ip: string, userAgent?: string, uri = "/business/x") {
  return {
    viewer: { ip },
    request: {
      uri,
      headers:
        userAgent === undefined ? {} : { "user-agent": { value: userAgent } },
    },
  };
}

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

describe("edge bot block", () => {
  test("blocks the Tencent Cloud scraper range 43.160.0.0/12 at both ends", () => {
    expect(run(event("43.160.0.1", CHROME))?.statusCode).toBe(403);
    expect(run(event("43.172.10.20", CHROME))?.statusCode).toBe(403);
    expect(run(event("43.175.255.255", CHROME))?.statusCode).toBe(403);
  });

  test("leaves addresses just outside the range alone", () => {
    expect(run(event("43.159.255.255", CHROME))).toBeUndefined();
    expect(run(event("43.176.0.0", CHROME))).toBeUndefined();
    expect(run(event("143.172.1.1", CHROME))).toBeUndefined();
  });

  test("blocks meta-webindexer by user agent, case-insensitively", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1; +https://developers.facebook.com/docs/sharing/webmasters/crawler)";
    expect(run(event("57.141.16.52", ua))?.statusCode).toBe(403);
    expect(run(event("57.141.16.52", "Meta-WebIndexer"))?.statusCode).toBe(403);
  });

  test("never blocks a request without a user agent — the site's own ISR revalidation sends none", () => {
    expect(run(event("3.235.243.127"))).toBeUndefined();
  });

  test("lets real visitors and search engines through", () => {
    expect(run(event("91.73.60.155", CHROME))).toBeUndefined();
    expect(
      run(
        event(
          "66.249.66.1",
          "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        ),
      ),
    ).toBeUndefined();
  });

  test("always serves /robots.txt, so a blocked crawler can read its Disallow", () => {
    // RFC 9309: a 4xx on robots.txt means "no restrictions", so blocking it
    // would tell meta-webindexer to keep crawling and keep costing edge requests.
    const ua = "meta-webindexer/1.1";
    expect(run(event("57.141.16.52", ua, "/robots.txt"))).toBeUndefined();
    expect(run(event("43.172.10.20", CHROME, "/robots.txt"))).toBeUndefined();
  });

  test("unwraps an IPv4-mapped IPv6 address before matching the range", () => {
    expect(run(event("::ffff:43.172.1.1", CHROME))?.statusCode).toBe(403);
  });

  test("ignores IPv6 viewers rather than misparsing them", () => {
    expect(run(event("2a03:2880:f800::1", CHROME))).toBeUndefined();
  });
});
