# Catalog latency after semantic enrichment

The local benchmark on 2026-12-29 found that hybrid recommendations were slower in 95 of 96 paired requests. First visits to media details were slower in all 24 pairs. Repeat visits and search showed no consistent slowdown.

| Request | Pairs | Median before → after | p95 before → after |
| --- | ---: | ---: | ---: |
| `/v1/catalog/recommendations?mode=hybrid` | 96 | 32.6 → 46.7 ms | 48.9 → 67.4 ms |
| Same endpoint, four concurrent requests | 48 | 35.7 → 49.1 ms | 64.7 → 68.7 ms |
| `/v1/catalog/recommendations?mode=provider` | 48 | 5.2 → 5.3 ms | 7.5 → 7.4 ms |
| `/api/v1/media/:id`, first visit | 24 | 57.8 → 71.0 ms | 92.9 → 121.3 ms |
| Same title, immediate repeat | 24 | 15.5 → 14.2 ms | 20.5 → 22.4 ms |
| `/api/v1/search?view=card` | 24 | 26.0 → 25.6 ms | 283.3 → 282.9 ms |

## Where to start

Profile the shortlist in [`similarWorks`](../../apps/catalog/src/routes/v1/recommendations.ts). For *Interstellar*, PostgreSQL evaluated 19,496 candidates before enrichment and 21,398 afterward to select 150. Across five `EXPLAIN (ANALYZE, BUFFERS)` runs per dataset, median time in that stage rose from 41.9 to 75.2 ms. Check whether reducing the number of array comparisons helps across other titles. These instrumented timings are separate from HTTP latency.

## Retest a proposed change

1. Hold the enriched dataset fixed and compare the current query with the proposed query. Use identical IDs across all six media kinds. The [recommendation comparison script](../../scripts/catalog-research/compare-recommendations.mjs) provides example IDs.
2. Alternate request order, exclude warm-ups and record median and p95. Measure first visits separately from immediate repeats. Repeat with four concurrent requests.
3. Compare the top six suggestions for relevance, coverage, duplicate titles and season order. Test authenticated picks separately.

The original comparison held code and schema fixed and loaded 108,292 works into each of two fresh PostgreSQL 16 databases. It used the pre-merge backup and the enriched seeds. The 1,248 measured requests ran over loopback with warm services and in-process caches. The test excluded Redis, authenticated users and browser rendering. The full local report and raw timings are in the gitignored `apps/catalog/seed/enrichment/semantic/reports/` directory as `endpoint-benchmark.md` and `endpoint-timings.csv`.
