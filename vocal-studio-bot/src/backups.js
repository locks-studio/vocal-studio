// Sauvegarde de Hush par compte Discord : réglages, préréglages, profils, favoris, historique.
// Un fichier par personne (backups/<idDiscord>.json), pour retrouver tout ça en changeant de PC.
// Jamais de jeton ni de secret dedans : Hush ne les envoie pas.
const fs = require("fs");
const path = require("path");

const ID = /^\d{5,25}$/;

class Backups {
  constructor(dir, { maxBytes = 10 * 1024 * 1024, perHour = 30 } = {}) {
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.perHour = perHour;
    this.hits = new Map(); // id → [horodatages des envois de la dernière heure]
  }

  file(id) {
    if (typeof id !== "string" || !ID.test(id)) throw new Error("Compte invalide.");
    return path.join(this.dir, id + ".json");
  }

  get(id) {
    const f = this.file(id);
    try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; }
  }

  put(id, data) {
    const f = this.file(id);
    const at = Date.now();
    const raw = JSON.stringify({ at, data });
    if (Buffer.byteLength(raw) > this.maxBytes) throw new Error("Sauvegarde trop lourde : 10 Mo au plus.");
    const recent = (this.hits.get(id) || []).filter((t) => at - t < 3600_000);
    if (recent.length >= this.perHour) throw new Error("Trop de sauvegardes, réessaie plus tard.");
    recent.push(at);
    this.hits.set(id, recent);
    fs.mkdirSync(this.dir, { recursive: true });
    // Fichier temporaire puis renommage : un arrêt brutal ne laisse jamais une sauvegarde à moitié écrite
    fs.writeFileSync(f + ".tmp", raw);
    fs.renameSync(f + ".tmp", f);
    return { at };
  }

  remove(id) {
    fs.rmSync(this.file(id), { force: true });
    this.hits.delete(id);
  }
}

// Routes /backup du serveur : session = la session Hush vérifiée (sessionOf), ou null
function handleBackup(req, res, backups, session) {
  const send = (code, body) => { res.writeHead(code, body ? { "Content-Type": "application/json" } : {}); res.end(body ? JSON.stringify(body) : undefined); };
  if (!session || !session.id) { req.resume(); return send(401); }
  const id = String(session.id);
  try {
    if (req.method === "GET") { req.resume(); const b = backups.get(id); return b ? send(200, b) : send(404); }
    if (req.method === "DELETE") { req.resume(); backups.remove(id); return send(204); }
  } catch (e) { return send(400, { error: e.message }); }
  if (req.method !== "PUT") { req.resume(); return send(405); }
  // Hush dit pour quel compte il envoie : si un autre compte est connecté entre-temps, on refuse au lieu d'écraser
  const expected = req.headers["x-hush-account"];
  if (expected && expected !== id) { req.resume(); return send(409, { error: "La sauvegarde était prévue pour un autre compte." }); }
  // Corps coupé un peu au-delà de la taille permise : personne ne remplit la mémoire du serveur
  const limit = backups.maxBytes + 64 * 1024;
  const parts = []; let size = 0, over = false;
  req.on("data", (d) => { size += d.length; if (size > limit) { over = true; req.destroy(); } else parts.push(d); });
  req.on("end", () => {
    if (over) return send(413, { error: "Sauvegarde trop lourde : 10 Mo au plus." });
    let body;
    try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { body = null; }
    if (!body || typeof body.data !== "object" || body.data === null) return send(400, { error: "Sauvegarde illisible." });
    try { send(200, backups.put(id, body.data)); }
    catch (e) { send(/lourde/.test(e.message) ? 413 : /Trop de/.test(e.message) ? 429 : 400, { error: e.message }); }
  });
  req.on("close", () => { if (over && !res.headersSent) send(413, { error: "Sauvegarde trop lourde : 10 Mo au plus." }); });
}

module.exports = { Backups, handleBackup };
