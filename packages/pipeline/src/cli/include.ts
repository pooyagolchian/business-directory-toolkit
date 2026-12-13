/**
 * Fetch requested inclusions — named businesses the tile crawl missed.
 *
 *   pnpm include --dry-run      count requests and credits; no key needed, nothing spent
 *   pnpm include --yes          spend Firecrawl credits, write data/raw/<runId>/inclusions/
 *
 *   --city <id>                 only the inclusions for this city (default: every city in the file)
 *
 * Each entry in data/inclusions.json is one Firecrawl Maps `businesses/search`
 * call at 10 credits. The raw response is archived to
 * data/raw/<runId>/firecrawl/ before anything is read from it; the accepted
 * hit, mapped to the crawl's record shape, goes to
 * data/raw/<runId>/inclusions/. `pnpm load` merges those as carried records
 * stamped with this run's time, so suppression applies and an inclusion not
 * re-fetched within the ADR 0016 grace period retires. Both directories are
 * under data/raw/, which is git-ignored (ADR 0002).
 *
 * A hit is accepted only on Maps' own `exact`/`close` name verdict (exact
 * preferred) plus the entry's exact Google CID. Everything published comes
 * from Maps; the requester supplies a query, never the listing.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseInclusions, type Inclusion } from "@directory/core";
import {
  FIRECRAWL_CREDITS_PER_SEARCH,
  FirecrawlInvalidResponseError,
  FirecrawlTermsRequiredError,
  fetchFirecrawlMaps,
  firecrawlRequestId,
  inclusionArchiveName,
  parseFirecrawlPlaces,
  safeTerminalText,
  selectInclusion,
  type FirecrawlPlace,
} from "../firecrawl";
import { loadCity } from "../plan";

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const confirmed = argv.includes("--yes");
const cityFlagIndex = argv.indexOf("--city");
const cityFilter = cityFlagIndex === -1 ? undefined : argv[cityFlagIndex + 1];

function fail(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

/** Every third-party or hand-typed string goes through this before it reaches the terminal. */
const say = (value: unknown) =>
  safeTerminalText(value instanceof Error ? value.message : String(value));

const root = new URL("../../../../", import.meta.url);
const inclusionsPath = fileURLToPath(new URL("data/inclusions.json", root));
const rawDir = fileURLToPath(new URL("data/raw/", root));

let inclusions: Inclusion[];
try {
  inclusions = parseInclusions(readFileSync(inclusionsPath, "utf8"));
} catch (error) {
  fail(`Could not use data/inclusions.json:\n  ${say(error)}`);
}
if (cityFilter !== undefined) {
  // Loaded even when no entry names it, so a typo fails instead of reporting
  // "Inclusions 0" as if there were simply nothing to do.
  try {
    loadCity(cityFilter);
  } catch (error) {
    fail(say(error));
  }
  inclusions = inclusions.filter((i) => i.city === cityFilter);
}

// Resolve every city up front, so an unknown id fails before any spend.
const cities = new Map<string, ReturnType<typeof loadCity>>();
for (const inc of inclusions) {
  if (cities.has(inc.city)) continue;
  try {
    cities.set(inc.city, loadCity(inc.city));
  } catch (error) {
    fail(say(error));
  }
}

const requests = inclusions.length;
console.log(
  `\nInclusions ${requests} → ${requests} requests × ${FIRECRAWL_CREDITS_PER_SEARCH} Firecrawl credits = ${requests * FIRECRAWL_CREDITS_PER_SEARCH}\n`,
);

if (dryRun) {
  for (const inc of inclusions) {
    console.log(
      `  ${inc.city.padEnd(10)} "${safeTerminalText(inc.query)}"${inc.locality ? ` (locality ${safeTerminalText(inc.locality)})` : ""} cid ${inc.cid}`,
    );
  }
  console.log("\n--dry-run: nothing was requested and nothing was spent.\n");
  process.exit(0);
}

if (!confirmed) fail("Refusing to spend Firecrawl credits without --yes.");

const apiKey = process.env.FIRECRAWL_API_KEY;
if (!apiKey) fail("FIRECRAWL_API_KEY is not set.");

const startedAt = new Date().toISOString();
const runId = startedAt.replace(/[:.]/g, "-");
// The run's UTC day, shared by every request in it: a same-day retry replays
// for free, a later day's run is a genuine re-check (see firecrawlRequestId).
const runDate = startedAt.slice(0, 10);
let spent = 0;
let included = 0;
const failures: string[] = [];

for (const inc of inclusions) {
  const city = cities.get(inc.city)!;
  const query = {
    query: inc.query,
    country: city.countryCode.toLowerCase(),
    ...(inc.locality ? { locality: inc.locality } : {}),
  };
  const requestId = firecrawlRequestId({ ...query, cid: inc.cid }, runDate);
  // The request-id prefix keeps two entries that slug alike from overwriting
  // each other's archive within one run.
  const fileName = inclusionArchiveName(inc, requestId);

  let body: unknown;
  try {
    body = await fetchFirecrawlMaps(query, fetch, { apiKey, requestId });
  } catch (error) {
    if (error instanceof FirecrawlTermsRequiredError) {
      fail(
        `${say(error)}\n  The account owner must accept them in the Firecrawl dashboard. This tool will not.`,
      );
    }
    if (error instanceof FirecrawlInvalidResponseError) {
      // A 200 was most likely charged, so it is counted at list price and its
      // body archived as text, then the run moves on to the next entry.
      spent += FIRECRAWL_CREDITS_PER_SEARCH;
      mkdirSync(`${rawDir}${runId}/firecrawl`, { recursive: true });
      writeFileSync(
        `${rawDir}${runId}/firecrawl/${fileName.replace(/\.json$/, ".txt")}`,
        error.rawText,
      );
    }
    failures.push(`"${say(inc.query)}": ${say(error)}`);
    continue;
  }
  // The response's own figure when it gives one: a replayed request id is
  // free, and printing the list price for it would overstate the spend.
  const reported = (body as { data?: { creditsCost?: unknown } } | undefined)
    ?.data?.creditsCost;
  spent +=
    typeof reported === "number" ? reported : FIRECRAWL_CREDITS_PER_SEARCH;

  // Archive before parsing (raw responses are the re-runnable source of truth).
  mkdirSync(`${rawDir}${runId}/firecrawl`, { recursive: true });
  writeFileSync(
    `${rawDir}${runId}/firecrawl/${fileName}`,
    JSON.stringify(body),
  );

  let places: FirecrawlPlace[];
  try {
    places = parseFirecrawlPlaces(body);
  } catch (error) {
    failures.push(`"${say(inc.query)}": ${say(error)}`);
    continue;
  }

  const { accepted, rejected } = selectInclusion(inc, places, city);

  for (const r of rejected) {
    console.log(
      `  rejected  ${say(r.name ?? "(no name)").padEnd(40)} ${say(r.reason)}`,
    );
  }
  if (accepted === null) {
    failures.push(
      `"${say(inc.query)}": no candidate accepted (${places.length} returned)`,
    );
    continue;
  }

  mkdirSync(`${rawDir}${runId}/inclusions`, { recursive: true });
  writeFileSync(
    `${rawDir}${runId}/inclusions/${fileName}`,
    JSON.stringify({ inclusion: inc, local_results: [accepted], rejected }),
  );
  included++;
  console.log(
    `  included  ${say(accepted.title ?? "(no name)")} (${say(accepted.place_id)})`,
  );
}

console.log(`
Included   ${included} of ${requests}
Spent      ${spent} Firecrawl credits
Archived   data/raw/${runId}/
`);

if (failures.length > 0) {
  // Loud, non-zero: an inclusion that silently did not happen is a business
  // that stays missing while everything looks fine.
  console.error(`${failures.length} inclusion(s) failed:`);
  for (const f of failures) console.error(`  ${f}`);
  console.error();
  process.exit(1);
}
