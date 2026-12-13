"use client";

import { useEffect, useRef, useState } from "react";
import { decodePhones, type RevealedPhones } from "@/lib/phone-token";

/**
 * The "Show phone number" button on /business/[slug].
 *
 * The page ships a token (lib/phone-token.ts), never the digits, so neither the
 * HTML nor the RSC payload holds a number a crawler could collect. The token
 * is decoded in the click handler and nowhere else: a client component is
 * server-rendered too, so decoding during render, in useMemo or in a state
 * initialiser would print the number straight back into the HTML this exists
 * to keep it out of. No request is made — the decoder is in the bundle — so a
 * reveal costs the server nothing (ADR 0017).
 *
 * Once revealed, focus moves to the first link, which is what the reader
 * clicked to reach; the button they pressed no longer exists, and focus left
 * on a removed node falls back to <body>. A polite live region also states
 * the number, for a screen reader that does not announce a focus move.
 */
export function PhoneReveal({
  token,
  seed,
  label,
}: {
  token: string;
  /** The business's slug: the token is keyed to it (see keystream). */
  seed: string;
  label: string;
}) {
  const [revealed, setRevealed] = useState<RevealedPhones | "failed" | null>(
    null,
  );
  const firstLink = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (revealed && revealed !== "failed") firstLink.current?.focus();
  }, [revealed]);

  const announcement =
    revealed === "failed"
      ? "The number could not be shown."
      : revealed
        ? [
            revealed.phone && `Phone number ${revealed.phone.raw}`,
            revealed.whatsapp && `WhatsApp ${revealed.whatsapp.display}`,
          ]
            .filter(Boolean)
            .join(". ")
        : "";

  return (
    <dd className="mt-2">
      {/* Mounted empty before the click: a live region that appears together
          with its content is not reliably announced. */}
      <span aria-live="polite" className="sr-only">
        {announcement}
      </span>

      {revealed === null && (
        <button
          type="button"
          onClick={() => setRevealed(decodePhones(token, seed) ?? "failed")}
          // min-h-6: the 24px WCAG 2.5.8 asks of a target. Set like the link
          // it turns into, so the cell does not change shape on reveal.
          className="inline-flex min-h-6 items-center text-xl underline underline-offset-4 hover:opacity-60"
        >
          {label}
        </button>
      )}

      {revealed === "failed" && (
        <p className="text-sm text-[var(--muted)]">
          The number could not be shown. Reload the page and try again.
        </p>
      )}

      {revealed && revealed !== "failed" && (
        <>
          {revealed.phone && (
            <>
              <p className="tabular text-xl">
                <a
                  ref={firstLink}
                  href={`tel:${revealed.phone.e164}`}
                  className="inline-flex min-h-6 items-center underline underline-offset-4"
                >
                  {revealed.phone.raw}
                </a>
              </p>
              <p className="tabular mt-2 text-sm text-[var(--muted)]">
                {revealed.phone.e164}
                {` · ${revealed.phone.type}`}
              </p>
            </>
          )}
          {/* A separate line, set only by data/overrides.json: some businesses
              gave Google their WhatsApp number, so calls went to a line nobody
              answers. wa.me takes bare digits — the leading "+" makes it
              reject the number. */}
          {revealed.whatsapp && (
            <p className={`tabular text-sm ${revealed.phone ? "mt-2" : ""}`}>
              <a
                ref={revealed.phone ? undefined : firstLink}
                href={`https://wa.me/${revealed.whatsapp.e164.replace(/\D/g, "")}`}
                className="inline-flex min-h-6 items-center underline underline-offset-4"
                rel="noopener noreferrer"
                target="_blank"
              >
                WhatsApp
              </a>
              <span className="text-[var(--muted)]">
                {` · ${revealed.whatsapp.display}`}
              </span>
            </p>
          )}
        </>
      )}
    </dd>
  );
}
