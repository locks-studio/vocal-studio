// Lecteur « Mes sons », carte musique façon lecteur vinyle (toujours en bas à droite) et mode Paroles.
// Chargé avant app.js : les fonctions ici n'utilisent S, $ et le reste qu'au moment où on les appelle.

/* ——— Lecteur « Mes sons » ——— */
const Sounds = { list: [], index: -1, audio: null, ctx: null, analyser: null, data: null };

function soundsAudio() {
  if (Sounds.audio) return Sounds.audio;
  const a = new Audio();
  a.crossOrigin = "anonymous"; // nécessaire pour analyser le son (onde, flashs)
  a.preload = "metadata";
  a.addEventListener("ended", () => nextSound(1));
  a.addEventListener("play", () => { updateMusicCard(); renderSoundList(); });
  a.addEventListener("pause", () => { updateMusicCard(); renderSoundList(); });
  a.addEventListener("loadedmetadata", () => updateMusicCard());
  Sounds.audio = a;
  return a;
}

// L'analyse du son ne peut démarrer qu'après un clic (règle des navigateurs)
function ensureAnalyser() {
  if (Sounds.ctx) { Sounds.ctx.resume(); return; }
  try {
    const ctx = new AudioContext();
    const src = ctx.createMediaElementSource(soundsAudio());
    const an = ctx.createAnalyser();
    an.fftSize = 256;
    an.smoothingTimeConstant = 0.75;
    src.connect(an);
    an.connect(ctx.destination);
    Object.assign(Sounds, { ctx, analyser: an, data: new Uint8Array(an.frequencyBinCount) });
  } catch {}
}

async function loadSounds() {
  Sounds.list = await window.studio.sounds.list();
  if (Sounds.index >= Sounds.list.length) Sounds.index = -1;
  renderSoundList();
  updateMusicCard();
}

function playSound(i) {
  const s = Sounds.list[i];
  if (!s) return;
  const a = soundsAudio();
  ensureAnalyser();
  if (Sounds.index !== i) { Sounds.index = i; a.src = s.url; }
  a.volume = S.volume;
  a.play().catch(() => {});
  renderSoundList();
  updateMusicCard();
}

function togglePlay() {
  if (S.musicSource !== "files") return;
  const a = soundsAudio();
  if (Sounds.index < 0) return playSound(0);
  if (a.paused) { ensureAnalyser(); a.play().catch(() => {}); } else a.pause();
}

function nextSound(dir) {
  if (!Sounds.list.length) return;
  const a = soundsAudio();
  // « Précédent » au milieu d'un morceau : on revient d'abord à son début
  if (dir < 0 && a.currentTime > 3) { a.currentTime = 0; return; }
  playSound((Math.max(0, Sounds.index) + dir + Sounds.list.length) % Sounds.list.length);
}

function stopSounds() { if (Sounds.audio) Sounds.audio.pause(); }

function localTrack() {
  const s = Sounds.list[Sounds.index];
  if (!s) return null;
  const a = soundsAudio();
  return {
    title: s.title, artist: s.artist, cover: s.coverUrl, soundId: s.id,
    duration: (isFinite(a.duration) && a.duration ? a.duration * 1000 : s.duration) || 1,
    progress: a.currentTime * 1000, playing: !a.paused, at: Date.now(),
  };
}

// Niveau sonore 0..1 du morceau joué localement (null si on ne peut pas l'entendre)
function audioLevel() {
  if (!Sounds.analyser || !Sounds.audio || Sounds.audio.paused || S.musicSource !== "files") return null;
  Sounds.analyser.getByteFrequencyData(Sounds.data);
  let sum = 0;
  for (let i = 0; i < 24; i++) sum += Sounds.data[i];
  return sum / (24 * 255);
}

function renderSoundList() {
  const ul = document.querySelector("#soundList");
  if (!ul) return;
  ul.textContent = "";
  if (!Sounds.list.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Aucun son pour l'instant. Ajoute des MP3, M4A, WAV, OGG ou FLAC.";
    ul.appendChild(li);
    return;
  }
  Sounds.list.forEach((s, i) => {
    const li = document.createElement("li");
    const playing = i === Sounds.index && Sounds.audio && !Sounds.audio.paused;
    li.classList.toggle("on", i === Sounds.index);
    const play = document.createElement("button");
    play.className = "snd-play";
    play.setAttribute("aria-label", playing ? `Mettre ${s.title} en pause` : `Jouer ${s.title}`);
    play.textContent = playing ? "❚❚" : "▶";
    play.onclick = () => (i === Sounds.index ? togglePlay() : playSound(i));
    const info = document.createElement("span");
    info.className = "snd-info";
    const t = document.createElement("b"); t.textContent = s.title;
    t.title = "Clique pour renommer";
    t.onclick = () => renameSound(t, s);
    const ar = document.createElement("small"); ar.textContent = [s.artist, s.lrc ? "paroles .lrc" : ""].filter(Boolean).join(" · ");
    info.append(t, ar);
    const cov = document.createElement("button");
    cov.className = "snd-mini";
    cov.title = "Choisir la pochette de ce son";
    cov.textContent = "🖼";
    cov.onclick = async () => { Sounds.list = await window.studio.sounds.setCover(s.id); renderSoundList(); updateMusicCard(); };
    const lrc = document.createElement("button");
    lrc.className = "snd-mini";
    lrc.title = "Ajouter un fichier de paroles (.lrc)";
    lrc.textContent = "♪";
    lrc.onclick = async () => { Sounds.list = await window.studio.sounds.attachLrc(s.id); lyr.key = null; renderSoundList(); };
    const del = document.createElement("button");
    del.className = "snd-mini";
    del.title = "Retirer ce son";
    del.textContent = "✕";
    del.onclick = async () => {
      if (i === Sounds.index) { stopSounds(); Sounds.index = -1; }
      else if (i < Sounds.index) Sounds.index--;
      Sounds.list = await window.studio.sounds.remove(s.id);
      renderSoundList();
      updateMusicCard();
    };
    li.append(play, info, cov, lrc, del);
    ul.appendChild(li);
  });
}

// Renommer un son (pratique pour les enregistrements) : clic sur le titre, Entrée pour valider
function renameSound(el, s) {
  el.contentEditable = "plaintext-only";
  el.focus();
  document.getSelection().selectAllChildren(el);
  const done = async (keep) => {
    el.contentEditable = "false";
    el.onkeydown = el.onblur = null;
    if (keep && el.textContent.trim() && el.textContent.trim() !== s.title) {
      Sounds.list = await window.studio.sounds.rename(s.id, el.textContent);
      updateMusicCard();
    }
    renderSoundList();
  };
  el.onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); done(true); }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); }
  };
  el.onblur = () => done(true);
}

/* ——— Enregistrer un son au micro ——— */
const Rec = { media: null, chunks: [], start: 0, timer: null };
async function toggleRecording() {
  const btn = document.querySelector("#recBtn");
  const label = btn.querySelector("span");
  if (Rec.media) { Rec.media.stop(); return; }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch {
    label.textContent = "Micro refusé ou introuvable";
    setTimeout(() => (label.textContent = "Enregistrer au micro"), 3000);
    return;
  }
  const mr = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 160000 });
  Object.assign(Rec, { media: mr, chunks: [], start: Date.now() });
  mr.ondataavailable = (e) => { if (e.data.size) Rec.chunks.push(e.data); };
  mr.onstop = async () => {
    clearInterval(Rec.timer);
    stream.getTracks().forEach((tr) => tr.stop());
    const duration = Date.now() - Rec.start;
    const blob = new Blob(Rec.chunks, { type: "audio/webm" });
    Rec.media = null;
    btn.classList.remove("on");
    label.textContent = "Enregistrer au micro";
    if (duration < 500) return; // clic par erreur
    Sounds.list = await window.studio.sounds.record(await blob.arrayBuffer(), duration);
    S.musicSource = "files"; S.musicOn = true;
    apply();
    renderSoundList();
  };
  mr.start(250);
  btn.classList.add("on");
  const tick = () => (label.textContent = `Arrêter · ${fmtTime((Date.now() - Rec.start) / 1000)}`);
  tick();
  Rec.timer = setInterval(tick, 250);
}

/* ——— Carte lecteur : couleur tirée de la pochette, fond mosaïque, onde ——— */
let cardCover = undefined, cardColor = vivid(null);
// Couleur du lecteur : celle de la pochette, ou la couleur d'accent de l'ambiance (réglage « Couleur du lecteur »)
function cardLook(cover) {
  // Sans relire le style calculé (ça forçait un recalcul de toute la page à chaque réglage)
  const accent = S.accent || (SKINS[S.skin] && SKINS[S.skin].a) || "#fcbbdd";
  const key = (S.playerColor === "accent" ? "accent|" + accent : "cover|" + cover) + "|" + S.playerBg;
  if (key === cardCover) return;
  cardCover = key;
  const apply = (rgb, exact) => {
    const c = vivid(rgb, exact);
    cardColor = c;
    document.querySelector("#music").style.setProperty("--mp-c", `hsl(${c.h} ${c.s}% ${c.l}%)`);
    drawMosaic(c);
  };
  if (S.playerColor === "accent") return apply(cssRgb(accent), true);
  if (!cover) return apply(cssRgb(accent), true); // pas de pochette : la couleur de l'interface
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 16;
      const x = cv.getContext("2d");
      x.drawImage(img, 0, 0, 16, 16);
      const d = x.getImageData(0, 0, 16, 16).data;
      // Moyenne pondérée par la saturation : on veut la couleur marquante, pas le gris
      let r = 0, g = 0, b = 0, w = 0;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const k = 0.05 + (mx - mn) / 255;
        r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
      }
      apply([r / w, g / w, b / w]);
    } catch { apply(null); }
  };
  img.onerror = () => apply(null);
  img.src = cover;
}

// Deux couleurs tirées de la pochette pour l'anneau : la dominante et la plus éclatante
let coverRing = null, coverRingKey;
function ringCoverColors(cover) {
  if (cover === coverRingKey) return;
  coverRingKey = cover;
  if (!cover) { coverRing = null; applyRing(); return; }
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const cv = document.createElement("canvas");
      cv.width = cv.height = 24;
      const x = cv.getContext("2d");
      x.drawImage(img, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data;
      let r = 0, g = 0, b = 0, w = 0, best = null, bestSat = -1;
      for (let i = 0; i < d.length; i += 4) {
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
        const k = 0.05 + (mx - mn) / 255;
        r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
        const sat = (mx - mn) * (mx / 255);
        if (sat > bestSat) { bestSat = sat; best = [d[i], d[i + 1], d[i + 2]]; }
      }
      const a = vivid([r / w, g / w, b / w]), c = vivid(best);
      // Couleurs lumineuses : un anneau doit briller même sur une pochette sombre
      coverRing = { a: `hsl(${a.h} ${Math.max(a.s, 60)}% ${Math.max(a.l, 55)}%)`, b: `hsl(${c.h} ${Math.max(c.s, 60)}% ${Math.max(c.l, 70)}%)` };
    } catch { coverRing = null; }
    applyRing();
  };
  img.onerror = () => { coverRing = null; applyRing(); };
  img.src = cover;
}

function cssRgb(c) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const r = /rgba?\(([^)]+)\)/.exec(c);
  return r ? r[1].split(",").slice(0, 3).map(Number) : null;
}

// Couleur → teinte / saturation / luminosité.
// exact : on garde la couleur telle quelle (choix de l'utilisateur, même très foncée ou très claire).
// Sinon (couleur moyenne d'une pochette) : on la ravive un peu sans changer sa clarté de plus de raison.
function vivid(rgb, exact) {
  if (!rgb) return { h: 329, s: 91, l: 86 }; // sans pochette : rose pâle
  const [r, g, b] = rgb.map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round((h * 60 + 360) % 360);
  const s = d ? Math.round((d / (1 - Math.abs(2 * l - 1))) * 100) : 0;
  if (exact) return { h, s, l: Math.round(l * 100) };
  return { h, s: d < 0.08 ? s : Math.min(90, Math.max(s, 50)), l: Math.max(18, Math.min(78, Math.round(l * 100))) };
}
// Garde une valeur de luminosité dans 0–100
const clampL = (v) => Math.max(0, Math.min(100, v));

// Mosaïque façon vitrail : une grille de points décalés au hasard, chaque cellule coupée en deux triangles
function drawMosaic(c) {
  const cv = document.querySelector("#musicMosaic");
  const box = cv.getBoundingClientRect();
  const dpr = window.HUSH_ECO ? 1 : Math.min(devicePixelRatio || 1, 2);
  cv.width = Math.max(1, box.width * dpr);
  cv.height = Math.max(1, box.height * dpr);
  const x = cv.getContext("2d");
  const W = cv.width, H = cv.height, cols = 10, rows = 6, cw = W / cols, ch = H / rows;
  if (S.playerBg === "gradient") {
    // Fond sans motif : dégradé radial dans la couleur du lecteur
    const g = x.createRadialGradient(W * 0.5, H * 0.5, 0, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.55);
    g.addColorStop(0, `hsl(${c.h} ${c.s}% ${clampL(c.l + 10)}%)`);
    g.addColorStop(0.6, `hsl(${c.h} ${c.s}% ${clampL(c.l * 0.7)}%)`);
    g.addColorStop(1, `hsl(${c.h} ${c.s}% ${clampL(c.l * 0.4)}%)`);
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    return;
  }
  const pts = [];
  for (let j = 0; j <= rows; j++) {
    pts[j] = [];
    for (let i = 0; i <= cols; i++) {
      const edge = i === 0 || j === 0 || i === cols || j === rows;
      pts[j][i] = [i * cw + (edge ? 0 : (Math.random() - 0.5) * cw * 0.7), j * ch + (edge ? 0 : (Math.random() - 0.5) * ch * 0.7)];
    }
  }
  x.fillStyle = `hsl(${c.h} ${c.s}% ${clampL(c.l * 0.25)}%)`;
  x.fillRect(0, 0, W, H);
  x.lineJoin = "round";
  x.lineWidth = 3 * dpr;
  x.strokeStyle = `hsl(${c.h} ${c.s}% ${clampL(c.l * 0.2)}%)`;
  const tri = (a, b, d) => {
    x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.lineTo(...d); x.closePath();
    x.fillStyle = `hsl(${c.h + (Math.random() - 0.5) * 16} ${c.s}% ${clampL(c.l - 22 + Math.random() * 40)}%)`;
    x.fill(); x.stroke();
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = pts[j][i], q = pts[j][i + 1], r = pts[j + 1][i + 1], s = pts[j + 1][i];
      if (Math.random() < 0.5) { tri(p, q, r); tri(p, r, s); } else { tri(p, q, s); tri(q, r, s); }
    }
  }
  // Voile sombre pour que le texte reste lisible
  x.fillStyle = "rgba(0,0,0,.22)";
  x.fillRect(0, 0, W, H);
}

// Onde blanche entre la pochette et le vinyle : vraie analyse si le son joue ici, sinon animation
function drawWave(t, playing) {
  const cv = document.querySelector("#musicWave");
  if (!cv || document.querySelector("#music").hidden) return;
  const dpr = window.HUSH_ECO ? 1 : Math.min(devicePixelRatio || 1, 2);
  // La mosaïque est redessinée si la carte a changé de taille (fenêtre redimensionnée, carte réaffichée)
  const mos = document.querySelector("#musicMosaic");
  if (Math.abs(mos.width - mos.clientWidth * dpr) > 2) drawMosaic(cardColor);
  const w = cv.clientWidth * dpr, h = cv.clientHeight * dpr;
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const x = cv.getContext("2d");
  x.clearRect(0, 0, w, h);
  x.fillStyle = "#fff";
  const n = 34, gap = w / n, live = audioLevel() !== null;
  for (let i = 0; i < n; i++) {
    const dist = Math.abs(i - n / 2) / (n / 2);
    let v;
    if (live) v = Sounds.data[Math.floor((i / n) * 48)] / 255;
    else v = playing ? 0.25 + 0.75 * Math.abs(Math.sin(t * 0.008 + i * 0.9) * Math.sin(t * 0.0031 + i * 0.37)) : 0.06;
    const bh = Math.max(dpr * 2, v * h * (1 - dist * 0.6));
    x.globalAlpha = 0.55 + 0.45 * (1 - dist);
    x.fillRect(i * gap + gap * 0.3, (h - bh) / 2, Math.max(dpr, gap * 0.4), bh);
  }
  x.globalAlpha = 1;
}

function sourceLabel(t) {
  if (S.musicSource === "files") return "Mes sons";
  if (S.musicSource === "spotify") return "Spotify";
  if (S.musicSource === "manual") return "Hush";
  const app = (t && t.app) || "";
  if (/deezer/i.test(app)) return "Deezer";
  if (/spotify/i.test(app)) return "Spotify";
  if (/chrome|opera|firefox|edge|brave/i.test(app)) return "Navigateur";
  return "Ce PC";
}

/* ——— Mode Paroles ——— */
const lyr = { key: null, lines: [], plain: null, status: "idle", error: null, idx: -2, flash: 0, lastLevel: 0 };

function parseLRC(text) {
  const out = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!tags.length) continue;
    const words = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const m of tags) out.push({ t: (Number(m[1]) * 60 + Number(m[2].replace(":", "."))) * 1000, text: words });
  }
  return out.sort((a, b) => a.t - b.t);
}

async function ensureLyrics(track) {
  const key = track ? `${track.soundId || ""}|${track.artist}|${track.title}` : null;
  if (key === lyr.key) return;
  Object.assign(lyr, { key, lines: [], plain: null, idx: -2, error: null, status: track ? "loading" : "idle" });
  if (!track) return;
  const r = await window.studio.lyrics.get({ title: track.title, artist: track.artist, duration: track.duration, soundId: track.soundId });
  if (lyr.key !== key) return; // le morceau a changé pendant la recherche
  lyr.lines = parseLRC(r.synced);
  lyr.plain = r.plain;
  lyr.error = r.error || null;
  lyr.status = lyr.lines.length ? "ok" : r.error ? "error" : "none";
}

function showLyric(text, sub) {
  const box = document.querySelector("#lyText");
  box.querySelectorAll(".ly-line").forEach((old) => {
    old.classList.remove("in");
    old.classList.add("out");
    setTimeout(() => old.remove(), 400);
  });
  if (!text) return;
  const line = document.createElement("div");
  line.className = "ly-line in" + (sub ? " sub" : "");
  line.textContent = text;
  box.appendChild(line);
}

// Appelé à chaque image quand la disposition « Paroles » est active
function lyricsFrame(track, posMs) {
  ensureLyrics(track);
  const scene = document.querySelector("#lyricsScene");
  scene.classList.toggle("playing", !!(track && track.playing));
  document.querySelector("#lyMeta").textContent = track ? [track.title, track.artist].filter(Boolean).join(" — ") : "";

  let idx = -1, text = "", sub = false;
  if (!track) { idx = -3; text = "Lance une musique pour voir les paroles"; sub = true; }
  else if (lyr.status === "loading") { idx = -4; text = "Recherche des paroles…"; sub = true; }
  else if (lyr.status !== "ok") { idx = -5; text = lyr.error || "Pas de paroles trouvées pour ce morceau"; sub = true; }
  else {
    for (let i = 0; i < lyr.lines.length && lyr.lines[i].t <= posMs + 150; i++) idx = i;
    text = idx >= 0 ? lyr.lines[idx].text || "♪" : "♪";
  }
  if (idx !== lyr.idx) {
    // Nouvelle ligne : apparition floue → nette, et parfois un éclair de lumière comme dans le clip
    if (idx >= 0 && lyr.idx >= -1 && Math.random() < 0.35) lyr.flash = 0.9;
    lyr.idx = idx;
    showLyric(text, sub);
  }
  // Sur un son joué ici, les coups forts déclenchent aussi un éclair
  const lvl = audioLevel();
  if (lvl !== null) {
    if (lvl - lyr.lastLevel > 0.18 && lvl > 0.55) lyr.flash = Math.max(lyr.flash, 0.7);
    lyr.lastLevel = lvl;
  }
  lyr.flash *= 0.9;
  document.querySelector("#lyFlash").style.opacity = lyr.flash > 0.01 ? lyr.flash.toFixed(3) : "0";
}

/* ——— Paroles façon mod Minecraft « Show the Lyrics » : des lignes en 3D entre les avatars ——— */
const mcly = { idx: -9, key: null, n: 0 };
const overlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
// Ce que les paroles évitent : avatars avec leur pseudo (il dépasse souvent de la tuile) et leur caméra,
// stream affiché, lecteur, barre du bas et barre du haut.
function lyricObstacles(tileEls) {
  const els = [];
  for (const el of tileEls) els.push(el, ...el.querySelectorAll(".name, .av-wrap"));
  els.push(...document.querySelectorAll("#feature:not([hidden]) .feature-box, #featureGrid:not([hidden]) > *, #music:not([hidden]), .dock, .titlebar"));
  return els.map((e) => e.getBoundingClientRect()).filter((r) => r.width);
}
// Hauteur libre au-dessus de la barre du bas, mesurée depuis le bas de « host »
function aboveDock(host) {
  const d = [...document.querySelectorAll(".dock")].map((e) => e.getBoundingClientRect()).find((r) => r.width);
  return d ? Math.max(16, host.bottom - d.top + 12) : 24;
}
// Place la ligne au hasard sur l'écran, là où elle ne touche ni les avatars (pseudo compris), ni le stream, ni les barres.
// Petit bout de texte sans place libre : posé sur un avatar, sans rien pousser.
// Ligne longue sans place libre (stream, caméras en grand) : en bas au milieu, par-dessus tout, pour rester lisible.
// keep : garde la place actuelle si elle est toujours libre. Rend la surface recouverte.
function placeLyric(line, keep) {
  const host = line.parentElement.getBoundingClientRect();
  const w = line.offsetWidth, h = line.offsetHeight;
  const short = line.textContent.trim().split(/\s+/).length <= 2;
  // En mode bousculade, seuls ceux qui parlent sont à éviter : les autres se feront pousser (sauf pour un petit bout de texte)
  const all = [...tiles.values()].filter((t) => t.el.isConnected);
  const tileEls = all.filter((t) => short || !S.lyricsPush || heard(t.data)).map((t) => t.el);
  const avoid = lyricObstacles(tileEls);
  const cost = (x, y) => { const r = { left: host.left + x, top: host.top + y, right: host.left + x + w, bottom: host.top + y + h }; return avoid.reduce((s, a) => s + overlap(r, a), 0); };
  const set = (x, y, top) => {
    line.dataset.x = x; line.dataset.y = y;
    line.style.left = x + "px"; line.style.top = y + "px";
    line.classList.toggle("top", !!top);
  };
  if (keep && line.dataset.x && !line.classList.contains("top")) { const c = cost(+line.dataset.x, +line.dataset.y); if (!c) return 0; }
  // Marges : la ligne dérive, flotte et pivote en 3D après sa pose, il lui faut de la place pour ne pas être coupée
  const en = Number(S.lyricsEnergy) || 1;
  const mx = 16 + 60 * en, my = 24 + 40 * en;
  let best = null, bestCost = Infinity;
  for (let i = 0; i < 80 && bestCost > 0; i++) {
    const x = Math.max(0, w + 2 * mx > host.width ? (host.width - w) / 2 : mx + Math.random() * (host.width - w - 2 * mx));
    const y = Math.max(0, h + 2 * my > host.height ? (host.height - h) / 2 : my + Math.random() * (host.height - h - 2 * my));
    const c = cost(x, y);
    if (c < bestCost) { best = { x, y }; bestCost = c; }
  }
  if (bestCost > 0 && short) {
    const t = all.find((t) => heard(t.data)) || all[Math.floor(Math.random() * all.length)];
    const r = t && (t.el.querySelector(".av-wrap") || t.el).getBoundingClientRect();
    if (r && r.width) { set(r.left - host.left + (r.width - w) / 2, r.top - host.top + (r.height - h) / 2, true); return 0; }
  }
  if (bestCost > w * h * 0.15 && !S.lyricsPush) { set((host.width - w) / 2, host.height - h - aboveDock(host), true); return 0; }
  set(best.x, best.y, false);
  return bestCost;
}

// Coupe une ligne trop longue en morceaux de « max » mots au plus (0 = ligne entière), de tailles égales
function lyricChunks(text, max) {
  const w = text.split(/\s+/).filter(Boolean);
  const n = max > 0 ? Math.ceil(w.length / max) || 1 : 1, size = Math.ceil(w.length / n);
  return Array.from({ length: n }, (_, i) => w.slice(i * size, (i + 1) * size).join(" "));
}

// Fond qui tremble : secousse à chaque coup fort du son joué ici, ou à chaque nouveau bout de paroles (Spotify : pas d'accès au son)
const shake = { v: 0, last: 0, on: false };
function shakeFrame(on) {
  const els = document.querySelectorAll("#bg, #bgMedia, #bgTilt");
  if (!on || !S.lyricsShake) {
    if (shake.on) { shake.on = false; shake.v = 0; els.forEach((e) => { e.style.translate = ""; e.style.scale = ""; }); }
    return;
  }
  shake.on = true;
  const lvl = audioLevel();
  if (lvl !== null) {
    if (lvl - shake.last > 0.1 && lvl > 0.4) shake.v = Math.max(shake.v, Math.min(1, lvl * 1.3));
    shake.last = lvl;
  }
  shake.v *= 0.85;
  const a = shake.v * 12 * (Number(S.lyricsEnergy) || 1);
  // Léger zoom permanent : le fond peut bouger sans laisser voir ses bords
  const tr = a > 0.3 ? `${rnd(a).toFixed(1)}px ${rnd(a).toFixed(1)}px` : "";
  els.forEach((e) => { e.style.translate = tr; e.style.scale = "1.04"; });
}

// Bousculade : la ligne pousse les avatars qui ne parlent pas, et celui qui parle pousse la ligne.
// Chaque élément a une position cible (calculée depuis sa place d'origine, donc stable d'une image à l'autre)
// et un ressort amorti qui l'y emmène : pas de saccades. La cible d'un avatar est le plus petit écart qui le sort
// de la ligne, en évitant les autres avatars et les bords. Tout passe par la propriété « translate ».
const PUSH_MARGIN = 14;
const pushed = new Map(); // élément → { x, y, vx, vy, tx, ty }
const shiftRect = (r, x, y) => ({ left: r.left + x, top: r.top + y, right: r.right + x, bottom: r.bottom + y });
// Les 4 écarts (gauche, droite, haut, bas) qui sortent « r » du rectangle « o » avec une marge
function clearances(r, o, m) {
  return [
    { x: o.left - m - r.right, y: 0 }, { x: o.right + m - r.left, y: 0 },
    { x: 0, y: o.top - m - r.bottom }, { x: 0, y: o.bottom + m - r.top },
  ];
}
// Meilleur écart : le plus court, en pénalisant fort ceux qui recouvrent un autre avatar ou sortent de l'écran
function bestPush(base, obstacle, others, bounds, m) {
  let best = null, bestCost = Infinity;
  for (const d of clearances(base, obstacle, m)) {
    const r = shiftRect(base, d.x, d.y);
    let cost = Math.hypot(d.x, d.y);
    for (const o of others) cost += overlap(r, o) * 0.05;
    const out = Math.max(0, bounds.left - r.left) + Math.max(0, r.right - bounds.right) + Math.max(0, bounds.top - r.top) + Math.max(0, r.bottom - bounds.bottom);
    cost += out * 20;
    if (cost < bestCost) { best = d; bestCost = cost; }
  }
  return best;
}
// Ressort amorti vers la cible (≈ 0,5 s, sans rebond) ; rend vrai tant que ça bouge
function spring(p) {
  p.vx = (p.vx + (p.tx - p.x) * 0.1) * 0.62;
  p.vy = (p.vy + (p.ty - p.y) * 0.1) * 0.62;
  p.x += p.vx; p.y += p.vy;
  return Math.abs(p.tx - p.x) + Math.abs(p.ty - p.y) + Math.abs(p.vx) + Math.abs(p.vy) > 0.2;
}
const pushState = (el) => pushed.get(el) || { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };

function mcPushFrame(line) {
  const live = line && !line.classList.contains("out") ? line : null;
  const bounds = document.querySelector("#mcLyrics").getBoundingClientRect();
  const list = [...tiles.values()].filter((t) => t.el.isConnected).map((t) => {
    const st = pushState(t.el), r = t.el.getBoundingClientRect();
    return { t, el: t.el, st, base: shiftRect(r, -st.x, -st.y), talk: heard(t.data), ok: r.width > 0 };
  }).filter((a) => a.ok);
  let lyr = null;
  if (live) {
    const lst = pushState(live), r = live.getBoundingClientRect();
    const base = shiftRect(r, -lst.x, -lst.y);
    // Ceux qui parlent poussent la ligne : on cumule les écarts nécessaires (la ligne garde sa cible tant qu'il le faut)
    let tx = 0, ty = 0;
    for (const a of list) {
      if (!a.talk) continue;
      const cur = shiftRect(base, tx, ty);
      if (overlap(cur, a.base) <= 0) continue;
      const others = list.filter((b) => b.talk && b !== a).map((b) => b.base);
      const d = bestPush(cur, a.base, others, bounds, PUSH_MARGIN);
      tx += d.x; ty += d.y;
    }
    lst.tx = tx; lst.ty = ty;
    lyr = { el: live, st: lst, rect: shiftRect(base, tx, ty) };
  }
  // Les autres s'écartent de la ligne, en évitant les avatars (à leur place d'arrivée) et les bords
  for (const a of list) {
    if (a.talk || !lyr || overlap(a.base, lyr.rect) <= 0) { a.st.tx = 0; a.st.ty = 0; continue; }
    const others = list.filter((b) => b !== a).map((b) => shiftRect(b.base, b.st.tx, b.st.ty));
    const d = bestPush(a.base, lyr.rect, others, bounds, PUSH_MARGIN);
    a.st.tx = d.x; a.st.ty = d.y;
  }
  const move = (el, st) => {
    if (spring(st)) { pushed.set(el, st); el.style.translate = `${st.x.toFixed(1)}px ${st.y.toFixed(1)}px`; }
    else if (st.tx || st.ty) { st.x = st.tx; st.y = st.ty; st.vx = st.vy = 0; pushed.set(el, st); el.style.translate = `${st.x}px ${st.y}px`; }
    else if (pushed.has(el)) { pushed.delete(el); el.style.translate = ""; }
  };
  for (const a of list) move(a.el, a.st);
  if (lyr) move(lyr.el, lyr.st);
  // Avatars partis du salon : on oublie leur poussée
  for (const el of pushed.keys()) if (!el.isConnected) pushed.delete(el);
}

function mcLyricsFrame(track, posMs) {
  const box = document.querySelector("#mcLyrics");
  const on = !!(track && track.playing);
  if (box.hidden === on) box.hidden = !on;
  const simple = S.lyricsMode === "simple";
  const cur = box.querySelector(".mcly-line:not(.out)");
  // Par-dessus les avatars : sous-titres simples, ou ligne posée sur un avatar / en bas faute de place
  box.classList.toggle("top", simple || !!(cur && cur.classList.contains("top")));
  // Un petit bout posé sur un avatar ne bouscule personne
  if (S.lyricsPush || pushed.size) mcPushFrame(on && S.lyricsPush && cur && !cur.classList.contains("top") ? cur : null);
  shakeFrame(on);
  if (!on) { mcly.idx = -9; return; }
  box.style.setProperty("--lys", S.lyricsSize || 1);
  ensureLyrics(track);
  let idx = -1;
  // Un peu d'avance : la ligne finit d'apparaître au moment où elle est chantée (position du lecteur un peu en retard + animation),
  // plus le réglage « Synchro des paroles » pour les morceaux dont les paroles trouvées sont décalées
  const lead = (simple ? 100 : 250) + (Number(S.lyricsSync) || 0);
  if (lyr.status === "ok") for (let i = 0; i < lyr.lines.length && lyr.lines[i].t <= posMs + lead; i++) idx = i;
  // Les avatars bougent : de temps en temps, on vérifie que la ligne n'est pas passée dessous
  if (++mcly.n % 20 === 0) {
    if (cur && !S.lyricsPush) placeLyric(cur, true);
    const sub = box.querySelector(".mcly-sub:not(.out)");
    if (sub) sub.style.bottom = aboveDock(box.getBoundingClientRect()) + "px";
  }
  // Ligne longue : ses morceaux défilent l'un après l'autre pendant la durée de la ligne
  let text = "", partMs = 2000;
  if (idx >= 0) {
    const parts = lyricChunks(lyr.lines[idx].text, Number(S.lyricsWords ?? 5));
    const t0 = lyr.lines[idx].t, t1 = idx + 1 < lyr.lines.length ? lyr.lines[idx + 1].t : t0 + 4000;
    const c = Math.min(parts.length - 1, Math.max(0, Math.floor((posMs + lead - t0) / ((t1 - t0) / parts.length))));
    text = parts[c];
    partMs = (t1 - t0) / parts.length;
    idx = idx * 100 + c;
  }
  const key = lyr.key + "|" + (simple ? "s" : "d");
  if (idx === mcly.idx && key === mcly.key) return;
  mcly.idx = idx; mcly.key = key;
  box.querySelectorAll(".mcly-line, .mcly-sub").forEach((old) => { old.classList.add("out"); setTimeout(() => old.remove(), 250); });
  if (!text) return;
  if (audioLevel() === null) shake.v = Math.max(shake.v, 0.6);
  if (simple) {
    const sub = document.createElement("div");
    sub.className = "mcly-sub";
    sub.textContent = text;
    box.appendChild(sub);
    sub.style.bottom = aboveDock(box.getBoundingClientRect()) + "px";
    return;
  }
  const line = buildLyricLine(text, S.lyricsFx, partMs);
  box.appendChild(line);
  placeLyric(line, false);
}

/* ——— Styles des paroles ———
   id (classe fx-<id> dans lyrics.css), nom affiché, police Google chargée à la demande, et si la ligne est
   découpée lettre par lettre (<u> dans chaque mot <i>). Les boutons du réglage sont créés à partir de cette liste. */
const LYRIC_FX = [
  ["relief", "Relief"], ["ghost", "Fantôme", "Bungee"], ["stage", "Scène", "Anton"],
  ["neon", "Néon", "Tilt Neon", 1], ["fire", "Feu", "Bungee", 1], ["explode", "Explosion", null, 1],
  ["bubble", "Bulles", "Fredoka", 1], ["tornado", "Tornade", null, 1], ["disco", "Disco", "Righteous"],
  ["longshadow", "Ombre longue", "Archivo Black"], ["tunnel", "Tunnel", "Archivo Black"], ["kinetic", "Cinétique", "Anton"],
  ["smoke", "Fumée", "Syne"], ["origami", "Origami", "Rubik"], ["stickers", "Stickers", "Rubik"],
  ["speed", "Vitesse", "Archivo Black"], ["volume", "Volume 3D", "Archivo Black"], ["outline", "Contour", "Archivo Black"],
  ["synthwave", "Synthwave", "Monoton"], ["led", "LED", "Rubik"],
].map(([id, label, font, letters]) => ({ id, label, font, letters: !!letters }));

(function lyricFxButtons() {
  const seg = document.querySelector("#lyricsFxSeg");
  if (!seg) return;
  seg.textContent = "";
  for (const f of [...LYRIC_FX, { id: "mix", label: "Mélange" }]) {
    const b = document.createElement("button");
    b.dataset.v = f.id;
    b.textContent = f.label;
    seg.appendChild(b);
  }
  // Cases du Mélange : créées à l'ouverture (les réglages S ne sont chargés qu'après ce fichier)
  const box = document.querySelector("#lyricsMixBox"), list = document.querySelector("#lyricsMixList");
  box?.addEventListener("toggle", () => {
    if (!box.open) return;
    list.textContent = "";
    for (const f of LYRIC_FX) {
      const l = document.createElement("label");
      const c = document.createElement("input");
      c.type = "checkbox";
      c.checked = !(S.lyricsMixOff || []).includes(f.id);
      c.onchange = () => {
        const off = new Set(S.lyricsMixOff || []);
        if (c.checked) off.delete(f.id); else off.add(f.id);
        S.lyricsMixOff = [...off];
        apply();
      };
      l.append(c, " " + f.label);
      list.appendChild(l);
    }
  });
})();

const rnd = (a) => (Math.random() * 2 - 1) * a;

// Construit une ligne (élément .mcly-line) pour le style choisi ; « mix » ou inconnu = un style au hasard
function buildLyricLine(text, fxId, partMs) {
  // Mélange : un style au hasard, jamais deux fois de suite le même
  // Style inconnu (retiré depuis) : Relief ; « mix » : au hasard
  let fx = LYRIC_FX.find((f) => f.id === fxId) || (fxId === "mix" ? null : LYRIC_FX[0]);
  if (!fx) {
    // Mélange : seulement les styles cochés (tous si aucun), jamais deux fois de suite le même
    const off = S.lyricsMixOff || [];
    let pool = LYRIC_FX.filter((f) => !off.includes(f.id));
    if (!pool.length) pool = LYRIC_FX;
    if (pool.length > 1) pool = pool.filter((f) => f.id !== mcly.lastFx);
    fx = pool[Math.floor(Math.random() * pool.length)];
  }
  mcly.lastFx = fx.id;
  if (fx.font) loadFont(fx.font);
  const line = document.createElement("div");
  line.className = "mcly-line fx-" + fx.id;
  // Couleur « Pochette » : la couleur dominante de l'album en cours remplace l'accent, comme dans le mod
  if (S.lyricsColor === "cover" && coverRing) line.style.setProperty("--ui", coverRing.a);
  const span = document.createElement("span");
  const words = text.split(/\s+/);
  // Les mots arrivent au rythme du chant : répartis sur 70 % du morceau de phrase, entre 40 et 320 ms d'écart
  const step = Math.round(Math.min(320, Math.max(40, (partMs * 0.7) / words.length)));
  line.style.setProperty("--step", step + "ms");
  // Arrivée d'une direction au hasard ; au départ, chaque mot s'envole de son côté
  line.style.setProperty("--fx", `${Math.round(rnd(140))}px`);
  line.style.setProperty("--fy", `${Math.round(rnd(90))}px`);
  let k = 0;
  words.forEach((w, i) => {
    const word = document.createElement("i");
    word.style.setProperty("--i", i);
    word.style.setProperty("--ox", `${Math.round(rnd(160))}px`);
    word.style.setProperty("--oy", `${Math.round(rnd(120))}px`);
    word.style.setProperty("--or", `${Math.round(rnd(50))}deg`);
    word.style.setProperty("--wr", `${Math.round(rnd(12))}deg`);
    // Cinétique : chaque mot a sa propre taille (le plus long ressort en gros)
    word.style.setProperty("--ws", [0.8, 1, 1.25, 1.6][Math.min(3, Math.floor(w.length / 3 + Math.random() * 1.5))]);
    if (fx.letters) {
      [...w].forEach((ch, j) => {
        const u = document.createElement("u");
        u.textContent = ch;
        u.dataset.c = ch;
        u.style.setProperty("--j", j);
        u.style.setProperty("--k", k++);
        u.style.setProperty("--sx", `${Math.round(rnd(320))}px`);
        u.style.setProperty("--sy", `${Math.round(rnd(220))}px`);
        u.style.setProperty("--sr", `${Math.round(rnd(200))}deg`);
        word.appendChild(u);
      });
    } else word.textContent = w;
    span.append(word, " ");
  });
  // Scène : chaque ligne a son angle de caméra, comme les changements de plan du clip
  span.style.setProperty("--ry", `${(Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 8)}deg`);
  // Chaque ligne flotte à son rythme, comme les avatars
  span.style.animationDelay = `-${(Math.random() * 6).toFixed(2)}s`;
  // Toujours un peu penchée en 3D, d'un côté ou de l'autre, différemment à chaque ligne
  const tilt = document.createElement("b");
  tilt.className = "mcly-tilt";
  const side = Math.random() < 0.5 ? -1 : 1;
  tilt.style.transform = `rotateY(${side * (12 + Math.random() * 10)}deg) rotateX(${(4 + Math.random() * 6).toFixed(1)}deg) rotateZ(${(-side * (1 + Math.random() * 2)).toFixed(1)}deg)`;
  // Dérive : la ligne glisse doucement dans une direction au hasard pendant qu'elle est chantée
  const en = Number(S.lyricsEnergy) || 1;
  tilt.style.setProperty("--dx", `${Math.round(rnd(60 * en))}px`);
  tilt.style.setProperty("--dy", `${Math.round(rnd(35 * en))}px`);
  line.style.setProperty("--en", en);
  tilt.style.setProperty("--dd", `${Math.max(1.5, partMs / 1000 + 0.5).toFixed(1)}s`);
  // Volume 3D : 12 copies du texte empilées vers l'arrière, une vraie épaisseur qui se voit quand la ligne pivote
  if (fx.id === "volume") for (let z = 12; z >= 1; z--) {
    const layer = span.cloneNode(true);
    layer.className = "mc-layer";
    layer.setAttribute("aria-hidden", "true");
    layer.style.setProperty("--z", z);
    tilt.appendChild(layer);
  }
  tilt.appendChild(span);
  line.appendChild(tilt);
  // Énergie : toutes les animations de la ligne tournent plus vite (Folle) ou plus lentement (Calme)
  if (en !== 1) requestAnimationFrame(() => line.getAnimations({ subtree: true }).forEach((a) => (a.playbackRate = en)));
  return line;
}
