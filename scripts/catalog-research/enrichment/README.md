# Catalog metadata enrichment

Structured, resumable enrichment for the five files in `apps/catalog/seed/`. The
inventory contains 108,292 canonical UUIDs: 32,054 movies, 30,775 series seasons,
18,162 anime, 12,346 manga, 2,865 webtoons and 12,090 games.

Keep the seeds and generated `enrichment-patch.jsonl` outside Git. Back up the
patch alongside the seeds before rebuilding. This directory tracks the scripts,
controlled vocabulary, patch manifest and aggregate reports.

## Pipeline

Use Node 22+ from the repository root.

```sh
# Build vocabulary.json and the deduplicated inventory, 200-work batches and 20-work pilots.
node scripts/catalog-research/enrichment/build-vocabulary.mjs
node scripts/catalog-research/enrichment/inventory.mjs

# Pilots (one worker per kind; run in separate terminals to parallelize).
node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind series --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind game --pilot
node scripts/catalog-research/enrichment/validate.mjs --pilots
node scripts/catalog-research/enrichment/qa.mjs --pilots --sample 20 --seed 42

# Full collection. Provider rate limits are global across all these workers.
node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie
node scripts/catalog-research/enrichment/collect.mjs --worker --kind series
node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime
node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga
node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon
node scripts/catalog-research/enrichment/collect.mjs --worker --kind game

node scripts/catalog-research/enrichment/status.mjs

# Review global unmapped-term frequencies (series are deduplicated by show).
# After a reviewed vocabulary rebuild, normalize every batch again from cache.
node scripts/catalog-research/enrichment/vocabulary-candidates.mjs
node scripts/catalog-research/enrichment/build-vocabulary.mjs
node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie --reprocess --concurrency 16
node scripts/catalog-research/enrichment/collect.mjs --worker --kind series --reprocess --concurrency 16
node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime --reprocess
node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga --reprocess
node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon --reprocess
node scripts/catalog-research/enrichment/collect.mjs --worker --kind game --reprocess

node scripts/catalog-research/enrichment/validate.mjs
node scripts/catalog-research/enrichment/qa.mjs --sample 10 --seed 42
node scripts/catalog-research/enrichment/failures.mjs

# Dry run by default. Without provider failures, apply and prove idempotence:
node scripts/catalog-research/enrichment/merge.mjs
node scripts/catalog-research/enrichment/merge.mjs --apply
node scripts/catalog-research/enrichment/merge.mjs
node scripts/catalog-research/enrichment/report.mjs --actual

# Alternative only after reviewing enrichment-failures.md and retrying:
node scripts/catalog-research/enrichment/validate.mjs --allow-errors
node scripts/catalog-research/enrichment/merge.mjs --allow-errors
node scripts/catalog-research/enrichment/merge.mjs --allow-errors --apply
node scripts/catalog-research/enrichment/merge.mjs --allow-errors
node scripts/catalog-research/enrichment/report.mjs --actual
```

`collect.mjs --batch <file-or-name>` processes one batch. `--worker` claims the
next incomplete batch with an atomic lock. Results are saved after every chunk;
a torn final JSONL line is ignored on resume. Errors are attempted twice by
default (`--max-attempts`). Use `--retry-partial` or `--retry-unverified` to
reopen those states. `--reprocess` normalizes every successful work again from the
existing cache without refreshing provider data; terminal `error` and `unverified`
entries are preserved without another attempt. Cache normalization does not consume
provider attempts, and validation errors remain retryable. `--refresh` bypasses the
cache. Reprocessing may read entries containing values retired by a newer vocabulary,
but every newly produced entry is validated before it is saved. `--concurrency` raises in-flight
requests without changing the shared provider quotas.

`error` and `unverified` entries count as provider failures: validation returns
`ok: false` and merge refuses to apply by default. After the retry policy is
exhausted, `failures.mjs` writes `scripts/catalog-research/enrichment-failures.md`
with titles, canonical and provider ids, attempts and errors. `--allow-errors` is
an explicit reviewed exception; it never hides the failure counts and skips those
entries during merge.

## Output contract

One JSONL entry per work is written under `apps/catalog/seed/enrichment/results/`.
Every entry contains:

- `id`, `status` (`enriched`, `already_complete`, `partial`, `unverified`, `error`);
- `metadata` and the pre-enrichment `baseMetadata` needed for a three-way replay;
- `identity` with the exact provider id and, for series, the season number;
- `sources` actually consulted, `inferredFields`, `confidence`, `warnings` and `errors`;
- `tagScores` (legacy patches can also carry `showTagScores`), proving descending relevance order;
- official `relations`, separate from community `recommendations`.

Unknown values stay unknown. New recommendation and relation targets must exist
in the catalog index; existing valid recommendations are preserved even when
their target is no longer in the catalog. No title-only match is accepted.

Existing recommendation fields remain compatible: `tags`, `recommendations`,
`directors`, `writers`, `creators`, `authors`, `studios` and `credits`. New fields
include `moods`, `settings`, `universeTypes`, `demographics`, `audiences`,
`gameplayMechanics`, `gameModes`, `cameraPerspectives`, `worldStructures`,
`contentRatings`, `developers`, `publishers`, `composers`, `collection` and
`franchise`. Canonical UUIDs are never edited.

Publication normalizes genre aliases across providers. `Sport` becomes `sports`
and `Sci-Fi` becomes `science fiction`. A composite such as `Sci-Fi & Fantasy`
remains a single category because it supplies no evidence for either half alone.

TMDB seasons inherit series facts in the standard fields. Legacy patch keys
such as `showTags` and `showRecommendations` merge into `tags` and
`recommendations`, with season values first. Show recommendations point to the
earliest available season of the target show. `settings` describes where or when
a story takes place and `universeTypes` describes the nature of its world.
Credits retain billing order in the array with only `role`, `name` and optional
`character`. Provider identifiers and jobs remain available in raw source results.

For an existing central catalog, run `pnpm --filter @trackt/catalog db:normalize`
once before publishing new seeds. It applies pending catalog migrations and
normalizes existing rows in batches. Reruns skip unchanged rows. PostgreSQL
maintains the indexed arrays `tags`, `moods`, `settings` and `universe_types`
from metadata. Use array containment on these columns for filters.

## Controlled vocabulary

`vocabulary-rules.mjs` is the reviewable source and `vocabulary.json` is generated
from it plus the existing AniList tags:

```sh
node scripts/catalog-research/enrichment/build-vocabulary.mjs
```

All categorical values are canonical English. Aliases such as `Dystopian` →
`Dystopia` and `Time Travelling` → `Time Travel` share one index across providers.
Demographic, publication, production-technique and character-profile tags are
routed away from recommendation tags. Explicit spoiler flags and a conservative
spoiler pattern list are filtered. Unknown terms remain in local
`unmappedTerms` for review; they are not automatically promoted into the durable
patch. `TAG_EFFECTS` are deductions and are listed in `inferredFields`.
`vocabulary-candidates.mjs` writes the global review queue to
`apps/catalog/seed/enrichment/reports/vocabulary-candidates.json`; promotion into
`vocabulary-rules.mjs` remains a reviewed, versioned change.

## Sources and shared quotas

- **TMDB:** movie detail in one call; TV show plus one call per season. Raw credits
  include provider person ids and cast order. Movie keywords are
  `keywords.keywords`; TV keywords are `keywords.results`. Source keywords such
  as `based on novel or book` feed `metadata.source`, not an invented edge.
- **AniList:** up to 50 ids per GraphQL call, with per-work cache entries. Tags
  include rank, category and spoiler flags; staff, Japanese voice actors,
  recommendations and typed relations are kept distinct.
- **IGDB:** the hosted MCP client (`uvx igdb-mcp-client`), not the invalid direct
  Twitch credentials. `tools/list`/`get_schema` are best effort; unsupported
  optional fields are dropped with a bounded reactive fallback. Structured
  `themes` drive narrative tags; community `keywords` are restricted to gameplay
  mechanics, world structures, production techniques, character profiles and
  content warnings, so an isolated keyword cannot become a narrative tag. Game
  people are left unknown when IGDB does not publish them. Remake direction and
  ambiguous age-rating countries are not guessed.

The file-backed limiter is shared by every process: TMDB 40 ms/request,
AniList 2,100 ms/request (30/min, including other clients on the IP), and IGDB
MCP 300 ms/request. Cache keys contain no credentials. TMDB tokens are read from
`~/.config/opencode/tmdb.env`; IGDB MCP credentials from
`~/.config/opencode/igdb.env`. Values are never printed or written to the patch.

## Merge and durable replay

`merge.mjs` validates every batch before writing. Missing or invalid entries,
conflicting duplicates, unknown relation endpoints and reference-seed conflicts
block `--apply`. List fields are unioned and normalized across every copy of a
UUID. Scalar fields use the native `sourceSeed` copy as the three-way reference,
so a newer native scrape is not overwritten by an older secondary copy. Name
spelling variants with the same `personKey` normalize to the seed's display form.
Credit identity includes role, character, job, department and provider id, so
distinct jobs such as `Story` and `Screenplay` survive replay without conflicts.

Every apply writes timestamped `.pre-enrichment-*.bak` backups and uses atomic
renames. A second apply is a no-op. The durable files are:

- `scripts/catalog-research/enrichment-patch.jsonl` — `media` lines with
  before/after values and `relation` lines;
- `scripts/catalog-research/enrichment-patch-manifest.json` — hashes and counts;
- `scripts/catalog-research/enrichment-report.md` — aggregate final report, with
  per-category field coverage, credits, recommendations and relations added;
- `scripts/catalog-research/enrichment-failures.md` — reviewed provider failures,
  missing results and partial entries, generated by `failures.mjs`.

The Git-ignored `apps/catalog/seed/enrichment/relations-before.jsonl` snapshots the
21,581 baseline relations. The report uses it to keep added-relation counts accurate
after application and to check actual relation persistence during `--actual`.

Replay onto rebuilt seeds, dry run first:

```sh
node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds
node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds --apply
node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds --apply
node scripts/catalog-research/enrichment/report.mjs --actual
```

Replay is fail-closed and intentionally has no `--allow-errors` or
`--allow-incomplete` override. If it refuses a missing row or a conflict, read
the referenced report, restore the canonical rows from the same inventory or
recollect the changed works, and regenerate the patch with `merge.mjs`. Never
edit the manifest hash or bypass a conflict to force a replay. `report.mjs`
likewise refuses a missing/modified patch, a non-empty manifest failure list, a
different inventory or source-seed hashes, and a merge report for another patch.

The inventory recorded 1,659 AniList copies whose `seasonNumber` differs between
seed snapshots. These identity-bearing fields are reported in the inventory
manifest and are deliberately not rewritten by metadata enrichment.

After reviewing the merged seeds, central publication is a separate explicit
operation:

```sh
pnpm --filter @trackt/catalog db:seed:all
```

Existing local materializations then refresh through `syncFromCatalog` in
`apps/api/src/routes/v1/media.ts` on media views (six-hour per-process TTL; a
restart clears it). These enrichment scripts never contact a remote instance.

## Tests

```sh
node --test scripts/catalog-research/test/enrichment.test.ts scripts/catalog-research/test/providers.test.ts
pnpm test:scripts
```

The tests cover real catalog UUID vectors, aliases and spoilers, JSONL recovery,
provider fixtures, copy convergence, conflict handling, dry-run/apply and a
second replay with zero writes.
