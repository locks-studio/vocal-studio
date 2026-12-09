// Serveur Hush : le bot Discord + une petite API pour l'appli.
//  - /auth/login, /auth/callback, /auth/poll : connexion « Se connecter avec Discord » (scope identify)
//  - /ws : l'appli reçoit en direct l'état du salon vocal où se trouve son utilisateur
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const { StudioBot } = require("./bot");

try { process.loadEnvFile(path.join(__dirname, "..", ".env")); } catch {}
const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET } = process.env;
const PUBLIC_URL = (process.env.PUBLIC_URL || "http://localhost:8787").replace(/\/$/, "");
const PORT = Number(process.env.PORT || 8787);
const REDIRECT = `${PUBLIC_URL}/auth/callback`;
const API = "https://discord.com/api/v10";
// Connexion directe (RPC) des amis : le serveur fait l'échange du code à leur place, avec le secret qu'il est seul à connaître.
// Doit être une des URL de redirection déclarées sur le portail Discord (la même que la connexion directe du propriétaire).
const RPC_REDIRECT = (process.env.RPC_REDIRECT_URI || PUBLIC_URL).replace(/\/$/, "");

const missing = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Il manque dans .env : ${missing.join(", ")}. Copie .env.example en .env et remplis-le.`);
  process.exit(1);
}

// ——— Sessions des applis connectées (gardées sur disque pour survivre à un redémarrage) ———
// DATA_DIR : dossier qui survit aux mises à jour du code (sur le VPS : /var/lib/hush-bot)
const SESSIONS_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, ".."), "sessions.json");
// Classement : minutes passées en vocal avec Hush, par personne (une minute comptée au plus toutes les 50 s)
const { Friends } = require("./friends");
const { Reports } = require("./reports");
const reports = new Reports(path.join(process.env.DATA_DIR || path.join(__dirname, ".."), "reports.json"));
const STARTED = Date.now();
let reportHits = [];
// Administrateurs en plus du propriétaire : ADMIN_IDS (.env) et admins.json (liste d'identifiants Discord, hors GitHub)
const ADMIN_IDS = new Set(String(process.env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter(Boolean));
try {
  const extra = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR || path.join(__dirname, ".."), "admins.json"), "utf8"));
  for (const id of Array.isArray(extra) ? extra : []) if (/^\d{5,25}$/.test(String(id))) ADMIN_IDS.add(String(id));
} catch {}
// Toujours décidé ici, d'après le compte vérifié : l'appli ne peut pas se déclarer administrateur
const isAdmin = (id) => bot.owners.has(id) || ADMIN_IDS.has(id);
// Rôles donnés par les administrateurs (roles.json, hors GitHub) : Phantom, Standard, Premium, Limitless, Testeur, Collaborateur, Streamer
const ROLES = ["standard", "phantom", "premium", "limitless", "testeur", "collaborateur", "streamer"];
const ROLES_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, ".."), "roles.json");
let roles = {};
try { roles = JSON.parse(fs.readFileSync(ROLES_FILE, "utf8")) || {}; } catch {}
const saveRoles = () => fs.writeFile(ROLES_FILE + ".tmp", JSON.stringify(roles), (e) => { if (!e) fs.rename(ROLES_FILE + ".tmp", ROLES_FILE, () => {}); });
const roleOf = (id) => roles[id] || "standard";
function adminStats() {
  const seen = new Map();
  for (const x of clients) if (x.user) seen.set(x.user.id, { id: x.user.id, name: x.user.name, avatar: x.user.avatar, version: x.meta.version || "?", os: x.meta.os || "?", inVoice: !!friends.presence.get(x.user.id), cam: !!(x.video && x.video.cam), screen: !!(x.video && x.video.screen), role: roleOf(x.user.id) });
  const hours = Object.values(usage).reduce((a, u) => a + (u.minutes || 0), 0) / 60;
  const now = Date.now();
  const active = (ms) => Object.values(usage).filter((u) => u.last && now - u.last < ms).length;
  const count = (key) => { const m = {}; for (const p of seen.values()) m[p[key]] = (m[p[key]] || 0) + 1; return m; };
  const roleCount = {};
  for (const r of Object.values(roles)) roleCount[r] = (roleCount[r] || 0) + 1;
  const servers = bot.client.isReady() ? [...bot.client.guilds.cache.values()].map((g) => ({ name: g.name, members: g.memberCount })) : [];
  return {
    uptime: now - STARTED, memMB: Math.round(process.memoryUsage().rss / 1e6), botOnline: bot.client.isReady(), ping: bot.client.ws ? Math.round(bot.client.ws.ping) : null,
    servers, members: servers.reduce((a, g) => a + (g.members || 0), 0),
    online: [...seen.values()], accounts: new Set(Object.values(sessions).map((x) => x.id)).size, friendsAccounts: Object.keys(friends.db).length,
    hours: Math.round(hours), reportCount: reports.list.length,
    inVoice: [...seen.values()].filter((p) => p.inVoice).length, video: [...seen.values()].filter((p) => p.cam || p.screen).length,
    active24h: active(86_400_000), active7d: active(7 * 86_400_000), ranked: Object.keys(usage).length,
    versions: count("version"), systems: count("os"), roles: roleCount, helpers: bot.helperInfo(),
    top: Object.entries(usage).map(([id, u]) => ({ id, name: u.name || "?", avatar: u.avatar || null, hours: Math.round((u.minutes / 60) * 10) / 10 })).sort((a, b) => b.hours - a.hours).slice(0, 5),
  };
}
// Tous les comptes connus (amis Hush, classement, sessions), avec leur rôle : pour la gestion des rôles
function adminUsers() {
  const all = new Map();
  const add = (id, name, avatar) => { if (!/^\d{5,25}$/.test(String(id))) return; const p = all.get(id) || { id, name: null, avatar: null }; p.name = p.name || name || null; p.avatar = p.avatar || avatar || null; all.set(id, p); };
  for (const [id, u] of Object.entries(friends.db)) add(id, u.name, u.avatar);
  for (const [id, u] of Object.entries(usage)) add(id, u.name, u.avatar);
  for (const s of Object.values(sessions)) add(s.id, s.name, null);
  const on = new Set([...clients].filter((x) => x.user).map((x) => x.user.id));
  return [...all.values()].map((p) => ({ ...p, name: p.name || "?", role: roleOf(p.id), online: on.has(p.id), hours: usage[p.id] ? Math.round((usage[p.id].minutes / 60) * 10) / 10 : 0, last: usage[p.id] ? usage[p.id].last || null : null }))
    .sort((a, b) => b.online - a.online || b.hours - a.hours);
}
const FRIENDS_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, ".."), "friends.json");
const USAGE_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, ".."), "usage.json");
// Le classement ne se remet JAMAIS à zéro tout seul : seul un administrateur peut le faire (op « resetUsage »).
// - fichier illisible → on reprend la dernière sauvegarde valide, et on garde le fichier abîmé de côté
// - une sauvegarde par jour dans usage-backups/ (30 jours gardés)
// - on refuse d'écrire un classement qui a perdu plus de la moitié des personnes d'un coup
const USAGE_BACKUPS = path.join(path.dirname(USAGE_FILE), "usage-backups");
const readUsage = (file) => { try { const u = JSON.parse(fs.readFileSync(file, "utf8")); return u && typeof u === "object" && !Array.isArray(u) ? u : null; } catch { return null; } };
let usage = readUsage(USAGE_FILE);
if (!usage) {
  if (fs.existsSync(USAGE_FILE)) try { fs.copyFileSync(USAGE_FILE, USAGE_FILE + ".abime-" + Date.now()); } catch {}
  const backups = (() => { try { return fs.readdirSync(USAGE_BACKUPS).filter((n) => /^usage-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse(); } catch { return []; } })();
  for (const n of backups) { usage = readUsage(path.join(USAGE_BACKUPS, n)); if (usage) { console.log("Classement repris de la sauvegarde", n); break; } }
  usage = usage || {};
}
let usageFloor = Object.keys(usage).length; // nombre de personnes qu'on refuse de perdre d'un coup
let usageTimer = null;
function backupUsage() {
  if (!Object.keys(usage).length) return;
  try {
    fs.mkdirSync(USAGE_BACKUPS, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(path.join(USAGE_BACKUPS, `usage-${day}.json`), JSON.stringify(usage));
    for (const n of fs.readdirSync(USAGE_BACKUPS).filter((n) => /^usage-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse().slice(30)) fs.unlinkSync(path.join(USAGE_BACKUPS, n));
  } catch (e) { console.error("Sauvegarde du classement :", e.message); }
}
backupUsage();
setInterval(backupUsage, 6 * 3600_000).unref();
const saveUsage = (force) => {
  const n = Object.keys(usage).length;
  if (!force && n < usageFloor / 2) { console.error(`Classement : écriture refusée (${n} personnes au lieu de ${usageFloor}).`); return; }
  usageFloor = Math.max(n, force ? 0 : usageFloor - 5);
  clearTimeout(usageTimer);
  usageTimer = setTimeout(() => fs.writeFile(USAGE_FILE + ".tmp", JSON.stringify(usage), (e) => { if (!e) fs.rename(USAGE_FILE + ".tmp", USAGE_FILE, () => {}); }), 2000);
};
function addMinute(id, name, avatar) {
  if (!/^\d{5,25}$/.test(String(id))) return;
  const u = usage[id] || (usage[id] = { minutes: 0 });
  const now = Date.now();
  if (u.last && now - u.last < 50_000) return;
  u.last = now;
  u.minutes += 1;
  if (name) u.name = String(name).slice(0, 40);
  if (avatar) u.avatar = avatar;
  saveUsage();
}
// Connexion directe : on vérifie le jeton auprès de Discord (gardé 1 h en mémoire, jamais sur disque)
const tokenUsers = new Map();
async function userFromToken(token) {
  const key = crypto.createHash("sha256").update(token).digest("hex");
  const hit = tokenUsers.get(key);
  if (hit && hit.until > Date.now()) return hit.user;
  const r = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  const user = { id: u.id, name: u.global_name || u.username, avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : null };
  tokenUsers.set(key, { user, until: Date.now() + 3600_000 });
  if (tokenUsers.size > 500) tokenUsers.delete(tokenUsers.keys().next().value);
  return user;
}
let sessions = {};
try { sessions = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8")); } catch {}
// Écriture dans un fichier temporaire puis renommage : un arrêt brutal ne laisse jamais un fichier à moitié écrit
const saveSessions = () => fs.writeFile(SESSIONS_FILE + ".tmp", JSON.stringify(sessions), (e) => { if (!e) fs.rename(SESSIONS_FILE + ".tmp", SESSIONS_FILE, () => {}); });
const pending = new Map(); // state → { at, token?, error? }

// ——— Sécurité ———
// Une session = un jeton de 43 caractères tiré au hasard. On ne lit jamais sessions[x] avec n'importe quoi :
// « __proto__ » ou « constructor » ne doivent pas passer pour une session.
const SESSION_DAYS = 90;
function sessionOf(token) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(token) || !Object.prototype.hasOwnProperty.call(sessions, token)) return null;
  const s = sessions[token];
  if (Date.now() - (s.seen || s.at || 0) > SESSION_DAYS * 86_400_000) { delete sessions[token]; saveSessions(); return null; }
  if (Date.now() - (s.seen || 0) > 86_400_000) { s.seen = Date.now(); saveSessions(); } // une fois par jour au plus
  return s;
}
// Limites de vitesse : par adresse (connexions, logins) et par appli connectée (messages, amis, tchat).
// Au-delà, la demande est refusée ; un client qui insiste beaucoup est déconnecté.
const buckets = new Map();
function allow(key, perMinute) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now - b.t > 60_000) { b = { t: now, n: 0 }; buckets.set(key, b); }
  return ++b.n <= perMinute;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.t > 120_000) buckets.delete(k); }, 60_000).unref();
// Adresse du visiteur : derrière le tunnel (Tailscale Funnel), elle arrive dans X-Forwarded-For
const ipOf = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "?").split(",")[0].trim().slice(0, 64);
// En-têtes de sécurité de toutes les pages et réponses du serveur
const SECURE_HEADERS = { "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" };

// back : bouton « Retourner sur Hush » (lien hush://, comme le client Riot), pour quand la fenêtre ne revient pas toute seule
function page(res, title, text, back = false) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  const btn = back ? `<a href="hush://ouvrir" style="display:inline-block;margin-top:22px;padding:13px 30px;border-radius:999px;background:#fff;color:#000;font-weight:700;text-decoration:none;box-shadow:0 0 18px rgba(255,255,255,.45),0 0 44px rgba(255,255,255,.18)">Retourner sur Hush · Back to Hush</a>` : "";
  res.end(`<!doctype html><meta charset="utf-8"><title>Hush</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#000;color:#f4f5f8;font-family:system-ui,sans-serif;text-align:center">
<div><h1 style="font-size:26px">${title}</h1><p style="color:#8a8d99">${text}</p>${btn}</div></body>`);
}

async function handleCallback(url, res) {
  const state = url.searchParams.get("state");
  const p = pending.get(state);
  if (!p) return page(res, "Lien expiré · Link expired", "Relance la connexion depuis Hush. · Start the login again from Hush.");
  const code = url.searchParams.get("code");
  if (!code) { p.error = "Connexion annulée."; return page(res, "Connexion annulée · Login cancelled", "Tu peux fermer cet onglet. · You can close this tab."); }
  try {
    const tok = await fetch(`${API}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: DISCORD_CLIENT_ID, client_secret: DISCORD_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: REDIRECT }),
    }).then((r) => r.json());
    if (!tok.access_token) throw new Error(tok.error_description || tok.error || "échange du code refusé");
    const user = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${tok.access_token}` } }).then((r) => r.json());
    if (!user.id) throw new Error("profil Discord illisible");
    const token = crypto.randomBytes(32).toString("base64url");
    sessions[token] = { id: user.id, name: user.global_name || user.username, at: Date.now(), seen: Date.now() };
    saveSessions();
    p.token = token;
    page(res, "C'est bon ! · All set!", "Hush est connecté à ton compte Discord et revient tout seul au premier plan. Tu peux fermer cet onglet. · Hush is linked to your Discord account and comes back on its own. You can close this tab.", true);
  } catch (e) {
    p.error = `Connexion refusée : ${e.message}`;
    page(res, "La connexion a échoué · Login failed", "Reviens dans Hush pour voir l'erreur. · Go back to Hush to see the error.");
  }
}

const server = http.createServer((req, res) => {
  for (const [k, v] of Object.entries(SECURE_HEADERS)) res.setHeader(k, v);
  // 120 requêtes par minute et par adresse : largement assez pour une appli, trop peu pour attaquer
  if (!allow("http:" + ipOf(req), 120)) { res.writeHead(429).end("Trop de demandes, réessaie dans une minute."); return; }
  if ((req.url || "").length > 2048) { res.writeHead(414).end(); return; }
  const url = new URL(req.url, PUBLIC_URL);
  if (url.pathname === "/auth/login") {
    const state = url.searchParams.get("state") || "";
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(state)) { res.writeHead(400).end("state invalide"); return; }
    // Pas plus de 10 connexions lancées par minute et par adresse, et 5000 en attente au total
    if (!allow("login:" + ipOf(req), 10) || pending.size > 5000) { res.writeHead(429).end("Trop de demandes de connexion, réessaie dans une minute."); return; }
    pending.set(state, { at: Date.now() });
    const q = new URLSearchParams({ client_id: DISCORD_CLIENT_ID, response_type: "code", redirect_uri: REDIRECT, scope: "identify", state });
    res.writeHead(302, { Location: `https://discord.com/oauth2/authorize?${q}` }).end();
  } else if (url.pathname === "/auth/callback") {
    handleCallback(url, res);
  } else if (url.pathname === "/auth/me") {
    // Qui est connecté (launcher 1999) : la session est vérifiée, jamais renvoyée
    const m = /^Bearer (\S{10,200})$/.exec(req.headers.authorization || "");
    const s = m && sessionOf(m[1]);
    if (!s) { res.writeHead(401).end(); return; }
    bot.avatarOf(s.id).then((avatar) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: s.id, name: s.name, avatar }));
    });
  } else if (url.pathname === "/chat/upload" && req.method === "POST") {
    // Photo ou fichier envoyé dans le tchat depuis Hush : 8 Mo au plus, avec la session de la personne
    const m = /^Bearer (\S{10,200})$/.exec(req.headers.authorization || "");
    const s = m && sessionOf(m[1]);
    if (!s) { res.writeHead(401).end(); return; }
    const dec = (x) => { try { return decodeURIComponent(String(x)); } catch { return ""; } };
    const MAX = 8 * 1024 * 1024;
    if (+req.headers["content-length"] > MAX) { res.writeHead(413).end(JSON.stringify({ error: "Fichier trop lourd : 8 Mo au plus." })); return; }
    const name = dec(req.headers["x-file-name"] || "fichier").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 100) || "fichier";
    const text = dec(req.headers["x-text"] || "").slice(0, 1900);
    const parts = []; let size = 0, over = false;
    req.on("data", (d) => { size += d.length; if (size > MAX) { over = true; req.destroy(); } else parts.push(d); });
    req.on("end", async () => {
      res.setHeader("Content-Type", "application/json");
      if (over) return res.writeHead(413).end(JSON.stringify({ error: "Fichier trop lourd : 8 Mo au plus." }));
      if (!allow("chat:" + s.id, 10)) return res.writeHead(429).end(JSON.stringify({ error: "Doucement : 10 messages par minute au plus." }));
      try { const data = await bot.chatSend(s.id, text, [{ attachment: Buffer.concat(parts), name }]); res.writeHead(200).end(JSON.stringify({ data })); }
      catch (e) { res.writeHead(400).end(JSON.stringify({ error: e.message })); }
    });
  } else if (url.pathname === "/auth/poll") {
    const p = pending.get(url.searchParams.get("state"));
    res.writeHead(p ? 200 : 404, { "Content-Type": "application/json" });
    if (p && (p.token || p.error)) pending.delete(url.searchParams.get("state"));
    res.end(JSON.stringify(p ? { token: p.token || null, error: p.error || null } : { error: "Connexion inconnue ou expirée." }));
  } else if (url.pathname === "/info") {
    // Infos publiques pour l'accueil de l'appli (avant même de se connecter) : le bot est-il en ligne, et son lien d'invitation
    const u = bot.client.user;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      online: bot.client.isReady(),
      name: u ? u.username : null,
      avatar: u ? u.displayAvatarURL({ size: 128, extension: "png" }) : null,
      servers: bot.client.isReady() ? bot.client.guilds.cache.size : 0,
      clientId: DISCORD_CLIENT_ID,
      invite: `https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&scope=bot%20applications.commands&permissions=${INVITE_PERMS}`,
      helpers: bot.helperInfo().map(({ n, online, name, invite }) => ({ n, online, name, invite })),
    }));
  } else if (url.pathname === "/usage/top") {
    // Les 20 plus gros utilisateurs (pseudo, photo, heures) : public, comme un tableau des scores
    const top = Object.entries(usage).filter(([id]) => !(friends.db[id] && friends.db[id].hideRank)).map(([id, u]) => ({ id, name: u.name || "?", avatar: u.avatar || null, hours: Math.round((u.minutes / 60) * 10) / 10 }))
      .sort((a, b) => b.hours - a.hours).slice(0, 20);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(top));
  } else if (url.pathname === "/usage/beat" && req.method === "POST") {
    const m = /^Bearer (\S{10,200})$/.exec(req.headers.authorization || "");
    req.resume();
    if (!m) { res.writeHead(401).end(); return; }
    userFromToken(m[1]).then((u) => { if (u) addMinute(u.id, u.name, u.avatar); res.writeHead(u ? 204 : 401).end(); }).catch(() => res.writeHead(502).end());
  } else if (url.pathname === "/report" && req.method === "POST") {
    // Rapport d'erreur d'une appli non liée au bot : anonyme, taille et débit limités
    const now = Date.now();
    reportHits = reportHits.filter((t) => now - t < 60_000);
    if (reportHits.length >= 30) { req.resume(); return res.writeHead(429).end(); }
    reportHits.push(now);
    let raw = "";
    req.on("data", (d) => { raw += d; if (raw.length > 8192) req.destroy(); });
    req.on("end", () => { try { reports.add(JSON.parse(raw)); } catch {} res.writeHead(204).end(); });
  } else if (url.pathname === "/rpc/token" && req.method === "POST") {
    rpcToken(req, res);
  } else if (url.pathname === "/") {
    page(res, "Hush", "Le serveur du bot tourne.");
  } else {
    res.writeHead(404).end();
  }
});

// ——— Échange de jeton pour la connexion directe (RPC) d'un ami ———
// Hush reçoit un code de SON Discord (fenêtre « Autoriser Hush ? »), nous l'envoie, et nous le transformons en jeton
// avec le Client Secret, qui ne quitte jamais ce serveur. On ne garde rien : le jeton est renvoyé à Hush, c'est tout.
const rpcHits = new Map(); // ip → [horodatages] (20 demandes par minute au plus)
function rpcToken(req, res) {
  const ip = req.socket.remoteAddress || "?";
  const now = Date.now();
  const hits = (rpcHits.get(ip) || []).filter((t) => now - t < 60_000);
  hits.push(now);
  rpcHits.set(ip, hits);
  const reply = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (hits.length > 20) return reply(429, { error: "Trop de demandes, réessaie dans une minute." });
  let raw = "";
  req.on("data", (d) => { raw += d; if (raw.length > 4096) req.destroy(); });
  req.on("end", async () => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return reply(400, { error: "Demande illisible." }); }
    const params = msg.grant_type === "refresh_token" && typeof msg.refresh_token === "string"
      ? { grant_type: "refresh_token", refresh_token: msg.refresh_token }
      : msg.grant_type === "authorization_code" && typeof msg.code === "string"
        ? { grant_type: "authorization_code", code: msg.code, redirect_uri: RPC_REDIRECT }
        : null;
    if (!params) return reply(400, { error: "Demande invalide." });
    try {
      const r = await fetch(`${API}/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: DISCORD_CLIENT_ID, client_secret: DISCORD_CLIENT_SECRET, ...params }),
      });
      const body = await r.json().catch(() => ({}));
      reply(r.status, body);
    } catch (e) { reply(502, { error: `Discord injoignable : ${e.message}` }); }
  });
}
setInterval(() => { const now = Date.now(); for (const [k, v] of rpcHits) if (v.every((t) => now - t > 60_000)) rpcHits.delete(k); }, 60_000).unref();

// Les demandes de connexion non terminées expirent après 10 minutes
setInterval(() => { for (const [k, p] of pending) if (Date.now() - p.at > 600_000) pending.delete(k); }, 60_000).unref();

// ——— Liaison en direct avec les applis ———
// Bots d'appoint (facultatif) : HELPER_TOKENS dans .env, jetons séparés par des virgules. Chacun permet de suivre un vocal
// de plus en même temps sur un serveur où il est invité (Discord limite un compte bot à un vocal par serveur).
const HELPER_TOKENS = String(process.env.HELPER_TOKENS || "").split(/[\s,]+/).filter(Boolean);
const bot = new StudioBot(DISCORD_TOKEN, HELPER_TOKENS);
bot.isHushUser = (id) => [...clients].some((x) => x.user && x.user.id === id); // pour suivre quelqu'un de déplacé
// 256 Ko par message au plus (un message énorme ne peut pas faire tomber le serveur)
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 256 * 1024 });
const clients = new Set();

function push(c) {
  const s = JSON.stringify({ type: "state", state: bot.snapshot(c.user) });
  if (s !== c.last) { c.last = s; c.ws.send(s); }
}

// ——— Caméras et partages d'écran entre utilisateurs Hush ———
// La vidéo ne passe jamais par ce serveur : il présente seulement les applis Hush d'un même salon vocal
// (salon vu par le bot, pas déclaré par l'appli : impossible de s'inviter dans un salon où on n'est pas),
// puis relaie leurs messages WebRTC pour qu'elles se connectent directement entre elles.
let nextCid = 0;
const roomOf = (c) => { const l = c.user && bot.findUser(c.user.id); return l ? l.channel.id : null; };
function pushRooms() {
  const byRoom = new Map();
  for (const c of clients) {
    c.room = c.rtc ? roomOf(c) : null;
    if (c.room) { if (!byRoom.has(c.room)) byRoom.set(c.room, []); byRoom.get(c.room).push(c); }
  }
  for (const c of clients) {
    if (!c.rtc) continue;
    const peers = c.room ? byRoom.get(c.room).filter((x) => x !== c && x.user.id !== c.user.id)
      .map((x) => ({ cid: x.cid, id: x.user.id, cam: x.video.cam, screen: x.video.screen })) : [];
    const s = JSON.stringify({ type: "video-room", me: c.cid, peers });
    if (s !== c.lastRoom && c.ws.readyState === 1) { c.lastRoom = s; c.ws.send(s); }
  }
}

// Ping toutes les 30 s : garde la liaison ouverte derrière le proxy HTTPS et repère les applis disparues
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.alive === false) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 30_000).unref();

wss.on("connection", (ws, req) => {
  const ip = req ? ipOf(req) : "?";
  // 30 nouvelles liaisons par minute et par adresse
  if (!allow("ws:" + ip, 30)) return ws.close(4029, "trop de connexions");
  ws.alive = true;
  ws.on("pong", () => { ws.alive = true; });
  const c = { ws, user: null, last: null, cid: ++nextCid, rtc: false, video: { cam: false, screen: false } };
  // Trop lent à s'identifier (connexion lente) : code à part, l'appli réessaie sans oublier le compte lié
  const authTimer = setTimeout(() => ws.close(4008, "auth trop lente"), 10_000);
  ws.on("message", async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    // Par appli connectée : 300 messages par minute (l'appli en envoie quelques-uns) ; au-delà, déconnexion
    if (!allow("msg:" + (c.user ? c.user.id : ip), 300)) return ws.close(4029, "trop de messages");
    if (!c.user) {
      if (!allow("auth:" + ip, 20)) return ws.close(4029, "trop d'essais");
      const s = msg.type === "auth" && sessionOf(msg.token);
      if (!s) return ws.close(4001, "session inconnue");
      clearTimeout(authTimer);
      c.user = { id: s.id, name: s.name, avatar: await bot.avatarOf(s.id) };
      c.meta = { version: String((msg.meta && msg.meta.version) || "").slice(0, 20), os: String((msg.meta && msg.meta.os) || "").slice(0, 20) };
      clients.add(c);
      friends.touch(c.user);
      friends.notifyFriends(c.user.id); // « Hush ouvert »
      ws.send(JSON.stringify({ type: "hello", user: c.user, admin: isAdmin(c.user.id), role: roleOf(c.user.id) }));
      return push(c);
    }
    try {
      if (msg.type === "summon") {
        // Avec rid : l'appli attend la réponse (pour afficher pourquoi le bot ne vient pas)
        try { await bot.summon(c.user.id); if (msg.rid) ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true })); }
        catch (e) { if (!msg.rid) throw e; ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: false, error: e.message })); }
      }
      else if (msg.type === "dismiss") bot.dismiss(c.user.id);
      else if (msg.type === "beat") addMinute(c.user.id, c.user.name, c.user.avatar);
      else if (msg.type === "presence") friends.setPresence(c.user.id, msg.voice);
      else if (msg.type === "afk") { if (c.afk !== !!msg.afk) { c.afk = !!msg.afk; friends.notifyFriends(c.user.id); } }
      else if (msg.type === "report") reports.add(msg.report, c.user);
      else if (msg.type === "video") {
        // Cette appli sait afficher la vidéo des autres ; cam / screen : ce qu'elle montre en ce moment
        c.rtc = true;
        c.video = { cam: !!msg.cam, screen: !!msg.screen };
        c.lastRoom = null; // l'appli vient peut-être de redémarrer son interface : on lui redonne le salon
        pushRooms();
      }
      else if (msg.type === "rtc") {
        // Offre, réponse ou candidat WebRTC : seulement vers une appli du même salon vocal, à l'instant
        const to = [...clients].find((x) => x.cid === msg.to);
        const room = roomOf(c);
        if (!to || !c.rtc || !to.rtc || !room || roomOf(to) !== room || to.ws.readyState !== 1) return;
        const data = JSON.stringify(msg.data === undefined ? null : msg.data);
        if (data.length > 64_000) return;
        to.ws.send(`{"type":"rtc","from":${c.cid},"data":${data}}`);
      }
      else if (msg.type === "admin") {
        try {
          if (!isAdmin(c.user.id)) throw new Error("Réservé à l'administrateur.");
          if (msg.op === "clear") reports.clear();
          if (msg.op === "resetUsage") {
            // Remise à zéro du classement : uniquement sur décision d'un administrateur, avec une sauvegarde juste avant
            backupUsage();
            try { fs.writeFileSync(path.join(USAGE_BACKUPS, `usage-avant-remise-a-zero-${Date.now()}.json`), JSON.stringify(usage)); } catch {}
            usage = {};
            saveUsage(true);
            console.log("Classement remis à zéro par", c.user.id);
          }
          if (msg.op === "setRole") {
            const a = msg.arg || {};
            if (!/^\d{5,25}$/.test(String(a.id)) || !ROLES.includes(a.role)) throw new Error("Rôle ou compte invalide.");
            if (a.role === "standard") delete roles[a.id]; else roles[a.id] = a.role;
            saveRoles();
            // La personne connectée reçoit son nouveau rôle tout de suite
            for (const x of clients) if (x.user && x.user.id === a.id && x.ws.readyState === 1) x.ws.send(JSON.stringify({ type: "role", role: roleOf(a.id) }));
          }
          const data = msg.op === "reports" || msg.op === "clear" ? reports.list.slice(0, 50) : msg.op === "users" || msg.op === "setRole" ? adminUsers() : adminStats();
          ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data }));
        } catch (e) { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: false, error: e.message })); }
      }
      else if (msg.type === "friends" && msg.op === "delete") {
        // « Supprimer mes données » : compte, classement, amis et toutes les sessions de cette personne
        const id = c.user.id;
        friends.removeUser(id);
        delete usage[id];
        saveUsage();
        for (const [t, s] of Object.entries(sessions)) if (s.id === id) delete sessions[t];
        saveSessions();
        ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data: true }));
      }
      else if (msg.type === "friends" && msg.op === "invite") {
        // Inviter un ami dans son vocal : il reçoit une notification « X t'invite à rejoindre #salon » dans Hush
        try {
          if (!allow("invite:" + c.user.id, 10)) throw new Error("Trop d'invitations : attends une minute.");
          const me = friends.db[c.user.id], to = String(msg.arg || "");
          if (!me || !me.friends.includes(to)) throw new Error("Tu ne peux inviter que tes amis Hush.");
          const voice = friends.presence.get(c.user.id);
          if (!voice || voice.call || !voice.channelId) throw new Error("Rejoins d'abord un salon vocal de serveur.");
          const invite = { type: "friend-invite", from: { id: c.user.id, name: c.user.name, avatar: c.user.avatar || null }, voice, at: Date.now() };
          let sent = 0;
          for (const x of clients) if (x.user && x.user.id === to && x.ws.readyState === 1) { x.ws.send(JSON.stringify(invite)); sent++; }
          if (!sent) throw new Error("Ton ami n'a pas Hush ouvert en ce moment.");
          ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data: true }));
        } catch (e) { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: false, error: e.message })); }
      }
      else if (msg.type === "friends") {
        try {
          if (msg.op === "add" && !allow("friend-add:" + c.user.id, 20)) throw new Error("Trop d'essais : attends une minute.");
          ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data: friends.op(c.user.id, msg.op, msg.arg) }));
        }
        catch (e) { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: false, error: e.message })); }
      }
      else if (msg.type === "chat") {
        try {
          // Tchat : 10 messages par minute au plus, pour que personne ne spamme un salon avec le bot
          if (msg.op === "send" && !allow("chat:" + c.user.id, 10)) throw new Error("Doucement : 10 messages par minute au plus.");
          const data = msg.op === "send" ? await bot.chatSend(c.user.id, msg.text) : await bot.chatHistory(c.user.id);
          ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data }));
        } catch (e) { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: false, error: e.message })); }
      }
      else if (msg.type === "has-hush") {
        // Parmi ces personnes, qui a déjà Hush (pour proposer « Inviter sur Hush » aux autres)
        const known = new Set(Object.values(sessions).map((x) => x.id));
        const ids = Array.isArray(msg.ids) ? msg.ids.slice(0, 100).map(String) : [];
        ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data: ids.filter((id) => known.has(id)) }));
      }
      else if (msg.type === "home") {
        // Qui a Hush : toutes les sessions connues ; en ligne : appli ouverte en ce moment
        const hushIds = new Set(Object.values(sessions).map((x) => x.id));
        const onlineIds = new Set([...clients].map((x) => x.user && x.user.id).filter((id) => id && friends.statusOf(id) !== "offline")); // invisible : vu hors ligne
        try { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data: await bot.home(c.user.id, hushIds, onlineIds) })); }
        catch (e) { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: false, error: e.message })); }
      } else if (msg.type === "mod") {
        // Réponse ciblée (rid) : l'appli attend le résultat de cette action précise
        try { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: true, data: await bot.moderate(c.user.id, msg) })); }
        catch (e) { ws.send(JSON.stringify({ type: "mod-result", rid: msg.rid, ok: false, error: e.message })); }
      }
    } catch (e) {
      ws.send(JSON.stringify({ type: "error", message: e.message }));
    }
  });
  ws.on("close", () => {
    clearTimeout(authTimer);
    clients.delete(c);
    if (c.rtc) pushRooms();
    if (c.user && ![...clients].some((x) => x.user && x.user.id === c.user.id)) friends.setPresence(c.user.id, null);
  });
});

// Amis : le vocal vu par le bot sert de secours quand Hush de l'ami est fermé
const friends = new Friends(FRIENDS_FILE, {
  voiceOf: (id) => { const l = bot.findUser(id); return l ? { channelId: l.channel.id, guildId: l.guild.id, name: l.channel.name, guild: l.guild.name } : null; },
  isOnline: (id) => [...clients].some((x) => x.user && x.user.id === id),
  // Absent (aucune activité depuis 10 min sur tous ses PC) : « inactif » en statut automatique
  isAfk: (id) => { const mine = [...clients].filter((x) => x.user && x.user.id === id); return mine.length > 0 && mine.every((x) => x.afk); },
  notify: (id) => { for (const x of clients) if (x.user && x.user.id === id && x.ws.readyState === 1) x.ws.send(JSON.stringify({ type: "friends-changed" })); },
});

// Nouveau message dans le tchat d'un salon vocal : envoyé à ceux qui sont dans ce salon
bot.on("chat", (channelId, message) => {
  for (const c of clients) {
    const loc = c.user && bot.findUser(c.user.id);
    if (loc && loc.channel.id === channelId && c.ws.readyState === 1) c.ws.send(JSON.stringify({ type: "chat", message }));
  }
});

// Regroupe les mises à jour (les débuts/fins de parole arrivent en rafale)
let queued = false;
bot.on("change", () => {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; for (const c of clients) push(c); pushRooms(); }, 40);
});

const INVITE_PERMS = 8n; // Droits d'administrateur : le bot peut tout faire (vocal, pseudos, rôles, tchat, webhooks)
server.listen(PORT, process.env.HOST || undefined, () => {
  console.log(`Serveur Hush sur ${PUBLIC_URL} (port ${PORT})`);
  console.log(`URL de redirection à déclarer sur le portail Discord : ${REDIRECT}`);
  const invite = `https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&scope=bot%20applications.commands&permissions=${INVITE_PERMS}`;
  console.log(`Lien d'invitation du bot : ${invite}`);
  require("./awake").keepAwake();
});
bot.start().catch((e) => {
  console.error("Connexion du bot impossible :", e.message);
  process.exitCode = 1;
  bot.client.destroy();
  wss.close();
  server.close();
});
