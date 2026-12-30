# Recommendation benchmark

Compare the six suggestions on a media detail page, with no viewing history.
Run from the repository root with a seeded catalog, embeddings and neighbors
as described in [Contributing](../../../CONTRIBUTING.md#catalog-embeddings).
The benchmark reads the development catalog on port 5433 by default. Set
`CATALOG_DATABASE_URL` to use another snapshot. The scripts use read-only
queries and in-process requests to the catalog. Generated artifacts go to
`data/recommendation-benchmark/`. Keep the snapshot fixed between steps.

## Reproduce the reports

```sh
mkdir -p data/recommendation-benchmark
uv run scripts/catalog-research/benchmark/title_probe.py > data/recommendation-benchmark/probe.json
pnpm --filter @trackt/catalog exec tsx ../../scripts/catalog-research/benchmark/run.mjs --probe
pnpm --filter @trackt/catalog exec tsx ../../scripts/catalog-research/benchmark/run.mjs --weighted
uv run scripts/catalog-research/benchmark/experiment_vectors.py
pnpm --filter @trackt/catalog exec tsx ../../scripts/catalog-research/benchmark/experiment-run.mjs
```

Open `benchmark.html`, `weighted.html` or `four.html` in the output directory.
For the four-way comparison alone, start at the `--weighted` command.
The last step can reuse cached cosine files when only ranking weights change.

## Sample and interpretation

- `references.tsv` contains 18 fixed sources with three handpicked references
  each. The report excludes unavailable or ineligible references. Some
  references also appear in provider recommendations, so reference hits are
  a regression check and cannot establish user satisfaction.
- Seven other sources per kind are selected deterministically by seeded hash.
  The 60 cases cover six media kinds. The weighted and four-way reports also
  show four examples outside the metrics.
- Direct relations, later seasons and blocked prerequisites are filtered.
  Instance-specific links and personal history are outside this comparison.
  Inspect individual lists as well as aggregate counts.

## Initial and weighted comparisons

The first report compares the catalog hybrid, stored vector neighbors and
reciprocal rank fusion with a constant of 3. The optional title probe encodes
the fixed sources with and without titles against unchanged target vectors.
The control also uses exact search. `review.json` contains manual judgments.

The weighted report uses structured signals to shortlist candidates and adds
up to 10 cosine points. It compares free ranking with keeping the first two
eligible recommendations from the catalog hybrid. The report includes
same-kind variants and a comparison with the vector contribution removed.

## Four-way comparison

The experiment evaluates every eligible candidate in the allowed formats.
The first five positions keep the source kind. A qualifying alternate format
may take the sixth position if it scores at least 35 and matches or beats the
sixth same-kind result. Films and series must share an identified universe,
a genre and a theme. Anime and manga need theme overlap of at least 0.3,
genre overlap of at least 0.5 and a shared mood. Games and webtoons stay
within their own kind. Both free and pinned lists are available.

- Shared signals give up to 24 points. Provider rank contributes 10,
  within-kind audience percentile 8, provider rating 5 (2.5 if missing),
  and named universe 1.
- Structured signals give 56 points. Themes contribute 22, genres 15,
  mood 10, setting 4, world type 3 and pacing 2.
  Games shift 12 theme and 8 genre points to gameplay.
- A reuses the direct average for the remaining 20 points. B uses the existing
  whole-document embedding for those points. C uses the synopsis embedding.
  D uses the synopsis as in C and replaces three more direct comparisons
  with separate theme, mood and environment embeddings. Environment joins
  settings and world types. No explicit title bonus is applied.
- For each source and field, map the ordered cosine scores to the sorted
  direct points they replace, averaging ties. This keeps the distribution
  comparable despite different native cosine scales. It does not measure
  absolute relevance. A missing field on either side keeps the corresponding
  direct score. D still uses its other available vectors.
- The report shows only the union of displayed results for each source and
  gives every such result its points under all four methods. The JSON also
  includes the uncalibrated cosines. Changes count entrants relative to A,
  once per source. Reordering the same titles does not count as a change.

## Vote backfill and pinned comparison

From the repository root, use the two existing AniList seeds. The fetch
resumes from `data/recommendation-benchmark/anilist-ratings.jsonl`. Archive
that file before starting a fresh snapshot. The application step validates
both copies of each ID. Without `--write` it only reports coverage.

```sh
node scripts/mal-scrape/fetch-ratings.ts
pnpm --filter @trackt/catalog exec tsx ../../scripts/mal-scrape/apply-ratings.mjs --fallbacks
```

For entries unavailable on AniList, `--fallbacks` enables a reviewed local
`rating-fallbacks.json` in the same directory. It maps AniList IDs to
`ratingSource` (mal or tmdb), `sourceId`, source URL, `ratingMean` on 0–100
and `ratingCount` from the same observation. Leave the flag out when
AniList covers the whole set. Public MAL score histograms support a raw
mean from individual 1–10 bins. AniList counts come from the sum of its
distribution, with the separate `meanScore` field for the mean. Existing
display scores and positive list popularity are preserved.

With `--write` the script updates the two seeds with backups and patches
only rating fields and missing popularity on the configured catalog
(`CATALOG_DATABASE_URL`, default local). Use the same catalog for the
refresh (`DATABASE_URL`), then run the benchmark on a stable snapshot.

```sh
pnpm --filter @trackt/catalog exec tsx ../../scripts/mal-scrape/apply-ratings.mjs --fallbacks --write
pnpm --filter @trackt/catalog db:recommendations
uv run scripts/catalog-research/benchmark/experiment_vectors.py --story-only
pnpm --filter @trackt/catalog exec tsx ../../scripts/catalog-research/benchmark/experiment-run.mjs --pinned
pnpm --filter @trackt/catalog exec tsx ../../scripts/catalog-research/benchmark/check-precomputed.mjs --pinned
```

The pinned report reuses the cases, references and initial hybrid lists
from `weighted.json`. A digest of ordered IDs and descriptions allows the
synopsis cosines to survive a vote-only change. The final check compares A
with the stored scores and catalog route for every example.

Open `pinned.html` to compare A, A+ and C with Bayesian quality. A+ spends
10 points on synopsis and 25, 17, 12, 5, 4 and 3 points on themes, genres,
mood, setting, world type and pacing. The same game-specific shift applies.
The report counts new titles against A. Binary nDCG@4 evaluates ranks 3–6
after removing references already pinned. It averages only cases with
remaining references. Four demos are excluded throughout.

## Personalized shelves

Run from the root with both development databases populated and local services running.

```sh
pnpm --filter @trackt/catalog exec tsx ../../scripts/catalog-research/benchmark/personalized-run.mjs
node --test scripts/catalog-research/test/personalized.test.ts
```

Open `data/recommendation-benchmark/personalized.html` locally. Keep this file
private. Even with account identifiers removed, the titles can reveal personal
preferences. The script reads ports 5432 and 5433 in read-only mode. It rebuilds
profiles from visible signals for each fold and each chronological window.
The six columns compare popularity, Bayesian rating, the current shelf,
a per-format mean vector, spherical k-means clusters and a rank hybrid.
The default pool is the existing shortlist intersected with vector coverage.
The wider view simulates the current scoring formula on locally eligible works.
The catalog is held fixed and the run never imports missing works.

The main cohort uses five deterministic partitions for masking and preference
pairs. Each partition has five folds. Choose one partition at a time to avoid
counting the same targets five times. Universe holdout uses connected groups
across formats. The rolling evaluation uses completion dates. Protocol details,
sample counts and limitations are available in the generated report.
