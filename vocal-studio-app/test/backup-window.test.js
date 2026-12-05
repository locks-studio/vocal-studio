// Sauvegarde côté fenêtre (renderer/backup.js) avec de faux minuteurs et un faux Hush. Lancer : node test/backup-window.test.js
const assert = require("assert");
const fs = require("fs"), path = require("path"), vm = require("vm");

let now = 0;
const timers = [];
const setTimeout = (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; };
const clearTimeout = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
async function advance(ms) {
  const end = now + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const t = timers[0];
    if (!t || t.at > end) break;
    timers.shift(); now = t.at; await t.fn();
    await new Promise((r) => setImmediate(r));
  }
  now = end;
  await new Promise((r) => setImmediate(r));
}

const store = new Map();
const pushes = [];
const els = {};
const el = (id) => (els[id] ||= { id, hidden: false, textContent: "", dataset: {}, onclick: null });
const unload = [];
const ctx = {
  console, JSON, Date: class extends Date { static now() { return now; } }, Promise, Set, Object,
  setTimeout, clearTimeout,
  MINI: false,
  S: { history: [], userPresets: [], favChans: [], ov: { screen: 0 } },
  $: (sel) => el(sel.slice(1)),
  showToast: () => {},
  addEventListener: (type, fn) => { if (type === "beforeunload") unload.push(fn); },
  document: { querySelector: () => null, createElement: () => ({}) },
  localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
};
ctx.window = ctx;
ctx.window.studio = {
  backup: {
    check: async () => ({ id: "111111111111111111", action: "upload" }),
    push: async (data, id) => { pushes.push({ at: now, id }); return { at: now }; },
    remove: async () => ({ ok: true }),
    onRecheck: () => {},
  },
  win: { reload: () => {} },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "renderer", "backup.js"), "utf8") + ";this.Backup = Backup;", ctx);

(async () => {
  // Démarrage : vérification puis premier envoi (pas de sauvegarde sur le serveur)
  await advance(2000);
  assert.equal(pushes.length, 1, "premier envoi après la vérification");

  // Beaucoup de changements à la suite : au plus un envoi automatique toutes les 3 minutes
  for (let i = 0; i < 20; i++) { ctx.Backup.changed(); await advance(10_000); } // 20 changements sur ~3 min 20 s
  assert.equal(pushes.length, 2, "un seul envoi automatique en plus sur ces 3 min 20 s");
  for (let i = 1; i < pushes.length; i++) assert(pushes[i].at - pushes[i - 1].at >= 180_000, "au moins 3 min entre deux envois automatiques");

  // Sur une heure de réglages continus : bien en dessous de la limite du serveur (30 par heure)
  const before = pushes.length;
  for (let i = 0; i < 360; i++) { ctx.Backup.changed(); await advance(10_000); }
  assert(pushes.length - before <= 21, `trop d'envois en une heure : ${pushes.length - before}`);

  // À la fermeture : l'envoi part tout de suite, même juste après un autre
  ctx.Backup.changed();
  const n = pushes.length;
  unload.forEach((f) => f());
  await advance(0);
  assert.equal(pushes.length, n + 1, "envoi immédiat à la fermeture");

  // Toujours pour le compte vérifié
  assert(pushes.every((p) => p.id === "111111111111111111"));
  console.log("backup (fenêtre) : OK");
})().catch((e) => { console.error(e); process.exit(1); });
