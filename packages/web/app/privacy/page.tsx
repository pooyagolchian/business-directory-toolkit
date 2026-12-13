import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import { Page } from "@/components/chrome";
import { LegalDocumentView } from "@/components/legal-document";
import { parseLegalDocument } from "@/lib/markdown";

/** Prerendered at build from the Markdown draft — see app/terms/page.tsx. */
const doc = parseLegalDocument(
  readFileSync(join(process.cwd(), "content", "legal", "privacy.md"), "utf8"),
);

export const metadata: Metadata = {
  title: doc.title,
  description:
    "What this directory logs about visitors, what the listings contain, who processes data, and how to have a listing removed.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <Page>
      <LegalDocumentView doc={doc} />
    </Page>
  );
}
