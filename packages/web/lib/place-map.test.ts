import { describe, expect, test } from "vitest";
import { embedUrl, shouldShowMap } from "./place-map";

/*
 * The component itself is a click-to-mount wrapper with no logic of its own;
 * everything that decides what a visitor sees lives here. The web package has
 * no DOM test environment, and these two functions are what a component test
 * would have been asserting through one.
 */

const premises = { placeId: "ChIJm2WoykZrXz4R1Kgphukujfg" };

describe("embedUrl", () => {
  test("builds a place-mode embed keyed on place_id", () => {
    expect(embedUrl("test-key", premises.placeId)).toBe(
      "https://www.google.com/maps/embed/v1/place?key=test-key" +
        "&q=place_id:ChIJm2WoykZrXz4R1Kgphukujfg",
    );
  });

  test("keeps the place_id: prefix literal and escapes only the values", () => {
    expect(embedUrl("a&b", "x y")).toBe(
      "https://www.google.com/maps/embed/v1/place?key=a%26b&q=place_id:x%20y",
    );
  });
});

describe("shouldShowMap", () => {
  test("shows a map for a business with premises when a key is set", () => {
    expect(shouldShowMap(premises, "test-key")).toBe(true);
  });

  test("shows nothing when the key is unset", () => {
    expect(shouldShowMap(premises, undefined)).toBe(false);
  });

  test("treats an empty key as unset, which is what the SST placeholder sends", () => {
    expect(shouldShowMap(premises, "")).toBe(false);
  });

  test("shows nothing for a service-area business, which has no place to pin", () => {
    expect(
      shouldShowMap(
        { ...premises, serviceArea: "Dubai — mobile service" },
        "test-key",
      ),
    ).toBe(false);
  });
});
