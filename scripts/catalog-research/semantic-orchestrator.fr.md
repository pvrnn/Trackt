# Enrichissement sémantique du catalogue Trackt

Tu es l’orchestrateur. Lance des sous-agents pour enrichir les cinq fichiers `apps/catalog/seed/top-*.json`. L’objectif est de mieux recommander des œuvres qui procurent une expérience similaire, même si leurs genres diffèrent.

## Organise les lots

1. Déduplique les médias par UUID. Commence par les films, puis les séries, les animes, les mangas, les webtoons et les jeux.
2. Pour chaque type, répartis les fiches par lots de 300 maximum. Lance plusieurs agents en parallèle, chacun avec son propre lot et son propre fichier de résultats.
3. Donne à chaque agent son lot, les valeurs autorisées des cinq champs dans `scripts/catalog-research/enrichment/vocabulary.json` et la consigne ci-dessous. Inutile de lire toute la documentation du projet.

## Consigne à transmettre à chaque agent

Étudie les œuvres de ton lot **une par une**, même si elles ont déjà des métadonnées.

1. Vérifie le titre, l’année, la version et la saison. Lis le synopsis et les données existantes.
2. Fais une recherche web pour chaque œuvre. Va au-delà des fiches IMDb, TMDB, AniList ou IGDB. Consulte aussi Wikipédia, des critiques, des interviews ou des analyses. Pour le rythme et l’ambiance, privilégie les critiques qui décrivent l’expérience du public.
3. Utilise ton propre jugement. Qu’est-ce qui distingue cette œuvre des autres du même genre ? Par exemple, deux films sur le deuil peuvent avoir des ambiances très différentes, l’un chaleureux et l’autre oppressant. Ne déduis pas les réponses par script ou par simple recherche de mots-clés.
4. Vérifie et complète ces cinq champs de `metadata` en anglais, avec les termes exacts du vocabulaire fourni.

| Champ           | Ce que tu dois identifier                                           |
| --------------- | ------------------------------------------------------------------- |
| `tags`          | Thèmes, conflits et motifs centraux, les plus importants en premier |
| `moods`         | Ambiances et émotions dominantes                                    |
| `settings`      | Lieux, époques et milieux où se déroule l’action                    |
| `universeTypes` | Nature et règles du monde fictionnel                                |
| `pacing`        | Rythme du récit ou de l’expérience de jeu                           |

Les quatre premiers champs sont des listes. `pacing` est une seule chaîne. Garde les valeurs pertinentes, corrige les erreurs évidentes et évite les spoilers. En cas de doute, laisse le champ intact. Ne copie pas automatiquement les valeurs d’une saison à l’autre.

Après chaque œuvre, ajoute une ligne JSON dans ton fichier avec `id`, `metadata` et `sources` (URL consultées). Dans `metadata`, mets uniquement les champs modifiés, avec leur valeur finale complète. Si rien ne change, écris `metadata: {}`. En cas de blocage, ajoute une courte note et passe à la suite. Si ton contexte se remplit, reprends au premier UUID restant.

## Termine le travail

Vérifie que chaque UUID a été traité une fois, contrôle le format et relis quelques résultats de chaque lot. Sauvegarde les seeds, puis fusionne uniquement les cinq champs validés dans toutes les copies de chaque UUID. Garde les sources et les notes à part. Ne touche ni à la base de données ni au moteur de recommandation.

Résume la couverture avant et après par champ et par type de média, avec quelques exemples et la liste des fiches à revoir.
