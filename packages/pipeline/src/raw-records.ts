/**
 * Where a crawl's parsed records live, per city.
 *
 * Until the UAE expansion, `pnpm crawl` wrote one data/out/raw-records.json
 * and nothing in it said which city it came from. Crawling Sharjah would have
 * overwritten Dubai's records, and a load naming Dubai would then have found
 * no Dubai records and aged every Dubai business towards retirement. So each
 * city now gets its own file, every record carries `_source.cityId`, and each
 * archived run carries a manifest naming its city.
 *
 * What was written before that is read as Dubai — LEGACY_CITY_ID, for the same
 * reason `parseCarryOver` uses it: Dubai is the only city that output was ever
 * crawled from.
 */
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CITY_ID, LEGACY_CITY_ID, type RawLocalResult } from "@directory/core";

/** Provenance as load reads it: the city and tile whose query surfaced it. */
export type SourcedRecord = RawLocalResult & {
  _source?: { tileId?: string; cityId?: string } & Record<string, unknown>;
};

/** The pre-expansion file, read as Dubai when no raw-records.dubai.json exists. */
export const LEGACY_RAW_RECORDS = "raw-records.json";

/** Written at the root of data/raw/<runId>/ before the first request. */
export const RUN_MANIFEST = "_run.json";

/** Directories under data/raw/<runId>/ that are not tiles. */
const NON_TILE_DIRS = new Set(["inclusions", "firecrawl"]);

function requireCityId(id: string): string {
  // The id becomes part of a file name.
  if (!CITY_ID.test(id)) {
    throw new Error(`${JSON.stringify(id)} is not a valid city id.`);
  }
  return id;
}

export function rawRecordsFile(cityId: string): string {
  return `raw-records.${requireCityId(cityId)}.json`;
}

export interface RawRecordsRead {
  records: SourcedRecord[];
  /** Cities that had crawl output, whether or not any record survived. */
  crawled: Set<string>;
  /** The files actually read, for the load log. */
  files: string[];
}

/**
 * Stamp the city onto records that predate `_source.cityId`, and refuse ones
 * stamped with a different city: a copied or renamed file would otherwise
 * publish one city's crawl under another's name.
 */
function attribute(
  records: SourcedRecord[],
  cityId: string,
  where: string,
): SourcedRecord[] {
  return records.map((r) => {
    const stamped = r._source?.cityId;
    if (stamped !== undefined && stamped !== cityId) {
      throw new Error(
        `${where}: record ${r.place_id ?? "(no place_id)"} was crawled for ${JSON.stringify(stamped)}, but is being read as ${JSON.stringify(cityId)}.`,
      );
    }
    return { ...r, _source: { ...r._source, cityId } };
  });
}

/**
 * Read each requested city's crawl output from data/out/.
 *
 * A missing file is not an error here — the city simply has no crawl output,
 * and the caller decides whether that is fatal (`citiesWithoutCrawl`). A file
 * that exists but does not parse is, because treating it as empty would age
 * the whole city.
 */
export function readRawRecords(
  outDir: string,
  cityIds: readonly string[],
): RawRecordsRead {
  let present: Set<string>;
  try {
    present = new Set(readdirSync(outDir));
  } catch {
    present = new Set();
  }

  const records: SourcedRecord[] = [];
  const crawled = new Set<string>();
  const files: string[] = [];
  for (const cityId of cityIds) {
    let file = rawRecordsFile(cityId);
    // A per-city Dubai file was written by a newer crawl than the legacy one,
    // so it replaces it: reading both would count the old crawl's records
    // as fresh sightings today.
    if (
      !present.has(file) &&
      cityId === LEGACY_CITY_ID &&
      present.has(LEGACY_RAW_RECORDS)
    ) {
      file = LEGACY_RAW_RECORDS;
    }
    if (!present.has(file)) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(outDir, file), "utf8"));
    } catch (error) {
      throw new Error(
        `data/out/${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`data/out/${file} must be a JSON array of records.`);
    }
    records.push(
      ...attribute(parsed as SourcedRecord[], cityId, `data/out/${file}`),
    );
    crawled.add(cityId);
    files.push(file);
  }
  return { records, crawled, files };
}

/** The manifest body, so the crawl and the tests write the same shape. */
export function runManifest(cityId: string): { cityId: string } {
  return { cityId: requireCityId(cityId) };
}

/**
 * The city an archived run belongs to. No manifest means a run from before
 * manifests existed, all of which were Dubai. A manifest that cannot be read
 * stops the load: guessing would put a whole run under the wrong city.
 */
function runCity(runDir: string): string {
  let raw: string;
  try {
    raw = readFileSync(join(runDir, RUN_MANIFEST), "utf8");
  } catch {
    return LEGACY_CITY_ID;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  const cityId = (parsed as { cityId?: unknown } | undefined)?.cityId;
  if (typeof cityId !== "string" || !CITY_ID.test(cityId)) {
    throw new Error(
      `${join(basename(runDir), RUN_MANIFEST)} has no valid cityId; expected {"cityId": "<id>"}.`,
    );
  }
  return cityId;
}

/**
 * Rebuild the requested cities' records from the raw archive, data/raw/.
 *
 * This is the payoff for archiving every response before parsing: a crawl that
 * is still running, or one that finished months ago, can be re-normalised and
 * re-loaded without spending a single credit. The layout is
 * raw/{runId}/{tileId}/{query}-p{n}.json, so the tile is recovered from the
 * path and the city from the run's manifest. Runs of cities outside the load
 * are skipped, exactly as their per-city files are in `readRawRecords`.
 */
export function readArchive(
  rawRoot: string,
  cityIds: readonly string[],
): RawRecordsRead {
  const wanted = new Set(cityIds);
  const records: SourcedRecord[] = [];
  const crawled = new Set<string>();
  const runs: string[] = [];

  let entries;
  try {
    entries = readdirSync(rawRoot, { withFileTypes: true });
  } catch {
    return { records, crawled, files: runs };
  }

  for (const run of entries) {
    if (!run.isDirectory()) continue;
    const runDir = join(rawRoot, run.name);
    const cityId = runCity(runDir);
    if (!wanted.has(cityId)) continue;

    let pages = 0;
    const walk = (dir: string, tileId: string | null) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          // inclusions/ is read by readInclusionArchive on every load; walking
          // it here too would count each inclusion twice. firecrawl/ holds raw
          // Firecrawl responses, which have no local_results to read.
          if (NON_TILE_DIRS.has(entry.name)) continue;
          // The first level below the run is the tile.
          walk(full, tileId ?? entry.name);
        } else if (entry.name.endsWith(".json") && tileId !== null) {
          try {
            const page = JSON.parse(readFileSync(full, "utf8")) as {
              local_results?: RawLocalResult[];
            };
            for (const r of page.local_results ?? []) {
              records.push({ ...r, _source: { tileId, cityId } });
            }
            pages++;
          } catch {
            // A half-written page from a crawl still in flight. Skip it rather
            // than aborting a rebuild over one truncated file.
          }
        }
        // Files at the run root (the manifest) are not pages.
      }
    };
    walk(runDir, null);
    if (pages > 0) crawled.add(cityId);
    runs.push(run.name);
  }
  return { records, crawled, files: runs };
}
