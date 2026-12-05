// Sauvegardes de Hush par compte Discord, sans Discord. Lancer : node test/backups.test.js
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { Backups } = require("../src/backups.js");
const dir = path.join(os.tmpdir(), "backups-test-" + process.pid);
const A = "123456789012345678";

// Envoi puis lecture : le même contenu revient, avec sa date, et un fichier par compte
const b = new Backups(dir, { maxBytes: 2000, perHour: 3 });
const data = { v: 1, settings: { bg: "space", userPresets: [{ name: "Stream" }] }, profiles: null, lang: "fr" };
const r = b.put(A, data);
assert.equal(typeof r.at, "number");
assert.deepStrictEqual(b.get(A).data, data);
assert.equal(b.get(A).at, r.at);
assert(fs.existsSync(path.join(dir, A + ".json")), "fichier du compte");
assert.equal(b.get("999999999999999999"), null, "compte sans sauvegarde");

// Trop lourd : refusé, l'ancienne sauvegarde reste
assert.throws(() => b.put(A, { big: "x".repeat(3000) }), /trop lourde : 10 Mo au plus/);
assert.deepStrictEqual(b.get(A).data, data);

// Trop d'envois dans l'heure (3 ici, l'essai trop lourd ne compte pas)
b.put(A, data); b.put(A, data);
assert.throws(() => b.put(A, data), /Trop de sauvegardes/);

// Identifiants piégés refusés
for (const bad of ["__proto__", "../x", "", "12a45", null]) {
  assert.throws(() => b.put(bad, data), /Compte invalide/);
  assert.throws(() => b.get(bad), /Compte invalide/);
}

// Suppression
b.remove(A);
assert.equal(b.get(A), null);
assert(!fs.existsSync(path.join(dir, A + ".json")));
b.remove(A); // supprimer deux fois ne plante pas

// Une nouvelle instance relit les fichiers déjà là
const b2 = new Backups(dir);
b2.put(A, data);
assert.deepStrictEqual(new Backups(dir).get(A).data, data);

fs.rmSync(dir, { recursive: true, force: true });
console.log("backups : OK");
