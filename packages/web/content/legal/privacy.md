---
title: Privacy Policy
effective: 2026-12-13
updated: 2026-12-13
---

<!-- Draft. Not legal advice. Review by a UAE-qualified lawyer before relying on it. -->

# Privacy Policy

Pooya Golchian, an individual, runs this directory website and is the controller of the data described here. Contact: hello@pooyagolchian.com (subject `PRIVACY`).

## The short version

- No accounts, no cookies, no analytics, no advertising, no third-party scripts. Fonts are self-hosted.
- Server logs record your visit for security.
- The listings are business contact details from Google Maps. Some are a sole trader's mobile number, which is personal data. You can have it removed.

## Visitors

**What the servers log.** Our hosting and CDN logs record your IP address, user agent, the URL you requested (including search terms), the referrer and the time. I use them for security and to block abusive scraping. Logs are kept for [PENDING: 30 days].

**Search as you type.** Partial queries are sent to the server as you type, so they appear in those logs.

**Where it runs.** The site is hosted on AWS in the US (us-east-1) behind CloudFront.

## Third parties your browser may contact

- **Google**, only if you click "Show map" on a business page (Google Maps embed) or follow an "Open in Maps" link. Google's [Privacy Policy](https://policies.google.com/privacy) applies.
- [PENDING: OpenFreeMap tile servers and OpenStreetMap data, if an interactive map is launched.]
- Outbound links (business websites, WhatsApp, Google Maps) are governed by those sites' own policies.

Nothing else is loaded from outside the site.

## Listings

**Source.** Business listings from Google Maps, retrieved via SearchApi and, for a few listings, Firecrawl Maps.

**What is published.** Business name, category, area, address or service area, phone (and WhatsApp where the business publishes one), website, opening hours, accessibility, payment and service attributes, Google rating and review count, and map location.

**Sole traders.** Many UAE businesses list a mobile number that may belong to one person. I treat that as personal data. My lawful basis is legitimate interests: publishing publicly available business contact information so people can find and contact businesses. You can object or ask for erasure through the takedown route below.

**Mobile numbers.** I publish a mobile number only when the business has its own website (a social media page doesn't count) or has confirmed the number to me. Otherwise the listing offers "Call via Google Maps" instead of the number. Phone numbers can't be searched on this site: typing a number won't tell you whose it is. Numbers are shown only after a visitor clicks "Show phone number" on the listing, to stop automated collection.

**Reviews.** Review text is analysed in memory to derive a few theme words. Reviewer names, ids and photos are discarded at retrieval. Review text is never displayed or stored in the published dataset. The operator keeps working copies needed to run the pipeline; they are not published.

**Corrections.** Corrections and refresh requests are recorded in the open-source repository, as business-published contact data only. If your request contains anything personal, email it rather than opening a public GitHub issue.

## Who processes data to run the pipeline

None of these receive visitor data.

| Processor                        | Note                                                    |
| -------------------------------- | ------------------------------------------------------- |
| AWS                              | Hosting                                                 |
| SearchApi                        | Listing retrieval                                       |
| Firecrawl                        | Listing retrieval, for a few listings                   |
| Anthropic                        | Category strings only, never names, phones or addresses |
| OpenStreetMap Nominatim/Overpass | Place names                                             |
| GitHub                           | Code hosting                                            |

## International transfer

Data is stored and processed in the United States (AWS us-east-1).

## Your rights

You, as a visitor or as someone connected to a listing, can ask to access, correct, delete or restrict your data, or object to its use. Email hello@pooyagolchian.com with subject `PRIVACY`. I aim to reply within 30 days.

For removal of a listing, use subject `TAKEDOWN`: acknowledgement within 3 business days, removal within 7. See [TAKEDOWN.md](https://github.com/pooyagolchian/business-directory-toolkit/blob/main/TAKEDOWN.md). Removal from this site doesn't change Google's listing; use Google Business Profile for that.

Complaints can go to the UAE Data Office or, where applicable, an EU or UK supervisory authority.

## Children

The site isn't directed at children.

## Changes

I'll update the "updated" date above when this policy changes.
