import Link from "next/link";
import { Breadcrumbs } from "./chrome";
import type { Block, Inline, LegalDocument } from "@/lib/markdown";

/**
 * /terms and /privacy, rendered from content/legal/*.md.
 *
 * Prose width (max-w-2xl, about 70 characters at the 17px body) because these
 * are the two pages on the site that are read top to bottom rather than
 * scanned. The section rhythm is the business page's: 48px above a heading,
 * 16px from a heading to what it heads, so the two read as one design.
 */

const link = "underline underline-offset-4 hover:text-[var(--muted)]";

/** "2026-12-13" -> "13 December 2026", read in UTC so no zone shifts the day. */
function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function Inlines({ nodes }: { nodes: Inline[] }) {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
        return node.value;
      case "strong":
        return (
          <strong key={i} className="font-semibold">
            <Inlines nodes={node.children} />
          </strong>
        );
      case "code":
        return (
          <code key={i} className="tabular text-[0.94em]">
            {node.value}
          </code>
        );
      case "link": {
        const internal = node.href.startsWith("/") || node.href.startsWith("#");
        return internal ? (
          <Link key={i} href={node.href} className={link}>
            <Inlines nodes={node.children} />
          </Link>
        ) : (
          <a
            key={i}
            href={node.href}
            className={`${link} break-words`}
            {...(node.href.startsWith("mailto:")
              ? {}
              : { rel: "noopener noreferrer" })}
          >
            <Inlines nodes={node.children} />
          </a>
        );
      }
    }
  });
}

function BlockView({ block }: { block: Block }) {
  switch (block.type) {
    case "heading": {
      const Tag = block.level === 2 ? "h2" : "h3";
      return (
        // scroll-mt so a #takedowns-and-corrections link does not land with
        // the heading flush against the top edge. The heading links to itself,
        // which is how a reader copies the anchor; it carries no underline so
        // it still reads as a heading.
        <Tag
          id={block.id}
          className={`scroll-mt-8 font-[family-name:var(--font-display)] ${block.level === 2 ? "mt-12 text-2xl" : "mt-8 text-xl"}`}
        >
          <a href={`#${block.id}`} className="hover:text-[var(--muted)]">
            <Inlines nodes={block.children} />
          </a>
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p className="mt-4">
          <Inlines nodes={block.children} />
        </p>
      );
    case "list":
      return (
        <ul className="mt-4 list-disc space-y-2 pl-6">
          {block.items.map((item, i) => (
            <li key={i}>
              <Inlines nodes={item} />
            </li>
          ))}
        </ul>
      );
    case "table":
      return (
        // A table cannot reflow, so at 320px it scrolls inside its own box
        // rather than pushing the page sideways (WCAG 1.4.10).
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-base">
            <thead>
              <tr className="border-b border-[var(--fg)]">
                {block.head.map((cell, i) => (
                  <th key={i} className="label py-2 pr-6 font-normal">
                    <Inlines nodes={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r} className="border-b border-[var(--rule)]">
                  {row.map((cell, c) => (
                    <td key={c} className="py-2 pr-6 align-top">
                      <Inlines nodes={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function LegalDocumentView({ doc }: { doc: LegalDocument }) {
  return (
    <>
      <Breadcrumbs
        trail={[{ href: "/", label: "Home" }, { label: doc.title }]}
      />
      <article className="max-w-2xl">
        <h1 className="font-[family-name:var(--font-display)] text-3xl sm:text-5xl">
          {doc.title}
        </h1>
        <p className="mt-4 label text-[var(--muted)]">
          Effective{" "}
          <time dateTime={doc.effective}>{formatDate(doc.effective)}</time>
          <span aria-hidden="true" className="mx-2">
            ·
          </span>
          Updated <time dateTime={doc.updated}>{formatDate(doc.updated)}</time>
        </p>
        <div className="mt-8">
          {doc.blocks.map((block, i) => (
            <BlockView key={i} block={block} />
          ))}
        </div>
      </article>
    </>
  );
}
