/**
 * A deliberately small Markdown reader for the two legal pages.
 *
 * Not a Markdown library, and not meant to become one. It understands exactly
 * what content/legal/*.md uses — frontmatter, `#`/`##` headings, paragraphs,
 * `-` lists, one GFM table, `**bold**`, `` `code` ``, `[text](url)`, and bare
 * URLs and email addresses — and nothing else. Two short documents did not
 * justify a parser, a plugin chain and a sanitiser in the dependency tree.
 *
 * It returns a tree rather than an HTML string, so the page renders it as React
 * elements and there is no `dangerouslySetInnerHTML` to audit. Anything it does
 * not understand comes out as visible text, which for a legal page is the right
 * failure: a sentence shown with stray asterisks beats a sentence dropped.
 *
 * HTML comments are removed before anything else. The drafts carry notes for
 * the owner in them ("Draft. Not legal advice.") that are not page content.
 * Bracketed `[PENDING: …]` text outside a comment is left as written: it is
 * visible on purpose, so an unfinished clause cannot pass for a finished one.
 */

export type Inline =
  | { type: "text"; value: string }
  | { type: "strong"; children: Inline[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "heading"; level: 2 | 3; id: string; children: Inline[] }
  | { type: "paragraph"; children: Inline[] }
  | { type: "list"; items: Inline[][] }
  | { type: "table"; head: Inline[][]; rows: Inline[][][] };

export interface LegalDocument {
  title: string;
  /** YYYY-MM-DD, kept as a string so no time zone can move it a day. */
  effective: string;
  updated: string;
  blocks: Block[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The anchor id for a heading: "Takedowns and corrections" ->
 * "takedowns-and-corrections". The footer and every business page link to that
 * one, so its exact spelling is pinned by a test.
 */
export function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-");
}

/** Only these leave the page from a legal document; `javascript:` never does. */
function safeHref(href: string): boolean {
  return /^(https:\/\/|http:\/\/|mailto:|\/|#)/.test(href);
}

/*
 * One alternation, tried left to right at each position: code first so nothing
 * inside backticks is read as emphasis, then bold, then a [text](url) link,
 * then a bare URL, then an email address. A bare URL stops before whitespace
 * and ")" so "(https://…/)." keeps its parenthesis and full stop outside.
 */
const INLINE =
  /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s)]+[^\s).,;:])|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  const push = (value: string) => {
    if (!value) return;
    const last = out.at(-1);
    if (last?.type === "text") last.value += value;
    else out.push({ type: "text", value });
  };

  let cursor = 0;
  for (const match of source.matchAll(INLINE)) {
    const [whole, code, strong, linkText, linkHref, url, email] = match;
    push(source.slice(cursor, match.index));
    cursor = match.index + whole.length;

    if (code !== undefined) out.push({ type: "code", value: code });
    else if (strong !== undefined) {
      out.push({ type: "strong", children: parseInline(strong) });
    } else if (linkText !== undefined && linkHref !== undefined) {
      if (safeHref(linkHref)) {
        out.push({
          type: "link",
          href: linkHref,
          children: parseInline(linkText),
        });
      } else {
        push(whole);
      }
    } else if (url !== undefined) {
      out.push({
        type: "link",
        href: url,
        children: [{ type: "text", value: url }],
      });
    } else if (email !== undefined) {
      out.push({
        type: "link",
        href: `mailto:${email}`,
        children: [{ type: "text", value: email }],
      });
    }
  }
  push(source.slice(cursor));
  return out;
}

function splitFrontmatter(source: string): {
  fields: Record<string, string>;
  body: string;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(source);
  if (!match) return { fields: {}, body: source };
  const fields: Record<string, string> = {};
  for (const line of (match[1] ?? "").split(/\r?\n/)) {
    const pair = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    if (pair?.[1]) fields[pair[1]] = (pair[2] ?? "").trim();
  }
  return { fields, body: source.slice(match[0].length) };
}

function requireDate(fields: Record<string, string>, key: string): string {
  const value = fields[key];
  if (!value || !DATE.test(value)) {
    throw new Error(
      `Legal document frontmatter needs ${key}: YYYY-MM-DD, got ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

const tableCells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => parseInline(cell.trim()));

const isSeparatorRow = (line: string) => /^\|?[\s:|-]+\|?$/.test(line.trim());

/**
 * Parse one legal document. Throws on a missing or malformed date, because the
 * pages state "Effective" and "Updated" and a blank one would be a defect in a
 * document whose dates carry legal weight.
 */
export function parseLegalDocument(source: string): LegalDocument {
  const { fields, body } = splitFrontmatter(source);
  const effective = requireDate(fields, "effective");
  const updated = requireDate(fields, "updated");

  const lines = body.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/);
  const blocks: Block[] = [];
  let title = fields.title ?? "";

  for (let i = 0; i < lines.length;) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i++;
      continue;
    }

    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const text = (heading[2] ?? "").trim();
      // The page sets the title from frontmatter, so the h1 restating it is
      // dropped rather than rendered twice.
      if (heading[1] === "#") title ||= text;
      else {
        blocks.push({
          type: "heading",
          level: heading[1] === "##" ? 2 : 3,
          id: headingId(text),
          children: parseInline(text),
        });
      }
      i++;
      continue;
    }

    if (/^- /.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^- /.test(lines[i] ?? "")) {
        items.push(parseInline((lines[i] ?? "").slice(2).trim()));
        i++;
      }
      blocks.push({ type: "list", items });
      continue;
    }

    if (line.trim().startsWith("|")) {
      const rows: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith("|")) {
        rows.push(lines[i] ?? "");
        i++;
      }
      const [head = "", ...rest] = rows;
      blocks.push({
        type: "table",
        head: tableCells(head),
        rows: rest.filter((r) => !isSeparatorRow(r)).map(tableCells),
      });
      continue;
    }

    const paragraph: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !/^(#{1,3}\s|- |\s*\|)/.test(lines[i] ?? "")
    ) {
      paragraph.push((lines[i] ?? "").trim());
      i++;
    }
    blocks.push({
      type: "paragraph",
      children: parseInline(paragraph.join(" ")),
    });
  }

  // Two headings with the same text would share an anchor; suffix the later
  // ones so every link lands where it says.
  const seen = new Map<string, number>();
  for (const block of blocks) {
    if (block.type !== "heading") continue;
    const count = seen.get(block.id) ?? 0;
    seen.set(block.id, count + 1);
    if (count > 0) block.id = `${block.id}-${count + 1}`;
  }

  return { title, effective, updated, blocks };
}
