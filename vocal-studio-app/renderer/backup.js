/* ——— Sauvegarde du compte ———
   Réglages, préréglages, profils, favoris, historique et langue sont envoyés sur le serveur du bot, rangés par compte
   Discord, pour tout retrouver en changeant de PC. Jamais de jeton ni de secret : seulement ce que la fenêtre garde.
   Règle d'or : rien n'est envoyé tant que la sauvegarde du compte connecté n'a pas été vérifiée, sinon un PC neuf
   (réglages par défaut) écraserait celle de l'ancien PC. */
const Backup = (() => {
  const META_KEY = "hush-backup"; // { checked: [idDiscord…], at: date de la dernière sauvegarde, restored: bool }
  const LOCAL_KEYS = ["camDevice", "demo", "tab"]; // propres à ce PC : jamais envoyés, jamais remplacés
  const meta = (() => { try { return { checked: [], ...JSON.parse(localStorage.getItem(META_KEY) || "{}") }; } catch { return { checked: [] }; } })();
  const saveMeta = () => { try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch {} };
  let id = null, linked = null, error = null, dirty = false, timer = null, busy = false, lastPush = 0;
  // Envois automatiques : au plus un toutes les 3 minutes (le serveur en accepte 30 par heure). La fermeture et
  // « Sauvegarder maintenant » passent toujours, pour ne jamais perdre les derniers réglages.
  const GAP = 180_000;
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(() => push(), ms); };

  const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
  const strip = (s) => {
    if (!s || typeof s !== "object") return s;
    const o = { ...s };
    for (const k of LOCAL_KEYS) delete o[k];
    if (o.ov) { o.ov = { ...o.ov }; delete o.ov.screen; }
    return o;
  };

  // Le paquet envoyé : { v, settings, profiles, lang }
  function bundle() {
    const profiles = read("hush-profiles");
    if (profiles && profiles.list) for (const n of Object.keys(profiles.list)) profiles.list[n] = strip(profiles.list[n]);
    let lang = null;
    try { lang = localStorage.getItem("hush-lang"); } catch {}
    return { v: 1, settings: strip(read("vocal-studio") || S), profiles, lang };
  }

  // PC vierge : aucun compte vérifié ici, et rien de personnel (historique, préréglages, favoris, autres profils)
  function fresh() {
    const p = read("hush-profiles");
    return !meta.checked.length && !(S.history || []).length && !(S.userPresets || []).length && !(S.favChans || []).length
      && !(p && p.list && Object.keys(p.list).length > 1);
  }

  // Remplace les réglages de ce PC par la sauvegarde (en gardant ce qui est propre au PC), puis recharge la fenêtre
  // (le compte est marqué vérifié avant : au rechargement, plus rien n'est demandé)
  function apply(data) {
    if (!data || typeof data !== "object") return;
    window.__hushRestoring = true; // save() et les profils n'écrivent plus rien jusqu'au rechargement
    const keep = {};
    for (const k of LOCAL_KEYS) keep[k] = S[k];
    const settings = { ...(data.settings || {}), ...keep, ov: { ...((data.settings || {}).ov || {}), screen: S.ov ? S.ov.screen : 0 } };
    try {
      localStorage.setItem("vocal-studio", JSON.stringify(settings));
      if (data.profiles) localStorage.setItem("hush-profiles", JSON.stringify(data.profiles)); else localStorage.removeItem("hush-profiles");
      if (data.lang) localStorage.setItem("hush-lang", data.lang);
    } catch { window.__hushRestoring = false; showToast("Sauvegarde trop lourde pour ce PC."); return; }
    meta.checked = [...new Set([...meta.checked, id])];
    meta.restored = true;
    saveMeta();
    window.studio.win.reload(); // location.reload est bloqué par la protection will-navigate de la fenêtre
  }

  async function push(force = false) {
    clearTimeout(timer);
    if (!id || !meta.checked.includes(id) || window.__hushRestoring) return;
    if (busy) return later(5000);
    if (!force && Date.now() - lastPush < GAP) return later(lastPush + GAP - Date.now());
    busy = true; dirty = false; lastPush = Date.now();
    const r = await window.studio.backup.push(bundle(), id);
    busy = false;
    if (r.unlinked) { linked = false; id = null; }
    else if (r.recheck) { id = null; dirty = true; check(); } // un autre compte est connecté : on vérifie avant tout envoi
    else if (r.error) { error = r.error; dirty = true; }
    else { error = null; meta.at = r.at; saveMeta(); }
    render();
    return r;
  }

  function changed() {
    if (MINI || window.__hushRestoring) return;
    dirty = true;
    later(Math.max(5000, lastPush + GAP - Date.now()));
  }

  // Petite fenêtre « Récupérer ta sauvegarde ? » quand ce PC a déjà ses propres réglages
  function ask(at) {
    document.querySelector(".backup-ask")?.remove();
    const box = document.createElement("div");
    box.className = "backup-ask glass";
    box.setAttribute("role", "dialog");
    const t = document.createElement("strong");
    t.textContent = `Récupérer ta sauvegarde du ${new Date(at).toLocaleDateString("fr-FR")} ?`;
    const p = document.createElement("p");
    p.textContent = "Ce PC a déjà ses propres réglages. Récupérer remplace ceux de ce PC par ceux de ton compte.";
    const row = document.createElement("div");
    const yes = document.createElement("button"); yes.className = "ghost"; yes.textContent = "Récupérer";
    const no = document.createElement("button"); no.className = "ghost"; no.textContent = "Garder ce PC";
    row.append(yes, no);
    box.append(t, p, row);
    document.body.append(box);
    return new Promise((ok) => { yes.onclick = () => { box.remove(); ok(true); }; no.onclick = () => { box.remove(); ok(false); }; });
  }

  // À la connexion (et au démarrage) : qui est connecté, et que faire de sa sauvegarde
  async function check() {
    if (MINI) return;
    const r = await window.studio.backup.check(fresh());
    if (r.unlinked) { linked = false; id = null; return render(); }
    if (r.error) { error = r.error; return render(); }
    linked = true; error = null; id = r.id;
    if (!meta.checked.includes(id)) {
      if (r.action === "restore") return apply(r.data);
      if (r.action === "ask" && (await ask(r.at))) return apply(r.data);
      meta.checked = [...new Set([...meta.checked, id])];
      saveMeta();
      dirty = true;
    }
    if (r.at && !meta.at) { meta.at = r.at; saveMeta(); }
    render();
    if (dirty) push(true);
  }

  // Bloc « Sauvegarde » de Paramètres › Compte
  function render() {
    const info = $("#backupInfo");
    if (!info) return;
    const on = linked && id;
    $("#backupNow").hidden = !on;
    $("#backupDelete").hidden = !on;
    info.textContent = error || (linked === false ? "Lie ton compte au bot Hush pour sauvegarder tes réglages et les retrouver sur un autre PC."
      : meta.at ? `Dernière sauvegarde : ${new Date(meta.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : "Pas encore de sauvegarde.");
  }

  if (!MINI) {
    $("#backupNow").onclick = async () => { const r = await push(true); showToast(!r ? "Lie ton compte au bot Hush pour sauvegarder tes réglages et les retrouver sur un autre PC." : r.error || "Sauvegarde envoyée."); };
    $("#backupDelete").onclick = async (e) => {
      const b = e.currentTarget;
      if (!b.dataset.sure) { b.dataset.sure = "1"; showToast("Clique encore pour supprimer ta sauvegarde. C'est définitif."); setTimeout(() => delete b.dataset.sure, 5000); return; }
      delete b.dataset.sure;
      const r = await window.studio.backup.remove();
      if (!r.error) { meta.at = null; saveMeta(); }
      showToast(r.error || "Sauvegarde supprimée.");
      render();
    };
    window.studio.backup.onRecheck(check);
    addEventListener("beforeunload", () => { if (dirty) push(true); });
    if (meta.restored) { meta.restored = false; saveMeta(); setTimeout(() => showToast("Sauvegarde récupérée."), 800); }
    render();
    setTimeout(check, 1500);
  }

  return { changed, check, bundle };
})();
