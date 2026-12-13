/**
 * A Google Maps link that opens this business's own listing.
 *
 * The page used to link `query=<lat>,<lng>`, which drops a bare pin: no name,
 * no reviews, no hours, and in a dense block like Downtown the nearest listing
 * to that pin is as likely to be a neighbour. `query_place_id` makes Maps open
 * the place itself. Maps still requires `query`, and falls back to it if the
 * place_id ever stops resolving, so the title goes there — encoded, because
 * titles are bilingual and the odd one carries an "&" that would otherwise end
 * the parameter early.
 */
export function mapsUrl(b: { title: string; placeId: string }): string {
  return (
    "https://www.google.com/maps/search/?api=1" +
    `&query=${encodeURIComponent(b.title)}` +
    `&query_place_id=${encodeURIComponent(b.placeId)}`
  );
}
