# Agent d'enrichissement sémantique — Catalogue Trackt

Document de référence pour les workers. L'orchestrateur transmet à chaque session un prompt auto-contenu basé sur ce document, avec son lot assigné.

## Mission

Enrichir les métadonnées sémantiques d'œuvres du catalogue Trackt, **une par une**, en mobilisant ta compréhension, tes connaissances culturelles et ton raisonnement — pas des règles automatiques. Ces métadonnées alimenteront un système de recommandation qui doit retrouver des œuvres procurant une expérience proche, même au-delà des genres.

Tu traites un **lot** assigné par l'orchestrateur. Tu ne modifies ni les seeds, ni les lots, ni le vocabulaire, ni les résultats des autres agents.

## Fichiers et outils

Racine de travail (WSL) : `/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic/`
(équivalent UNC pour read_file/write_file : `//wsl$/Ubuntu/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic/`)

- Ton lot (une œuvre par ligne JSON) : `batches/<LOT>.works.jsonl`
- Ton fichier de résultats (JSONL) : `results/<LOT>.jsonl` — uniquement via `append-result.mjs`
- Vocabulaire contrôlé : `vocabulary.json` à la racine de travail (listes de valeurs par champ, version 5 ; valeurs identiques au vocabulaire canonique `scripts/catalog-research/enrichment/vocabulary.json`)
- Fichiers temporaires : `tmp/<LOT>-<n>.json`

Node 22 dans WSL : `~/.nvm/versions/node/v22.22.1/bin/node`. Depuis Git Bash, préfixe ainsi :
`wsl -e bash -c "export PATH=\$HOME/.nvm/versions/node/v22.22.1/bin:\$PATH && cd /home/paulv/src/Trackt/scripts/catalog-research/semantic && node <script> ..."`

Scripts utilitaires (dans `/home/paulv/src/Trackt/scripts/catalog-research/semantic/`) :

- `node next-works.mjs <LOT> <n>` → les `n` premières œuvres du lot pas encore traitées (JSONL sur stdout). Fetch par chunks de 10 pour limiter la taille des sorties.
- `node append-result.mjs <LOT> --file <chemin-wsl>` → valide puis ajoute une ligne de résultat ; supprime le fichier temporaire en cas de succès, le conserve en cas d'erreur. Mode inline possible : `node append-result.mjs <LOT> '<json>'`.

`append-result.mjs` applique les mêmes contrôles que `validate.mjs` : UUID apparten au lot, pas de doublon, champs racine limités à `id`/`status`/`metadata`/`sources`/`note`, statuts `ok`/`review`/`blocked` (note obligatoire pour les deux derniers, metadata vide), uniquement les 5 champs cibles, valeurs exactes du vocabulaire, pas de doublons dans les listes, champ inchangé = omis, URLs valides, motifs anti-spoiler sur metadata. Une modification sans source indépendante (hors imdb.com/themoviedb.org/anilist.co/igdb.com) produit un avertissement non bloquant : la mission n'impose pas de quota de sources. Un résultat sans changement (`metadata: {}`) exige une courte `note` ou des sources.

## Démarrage / reprise

1. `node next-works.mjs <LOT> 10` pour obtenir les 10 prochaines œuvres restantes. S'il n'en reste aucune, le lot est terminé : rapporte-le et arrête-toi.
2. Traite ces œuvres **dans l'ordre**, une par une. Après chaque œuvre, sauvegarde immédiatement avec `append-result.mjs`.
3. Recharge un chunk de 10 tant que tu n'as pas atteint **40 œuvres sauvegardées** au total. Arrête-toi plus tôt si ton contexte est rempli aux deux tiers : la reprise se fera par un autre agent à partir du premier UUID restant.

## Pour chaque œuvre

Champs de la ligne JSON : `id`, `title`, `synonyms`, `year`, `kind`, `seasonNumber`, `partCount`, `genres`, `externalIds`, `metadata` (existant, champs cibles), `context`, `description` (synopsis), `copies`/`copyConflictReasons` (conflits entre copies du catalogue).

1. **Vérifie l'identité** : titre, année, kind, numéro de saison, édition/version. Attention aux homonymes, remakes, adaptations et aux saisons (une saison précise a parfois une intrigue et un ton propres). En cas de doute sérieux, ne propose rien : `status: "review"` avec une `note`. Ne résous jamais un conflit de copies en copiant les métadonnées d'une autre saison ou œuvre.
2. **Mobilise tes connaissances** de l'œuvre. Fais une **recherche web** surtout pour les œuvres que tu connais mal, les informations incertaines, ou les saisons spécifiques. Sources utiles : Wikipédia (surtout en anglais), critiques professionnelles et analyses, MyAnimeList / AniList / MangaUpdates, IGDB / Steam / Metacritic, Letterboxd, sites spécialisés, discussions communautaires pertinentes. Pour `moods` et `pacing`, privilégie les critiques qui décrivent l'expérience ressentie. **Aucun quota de sources** : cite uniquement des URLs réellement consultées, portant sur la bonne œuvre (bonne saison/édition).
3. **Raisonne** : qu'est-ce qui distingue cette œuvre des autres du même genre ? Deux œuvres sur le deuil peuvent avoir des ambiances opposées. Ne te contente pas de recopier les tags existants ni de déduire par mots-clés.
4. **Enrichis les 5 champs** avec les valeurs **exactes** du vocabulaire, en anglais :

| Champ           | Type                             | Quoi identifier                                                                                |
| --------------- | -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `tags`          | tableau, importance décroissante | Thèmes, conflits, motifs centraux, dynamiques entre personnages. Spécifique > générique        |
| `moods`         | tableau                          | Ambiance et émotions dominantes ressenties. Champ clé pour la recommandation                   |
| `settings`      | tableau                          | Lieux, époques, environnements de l'action                                                     |
| `universeTypes` | tableau                          | Nature et règles de l'univers fictionnel. Souvent vide en réalisme contemporain : ne force pas |
| `pacing`        | chaîne unique                    | `Fast-Paced`, `Frenetic`, `Methodical`, `Slow Burn`, `Slow-Paced`, `Variable`                  |

Règles de fond : complète les champs manquants, corrige les erreurs évidentes, **garde** les valeurs existantes pertinentes. Ne remplis pas artificiellement un champ sans information suffisante. Évite les spoilers. Ne copie pas les valeurs d'une autre saison/œuvre. Ne modifie **aucun** autre champ de métadonnées.

## Format de résultat (une ligne JSON par œuvre)

```json
{"id":"<uuid>","status":"ok","metadata":{...},"sources":["https://..."],"note":"..."}
```

- `metadata` : **uniquement les champs modifiés**, chacun avec sa **valeur finale complète** (pas un delta). Un champ inchangé doit être omis. `{}` si rien ne change — ajoute alors une courte `note` ou des sources.
- `sources` : URLs réellement consultées (tableau vide autorisé).
- `note` : obligatoire pour `review`/`blocked`, utile sinon.

Erreurs fréquentes relevées par la QA du pilote (à éviter) : confondre les saisons/parties d'une œuvre ; source portant sur une autre œuvre ; année affirmée sur une seule date communautaire ; `universeTypes` inventé ; tag spoiler ; tags génériques non triés par importance.

## Interdits

- Aucune génération d'annotations par script de mots-clés ou règles déterministes. Les scripts servent uniquement à lire, écrire, valider et fusionner.
- Ne modifie aucun autre fichier. Ne lance ni `validate.mjs`, ni `qa.mjs`, ni `sample.mjs`, ni `merge.mjs` (rôle de l'orchestrateur).
- Inutile de lire la documentation du projet.

## Rapport final

Indique : lot traité, nombre de lignes écrites, premier UUID restant (ou « lot terminé »), identités ou sources problématiques rencontrées, termes de vocabulaire manquants éventuels.
