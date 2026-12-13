/**
 * Reading a search query as browse terms first, and as a name second.
 *
 * "clinic satwa" returned 2 results while /area/al-satwa/clinics lists 68. The
 * search scored the whole string as one needle against each title, so a query
 * made entirely of a category and a neighbourhood matched only the two
 * businesses whose NAMES happened to contain both words. Neither word was ever
 * meant as a name: one is the directory's own category vocabulary and the other
 * its own area vocabulary, and the site already knows both.
 *
 * So the query is resolved against those two vocabularies before anything else.
 * Whatever names a category or an area becomes a filter; whatever is left over
 * goes back to name matching. Pure, and fed the vocabularies by the caller,
 * because they come from the dataset and the city config — I/O that core does
 * not do.
 *
 * Every rule below resolves doubt by NOT resolving. A word left unresolved still
 * reaches the name matcher, so the cost of being cautious is one weaker result
 * list; the cost of a wrong resolution is a filter the reader never asked for,
 * silently hiding the listing they typed the name of.
 */

export interface VocabularyEntry {
  slug: string;
  label: string;
}

export interface QueryVocabulary {
  /** In priority order — the caller's count order is the tie-break. */
  categories: readonly VocabularyEntry[];
  areas: readonly VocabularyEntry[];
  /**
   * Words that carry no meaning in this city's queries, chiefly the city's own
   * name: "clinics dubai" on a Dubai directory is "clinics". Dropped from what
   * is left over, and optional at the start of an area name ("Dubai Marina" is
   * also "marina") — but still matched where they are part of one, so "Bur
   * Dubai" stays a neighbourhood.
   */
  stopwords?: readonly string[];
}

export interface ResolvedQuery {
  /** Category slug, as in /category/<slug>. */
  category?: string;
  /** Area slug, as in /area/<slug>. */
  area?: string;
  /** Folded, unresolved words, in the order typed. Empty when all resolved. */
  rest: string[];
}

/** Connecting words a reader adds to make a query a sentence. */
const CONNECTORS = new Set([
  "in",
  "at",
  "near",
  "around",
  "by",
  "of",
  "for",
  "the",
  "and",
]);

/**
 * Leading articles an area name can be typed without. "Al" is the case that
 * matters here — nobody types "al satwa" when "satwa" is the name — and it is
 * only ever dropped from the FRONT of a label, never treated as a word that
 * names an area by itself.
 */
const ARTICLES = new Set(["al", "el", "the"]);

/** Below this, a half-typed word is too short to complete with any confidence. */
const MIN_PARTIAL = 3;

/**
 * Case and diacritics folded, apostrophes dropped so "Za'abeel" is one word,
 * and split on anything that is not a letter or a digit — which is also what
 * makes "&" disappear from "Banking & Exchange".
 */
function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "" && word !== "and");
}

/**
 * Singular and plural to one key, for matching only — never for display.
 *
 * Deliberately crude, and applied to BOTH sides: it does not need to produce
 * English, only to send "pharmacy" and "pharmacies" to the same string. Labels
 * are still shown exactly as the taxonomy writes them; inflecting a label for
 * display is the regex trap app/category/[l2]/page.tsx warns about.
 */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(?:s|x|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) {
    return word.slice(0, -1);
  }
  return word;
}

type Kind = "category" | "area";

interface Phrase {
  kind: Kind;
  slug: string;
  /** Stemmed, for whole-word matching. */
  stems: string[];
  /** Folded but unstemmed, so a prefix is compared with what was written. */
  raw: string[];
  /** The label itself, rather than a shortened alias of it. */
  full: boolean;
}

function phrasesFor(vocabulary: QueryVocabulary): Phrase[] {
  const stop = new Set((vocabulary.stopwords ?? []).flatMap(words));
  const phrases: Phrase[] = [];

  const add = (kind: Kind, slug: string, raw: string[], full: boolean) => {
    if (raw.length === 0) return;
    phrases.push({ kind, slug, raw, stems: raw.map(stem), full });
  };

  for (const entry of vocabulary.categories) {
    add("category", entry.slug, words(entry.label), true);
  }
  for (const entry of vocabulary.areas) {
    const raw = words(entry.label);
    add("area", entry.slug, raw, true);
    // "Al Satwa" is also "satwa", and "Dubai Marina" also "marina". One word
    // off the front, never more, and never down to nothing.
    const first = raw[0];
    if (raw.length > 1 && first && (ARTICLES.has(first) || stop.has(first))) {
      add("area", entry.slug, raw.slice(1), false);
    }
  }

  // An alias two entries share names neither of them — unless one of them is
  // the full label, in which case that one is what was meant.
  const byKey = new Map<string, Phrase[]>();
  for (const phrase of phrases) {
    const key = `${phrase.kind}:${phrase.stems.join(" ")}`;
    byKey.set(key, [...(byKey.get(key) ?? []), phrase]);
  }
  return [...byKey.values()].flatMap((group) => {
    const full = group.filter((phrase) => phrase.full);
    if (full.length > 0) return full.slice(0, 1);
    return new Set(group.map((phrase) => phrase.slug)).size === 1
      ? group.slice(0, 1)
      : [];
  });
}

/**
 * Resolve a query into a category, an area, and the words left over.
 *
 * Greedy and longest-first, so "palm jumeirah" is Palm Jumeirah and not
 * Jumeirah with "palm" left over. At most one category and one area: a second
 * category word stays a name word rather than widening or narrowing the filter
 * in a way nobody can see.
 *
 * `partialLast` is for typeahead, where the last word is usually still being
 * typed: "clinic sat" should already be offering Al Satwa. It completes only
 * the last word of a label, only from three letters, and only when exactly one
 * entry fits.
 */
export function resolveQuery(
  query: string,
  vocabulary: QueryVocabulary,
  options: { partialLast?: boolean } = {},
): ResolvedQuery {
  const raw = words(query);
  const stems = raw.map(stem);
  const used = raw.map(() => false);
  const phrases = phrasesFor(vocabulary);
  const resolved: Partial<Record<Kind, string>> = {};

  const free = (start: number, length: number) =>
    start >= 0 &&
    start + length <= raw.length &&
    used.slice(start, start + length).every((u) => !u);

  const claim = (phrase: Phrase, start: number) => {
    resolved[phrase.kind] = phrase.slug;
    for (let i = start; i < start + phrase.stems.length; i++) used[i] = true;
  };

  // Whole words. Longest phrase first; at equal length the category goes
  // first, then vocabulary order.
  for (;;) {
    let best: { phrase: Phrase; start: number } | undefined;
    for (const phrase of phrases) {
      if (resolved[phrase.kind]) continue;
      if (best && phrase.stems.length <= best.phrase.stems.length) continue;
      const length = phrase.stems.length;
      for (let start = 0; start + length <= raw.length; start++) {
        if (!free(start, length)) continue;
        if (phrase.stems.every((s, i) => stems[start + i] === s)) {
          best = { phrase, start };
          break;
        }
      }
    }
    if (!best) break;
    claim(best.phrase, best.start);
  }

  // The half-typed last word.
  const last = raw.length - 1;
  const partial = raw[last];
  if (
    options.partialLast &&
    partial !== undefined &&
    partial.length >= MIN_PARTIAL &&
    !used[last]
  ) {
    const fits = phrases.filter((phrase) => {
      if (resolved[phrase.kind]) return false;
      const length = phrase.stems.length;
      const start = last - length + 1;
      if (!free(start, length)) return false;
      const head = phrase.stems.slice(0, -1);
      return (
        head.every((s, i) => stems[start + i] === s) &&
        (phrase.raw[length - 1] ?? "").startsWith(partial)
      );
    });
    const slugs = new Set(
      fits.map((phrase) => `${phrase.kind}:${phrase.slug}`),
    );
    const only = fits[0];
    if (only && slugs.size === 1) claim(only, last - only.stems.length + 1);
  }

  const stop = new Set((vocabulary.stopwords ?? []).flatMap(words));
  const result: ResolvedQuery = {
    rest: raw.filter(
      (word, i) => !used[i] && !CONNECTORS.has(word) && !stop.has(word),
    ),
  };
  if (resolved.category) result.category = resolved.category;
  if (resolved.area) result.area = resolved.area;
  return result;
}
