import type { CountryCode } from "libphonenumber-js";

/**
 * A single entry from the SearchApi Google Maps engine `local_results` array.
 *
 * Every field is optional. The engine omits fields per listing rather than
 * returning nulls — 2 of 100 probed Dubai restaurants had no `phone` at all —
 * so nothing here can be assumed present.
 */
export interface RawLocalResult {
  position?: number;
  place_id?: string;
  data_id?: string;
  ludocid?: string;
  kgmid?: string;
  title?: string;
  description?: string;
  address?: string;
  /** Observed in two forms: "Dubai" and "Dubai - United Arab Emirates". */
  city?: string;
  country_code?: string;
  timezone?: string;
  /** Local format, never E.164. e.g. "04 577 6680". */
  phone?: string;
  rating?: number;
  reviews?: number;
  website?: string;
  domain?: string;
  gps_coordinates?: { latitude: number; longitude: number };
  /** The primary category string. */
  type?: string;
  /** All category strings. Observed up to 9 on one business. */
  types?: string[];
  open_state?: string;
  hours?: string;
  open_hours?: Record<string, string>;
  thumbnail?: string;
  images?: string[];
  /** Accessibility, payments, service options. Present on ~91% of listings. */
  extensions?: unknown;
}

/** A resolved position in the three-level taxonomy. `l3` is optional by design. */
export interface TaxonomyNode {
  l1: string;
  l2: string;
  l3?: string;
}

/**
 * A normalised business — the shape everything downstream reads.
 *
 * Lives in core rather than in the pipeline because the web app consumes it
 * too, and the web package deliberately depends only on core.
 */
export interface Business {
  placeId: string;
  slug: string;
  title: string;
  /**
   * The `data/cities/<id>.json` this business belongs to, e.g. "dubai".
   *
   * Required because an area id means nothing without it: Dubai and Sharjah
   * both have an "al-nahda", and once one site serves every emirate an area
   * page keyed by area alone would mix the two. Records from before the UAE
   * expansion lack it; `parseCarryOver` reads them as Dubai, which is the only
   * city that dataset was ever crawled from.
   */
  cityId: string;
  /** The tile that surfaced this listing; becomes the neighbourhood. */
  area: string;
  address?: string;
  lat?: number;
  lng?: number;
  /** Exactly as the engine returned it, e.g. "04 577 6680". */
  phoneRaw?: string;
  /** Canonical form, e.g. "+97145776680". */
  phoneE164?: string;
  phoneType?: "landline" | "mobile" | "unknown";
  /**
   * Set only by `data/overrides.json`, when an override supplies the phone.
   *
   * It means a person checked this number against the business's own page, so
   * `publicPhone` may publish it even when it is a mobile with no website.
   * Absent rather than false everywhere else.
   */
  phoneVerified?: true;
  /**
   * A separate WhatsApp line, E.164. Only ever set by `data/overrides.json`.
   *
   * The engine returns one phone and some businesses give Google their
   * WhatsApp number, so calls go to a line nobody answers. Keeping the two
   * apart lets the page offer both, each for what it is actually for.
   */
  whatsappE164?: string;
  /**
   * Display label for a business with no walk-in premises, e.g. "Dubai, UAE —
   * mobile service, by appointment". Only ever set by `data/overrides.json`.
   *
   * Its presence means "there is nowhere to go": address and coordinates have
   * been removed, and the record must stay off area pages, since an area is
   * derived from coordinates it no longer has.
   */
  serviceArea?: string;
  website?: string;
  domain?: string;
  rating?: number;
  reviews?: number;
  l1?: string;
  l2?: string;
  l3?: string;
  types: string[];
  thumbnail?: string;
  openHours?: Record<string, string>;
  dataId?: string;
  /** Slugified attributes, e.g. "wheelchair-accessible-entrance". */
  accessibility?: string[];
  payments?: string[];
  services?: string[];
  /**
   * ISO 8601 instant of the last load whose crawl returned this business.
   *
   * Optional because every record built before carry-over existed lacks it, and
   * a fork's hand-built dataset may too. `mergeCarryOver` reads it to decide how
   * long a business the crawl stopped returning stays published — ADR 0016.
   */
  lastSeenAt?: string;
}

/** `data/taxonomy-map.json`: one Google category string → one taxonomy node. */
export type TaxonomyMap = Record<string, TaxonomyNode>;

/** A rectangle in WGS84 degrees. Cities may need several. */
export interface BoundingBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export type Density = "dense" | "medium" | "sparse";
export type Tier = "broad" | "standard" | "niche";

export interface CityTile {
  id: string;
  name: string;
  lat: number;
  lng: number;
  zoom: number;
  density: Density;
}

export interface CityCategory {
  q: string;
  tier: Tier;
}

/**
 * Everything the toolkit needs to crawl one city.
 *
 * This is the file a user writes to point the pipeline somewhere new. Nothing
 * downstream hard-codes a city, so adding Riyadh or Manchester is config, not
 * code — see docs/adr/0005-toolkit-not-directory.md.
 */
export interface CityConfig {
  id: string;
  name: string;
  /** ISO 3166-1 alpha-2, matched against the engine's `country_code`. */
  countryCode: string;
  /** Region passed to libphonenumber for E.164 normalisation. */
  phoneRegion: CountryCode;
  /**
   * City strings to accept, lowercased. More than one when a city has
   * administratively separate areas (Dubai includes Hatta).
   */
  cityNames: string[];
  /** Sanity check only; `cityNames` is the primary filter. */
  boundingBoxes: BoundingBox[];
  tiles: CityTile[];
  categories: CityCategory[];
  /**
   * Where this config came from.
   *
   * Optional, because a fork must still be able to drop in a minimal JSON file
   * — that is ADR 0005's core promise, and it outranks compile-time provenance.
   * But its ABSENCE means unverified, never verified: see `verificationState`.
   */
  verification?: CityVerification;
}

/**
 * A config the generator produced from open data, which nobody has crawled yet.
 *
 * `generator` is a version rather than a name so a bad batch is traceable back
 * to the code that emitted it.
 */
export interface GeneratedProvenance {
  status: "generated";
  /** e.g. "openstreetmap". */
  source: string;
  /** ISO yyyy-mm-dd. */
  generatedAt: string;
  /** Version of the generator that emitted this config. */
  generator: string;
}

/**
 * A config someone actually crawled, carrying what they measured.
 *
 * Evidence rather than a boolean: a bare `verified: true` invites a flip, while
 * these numbers are checkable by re-running the crawl and cost a real crawl to
 * produce. Nothing verifies them cryptographically, and that limit is the
 * honest boundary of the claim.
 */
export interface VerifiedProvenance {
  status: "verified";
  /** ISO yyyy-mm-dd. */
  crawledAt: string;
  requests: number;
  uniqueBusinesses: number;
  /** The subset of `uniqueBusinesses` that passed `isInCity`. */
  inCity: number;
}

export type CityVerification = GeneratedProvenance | VerifiedProvenance;

/** Absence is deliberately its own state, and it is not "verified". */
export type VerificationState = "verified" | "generated" | "unknown";
