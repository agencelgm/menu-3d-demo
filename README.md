# Menu 3D : démo de réalité augmentée

Démonstration LGM : un plat (modèle d'essai libre de droits, Khronos Avocado, CC0) qui se pose sur la table à taille réelle grâce à la caméra du téléphone. Affichage avec model-viewer de Google (Apache-2.0).

## Portail du restaurant (version automatique)

- `portail.html` : le restaurant prend 4 à 6 photos au téléphone ; la page les envoie à TRELLIS (Hugging Face), allège le fichier 3D, le met à la bonne taille et l'enregistre.
- `menu.html?r=<id du restaurant>` : le menu des clients (lien à mettre dans le QR code des tables).
- `store.js` : enregistrement en ligne par le programme Cloudflare si `config.js` donne son adresse, sinon sur le téléphone.
- `cloudflare/worker.js` : le programme Cloudflare (comptes, plats, fichiers, relais vers TRELLIS avec le jeton caché). Voir `cloudflare/README.md`.
