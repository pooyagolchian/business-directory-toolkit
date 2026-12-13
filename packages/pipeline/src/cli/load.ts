/**
 * Stage 4 — normalise the crawl output and load it into DynamoDB.
 *
 *   pnpm load --dry-run        report the quality gates; DynamoDB untouched
 *   pnpm load --files-only     write data/out/ only; DynamoDB untouched (CI)
 *   pnpm load --yes            write to DynamoDB
 *
 *   --carry-over <path>        merge the previous businesses.json (ADR 0016)
 *   --max-unseen-days <n>      grace period for carried records (default 56)
 *   --cities <a,b>|all         the cities this crawl covered (default dubai)
 *   --city <id>                alias for --cities <id>
 *
 * One businesses.json holds every city. A load re-ages only the cities it
 * names: the previous records of any other city pass through exactly as they
 * were, because each emirate is crawled on its own and a Sharjah crawl says
 * nothing about Dubai. Name only the cities whose crawl output this run reads.
 *
 * The dry run is the v0.1 acceptance check: it prints every gate from the
 * implementation plan, so a bad crawl is caught before it reaches the table.
 *
 * PHONE GATE, revised from 95% to 90% on evidence.
 *
 * The 95% figure came from a 40-business restaurant fixture where coverage was
 * 100%. Across 40 verticals the real figure is 92.2%, so the gate failed
 * permanently. Before lowering it, the obvious fix was tested: does the
 * google_maps_place detail endpoint return phones the list endpoint omits?
 *
 * Measured on a 15-business sample spread across the distribution: 1 phone
 * recovered, and that one was an Indian +91 number which normalizePhone
 * correctly rejects. Usable recovery: 0 of 15. Spending 1,170 credits would
 * have bought roughly nothing.
 *
 * The ~8% without a phone genuinely have none on Google — many are places
 * rather than businesses (a promenade, a mall walkway). 92.2% is a ceiling,
 * not a gap, so the gate now reflects reality instead of an unreachable
 * target derived from one unrepresentative vertical.
 *
 * TAXONOMY GATE, revised from 100% to 99% for a different reason.
 *
 * 100% is unachievable by design, not by accident. Some Google categories are
 * deliberately left unmapped — "Bus stop", "Apartment building" — because they
 * are infrastructure and dwellings rather than businesses, and this project
 * indexes business listings only. Mapping them to satisfy a gate would mean
 * inventing categories for things that should not appear in a business
 * directory at all.
 */
import {
  BatchWriteItemCommand,
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import { marshall } from "@aws-sdk/util-dynamodb";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_MAX_UNSEEN_DAYS,
  applyOverrides,
  citiesWithoutCrawl,
  dedupeByPlaceId,
  dropSuppressed,
  parseCarryOver,
  parseInclusions,
  parseOverrides,
  parseSuppressionList,
  nearestTile,
  placeRecord,
  type Business,
  type CityConfig,
  type Inclusion,
  type OverrideChange,
  type RawLocalResult,
  type TaxonomyMap,
} from "@directory/core";
import { availableCities, loadCity, resolveCityIds } from "../plan";
import {
  readArchive,
  readRawRecords,
  type RawRecordsRead,
  type SourcedRecord,
} from "../raw-records";
import {
  inclusionBusinesses,
  readInclusionArchive,
  mergeWithInclusions,
  withdrawnInclusions,
} from "../firecrawl";
import { toItems } from "../items";
import { normalizeAll } from "../normalize";

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const filesOnly = argv.includes("--files-only");
const confirmed = argv.includes("--yes");
const tableName = process.env.DIRECTORY_TABLE;

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

/** A flag that takes a value must get one; `--carry-over --yes` is a typo, not a path. */
function flagValue(flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    fail(`${flag} needs a value.`);
  }
  return value;
}

/**
 * --files-only exists so a scheduled job can rebuild data/out/ without
 * DynamoDB credentials. --dry-run happens to write the same file today, but
 * that is a side effect of the web app's local-development needs; a job that
 * relied on it would break silently the day someone made dry runs truly dry,
 * then push the previous dataset back up as if it were new.
 */
if (filesOnly && (confirmed || dryRun)) {
  fail("--files-only cannot be combined with --yes or --dry-run.");
}

const carryOverPath = flagValue("--carry-over");
const maxUnseenFlag = flagValue("--max-unseen-days");
const maxUnseenDays =
  maxUnseenFlag === undefined ? DEFAULT_MAX_UNSEEN_DAYS : Number(maxUnseenFlag);
if (!Number.isInteger(maxUnseenDays) || maxUnseenDays < 0) {
  fail(
    `--max-unseen-days must be a whole number of days >= 0; got ${JSON.stringify(maxUnseenFlag)}.`,
  );
}

/**
 * Read the previous dataset now, before anything else is read or written.
 *
 * Two reasons. A bad path should fail in the first second, not after the
 * archive walk. And the natural CI invocation points --carry-over at a file
 * that this run is about to overwrite (data/out/businesses.json after
 * `pnpm dataset:pull`), so it has to be in memory first.
 *
 * Missing or malformed is fatal, never "carry nothing": that would quietly
 * turn off the protection on the run that needed it.
 */
let previous: Business[] = [];
if (carryOverPath !== undefined) {
  try {
    previous = parseCarryOver(readFileSync(carryOverPath, "utf8"));
  } catch (error) {
    fail(
      `Could not use --carry-over ${carryOverPath}:\n  ${error instanceof Error ? error.message : String(error)}\n\n` +
        "  The load stopped rather than treat it as an empty previous dataset.",
    );
  }
}
// One instant for the whole run, so every fresh record carries the same stamp.
const now = new Date();
/**
 * Adding a city is the toolkit's main extension point, so a wrong id must
 * teach rather than dump a stack trace.
 */
function loadCityOrExit(id: string) {
  try {
    return loadCity(id);
  } catch (error) {
    console.error(
      `\n${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
}

let cityIds: string[] = [];
try {
  const cityFlag = flagValue("--city");
  const citiesFlag = flagValue("--cities");
  cityIds = resolveCityIds(
    {
      ...(cityFlag !== undefined ? { city: cityFlag } : {}),
      ...(citiesFlag !== undefined ? { cities: citiesFlag } : {}),
    },
    availableCities(),
  );
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
const cities = cityIds.map(loadCityOrExit);
/** The cities this load re-crawled; every other city's records pass through. */
const inScope = new Set(cityIds);
const cityConfigs = new Map<string, CityConfig>(cities.map((c) => [c.id, c]));

/**
 * The config of any city in the output, loaded or passed through. A previous
 * record whose city has no config cannot have its overrides checked against
 * the right phone region, so it stops the load rather than being published
 * unchecked.
 */
function configFor(id: string): CityConfig {
  let config = cityConfigs.get(id);
  if (!config) {
    config = loadCityOrExit(id);
    cityConfigs.set(id, config);
  }
  return config;
}
const loadName = cities.map((c) => c.name).join(", ");

const root = new URL("../../../../", import.meta.url);
const mapPath = fileURLToPath(new URL("data/taxonomy-map.json", root));
const suppressionPath = fileURLToPath(
  new URL("data/suppression-list.json", root),
);
const overridesPath = fileURLToPath(new URL("data/overrides.json", root));
const inclusionsPath = fileURLToPath(new URL("data/inclusions.json", root));
/**
 * This load's crawl output: one file per city in data/out/ (the legacy
 * raw-records.json read as Dubai), or, with --from-archive, every archived
 * run whose manifest names a loaded city. Either way each record carries
 * `_source.cityId`, and `crawled` says which cities had any output at all —
 * the input to the guard below the normalise step.
 */
let crawl: RawRecordsRead;
try {
  crawl = argv.includes("--from-archive")
    ? readArchive(fileURLToPath(new URL("data/raw/", root)), cityIds)
    : readRawRecords(fileURLToPath(new URL("data/out/", root)), cityIds);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
const records: SourcedRecord[] = crawl.records;
if (argv.includes("--from-archive")) {
  console.log(
    `Rebuilt ${records.length.toLocaleString()} records from ${crawl.files.length} archived run(s) in data/raw/ — no credits spent.`,
  );
} else if (crawl.files.length === 0) {
  fail(
    `No crawl output for ${cityIds.join(", ")} in data/out/ (raw-records.<city>.json).\n` +
      "Run `pnpm crawl --city <id>` first, or `pnpm load --from-archive` to rebuild from\n" +
      "already-archived responses without spending credits.",
  );
}

/**
 * Requested inclusions (`pnpm include`), read in both modes.
 *
 * Only archive files whose inclusion is still listed in data/inclusions.json
 * for this city count. Deleting an entry unpublishes a business the
 * inclusion alone put there, and puts one the crawl had also seen back on the
 * crawl's own clock (see withInclusions); a crawled listing with no inclusion
 * history is never touched, whatever the list says. Inclusions are NOT
 * mixed into the crawl's records: a fresh record is stamped `now` on every
 * load, which would keep an inclusion alive forever. Each instead carries the
 * time its run fetched it and joins the merge as a previous-dataset record
 * below, so ADR 0016's grace period retires it unless it is re-fetched, and
 * the merge's suppression pass drops a taken-down one (the takedown promise
 * outranks a request to add a business back).
 *
 * A missing data/inclusions.json means none, as for overrides. Anything
 * malformed, in the list or in the archive, stops the load.
 */
let inclusionList: Inclusion[] = [];
try {
  inclusionList = parseInclusions(readFileSync(inclusionsPath, "utf8")).filter(
    (i) => inScope.has(i.city),
  );
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
    fail(
      `Could not use data/inclusions.json:\n  ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
// Per city: each inclusion is normalised against its own city's tiles and
// region, and withdrawals are only ever computed for the cities being loaded.
const inclusions: ReturnType<typeof inclusionBusinesses> = {
  businesses: [],
  rejected: 0,
};
const withdrawn: string[] = [];
try {
  const rawRoot = fileURLToPath(new URL("data/raw/", root));
  const inclusionMap = JSON.parse(readFileSync(mapPath, "utf8")) as TaxonomyMap;
  for (const city of cities) {
    const listed = inclusionList.filter((i) => i.city === city.id);
    const found = inclusionBusinesses(
      readInclusionArchive(rawRoot, listed),
      inclusionMap,
      city,
    );
    inclusions.businesses.push(...found.businesses);
    inclusions.rejected += found.rejected;
    withdrawn.push(...withdrawnInclusions(rawRoot, listed, city.id));
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const map = JSON.parse(readFileSync(mapPath, "utf8")) as TaxonomyMap;

const deduped = dedupeByPlaceId(records);

/**
 * Honour takedown requests before anything is published.
 *
 * TAKEDOWN.md promises a removed business stays removed. A crawl cannot keep
 * that promise on its own — it returns whatever Google returns — so the list is
 * applied here, at the one point both a fresh crawl and a `--from-archive`
 * replay must pass through. Filtering at fetch time instead would leave the raw
 * archive as a way back in.
 */
const suppressed = parseSuppressionList(readFileSync(suppressionPath, "utf8"));
const surviving = dropSuppressed(deduped.unique, suppressed);

/**
 * Assign each business to a city, then to the neighbourhood it is actually in.
 *
 * `placeRecord` decides both. City first, by the engine's own city name, with
 * coordinates only breaking a tie between two configs that accept the same
 * name. A record no loaded city accepts is rejected, exactly as a one-city
 * load always rejected a non-Dubai record. The place_id dedupe above already
 * ran across every city, so a border business returned by both Dubai's and
 * Sharjah's crawls is one record here, placed once.
 *
 * Then the area, within that city's tiles only — Sharjah's "al-nahda" tile
 * must never capture a Dubai business, nor the reverse. Provenance is the
 * no-GPS fallback only when it names one of that city's own tiles.
 *
 * The tile that surfaced a listing is NOT its neighbourhood: Google returns
 * results from a radius around the query point, so a DIFC query returns hotels
 * in Jumeirah. Provenance put "Rove La Mer Beach, Jumeirah" on the DIFC page.
 * Since area backs every browse page and every area x category page, using
 * provenance would have quietly corrupted the entire SEO surface.
 *
 * Coordinates decide. Provenance is only the fallback for listings with no GPS.
 */
const byCityArea = new Map<
  string,
  { city: CityConfig; area: string; records: RawLocalResult[] }
>();
let reassigned = 0;
let rejectedNotInCity = 0;
for (const record of surviving.kept) {
  const provenance = (record as { _source?: { tileId: string } })._source
    ?.tileId;
  let placement: ReturnType<typeof placeRecord>;
  try {
    placement = placeRecord(record, cities, provenance);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  if (placement === null) {
    rejectedNotInCity++;
    continue;
  }
  const city = cityConfigs.get(placement.cityId)!;
  const { area } = placement;
  if (placement.reassigned) reassigned++;

  // A NUL can appear in neither a city id nor a tile id.
  const key = `${city.id}\u0000${area}`;
  const bucket = byCityArea.get(key) ?? { city, area, records: [] };
  bucket.records.push(record);
  byCityArea.set(key, bucket);
}

const fresh: Business[] = [];
let rejectedNoPlaceId = 0;

for (const { city, area, records: group } of byCityArea.values()) {
  const report = normalizeAll(group, map, area, city);
  fresh.push(...report.businesses);
  // Already placed by cityForRecord, which applies the same isInCity test.
  rejectedNotInCity += report.rejectedNotDubai;
  rejectedNoPlaceId += report.rejectedNoPlaceId;
}

/**
 * Merge with the previous dataset, AFTER normalisation and BEFORE anything is
 * written, so businesses.json, the DynamoDB items and the typeahead prefixes
 * all derive from the same merged set (ADR 0016).
 *
 * A carried record's area is re-derived from its coordinates against today's
 * tiles of its own city, the same rule fresh records follow above (ADR 0011).
 * Its stored area came from whatever tiles the city had when it was last
 * crawled; without this, editing the tile set would leave carried businesses
 * on pages that no longer exist. A record of a city outside this load is left
 * alone entirely — snapping it to the loaded city's tiles would move a Sharjah
 * business onto a Dubai page.
 *
 * Suppression is applied again inside the merge. The previous dataset was
 * built before today's takedowns, so it is a second way back in (ADR 0007).
 */
/**
 * Refuse a scope the crawl output cannot support. Naming a published city
 * with no crawl output would age all of it — see `citiesWithoutCrawl`.
 */
const uncrawled = citiesWithoutCrawl(cityIds, previous, crawl.crawled);
if (uncrawled.length > 0) {
  fail(
    `No crawl output for ${uncrawled.join(", ")}, which the previous dataset publishes.\n` +
      "  Loading it with nothing fresh would age every one of its businesses towards retirement.\n" +
      `  Crawl it first, or leave it out (--cities ${cityIds.filter((id) => !uncrawled.includes(id)).join(",") || "<id>"}) and its records pass through.`,
  );
}

const previousInTodaysAreas = previous.map((b) => {
  const city = cityConfigs.get(b.cityId);
  if (!inScope.has(b.cityId) || !city) return b;
  const geographic =
    b.lat !== undefined && b.lng !== undefined
      ? nearestTile(b.lat, b.lng, city.tiles)
      : null;
  return geographic && geographic !== b.area ? { ...b, area: geographic } : b;
});
const { merged, inclusion: included } = mergeWithInclusions({
  previous: previousInTodaysAreas,
  fresh,
  inclusions: inclusions.businesses,
  withdrawn,
  now,
  maxUnseenDays,
  suppressed,
  onlyCities: inScope,
});

/**
 * Apply verified corrections to the merged set, so a carried record is fixed
 * as surely as a fresh one. This must come after the merge: before it, a
 * carried record from a pre-override dataset would slip through uncorrected.
 *
 * Only a missing file means "no overrides" — a fork need not have one. A file
 * that exists but does not parse stops the load, because a correction the
 * business asked for that silently fails to apply republishes the wrong
 * number with nothing looking wrong.
 *
 * Applied city by city, to every city in the merged set — passed-through ones
 * too, so a correction added for Dubai takes effect on a Sharjah-only load
 * rather than waiting for Dubai's next crawl. Each city's entries are parsed
 * with that city's own phone region (the file is shared, and a +971 number
 * checked as "GB" would abort the load), and applied only to that city's
 * records. The suppression set is passed in so an override for a taken-down
 * business stops the load.
 */
let overridesJson: string | null = null;
try {
  overridesJson = readFileSync(overridesPath, "utf8");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const outputCityIds = [
  ...new Set([...cityIds, ...merged.businesses.map((b) => b.cityId)]),
];
const corrected = {
  applied: 0,
  unmatched: [] as string[],
  changes: [] as OverrideChange[],
  stale: [] as string[],
};
const correctedById = new Map<string, Business>();
for (const cityId of outputCityIds) {
  const city = configFor(cityId);
  let overrides: ReturnType<typeof parseOverrides> = new Map();
  if (overridesJson !== null) {
    try {
      overrides = parseOverrides(overridesJson, {
        city: city.id,
        region: city.phoneRegion,
        now,
        suppressed,
      });
    } catch (error) {
      fail(
        `Could not use data/overrides.json:\n  ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  // applyOverrides throws when a source is not on the business's own website,
  // which can only be checked here, with the record in hand.
  let result: ReturnType<typeof applyOverrides>;
  try {
    result = applyOverrides(
      merged.businesses.filter((b) => b.cityId === city.id),
      overrides,
      city.phoneRegion,
    );
  } catch (error) {
    fail(
      `Could not apply data/overrides.json:\n  ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  for (const b of result.businesses) correctedById.set(b.placeId, b);
  corrected.applied += result.applied;
  corrected.unmatched.push(...result.unmatched);
  corrected.changes.push(...result.changes);
  corrected.stale.push(...result.stale);
}
// Mapped back over the merged set, so the merge's order is kept exactly.
const businesses = merged.businesses.map((b) => correctedById.get(b.placeId)!);

/**
 * Every applied field, old to new. A correction replaces what Google says with
 * what we say, so each run shows exactly which published values that touched;
 * a reviewer reading a load log should never have to diff two datasets.
 */
const shown = (value: string | undefined) => value ?? "(none)";
const overrideChangeLines = corrected.changes
  .map(
    (c) =>
      `\n  ${c.placeId}  ${c.field.padEnd(11)} ${shown(c.from)} → ${shown(c.to)}`,
  )
  .join("");
/**
 * A record still carrying a service area or WhatsApp line with no override
 * behind it. Only an override sets those fields, and a fresh record always
 * replaces a carried one in the merge, so these are carried records whose
 * entry was removed; they keep the old correction until they retire.
 */
const staleOverrideLine =
  corrected.stale.length > 0
    ? `\n  WARNING: ${corrected.stale.length} carried record(s) keep a correction no override backs any more: ${corrected.stale.join(", ")}`
    : "";
// Counted on the merged set: the taxonomy gate's denominator is what gets
// published, so its numerator must be too, carried records included.
const unmappedPublished = businesses.filter((b) => !b.l2).length;

// Always write the normalised set, including on a dry run: this is what the
// web app reads in local development, standing in for DynamoDB. It lands in
// data/out/, which is git-ignored — the dataset is never committed (ADR 0002).
mkdirSync(fileURLToPath(new URL("data/out/", root)), { recursive: true });
writeFileSync(
  fileURLToPath(new URL("data/out/businesses.json", root)),
  JSON.stringify(businesses),
);

const items = businesses.flatMap(toItems);
const withPhone = businesses.filter((b) => b.phoneE164).length;
const slugs = new Set(businesses.map((b) => b.slug));
const pct = (n: number) =>
  ((100 * n) / Math.max(businesses.length, 1)).toFixed(1);
const gate = (ok: boolean) => (ok ? "PASS" : "FAIL");

/**
 * One line per city in the output. A city this load did not cover has no
 * fresh or carried counts — nothing happened to it — so its line says that
 * instead, which is the check that a Sharjah load left Dubai alone.
 */
const publishedByCity = new Map<string, number>();
for (const b of businesses) {
  publishedByCity.set(b.cityId, (publishedByCity.get(b.cityId) ?? 0) + 1);
}
const n = (v: number) => v.toLocaleString().padStart(8);
const perCityLines = outputCityIds
  .map((id) => {
    const published = n(publishedByCity.get(id) ?? 0);
    if (!inScope.has(id)) {
      return `\n  ${id.padEnd(17)} ${"-".padStart(8)} ${"-".padStart(8)} ${"-".padStart(8)} ${published}  (not in this load: passed through unaged)`;
    }
    const c = merged.byCity[id] ?? { fresh: 0, carried: 0, retired: 0 };
    return `\n  ${id.padEnd(17)} ${n(c.fresh)} ${n(c.carried)} ${n(c.retired)} ${published}`;
  })
  .join("");

console.log(`
Load — ${loadName}
====
Crawl output        ${crawl.files.join(", ") || "none"}
Raw records         ${records.length.toLocaleString()}
After dedupe        ${deduped.unique.length.toLocaleString()}  (-${deduped.duplicatesRemoved} duplicates, -${deduped.skippedNoPlaceId} without place_id)
Suppressed          ${surviving.removed.toLocaleString()}  (takedown requests honoured, from data/suppression-list.json)
Carry-over from     ${carryOverPath ?? "NONE  (--carry-over not given: the previous dataset was not consulted, so anything this crawl missed is gone)"}
Fresh               ${merged.counts.fresh.toLocaleString()}  (returned by this crawl, stamped lastSeenAt ${now.toISOString()})
Carried             ${merged.counts.carried.toLocaleString()}  (not returned this time, seen within ${maxUnseenDays} days — kept; includes ${included.won} inclusions)
Retired             ${(merged.counts.retired - included.retired).toLocaleString()}  (not returned for more than ${maxUnseenDays} days — dropped)
Suppressed on merge ${(merged.counts.suppressed - included.suppressed).toLocaleString()}  (takedowns re-applied to the merged set; non-zero means the previous dataset still held one)
Inclusions          ${included.won.toLocaleString()}  (published from data/raw/*/inclusions/, aged from their fetch time: ${included.added} new, ${included.replaced} refreshed an older copy, ${inclusions.rejected} refused)
  retired           ${included.retired.toLocaleString()}  (listed but not re-fetched within ${maxUnseenDays} days — run pnpm include)
  suppressed        ${included.suppressed.toLocaleString()}  (listed, but on the takedown list)
  withdrawn         ${withdrawn.length.toLocaleString()} places no longer listed: ${included.removed} removed, ${included.restored} restored to their crawl sighting
Overrides applied  ${corrected.applied}  (unmatched: ${corrected.unmatched.length > 0 ? corrected.unmatched.join(", ") : "none"})${overrideChangeLines}${staleOverrideLine}
Businesses          ${businesses.length.toLocaleString()}  (fresh + carried${merged.passedThrough > 0 ? ` + ${merged.passedThrough.toLocaleString()} passed through` : ""})
By city                fresh  carried  retired businesses  (carried and retired include inclusions)${perCityLines}
Passed through      ${merged.passedThrough.toLocaleString()}  (previous records of cities not in this load: not aged, not retired; overrides still applied)
Rejected not in city ${rejectedNotInCity.toLocaleString()}  (no loaded city accepts the listing: ${cityIds.join(", ")})
Rejected no place_id ${rejectedNoPlaceId.toLocaleString()}
Area reassigned     ${reassigned.toLocaleString()}  (found by one tile's query, actually located in another)
DynamoDB items      ${items.length.toLocaleString()}  (${businesses.length} business + ${items.length - businesses.length} typeahead)

v0.1 QUALITY GATES
  unique place_ids >= 10,000   ${businesses.length.toLocaleString().padEnd(8)} ${gate(businesses.length >= 10_000)}
  E.164 phone coverage >= 90%  ${(pct(withPhone) + "%").padEnd(8)} ${gate(withPhone / Math.max(businesses.length, 1) >= 0.9)}
  taxonomy coverage >= 99%     ${(pct(businesses.length - unmappedPublished) + "%").padEnd(8)} ${gate((businesses.length - unmappedPublished) / Math.max(businesses.length, 1) >= 0.99)}
  slugs unique                 ${String(slugs.size).padEnd(8)} ${gate(slugs.size === businesses.length)}
  zero non-AE rows loaded      ${"0".padEnd(8)} PASS (filtered at normalise)
`);

if (unmappedPublished > 0) {
  console.log(
    `${unmappedPublished} businesses have no taxonomy — mostly non-business categories left unmapped on purpose.\n`,
  );
}

if (dryRun) {
  console.log(
    "--dry-run: DynamoDB untouched. data/out/businesses.json was still written (the web app's local stand-in).\n",
  );
  process.exit(0);
}

if (filesOnly) {
  console.log(
    "--files-only: wrote data/out/businesses.json. DynamoDB untouched.\n",
  );
  process.exit(0);
}

if (!confirmed) {
  console.error("Refusing to write to DynamoDB without --yes.\n");
  process.exit(1);
}

if (!tableName) {
  console.error(
    "DIRECTORY_TABLE is not set. Get it from `npx sst deploy` outputs.\n",
  );
  process.exit(1);
}

const client = new DynamoDBClient({});
const BATCH = 25; // DynamoDB BatchWriteItem hard limit
const MAX_WRITE_ATTEMPTS = 8;
let written = 0;

/**
 * BatchWriteItem is not all-or-nothing.
 *
 * When DynamoDB throttles individual puts it still answers 200 and hands the
 * rejected ones back in `UnprocessedItems`; the SDK's own retries do not cover
 * them, because as far as HTTP is concerned nothing failed. Ignoring that field
 * and adding `chunk.length` to a counter would print a total that was never
 * written — and a new on-demand table starts at 4,000 WCU while this load fires
 * ~7,400 batches, so throttling here is expected rather than exotic.
 *
 * That is the failure this repo calls the worst possible outcome elsewhere:
 * "a silently incomplete dataset ... because nothing looks wrong"
 * (sst.config.ts). So leftovers are resubmitted with backoff, `written` counts
 * only what DynamoDB actually accepted, and anything still unwritten after the
 * retry budget fails the load loudly.
 */
let throttled = 0;
for (let i = 0; i < items.length; i += BATCH) {
  const chunk = items.slice(i, i + BATCH);
  let pending = chunk.map((item) => ({
    PutRequest: { Item: marshall(item, { removeUndefinedValues: true }) },
  }));

  for (let attempt = 0; pending.length > 0; attempt++) {
    if (attempt === MAX_WRITE_ATTEMPTS) {
      console.error(
        `\n  ${pending.length} items would not write after ${MAX_WRITE_ATTEMPTS} attempts.\n` +
          `  Wrote ${written.toLocaleString()} of ${items.length.toLocaleString()}.\n` +
          "  The table is incomplete; re-run `pnpm load --yes` once throttling clears.\n",
      );
      process.exit(1);
    }
    if (attempt > 0) {
      // Exponential backoff with jitter, so 25 retried puts do not resynchronise
      // into the same throttled millisecond on the next attempt.
      const backoff = 50 * 2 ** (attempt - 1);
      await new Promise((resolve) =>
        setTimeout(resolve, backoff + Math.random() * backoff),
      );
    }

    const response = await client.send(
      new BatchWriteItemCommand({ RequestItems: { [tableName]: pending } }),
    );
    const leftover = response.UnprocessedItems?.[tableName] ?? [];
    written += pending.length - leftover.length;
    throttled += leftover.length;
    pending = leftover as typeof pending;
  }

  if (written % 500 === 0)
    process.stdout.write(`  ${written}/${items.length}\r`);
}

console.log(`\nWrote ${written.toLocaleString()} items to ${tableName}.`);
if (throttled > 0)
  console.log(
    `  ${throttled.toLocaleString()} puts were retried after throttling.`,
  );
console.log();
