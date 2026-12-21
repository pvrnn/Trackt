# Pip · Trackt

![Pip dans le ciel étoilé de Trackt](./Pip.gif)

[Modèle 3D](./Pip.glb) · [Démo interactive](./Pip.html) · [Vidéo](./Pip.mp4) · [Sources](./source/)

[Avatar Discord](./Pip-dark.png) · [Version jour](./Pip-day.png) · [Fond transparent](./Pip-alpha.png) · [Bannière originale](./Banner-original.png)

## Démo hors ligne

Sur GitHub, télécharger le fichier `Pip.html` avec « Download raw file », puis l’ouvrir dans un navigateur récent avec WebGL 2. Tout est intégré et fonctionne hors ligne. Glisser pour tourner, double-cliquer pour recentrer. Les flèches et Entrée fonctionnent aussi lorsque le canevas a le focus. Le soleil change le décor. La pause permet de comparer des poses fixes.

Pip.glb contient le personnage, ses matériaux et quatre boucles d’animation. Les lumières de studio, le ciel et les particules d’ambiance sont séparés dans la démo. Pour retrouver les reflets dans un autre moteur, utiliser un environnement lumineux et des lumières latérales.

| Animation | Durée | Utilisation possible |
| --- | --- | --- |
| Idle | 5 s | Attente et clignements |
| Listen | 3 s | Saisie d’une demande |
| Think | 3 s | Recherche en cours |
| Found | 3 s | Affichage des résultats |

Les nœuds Head, Gaze, Eye_L, Eye_R et Spark permettent un contrôle indépendant. Les deux maillages Lens_0 et Lens_1 ont une cible de morphing Smile. Les animations modifient ces propriétés. Appliquer le suivi du pointeur après la mise à jour du mixeur.

## Réutilisation avec Three.js

Dans source, lancer npm install puis npm run build pour reconstruire le HTML avec Node 22 ou plus récent. La scène utilise Three.js 0.187.0. Le fichier pip.js fournit createPip() qui retourne root, clips, head, face et eyes. La fonction exportPip() de export.js renvoie le GLB en mémoire dans un navigateur. Les décors horizon.webp et stardust.svg viennent du projet Trackt.

Pour charger le fichier GLB au lieu de générer le modèle, utiliser GLTFLoader, ajouter gltf.scene à la scène et lire les clips avec un AnimationMixer. Prévoir un fondu de 0,26 seconde entre les expressions. Les noms des clips respectent la casse.

Les images carrées sont en 1024 × 1024. Pip-alpha.png a un fond transparent. Banner-original.png est la bannière pixel art inchangée. Aucun appel réseau ni moteur de recommandation dans la démo.
