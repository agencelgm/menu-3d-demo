# Programme Cloudflare du menu 3D

Un seul fichier : `worker.js`. Gratuit (Workers + base D1). Les tables se créent toutes seules.

Mise en place (tableau de bord Cloudflare) :
1. Workers & Pages → Create → Worker « menu3d » → Deploy, puis Edit code : coller `worker.js` → Deploy.
2. Storage & Databases → D1 → Create database « menu3d ».
3. Worker menu3d → Settings → Bindings → Add → D1 database : nom de variable `DB`, base `menu3d`.
4. Worker menu3d → Settings → Variables and Secrets → Add → type Secret, nom `HF_TOKEN`, valeur = jeton Hugging Face (à coller par le propriétaire du compte).
5. Mettre l'adresse du Worker (https://menu3d.<sous-domaine>.workers.dev) dans `config.js` → `API`.

Le premier compte créé dans le portail devient le compte LGM (administrateur) ; les suivants ont besoin d'un code d'invitation créé dans le portail.
