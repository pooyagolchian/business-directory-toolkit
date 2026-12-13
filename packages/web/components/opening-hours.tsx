"use client";

import { useEffect, useState } from "react";
import {
  DAY_ORDER,
  describeOpenStatus,
  localTime,
  openStatus,
  weekIsReadable,
} from "@directory/core/hours";
import type { Day } from "@directory/core/hours";

/**
 * The opening-hours table, with today's row marked and a one-line "Open now ·
 * closes 9 PM" above it.
 *
 * A client component for one reason: the answer depends on the minute it is
 * read, and these pages are rendered once per deploy and then served from
 * cache (revalidate = false). A status computed on the server would be frozen
 * into the HTML — "Open now" at 3 AM, for days. So the server renders the bare
 * table, exactly as before, and the status and the today marker appear only
 * after mount, from the visitor's own clock read in the CITY's timezone (a
 * visitor in London looking at a Dubai bakery wants Dubai's "now").
 *
 * The rule for what may be said lives in packages/core/src/hours.ts, where it
 * is tested: any day the parser cannot read makes no claim at all.
 */
export function OpeningHours({
  openHours,
  timeZone,
}: {
  openHours: Record<string, string>;
  timeZone: string;
}) {
  const [now, setNow] = useState<{ day: Day; status: string | null } | null>(
    null,
  );

  useEffect(() => {
    const update = () => {
      const local = localTime(new Date(), timeZone);
      setNow({
        day: local.day,
        status: describeOpenStatus(openStatus(openHours, local), local.day),
      });
    };
    update();
    // Once a minute is enough to roll "closes 9 PM" over to "Closed now" for a
    // tab left open; nobody needs the second.
    const timer = setInterval(update, 60_000);
    return () => clearInterval(timer);
  }, [openHours, timeZone]);

  const days = DAY_ORDER.filter((day) => openHours[day]);
  const reserve = weekIsReadable(openHours);

  return (
    <>
      {/*
        Held open from the server render when the week is fully readable, so
        the table does not jump down a line when the status arrives; skipped
        when it is not, where the status may never arrive and the line would
        be a gap. Weight carries it, like the today row — the design has no
        colour to spend (ADR 0004).

        No aria-live: it fills on mount on every business page, and an
        announcement nobody asked for on page load is noise.
      */}
      {(reserve || now?.status) && (
        <p className="mt-4 min-h-6 font-semibold">{now?.status}</p>
      )}
      <table
        className={`w-full max-w-md ${reserve || now?.status ? "mt-2" : "mt-4"}`}
      >
        <tbody>
          {days.map((day) => {
            const today = now?.day === day;
            return (
              <tr
                key={day}
                aria-current={today ? "date" : undefined}
                className="border-t border-[var(--rule)]"
              >
                <th
                  scope="row"
                  className={`py-2.5 text-start capitalize ${
                    today
                      ? "font-semibold text-[var(--fg)]"
                      : "font-normal text-[var(--muted)]"
                  }`}
                >
                  {day}
                  {today && <span className="sr-only"> (today)</span>}
                </th>
                <td
                  className={`tabular py-2.5 text-end ${today ? "font-semibold" : ""}`}
                >
                  {openHours[day]}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
