# Trackt catalog enrichment report

Generated: 2026-12-25T18:45:22.126Z
Scope: full catalog (actual seeds)
Inventory: 2026-12-25T17:25:07.009Z
Patch: `/home/paulv/src/Trackt/scripts/catalog-research/enrichment-patch.jsonl`
Patch SHA-256: `4d379303a491623e2e920a00e56ccb08e717fdd690a3da5a1d90a198beebaf25`; generated: 2026-12-25T18:33:45.243Z; merge report matches: true
Relations in patch: 16927; unique relations added: 1539; relation writes in last merge: 1544

## Summary

| Kind    | Works | Enriched | Statuses                                           | Avg tags before → after | Avg show tags before → after | Credits added | Recommendations added | Relations added | Invalid / missing |
| ------- | ----: | -------: | -------------------------------------------------- | ----------------------: | ---------------------------: | ------------: | --------------------: | --------------: | ----------------: |
| movie   | 32054 |    32050 | {"enriched":32050,"error":4}                       |             0.00 → 2.61 |                  0.00 → 0.00 |        644519 |                574217 |               0 |             0 / 0 |
| series  | 30775 |    30755 | {"enriched":30755,"error":18,"already_complete":2} |             0.00 → 0.00 |                  0.00 → 2.51 |        586856 |                554865 |               0 |             0 / 0 |
| anime   | 18162 |    18157 | {"enriched":18157,"error":5}                       |             6.02 → 4.37 |                  0.00 → 0.00 |         85505 |                 29828 |               9 |             0 / 0 |
| manga   | 12346 |    12346 | {"enriched":12346}                                 |             6.70 → 4.45 |                  0.00 → 0.00 |            20 |                 18239 |               3 |             0 / 0 |
| webtoon |  2865 |     2865 | {"enriched":2865}                                  |             6.65 → 3.67 |                  0.00 → 0.00 |            10 |                  4471 |               5 |             0 / 0 |
| game    | 12090 |    12090 | {"enriched":12090}                                 |             0.00 → 0.55 |                  0.00 → 0.00 |         31996 |                 83366 |            1526 |             0 / 0 |

## movie

- Provider failures: 4 (explicitly allowed and documented)
- Unknown recommendation targets: 0
- Recommendation/relation overlaps: 0

### Field coverage

| Field                  |        Before |         After |
| ---------------------- | ------------: | ------------: |
| `tags`                 |        0 (0%) | 23564 (73.5%) |
| `moods`                |        0 (0%) |  7090 (22.1%) |
| `settings`             |        0 (0%) | 12122 (37.8%) |
| `universeTypes`        |        0 (0%) |   2974 (9.3%) |
| `demographics`         |        0 (0%) |    100 (0.3%) |
| `audiences`            |        0 (0%) | 14070 (43.9%) |
| `publicationFormats`   |        0 (0%) |   1312 (4.1%) |
| `productionTechniques` |        0 (0%) |   2198 (6.9%) |
| `characterProfile`     |        0 (0%) |    368 (1.1%) |
| `contentWarnings`      |        0 (0%) |   2984 (9.3%) |
| `directors`            | 32005 (99.8%) | 32005 (99.8%) |
| `writers`              | 30853 (96.3%) | 30864 (96.3%) |
| `studios`              |        0 (0%) | 31493 (98.2%) |
| `composers`            |        0 (0%) | 27796 (86.7%) |
| `originCountry`        | 31918 (99.6%) | 32013 (99.9%) |
| `spokenLanguages`      | 31862 (99.4%) | 31961 (99.7%) |
| `recommendations`      |        0 (0%) |  32041 (100%) |
| `credits`              |        0 (0%) |  32040 (100%) |
| `contentRatings`       |        0 (0%) | 29779 (92.9%) |
| `pacing`               |        0 (0%) |     77 (0.2%) |
| `originalLanguage`     |  32054 (100%) |  32054 (100%) |
| `runtime`              | 31909 (99.5%) | 31918 (99.6%) |
| `releaseDate`          |  32054 (100%) |  32054 (100%) |
| `source`               |        0 (0%) |    5113 (16%) |
| `format`               |  32054 (100%) |  32054 (100%) |
| `collection`           |        0 (0%) |    5783 (18%) |
| `providerScore`        |  32054 (100%) |  32054 (100%) |
| `ratingCount`          |  32054 (100%) |  32054 (100%) |
| `tagline`              | 21101 (65.8%) | 21101 (65.8%) |

### Sources

- api.themoviedb.org: 32050

### Top unmapped terms (local review queue)

- remake: 549
- prequel: 110
- spin off: 94
- exploitation: 79
- waitress: 77
- reboot: 77
- based on toy: 75
- based on short film: 67
- theft: 65
- training: 65
- struggle for survival: 65
- swimming pool: 65
- prison escape: 64
- wizard: 64
- based on real person: 64
- biting: 64
- sniper: 64
- brothel: 64
- art: 64
- decapitation: 64

## series

- Provider failures: 18 (explicitly allowed and documented)
- Unknown recommendation targets: 0
- Recommendation/relation overlaps: 0

### Field coverage

| Field                    |        Before |         After |
| ------------------------ | ------------: | ------------: |
| `showTags`               |        0 (0%) | 23099 (75.1%) |
| `showMoods`              |        0 (0%) |  9057 (29.4%) |
| `showSettings`           |        0 (0%) |  9820 (31.9%) |
| `showUniverseTypes`      |        0 (0%) |   2328 (7.6%) |
| `showPublicationFormats` |        0 (0%) |     1526 (5%) |
| `directors`              |        0 (0%) | 18995 (61.7%) |
| `writers`                |        0 (0%) | 17340 (56.3%) |
| `creators`               | 23455 (76.2%) | 23598 (76.7%) |
| `studios`                |        0 (0%) | 28522 (92.7%) |
| `composers`              |        0 (0%) |  8143 (26.5%) |
| `networks`               | 30652 (99.6%) | 30654 (99.6%) |
| `originCountry`          | 30754 (99.9%) | 30754 (99.9%) |
| `spokenLanguages`        | 30717 (99.8%) | 30720 (99.8%) |
| `showRecommendations`    |        0 (0%) | 30611 (99.5%) |
| `credits`                |        0 (0%) | 30036 (97.6%) |
| `showPacing`             |        0 (0%) |     77 (0.3%) |
| `originalLanguage`       |  30775 (100%) |  30775 (100%) |
| `episodeRuntime`         | 22040 (71.6%) | 22071 (71.7%) |
| `airDate`                |  30775 (100%) |  30775 (100%) |
| `source`                 |        0 (0%) |  3258 (10.6%) |
| `format`                 |  30775 (100%) |  30775 (100%) |
| `providerScore`          |  30775 (100%) |  30775 (100%) |
| `ratingCount`            |  30775 (100%) |  30775 (100%) |
| `tagline`                | 10696 (34.8%) | 10696 (34.8%) |
| `totalSeasons`           |  30775 (100%) |  30775 (100%) |
| `totalEpisodes`          |  30775 (100%) |  30775 (100%) |
| `seriesType`             |  30775 (100%) |  30775 (100%) |
| `seasonName`             |  30775 (100%) |  30775 (100%) |

### Sources

- api.themoviedb.org: 61514

### Top unmapped terms (local review queue)

- spin off: 775
- cooking: 352
- panel show: 308
- house: 304
- cooking competition: 276
- remake: 239
- competitive: 217
- dating show: 203
- current affairs: 203
- sports entertainment: 185
- awards show: 183
- young adult: 179
- voting: 176
- british pub: 174
- business: 168
- news: 168
- music competition: 163
- magazine show: 163
- quiz: 163
- cosy crime: 162

## anime

- Provider failures: 5 (explicitly allowed and documented)
- Unknown recommendation targets: 102
- Recommendation/relation overlaps: 201

### Field coverage

| Field                  |        Before |         After |
| ---------------------- | ------------: | ------------: |
| `tags`                 | 15231 (83.9%) | 13759 (75.8%) |
| `moods`                |        0 (0%) |    3093 (17%) |
| `settings`             |        0 (0%) |  6880 (37.9%) |
| `universeTypes`        |        0 (0%) |  3148 (17.3%) |
| `demographics`         |        0 (0%) |  5610 (30.9%) |
| `publicationFormats`   |        0 (0%) |     28 (0.2%) |
| `productionTechniques` |        0 (0%) |  3645 (20.1%) |
| `characterProfile`     |        0 (0%) |  9031 (49.7%) |
| `contentWarnings`      |        0 (0%) |  2215 (12.2%) |
| `directors`            |        0 (0%) | 11997 (66.1%) |
| `writers`              |        0 (0%) |    8363 (46%) |
| `creators`             |        0 (0%) |  9843 (54.2%) |
| `studios`              | 12120 (66.7%) | 12136 (66.8%) |
| `composers`            |        0 (0%) |  8080 (44.5%) |
| `originCountry`        |        0 (0%) |  18157 (100%) |
| `recommendations`      | 10698 (58.9%) | 10726 (59.1%) |
| `credits`              | 15182 (83.6%) | 15737 (86.6%) |
| `duration`             | 17312 (95.3%) | 17320 (95.4%) |
| `startDate`            | 17788 (97.9%) |   17802 (98%) |
| `endDate`              | 17316 (95.3%) | 17361 (95.6%) |
| `source`               | 16203 (89.2%) | 16209 (89.2%) |
| `country`              | 18151 (99.9%) |  18157 (100%) |
| `format`               |  18162 (100%) |  18162 (100%) |
| `providerScore`        |   13803 (76%) |   13803 (76%) |
| `providerPopularity`   | 18151 (99.9%) | 18151 (99.9%) |

### Sources

- graphql.anilist.co: 18157

## manga

- Provider failures: 0 (explicitly allowed and documented)
- Unknown recommendation targets: 10889
- Recommendation/relation overlaps: 81

### Field coverage

| Field                  |        Before |         After |
| ---------------------- | ------------: | ------------: |
| `tags`                 | 12189 (98.7%) | 11738 (95.1%) |
| `moods`                |        0 (0%) |  1762 (14.3%) |
| `settings`             |        0 (0%) |  6306 (51.1%) |
| `universeTypes`        |        0 (0%) |  2233 (18.1%) |
| `demographics`         |        0 (0%) |  8956 (72.5%) |
| `publicationFormats`   |        0 (0%) |    529 (4.3%) |
| `productionTechniques` |        0 (0%) |     56 (0.5%) |
| `characterProfile`     |        0 (0%) |  8963 (72.6%) |
| `contentWarnings`      |        0 (0%) |  2426 (19.7%) |
| `creators`             |        0 (0%) |  2417 (19.6%) |
| `authors`              |        0 (0%) | 12333 (99.9%) |
| `originCountry`        |        0 (0%) |  12346 (100%) |
| `recommendations`      | 10684 (86.5%) | 10695 (86.6%) |
| `credits`              | 12332 (99.9%) | 12333 (99.9%) |
| `volumes`              |  9150 (74.1%) |  9170 (74.3%) |
| `startDate`            |  12345 (100%) |  12345 (100%) |
| `endDate`              |  9559 (77.4%) |  9580 (77.6%) |
| `source`               | 11424 (92.5%) | 11428 (92.6%) |
| `country`              |  12345 (100%) |  12346 (100%) |
| `format`               |  12346 (100%) |  12346 (100%) |
| `providerScore`        | 11945 (96.8%) | 11945 (96.8%) |
| `providerPopularity`   |  12345 (100%) |  12345 (100%) |

### Sources

- graphql.anilist.co: 12346

## webtoon

- Provider failures: 0 (explicitly allowed and documented)
- Unknown recommendation targets: 3464
- Recommendation/relation overlaps: 14

### Field coverage

| Field                  |       Before |        After |
| ---------------------- | -----------: | -----------: |
| `tags`                 | 2860 (99.8%) | 2523 (88.1%) |
| `moods`                |       0 (0%) |   127 (4.4%) |
| `settings`             |       0 (0%) |    917 (32%) |
| `universeTypes`        |       0 (0%) |  653 (22.8%) |
| `demographics`         |       0 (0%) |    10 (0.3%) |
| `publicationFormats`   |       0 (0%) |   2779 (97%) |
| `productionTechniques` |       0 (0%) |     9 (0.3%) |
| `characterProfile`     |       0 (0%) | 2452 (85.6%) |
| `contentWarnings`      |       0 (0%) |   175 (6.1%) |
| `creators`             |       0 (0%) | 1709 (59.7%) |
| `authors`              |       0 (0%) |  2864 (100%) |
| `originCountry`        |       0 (0%) |  2865 (100%) |
| `recommendations`      | 2630 (91.8%) | 2633 (91.9%) |
| `credits`              |  2864 (100%) |  2864 (100%) |
| `volumes`              |   219 (7.6%) |   220 (7.7%) |
| `startDate`            |  2865 (100%) |  2865 (100%) |
| `endDate`              | 1836 (64.1%) | 1844 (64.4%) |
| `source`               | 2844 (99.3%) | 2844 (99.3%) |
| `country`              |  2865 (100%) |  2865 (100%) |
| `format`               |  2865 (100%) |  2865 (100%) |
| `providerScore`        | 2806 (97.9%) | 2806 (97.9%) |
| `providerPopularity`   |  2865 (100%) |  2865 (100%) |

### Sources

- graphql.anilist.co: 2865

## game

- Provider failures: 0 (explicitly allowed and documented)
- Unknown recommendation targets: 0
- Recommendation/relation overlaps: 368

### Field coverage

| Field                  |       Before |         After |
| ---------------------- | -----------: | ------------: |
| `tags`                 |       0 (0%) |  5602 (46.3%) |
| `moods`                |       0 (0%) |  2392 (19.8%) |
| `settings`             |       0 (0%) |    995 (8.2%) |
| `universeTypes`        |       0 (0%) |  6419 (53.1%) |
| `demographics`         |       0 (0%) |    525 (4.3%) |
| `audiences`            |       0 (0%) |     56 (0.5%) |
| `gameplayMechanics`    |       0 (0%) | 12055 (99.7%) |
| `gameModes`            |       0 (0%) |   11969 (99%) |
| `cameraPerspectives`   |       0 (0%) | 11531 (95.4%) |
| `worldStructures`      |       0 (0%) |  2200 (18.2%) |
| `productionTechniques` |       0 (0%) |  4290 (35.5%) |
| `characterProfile`     |       0 (0%) |    2413 (20%) |
| `contentWarnings`      |       0 (0%) |  2908 (24.1%) |
| `developers`           |       0 (0%) | 11934 (98.7%) |
| `publishers`           |       0 (0%) | 11842 (97.9%) |
| `recommendations`      |       0 (0%) | 11803 (97.6%) |
| `credits`              |       0 (0%) | 12032 (99.5%) |
| `releaseDate`          |       0 (0%) | 12079 (99.9%) |
| `source`               |       0 (0%) |      726 (6%) |
| `format`               | 12090 (100%) |  12090 (100%) |
| `igdbUrl`              | 12090 (100%) |  12090 (100%) |
| `franchise`            |       0 (0%) |  5047 (41.7%) |
| `providerScore`        | 12090 (100%) |  12090 (100%) |
| `ratingCount`          | 12090 (100%) |  12090 (100%) |
| `platforms`            | 12090 (100%) |  12090 (100%) |
| `igdbStatus`           | 5228 (43.2%) |  5228 (43.2%) |
| `igdbType`             | 12090 (100%) |  12090 (100%) |
| `parentTitle`          | 1995 (16.5%) |  1995 (16.5%) |
| `editionTitle`         |   172 (1.4%) |    172 (1.4%) |

### Sources

- mcp.igdb.com: 12090

### Top unmapped terms (local review queue)

- game reference: 243
- pop culture reference: 232
- zombies: 207
- futuristic: 206
- trilogy: 197
- skeletons: 191
- wizards: 186
- spider: 176
- world war ii - ww2: 175
- over the shoulder: 171
- based on - tv show: 170
- been here before: 169
- bats: 167
- controller support: 156
- dark humor: 155
- controversy: 153
- comic book: 149
- camera: 148
- rat: 145
- difficult: 138

## Conflicts and failures

See `scripts/catalog-research/enrichment-failures.md` for work-level provider failures and partial results.

```json
{
  "blocking": [],
  "metadata": 0,
  "copy": 0,
  "list": 0,
  "relations": 0,
  "providerFailures": 27,
  "allowErrors": true
}
```

## Reproduce and resume

```sh
node scripts/catalog-research/enrichment/inventory.mjs
node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind series --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon --pilot
node scripts/catalog-research/enrichment/collect.mjs --worker --kind game --pilot
node scripts/catalog-research/enrichment/validate.mjs --pilots
node scripts/catalog-research/enrichment/qa.mjs --pilots --sample 20
# Full workers (one per kind; provider rate limits are shared)
node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie
node scripts/catalog-research/enrichment/collect.mjs --worker --kind series
node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime
node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga
node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon
node scripts/catalog-research/enrichment/collect.mjs --worker --kind game
node scripts/catalog-research/enrichment/status.mjs
node scripts/catalog-research/enrichment/vocabulary-candidates.mjs
node scripts/catalog-research/enrichment/build-vocabulary.mjs
# Reprocess every kind with --reprocess after reviewing the vocabulary.
node scripts/catalog-research/enrichment/collect.mjs --worker --kind movie --reprocess --concurrency 16
node scripts/catalog-research/enrichment/collect.mjs --worker --kind series --reprocess --concurrency 16
node scripts/catalog-research/enrichment/collect.mjs --worker --kind anime --reprocess
node scripts/catalog-research/enrichment/collect.mjs --worker --kind manga --reprocess
node scripts/catalog-research/enrichment/collect.mjs --worker --kind webtoon --reprocess
node scripts/catalog-research/enrichment/collect.mjs --worker --kind game --reprocess
node scripts/catalog-research/enrichment/validate.mjs
node scripts/catalog-research/enrichment/qa.mjs --sample 10 --seed 42
node scripts/catalog-research/enrichment/failures.mjs
node scripts/catalog-research/enrichment/merge.mjs
# Without provider failures:
node scripts/catalog-research/enrichment/merge.mjs --apply
node scripts/catalog-research/enrichment/merge.mjs
# After reviewing enrichment-failures.md, use --allow-errors on validate and every merge instead.
node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds
node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds --apply
node scripts/catalog-research/enrichment/apply-patch.mjs --seeds /path/to/rebuilt-seeds
node scripts/catalog-research/enrichment/report.mjs --actual
```

Replay is fail-closed: a missing row or conflict requires restoring the inventory rows or recollecting and regenerating the patch, never bypassing the manifest or conflict guards. `report.mjs` verifies the patch SHA-256, manifest, inventory freshness and merge-report patch hash.

After central publication with `pnpm --filter @trackt/catalog db:seed:all`, existing local materializations refresh through `syncFromCatalog` on media views (six-hour per-process TTL; a restart clears it). No remote instance is contacted by these scripts.
