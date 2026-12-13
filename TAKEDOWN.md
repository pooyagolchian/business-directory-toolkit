# Takedown and Data Removal

This project indexes **business listings only**. We don't collect residential
numbers or private individuals' data, but a sole trader's business mobile can be
personal data. See the [Privacy Policy](packages/web/content/legal/privacy.md).

If you are a business owner (or their authorised representative) and want your
listing removed from a directory run from this repository, we will remove it. You do not
need to explain why.

## How to request removal

**Email:** hello@pooyagolchian.com with the subject line `TAKEDOWN`

Include either:

- the URL of the listing page, **or**
- the business name and phone number as they appear on the listing

## What happens next

| Step                                                      | Timeline               |
| --------------------------------------------------------- | ---------------------- |
| We acknowledge your request                               | within 3 business days |
| The listing is removed from the live site                 | within 7 business days |
| The `place_id` is added to the permanent suppression list | same day as removal    |

Suppressed records are added to `data/suppression-list.json`, which the pipeline
reads on **every** run. This means a removed business **stays** removed — it will
not reappear after the next crawl. That file contains only opaque Google
`place_id` values, never names, phone numbers, or addresses.

## Source data

Business information here originates from Google Maps, retrieved via the
[SearchApi](https://www.searchapi.io/) Google Maps engine. Removing a listing
from this directory does **not** remove it from Google. To correct or remove the
underlying Google listing, use
[Google Business Profile](https://support.google.com/business/answer/3039617).

## Reporting inaccurate data

Wrong phone number, wrong category, closed business? Open a
[GitHub issue](https://github.com/pooyagolchian/business-directory-toolkit/issues)
or email the address above. Category mistakes can also be fixed directly by
pull request against `data/taxonomy-map.json`.

## Corrections

Some listings are wrong on Google in a way a fresh crawl cannot fix: a mobile
business shown at an address it does not have, or a WhatsApp line listed as the
phone. We correct those, but **only against a source the business itself
controls**:

- its own website, the one Google lists for it, or
- its Google Business Profile, when the website does not carry the detail.

A request is never verified through the requester's own channel alone. An email
or a WhatsApp message saying "our number is X" starts the check; it is not the
check. Anyone can claim to be a business, but only the business can publish on
its own site.

Each correction is recorded in `data/overrides.json`, keyed by `place_id`, with
the city it belongs to, the URL it was read from (`source`) and the date it was
checked (`verifiedAt`). The pipeline refuses a source that is not on the
business's own website unless the entry also names the kind of source and the
reason. It applies the file on every run, so a correction survives every
recrawl.

That file holds **business-published contact data only**, never a person's own
number. Unlike the suppression list it does hold phone numbers. The suppression
list's promise is unchanged: it holds opaque `place_id` values only. A business
cannot be on both lists. A takedown outranks a correction, and the pipeline
stops if the two ever name the same `place_id`.
