# Hush — sauvegarde liée au compte Discord

_05/12/2026 — design court, validé par Locks avant le code._

## Pourquoi
Quand quelqu'un change de PC (ou réinstalle Hush) et se connecte avec son Discord, il doit retrouver tout ce qu'il
avait : réglages, préréglages, profils, favoris, historique, statistiques des salons, notes. Il ne doit rien perdre.

## Objectifs / hors sujet
- **Objectif** : sauvegarde automatique sur le serveur du bot, rangée par identifiant Discord, restaurée à la connexion.
- **Hors sujet** : synchro en continu entre deux appareils utilisés en même temps (Locks : « changement de PC »).
- **Déjà lié au compte, rien à faire** : amis (`friends.json`) et serveurs/vocaux (ce que voit le bot).
- **À éviter absolument** : qu'un PC neuf, avec ses réglages par défaut, écrase la sauvegarde avant d'avoir proposé
  de la récupérer ; qu'un jeton ou un secret parte sur le serveur.

## Approches (choix de Locks : A)
- **A. Serveur du bot** (retenue) : réutilise la connexion et le serveur existants, rien à payer. Limite : stockée là où
  tourne le bot (PC portable aujourd'hui, VPS plus tard) ; indisponible s'il est éteint (Hush lié au bot aussi).
- B. Supabase : survit à la perte du PC, mais un service de plus, données mêlées au projet Phantom, quota images.
- C. Fichier à exporter/importer : simple mais il faut y penser avant ; ne répond pas à « je me connecte et je retrouve tout ».

## Le design
**Ce qui est sauvegardé** (un seul paquet JSON, `v: 1`) :
- `settings` : l'objet `S` de `renderer/app.js` (clé localStorage `vocal-studio`), images comprises ;
- `profiles` : la clé `hush-profiles` ;
- `lang` : la clé `hush-lang`.
- Retirés avant l'envoi (propres à l'appareil) : `camDevice`, `ov.screen`, `demo`, `tab`. Le reste de `config.json`
  (jetons, Client Secret, Spotify, chemins) ne fait jamais partie du paquet.

**Serveur du bot** (`vocal-studio-bot/src/index.js`, nouveau `src/backups.js`) :
- `GET /backup` → le paquet + sa date ; `404` s'il n'y en a pas.
- `PUT /backup` → remplace le paquet. 10 Mo au plus, 30 envois par heure et par compte.
- `DELETE /backup` → supprime le paquet (bouton « Supprimer ma sauvegarde »).
- Les trois avec `Authorization: Bearer <session>` (même session que le reste, `sessionOf`).
- Fichier `DATA_DIR/backups/<idDiscord>.json`, écrit en `.tmp` puis renommé (comme les autres fichiers du bot).

**Hush** :
- Le jeton reste dans le processus principal : le renderer passe par l'IPC (`backup:push`, `backup:pull`, `backup:delete`).
- Envoi : 5 s après le dernier `save()`, et à la fermeture. **Bloqué tant que la vérification de restauration n'est pas
  faite pour le compte connecté.**
- Vérification à la connexion (et au démarrage si déjà connecté), mémorisée par compte (`backupChecked[idDiscord]`) :
  - pas de sauvegarde → on envoie celle de l'appareil ;
  - appareil vierge (jamais configuré) → restauration automatique, puis rechargement de la fenêtre ;
  - appareil déjà configuré → message « Récupérer ta sauvegarde du JJ/MM ? » : **Récupérer** (restaure) ou
    **Garder ce PC** (envoie celle de l'appareil).
- Paramètres › Compte : date de la dernière sauvegarde, « Sauvegarder maintenant », « Supprimer ma sauvegarde ».
- Sans compte lié au bot (mode local ou Sans bot non lié) : rien n'est envoyé ; une ligne dans Compte l'explique.

## Laissé au builder
- Comment reconnaître un « appareil vierge » (par ex. `onboarded` faux et historique vide).
- Le texte exact des messages, en français simple, et leur traduction anglaise (`i18n.js`).
- Les tests : au moins le module `backups.js` (taille max, écriture, suppression) et la règle « pas d'envoi avant la vérification ».
