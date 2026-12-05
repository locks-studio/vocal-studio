# Hush — sauvegarde liée au compte : plan de travail

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sauvegarder réglages, préréglages, profils, favoris, historique de Hush sur le serveur du bot, par compte Discord, et les restaurer sur un nouveau PC.

**Architecture:** le bot range un paquet JSON par identifiant Discord (`backups.js` + 3 routes HTTP). Hush envoie et lit ce paquet depuis le processus principal (le jeton y reste) ; le renderer assemble le paquet, décide quand restaurer et affiche les messages.

**Tech Stack:** Node 20 (bot, `http` natif), Electron 33 (Hush), JS sans framework, tests `node test/x.test.js` lancés par `tools/check.js`.

**Spec:** `docs/superpowers/specs/2026-12-05-hush-sauvegarde-compte-design.md`

## Global Constraints
- Paquet `{ v: 1, at, settings, profiles, lang }` ; `settings` = `S` sans `camDevice`, `ov.screen`, `demo`, `tab`.
- 10 Mo au plus par paquet ; 30 envois par heure et par compte.
- Fichier `DATA_DIR/backups/<idDiscord>.json`, écriture `.tmp` puis renommage ; identifiant validé `/^\d{5,25}$/`.
- Aucun jeton, secret ni contenu de `config.json` dans le paquet.
- Aucun envoi avant la vérification de restauration du compte connecté.
- Textes en français simple, avec leur version anglaise dans `i18n.js`.

## Review Focus
1. PC neuf qui se connecte : ses réglages par défaut ne doivent jamais remplacer la sauvegarde (test Task 3 « pas d'envoi avant vérification »).
2. Changement de compte sur le même PC : la vérification se refait pour le nouveau compte (`checked` par id, test Task 3).
3. Paquet trop gros (fond vidéo lourd) : refus clair « 10 Mo au plus », Hush le dit au lieu d'échouer en silence (test Task 1).
4. « Supprimer mes données » doit aussi effacer la sauvegarde (Task 2).
5. Serveur éteint pendant l'envoi : pas de plantage, nouvel essai au prochain changement (Task 3, `push` renvoie `{ error }`).

---

### Task 1 : module `backups.js` du bot
**Files:** Create `vocal-studio-bot/src/backups.js`, `vocal-studio-bot/test/backups.test.js`
**Interfaces — Produces:** `class Backups(dir, { maxBytes = 10*1024*1024, perHour = 30 })` avec
`get(id) → { at, data } | null`, `put(id, data) → { at }` (lève `Error("Sauvegarde trop lourde : 10 Mo au plus.")` ou
`Error("Trop de sauvegardes, réessaie plus tard.")`), `remove(id) → void`. Id invalide → `Error("Compte invalide.")`.
- [ ] Test : put puis get rend le même `data` et un `at` numérique ; fichier présent dans `dir`.
- [ ] Test : paquet > maxBytes refusé, l'ancien reste ; 31e envoi de l'heure refusé (perHour) ; id `"__proto__"` ou `"../x"` refusé ; remove puis get → null.
- [ ] Lancer `node vocal-studio-bot/test/backups.test.js` → échoue (module absent). Écrire le module. Relancer → OK.
- [ ] Commit.

### Task 2 : routes HTTP du bot
**Files:** Modify `vocal-studio-bot/src/index.js` (routeur l.181-268, suppression de compte l.421), `.gitignore`, `tools/check.js` l.74
**Interfaces — Consumes:** Task 1. **Produces:** `GET|PUT|DELETE /backup` avec `Authorization: Bearer <session>` (via `sessionOf`) ;
GET → 200 `{ at, data }` ou 404 ; PUT corps JSON `{ data }` → 200 `{ at }`, 413/429/400 `{ error }` ; DELETE → 204. Lecture du corps coupée au-delà de 10 Mo + 64 Ko.
- [ ] Brancher les routes, effacer la sauvegarde dans « Supprimer mes données », ajouter `backups/` à `.gitignore` et au contrôle l.74.
- [ ] `node --check vocal-studio-bot/src/index.js` et `node tools/check.js` → OK. Commit.

### Task 3 : Hush, processus principal + règles
**Files:** Create `vocal-studio-app/src/backup.js`, `vocal-studio-app/test/backup.test.js` ; Modify `vocal-studio-app/src/main.js` (IPC à côté de `account:delete`), `src/preload.js` (`api.backup`), `tools/check.js` l.82 (ajouter `vocal-studio-app/test`)
**Interfaces — Produces:**
- `decide({ remote: {at}|null, fresh: boolean }) → "upload" | "restore" | "ask"` (pas de sauvegarde → upload ; PC vierge → restore ; sinon ask).
- `class BackupClient(getServer, getToken)` : `pull() → {at,data}|null|{error}`, `push(data) → {at}|{error}`, `remove() → {ok}|{error}`.
- IPC `backup:pull`, `backup:push`, `backup:delete` ; preload `window.api.backup.{pull,push,remove}`.
- [ ] Tests de `decide` (3 cas) ; test client contre un petit serveur `http` local : push puis pull, erreur 413 rendue en `{ error }`, serveur éteint → `{ error }` sans exception.
- [ ] Échec, implémentation, succès. Commit.

### Task 4 : Hush, renderer
**Files:** Create `vocal-studio-app/renderer/backup.js` (chargé après `profiles.js` dans `index.html`) ; Modify `renderer/app.js` (`save()` l.~87 appelle `Backup.changed()`), `renderer/index.html` (bloc dans l'onglet Compte l.~734), `renderer/i18n.js`
**Interfaces — Consumes:** Task 3 (`window.api.backup`, même règle `decide` recopiée ou exposée par preload).
- `Backup.bundle()` : paquet des Global Constraints ; `Backup.apply(p)` : écrit `vocal-studio`, `hush-profiles`, `hush-lang` en gardant les clés propres à l'appareil, puis `location.reload()`.
- Vérification quand `state.me.id` apparaît ou change (`localStorage["hush-backup-checked"]` = liste d'ids) ; PC vierge = `!S.onboarded && !S.history.length`.
- Envoi 5 s après le dernier `changed()` et à `beforeunload`, seulement si l'id courant est vérifié.
- Message « Récupérer ta sauvegarde du JJ/MM ? » : **Récupérer** / **Garder ce PC**. Onglet Compte : date, « Sauvegarder maintenant », « Supprimer ma sauvegarde », phrase si pas lié au bot.
- [ ] `node tools/check.js` → OK ; lancer Hush (mode démo) : aucun envoi sans compte lié, pas d'erreur console. Commit.

### Task 5 : vérification de bout en bout
- [ ] Bot local avec un `DATA_DIR` de test : envoyer, supprimer `localStorage` (PC neuf), relancer → tout revient ; deuxième PC déjà réglé → le message apparaît.
