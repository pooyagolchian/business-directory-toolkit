/**
 * The phone numbers on a business page, carried as a token instead of text.
 *
 * Many of the numbers in this directory are a sole trader's own mobile, and a
 * page that prints them in its HTML hands every crawler a list of personal
 * numbers to collect. So the page ships a token and a "Show phone number"
 * button, and the number exists in the document only after a person clicks.
 *
 * This is obfuscation, not encryption, and it does not pretend otherwise. The
 * key is in the browser bundle, because the browser has to decode the token
 * with no request to a server (ADR 0017: no per-request server cost). What it
 * defeats is the thing that actually harvests numbers at scale: a scraper that
 * reads HTML and RSC payloads and pattern-matches digits. Anyone who reads this
 * file and runs the decoder per page has chosen to target this site
 * specifically, which is a different and much smaller problem.
 *
 * Imported by a client component, so it must import nothing: not the
 * @directory/core root (that pulls libphonenumber-js/max into the browser),
 * not lib/data (node:fs), and not Buffer, which browsers do not have. Every
 * string in the payload is finished on the server — the WhatsApp line is
 * formatted there for exactly this reason.
 */

export interface RevealedPhones {
  phone?: { raw: string; e164: string; type: string };
  whatsapp?: { e164: string; display: string };
}

/**
 * A constant, deliberately not a per-build random value. Pages outside
 * generateStaticParams render on first request and are then cached at the edge
 * for a year, so a key that changed with each deploy would leave old HTML
 * decoding with a new bundle: a wrong number, or none. It is no secret either
 * way (see above), so rotating it would buy nothing.
 */
const KEY = "business-directory-toolkit/phone-token/v1";

/**
 * Sixteen letters standing in for the sixteen hex digits. A token can then
 * never contain a digit, let alone a run of them, whatever bytes the XOR
 * produced — base64 would emit digit runs by chance somewhere across 21k
 * numbers, and a digit run is exactly what a harvester's regex looks for.
 */
const ALPHABET = "abcdefghijklmnop";

/** FNV-1a, 32-bit — the same hash the slug suffix uses, for the same reason: tiny and stable. */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * One keystream byte per payload byte, from xorshift32 seeded by the key and
 * the business's slug. The slug is what makes two businesses sharing a number
 * — a chain's head-office line — carry unrelated tokens, so matching one known
 * token against the corpus finds nothing.
 */
function keystream(seed: string, length: number): Uint8Array {
  let state = fnv1a(`${KEY}:${seed}`) || 1;
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out[i] = state & 0xff;
  }
  return out;
}

/** A one-byte sum of the plaintext, so a token decoded with the wrong seed fails closed. */
function checksum(bytes: Uint8Array): number {
  let sum = 0;
  for (const b of bytes) sum = (sum + b) & 0xff;
  return sum;
}

export function encodePhones(value: RevealedPhones, seed: string): string {
  const body = new TextEncoder().encode(JSON.stringify(value));
  const plain = new Uint8Array(body.length + 1);
  plain[0] = checksum(body);
  plain.set(body, 1);
  const stream = keystream(seed, plain.length);
  let token = "";
  for (let i = 0; i < plain.length; i++) {
    const byte = (plain[i] as number) ^ (stream[i] as number);
    token += ALPHABET[byte >> 4]! + ALPHABET[byte & 0x0f]!;
  }
  return token;
}

/**
 * The numbers behind a token, or null if it does not decode cleanly. Null
 * rather than a best effort: showing a reader a wrong number is worse than
 * showing none.
 */
export function decodePhones(
  token: string,
  seed: string,
): RevealedPhones | null {
  if (token.length < 4 || token.length % 2 !== 0) return null;
  const length = token.length / 2;
  const stream = keystream(seed, length);
  const plain = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    const hi = ALPHABET.indexOf(token[2 * i]!);
    const lo = ALPHABET.indexOf(token[2 * i + 1]!);
    if (hi < 0 || lo < 0) return null;
    plain[i] = ((hi << 4) | lo) ^ (stream[i] as number);
  }
  const body = plain.subarray(1);
  if (checksum(body) !== plain[0]) return null;
  try {
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(body),
    );
    return value !== null && typeof value === "object"
      ? (value as RevealedPhones)
      : null;
  } catch {
    // A checksum collision on a wrong seed: garbage that is not JSON.
    return null;
  }
}
