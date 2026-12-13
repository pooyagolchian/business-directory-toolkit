/**
 * Free text with any phone number taken out.
 *
 * Some businesses type their number into a field Google shows as text — "+971
 * 43308877 - The Atrium Centre…" is an address, "ALTAIF LAUNDRY DUBAI
 * 04-2559562" is a name. Rendered as-is, those numbers reached the HTML, the
 * list rows and /api/search however carefully the phone field itself was kept
 * out, and an address search for the digits was a reverse lookup by another
 * route. Measured on the Dubai corpus: eleven addresses and one title.
 *
 * A run counts as a number only in a phone's shape: it opens with "+", "00"
 * or a trunk "0", holds at least eight digits, and joins them only by single
 * spaces or hyphens. That shape is what tells "04 419 0254" from the many
 * long numbers an address legitimately carries, all measured in the Dubai
 * corpus: office ranges ("1311-1312"), Makani codes ("27662 94899"), plot
 * numbers, and coordinates ("25.0697594 55.1342061"), which is why a run that
 * touches a decimal point, or continues a code after a hyphen ("B2-WH-02
 * 368-688"), is never taken. A leading "Tel" or "Ph:" goes with
 * the number it labels.
 */
const NUMBER =
  /(?:\b(?:tel|phone|ph|mob(?:ile)?|call|whatsapp)\b[.:]?\s*)?(?<![\w.+-])(?:\+|0)\d(?:[ -]?\d)+(?![.\d])/gi;

export function withoutPhoneText(text: string): string {
  let changed = false;
  const stripped = text.replace(NUMBER, (match) => {
    if (match.replace(/\D/g, "").length < 8) return match;
    changed = true;
    return "";
  });
  if (!changed) return text;
  // Close the gap the number left: "kitchens -  - Dubai" reads as a typo.
  return stripped
    .replace(/\s*-\s*(?:-\s*)+/g, " - ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;-]+|[\s,;-]+$/g, "")
    .trim();
}
