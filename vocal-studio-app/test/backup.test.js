// Sauvegarde du compte côté Hush (processus principal), contre un faux serveur local. Lancer : node test/backup.test.js
const assert = require("assert");
const http = require("http");
const { decide, BackupClient } = require("../src/backup.js");

// Règle de restauration
assert.equal(decide({ remote: null, fresh: true }), "upload", "pas de sauvegarde : on envoie celle du PC");
assert.equal(decide({ remote: null, fresh: false }), "upload");
assert.equal(decide({ remote: { at: 1 }, fresh: true }), "restore", "PC vierge : on récupère tout");
assert.equal(decide({ remote: { at: 1 }, fresh: false }), "ask", "PC déjà réglé : on demande");

(async () => {
  const ID = "123456789012345678", TOKEN = "s".repeat(43);
  let stored = null, lastAccount = null;
  const srv = http.createServer((req, res) => {
    const ok = req.headers.authorization === "Bearer " + TOKEN;
    if (!ok) return res.writeHead(401).end();
    if (req.url === "/auth/me") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: ID, name: "Locks" }));
    if (req.url !== "/backup") return res.writeHead(404).end();
    if (req.method === "GET") return stored ? res.writeHead(200).end(JSON.stringify(stored)) : res.writeHead(404).end();
    if (req.method === "DELETE") { stored = null; return res.writeHead(204).end(); }
    lastAccount = req.headers["x-hush-account"] || null;
    if (lastAccount && lastAccount !== ID) { req.resume(); return res.writeHead(409).end(JSON.stringify({ error: "Autre compte." })); }
    let raw = ""; req.on("data", (d) => (raw += d)); req.on("end", () => {
      const { data } = JSON.parse(raw);
      if (JSON.stringify(data).length > 500) return res.writeHead(413).end(JSON.stringify({ error: "Sauvegarde trop lourde : 10 Mo au plus." }));
      stored = { at: 42, data }; res.writeHead(200).end(JSON.stringify({ at: 42 }));
    });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const server = `http://127.0.0.1:${srv.address().port}`;
  let token = TOKEN;
  const c = new BackupClient(() => server, () => token);

  // Pas encore de sauvegarde : on envoie celle du PC
  assert.deepStrictEqual(await c.check(false), { id: ID, action: "upload" });
  assert.deepStrictEqual(await c.push({ v: 1, lang: "fr" }, ID), { at: 42 });
  assert.equal(lastAccount, ID, "le compte attendu part avec l'envoi");
  // Autre compte connecté entre-temps : le serveur refuse, Hush doit refaire la vérification
  assert.deepStrictEqual(await c.push({ v: 1 }, "999999999999999999"), { recheck: true });
  // Sauvegarde présente : PC vierge → restaurer (avec le contenu), PC réglé → demander (avec la date)
  assert.deepStrictEqual(await c.check(true), { id: ID, action: "restore", at: 42, data: { v: 1, lang: "fr" } });
  assert.deepStrictEqual(await c.check(false), { id: ID, action: "ask", at: 42, data: { v: 1, lang: "fr" } });
  // Trop lourd : l'erreur du serveur revient telle quelle
  assert.deepStrictEqual(await c.push({ x: "y".repeat(600) }, ID), { error: "Sauvegarde trop lourde : 10 Mo au plus." });
  // Suppression
  assert.deepStrictEqual(await c.remove(), { ok: true });
  assert.equal((await c.check(false)).action, "upload");
  // Pas lié au bot : rien n'est envoyé
  token = null;
  assert.deepStrictEqual(await c.check(true), { unlinked: true });
  assert.deepStrictEqual(await c.push({ v: 1 }, ID), { unlinked: true });
  // Session refusée : comme pas lié
  token = "z".repeat(43);
  assert.deepStrictEqual(await c.check(true), { unlinked: true });
  // Serveur éteint : une erreur, pas d'exception
  token = TOKEN;
  srv.close();
  await new Promise((ok) => setTimeout(ok, 50));
  assert.ok((await c.check(true)).error, "serveur éteint (check)");
  assert.ok((await c.push({ v: 1 }, ID)).error, "serveur éteint (push)");
  console.log("backup (Hush) : OK");
})().catch((e) => { console.error(e); process.exit(1); });
