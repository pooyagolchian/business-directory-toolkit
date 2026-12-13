// `/max` metadata is required: the default (`min`) build does not carry the
// number-type ranges needed to tell a UAE landline from a mobile.
import {
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js/max";

export type PhoneType = "landline" | "mobile" | "unknown";

export interface NormalizedPhone {
  /** Exactly as the API returned it, so a listing stays auditable. */
  raw: string;
  /** E.164, e.g. "+97145776680". */
  e164: string;
  type: PhoneType;
}

/**
 * The Google Maps engine returns phone numbers in local format
 * ("04 577 6680", "052 253 3290"), never E.164. Everything downstream — tel:
 * links, telephone markup, the load's coverage gate — needs a single canonical
 * form.
 *
 * Returns null rather than guessing when the number is unparseable or belongs
 * to another country.
 */
export function normalizePhone(
  raw: string | null | undefined,
  region: CountryCode,
): NormalizedPhone | null {
  if (!raw || raw.trim() === "") return null;

  const parsed = parsePhoneNumberFromString(raw, region);

  // The country check matters: a +44 number parses as valid GB, and coercing
  // it into the crawled region would silently publish a wrong number. The
  // region is required rather than defaulted for the same reason — a silent
  // "AE" default would quietly mangle every number in a Manchester crawl.
  if (!parsed || !parsed.isValid() || parsed.country !== region) return null;

  const kind = parsed.getType();
  const type: PhoneType =
    kind === "MOBILE"
      ? "mobile"
      : kind === "FIXED_LINE"
        ? "landline"
        : "unknown";

  return { raw, e164: parsed.number, type };
}

/**
 * An E.164 number grouped for reading: "+971524064982" -> "+971 52 406 4982".
 *
 * For numbers that only exist in E.164 — a WhatsApp line from
 * data/overrides.json has no "as Google returned it" form to show. Displayed
 * bare, twelve unbroken digits sat under a grouped phone number and read as a
 * different kind of thing. International rather than national format, because
 * a WhatsApp number is mostly dialled from abroad.
 *
 * An unparseable input comes back unchanged: still readable, never blank.
 */
export function formatInternational(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}
