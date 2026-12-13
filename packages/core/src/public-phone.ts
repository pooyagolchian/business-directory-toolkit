import { isSharedHost } from "./overrides";
import type { PhoneType } from "./phone";

/**
 * The fields publicPhone reads, so callers with a narrower shape (an FAQ's
 * input, a facet test) can ask too. `| undefined` on each, because under
 * exactOptionalPropertyTypes a caller's `phoneRaw?: string | undefined` would
 * not otherwise be assignable.
 */
export interface PublicPhoneInput {
  phoneRaw?: string | undefined;
  phoneE164?: string | undefined;
  phoneType?: PhoneType | undefined;
  website?: string | undefined;
  domain?: string | undefined;
  phoneVerified?: true | undefined;
}

export interface PublicPhone {
  raw: string;
  e164: string;
  type: PhoneType;
}

/**
 * The phone number this site may publish for a business, or null.
 *
 * Many UAE businesses list a mobile that belongs to one person, and under the
 * PDPL that number is personal data. So a number is published only when
 * something says it is a business line:
 *
 * - it is a landline, which in the UAE is issued to premises, not people;
 * - the business has its own website — not a page on a shared platform — so
 *   it presents itself as a business with a public face, and the number is
 *   the one it gave Google beside that site;
 * - an override set it (`phoneVerified`), which means someone checked it
 *   against the business's own page.
 *
 * Everything else — a mobile or an unknown type with no website — is hidden,
 * and the page sends the reader to the Google listing instead, where the
 * business controls what is shown. A WhatsApp line is deliberately not a
 * signal: an override can set one without touching the phone, and that verifies
 * nothing about the number Google returned.
 *
 * The dataset keeps the number either way. The load's quality gates count
 * phones, and a business that later gains a website should not need a recrawl
 * to show it. This decides what is published, not what is stored.
 */
/**
 * A website the business controls. An Instagram page, a Linktree or a wa.me
 * link is not one: anyone can open such a page under any name in a minute, so
 * it says nothing about whether the number beside it is a business line. The
 * same list (SHARED_HOSTS) the override check refuses as an "own site".
 */
function ownSite(value: string | undefined): boolean {
  return Boolean(value) && !isSharedHost(value as string);
}

export function publicPhone(b: PublicPhoneInput): PublicPhone | null {
  // No E.164 means libphonenumber could not place the number: nothing can dial
  // it or mark it up, so there is nothing worth publishing.
  if (!b.phoneRaw || !b.phoneE164) return null;
  const type = b.phoneType ?? "unknown";
  const published =
    type === "landline" ||
    ownSite(b.website) ||
    ownSite(b.domain) ||
    b.phoneVerified === true;
  return published ? { raw: b.phoneRaw, e164: b.phoneE164, type } : null;
}
