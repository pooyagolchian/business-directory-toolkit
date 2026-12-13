/**
 * Verified listing corrections.
 *
 * Some listings are wrong on Google in a way no recrawl can fix, because the
 * crawl faithfully returns what Google holds. A mobile swim school shows a
 * walk-in address it does not have; its WhatsApp line is listed as the phone.
 * `data/overrides.json` records the correction once, and the load applies it
 * on every run, after carry-over, so fresh and carried records are both fixed.
 *
 * Every entry must name the business's own published page (`source`) and the
 * day someone checked it (`verifiedAt`). That is the whole policy: we correct a
 * listing only to match what the business itself publishes, never on a
 * third party's say-so, and a reviewer can re-check any entry by opening one
 * URL. See TAKEDOWN.md, "Corrections".
 *
 * Unlike the suppression list this file does hold contact details, but only
 * ones the business publishes for exactly this purpose. That keeps it inside
 * the "business listings only" rule.
 */
import type { CountryCode } from "libphonenumber-js";
import { normalizePhone } from "./phone";
import type { Business } from "./types";

/**
 * Where a correction was verified, when it was not the business's own site.
 *
 * A closed list on purpose. Each kind is a source the business controls and a
 * third party cannot write to; "they told us on WhatsApp" is the requester's
 * own channel, which is exactly what verification exists to get past.
 */
export const SOURCE_KINDS = ["google-business-profile"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export interface Override {
  /** The city config id this entry belongs to, e.g. "dubai". */
  city: string;
  /** The business's own page the correction was read from. https only. */
  source: string;
  /** YYYY-MM-DD the source was checked. A real date, never in the future. */
  verifiedAt: string;
  /**
   * Set, with `reason`, only when `source` is not on the business's crawled
   * domain. The pair is the explicit, reviewable exception to that check.
   */
  sourceKind?: SourceKind;
  reason?: string;
  /** The number the business asks to be called on, in any parseable form. */
  phone?: string;
  whatsapp?: string;
  /** Set for a business with no walk-in premises. */
  serviceArea?: { label: string };
}

export interface ParseOverridesOptions {
  /** The city being loaded. Entries for other cities are checked, not returned. */
  city: string;
  /** That city's phone region. Only its own entries are phone-checked against it. */
  region: CountryCode;
  /** The load's clock, so "not in the future" is testable. */
  now: Date;
  /** Takedowns. An override for any of these is refused outright. */
  suppressed?: ReadonlySet<string>;
}

/** One field an override set, old value to new, for the load's audit trail. */
export interface OverrideChange {
  placeId: string;
  field: "phone" | "whatsapp" | "serviceArea" | "address" | "coordinates";
  from: string | undefined;
  to: string | undefined;
}

export interface OverrideResult {
  businesses: Business[];
  /** How many overrides matched a record — matched, not changed, so a re-run reports the same number. */
  applied: number;
  /** Overrides whose placeId is not in the dataset: taken down, or not crawled yet. */
  unmatched: string[];
  changes: OverrideChange[];
  /**
   * Records carrying a correction (a service area, a WhatsApp line or a
   * verified phone) that no override backs any more.
   *
   * Only an override sets those fields, so a fresh record never has them:
   * these are carried records whose entry was removed. They keep the old
   * correction until they retire, which is worth a warning, not a failure.
   */
  stale: string[];
}

const KNOWN_FIELDS = new Set([
  "city",
  "source",
  "verifiedAt",
  "sourceKind",
  "reason",
  "phone",
  "whatsapp",
  "serviceArea",
]);

/**
 * Removed with the address, because they describe a premises that does not
 * exist. "On-site services" is Google's flag for a counter you can walk up to;
 * left in place it would contradict the service-area label beside it.
 */
const PREMISES_SERVICES = new Set(["on-site-services"]);

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** The shape of a `data/cities/<id>.json` id. Also keeps it out of any path. */
const CITY_ID = /^[a-z0-9-]+$/;

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * A verifiedAt is a claim that someone looked at the source on that day.
 *
 * `Date.UTC` silently rolls 2026-02-30 over to March 2nd, so the components
 * are read back and compared: a date that does not survive the round trip did
 * not exist. A future date is refused because nobody can have checked a page
 * tomorrow.
 *
 * One calendar day past the UTC date is allowed. The person writing the entry
 * dates it in their own time zone, and from 00:00 to 04:00 in Dubai (UTC+4)
 * the local date is already the next UTC day; a strict UTC check refused a
 * correct entry for four hours every night. Two days ahead is never a time
 * zone, so it is still refused, along with a typo'd year.
 */
function checkVerifiedAt(placeId: string, value: unknown, now: Date): string {
  const match = typeof value === "string" ? DATE.exec(value) : null;
  if (!match) {
    throw new Error(
      `Override ${placeId} needs a verifiedAt date as YYYY-MM-DD.`,
    );
  }
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    throw new Error(
      `Override ${placeId}: verifiedAt ${value as string} is not a real date.`,
    );
  }
  const latest = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  if (date.getTime() > latest) {
    throw new Error(
      `Override ${placeId}: verifiedAt ${value as string} is in the future.`,
    );
  }
  return value as string;
}

/**
 * Normalise an override phone, or throw naming the entry.
 *
 * The same normaliser as crawled phones, so a hand-typed number is stored in
 * the same canonical form. A null is an error here rather than
 * a skipped field: the whole point of an override is that a human asked for
 * this number to appear, and dropping it quietly would publish the wrong one.
 *
 * Only mobile and landline numbers are accepted. Toll-free, shared-cost and
 * premium lines are valid numbers, but they are not what a small business
 * lists as "call us", and premium-rate is the one class of number someone
 * would want to slip into a directory by impersonating its owner.
 */
function phoneOrThrow(
  placeId: string,
  field: "phone" | "whatsapp",
  raw: string,
  region: CountryCode,
) {
  const phone = normalizePhone(raw, region);
  if (!phone) {
    throw new Error(
      `Override ${placeId}: ${field} ${JSON.stringify(raw)} is not a valid ${region} number.`,
    );
  }
  if (phone.type !== "mobile" && phone.type !== "landline") {
    throw new Error(
      `Override ${placeId}: ${field} ${JSON.stringify(raw)} must be a mobile or landline number.`,
    );
  }
  return phone;
}

/**
 * Parse `data/overrides.json` for one city, rejecting anything malformed.
 *
 * Throws rather than skipping a bad entry, for the same reason the suppression
 * list does: the file is hand-edited while answering a business, a skipped
 * entry looks exactly like an applied one from the outside, and the business
 * would keep seeing its wrong number. Unknown fields throw too, so "phnoe" is
 * a failed load rather than a correction that silently never happens.
 *
 * The file is shared by every city, but a phone can only be checked against
 * its own city's region: parsing Dubai's +971 entry with "GB" would abort
 * every Manchester load. So provenance (city, source, date, suppression) is
 * checked on every entry, and phones and labels only on this city's.
 */
export function parseOverrides(
  json: string,
  options: ParseOverridesOptions,
): Map<string, Override> {
  const { city, region, now, suppressed } = options;
  const parsed: unknown = JSON.parse(json);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Overrides must be a JSON object keyed by place_id.");
  }

  const overrides = new Map<string, Override>();
  for (const [placeId, entry] of Object.entries(parsed)) {
    // First, before any field is read: a takedown and a correction for the
    // same business cannot coexist, since the correction would keep the
    // owner's numbers in a committed file beside the id they asked us to
    // drop. The message names the id only, never the numbers.
    if (suppressed?.has(placeId)) {
      throw new Error(
        `Override ${placeId} is for a suppressed business. Remove the entry from data/overrides.json: a takedown outranks a correction.`,
      );
    }
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`Override ${placeId} is not an object.`);
    }
    const e = entry as Record<string, unknown>;

    for (const key of Object.keys(e)) {
      if (!KNOWN_FIELDS.has(key)) {
        throw new Error(`Override ${placeId} has an unknown field "${key}".`);
      }
    }
    if (typeof e.city !== "string" || !CITY_ID.test(e.city)) {
      throw new Error(
        `Override ${placeId} needs a city: the id of its data/cities/<id>.json config.`,
      );
    }
    if (!isHttpsUrl(e.source)) {
      throw new Error(
        `Override ${placeId} needs a source: the https URL of the business's own page.`,
      );
    }
    const verifiedAt = checkVerifiedAt(placeId, e.verifiedAt, now);

    if (e.sourceKind !== undefined || e.reason !== undefined) {
      if (!SOURCE_KINDS.includes(e.sourceKind as SourceKind)) {
        throw new Error(
          `Override ${placeId} needs a sourceKind of ${SOURCE_KINDS.join(" or ")} when it gives a reason.`,
        );
      }
      if (typeof e.reason !== "string" || e.reason.trim() === "") {
        throw new Error(
          `Override ${placeId} needs a reason explaining why its sourceKind stands in for the business's own website.`,
        );
      }
    }

    if (e.city !== city) continue;

    const override: Override = {
      city: e.city,
      source: e.source as string,
      verifiedAt,
    };
    if (e.sourceKind !== undefined) {
      override.sourceKind = e.sourceKind as SourceKind;
      override.reason = e.reason as string;
    }
    for (const field of ["phone", "whatsapp"] as const) {
      const value = e[field];
      if (value === undefined) continue;
      if (typeof value !== "string") {
        throw new Error(`Override ${placeId}: ${field} must be a string.`);
      }
      phoneOrThrow(placeId, field, value, region);
      override[field] = value;
    }
    if (e.serviceArea !== undefined) {
      const area = e.serviceArea as { label?: unknown } | null;
      if (
        typeof area !== "object" ||
        area === null ||
        typeof area.label !== "string" ||
        area.label.trim() === ""
      ) {
        throw new Error(
          `Override ${placeId}: serviceArea must be { "label": "<non-empty text>" }.`,
        );
      }
      override.serviceArea = { label: area.label };
    }

    overrides.set(placeId, override);
  }
  return overrides;
}

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

/**
 * Platforms where anyone can publish a page under any business's name.
 *
 * The own-site rule trusts the crawled website because only the business
 * controls its domain. That stops being true when the "website" Google lists
 * is an Instagram profile, a Linktree or a free site builder: the domain
 * belongs to the platform, and a page there can be opened by an impersonator
 * in a minute. So a crawled domain or a source on any of these (or a
 * subdomain, as wixsite.com and business.site hand out) never counts as the
 * business's own site, and the entry has to make the exception explicit with
 * sourceKind and reason instead.
 */
export const SHARED_HOSTS = [
  "instagram.com",
  "facebook.com",
  "linktr.ee",
  "wa.me",
  "whatsapp.com",
  "x.com",
  "twitter.com",
  "tiktok.com",
  "linkedin.com",
  "youtube.com",
  "google.com",
  "business.site",
  "sites.google.com",
  "wixsite.com",
  "carrd.co",
  "bio.link",
  "beacons.ai",
] as const;

/** The host itself or any subdomain of it; "notinstagram.com" is not instagram.com. */
const onHost = (host: string, base: string) =>
  host === base || host.endsWith(`.${base}`);

/**
 * Whether a host, bare domain or URL is on one of SHARED_HOSTS.
 *
 * Exported because the same question decides two things: whether an override's
 * source counts as the business's own site (here), and whether a "website"
 * makes a mobile number publishable (public-phone.ts). An Instagram page or a
 * wa.me link is no more a business's own website in one place than the other.
 * Anything unparseable is not a shared host — callers treat it as no site.
 */
export function isSharedHost(hostOrUrl: string): boolean {
  let host: string;
  try {
    host = hostOrUrl.includes("://")
      ? new URL(hostOrUrl).hostname
      : (hostOrUrl.split("/")[0] ?? "");
  } catch {
    return false;
  }
  host = bareHost(host.trim());
  if (!host) return false;
  return SHARED_HOSTS.some((base) => onHost(host, base));
}

/**
 * The source must sit on the website Google lists for this business.
 *
 * That link is the one thing a third party cannot fake from outside: anyone
 * can publish a page saying "ProFit's number is X", but only ProFit controls
 * profitswimming.ae. The check lives here rather than in the parser because
 * the crawled domain is only known once the record is in hand. Subdomains
 * pass (book.example.ae); look-alikes such as example.ae.evil.com do not.
 */
function checkSource(business: Business, override: Override): void {
  if (override.sourceKind !== undefined && override.reason) return;

  const domain = business.domain ?? business.website;
  let own: string | undefined;
  try {
    own = domain
      ? bareHost(domain.includes("://") ? new URL(domain).hostname : domain)
      : undefined;
  } catch {
    own = undefined;
  }
  const host = bareHost(new URL(override.source).hostname);
  const shared = (own !== undefined && isSharedHost(own)) || isSharedHost(host);
  if (own && !shared && onHost(host, own)) return;

  throw new Error(
    `Override ${business.placeId}: source ${override.source} is not on the business's own website (${own ?? "none crawled"}${shared ? ", a shared platform" : ""}). ` +
      `Use a page on that site, or set sourceKind and reason.`,
  );
}

/** Apply one override to one record, returning a new record and what changed. */
function correct(
  business: Business,
  override: Override,
  region: CountryCode,
): { business: Business; changes: OverrideChange[] } {
  checkSource(business, override);
  const placeId = business.placeId;
  const changes: OverrideChange[] = [];
  let out: Business = { ...business };

  if (override.phone !== undefined) {
    const phone = phoneOrThrow(placeId, "phone", override.phone, region);
    changes.push({
      placeId,
      field: "phone",
      from: business.phoneRaw,
      to: phone.raw,
    });
    out.phoneRaw = phone.raw;
    out.phoneE164 = phone.e164;
    out.phoneType = phone.type;
    // A person checked this number on the business's own page, which is the
    // one thing that lets publicPhone show a mobile with no website. Only the
    // phone field sets it: a WhatsApp line verifies nothing about the phone.
    out.phoneVerified = true;
  }
  if (override.whatsapp !== undefined) {
    const e164 = phoneOrThrow(
      placeId,
      "whatsapp",
      override.whatsapp,
      region,
    ).e164;
    changes.push({
      placeId,
      field: "whatsapp",
      from: business.whatsappE164,
      to: e164,
    });
    out.whatsappE164 = e164;
  }
  if (override.serviceArea !== undefined) {
    changes.push({
      placeId,
      field: "serviceArea",
      from: business.serviceArea,
      to: override.serviceArea.label,
    });
    // Only logged when there was something to clear, so a re-run over an
    // already-corrected record does not report a removal that did not happen.
    if (business.address !== undefined) {
      changes.push({
        placeId,
        field: "address",
        from: business.address,
        to: undefined,
      });
    }
    if (business.lat !== undefined || business.lng !== undefined) {
      changes.push({
        placeId,
        field: "coordinates",
        from: `${business.lat},${business.lng}`,
        to: undefined,
      });
    }
    // Destructured away rather than set to undefined: with
    // exactOptionalPropertyTypes a present-but-undefined key is a different
    // type, and "is there an address?" checks downstream use `in` as often
    // as truthiness.
    const {
      address: _address,
      lat: _lat,
      lng: _lng,
      accessibility: _accessibility,
      ...rest
    } = out;
    out = { ...rest, serviceArea: override.serviceArea.label };
    if (out.services) {
      out.services = out.services.filter((s) => !PREMISES_SERVICES.has(s));
    }
  }
  return { business: out, changes };
}

/**
 * Apply every override whose placeId is in the dataset.
 *
 * An override for an absent business is reported, not thrown: the business may
 * not have been crawled yet, and failing the load over it would block every
 * other change. A source that is not the business's own site does throw — it
 * is the one check that can only run here, with the record in hand. The input
 * array and its records are never mutated.
 */
export function applyOverrides(
  businesses: readonly Business[],
  overrides: ReadonlyMap<string, Override>,
  region: CountryCode,
): OverrideResult {
  const matched = new Set<string>();
  const changes: OverrideChange[] = [];
  const stale: string[] = [];

  const out = businesses.map((business) => {
    const override = overrides.get(business.placeId);
    if (!override) {
      if (
        business.serviceArea !== undefined ||
        business.whatsappE164 !== undefined ||
        business.phoneVerified !== undefined
      ) {
        stale.push(business.placeId);
      }
      return business;
    }
    matched.add(business.placeId);
    const result = correct(business, override, region);
    changes.push(...result.changes);
    return result.business;
  });

  const unmatched = [...overrides.keys()].filter((id) => !matched.has(id));
  return {
    businesses: out,
    applied: matched.size,
    unmatched,
    changes,
    stale,
  };
}
