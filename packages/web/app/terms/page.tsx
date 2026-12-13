import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import { Page } from "@/components/chrome";
import { LegalDocumentView } from "@/components/legal-document";
import { parseLegalDocument } from "@/lib/markdown";

/**
 * Read at module scope, which Next treats as a predictable value: the page is
 * prerendered at build with the document already in it, and nothing reads the
 * file at request time. One static path, for the tracing reason lib/data.ts
 * gives for its own.
 */
const doc = parseLegalDocument(
  readFileSync(join(process.cwd(), "content", "legal", "terms.md"), "utf8"),
);

export const metadata: Metadata = {
  title: doc.title,
  description:
    "Terms of use for this directory: what the listings are, acceptable use, takedowns and corrections, and governing law.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <Page>
      <LegalDocumentView doc={doc} />
    </Page>
  );
}
