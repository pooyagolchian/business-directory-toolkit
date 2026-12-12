import { describe, expect, test } from "vitest";
import { csvCell, csvRow, CSV_BOM, BUSINESS_COLUMNS } from "./csv";

describe("csvCell", () => {
  test("passes a plain value through unquoted", () => {
    expect(csvCell("Cafe")).toBe("Cafe");
  });

  test("quotes a value containing a comma", () => {
    // Dubai addresses are full of commas; unquoted they shift every later
    // column and the file opens misaligned.
    expect(csvCell("Shop 2, Marina Walk")).toBe('"Shop 2, Marina Walk"');
  });

  test("doubles an embedded quote, per RFC 4180", () => {
    expect(csvCell('The "Best" Cafe')).toBe('"The ""Best"" Cafe"');
  });

  test("quotes a value containing a newline", () => {
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
  });

  test("renders an array as a semicolon list", () => {
    expect(csvCell(["a", "b"])).toBe("a; b");
  });

  test("renders undefined and null as empty", () => {
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(null)).toBe("");
  });

  describe("formula injection", () => {
    // Titles and addresses are written by whoever owns the Google listing,
    // and leads CSVs are opened in Excel or Sheets by someone else.
    test.each(["=1+1", "+SUM(A1)", "-2+3", "@SUM(A1)", "\tcmd", "\rcmd"])(
      "neutralises a cell starting with %j",
      (payload) => {
        expect(csvCell(payload).replace(/^"/, "")).toMatch(/^'/);
      },
    );

    test("still RFC 4180-quotes a neutralised cell", () => {
      expect(csvCell('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
    });

    test("leaves numeric values alone, including negative coordinates", () => {
      expect(csvCell(-0.1276)).toBe("-0.1276");
      expect(csvCell("-33.8688")).toBe("-33.8688");
    });

    test("leaves an E.164 phone number alone", () => {
      expect(csvCell("+97145776680")).toBe("+97145776680");
    });

    test("leaves a spaced or dashed international phone alone", () => {
      expect(csvCell("+44 20 7946 0958")).toBe("+44 20 7946 0958");
      expect(csvCell("+1 (415) 555-0100")).toBe("+1 (415) 555-0100");
    });

    test("neutralises the first item of an array", () => {
      expect(csvCell(["=1+1", "b"])).toBe("'=1+1; b");
    });
  });
});

describe("csvRow", () => {
  test("joins cells with commas and ends the line", () => {
    expect(csvRow(["a", "b,c"])).toBe('a,"b,c"\n');
  });
});

describe("CSV_BOM", () => {
  test("is the UTF-8 byte order mark", () => {
    // Without it, Arabic business names open as mojibake in Excel.
    expect(CSV_BOM).toBe("﻿");
  });
});

describe("BUSINESS_COLUMNS", () => {
  test("includes the fields an outreach list actually needs", () => {
    for (const column of ["title", "phoneE164", "website", "l2", "area"]) {
      expect(BUSINESS_COLUMNS).toContain(column);
    }
  });
});
