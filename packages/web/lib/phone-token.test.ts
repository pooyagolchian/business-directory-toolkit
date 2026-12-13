import { describe, expect, test } from "vitest";
import { decodePhones, encodePhones, type RevealedPhones } from "./phone-token";

const elemental: RevealedPhones = {
  phone: { raw: "04 383 0500", e164: "+97143830500", type: "landline" },
};

const profit: RevealedPhones = {
  phone: { raw: "+971 52 669 4225", e164: "+971526694225", type: "mobile" },
  whatsapp: { e164: "+971524064982", display: "+971 52 406 4982" },
};

describe("encodePhones / decodePhones", () => {
  test("round-trips a phone", () => {
    const token = encodePhones(
      elemental,
      "elemental-day-surgical-center-9w5t5z",
    );
    expect(decodePhones(token, "elemental-day-surgical-center-9w5t5z")).toEqual(
      elemental,
    );
  });

  test("round-trips a phone and a WhatsApp line together", () => {
    const token = encodePhones(profit, "profit-swimming-school-dubai-aqg83x");
    expect(decodePhones(token, "profit-swimming-school-dubai-aqg83x")).toEqual(
      profit,
    );
  });

  test("round-trips non-ASCII text", () => {
    const value: RevealedPhones = {
      phone: { raw: "٠٤ ٣٨٣ ٠٥٠٠", e164: "+97143830500", type: "unknown" },
    };
    expect(decodePhones(encodePhones(value, "s"), "s")).toEqual(value);
  });

  test("a token never contains a digit, so no number can be read out of it", () => {
    // Structural, not probabilistic: base64 would emit digit runs by chance
    // somewhere across 21k numbers. Loop over many inputs to show the alphabet
    // holds whatever the bytes are.
    for (let i = 0; i < 2_000; i++) {
      const e164 = `+9715${String(i * 7919).padStart(8, "0")}`;
      const token = encodePhones(
        { phone: { raw: e164, e164, type: "mobile" } },
        `business-${i}`,
      );
      expect(token).toMatch(/^[a-p]+$/);
      expect(token).not.toMatch(/\d/);
    }
  });

  test("the same number on two businesses gets two different tokens", () => {
    const a = encodePhones(elemental, "elemental-day-surgical-center-9w5t5z");
    const b = encodePhones(elemental, "some-other-branch-abc123");
    expect(a).not.toBe(b);
    // Not merely different somewhere: a shared prefix would let a harvester
    // match one known token against the rest of the corpus.
    expect(a.slice(0, 8)).not.toBe(b.slice(0, 8));
  });

  test("fails closed with the wrong seed rather than showing a wrong number", () => {
    const token = encodePhones(
      elemental,
      "elemental-day-surgical-center-9w5t5z",
    );
    expect(decodePhones(token, "a-different-slug")).toBeNull();
  });

  test("fails closed on a damaged token", () => {
    const token = encodePhones(elemental, "s");
    expect(decodePhones(token.slice(0, -2), "s")).toBeNull();
    expect(decodePhones(`${token}z`, "s")).toBeNull();
    expect(decodePhones("", "s")).toBeNull();
  });
});
