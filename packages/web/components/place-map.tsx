"use client";

import { useEffect, useRef, useState } from "react";
import type { Business } from "@directory/core";
import { embedUrl, shouldShowMap } from "@/lib/place-map";

/**
 * A greyscale Google map of one business, loaded only when asked for.
 *
 * Click-to-load rather than an iframe in the page, for three reasons. Every
 * embed load is a request against the owner's Maps key, and most visitors want
 * the phone number, not the map. An eager iframe pulls Google's map runtime
 * into every business page, which the edge-cached HTML (ADR 0003) exists to
 * keep light. And Google sees nothing about a visitor who never opens it.
 *
 * Greyscale because the design has no hue (ADR 0004): a full-colour map would
 * be the only colour on the page. The filter is on the iframe, so the map is
 * Google's own tiles, not a restyled copy.
 *
 * The placeholder and the iframe share one box, so opening the map shifts
 * nothing. 20rem clears the 200px minimum the Embed API supports.
 *
 * The key is read here as a literal `process.env.NEXT_PUBLIC_…` so Next
 * inlines it at build; a key set only at runtime never reaches this code.
 */
export function PlaceMap({
  business,
  className,
}: {
  business: Pick<Business, "placeId" | "title" | "serviceArea">;
  className?: string;
}) {
  const key = process.env.NEXT_PUBLIC_MAPS_EMBED_KEY;
  const [open, setOpen] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  // The button unmounts on click, which would drop keyboard focus to <body>.
  // Moving it to the map keeps a keyboard user where they just were.
  useEffect(() => {
    if (open) frame.current?.focus();
  }, [open]);

  if (!key || !shouldShowMap(business, key)) return null;

  return (
    <div className={`h-80 bg-[var(--surface-hover)] ${className ?? ""}`}>
      {open ? (
        <iframe
          ref={frame}
          src={embedUrl(key, business.placeId)}
          title={`Map: ${business.title}`}
          loading="lazy"
          // Google's recommended policy: it sends only the origin, which is
          // all a referrer-restricted key checks, and keeps the page path to
          // ourselves. The older no-referrer-when-downgrade sent the full URL.
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          className="h-full w-full border-0 grayscale"
        />
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="label h-full w-full text-[var(--muted)] transition-colors hover:text-[var(--fg)]"
        >
          Show map
        </button>
      )}
    </div>
  );
}
