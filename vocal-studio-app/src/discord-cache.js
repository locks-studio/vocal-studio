// Photos de profil de serveur sans bot : Discord ne les donne qu'aux bots, mais ton propre Discord les a déjà
// téléchargées pour les afficher. On lit seulement l'adresse écrite en tête de chaque fichier de son cache
// (https://cdn.discordapp.com/guilds/<serveur>/users/<id>/avatars/<photo>…) : aucune image ouverte, rien n'est envoyé.
// shortcut: seulement les photos que ton Discord a affichées récemment ; une photo de serveur retirée peut rester
// tant qu'elle est dans son cache. Le bot reste la source sûre.
const fs = require("fs");
const os = require("os");
const path = require("path");

function cacheDirs() {
  const h = os.homedir();
  const apps = ["discord", "discordcanary", "discordptb", "vesktop/sessionData", "equibop/sessionData", "legcord"];
  const roots = process.platform === "win32" ? [process.env.APPDATA || path.join(h, "AppData", "Roaming")]
    : process.platform === "darwin" ? [path.join(h, "Library", "Application Support")]
    : [path.join(h, ".config"), path.join(h, ".var/app/com.discordapp.Discord/config"), path.join(h, ".var/app/dev.vencord.Vesktop/config")];
  const out = [];
  for (const r of roots) for (const a of apps) {
    const d = path.join(r, a, "Cache", "Cache_Data");
    if (fs.existsSync(d)) out.push(d);
  }
  return out;
}

const RE = /cdn\.discordapp\.com\/guilds\/(\d{5,25})\/users\/(\d{5,25})\/avatars\/([a-z0-9_]{16,40})/;

// Toutes les photos de serveur du cache : "serveur:id" → { hash, t } (la plus récente gagne)
async function scan() {
  const found = new Map();
  for (const dir of cacheDirs()) {
    let names = [];
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (let i = 0; i < names.length; i += 64) {
      await Promise.all(names.slice(i, i + 64).map(async (n) => {
        let fh;
        try {
          fh = await fs.promises.open(path.join(dir, n), "r");
          const buf = Buffer.alloc(400);
          const { bytesRead } = await fh.read(buf, 0, 400, 0);
          const m = RE.exec(buf.toString("latin1", 0, bytesRead));
          if (!m) return;
          const t = (await fh.stat()).mtimeMs, k = `${m[1]}:${m[2]}`;
          const was = found.get(k);
          if (!was || t > was.t) found.set(k, { hash: m[3], t });
        } catch {} finally { if (fh) await fh.close().catch(() => {}); }
      }));
    }
  }
  return found;
}

const url = (g, id, hash, ext) => `https://cdn.discordapp.com/guilds/${g}/users/${id}/avatars/${hash}.${ext}?size=256`;
function avatarFor(found, g, id) {
  const e = found.get(`${g}:${id}`);
  return e ? { avatar: url(g, id, e.hash, "png"), avatarAnim: e.hash.startsWith("a_") ? url(g, id, e.hash, "gif") : null } : null;
}

module.exports = { scan, avatarFor, RE };
