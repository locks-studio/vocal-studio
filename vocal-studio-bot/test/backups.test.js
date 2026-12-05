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

// Routes HTTP : GET / PUT / DELETE /backup, avec la session de la personne
const http = require("http");
const { handleBackup } = require("../src/backups.js");
(async () => {
  const dir2 = path.join(os.tmpdir(), "backups-http-" + process.pid);
  const bk = new Backups(dir2, { maxBytes: 5000 });
  const sessions = { ["t".repeat(43)]: { id: A } };
  const srv = http.createServer((req, res) => {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization || "");
    handleBackup(req, res, bk, m && sessions[m[1]]);
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${srv.address().port}/backup`;
  const auth = { Authorization: "Bearer " + "t".repeat(43) };
  const call = (method, body, headers = auth) => fetch(url, { method, headers, body: body && JSON.stringify(body) });

  assert.equal((await call("GET", null, {})).status, 401, "sans session");
  assert.equal((await call("GET")).status, 404, "pas encore de sauvegarde");
  const put = await call("PUT", { data });
  assert.equal(put.status, 200);
  const at = (await put.json()).at;
  const got = await (await call("GET")).json();
  assert.deepStrictEqual(got, { at, data });
  const big = await call("PUT", { data: { x: "y".repeat(6000) } });
  assert.equal(big.status, 413);
  assert.match((await big.json()).error, /10 Mo au plus/);
  assert.equal((await call("PUT", null)).status, 400, "corps vide");
  // Envoi prévu pour un autre compte (on a changé de compte entre-temps) : refusé, rien n'est écrasé
  const other = await call("PUT", { data: { autre: true } }, { ...auth, "X-Hush-Account": "999999999999999999" });
  assert.equal(other.status, 409);
  assert.deepStrictEqual((await (await call("GET")).json()).data, data, "sauvegarde intacte");
  assert.equal((await call("PUT", { data }, { ...auth, "X-Hush-Account": A })).status, 200, "bon compte : accepté");
  assert.equal((await call("DELETE")).status, 204);
  assert.equal((await call("GET")).status, 404, "supprimée");
  assert.equal((await call("POST", { data })).status, 405);

  srv.close();
  fs.rmSync(dir2, { recursive: true, force: true });
  console.log("backups http : OK");
})().catch((e) => { console.error(e); process.exit(1); });
