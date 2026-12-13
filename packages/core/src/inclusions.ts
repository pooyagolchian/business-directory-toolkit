/**
 * Requested inclusions: businesses the tile crawl missed.
 *
 * The crawl is capped per query (5 pages at most), so a dense tile × category
 * pair can run out of pages before it reaches a real business. ELEMENTAL Day
 * Surgical Center in Jumeirah 1 is the case that proved it: Jumeirah × clinics
 * hit its cap and the clinic never surfaced. `data/inclusions.json` names such
 * a business once, and `pnpm include` fetches it individually from Maps.
 *
 * An entry carries a search query and the Google CID — never the
 * listing data itself. Everything that is published comes from Maps, not from
 * whoever asked for the inclusion, so a request cannot inject a phone number
 * or an address the business never published on Google.
 */

export interface Inclusion {
  /** Free-text Maps query, e.g. "ELEMENTAL Day Surgical Center Jumeirah Dubai". */
  query: string;
  /** City config id, e.g. "dubai". */
  city: string;
  /** YYYY-MM-DD the inclusion was requested. A record of when, not a fetch trigger. */
  requestedAt: string;
  /**
   * Google CID (ludocid) as a decimal string. Required: a hit must match it.
   * Without it the only identity check left is Maps' fuzzy name verdict, and
   * "close" is where lookalikes such as "Elemental Gym" live.
   */
  cid: string;
  /** Narrows the Maps search, e.g. "Jumeirah". */
  locality?: string;
}

/** The fields of a Maps search result that decide acceptance. */
export interface InclusionCandidate {
  name_match?: string;
  maps_url?: string;
  /** "0x<hex>:0x<hex>"; the second half is the CID in hex. */
  feature_id?: string;
}

const KNOWN_FIELDS = new Set([
  "query",
  "city",
  "requestedAt",
  "cid",
  "locality",
]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS = /^\d+$/;
/**
 * The city id becomes a path segment (`data/cities/<id>.json`), so it is held
 * to the same slug shape as the committed configs. Anything else, a "../"
 * above all, is refused before it can reach the filesystem.
 */
export const CITY_ID = /^[a-z0-9-]+$/;

function requireText(
  entry: Record<string, unknown>,
  field: string,
  index: number,
): string {
  const value = entry[field];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(
      `Inclusion ${index + 1}: ${field} must be a non-empty string; got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

/**
 * Parse `data/inclusions.json`, rejecting anything malformed.
 *
 * Throws rather than skipping, on the same reasoning as the override and
 * suppression parsers: a skipped entry looks exactly like a fetched one until
 * someone notices the business is still missing.
 *
 * A CID must be a string. Google CIDs are 64-bit, beyond the 2^53 that a JSON
 * number holds exactly, so `8647792673359695300` written bare is already
 * `8647792673359695000` by the time this function sees it — a different
 * business, matched against nothing, rejected forever with no clue why.
 */
export function parseInclusions(json: string): Inclusion[] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) {
    throw new Error("Inclusions must be a JSON array.");
  }

  const seen = new Set<string>();
  return parsed.map((raw, index) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new Error(`Inclusion ${index + 1} is not an object.`);
    }
    const entry = raw as Record<string, unknown>;
    for (const key of Object.keys(entry)) {
      if (!KNOWN_FIELDS.has(key)) {
        throw new Error(
          `Inclusion ${index + 1} has an unknown field "${key}".`,
        );
      }
    }

    const city = requireText(entry, "city", index);
    if (!CITY_ID.test(city)) {
      throw new Error(
        `Inclusion ${index + 1}: city must be a city config id like "dubai" (a-z, 0-9, -); got ${JSON.stringify(city)}.`,
      );
    }
    if (typeof entry.cid !== "string" || !DIGITS.test(entry.cid)) {
      throw new Error(
        `Inclusion ${index + 1}: cid is required, as a decimal string like "8647792673359695300"; got ${JSON.stringify(entry.cid)}.`,
      );
    }

    const inclusion: Inclusion = {
      query: requireText(entry, "query", index),
      city,
      requestedAt: requireText(entry, "requestedAt", index),
      cid: entry.cid,
    };
    if (!DATE.test(inclusion.requestedAt)) {
      throw new Error(
        `Inclusion ${index + 1}: requestedAt must be YYYY-MM-DD; got ${JSON.stringify(inclusion.requestedAt)}.`,
      );
    }

    if (entry.locality !== undefined) {
      inclusion.locality = requireText(entry, "locality", index);
    }
    // City + CID is an inclusion's identity in the archive and on load, so
    // two entries sharing it would shadow each other without a word.
    const key = `${inclusion.city}:${inclusion.cid}`;
    if (seen.has(key)) {
      throw new Error(
        `Inclusion ${index + 1}: duplicate entry for cid ${inclusion.cid} in ${inclusion.city}.`,
      );
    }
    seen.add(key);
    return inclusion;
  });
}

function cidFromMapsUrl(mapsUrl: string | undefined): string | undefined {
  if (!mapsUrl) return undefined;
  try {
    return new URL(mapsUrl).searchParams.get("cid") ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The CID encoded in a feature id. Maps feature ids are two 64-bit hex halves,
 * and the second is the CID; BigInt keeps all 64 bits.
 */
function cidFromFeatureId(featureId: string | undefined): string | undefined {
  const hex = featureId?.split(":")[1];
  if (!hex || !/^0x[0-9a-f]+$/i.test(hex)) return undefined;
  return BigInt(hex).toString(10);
}

/**
 * Decide whether a Maps result is the business that was asked for.
 *
 * Name similarity alone is not enough: a search for "ELEMENTAL Day Surgical
 * Center" can return "Elemental Gym", and including the wrong business is
 * worse than including none. So a hit needs Maps' own `exact` or `close`
 * name verdict and the inclusion's exact CID. A CID that cannot be read off
 * the candidate is a rejection, not a pass — the check exists precisely for
 * the case where the name looks right.
 */
export function acceptCandidate(
  inc: Inclusion,
  candidate: InclusionCandidate,
): boolean {
  if (candidate.name_match !== "exact" && candidate.name_match !== "close") {
    return false;
  }

  const seen = [
    cidFromMapsUrl(candidate.maps_url),
    cidFromFeatureId(candidate.feature_id),
  ];
  return seen.includes(inc.cid);
}
