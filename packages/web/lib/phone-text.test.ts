import { describe, expect, test } from "vitest";
import { withoutPhoneText } from "./phone-text";

describe("withoutPhoneText", () => {
  // Real addresses and a title from the Dubai corpus, where the business typed
  // its number into a field Google shows as text.
  test.each([
    [
      "+971 43308877 - The Atrium Centre, Mezzanine Floor, M-02, Dubai, United - Dubai",
      "The Atrium Centre, Mezzanine Floor, M-02, Dubai, United - Dubai",
    ],
    [
      "Karam Alsham Cloud kitchens - +971554095571 - Dubai",
      "Karam Alsham Cloud kitchens - Dubai",
    ],
    [
      "Next to Abu Hail Center & Max Showroom Abu Hail, Dubai Tel +971 4 2221211 - Dubai",
      "Next to Abu Hail Center & Max Showroom Abu Hail, Dubai - Dubai",
    ],
    [
      "Located in: Madina Mall - Muhaisnah - Muhaisnah 4 - Dubai +971 50 930 6354 - Dubai",
      "Located in: Madina Mall - Muhaisnah - Muhaisnah 4 - Dubai - Dubai",
    ],
    [
      "04-4429945 - Wadi Al Safa 5 - Dubai Land Residence Complex - Dubai",
      "Wadi Al Safa 5 - Dubai Land Residence Complex - Dubai",
    ],
    [
      "043368090 - near to Metro Station - Oud Metha - Dubai",
      "near to Metro Station - Oud Metha - Dubai",
    ],
    ["ALTAIF LAUNDRY DUBAI 04-2559562", "ALTAIF LAUNDRY DUBAI"],
    [
      "+97142647030, Office no: 215, 2nd Floor, Ali Bel Hub Building - Dubai",
      "Office no: 215, 2nd Floor, Ali Bel Hub Building - Dubai",
    ],
    [
      "Ph: 043260922 - 11 - 5 20A St - Al Karama - Dubai",
      "11 - 5 20A St - Al Karama - Dubai",
    ],
    [
      "495V+W3C HCT Dubai Men Campus 04 419 0254 - Dubai",
      "495V+W3C HCT Dubai Men Campus - Dubai",
    ],
  ])("%s", (input, expected) => {
    expect(withoutPhoneText(input)).toBe(expected);
  });

  test("leaves ordinary address numbers alone", () => {
    for (const text of [
      "R3 Factory S03, Alphamed Building Block B 10 18 St - Dubai",
      "Shop 12, Building 1234, Street 5 - Al Karama - Dubai",
      "P.O. Box 123456 - Dubai",
      // Each of these was mangled by a looser first rule, measured over the
      // Dubai corpus: office ranges, Makani codes, coordinates.
      "Liwa Heights - 3001-3002 - Cluster W - Jumeirah Lakes Towers - Dubai",
      "SIT Tower - Office 1311-1312, Floor 13th - Dubai Silicon Oasis - Dubai",
      "Makani 27662 94899 Bus Station - near Al Ghubaiba Road - Dubai",
      "Makani number 3563590590 - 299 28A St - Umm Ramool - Dubai",
      "25.0697594 55.1342061 - Marsa Dubai - Dubai",
      "Uptown Tower The Atrium - Uptown - 061173 55.141151 - Dubai",
      "68M8+542 - 127773 19th St - near GEMS Winchester School - Dubai",
      "Kamali 2-Villas Jumeirah 2 - 9 - plot no. 342-362 12A St - Dubai",
      "69C4+WQM 50819 50819 50819 - Al Rebat Road - Dubai",
      "IFZA Business Park Building A1 - 51322-001 - DDP - Dubai",
      "B2-WH-02 368-688 - Al Qouz Ind.third - Dubai",
      "Dubai Mall - Financial Centre Rd - Downtown Dubai - Dubai",
    ]) {
      expect(withoutPhoneText(text)).toBe(text);
    }
  });
});
