import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  RUN_MANIFEST,
  rawRecordsFile,
  readArchive,
  readRawRecords,
  runManifest,
} from "./raw-records";

/**
 * Crawl output used to be one data/out/raw-records.json per run, with no city
 * in it, so crawling Sharjah overwrote Dubai's records. These tests pin the
 * per-city layout and the legacy reading of everything written before it.
 */

const dir = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));
const write = (path: string, value: unknown) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};
const rec = (placeId: string, source?: Record<string, unknown>) => ({
  place_id: placeId,
  ...(source ? { _source: source } : {}),
});

describe("rawRecordsFile", () => {
  test("one file per city", () => {
    expect(rawRecordsFile("sharjah")).toBe("raw-records.sharjah.json");
  });

  test("refuses an id that is not a city id, since it becomes a path", () => {
    expect(() => rawRecordsFile("../x")).toThrow(/city id/);
  });
});

describe("readRawRecords", () => {
  test("reads only the requested cities' files", () => {
    const out = dir("out-");
    write(join(out, "raw-records.dubai.json"), [
      rec("D1", { tileId: "deira", cityId: "dubai" }),
    ]);
    write(join(out, "raw-records.sharjah.json"), [
      rec("S1", { tileId: "al-majaz", cityId: "sharjah" }),
    ]);
    const read = readRawRecords(out, ["sharjah"]);
    expect(read.records.map((r) => r.place_id)).toEqual(["S1"]);
    expect([...read.crawled]).toEqual(["sharjah"]);
  });

  test("the legacy raw-records.json is read as dubai, and stamped", () => {
    const out = dir("out-");
    write(join(out, "raw-records.json"), [rec("D1", { tileId: "deira" })]);
    const read = readRawRecords(out, ["dubai"]);
    expect(read.records[0]?._source).toEqual({
      tileId: "deira",
      cityId: "dubai",
    });
    expect(read.files).toEqual(["raw-records.json"]);
  });

  test("a per-city dubai file replaces the legacy one rather than adding to it", () => {
    // The per-city file is written by a newer crawl; reading both would
    // count a re-crawled business as fresh on the old crawl's say-so.
    const out = dir("out-");
    write(join(out, "raw-records.json"), [rec("OLD")]);
    write(join(out, "raw-records.dubai.json"), [
      rec("NEW", { tileId: "deira", cityId: "dubai" }),
    ]);
    const read = readRawRecords(out, ["dubai"]);
    expect(read.records.map((r) => r.place_id)).toEqual(["NEW"]);
    expect(read.files).toEqual(["raw-records.dubai.json"]);
  });

  test("a city with no file is absent from crawled, not an error", () => {
    const out = dir("out-");
    write(join(out, "raw-records.dubai.json"), []);
    const read = readRawRecords(out, ["dubai", "fujairah"]);
    expect([...read.crawled]).toEqual(["dubai"]);
  });

  test("a record stamped with another city stops the load", () => {
    // A renamed or copied file would otherwise publish one city's crawl
    // under another's name.
    const out = dir("out-");
    write(join(out, "raw-records.sharjah.json"), [
      rec("D1", { tileId: "deira", cityId: "dubai" }),
    ]);
    expect(() => readRawRecords(out, ["sharjah"])).toThrow(/dubai.*sharjah/);
  });

  test("a file that is not a JSON array stops the load", () => {
    const out = dir("out-");
    writeFileSync(join(out, "raw-records.dubai.json"), "{");
    expect(() => readRawRecords(out, ["dubai"])).toThrow(
      /raw-records\.dubai\.json/,
    );
  });
});

describe("readArchive", () => {
  const page = (...ids: string[]) => ({
    local_results: ids.map((id) => ({ place_id: id })),
  });

  function archive() {
    const raw = dir("raw-");
    // A run from before manifests existed: every one of those was Dubai.
    write(
      join(raw, "2026-11-22T00-00-00-000Z", "deira", "cafes-p1.json"),
      page("D1"),
    );
    // A Sharjah run, and a Dubai run, both with manifests and the same tile id.
    write(
      join(raw, "2026-12-20T00-00-00-000Z", RUN_MANIFEST),
      runManifest("sharjah"),
    );
    write(
      join(raw, "2026-12-20T00-00-00-000Z", "al-nahda", "cafes-p1.json"),
      page("S1"),
    );
    write(
      join(raw, "2026-12-21T00-00-00-000Z", RUN_MANIFEST),
      runManifest("dubai"),
    );
    write(
      join(raw, "2026-12-21T00-00-00-000Z", "al-nahda", "cafes-p1.json"),
      page("D2"),
    );
    // Not tiles.
    write(
      join(raw, "2026-12-21T00-00-00-000Z", "inclusions", "x.json"),
      page("INC"),
    );
    return raw;
  }

  test("attributes each run's records to its city, by manifest", () => {
    const read = readArchive(archive(), ["sharjah"]);
    expect(read.records).toEqual([
      { place_id: "S1", _source: { tileId: "al-nahda", cityId: "sharjah" } },
    ]);
    expect([...read.crawled]).toEqual(["sharjah"]);
  });

  test("a run with no manifest is dubai, the only city crawled before them", () => {
    const read = readArchive(archive(), ["dubai"]);
    expect(read.records.map((r) => r.place_id).sort()).toEqual(["D1", "D2"]);
    expect(read.records.find((r) => r.place_id === "D1")?._source).toEqual({
      tileId: "deira",
      cityId: "dubai",
    });
  });

  test("the manifest itself and non-tile directories are never read as pages", () => {
    const read = readArchive(archive(), ["dubai", "sharjah"]);
    expect(read.records.map((r) => r.place_id).sort()).toEqual([
      "D1",
      "D2",
      "S1",
    ]);
  });

  test("an unreadable manifest stops the load rather than guessing the city", () => {
    const raw = dir("raw-");
    write(join(raw, "run", RUN_MANIFEST), { city: "sharjah" });
    expect(() => readArchive(raw, ["dubai"])).toThrow(/_run\.json/);
  });

  test("a half-written page is skipped, as before", () => {
    const raw = dir("raw-");
    mkdirSync(join(raw, "run", "deira"), { recursive: true });
    writeFileSync(join(raw, "run", "deira", "cafes-p1.json"), "{");
    expect(readArchive(raw, ["dubai"]).records).toEqual([]);
  });
});
