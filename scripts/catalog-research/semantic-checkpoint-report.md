# Enrichissement sémantique — checkpoint bloqué avant fusion

## Verdict

**Aucune fusion n’a été effectuée.** Les cinq seeds, la base de données et le moteur de recommandation sont inchangés par cette passe.

- Catalogue dédupliqué : **108 292 UUID**, **364 lots** de 300 maximum.
- Checkpoint exécuté : **120 œuvres** (20 par kind), soit les 20 premières fiches de six lots ; ces lots ne sont pas terminés (20/300).
- Validation structurelle : **120 lignes valides**, 111 `ok`, 9 `review`, 0 `blocked`, 0 doublon, 0 terme hors vocabulaire.
- QA indépendante : **18 échantillons**, **7 approved / 5 rejected / 6 review**. Aucun lot n’est validé pour fusion.
- Débit mesuré sur une minute : **12 fiches/minute avec 6 workers**. À titre de projection arithmétique seulement, ce débit donnerait environ **6,3 jours continus** pour 108 292 fiches, hors QA, reprises et blocages. Ce n’est pas une estimation de calendrier garantie.

Les valeurs « après » ci-dessous sont des **propositions non fusionnées**, y compris pour les échantillons rejetés. La couverture réellement appliquée reste celle d’avant.

## Couverture du checkpoint, avant → proposition après

Chaque ligne porte sur 20 œuvres. Les comptes et les modifications par champ sont aussi dans [semantic-checkpoint-coverage.json](semantic-checkpoint-coverage.json).

| Kind    |  `tags` | `moods` | `settings` | `universeTypes` | `pacing` |
| ------- | ------: | ------: | ---------: | --------------: | -------: |
| movie   | 20 → 20 |   6 → 6 |    15 → 15 |         12 → 12 |    1 → 1 |
| series  | 20 → 20 |  9 → 20 |    20 → 20 |          5 → 13 |   0 → 20 |
| anime   | 20 → 20 | 14 → 16 |    15 → 17 |           8 → 8 |    0 → 0 |
| manga   | 20 → 20 |  8 → 15 |    11 → 18 |          2 → 10 |    0 → 4 |
| webtoon | 20 → 20 |  7 → 19 |    19 → 20 |          7 → 12 |    0 → 2 |
| game    |  7 → 20 |  8 → 14 |     0 → 16 |         11 → 14 |    0 → 8 |

Champs modifiés par les workers, sans présumer de leur validité :

| Kind    | tags | moods | settings | universeTypes | pacing |
| ------- | ---: | ----: | -------: | ------------: | -----: |
| movie   |    2 |     0 |        0 |             0 |      0 |
| series  |   20 |    18 |       17 |            13 |     20 |
| anime   |    1 |     3 |        4 |             1 |      0 |
| manga   |   18 |    12 |       17 |            10 |      4 |
| webtoon |   19 |    14 |        6 |             9 |      2 |
| game    |   19 |    12 |       16 |             5 |      8 |

## Résultat de la QA indépendante

| Lot échantillonné | approved | rejected | review |
| ----------------- | -------: | -------: | -----: |
| movie-0001        |        1 |        0 |      2 |
| series-0001       |        2 |        1 |      0 |
| anime-0001        |        1 |        0 |      2 |
| manga-0001        |        1 |        2 |      0 |
| webtoon-0001      |        1 |        0 |      2 |
| game-0001         |        1 |        2 |      0 |
| **Total**         |    **7** |    **5** |  **6** |

### Problèmes bloquants observés

- **Money Heist S2** (`e9fac0ee-90c5-52ff-9a18-7e7d0babf58e`) : source portant sur une autre partie, saison et nombre d’épisodes incohérents, ambiance et rythme contredits.
- **20th Century Boys** (`4182b2fb-b987-5cfc-b67b-d6593a125f00`) : `Augmented Reality` non sourcé alors que la source décrit de la réalité virtuelle.
- **Solo Leveling** (`61e5ad93-ca50-5b9b-8dde-93a502474a27`) : `Post-Apocalyptic` douteux et `Marriage` identifié comme un spoiler par le relecteur.
- **Pokémon Infinite Fusion** (`d247aee7-aac9-5e2a-b69b-1af124adf3f0`) : année 2026 affirmée malgré un historique public antérieur ; une date IGDB utilisateur ne suffit pas.
- **Batman: Arkham Collection** (`f57fc87c-9236-5276-b244-1e2012d51c5d`) : année erronée et source Wikipedia portant sur Arkham Asylum, une autre œuvre.
- **The Dark Knight** (`f067c50c-2280-50bd-91a6-c2219a6ba88a`) : ordre de pertinence non respecté, tags génériques ou non étayés.
- **Heaven Official’s Blessing** (`917fe599-6018-5679-ae28-0eeeb4f40188`) : `Historical`/`Wuxia` impropres selon la QA, kind et statut à arbitrer.

### Exemples approuvés par la QA, toujours non fusionnés

- **Monster** (`ebd89bbc-f7f5-5d03-8f25-5d0fab2fc2a4`) : ajout sourcé de `Germany` et `Suspenseful`.
- **Stranger Things S2** (`fe7c2730-1474-50ea-9e98-a7393e0e90a8`) : identité de saison et valeurs validées.
- **ReLIFE** (`b974180a-9bfb-591f-9fe7-cd541058aa55`) : format webtoon, tags et ajouts validés.
- **One Piece Party** (`7208e14e-1089-5a08-8cf4-a85b87caea52`) : identité du spin-off et métadonnées validées.
- **Zelda: Breath of the Wild — Switch 2 Edition** (`3f31eb22-93d4-5193-a6af-80bc2846b10e`) : édition et année validées.

## Fiches à revoir

[semantic-review.jsonl](semantic-review.jsonl) contient **2 084 UUID dédupliqués**, avec raisons, notes et sources séparées :

- 1 659 conflits d’identité entre copies ;
- 509 conflits de valeurs entre copies ;
- 9 `review` des workers ;
- 6 `review` QA ;
- 5 `rejected` QA.

Les catégories se chevauchent. Les conflits de copies ne doivent jamais être résolus en copiant automatiquement les métadonnées d’une saison ou d’un kind vers un autre.

## Artifacts

- [Couverture et métriques du checkpoint](semantic-checkpoint-coverage.json)
- [Validation structurelle complète](semantic-checkpoint-validation.json)
- [Verdicts QA et notes](semantic-checkpoint-qa.json)
- [Liste de revue JSONL](semantic-review.jsonl)
- Scripts et consignes : [semantic/](semantic/)

## Commandes de reproduction

```sh
node scripts/catalog-research/semantic/status.mjs
node scripts/catalog-research/semantic/validate.mjs --allow-partial \
  --report apps/catalog/seed/enrichment/semantic/reports/validation-checkpoint-120.json
node scripts/catalog-research/semantic/sample.mjs --per-batch 3 --seed 42
node scripts/catalog-research/semantic/qa.mjs --allow-partial \
  --report apps/catalog/seed/enrichment/semantic/reports/qa-checkpoint-120.json
node --test scripts/catalog-research/test/semantic.test.ts
```

Le test de bout en bout sur fixture temporaire passe : déduplication, validation, QA, dry-run, application limitée aux cinq champs et seconde application idempotente. Il ne touche pas aux vrais seeds.

## Condition de reprise recommandée

Mettre ce checkpoint en quarantaine et refaire un petit pilote avec un protocole plus strict : preuve explicite d’identité/année/saison, au moins deux sources éditoriales indépendantes pour toute modification, critique requise pour `moods`/`pacing`, refus d’une date communautaire isolée comme preuve, revue anti-spoiler et QA indépendante avant toute extension. Tant que ces conditions ne sont pas remplies, `merge.mjs --apply` doit rester bloqué.
