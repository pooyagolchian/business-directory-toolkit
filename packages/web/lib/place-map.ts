import type { Business } from "@directory/core";

/**
 * The Maps Embed API URL for one business, in `place` mode.
 *
 * Keyed on place_id rather than on the title or the coordinates, for the same
 * reason as mapsUrl in core: a title search pins whichever namesake Google
 * ranks first, and a coordinate pin is a dot with no listing behind it.
 *
 * Built by hand rather than with URLSearchParams, which would escape the
 * colon in `place_id:` to `%3A`. Google documents the prefix literally, so
 * only the values are escaped.
 */
export function embedUrl(key: string, placeId: string): string {
  return (
    "https://www.google.com/maps/embed/v1/place" +
    `?key=${encodeURIComponent(key)}` +
    `&q=place_id:${encodeURIComponent(placeId)}`
  );
}

/**
 * Whether a business page offers a map at all.
 *
 * An empty key counts as unset: sst.config.ts gives the secret an empty
 * placeholder so a deploy without it still succeeds, and a map that loads
 * Google's "invalid key" error is worse than no map. A service-area business
 * has no premises (data/overrides.json removed its coordinates), so there is
 * nothing to pin.
 */
export function shouldShowMap(
  business: Pick<Business, "placeId" | "serviceArea">,
  key: string | undefined,
): boolean {
  return Boolean(key) && business.serviceArea === undefined;
}
