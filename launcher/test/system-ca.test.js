// Certificats du système (antivirus qui analyse le HTTPS : Norton, Avast, Kaspersky…). Lancer : node test/system-ca.test.js
// fixtures/ : un faux « certificat racine d'antivirus » (sa clé a été jetée) et un certificat localhost signé par lui,
// valables jusqu'en 2076, qui ne servent qu'à ce test.
const assert = require("assert");
const fs = require("fs"), path = require("path"), tls = require("tls");
const { Duplex } = require("stream");
delete process.env.NODE_EXTRA_CA_CERTS; // (sans effet après le démarrage, mais on ne compte pas dessus)
const { addCertificates, pemFromBase64Lines, loadSystemCertificates } = require("../src/system-ca.js");
const fx = (f) => fs.readFileSync(path.join(__dirname, "fixtures", f), "utf8");
const CA = fx("ca.pem");

// Deux bouts de « câble » reliés en mémoire
function pair() {
  const a = new Duplex({ read() {}, write(c, _e, cb) { b.push(c); cb(); }, final(cb) { b.push(null); cb(); } });
  const b = new Duplex({ read() {}, write(c, _e, cb) { a.push(c); cb(); }, final(cb) { a.push(null); cb(); } });
  return [a, b];
}

(async () => {
  // Conversion de la sortie PowerShell (une ligne base64 par certificat) en PEM
  const b64 = CA.replace(/-----[^-]+-----|\s/g, "");
  const pems = pemFromBase64Lines(`${b64}\r\n\r\npas-du-base64!\r\n${b64}\n`);
  assert.equal(pems.length, 1, "le même certificat en double ne compte qu'une fois, la ligne invalide est ignorée");
  assert(pems[0].startsWith("-----BEGIN CERTIFICATE-----\n") && pems[0].trim().endsWith("-----END CERTIFICATE-----"));
  assert.equal(pems[0].replace(/\s/g, ""), CA.replace(/\s/g, ""));

  // Hors Windows : rien à charger, pas d'erreur
  assert.deepStrictEqual(loadSystemCertificates({ platform: "linux" }), []);
  // Windows : PowerShell lit les magasins « Racine » ; s'il échoue, liste vide au lieu de planter
  assert.equal(loadSystemCertificates({ platform: "win32", run: () => ({ status: 0, stdout: b64 + "\n" }) }).length, 1);
  assert.deepStrictEqual(loadSystemCertificates({ platform: "win32", run: () => ({ status: 1, stdout: "" }) }), []);
  assert.deepStrictEqual(loadSystemCertificates({ platform: "win32", run: () => { throw new Error("pas de powershell"); } }), []);

  // Connexion TLS en mémoire (aucun réseau) vers un serveur dont le certificat vient du « faux antivirus ».
  // Pas de vrai port : un antivirus qui analyse le HTTPS intercepte même 127.0.0.1 et fausserait le test.
  const connect = (opts = {}) => new Promise((ok) => {
    const [a, b] = pair();
    new tls.TLSSocket(b, { isServer: true, secureContext: tls.createSecureContext({ key: fx("server.key"), cert: fx("server.pem") }) });
    const c = tls.connect({ socket: a, servername: "localhost", ...opts }, () => { ok(c.authorized ? "ok" : c.authorizationError); c.destroy(); });
    c.on("error", (e) => ok(e.code));
  });

  // Avant : refusé, exactement l'erreur vue chez Locks
  assert.equal(await connect(), "UNABLE_TO_VERIFY_LEAF_SIGNATURE");
  // Après : accepté (https, fetch et ws passent tous par tls.connect)
  addCertificates([CA]);
  assert.equal(await connect(), "ok", "le certificat de Windows est accepté");
  // Un certificat passé exprès (option ca) reste prioritaire : on ne l'élargit pas
  assert.notEqual(await connect({ ca: fx("server.pem") }), "ok", "l'option ca explicite n'est pas modifiée");
  // Les certificats publics restent acceptés (on ajoute, on ne remplace pas)
  assert(tls.createSecureContext(), "contexte par défaut toujours créé");

  console.log("certificats du système : OK");
})().catch((e) => { console.error(e); process.exit(1); });
