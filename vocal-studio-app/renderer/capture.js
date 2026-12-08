/* ——— Caméra, partage d'écran et clips ———
   Discord ne laisse aucune appli (ni aucun bot) recevoir ou envoyer de la vidéo dans un appel.
   Hush affiche TA caméra et TON partage d'écran dans la scène, et les envoie aux autres utilisateurs
   Hush du salon (rtc.js) : ils voient les tiens, tu vois les leurs. Pour les membres sans Hush,
   il faut toujours activer la caméra / le partage dans Discord. */
const Cap = { cam: null, screen: null, rec: null };

const meTileId = () => (S.demo ? "me" : state.me && state.me.id);

// La caméra / l'écran d'un membre : le mien, ou celui reçu d'un ami Hush
function mediaOf(id, kind) {
  if (id === meTileId()) return Cap[kind];
  if (kind === "cam" && typeof sandbox !== "undefined" && sandbox && sandbox.cams) return FakeCam.of(id);
  return typeof remoteMedia === "function" ? remoteMedia(id, kind) : null;
}

// Appelé après chaque mise à jour des avatars : met la caméra de chacun dans sa tuile
function attachLocalMedia() {
  const me = meTileId();
  for (const t of tiles.values()) {
    const mine = t.data.id === me;
    const cam = mediaOf(t.data.id, "cam"), screen = mediaOf(t.data.id, "screen");
    let v = t.el.querySelector(".av video.tilecam");
    if (cam) {
      if (!v) {
        v = document.createElement("video");
        v.className = "tilecam";
        v.muted = true; v.autoplay = true; v.playsInline = true;
        t.el.querySelector(".av").appendChild(v);
      }
      v.classList.toggle("mirror", mine); // ta caméra en miroir, comme dans Discord
      if (v.srcObject !== cam) { v.srcObject = cam; v.play().catch(() => {}); }
    } else if (v) v.remove();
    t.el.classList.toggle("video", !!cam || !!t.data.video);
    t.el.classList.toggle("live", !!screen || !!t.data.stream);
    const vid = !!cam || !!t.data.video, live = !!screen || !!t.data.stream;
    if (t.sfxVid !== undefined && vid !== t.sfxVid) Sfx.play(vid ? "camOn" : "camOff");
    if (t.sfxLive !== undefined && live !== t.sfxLive) Sfx.play(live ? "streamOn" : "streamOff");
    t.sfxVid = vid; t.sfxLive = live;
    t.el.classList.toggle("has-feed", !!(cam || screen));
    t.el.classList.toggle("cam-on", !!cam); // caméra Hush dans l'avatar (rectangle en Cinéma 3D)
  }
  $("#camBtn").classList.toggle("on", !!Cap.cam);
  $("#shareBtn").classList.toggle("on", !!Cap.screen);
  // Une vidéo apparaît ou disparaît : la vue « stream » se met en place
  const f = featureSource(), k = f ? `${f.id}|${f.kind}` : "";
  // (aussi quand le nombre de vidéos change sans changer celle en grand : la grille de caméras doit apparaître)
  const lk = feeds().map((x) => `${x.id}|${x.kind}`).join(",");
  if (k !== featKey || lk !== attachLocalMedia.feeds || (f && f.stream !== $("#featureVideo").srcObject)) requestAnimationFrame(layout);
  attachLocalMedia.feeds = lk;
  // Mon partage d'écran : en grand dans la vue stream, sinon dans la petite fenêtre flottante
  $("#screenView").hidden = !Cap.screen || !!(f && f.kind === "screen" && f.id === meTileId());
}

async function toggleCam() {
  if (Cap.cam) {
    Cap.cam.getTracks().forEach((t) => t.stop());
    Cap.cam = null;
    rtcPublish();
    return attachLocalMedia();
  }
  try {
    Cap.cam = await navigator.mediaDevices.getUserMedia({ video: { ...(S.camDevice ? { deviceId: { exact: S.camDevice } } : {}), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false });
    Cap.cam.getVideoTracks()[0].addEventListener("ended", () => { Cap.cam = null; rtcPublish(); attachLocalMedia(); });
    rtcPublish();
    attachLocalMedia();
    showToast("Caméra allumée : les amis Hush du salon la voient (allume-la aussi dans Discord pour les autres)");
  } catch (e) {
    showToast(e.name === "NotFoundError" ? "Aucune caméra trouvée" : "Caméra indisponible (déjà utilisée par une autre appli ?)");
  }
}

// Choix de la caméra (plusieurs webcams) : la liste se remplit à l'ouverture des paramètres et quand on branche une caméra
async function fillCamDevices() {
  const sel = $("#camDevice");
  let list = [];
  try { list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch {}
  sel.textContent = "";
  const add = (v, t) => { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.appendChild(o); };
  add("", "Par défaut");
  list.forEach((d, i) => add(d.deviceId, d.label || `Caméra ${i + 1}`));
  if (S.camDevice && !list.some((d) => d.deviceId === S.camDevice)) add(S.camDevice, "Caméra débranchée");
  sel.value = S.camDevice || "";
  // La même liste, en cartes : une icône de caméra, son nom, et la caméra choisie allumée
  const box = $("#camList");
  box.textContent = "";
  for (const o of sel.options) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cam-card";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(o.value === (S.camDevice || "")));
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="12.5" height="10" rx="2.5"/><path d="M15.5 11.2 21 8v8l-5.5-3.2z"/></svg>';
    const t = document.createElement("span");
    t.innerHTML = "<b></b><small></small>";
    t.querySelector("b").textContent = o.value ? o.textContent.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "") : "Par défaut";
    t.querySelector("small").textContent = !o.value ? "Celle de Windows" : o.textContent === "Caméra débranchée" ? "Introuvable pour l'instant" : "Webcam";
    b.append(t);
    b.onclick = () => { if (sel.value === o.value) return; sel.value = o.value; sel.dispatchEvent(new Event("change")); };
    box.append(b);
  }
}
if (!MINI) {
  fillCamDevices();
  navigator.mediaDevices.addEventListener("devicechange", fillCamDevices);
  $("#camDevice").onchange = async (e) => {
    S.camDevice = e.target.value;
    save();
    $("#camList").querySelectorAll(".cam-card").forEach((b, i) => b.setAttribute("aria-checked", String($("#camDevice").options[i].value === (S.camDevice || ""))));
    // Caméra déjà allumée : on passe tout de suite sur la nouvelle
    if (Cap.cam) { await toggleCam(); await toggleCam(); }
  };
}

/* — Partage d'écran : choix de l'écran ou de la fenêtre, puis affichage dans une fenêtre flottante — */
async function toggleShare() {
  if (Cap.screen) return stopShare();
  const res = await window.studio.capture.sources();
  Share.list = res.list;
  // Linux Wayland : les réglages (qualité, son) ici, puis le sélecteur du système choisit l'écran ou la fenêtre
  Share.portal = !!res.portal;
  Share.sel = res.portal ? { id: "portal", name: "Partage d'écran" } : null;
  Share.tab = res.list.some((s) => !s.screen) ? "apps" : "screens";
  drawShare();
  $("#sharePick").hidden = false;
}
// Sélecteur façon Discord : onglets Applications / Écrans, grandes vignettes, qualité, puis « Lancer le stream »
const Share = { list: [], sel: null, tab: "apps", portal: false };
// Qualité selon l'abonnement : gratuit 720p 30 i/s, Premium 1080p 60 i/s, Limitless (et les testeurs, tant qu'ils ont
// ce rôle) 1440p 60 i/s. Le rôle vient du serveur du bot ; les administrateurs ont tout.
const SHARE_TIERS = {
  free: { res: ["720"], fps: ["30"], name: "Gratuit" },
  premium: { res: ["720", "1080"], fps: ["30", "60"], name: "Premium" },
  limitless: { res: ["720", "1080", "1440"], fps: ["30", "60"], name: "Limitless" },
};
function shareTier() {
  const i = typeof Home !== "undefined" && Home.info;
  if (!i) return "free";
  if (i.admin || i.role === "limitless" || i.role === "testeur") return "limitless";
  return i.role === "premium" ? "premium" : "free";
}
// Le réglage gardé, ramené à ce que l'abonnement permet (l'ancien choix « Source » devient le plus haut permis)
function shareQuality() {
  const t = SHARE_TIERS[shareTier()];
  const res = t.res.includes(String(S.shareRes)) ? String(S.shareRes) : t.res[t.res.length - 1];
  const fps = t.fps.includes(String(S.shareFps)) ? String(S.shareFps) : t.fps[t.fps.length - 1];
  return { res, fps, tier: t };
}
function drawShare() {
  $("#shareTabs").querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", b.dataset.st === Share.tab));
  const grid = $("#shareGrid");
  grid.textContent = "";
  $("#shareTabs").hidden = Share.portal;
  const list = Share.list.filter((s) => (Share.tab === "screens") === s.screen);
  if (Share.portal) { const p = document.createElement("p"); p.className = "hint"; p.style.gridColumn = "1 / -1"; p.textContent = "Choisis ta qualité, puis « Lancer le stream » : ton système te demandera quel écran ou quelle fenêtre partager."; grid.appendChild(p); }
  else if (!list.length) { const p = document.createElement("p"); p.className = "hint"; p.textContent = Share.tab === "screens" ? "Aucun écran trouvé." : "Aucune fenêtre ouverte à partager."; grid.appendChild(p); }
  list.forEach((s, i) => {
    const b = document.createElement("button");
    b.className = "share-src" + (Share.sel === s ? " on" : "");
    const img = document.createElement("img");
    img.src = s.thumb; img.alt = "";
    const cap = document.createElement("div");
    cap.className = "share-cap";
    if (s.icon) { const ic = document.createElement("img"); ic.className = "share-ic"; ic.src = s.icon; ic.alt = ""; cap.appendChild(ic); }
    const span = document.createElement("span");
    span.textContent = s.screen ? `Écran ${i + 1}` : s.name;
    cap.appendChild(span);
    b.append(img, cap);
    b.onclick = () => { Share.sel = s; drawShare(); };
    b.ondblclick = () => { Share.sel = s; goShare(); };
    grid.appendChild(b);
  });
  $("#shareGo").disabled = !Share.sel;
  const q = shareQuality();
  for (const [id, k, list] of [["#shareRes", "res", q.tier.res], ["#shareFps", "fps", q.tier.fps]]) $(id).querySelectorAll("button").forEach((x) => {
    const ok = list.includes(x.dataset.v);
    x.setAttribute("aria-pressed", x.dataset.v === q[k]);
    x.disabled = !ok;
    x.title = ok ? "" : x.dataset.v === "1440" ? "Avec Limitless" : "Avec Premium ou Limitless";
  });
  $("#shareTier").textContent = `Abonnement ${q.tier.name} : jusqu'à ${q.tier.res[q.tier.res.length - 1]}p ${q.tier.fps[q.tier.fps.length - 1]} i/s` + (shareTier() === "limitless" ? "" : shareTier() === "premium" ? " · 1440p avec Limitless" : " · 1080p 60 i/s avec Premium, 1440p avec Limitless");
}
function goShare() { if (Share.sel) startShare(Share.sel); }
$("#shareTabs").querySelectorAll("button").forEach((b) => (b.onclick = () => { Share.tab = b.dataset.st; drawShare(); }));
for (const [id, k] of [["#shareRes", "shareRes"], ["#shareFps", "shareFps"]]) $(id).querySelectorAll("button").forEach((b) => (b.onclick = () => { if (b.disabled) return; S[k] = b.dataset.v; save(); drawShare(); }));
$("#shareGo").onclick = goShare;
$("#sharePickClose").onclick = () => ($("#sharePick").hidden = true);

async function startShare(src) {
  $("#sharePick").hidden = true;
  const audio = $("#shareAudio").getAttribute("aria-checked") === "true";
  try {
    await window.studio.capture.pick({ id: src.id, audio });
    // Qualité choisie dans le sélecteur (comme « Résolution » et « Images/s » de Discord)
    const q = shareQuality(), res = q.res, fps = +q.fps;
    const size = res === "720" ? { width: { max: 1280 }, height: { max: 720 } } : res === "1080" ? { width: { max: 1920 }, height: { max: 1080 } } : { width: { max: 2560 }, height: { max: 1440 } };
    Cap.screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: fps, ...size }, audio });
  } catch {
    window.studio.capture.pick(null);
    return showToast("Partage d'écran impossible");
  }
  // On n'écoute pas le son partagé ici (il joue déjà sur le PC) : il ne sert qu'aux clips
  const v = $("#screenVideo");
  v.srcObject = Cap.screen;
  v.play().catch(() => {});
  $("#screenTitle").textContent = src.name;
  const track = Cap.screen.getVideoTracks()[0];
  track.contentHint = "detail"; // texte net plutôt que fluidité
  track.addEventListener("ended", stopShare);
  rtcPublish();
  attachLocalMedia();
}
function stopShare() {
  if (Cap.screen) Cap.screen.getTracks().forEach((t) => t.stop());
  Cap.screen = null;
  $("#screenVideo").srcObject = null;
  rtcPublish();
  attachLocalMedia();
}
$("#screenStop").onclick = stopShare;

// Fenêtre de partage : on la déplace par son bandeau, on la redimensionne par le coin
(() => {
  const box = $("#screenView"), bar = $("#screenBar");
  let d = null;
  bar.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    e.stopPropagation();
    bar.setPointerCapture(e.pointerId);
    d = { x: e.clientX, y: e.clientY, l: box.offsetLeft, t: box.offsetTop };
  });
  bar.addEventListener("pointermove", (e) => {
    if (!d) return;
    const p = box.offsetParent;
    box.style.left = Math.max(0, Math.min(p.clientWidth - box.offsetWidth, d.l + e.clientX - d.x)) + "px";
    box.style.top = Math.max(0, Math.min(p.clientHeight - box.offsetHeight, d.t + e.clientY - d.y)) + "px";
  });
  bar.addEventListener("pointerup", () => (d = null));
  box.addEventListener("pointerdown", (e) => e.stopPropagation());
})();

/* — Clips (Hush Preview) : comme Medal, Hush enregistre en continu et F9 garde les dernières secondes —
   Le replay tourne en mémoire (rien n'est écrit tant qu'on ne demande pas de clip). F9 marche même en plein jeu
   (raccourci global). Le fichier WebM est écrit dans Vidéos\Hush.
   Comment : un seul enregistreur, un morceau par seconde. Le tout premier morceau contient l'en-tête du fichier ;
   chaque « cluster » WebM commence sur une image clé. Un clip = l'en-tête + les clusters des N dernières secondes. */
const Replay = { rec: null, stream: null, head: null, chunks: [], on: false, saving: false };
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75]; // identifiant d'un cluster WebM
function findCluster(u8, from = 0) {
  for (let i = from; i + 3 < u8.length; i++) if (u8[i] === 0x1f && u8[i + 1] === 0x43 && u8[i + 2] === 0xb6 && u8[i + 3] === 0x75) return i;
  return -1;
}
// Clips retirés de Hush (et de Hush Preview) : le code reste là, éteint, pour un futur logiciel à part
const CLIPS_ON = false;
async function replayStart() {
  if (Replay.on || !CLIPS_ON) return;
  const audio = !!S.clipAudio;
  let stream;
  try {
    // Source : tout l'écran principal (le jeu), ou seulement la fenêtre Hush
    let id = "self";
    if (S.clipSource !== "hush") {
      const r = await window.studio.capture.sources();
      const scr = (r.list || []).find((s) => s.screen);
      if (scr) id = scr.id;
    }
    await window.studio.capture.pick({ id, audio });
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60, width: { max: 1920 }, height: { max: 1080 } }, audio });
  } catch {
    window.studio.capture.pick(null);
    showToast("Replay impossible : la capture d'écran a été refusée");
    return replayUi();
  }
  const type = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  // Une image clé toutes les secondes : un clip peut commencer presque n'importe quand, sans image cassée au début
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10_000_000, videoKeyFrameIntervalDuration: 1000 });
  Object.assign(Replay, { rec, stream, head: null, chunks: [], on: true });
  rec.ondataavailable = async (e) => {
    if (!e.data.size) return;
    const u8 = new Uint8Array(await e.data.arrayBuffer());
    const at = Date.now();
    if (!Replay.head) {
      // Premier morceau : tout ce qui précède le premier cluster est l'en-tête (pistes, codecs)
      const c = findCluster(u8);
      Replay.head = c > 0 ? u8.slice(0, c) : u8;
      if (c > 0) Replay.chunks.push({ at, u8: u8.slice(c), cluster: 0 });
    } else Replay.chunks.push({ at, u8, cluster: findCluster(u8) });
    // On garde la durée choisie + 5 s de marge
    const keep = (+S.clipLen || 30) * 1000 + 5000;
    while (Replay.chunks.length && at - Replay.chunks[0].at > keep) Replay.chunks.shift();
  };
  stream.getVideoTracks()[0].addEventListener("ended", replayStop);
  rec.start(1000);
  replayUi();
}
function replayStop() {
  if (!Replay.on) return;
  try { if (Replay.rec.state !== "inactive") Replay.rec.stop(); } catch {}
  Replay.stream.getTracks().forEach((t) => t.stop());
  Object.assign(Replay, { rec: null, stream: null, head: null, chunks: [], on: false });
  replayUi();
}
// F9 / bouton : garde les N dernières secondes
async function saveClip() {
  if (!CLIPS_ON) return;
  if (!Replay.on) { await replayStart(); return showToast(`Replay lancé : F9 gardera les ${+S.clipLen || 30} dernières secondes`); }
  if (Replay.saving || !Replay.head) return;
  Replay.saving = true;
  // Le morceau en cours est récupéré tout de suite, pour que le clip aille jusqu'à maintenant
  try { Replay.rec.requestData(); } catch {}
  await new Promise((r) => setTimeout(r, 250));
  const want = Date.now() - (+S.clipLen || 30) * 1000;
  const list = Replay.chunks;
  // On démarre sur le dernier cluster (image clé) d'avant le début voulu
  let i = list.length - 1;
  while (i > 0 && (list[i].at > want || list[i].cluster < 0)) i--;
  while (i < list.length && list[i].cluster < 0) i++;
  if (i >= list.length) { Replay.saving = false; return showToast("Pas encore assez d'images pour un clip"); }
  const id = await window.studio.clip.begin();
  await window.studio.clip.chunk(id, Replay.head.slice().buffer);
  await window.studio.clip.chunk(id, list[i].u8.slice(list[i].cluster).buffer);
  for (let k = i + 1; k < list.length; k++) await window.studio.clip.chunk(id, list[k].u8.slice().buffer);
  const file = await window.studio.clip.end(id);
  Replay.saving = false;
  if (file) {
    Cap.lastClip = file;
    flashClip();
    showToast("Clip enregistré dans Vidéos\\Hush · clique ici pour l'ouvrir");
    $("#toast").onclick = () => window.studio.clip.show(file);
    setTimeout(() => ($("#toast").onclick = null), 6000);
  }
}
function flashClip() { const b = $("#clipBtn"); b.classList.remove("saved"); void b.offsetWidth; b.classList.add("saved"); }
function replayUi() {
  $("#clipBtn").classList.toggle("rec", Replay.on);
  $("#clipBtn").title = Replay.on ? `Clip (F9) : garde les ${+S.clipLen || 30} dernières secondes` : "Clip (F9) : lance le replay";
  $("#replayOn").setAttribute("aria-checked", Replay.on);
}

$("#camBtn").onclick = toggleCam;
$("#shareBtn").onclick = toggleShare;
$("#clipBtn").onclick = saveClip;
$("#shareAudio").onclick = (e) => e.currentTarget.setAttribute("aria-checked", e.currentTarget.getAttribute("aria-checked") !== "true");
$("#openClips").onclick = () => window.studio.clip.show(Cap.lastClip || "");
// Clips : seulement dans Hush Preview (pour les autres, le bouton et les réglages disparaissent)
if (!CLIPS_ON) document.body.classList.add("no-clips");
// Petite étiquette PREVIEW dans la barre du haut : on sait toujours quelle version est ouverte
if (window.studio.preview && !MINI) { const pv = document.createElement("i"); pv.className = "pv-badge"; pv.textContent = "PREVIEW"; document.querySelector(".titlebar .chan").appendChild(pv); }
if (CLIPS_ON && !MINI) {
  window.studio.clip.onHotkey(saveClip);
  $("#replayOn").onclick = () => (Replay.on ? replayStop() : replayStart());
  for (const [id, k] of [["#clipLenSeg", "clipLen"], ["#clipSrcSeg", "clipSource"]]) $(id).querySelectorAll("button").forEach((b) => (b.onclick = () => { S[k] = b.dataset.v; save(); clipSegs(); if (k === "clipSource" && Replay.on) { replayStop(); replayStart(); } }));
  const clipSegs = () => { for (const [id, k, d] of [["#clipLenSeg", "clipLen", "30"], ["#clipSrcSeg", "clipSource", "screen"]]) $(id).querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.v === String(S[k] || d))); };
  clipSegs();
  replayUi();
  if (S.replayAuto) replayStart();
}

/* — Fausse caméra des invités (mode Personnalisation) —
   Pour régler la vue caméra sans vraie webcam : chaque invité choisi reçoit une petite vidéo animée (sa couleur,
   une silhouette qui bouge, son pseudo), dessinée dans un canvas. Rien n'est envoyé : c'est le vocal simulé. */
const FakeCam = {
  list: new Map(), // id → { canvas, stream, name, hue }
  timer: null,
  of(id) {
    const guests = state.members.filter((m) => m.id !== meTileId());
    const i = guests.findIndex((m) => m.id === id);
    if (i < 0 || (sandbox.cams === "half" && i % 2)) return null;
    let f = this.list.get(id);
    if (!f) {
      const canvas = document.createElement("canvas");
      canvas.width = 320; canvas.height = 180;
      f = { canvas, stream: canvas.captureStream(15), name: guests[i].name, hue: hue(id), seed: Math.random() * 6 };
      this.list.set(id, f);
      this.draw(f, performance.now());
      if (!this.timer) this.timer = setInterval(() => { const t = performance.now(); for (const x of this.list.values()) this.draw(x, t); }, 66);
    }
    return f.stream;
  },
  draw(f, t) {
    const g = f.canvas.getContext("2d"), W = 320, H = 180, s = t / 1000 + f.seed;
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, `hsl(${f.hue} 45% 30%)`); bg.addColorStop(1, `hsl(${(f.hue + 40) % 360} 50% 16%)`);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // Silhouette qui bouge un peu, comme quelqu'un devant sa webcam
    const x = W / 2 + Math.sin(s * 0.9) * 18, y = H * 0.48 + Math.sin(s * 1.7) * 4;
    g.fillStyle = `hsl(${f.hue} 35% 72%)`;
    g.beginPath(); g.arc(x, y - 18, 30, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(x, H + 10, 72, 62, 0, Math.PI, 0); g.fill();
    g.fillStyle = "rgba(255,255,255,.85)"; g.font = "600 15px system-ui, sans-serif"; g.textBaseline = "top";
    g.fillText(f.name + " · caméra test", 10, 10);
  },
  stop() {
    clearInterval(this.timer); this.timer = null;
    for (const f of this.list.values()) f.stream.getTracks().forEach((tr) => tr.stop());
    this.list.clear();
  },
};
if (!MINI) $("#sandboxCams").onclick = () => {
  const next = { "": "half", half: "all", all: "" }[sandbox.cams || ""];
  sandbox.cams = next;
  FakeCam.stop(); // on repart de zéro : les vidéos se recréent pour les invités choisis
  $("#sandboxCams").textContent = "Caméras : " + ({ half: "un sur deux", all: "tous", "": "aucune" })[next];
  $("#sandboxCams").classList.toggle("on", !!next);
  attachLocalMedia();
};
