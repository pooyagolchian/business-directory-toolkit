# Firecrawl fixtures

- `elemental-search.json` — synthetic. Hand-built from the documented `businesses/search` response shape; the place ids, feature ids, coordinates, rating, review count, categories and address format are placeholders, and phone and website are deliberately null rather than invented for a real business.
- `search-shape.json` — synthetic values in the exact structure of a real `businesses/search` response recorded on 2026-12-13. The real response is not kept: the repo holds no crawled listing. The structure settled what the first fixture guessed: `maps_url` carries no `cid=` (the CID is read from `feature_id`), addresses use " - " separators, and `opening_hours` is a dated list of `{ day, hours[] }`.
