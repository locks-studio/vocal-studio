/* ——— Caméras et partages d'écran entre amis Hush (WebRTC) ———
   Discord ne donne la vidéo d'un appel à aucune appli. Entre utilisateurs Hush d'un même salon vocal,
   on la fait donc passer à côté : le serveur du bot présente les applis du salon (il vérifie lui-même qui
   est dans quel salon) et relaie seulement la poignée de main ; l'image va ensuite directement d'un PC
   à l'autre, chiffrée par WebRTC, sans passer par le serveur.
   Il faut être connecté au serveur Hush (compte Discord lié). */
const Rtc = {
  me: 0,
  room: [],            // [{ cid, id, cam, screen }] les autres applis Hush du salon
  peers: new Map(),    // cid → connexion (avec les flux reçus : streams.cam / streams.screen)
};
// STUN : sert seulement à trouver l'adresse publique de chacun (aucune image ne passe par là)
const RTC_ICE = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];

// Le flux d'un membre, s'il le montre en ce moment (le serveur dit ce que chacun partage)
function remoteMedia(id, kind) {
  for (const p of Rtc.peers.values()) {
    const r = Rtc.room.find((x) => x.cid === p.cid);
    const s = p.streams[kind];
    // On ne regarde plus « muted » : WebRTC coupe la piste quand l'image ne bouge pas (écran fixe), et le stream
    // disparaissait puis revenait toutes les quelques secondes (ou passait au noir). Seul l'arrêt réel compte.
    if (r && r.id === id && r[kind] && s && s.getVideoTracks().some((t) => t.readyState === "live")) return s;
  }
  return null;
}

// Ma caméra ou mon écran change : le serveur prévient les autres, et chaque connexion suit
function rtcPublish() {
  if (MINI) return;
  window.studio.video.state({ cam: !!Cap.cam, screen: !!Cap.screen });
  rtcSyncRoom();
}

function rtcLocalKinds() {
  const k = {};
  if (Cap.cam) k[Cap.cam.id] = "cam";
  if (Cap.screen) k[Cap.screen.id] = "screen";
  return k;
}

function rtcSend(p, data) { window.studio.video.rtc(p.cid, data); }

function rtcPeer(cid) {
  let p = Rtc.peers.get(cid);
  if (p) return p;
  const pc = new RTCPeerConnection({ iceServers: RTC_ICE });
  // « Négociation parfaite » : en cas d'offres croisées, l'appli au plus grand numéro cède
  p = { cid, pc, polite: Rtc.me > cid, making: false, ignore: false, kinds: {}, sent: { cam: null, screen: null }, streams: { cam: null, screen: null } };
  Rtc.peers.set(cid, p);
  pc.onnegotiationneeded = async () => {
    try {
      p.making = true;
      await pc.setLocalDescription();
      rtcSend(p, { desc: pc.localDescription.toJSON(), kinds: rtcLocalKinds() });
    } catch {} finally { p.making = false; }
  };
  pc.onicecandidate = (e) => { if (e.candidate) rtcSend(p, { cand: e.candidate.toJSON() }); };
  pc.ontrack = (e) => {
    const stream = e.streams[0];
    if (!stream) return;
    p.streams[p.kinds[stream.id] === "screen" ? "screen" : "cam"] = stream;
    const refresh = () => { attachLocalMedia(); streamAudioSync(); };
    e.track.addEventListener("unmute", refresh);
    e.track.addEventListener("mute", refresh);
    e.track.addEventListener("ended", refresh);
    stream.addEventListener("removetrack", refresh);
    refresh();
  };
  pc.onconnectionstatechange = () => {
    // Coupure réseau : on repart de zéro (l'autre côté fera pareil)
    if (pc.connectionState === "failed") { rtcDrop(cid); rtcSyncRoom(); }
  };
  return p;
}

function rtcDrop(cid) {
  const p = Rtc.peers.get(cid);
  if (!p) return;
  Rtc.peers.delete(cid);
  try { p.pc.close(); } catch {}
  attachLocalMedia();
}

// Débit maximum de l'image du partage d'écran selon la qualité choisie (sans ça, WebRTC reste vers 2,5 Mb/s et la
// 1080p / 1440p était floue)
const RTC_BITRATE = { 720: 2_500_000, 1080: 6_000_000, 1440: 10_000_000 };
function rtcTune(sender, kind) {
  try {
    const prm = sender.getParameters();
    if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
    const q = kind === "screen" && typeof shareQuality === "function" ? shareQuality() : null;
    prm.encodings[0].maxBitrate = q ? RTC_BITRATE[q.res] || 6_000_000 : 1_500_000;
    if (q) prm.encodings[0].maxFramerate = +q.fps;
    prm.degradationPreference = kind === "screen" ? "maintain-resolution" : "balanced";
    sender.setParameters(prm).catch(() => {});
  } catch {}
}
// Envoie à une connexion exactement ce que je montre : l'image, et le son du partage d'écran s'il y en a
// (la voix, elle, passe par Discord)
function rtcTracks(p) {
  for (const kind of ["cam", "screen"]) {
    const stream = Cap[kind];
    if (p.sent[kind] && p.sent[kind].stream === stream) continue;
    if (p.sent[kind]) { for (const sd of p.sent[kind].senders) { try { p.pc.removeTrack(sd); } catch {} } p.sent[kind] = null; }
    const track = stream && stream.getVideoTracks()[0];
    if (!track) continue;
    const senders = [p.pc.addTrack(track, stream)];
    rtcTune(senders[0], kind);
    if (kind === "screen") for (const a of stream.getAudioTracks()) senders.push(p.pc.addTrack(a, stream));
    p.sent[kind] = { stream, senders };
  }
}

// Qui est dans le salon : on se connecte à chacun dès que l'un des deux montre quelque chose
function rtcSyncRoom() {
  const mine = !!(Cap.cam || Cap.screen);
  const want = new Set();
  for (const r of Rtc.room) {
    if (!mine && !r.cam && !r.screen) continue;
    want.add(r.cid);
    rtcTracks(rtcPeer(r.cid));
  }
  for (const cid of [...Rtc.peers.keys()]) if (!want.has(cid)) rtcDrop(cid);
  rtcWatchSync();
}

/* — Qui regarde mon stream (comme sur Discord) —
   Chaque appli dit aux autres si elle affiche leur partage d'écran en grand en ce moment (fenêtre visible,
   stream ni masqué ni réduit). Je vois donc qui me regarde dans la fenêtre de mon stream, et l'overlay met un
   petit œil sur leur avatar. Le serveur relaie le message tel quel, comme la poignée de main. */
function rtcWatching(id) {
  if (document.hidden || typeof featureSource !== "function") return false;
  const f = featureSource();
  return !!(f && f.kind === "screen" && f.id === id && !$("#feature").hidden);
}
function rtcWatchSync() {
  for (const p of Rtc.peers.values()) {
    const r = Rtc.room.find((x) => x.cid === p.cid);
    const w = !!(r && r.screen && rtcWatching(r.id));
    if (w !== p.sentWatch) { p.sentWatch = w; rtcSend(p, { watch: w }); }
  }
  // Ceux qui regardent mon écran : seulement tant que je partage
  const ids = Cap.screen ? [...Rtc.peers.values()].filter((p) => p.watchingMe).map((p) => (Rtc.room.find((x) => x.cid === p.cid) || {}).id).filter(Boolean) : [];
  const key = [...new Set(ids)].join(",");
  if (key === Rtc.watchKey) return;
  Rtc.watchKey = key;
  try { localStorage.setItem("hush-watchers", key); } catch {} // l'overlay le lit (même stockage, autre fenêtre)
  drawWatchers(key ? key.split(",") : []);
}
// Dans la fenêtre de mon stream (et sur le cadre en grand quand c'est mon écran) : un œil, le nombre, les avatars
function drawWatchers(ids) {
  for (const box of document.querySelectorAll(".watchers")) {
    box.textContent = "";
    box.hidden = !ids.length;
    if (!ids.length) continue;
    box.title = "Regardent ton stream : " + ids.map((id) => (tiles.get(id) || { data: {} }).data.name || "?").join(", ");
    box.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>');
    const n = document.createElement("b"); n.textContent = ids.length; box.append(n);
    for (const id of ids.slice(0, 6)) {
      const im = document.createElement("img"); im.alt = "";
      im.src = (tiles.get(id) && tiles.get(id).data.avatar) || "assets/discord-logo.png";
      box.append(im);
    }
  }
}
if (!MINI) document.addEventListener("visibilitychange", () => rtcWatchSync());

if (!MINI) {
  window.studio.video.onSignal(async (m) => {
    if (m.type === "video-room") {
      Rtc.me = m.me;
      Rtc.room = Array.isArray(m.peers) ? m.peers : [];
      // Interface tout juste (re)chargée : les autres gardent peut-être une connexion vers l'ancienne page
      if (!Rtc.started) { Rtc.started = true; for (const r of Rtc.room) window.studio.video.rtc(r.cid, { reset: true }); }
      rtcSyncRoom();
      attachLocalMedia();
      return;
    }
    // Message WebRTC d'une autre appli du salon
    const d = m.data || {};
    if (!Rtc.room.some((x) => x.cid === m.from)) return; // pas (ou plus) dans mon salon
    if (d.reset) { rtcDrop(m.from); return rtcSyncRoom(); }
    if (d.watch !== undefined) { rtcPeer(m.from).watchingMe = !!d.watch; rtcWatchSync(); return; }
    const p = rtcPeer(m.from);
    const pc = p.pc;
    try {
      if (d.desc) {
        const collision = d.desc.type === "offer" && (p.making || pc.signalingState !== "stable");
        p.ignore = !p.polite && collision;
        if (p.ignore) return;
        if (d.kinds && typeof d.kinds === "object") Object.assign(p.kinds, d.kinds);
        await pc.setRemoteDescription(d.desc);
        if (d.desc.type === "offer") {
          rtcTracks(p);
          await pc.setLocalDescription();
          rtcSend(p, { desc: pc.localDescription.toJSON(), kinds: rtcLocalKinds() });
        }
      } else if (d.cand) {
        try { await pc.addIceCandidate(d.cand); } catch (e) { if (!p.ignore) throw e; }
      }
    } catch (e) { console.warn("Vidéo Hush :", e.message); }
  });
  // Au démarrage (ou après un rechargement) : le serveur renvoie le salon
  window.studio.video.state({ cam: false, screen: false });
}

/* — Le son des streams (partage d'écran avec « Son du PC ») —
   Il se joue tout seul, comme sur Discord, tant que le stream n'est pas masqué. Volume pour chaque personne :
   depuis le stream en grand, ou clic droit sur la personne (0 à 100 %, gardé d'une fois sur l'autre). */
const StreamAudio = new Map(); // id → élément audio
function streamVolume(id) { const v = (S.streamVol || {})[id]; return typeof v === "number" ? Math.max(0, Math.min(1, v)) : 1; }
function setStreamVolume(id, v) {
  S.streamVol = { ...(S.streamVol || {}), [id]: Math.max(0, Math.min(1, v)) };
  save();
  streamAudioSync();
}
function streamHasAudio(id) { const s = typeof remoteMedia === "function" && remoteMedia(id, "screen"); return !!(s && s.getAudioTracks().some((t) => t.readyState === "live")); }
function streamAudioSync() {
  if (MINI) return;
  const want = new Map();
  for (const p of Rtc.peers.values()) {
    const r = Rtc.room.find((x) => x.cid === p.cid);
    const s = r && remoteMedia(r.id, "screen");
    if (!s || !s.getAudioTracks().length) continue;
    if (typeof hiddenFeeds !== "undefined" && hiddenFeeds.has(r.id + "|screen")) continue; // stream masqué : muet
    want.set(r.id, s);
  }
  for (const [id, a] of StreamAudio) if (!want.has(id) || a.srcObject !== want.get(id)) { a.pause(); a.srcObject = null; StreamAudio.delete(id); }
  for (const [id, s] of want) {
    let a = StreamAudio.get(id);
    if (!a) { a = new Audio(); a.autoplay = true; a.srcObject = s; StreamAudio.set(id, a); a.play().catch(() => {}); }
    a.volume = streamVolume(id);
    a.muted = a.volume === 0;
  }
  if (typeof drawStreamVol === "function") drawStreamVol();
}
