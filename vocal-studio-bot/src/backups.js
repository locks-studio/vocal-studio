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

module.exports = { Backups };
