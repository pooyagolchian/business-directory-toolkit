/**
 * The "Is this your business?" link on every listing.
 *
 * A mailto rather than a form: the site has no backend that accepts input, and
 * adding one would mean storing whatever people type into it. Email keeps the
 * request in the owner's inbox, where TAKEDOWN.md already promises to answer it.
 *
 * The same address the legal pages give (content/legal/terms.md). Not
 * env-driven on purpose: those pages name it in prose, so a fork changes both
 * together or neither.
 */
export const LISTING_REQUEST_EMAIL = "hello@pooyagolchian.com";

export interface ListingRequestInput {
  title: string;
  slug: string;
  /** The listing's absolute URL, so the request names the exact page. */
  pageUrl: string;
}

/**
 * A mailto link with the subject and body already filled in.
 *
 * Each part goes through encodeURIComponent on its own. URLSearchParams would
 * write spaces as "+", which several mail clients show literally, and a raw
 * title would let an "&" or "#" in a business name end the subject early. Body
 * lines are joined with CRLF, which RFC 6068 specifies for mailto bodies.
 *
 * The slug is in the subject because titles are not unique — Dubai has dozens
 * of branches with the same name — and the slug is what identifies the record.
 * The body asks how to verify, because a correction is only accepted against
 * the business's own website or Google Business Profile (terms.md).
 */
export function listingRequestMailto({
  title,
  slug,
  pageUrl,
}: ListingRequestInput): string {
  // Opens with TAKEDOWN because that is the subject terms.md and TAKEDOWN.md
  // tell owners to use — one rule, so a request from this link is filed with
  // the ones written by hand.
  const subject = `TAKEDOWN or correction: ${title} (${slug})`;
  const body = [
    `Page: ${pageUrl}`,
    "",
    "What should change (correct a detail, or remove the listing):",
    "",
    "",
    "How we can verify you represent the business (your website or Google Business Profile):",
    "",
  ].join("\r\n");
  return (
    `mailto:${LISTING_REQUEST_EMAIL}` +
    `?subject=${encodeURIComponent(subject)}` +
    `&body=${encodeURIComponent(body)}`
  );
}
