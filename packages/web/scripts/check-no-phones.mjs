/**
 * Fail if any phone number from the dataset appears in what the site serves.
 *
 * The business page reveals numbers on a click, from a token
 * (lib/phone-token.ts), and no list, feed or markup carries one. A source
 * test (lib/no-phone-leak.test.ts) guards the code; this guards the OUTPUT,
 * which is what a crawler actually reads — including the RSC flight data in
 * which every client component's props are serialised into the page.
 *
 *   node scripts/check-no-phones.mjs                 scan .next after `next build`
 *   node scripts/check-no-phones.mjs --url <origin>  also fetch the dynamic paths
 *                                                    (API routes, /search, an
 *                                                    on-demand business page)
 *                                                    from a running server
 *
 * Every number in the dataset is checked, hidden and published alike, phone
 * and WhatsApp, in each form it could be written: the digits of E.164 ("+971
 * 4 383 0500", "97143830500", wa.me links) and the digits of the local form
 * ("04 383 0500"). Spaces, hyphens and brackets between digits are collapsed
 * first, so "04 383 0500" and "04-383-0500" both match. Dots are not: they
 * separate the digits of coordinates and ratings, not of phone numbers, and
 * collapsing them would turn "25.2522975" into a false match.
 *
 * Exits non-zero on any match, and also when it scanned nothing — a check
 * that silently passes over an empty directory is how a leak ships.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { URL, fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, "..");
const repoRoot = join(webRoot, "..", "..");

const urlFlag = process.argv.indexOf("--url");
const origin = urlFlag > -1 ? process.argv[urlFlag + 1] : undefined;
if (urlFlag > -1 && !origin) {
  console.error("--url needs an origin, e.g. --url http://localhost:3200");
  process.exit(2);
}

// The bundled copy is what the build rendered from; the repo copy is the
// fallback when only `pnpm load` has run.
const dataPath = [
  join(webRoot, ".data", "businesses.json"),
  join(repoRoot, "data", "out", "businesses.json"),
].find(existsSync);
if (!dataPath) {
  console.error("No businesses.json in packages/web/.data or data/out.");
  process.exit(2);
}
const businesses = JSON.parse(readFileSync(dataPath, "utf8"));

/** needle digits -> the slug it belongs to, for the report. */
const needles = new Map();
const digitsOf = (s) => s.replace(/\D/g, "");
for (const b of businesses) {
  for (const value of [b.phoneE164, b.phoneRaw, b.whatsappE164]) {
    if (!value) continue;
    const d = digitsOf(value);
    // Shorter than 8 digits is a short code or junk, and would match noise.
    if (d.length >= 8) needles.set(d, b.slug);
  }
}
const lengths = [...new Set([...needles.keys()].map((n) => n.length))];

/** Every needle in `text`, with a little context around each. */
function findNumbers(text) {
  const hits = [];
  const collapsed = text.replace(/(?<=\d)[ \u00a0\-()]+(?=\d)/g, "");
  for (const m of collapsed.matchAll(/\d{8,}/g)) {
    const run = m[0];
    for (const len of lengths) {
      for (let i = 0; i + len <= run.length; i++) {
        const window = run.slice(i, i + len);
        const slug = needles.get(window);
        if (slug) {
          const at = m.index + i;
          hits.push({
            number: window,
            slug,
            context: collapsed.slice(Math.max(0, at - 40), at + len + 20),
          });
        }
      }
    }
  }
  return hits;
}

const failures = [];
function report(where, text) {
  for (const hit of findNumbers(text)) failures.push({ where, ...hit });
}

// 1. The prerendered output: HTML, RSC flight data (whole-page and per
//    segment), route-handler bodies (sitemap.xml, llms.txt) and their metadata.
const appDir = join(webRoot, ".next", "server", "app");
let files = 0;
if (existsSync(appDir)) {
  for (const f of readdirSync(appDir, { recursive: true, encoding: "utf8" })) {
    if (!/\.(html|rsc|body|meta|txt|xml|json)$/.test(f)) continue;
    const path = join(appDir, f);
    if (!statSync(path).isFile()) continue;
    files++;
    report(relative(webRoot, path), readFileSync(path, "utf8"));
  }
}

// 2. Paths that render per request, which no build output contains.
let fetched = 0;
if (origin) {
  const withPhone = businesses.filter((b) => b.phoneE164);
  const sample = [
    ...withPhone.slice(0, 3),
    // The long tail: not prerendered, so rendered on demand.
    ...withPhone.slice(-3),
    ...businesses.filter((b) => b.whatsappE164),
    // Every record with a number typed into its title or address, or a
    // "website" that spells one out (wa.me). Mostly long-tail pages, which no
    // build output contains, and the cases most likely to regress.
    ...businesses.filter(
      (b) => findNumbers([b.title, b.address, b.website].join(" ")).length > 0,
    ),
  ];
  const paths = [
    ...sample.map((b) => `/business/${b.slug}`),
    "/search?q=dental",
    "/search?q=04",
    "/api/search?q=dental",
    "/api/search?q=clinic&page=2",
    "/api/typeahead?q=den",
    "/api/typeahead?q=05",
    "/sitemap.xml",
    "/llms.txt",
  ];
  for (const path of paths) {
    // The HTML request follows redirects. The RSC request then goes to the URL
    // it settled on: asked for a renamed slug, Next answers RSC with a redirect
    // that echoes the REQUESTED path, and that path is one the requester
    // already had — "altaif-laundry-dubai-04-2559562-3vnw39" before its
    // number was taken out of the title. The site publishes only the new one.
    let url = new URL(path, origin);
    for (const headers of [{}, { RSC: "1" }]) {
      // globalThis: Node 24 has fetch built in, and eslint's Node globals
      // for scripts list only process and console.
      const res = await globalThis.fetch(url, { headers });
      if (!res.ok) {
        console.error(`  ${res.status} ${path}`);
        failures.push({
          where: path,
          number: "-",
          slug: "-",
          context: `HTTP ${res.status}`,
        });
        break;
      }
      fetched++;
      url = new URL(res.url);
      report(
        `${url.pathname}${url.search}${headers.RSC ? " (RSC)" : ""}`,
        await res.text(),
      );
    }
  }
}

console.log(
  `  ${needles.size.toLocaleString()} numbers from ${relative(repoRoot, dataPath)}`,
);
console.log(`  ${files.toLocaleString()} build files in .next/server/app`);
if (origin) console.log(`  ${fetched} responses from ${origin}`);

if (needles.size === 0 || (files === 0 && fetched === 0)) {
  console.error("\n  Nothing was scanned. Run `next build` first.\n");
  process.exit(1);
}

if (failures.length > 0) {
  console.error(
    `\n  ${failures.length} phone number(s) found in served output:\n`,
  );
  for (const f of failures.slice(0, 40)) {
    console.error(`  ${f.where}\n    ${f.number} (${f.slug})  …${f.context}…`);
  }
  if (failures.length > 40)
    console.error(`  … and ${failures.length - 40} more`);
  process.exit(1);
}

console.log("  No phone numbers found.");
