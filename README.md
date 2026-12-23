# business-directory-toolkit

[![CI](https://github.com/pooyagolchian/business-directory-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/pooyagolchian/business-directory-toolkit/actions/workflows/ci.yml)

A command-line tool that crawls every business in a city from Google Maps and
exports it as CSV or JSON. It runs on [SearchApi](https://www.searchapi.io/)
with your own API key.

One Google Maps query stops at about 200 results, so no single search can cover
a city. `bdt` splits the city into neighbourhoods, runs each category in each
one, stops paging when results dry up, and keeps each business once. A full
crawl of Dubai took 1,400 requests and found 15,246 businesses.

## Install

You need Python 3.11 or later and [uv](https://docs.astral.sh/uv/).

```bash
uv tool install git+https://github.com/pooyagolchian/business-directory-toolkit
```

This installs the `bdt` command.

## Quick start

```bash
export SEARCH_API_KEY=your-key

bdt cities                                    # bundled cities
bdt plan   --city dubai                       # what a crawl would request
bdt crawl  --city dubai --dry-run             # what it would cost
bdt crawl  --city dubai --only deira --yes    # try one neighbourhood
bdt crawl  --city dubai --yes                 # crawl the whole city
bdt export --city dubai --out dubai.csv
```

**Nothing is spent without `--yes`.** Every paid command prints its cost first,
and a crawl never makes more requests than `--budget` (2,000 by default).

## Commands

| Command          | What it does                                              | Credits                     |
| ---------------- | --------------------------------------------------------- | --------------------------- |
| `bdt cities`     | List bundled cities, or print a config with `--template`  | none                        |
| `bdt plan`       | Show what a crawl would request                           | none                        |
| `bdt crawl`      | Crawl a city                                              | 1 per request               |
| `bdt export`     | Write CSV, JSON or NDJSON, filtered by category or area   | none                        |
| `bdt demand`     | Find what people search for, from Google autocomplete     | 1 per category              |
| `bdt reviews`    | Find words that keep coming up in a business's reviews    | 1 per business              |
| `bdt visibility` | Check whether AI answers cite your site, and who they cite | 3 per query, 5 with `--ai-overview` |

Run `bdt <command> --help` for every option.

`bdt visibility` asks ChatGPT, Perplexity and Google AI Mode the searches that
`bdt demand` found, so run `demand` first.

## Add your city

A city is a JSON file. No code changes.

```bash
bdt cities --template > leeds.json    # then edit it, and set "id" to "leeds"
bdt plan --city ./leeds.json
```

The tiles matter most. Use real neighbourhood centres and mark each one `dense`,
`medium` or `sparse`, which sets how many pages are fetched there:

| Pages per query | `broad` category | `standard` | `niche` |
| --------------- | ---------------- | ---------- | ------- |
| `dense` tile    | 5                | 3          | 1       |
| `medium` tile   | 3                | 2          | skipped |
| `sparse` tile   | 1                | skipped    | skipped |

Only Dubai's bundled config has been checked with a full crawl. The other six
were generated from OpenStreetMap, so try one tile with `--only` first.

## Output

```
data/raw/<run>/<tile>/<query>-p1.json    every response, exactly as received
data/out/raw-records.<city>.json         one record per business
data/out/demand.<city>.json
data/out/review-signals.<city>.json
data/out/visibility.<city>.json
```

- **You never pay twice for a response.** Each one is saved before it is read.
  `bdt export --from-archive` rebuilds everything from those files.
- **A crawl that stops early keeps its results.** After Ctrl-C, a spent budget or
  repeated errors, records go to `raw-records.<city>.partial.json`, so they never
  replace a full crawl.
- **Exports are cleaned.** Phone numbers become E.164, listings outside the city
  are removed, and cells that a spreadsheet would run as a formula are made plain
  text.

## Data rules

- The crawl is yours to use, but don't publish or commit the raw dataset. Check
  Google's and SearchApi's terms for what you plan to do with it.
- `bdt reviews` never saves reviewer names or review text.
- When a business asks to be removed, add its `place_id` to a JSON array and pass
  it with `bdt export --suppress removed.json`.

## Development

```bash
uv sync
uv run pytest           # offline, and blocked from using the network
uv run mypy
uv run ruff check .
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems through
[GitHub's private form](https://github.com/pooyagolchian/business-directory-toolkit/security/advisories/new),
not a public issue.

## Licence

[MIT](LICENSE). City configs contain data ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available
under the ODbL.

Built by [Pooya Golchian](https://github.com/pooyagolchian) as part of the
SearchApi Developer Ambassador Program. Not affiliated with Google.
