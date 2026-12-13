import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { headingId, parseInline, parseLegalDocument } from "./markdown";

const legal = (name: string) =>
  readFileSync(
    join(import.meta.dirname, "..", "content", "legal", name),
    "utf8",
  );

const doc = `---
title: Terms of Use
effective: 2026-12-13
updated: 2026-12-14
---

<!-- Draft. Not legal advice. -->

# Terms of Use

First paragraph
continues here.

## Takedowns and corrections

- **Removal.** Email with subject \`TAKEDOWN\`.
- See [TAKEDOWN.md](https://example.com/TAKEDOWN.md).

<!-- [PENDING] a hidden owner note -->

## Accuracy: "as is"

| Processor | Note |
| --------- | ---- |
| AWS       | Hosting |
`;

describe("parseLegalDocument", () => {
  const parsed = parseLegalDocument(doc);

  test("reads the frontmatter dates as strings, not Dates", () => {
    expect(parsed.title).toBe("Terms of Use");
    expect(parsed.effective).toBe("2026-12-13");
    expect(parsed.updated).toBe("2026-12-14");
  });

  test("emits the title once: the h1 duplicating it is dropped", () => {
    expect(JSON.stringify(parsed.blocks)).not.toContain("Terms of Use");
  });

  test("never renders an HTML comment", () => {
    expect(JSON.stringify(parsed.blocks)).not.toMatch(/Draft|hidden owner/);
  });

  test("joins a paragraph's wrapped lines", () => {
    expect(parsed.blocks[0]).toEqual({
      type: "paragraph",
      children: [{ type: "text", value: "First paragraph continues here." }],
    });
  });

  test("gives each heading an anchor id", () => {
    const ids = parsed.blocks.flatMap((b) =>
      b.type === "heading" ? [b.id] : [],
    );
    expect(ids).toEqual(["takedowns-and-corrections", "accuracy-as-is"]);
  });

  test("parses a list with bold, code and links inside it", () => {
    const list = parsed.blocks.find((b) => b.type === "list");
    expect(list).toEqual({
      type: "list",
      items: [
        [
          { type: "strong", children: [{ type: "text", value: "Removal." }] },
          { type: "text", value: " Email with subject " },
          { type: "code", value: "TAKEDOWN" },
          { type: "text", value: "." },
        ],
        [
          { type: "text", value: "See " },
          {
            type: "link",
            href: "https://example.com/TAKEDOWN.md",
            children: [{ type: "text", value: "TAKEDOWN.md" }],
          },
          { type: "text", value: "." },
        ],
      ],
    });
  });

  test("parses a GFM table, skipping the separator row", () => {
    const table = parsed.blocks.find((b) => b.type === "table");
    expect(table).toEqual({
      type: "table",
      head: [
        [{ type: "text", value: "Processor" }],
        [{ type: "text", value: "Note" }],
      ],
      rows: [
        [
          [{ type: "text", value: "AWS" }],
          [{ type: "text", value: "Hosting" }],
        ],
      ],
    });
  });

  test("throws on a missing or malformed date, so a bad edit fails the build", () => {
    expect(() =>
      parseLegalDocument(
        doc.replace("effective: 2026-12-13", "effective: soon"),
      ),
    ).toThrow(/effective/);
    expect(() =>
      parseLegalDocument(doc.replace("updated: 2026-12-14\n", "")),
    ).toThrow(/updated/);
  });
});

describe("parseInline", () => {
  test("links a bare URL, leaving the closing parenthesis outside it", () => {
    expect(
      parseInline("Terms (https://maps.google.com/help/terms_maps/)."),
    ).toEqual([
      { type: "text", value: "Terms (" },
      {
        type: "link",
        href: "https://maps.google.com/help/terms_maps/",
        children: [
          { type: "text", value: "https://maps.google.com/help/terms_maps/" },
        ],
      },
      { type: "text", value: ")." },
    ]);
  });

  test("links an email address as mailto", () => {
    expect(parseInline("Email hello@pooyagolchian.com with")).toEqual([
      { type: "text", value: "Email " },
      {
        type: "link",
        href: "mailto:hello@pooyagolchian.com",
        children: [{ type: "text", value: "hello@pooyagolchian.com" }],
      },
      { type: "text", value: " with" },
    ]);
  });

  test("leaves [PENDING: …] text visible as written", () => {
    // Not a link: no (url) follows it. The owner tracks these by sight.
    expect(parseInline("kept for [PENDING: 30 days].")).toEqual([
      { type: "text", value: "kept for [PENDING: 30 days]." },
    ]);
  });

  test("refuses a javascript: link target, rendering it as text", () => {
    expect(parseInline("[x](javascript:alert(1))")[0]).toMatchObject({
      type: "text",
    });
  });
});

describe("headingId", () => {
  test("matches the anchor the footer and business pages link to", () => {
    expect(headingId("Takedowns and corrections")).toBe(
      "takedowns-and-corrections",
    );
  });
});

describe("the shipped legal drafts", () => {
  test.each(["terms.md", "privacy.md"])("%s parses", (name) => {
    const parsed = parseLegalDocument(legal(name));
    expect(parsed.effective).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parsed.blocks.length).toBeGreaterThan(5);
    expect(JSON.stringify(parsed.blocks)).not.toContain("<!--");
  });

  test("terms.md has the section the takedown links point at", () => {
    const ids = parseLegalDocument(legal("terms.md")).blocks.flatMap((b) =>
      b.type === "heading" ? [b.id] : [],
    );
    expect(ids).toContain("takedowns-and-corrections");
  });

  test("privacy.md keeps its [PENDING] notes visible", () => {
    expect(JSON.stringify(parseLegalDocument(legal("privacy.md")))).toContain(
      "[PENDING: 30 days]",
    );
  });
});
