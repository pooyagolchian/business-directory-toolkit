/**
 * CSV writing, shared by the export and leads CLIs.
 *
 * Extracted rather than duplicated: two copies of quoting rules drift, and the
 * failure mode is a file that opens misaligned in Excel — which is where these
 * files get used.
 */

/**
 * UTF-8 byte order mark.
 *
 * Excel on a default Windows install does not detect UTF-8 without it, so every
 * Arabic business name renders as mojibake.
 */
export const CSV_BOM = "﻿";

export const BUSINESS_COLUMNS = [
  "placeId",
  "title",
  "l1",
  "l2",
  "l3",
  "area",
  "address",
  "phoneE164",
  "phoneRaw",
  "phoneType",
  "website",
  "domain",
  "rating",
  "reviews",
  "lat",
  "lng",
  "accessibility",
  "payments",
  "services",
] as const;

/**
 * A cell Excel or Sheets would evaluate as a formula. Business titles and
 * addresses are written by whoever owns the Google listing, and a leads CSV is
 * opened by someone else — so `=HYPERLINK(...)` in a title must stay text.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * A bare number or a phone number can carry no payload — digits, spaces and
 * `( ) . -` cannot call a function. Exempting them keeps negative coordinates
 * and international phones (`+44 20 7946 0958`) free of a visible `'`, which
 * Excel shows literally when it opens a CSV.
 */
const PLAIN_NUMBER = /^[+-]?[\d\s().-]*\d[\d\s().-]*$/;

/**
 * RFC 4180 quoting, plus formula neutralisation (OWASP's leading `'`).
 * Quoting is required: addresses contain commas, titles contain quotes.
 */
export function csvCell(value: unknown): string {
  if (value === undefined || value === null) return "";
  let text = Array.isArray(value) ? value.join("; ") : String(value);
  if (FORMULA_START.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function csvRow(values: readonly unknown[]): string {
  return values.map(csvCell).join(",") + "\n";
}
