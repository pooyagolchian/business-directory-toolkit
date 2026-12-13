import { describe, expect, test } from "vitest";
import { mapsUrl, serializeJsonLd, type Business } from "@directory/core";
import { businessFacts, businessJsonLd } from "./business-jsonld";

/**
 * A characterisation test: it pins the LocalBusiness markup exactly as
 * /business/[slug] emitted it before the builder moved out of page.tsx.
 *
 * The expected strings were captured from the rendered pages of the three
 * listings below, not written by hand, so a pass means the move changed
 * nothing — key order included, since a reordered spread is a different byte
 * string. The one deliberate edit since: `telephone` was removed from both
 * strings on 2026-12-13, when the markup stopped carrying any phone (ADR 0009). Fixtures are trimmed to the fields the builder reads, and are
 * business listings only (ADR 0002 covers why the full records never land here).
 */
function build(business: Business, areaName: string) {
  return businessJsonLd(business, businessFacts(business), {
    siteUrl: "https://directory.example.com",
    city: "Dubai",
    countryCode: "AE",
    areaName,
  });
}

function render(business: Business, areaName: string): string {
  return serializeJsonLd(build(business, areaName));
}

describe("businessJsonLd", () => {
  test("a bilingual address, a tracked website and an l2-only type", () => {
    const business: Business = {
      placeId: "ChIJTT9PSxdDXz4RQbK51bL6bT8",
      slug: "aster-hospital-mankhool-6ispzx",
      title: "Aster Hospital - Mankhool",
      cityId: "dubai",
      area: "bur-dubai",
      types: ["Hospital", "Health consultant"],
      address:
        "الرفاعة Kuwait Street ,Al Raffa - Kuwait St - near Sharaf DG - Mankhool - Dubai",
      lat: 25.2522975,
      lng: 55.2887036,
      phoneRaw: "04 440 0500",
      phoneE164: "+97144400500",
      phoneType: "landline",
      website:
        "https://www.asterhospitals.ae/locations/hospital-detail/aster-hospital-mankhool?utm_source=gmb&utm_medium=aster+hospital+-+mankhool",
      l2: "Hospitals",
      openHours: {
        friday: "Open 24 hours",
        saturday: "Open 24 hours",
        sunday: "Open 24 hours",
        monday: "Open 24 hours",
        tuesday: "Open 24 hours",
        wednesday: "Open 24 hours",
        thursday: "Open 24 hours",
      },
      accessibility: [
        "wheelchair-accessible-car-park",
        "wheelchair-accessible-entrance",
        "wheelchair-accessible-seating",
      ],
      payments: ["credit-cards", "debit-cards", "nfc-mobile-payments"],
      services: ["on-site-services"],
    };
    expect(render(business, "Bur Dubai")).toBe(
      '{"@context":"https://schema.org","@type":"Hospital","@id":"https://directory.example.com/business/aster-hospital-mankhool-6ispzx#business","mainEntityOfPage":"https://directory.example.com/business/aster-hospital-mankhool-6ispzx","name":"Aster Hospital - Mankhool","address":{"@type":"PostalAddress","streetAddress":"الرفاعة Kuwait Street ,Al Raffa - Kuwait St - near Sharaf DG - Mankhool - Dubai","addressLocality":"Dubai","addressCountry":"AE"},"containedInPlace":{"@type":"Place","name":"Bur Dubai"},"sameAs":["https://www.google.com/maps/place/?q=place_id:ChIJTT9PSxdDXz4RQbK51bL6bT8"],"hasMap":"https://www.google.com/maps/search/?api=1&query=Aster%20Hospital%20-%20Mankhool&query_place_id=ChIJTT9PSxdDXz4RQbK51bL6bT8","url":"https://www.asterhospitals.ae/locations/hospital-detail/aster-hospital-mankhool","geo":{"@type":"GeoCoordinates","latitude":25.2522975,"longitude":55.2887036},"amenityFeature":[{"@type":"LocationFeatureSpecification","name":"Wheelchair-accessible car park","value":true},{"@type":"LocationFeatureSpecification","name":"Wheelchair-accessible entrance","value":true},{"@type":"LocationFeatureSpecification","name":"Wheelchair-accessible seating","value":true}],"openingHoursSpecification":[{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Monday","opens":"00:00","closes":"23:59"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Tuesday","opens":"00:00","closes":"23:59"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Wednesday","opens":"00:00","closes":"23:59"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Thursday","opens":"00:00","closes":"23:59"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Friday","opens":"00:00","closes":"23:59"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Saturday","opens":"00:00","closes":"23:59"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Sunday","opens":"00:00","closes":"23:59"}],"paymentAccepted":"Credit cards, Debit cards, Mobile payments","makesOffer":[{"@type":"Offer","itemOffered":{"@type":"Service","name":"On-site services"}}]}',
    );
  });

  test("every optional field, with an l3 that falls back to l2", () => {
    const business: Business = {
      placeId: "ChIJM8Dx5b9DXz4RK7vZ7UEKJbg",
      slug: "calicut-paragon-restaurant-llc-hi49up",
      title: "Calicut Paragon Restaurant LLC",
      cityId: "dubai",
      area: "al-karama",
      types: ["Kerala restaurant", "Restaurant", "South Indian restaurant"],
      address: "Mattar al rayar building - Al Karama - Dubai",
      lat: 25.2433325,
      lng: 55.3061149,
      phoneRaw: "04 335 8700",
      phoneE164: "+97143358700",
      phoneType: "landline",
      website: "https://www.paragonrestaurant.net/",
      l2: "Restaurants",
      l3: "Indian",
      openHours: {
        friday: "7 AM–12:30 AM",
        saturday: "7 AM–12:30 AM",
        sunday: "7 AM–12:30 AM",
        monday: "7 AM–12:30 AM",
        tuesday: "7 AM–12:30 AM",
        wednesday: "7 AM–12:30 AM",
        thursday: "7 AM–12:30 AM",
      },
      accessibility: [
        "wheelchair-accessible-car-park",
        "wheelchair-accessible-entrance",
        "wheelchair-accessible-seating",
        "wheelchair-accessible-toilet",
        "assistive-hearing-loop",
      ],
      payments: ["credit-cards", "debit-cards", "nfc-mobile-payments"],
      services: [
        "no-contact-delivery",
        "delivery",
        "on-site-services",
        "takeaway",
        "dine-in",
      ],
    };
    expect(render(business, "Al Karama")).toBe(
      '{"@context":"https://schema.org","@type":"Restaurant","@id":"https://directory.example.com/business/calicut-paragon-restaurant-llc-hi49up#business","mainEntityOfPage":"https://directory.example.com/business/calicut-paragon-restaurant-llc-hi49up","name":"Calicut Paragon Restaurant LLC","address":{"@type":"PostalAddress","streetAddress":"Mattar al rayar building - Al Karama - Dubai","addressLocality":"Dubai","addressCountry":"AE"},"containedInPlace":{"@type":"Place","name":"Al Karama"},"sameAs":["https://www.google.com/maps/place/?q=place_id:ChIJM8Dx5b9DXz4RK7vZ7UEKJbg"],"hasMap":"https://www.google.com/maps/search/?api=1&query=Calicut%20Paragon%20Restaurant%20LLC&query_place_id=ChIJM8Dx5b9DXz4RK7vZ7UEKJbg","url":"https://www.paragonrestaurant.net/","geo":{"@type":"GeoCoordinates","latitude":25.2433325,"longitude":55.3061149},"amenityFeature":[{"@type":"LocationFeatureSpecification","name":"Wheelchair-accessible car park","value":true},{"@type":"LocationFeatureSpecification","name":"Wheelchair-accessible entrance","value":true},{"@type":"LocationFeatureSpecification","name":"Wheelchair-accessible seating","value":true},{"@type":"LocationFeatureSpecification","name":"Wheelchair-accessible toilet","value":true},{"@type":"LocationFeatureSpecification","name":"Assistive hearing loop","value":true}],"openingHoursSpecification":[{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Monday","opens":"07:00","closes":"00:30"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Tuesday","opens":"07:00","closes":"00:30"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Wednesday","opens":"07:00","closes":"00:30"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Thursday","opens":"07:00","closes":"00:30"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Friday","opens":"07:00","closes":"00:30"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Saturday","opens":"07:00","closes":"00:30"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Sunday","opens":"07:00","closes":"00:30"}],"paymentAccepted":"Credit cards, Debit cards, Mobile payments","makesOffer":[{"@type":"Offer","itemOffered":{"@type":"Service","name":"On-site services"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"Delivery"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"No-contact delivery"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"Dine-in"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"Takeaway"}}]}',
    );
  });

  test("a sparse listing with no phone and no website", () => {
    const business: Business = {
      placeId: "ChIJoVhmFBZpXz4R3YN5lDhER8E",
      slug: "restaurant-5tofts",
      title: "Restaurant",
      cityId: "dubai",
      area: "al-quoz",
      types: ["Restaurant"],
      address: "Al Qouz Third - Al Quoz - Dubai",
      lat: 25.1531753,
      lng: 55.2457004,
      l2: "Restaurants",
      openHours: {
        friday: "4 AM–12 PM",
        saturday: "4 AM–1 AM",
        sunday: "4 AM–12 AM",
        monday: "4 AM–12 AM",
        tuesday: "4 AM–12 AM",
        wednesday: "4 AM–12 AM",
        thursday: "4 AM–12 AM",
      },
      payments: ["credit-cards", "debit-cards", "nfc-mobile-payments"],
      services: [
        "outdoor-seating",
        "no-contact-delivery",
        "delivery",
        "takeaway",
        "dine-in",
      ],
    };
    expect(render(business, "Al Quoz")).toBe(
      '{"@context":"https://schema.org","@type":"Restaurant","@id":"https://directory.example.com/business/restaurant-5tofts#business","mainEntityOfPage":"https://directory.example.com/business/restaurant-5tofts","name":"Restaurant","address":{"@type":"PostalAddress","streetAddress":"Al Qouz Third - Al Quoz - Dubai","addressLocality":"Dubai","addressCountry":"AE"},"containedInPlace":{"@type":"Place","name":"Al Quoz"},"sameAs":["https://www.google.com/maps/place/?q=place_id:ChIJoVhmFBZpXz4R3YN5lDhER8E"],"hasMap":"https://www.google.com/maps/search/?api=1&query=Restaurant&query_place_id=ChIJoVhmFBZpXz4R3YN5lDhER8E","geo":{"@type":"GeoCoordinates","latitude":25.1531753,"longitude":55.2457004},"openingHoursSpecification":[{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Monday","opens":"04:00","closes":"00:00"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Tuesday","opens":"04:00","closes":"00:00"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Wednesday","opens":"04:00","closes":"00:00"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Thursday","opens":"04:00","closes":"00:00"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Friday","opens":"04:00","closes":"12:00"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Saturday","opens":"04:00","closes":"01:00"},{"@type":"OpeningHoursSpecification","dayOfWeek":"https://schema.org/Sunday","opens":"04:00","closes":"00:00"}],"paymentAccepted":"Credit cards, Debit cards, Mobile payments","makesOffer":[{"@type":"Offer","itemOffered":{"@type":"Service","name":"Delivery"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"No-contact delivery"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"Dine-in"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"Takeaway"}},{"@type":"Offer","itemOffered":{"@type":"Service","name":"Outdoor seating"}}]}',
    );
  });

  test("hasMap is the same place_id link the page renders", () => {
    const business: Business = {
      placeId: "ChIJpabd1tppXz4RjwONpXIjsp8",
      slug: "shamiat-restaurant-abc123",
      title: "Shamiat Restaurant مطعم شاميات - Dubai",
      cityId: "dubai",
      area: "deira",
      types: ["Restaurant"],
      address: "Al Rigga - Deira - Dubai",
      lat: 25.2648,
      lng: 55.3247,
    };
    expect(build(business, "Deira").hasMap).toBe(mapsUrl(business));
  });

  /**
   * ProFit Swimming School after its override: no premises, so no street
   * address and no coordinates to mark up. Claiming either would put a pin on
   * a place customers cannot go — the exact error the owner wrote in about.
   */
  describe("a service-area business", () => {
    const profit: Business = {
      placeId: "ChIJm2WoykZrXz4R1Kgphukujfg",
      slug: "profit-swimming-school-dubai-aqg83x",
      title: "ProFit Swimming School Dubai",
      cityId: "dubai",
      area: "al-barsha",
      types: ["Swimming school"],
      phoneRaw: "+971 52 669 4225",
      phoneE164: "+971526694225",
      phoneType: "mobile",
      phoneVerified: true,
      whatsappE164: "+971524064982",
      serviceArea: "Dubai, UAE — mobile service, by appointment",
      l2: "Schools",
    };
    const node = build(profit, "Al Barsha") as Record<string, unknown>;

    test("states the city it serves", () => {
      expect(node.areaServed).toEqual({ "@type": "City", name: "Dubai" });
    });

    test("claims no address, no coordinates and no map", () => {
      expect(node).not.toHaveProperty("address");
      expect(node).not.toHaveProperty("geo");
      expect(node).not.toHaveProperty("hasMap");
    });

    test("does not claim to sit inside a neighbourhood", () => {
      // area survives on the record only as a leftover of the crawl tile; it
      // was derived from coordinates the override removed.
      expect(node).not.toHaveProperty("containedInPlace");
    });

    test("marks up neither its verified phone nor its WhatsApp line", () => {
      // The page reveals both on a click; markup is read by every crawler.
      const json = serializeJsonLd(node);
      expect(node).not.toHaveProperty("telephone");
      expect(json).not.toContain("6694225");
      expect(json).not.toContain("4064982");
    });

    test("keeps its Google identity", () => {
      expect(node.sameAs).toEqual([
        "https://www.google.com/maps/place/?q=place_id:ChIJm2WoykZrXz4R1Kgphukujfg",
      ]);
    });
  });

  test("marks up no telephone even for a published landline", () => {
    // Structured data is the one place a crawler is invited to read, so a
    // number there is harvested by design. The SEO cost is recorded in ADR 0009.
    const business: Business = {
      placeId: "ChIJelemental",
      slug: "elemental-day-surgical-center-9w5t5z",
      title: "Elemental Day Surgical Center",
      cityId: "dubai",
      area: "al-barsha",
      types: ["Surgical center"],
      phoneRaw: "04 383 0500",
      phoneE164: "+97143830500",
      phoneType: "landline",
    };
    const json = render(business, "Al Barsha");
    expect(json).not.toContain("telephone");
    expect(json).not.toContain("3830500");
  });

  test("marks up no telephone for a mobile the page hides", () => {
    // A mobile with no website is most likely a sole trader's own number. The
    // page sends readers to Google Maps instead, and markup must not publish
    // what the page withholds.
    const business: Business = {
      placeId: "ChIJsole",
      slug: "sole-trader-abc123",
      title: "Sole Trader Salon",
      cityId: "dubai",
      area: "deira",
      types: ["Beauty salon"],
      phoneRaw: "052 669 4225",
      phoneE164: "+971526694225",
      phoneType: "mobile",
    };
    expect(build(business, "Deira")).not.toHaveProperty("telephone");
  });
});

describe("businessFacts website", () => {
  const base: Business = {
    placeId: "ChIJwa",
    slug: "uptown-rent-car-abc123",
    title: "Uptown Rent Car",
    cityId: "dubai",
    area: "deira",
    types: [],
  };

  test("withholds a WhatsApp link, which is a phone number in a URL", () => {
    // 75 "websites" in the Dubai corpus are wa.me or api.whatsapp.com links
    // carrying the business's own mobile.
    for (const website of [
      "https://wa.me/971547303667",
      "http://wa.me/+971557983677",
      "https://api.whatsapp.com/send?phone=971586877777&text=Hey",
    ]) {
      const facts = businessFacts({ ...base, website });
      expect(facts.website).toBeUndefined();
      expect(facts.websiteWithheld).toBe(true);
    }
  });

  test("withholds any website that spells out the business's own number", () => {
    const facts = businessFacts({
      ...base,
      phoneRaw: "055 141 9036",
      phoneE164: "+971551419036",
      phoneType: "mobile",
      website: "https://t.me/dxb971551419036",
    });
    expect(facts.website).toBeUndefined();
    expect(facts.websiteWithheld).toBe(true);
  });

  test("keeps a WhatsApp link that carries no number, and an ordinary site", () => {
    expect(
      businessFacts({
        ...base,
        website: "https://wa.me/message/TASOBCK2MQWLL1",
      }).website,
    ).toBe("https://wa.me/message/TASOBCK2MQWLL1");
    const facts = businessFacts({ ...base, website: "https://elemental.ae/" });
    expect(facts.website).toBe("https://elemental.ae/");
    expect(facts.websiteWithheld).toBe(false);
  });
});
