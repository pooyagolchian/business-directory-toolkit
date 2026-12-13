/**
 * Firecrawl Maps client, for fetching named businesses one at a time.
 *
 * The tile crawl is the only way to enumerate a city, but its per-query page
 * cap means a dense tile can run out of pages before it reaches a real
 * business. Inclusions (`data/inclusions.json`) fill that gap: each is one
 * `businesses/search` call through Firecrawl's Alexandria endpoint, and its
 * accepted hit is mapped into the same `RawLocalResult` shape the crawl
 * produces, so normalisation, overrides and area assignment treat it exactly
 * like a crawled record. On load it joins the merge as a carried record
 * stamped with its fetch time (`inclusionBusinesses`), so suppression and the
 * ADR 0016 grace period apply to it as well.
 *
 * Every call costs 10 Firecrawl credits, so this module is never exercised
 * against the network in tests; the fetch is injectable and the suite passes a
 * stub backed by `fixtures/firecrawl/`.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  acceptCandidate,
  isInCity,
  mergeCarryOver,
  nearestTile,
  type Business,
  type CarryOverResult,
  type CityConfig,
  type Inclusion,
  type RawLocalResult,
  type TaxonomyMap,
} from "@directory/core";
import { normalizeBusiness } from "./normalize";

export const FIRECRAWL_ENDPOINT = "https://api.firecrawl.dev/v2/scrape";

/** Listed price of one `firecrawl-maps` `businesses/search` call (perRecord false). */
export const FIRECRAWL_CREDITS_PER_SEARCH = 10;

/**
 * One record from `businesses/search`, after `sanitizePlace`.
 *
 * Every field is optional because Maps omits what it lacks, and none is
 * nullable: a null or wrongly typed value in the response is dropped on the
 * way in, so nothing downstream has to re-check what it was given.
 */
export interface FirecrawlPlace {
  name?: string;
  place_id?: string;
  /** "0x<hex>:0x<hex>" — the same identifier SearchApi calls `data_id`. */
  feature_id?: string;
  maps_url?: string;
  /** Maps' own verdict: "exact", "close" or "none". */
  name_match?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  phone?: string;
  phone_e164?: string;
  website?: string;
  rating?: number;
  review_count?: number;
  categories?: string[];
  business_status?: string;
  opening_hours?: unknown;
  timezone?: string;
}

export interface FirecrawlQuery {
  query: string;
  /** ISO-3166 alpha-2, lower case, e.g. "ae". */
  country: string;
  locality?: string;
}

export interface FirecrawlOptions {
  apiKey: string;
  /** Sent as `x-request-id`. Same id + same body replays without a second charge. */
  requestId: string;
}

/**
 * C0 and C1 control characters, plus the Unicode bidi overrides and isolates.
 *
 * Business names and error messages come from a third party and are printed
 * to the owner's terminal. An embedded escape sequence can clear the screen,
 * rewrite earlier lines or retitle the window, and a right-to-left override
 * can make "Gym" read as something else; either could hide a rejection the
 * owner needs to see.
 */
const UNSAFE_TERMINAL =
  // Matching control characters is the point here, not a mistake.
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

export function safeTerminalText(text: string): string {
  return text.replace(UNSAFE_TERMINAL, "");
}

/**
 * The dashboard link, only if it really points at Firecrawl.
 *
 * The owner is told to open this URL and accept legal terms there, so it is
 * the one third-party string this tool asks a human to act on. A response that
 * could put any URL in that sentence could send the owner anywhere; https on
 * firecrawl.dev or a subdomain is the only shape believed.
 */
function firecrawlDashboardUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:") return undefined;
    if (host !== "firecrawl.dev" && !host.endsWith(".firecrawl.dev")) {
      return undefined;
    }
    return url.toString();
  } catch {
    return undefined;
  }
}

/**
 * Firecrawl refuses third-party data until the account owner accepts its terms
 * in the dashboard. That is a human decision with legal weight, so this is
 * surfaced with the URL and never worked around.
 */
export class FirecrawlTermsRequiredError extends Error {
  constructor(readonly url: string | undefined) {
    super(
      `Firecrawl requires the account owner to accept third-party data terms${url ? `: ${url}` : " (no firecrawl.dev URL was returned; open the Firecrawl dashboard directly)"}.`,
    );
    this.name = "FirecrawlTermsRequiredError";
  }
}

/**
 * A 200 whose body is not JSON. The call was probably charged, so the text is
 * kept for the archive rather than thrown away with the error.
 */
export class FirecrawlInvalidResponseError extends Error {
  constructor(
    readonly status: number,
    readonly rawText: string,
  ) {
    super(`Firecrawl HTTP ${status} returned a body that is not JSON.`);
    this.name = "FirecrawlInvalidResponseError";
  }
}

/**
 * A request id derived from the inclusion and the UTC day of the run.
 *
 * Same id + same body replays the stored response without a second charge,
 * so a retry after a timeout on the same day is free. The day is part of the
 * id so that replay cannot stand in for a check: a run on a new day is a real
 * fetch, and only a real fetch should renew the record's `lastSeenAt` clock
 * (ADR 0016). Hashing `requestedAt` instead let an unchanged entry be
 * "re-confirmed" by a free replay forever. The cid is included so two entries
 * that share a query never share a response.
 *
 * The day is passed in rather than read from the clock, so this stays
 * deterministic under test. Shaped like a UUID because that is the most widely
 * accepted request-id format; the content is a SHA-256 prefix.
 */
export function firecrawlRequestId(
  inc: FirecrawlQuery & { cid: string },
  runDate: string,
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) {
    throw new Error(
      `firecrawlRequestId needs the run's UTC date as YYYY-MM-DD; got ${JSON.stringify(runDate)}.`,
    );
  }
  const hex = createHash("sha256")
    .update(
      JSON.stringify([
        inc.query,
        inc.country,
        inc.locality ?? "",
        inc.cid,
        runDate,
      ]),
    )
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function buildFirecrawlBody(q: FirecrawlQuery) {
  return {
    alexandria: {
      provider: "firecrawl-maps",
      capability: "businesses/search",
      options: {
        query: q.query,
        country: q.country,
        ...(q.locality ? { locality: q.locality } : {}),
        // Page 1 only: an inclusion names one business, and the right hit is
        // either near the top or the query needs rewriting, not paginating.
        limit: 20,
      },
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * POST one search and return the response body untouched.
 *
 * Deliberately unparsed: the caller archives this to disk before reading a
 * single field from it, so a mapping bug found later is fixed by re-running
 * the load, not by paying for the call again.
 */
export async function fetchFirecrawlMaps(
  q: FirecrawlQuery,
  fetchImpl: typeof fetch,
  options: FirecrawlOptions,
): Promise<unknown> {
  const response = await fetchImpl(FIRECRAWL_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
      "x-request-id": options.requestId,
    },
    body: JSON.stringify(buildFirecrawlBody(q)),
  });

  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // A success status with an unreadable body must not pass as "no results".
    if (response.ok)
      throw new FirecrawlInvalidResponseError(response.status, text);
    body = undefined;
  }

  if (response.status === 403 && isRecord(body)) {
    const error = isRecord(body.error) ? body.error : body;
    if (error.code === "THIRD_PARTY_DATA_TERMS_REQUIRED") {
      const action = isRecord(body.requiresAction)
        ? body.requiresAction
        : isRecord(error.requiresAction)
          ? error.requiresAction
          : {};
      throw new FirecrawlTermsRequiredError(firecrawlDashboardUrl(action.url));
    }
  }

  if (!response.ok) {
    // The status and Firecrawl's own message only; never the request headers.
    const message =
      isRecord(body) && isRecord(body.error)
        ? `${String(body.error.code ?? "")} ${String(body.error.message ?? "")}`.trim()
        : isRecord(body) && typeof body.error === "string"
          ? body.error
          : "";
    throw new Error(
      `Firecrawl HTTP ${response.status} for "${q.query}"${message ? `: ${message}` : ""}`,
    );
  }
  return body;
}

/**
 * Read the result records out of a response, failing on every error shape.
 *
 * Outer `success` covers the HTTP call only; each capability item can carry its
 * own `error`. A failed item read as "zero results" would be indistinguishable
 * from a business that does not exist, which is the quiet kind of wrong this
 * pipeline refuses everywhere else.
 */
export function parseFirecrawlPlaces(body: unknown): FirecrawlPlace[] {
  if (!isRecord(body) || body.success !== true) {
    throw new Error("Firecrawl response did not report success: true.");
  }
  const items = isRecord(body.data) ? body.data.alexandria : undefined;
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Firecrawl response has no data.alexandria items.");
  }

  const places: FirecrawlPlace[] = [];
  for (const item of items) {
    if (!isRecord(item)) throw new Error("Firecrawl item is not an object.");
    if (isRecord(item.error)) {
      throw new Error(
        `Firecrawl capability error ${String(item.error.code)}: ${String(item.error.message)}`,
      );
    }
    const results = isRecord(item.data) ? item.data.results : undefined;
    if (!Array.isArray(results)) {
      throw new Error("Firecrawl item has no data.results array.");
    }
    for (const result of results) {
      if (!isRecord(result)) {
        throw new Error("Firecrawl result is not an object.");
      }
      places.push(sanitizePlace(result));
    }
  }
  return places;
}

/** Fetch and parse in one step. The CLI uses the two halves so it can archive in between. */
export async function searchFirecrawlMaps(
  q: FirecrawlQuery,
  fetchImpl: typeof fetch,
  options: FirecrawlOptions,
): Promise<FirecrawlPlace[]> {
  return parseFirecrawlPlaces(await fetchFirecrawlMaps(q, fetchImpl, options));
}

/** A non-empty string, or nothing. Third-party fields are never trusted to be the type documented. */
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** A finite number, or nothing. */
function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** A non-empty array of non-empty strings, or nothing: one bad element voids the list. */
function strings(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  return value.every((v) => text(v) !== undefined)
    ? (value as string[])
    : undefined;
}

/**
 * Keep only the fields whose type matches the documented contract.
 *
 * A wrongly typed field is dropped, not coerced: a numeric `website` would
 * otherwise reach `canonicalWebsite` and `new URL()`, and a string `rating`
 * would sort and render as if it were a number.
 */
function sanitizePlace(raw: Record<string, unknown>): FirecrawlPlace {
  const place: FirecrawlPlace = {};
  for (const key of [
    "name",
    "place_id",
    "feature_id",
    "maps_url",
    "name_match",
    "address",
    "phone",
    "phone_e164",
    "website",
    "business_status",
    "timezone",
  ] as const) {
    const value = text(raw[key]);
    if (value !== undefined) place[key] = value;
  }
  for (const key of [
    "latitude",
    "longitude",
    "rating",
    "review_count",
  ] as const) {
    const value = finite(raw[key]);
    if (value !== undefined) place[key] = value;
  }
  const categories = strings(raw.categories);
  if (categories) place.categories = categories;
  if (raw.opening_hours !== undefined) place.opening_hours = raw.opening_hours;
  return place;
}

/**
 * The city named in the address, spelled as the config spells it.
 *
 * Maps addresses end "… - Dubai - United Arab Emirates" (SearchApi's format);
 * commas are accepted too, since Firecrawl's format is not yet confirmed
 * against a recorded response. Read from the record's own address rather than
 * stamped from the inclusion: Dubai's bounding box overlaps Sharjah, and the
 * city name is the check that tells them apart (see `isInCity`). No match
 * leaves the field unset, so the record is rejected and counted, not admitted.
 */
function cityFromAddress(
  address: string | undefined,
  cityNames: readonly string[],
): string | undefined {
  if (!address) return undefined;
  const accepted = new Set(cityNames.map((n) => n.toLowerCase()));
  const segments = address.split(/\s+-\s+|,\s*/).map((s) => s.trim());
  // From the end: the city sits just before the country, and a street named
  // after a city ("Dubai St") would otherwise match first.
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i]!;
    if (accepted.has(segment.toLowerCase())) return segment;
  }
  return undefined;
}

/**
 * Map a Firecrawl place into the engine's record shape.
 *
 * Every field is type-checked again here, not only in `parseFirecrawlPlaces`,
 * because this is the boundary the rest of the pipeline trusts.
 *
 * `country_code` comes from the city config because the search itself was
 * filtered by that country; Firecrawl returns no country field to read. The
 * bounding-box and city-name checks in `isInCity` still apply.
 *
 * `phone` is the local form, which is what `normalizePhone` is built for; the
 * E.164 value is not trusted over our own normaliser. `opening_hours` is
 * mapped only in the shape the recorded response (2026-12-13) showed, a list
 * of `{ day: "Monday", hours: ["8 AM–10 PM"] }`; anything else is dropped,
 * because `open_hours` feeds the schema.org hours and a guessed mapping would
 * publish wrong hours.
 */
export function toRawLocalResult(
  p: FirecrawlPlace,
  city: Pick<CityConfig, "cityNames" | "countryCode">,
): RawLocalResult {
  const clean = sanitizePlace(p as unknown as Record<string, unknown>);
  const record: RawLocalResult = { country_code: city.countryCode };
  if (clean.place_id) record.place_id = clean.place_id;
  if (clean.feature_id) record.data_id = clean.feature_id;
  if (clean.name) record.title = clean.name;
  if (clean.address) record.address = clean.address;
  const cityName = cityFromAddress(clean.address, city.cityNames);
  if (cityName) record.city = cityName;
  if (clean.timezone) record.timezone = clean.timezone;
  if (clean.latitude !== undefined && clean.longitude !== undefined) {
    record.gps_coordinates = {
      latitude: clean.latitude,
      longitude: clean.longitude,
    };
  }
  const phone = clean.phone ?? clean.phone_e164;
  if (phone) record.phone = phone;
  if (clean.website) {
    record.website = clean.website;
    // SearchApi returns a bare `domain` beside the URL and the page labels the
    // link with it; Firecrawl does not, so without this an inclusion would
    // show its full tracking URL ("…?utm_source=gbp…") as the link text.
    const domain = bareDomain(clean.website);
    if (domain) record.domain = domain;
  }
  if (clean.rating !== undefined) record.rating = clean.rating;
  if (clean.review_count !== undefined) record.reviews = clean.review_count;
  if (clean.categories) {
    record.types = clean.categories;
    record.type = clean.categories[0]!;
  }
  const hours = openHoursFrom(clean.opening_hours);
  if (hours) record.open_hours = hours;
  return record;
}

/** "https://www.elemental.ae/?utm…" → "elemental.ae"; nothing for a non-http(s) or unparseable URL. */
function bareDomain(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return undefined;
    }
    return parsed.hostname.replace(/^www\./, "") || undefined;
  } catch {
    return undefined;
  }
}

const WEEKDAYS = new Set([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);

/**
 * Firecrawl's dated week of hours, folded into the crawl's day → text map.
 *
 * All-or-nothing: one malformed entry drops the whole map, because a partial
 * week would read as "closed" on the missing days. Several ranges in a day are
 * joined the way Maps writes them; a day with no ranges is left out rather
 * than guessed as closed. Firecrawl dates each entry (the coming seven days),
 * so a holiday override for one date would be published as that weekday's
 * regular hours — accepted, since the crawl's own `open_hours` has the same
 * limitation.
 */
function openHoursFrom(value: unknown): Record<string, string> | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.day !== "string") return undefined;
    const day = entry.day.toLowerCase();
    if (!WEEKDAYS.has(day)) return undefined;
    // `strings` refuses an empty list, but an empty day is a valid entry here.
    if (Array.isArray(entry.hours) && entry.hours.length === 0) continue;
    const ranges = strings(entry.hours);
    if (ranges === undefined) return undefined;
    out[day] = ranges.join(", ");
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface InclusionSelection {
  /** The one record to merge, already in the crawl's shape; null when nothing qualified. */
  accepted: RawLocalResult | null;
  /** Every other candidate, with the reason, so the CLI can say why a business is still missing. */
  rejected: { name?: string; place_id?: string; reason: string }[];
}

/**
 * Pick the one result that is the business asked for.
 *
 * `acceptCandidate` decides identity (Maps' name verdict plus the CID). On top
 * of that:
 *
 * - Coordinates are required. Area comes from coordinates (ADR 0011); without
 *   them the record falls back to the city id and publishes a page for an
 *   "area" called Dubai that no tile describes.
 * - The mapped record must pass the same `isInCity` check the load applies, or
 *   `pnpm include` would report "included" for a record the load then counts
 *   under "Rejected not in city".
 * - Only a permanently closed business is refused on status; a temporarily
 *   closed one still exists, and the crawl keeps those too.
 *
 * At most one is accepted, and an `exact` name verdict beats a `close` one
 * wherever it sits in the list: Maps' ranking is not ours, and a close
 * lookalike listed first must not win over the real business listed second.
 */
export function selectInclusion(
  inc: Inclusion,
  places: FirecrawlPlace[],
  city: CityConfig,
): InclusionSelection {
  const rejected: InclusionSelection["rejected"] = [];
  const eligible: { place: FirecrawlPlace; record: RawLocalResult }[] = [];
  const reject = (p: FirecrawlPlace, reason: string) =>
    rejected.push({
      ...(p.name ? { name: p.name } : {}),
      ...(p.place_id ? { place_id: p.place_id } : {}),
      reason,
    });

  for (const raw of places) {
    const p = sanitizePlace(raw as unknown as Record<string, unknown>);
    if (p.name_match !== "exact" && p.name_match !== "close") {
      reject(p, `name_match ${JSON.stringify(p.name_match ?? null)}`);
    } else if (!acceptCandidate(inc, p)) {
      reject(p, `CID does not match ${inc.cid}`);
    } else if (!p.place_id) {
      reject(p, "no place_id");
    } else if (p.latitude === undefined || p.longitude === undefined) {
      reject(p, "no coordinates, so no area can be assigned");
    } else if (p.business_status && /permanent/i.test(p.business_status)) {
      reject(p, `business_status ${p.business_status}`);
    } else {
      const record = toRawLocalResult(p, city);
      if (!isInCity(record, city)) {
        reject(
          p,
          `not in ${city.id} (address ${JSON.stringify(p.address ?? null)})`,
        );
      } else {
        eligible.push({ place: p, record });
      }
    }
  }

  const best =
    eligible.find((e) => e.place.name_match === "exact") ?? eligible[0];
  for (const e of eligible) {
    if (e === best) continue;
    reject(
      e.place,
      best!.place.name_match === "exact" && e.place.name_match !== "exact"
        ? "an exact match was preferred over this close one"
        : "another candidate was already accepted",
    );
  }
  return { accepted: best?.record ?? null, rejected };
}

/** One accepted inclusion record, with the time its run fetched it. */
export interface ArchivedInclusion {
  record: RawLocalResult;
  /** ISO timestamp recovered from the run id. This, not the load, is when Maps last confirmed it. */
  seenAt: string;
}

/**
 * The archive file name. The CID makes it unique per business (the request
 * id hashes the query, not the CID), and the request-id prefix keeps a
 * refreshed fetch of the same business distinct within one run.
 */
export function inclusionArchiveName(
  inc: Inclusion,
  requestId: string,
): string {
  const slug = inc.query
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${inc.city}-${slug}-${inc.cid}-${requestId.slice(0, 8)}.json`;
}

/** Run ids are `new Date().toISOString()` with ":" and "." made path-safe. */
const RUN_ID = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/;

function runTime(run: string): string | undefined {
  const m = RUN_ID.exec(run);
  if (!m) return undefined;
  const iso = `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`;
  return Number.isNaN(Date.parse(iso)) ? undefined : iso;
}

const STRING_FIELDS = [
  "place_id",
  "data_id",
  "title",
  "address",
  "city",
  "country_code",
  "timezone",
  "phone",
  "website",
  "domain",
  "type",
] as const;

/** Exactly the keys `toRawLocalResult` writes; anything else in an archived record is refused. */
const ARCHIVED_KEYS = new Set<string>([
  ...STRING_FIELDS,
  "rating",
  "reviews",
  "types",
  "gps_coordinates",
  "open_hours",
]);

/**
 * Check an archived record has the shape `toRawLocalResult` writes. The
 * archive is a file on disk that anything could have edited, and it feeds the
 * published dataset directly, so it is held to the same types as a response.
 */
export function archivedRecordProblem(value: unknown): string | null {
  if (!isRecord(value)) return "a record is not an object";
  if (text(value.place_id) === undefined) return "a record has no place_id";
  for (const key of Object.keys(value)) {
    // An allowlist, not a denylist: fields like `extensions` or `domain` feed
    // normalizeBusiness directly, and none of them is ever written here.
    if (!ARCHIVED_KEYS.has(key)) return `unexpected field "${key}"`;
  }
  for (const key of STRING_FIELDS) {
    if (value[key] !== undefined && typeof value[key] !== "string") {
      return `${key} is not a string`;
    }
  }
  for (const key of ["rating", "reviews"] as const) {
    if (value[key] !== undefined && finite(value[key]) === undefined) {
      return `${key} is not a number`;
    }
  }
  if (value.types !== undefined && strings(value.types) === undefined) {
    return "types is not an array of strings";
  }
  const gps = value.gps_coordinates;
  if (
    gps !== undefined &&
    (!isRecord(gps) ||
      finite(gps.latitude) === undefined ||
      finite(gps.longitude) === undefined)
  ) {
    return "gps_coordinates is not a latitude/longitude pair";
  }
  // `domain` labels the website link, so it must be the one derived from the
  // record's own website: a hand-edited archive cannot show one site's name
  // over another's URL.
  if (
    value.domain !== undefined &&
    (typeof value.website !== "string" ||
      value.domain !== bareDomain(value.website))
  ) {
    return "domain does not match the website";
  }
  const hours = value.open_hours;
  if (
    hours !== undefined &&
    (!isRecord(hours) ||
      Object.entries(hours).some(
        ([day, text]) => !WEEKDAYS.has(day) || typeof text !== "string",
      ))
  ) {
    return "open_hours is not a weekday → text map";
  }
  return null;
}

/**
 * Every archived inclusion record still wanted, newest run first.
 *
 * Reads `<rawRoot>/<runId>/inclusions/*.json` only, and keeps a file only if
 * the inclusion stored in it is still listed in `current` (matched on city and
 * CID, so rewording a query keeps its archive). Deleting an entry from
 * `data/inclusions.json` therefore unpublishes it on the next load; otherwise
 * the archive alone would keep it live indefinitely.
 *
 * Unlike the tile walk in load.ts, anything malformed is fatal. A tile page
 * can be half-written by a crawl still in flight; an inclusion file is
 * written once by `pnpm include` after the fetch completes, so a bad one
 * means a business someone asked for would silently stay missing. The run
 * directory's name must be a run timestamp, because it is the record's
 * fetch time, and without that it cannot age (see `inclusionBusinesses`).
 */
export function readInclusionArchive(
  rawRoot: string,
  current: readonly Inclusion[],
): ArchivedInclusion[] {
  const wanted = wantedKeys(current);
  return walkInclusionArchive(rawRoot)
    .filter((f) => wanted.has(f.key))
    .flatMap((f) => f.records.map((record) => ({ record, seenAt: f.seenAt })));
}

/**
 * Archived inclusions for this city that are no longer listed, as place_ids.
 *
 * Leaving them out of `readInclusionArchive` is not enough to unpublish them:
 * with `--carry-over` the previous dataset still holds the record, and the
 * merge would carry it for the whole grace period. `withInclusions` acts on
 * these only for previous records carrying the `_inclusion` marker, so a
 * listing the crawl published is never touched, and an empty or missing
 * data/inclusions.json cannot delete crawled listings. Another city's archive
 * is ignored; a place_id still wanted by a current entry is never withdrawn.
 * One entry per place, however many runs fetched it.
 */
export function withdrawnInclusions(
  rawRoot: string,
  current: readonly Inclusion[],
  cityId: string,
): string[] {
  const wanted = wantedKeys(current);
  const files = walkInclusionArchive(rawRoot).filter((f) =>
    f.key.startsWith(`${cityId}:`),
  );
  const kept = new Set(
    files
      .filter((f) => wanted.has(f.key))
      .flatMap((f) => f.records.map((r) => r.place_id!)),
  );
  const withdrawn = new Set(
    files
      .filter((f) => !wanted.has(f.key))
      .flatMap((f) => f.records.map((r) => r.place_id!))
      .filter((id) => !kept.has(id)),
  );
  return [...withdrawn];
}

/** Inclusions are identified by city and CID, so rewording a query keeps its archive. */
function wantedKeys(current: readonly Inclusion[]): Set<string> {
  return new Set(current.map((i) => `${i.city}:${i.cid}`));
}

interface ArchiveFile {
  key: string;
  seenAt: string;
  records: RawLocalResult[];
}

/** Every inclusion archive file, validated, newest run first. */
function walkInclusionArchive(rawRoot: string): ArchiveFile[] {
  if (!existsSync(rawRoot)) return [];
  const runs = readdirSync(rawRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .reverse();

  const out: ArchiveFile[] = [];
  for (const run of runs) {
    const dir = join(rawRoot, run, "inclusions");
    if (!existsSync(dir)) continue;
    const seenAt = runTime(run);
    if (seenAt === undefined) {
      throw new Error(
        `Inclusion archive ${dir} is not under a run timestamp directory (got ${JSON.stringify(run)}), so its fetch time is unknown.`,
      );
    }
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith(".json")) continue;
      const file = join(dir, name);
      let page: unknown;
      try {
        page = JSON.parse(readFileSync(file, "utf8"));
      } catch (error) {
        throw new Error(
          `Inclusion archive ${file} does not parse: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      const bad = (why: string) =>
        new Error(`Inclusion archive ${file} is malformed: ${why}.`);
      if (!isRecord(page)) throw bad("not an object");
      const stored = page.inclusion;
      if (
        !isRecord(stored) ||
        typeof stored.city !== "string" ||
        typeof stored.cid !== "string"
      ) {
        throw bad("no stored inclusion with a city and cid");
      }
      if (!Array.isArray(page.local_results)) {
        throw bad("local_results is not an array");
      }
      for (const record of page.local_results) {
        const problem = archivedRecordProblem(record);
        if (problem) throw bad(problem);
      }
      out.push({
        key: `${stored.city}:${stored.cid}`,
        seenAt,
        records: page.local_results as RawLocalResult[],
      });
    }
  }
  return out;
}

export interface InclusionBusinesses {
  /** One per place_id, the newest fetch, each stamped `lastSeenAt` = its fetch time. */
  businesses: Business[];
  /** Records refused: out of city, or with no coordinates to place them by. */
  rejected: number;
}

/**
 * Normalise archived inclusions into businesses that age like carried ones.
 *
 * An inclusion is NOT a fresh sighting on every load. `mergeCarryOver` stamps
 * every fresh record `now`, so feeding inclusions in as fresh would renew them
 * forever and a business that closed would never retire. Instead each one
 * carries the time Maps last confirmed it, and load.ts hands them to the merge
 * as previous-dataset records, where ADR 0016's grace period applies: an
 * inclusion not refreshed by `pnpm include` within it is retired.
 *
 * Area comes from coordinates (ADR 0011), and a record without them is
 * refused rather than filed under the city id as a fake area.
 */
export function inclusionBusinesses(
  archived: readonly ArchivedInclusion[],
  map: TaxonomyMap,
  city: CityConfig,
): InclusionBusinesses {
  const businesses: Business[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  // `archived` is newest run first, so the first copy of a place_id is the
  // freshest. Deduped before normalising, so a business refused in several
  // runs counts as one refusal.
  for (const { record, seenAt } of archived) {
    if (seen.has(record.place_id!)) continue;
    seen.add(record.place_id!);
    const gps = record.gps_coordinates;
    const area = gps
      ? nearestTile(gps.latitude, gps.longitude, city.tiles)
      : null;
    const business = area ? normalizeBusiness(record, map, area, city) : null;
    if (!business) {
      rejected++;
      continue;
    }
    businesses.push({ ...business, lastSeenAt: seenAt });
  }
  return { businesses, rejected };
}

/**
 * Internal carry-over state on a record whose `lastSeenAt` an inclusion set.
 *
 * Persisted in businesses.json because that file IS the carry-over state:
 * the next load reads it back and nothing else remembers what the crawl last
 * saw. It never reaches DynamoDB (`toItems` copies named fields only) and no
 * page renders it.
 *
 * - `crawled`: a crawl had published this business before the inclusion
 *   replaced it.
 * - `crawlSeenAt`: that crawl copy's own `lastSeenAt`, absent if it had none.
 *
 * Withdrawing the inclusion restores the crawl clock when `crawled`, and
 * deletes the record only when the inclusion was its sole source.
 */
export interface InclusionMarker {
  crawled: boolean;
  crawlSeenAt?: string;
}

/** A Business that may carry the marker. */
export type MaybeIncluded = Business & { _inclusion?: InclusionMarker };

function markerOf(b: MaybeIncluded): InclusionMarker | undefined {
  const m = b._inclusion;
  if (m === undefined) return undefined;
  // Read back from a file on disk, so checked rather than trusted: a marker
  // that cannot be read would decide whether a listing is deleted.
  if (
    !isRecord(m) ||
    typeof m.crawled !== "boolean" ||
    (m.crawlSeenAt !== undefined &&
      (typeof m.crawlSeenAt !== "string" ||
        Number.isNaN(Date.parse(m.crawlSeenAt))))
  ) {
    throw new Error(
      `Business ${b.placeId} has an unreadable _inclusion marker: ${JSON.stringify(m)}.`,
    );
  }
  return m;
}

export interface WithInclusionsCounts {
  /** Inclusions for businesses not in the previous dataset. */
  added: number;
  /** Inclusions that replaced an older previous copy. */
  replaced: number;
  /** Withdrawn inclusions whose record went back to the crawl's own clock. */
  restored: number;
  /** Withdrawn inclusions that were the record's only source, so deleted. */
  removed: number;
}

/**
 * Fold inclusion businesses into the previous dataset before the merge.
 *
 * - Per place_id the more recently confirmed copy wins. A re-fetched
 *   inclusion replaces an older previous copy and renews its clock; an older
 *   archive never overwrites a newer sighting. A previous record with no
 *   timestamp yields to the inclusion, which has one.
 * - Replacing keeps the previous copy's `slug` (an indexed URL must not move
 *   because Firecrawl spells a name differently from SearchApi) and its other
 *   fields where Firecrawl supplies none, and remembers the crawl's sighting
 *   in `_inclusion`.
 * - A `withdrawn` place_id is acted on only if its previous copy carries the
 *   marker: restored to the crawl's `lastSeenAt` when a crawl had seen it,
 *   deleted when the inclusion was its only source.
 */
export function withInclusions(
  previous: readonly MaybeIncluded[],
  inclusions: readonly Business[],
  withdrawn: readonly string[] = [],
): { businesses: MaybeIncluded[]; counts: WithInclusionsCounts } {
  const counts: WithInclusionsCounts = {
    added: 0,
    replaced: 0,
    restored: 0,
    removed: 0,
  };
  const gone = new Set(withdrawn);
  const byId = new Map<string, MaybeIncluded>();
  for (const b of previous) {
    const marker = markerOf(b);
    if (!marker || !gone.has(b.placeId)) {
      byId.set(b.placeId, b);
      continue;
    }
    if (!marker.crawled) {
      counts.removed++;
      continue;
    }
    const { _inclusion: _m, lastSeenAt: _l, ...rest } = b;
    byId.set(
      b.placeId,
      marker.crawlSeenAt === undefined
        ? rest
        : { ...rest, lastSeenAt: marker.crawlSeenAt },
    );
    counts.restored++;
  }

  for (const inc of inclusions) {
    const existing = byId.get(inc.placeId);
    if (!existing) {
      byId.set(inc.placeId, { ...inc, _inclusion: { crawled: false } });
      counts.added++;
      continue;
    }
    const existingMs = existing.lastSeenAt
      ? Date.parse(existing.lastSeenAt)
      : Number.NEGATIVE_INFINITY;
    if (Date.parse(inc.lastSeenAt!) <= existingMs) continue;

    // The crawl's sighting survives repeated refreshes: once marked, the
    // marker is carried forward unchanged rather than overwritten with an
    // inclusion's own stamp.
    const marker: InclusionMarker = markerOf(existing) ?? {
      crawled: true,
      ...(existing.lastSeenAt ? { crawlSeenAt: existing.lastSeenAt } : {}),
    };
    byId.set(inc.placeId, {
      ...existing,
      ...inc,
      slug: existing.slug,
      _inclusion: marker,
    });
    counts.replaced++;
  }
  return { businesses: [...byId.values()], counts };
}

export interface InclusionOutcome extends WithInclusionsCounts {
  /** Inclusion-stamped records in the published set (a fresh crawl copy outranks them). */
  won: number;
  /** Inclusion-stamped records retired: not re-fetched within the grace period. */
  retired: number;
  /** Inclusion-stamped records dropped by the takedown list. */
  suppressed: number;
}

/**
 * `withInclusions` then `mergeCarryOver`, with the inclusions' own outcome
 * split out. load.ts calls this, so the tests exercise the same path.
 *
 * The merge's own `retired` and `suppressed` counts include inclusion records;
 * reporting them separately keeps "the crawl stopped returning N businesses"
 * from being inflated by inclusions nobody re-fetched.
 */
export function mergeWithInclusions(args: {
  previous: readonly MaybeIncluded[];
  fresh: readonly Business[];
  inclusions: readonly Business[];
  withdrawn: readonly string[];
  now: Date;
  maxUnseenDays: number;
  suppressed: ReadonlySet<string>;
  /** The cities this load re-crawled; see `CarryOverOptions.onlyCities`. */
  onlyCities?: ReadonlySet<string>;
}): { merged: CarryOverResult; inclusion: InclusionOutcome } {
  const folded = withInclusions(args.previous, args.inclusions, args.withdrawn);
  const merged = mergeCarryOver(folded.businesses, args.fresh, {
    now: args.now,
    maxUnseenDays: args.maxUnseenDays,
    suppressed: args.suppressed,
    ...(args.onlyCities ? { onlyCities: args.onlyCities } : {}),
  });

  const freshIds = new Set(args.fresh.map((b) => b.placeId));
  const outIds = new Set(merged.businesses.map((b) => b.placeId));
  let retired = 0;
  let suppressed = 0;
  for (const b of folded.businesses) {
    if (b._inclusion === undefined || freshIds.has(b.placeId)) continue;
    if (args.suppressed.has(b.placeId)) suppressed++;
    else if (!outIds.has(b.placeId)) retired++;
  }
  const won = merged.businesses.filter(
    (b) => (b as MaybeIncluded)._inclusion !== undefined,
  ).length;
  return {
    merged,
    inclusion: { ...folded.counts, won, retired, suppressed },
  };
}
