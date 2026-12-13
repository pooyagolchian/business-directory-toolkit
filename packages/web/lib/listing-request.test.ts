import { describe, expect, test } from "vitest";
import { LISTING_REQUEST_EMAIL, listingRequestMailto } from "./listing-request";

const input = {
  title: "Shamiat Restaurant مطعم شاميات - Dubai",
  slug: "shamiat-restaurant-abc123",
  pageUrl: "https://directory.example.com/business/shamiat-restaurant-abc123",
};

/** The mailto split back into its parts, the way a mail client reads it. */
function parse(href: string) {
  const [address, query = ""] = href.replace(/^mailto:/, "").split("?");
  const params = Object.fromEntries(
    query.split("&").map((pair) => {
      const [key = "", value = ""] = pair.split("=");
      return [key, decodeURIComponent(value)];
    }),
  );
  return { address, ...params } as {
    address: string;
    subject?: string;
    body?: string;
  };
}

describe("listingRequestMailto", () => {
  test("addresses the owner's inbox", () => {
    const href = listingRequestMailto(input);
    expect(href.startsWith(`mailto:${LISTING_REQUEST_EMAIL}?`)).toBe(true);
    expect(LISTING_REQUEST_EMAIL).toBe("hello@pooyagolchian.com");
  });

  test("opens with TAKEDOWN, the subject terms.md and TAKEDOWN.md ask for", () => {
    expect(parse(listingRequestMailto(input)).subject).toBe(
      "TAKEDOWN or correction: Shamiat Restaurant مطعم شاميات - Dubai (shamiat-restaurant-abc123)",
    );
  });

  test("prefills the page URL, what to change, and how to verify", () => {
    const body = parse(listingRequestMailto(input)).body ?? "";
    expect(body).toContain(`Page: ${input.pageUrl}`);
    expect(body).toMatch(/What should change/);
    expect(body).toMatch(/website or Google Business Profile/);
  });

  test("breaks body lines with CRLF, as RFC 6068 asks", () => {
    const href = listingRequestMailto(input);
    expect(href).toContain("%0D%0A");
    expect(parse(href).body).toContain("\r\n");
  });

  test("encodes spaces as %20, never +", () => {
    // URLSearchParams writes "+", which many mail clients show literally.
    const href = listingRequestMailto(input);
    expect(href).not.toContain("+");
    expect(href).toContain("TAKEDOWN%20or%20correction%3A%20");
  });

  test("a title with & # ? cannot end the subject early or add a parameter", () => {
    const href = listingRequestMailto({
      ...input,
      title: "Fish & Chips #1? Yes",
    });
    // Exactly the two parameters we wrote.
    const query = href.split("?").slice(1).join("?");
    expect(query.split("&").map((p) => p.split("=")[0])).toEqual([
      "subject",
      "body",
    ]);
    expect(href).not.toMatch(/[#]/);
    expect(parse(href).subject).toBe(
      "TAKEDOWN or correction: Fish & Chips #1? Yes (shamiat-restaurant-abc123)",
    );
  });
});
