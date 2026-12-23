# Contributing

The most useful contribution is a config for a city you know. Start from
`bdt cities --template`, crawl at least one tile, and open a pull request that
says what you requested and what came back.

- **Tests never use the network.** Every call costs somebody a credit. Pass a
  fake `search` function instead, as the existing tests do.
- **Never commit crawl output** or real listings. Test data is invented.
- **Say what it costs.** If a change alters how many requests a crawl makes, put
  the old and new counts in the pull request. `tests/test_plan.py` pins them.
- **Businesses only.** Changes that collect data about private people, including
  reviewers, will be declined.

Before you push:

```bash
uv run ruff format . && uv run ruff check . && uv run mypy && uv run pytest
```
