import {
  formatInternational,
  mapsUrl,
  publicPhone,
  type Business,
} from "@directory/core";
import { encodePhones, type RevealedPhones } from "./phone-token";

/**
 * What the Phone cell on /business/[slug] shows. Pure, so the rules are tested
 * here rather than by rendering a page.
 *
 * - `number`: a phone the site publishes (packages/core/src/public-phone.ts).
 *   It carries no number on purpose: the page renders a "Show phone number"
 *   button over phoneToken() below, and a cell holding the digits would be one
 *   careless `{cell.phone.raw}` away from printing them into the HTML again.
 * - `maps`: the business listed a number the site withholds — most likely a
 *   sole trader's own mobile — so the reader is sent to its Google listing,
 *   where the business decides what is shown.
 * - `website` / `withheld`: the same, for a service-area business. Its page
 *   deliberately has no map (there is no place to open), so a Maps link would
 *   reintroduce exactly the pin its override removed. Its website, a shared
 *   platform included, is the business's own channel; with none, the cell
 *   says the number is withheld rather than "Not listed", which would be false.
 * - `none`: Google's record has no phone at all.
 */
export type PhoneCell =
  | { kind: "number" }
  | { kind: "maps"; href: string }
  | { kind: "website"; href: string }
  | { kind: "withheld" }
  | { kind: "none" };

export function phoneCell(
  business: Business,
  /** The page's canonicalised website link, from businessFacts. */
  website: string | undefined,
): PhoneCell {
  if (publicPhone(business)) return { kind: "number" };
  if (!business.phoneRaw) return { kind: "none" };
  if (business.serviceArea === undefined) {
    return { kind: "maps", href: mapsUrl(business) };
  }
  return website ? { kind: "website", href: website } : { kind: "withheld" };
}

/**
 * The token behind the page's "Show phone number" button, or undefined when
 * there is nothing the page may reveal.
 *
 * Only a number publicPhone publishes goes in. A number hidden by policy gets
 * no token at all — not an empty one — so there is nothing in the page for a
 * decoder to open; its cell keeps the Google Maps or website route above.
 *
 * The WhatsApp line is set only by data/overrides.json, from the business's
 * own contact page, so it is carried even when the Google number is hidden.
 * It is formatted here because the decoder runs in the browser, which must not
 * load libphonenumber's /max metadata to print one line.
 */
export function phoneToken(business: Business): string | undefined {
  const phone = publicPhone(business);
  const payload: RevealedPhones = {};
  if (phone)
    payload.phone = { raw: phone.raw, e164: phone.e164, type: phone.type };
  if (business.whatsappE164) {
    payload.whatsapp = {
      e164: business.whatsappE164,
      display: formatInternational(business.whatsappE164),
    };
  }
  if (!payload.phone && !payload.whatsapp) return undefined;
  return encodePhones(payload, business.slug);
}
