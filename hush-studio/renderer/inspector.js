/* ——— Panneau de droite : réglages de ce qui est sélectionné ———
   Rien : le projet · Personne : pseudo, photo, couleur, volume · Bloc : volume, ligne · Scène : le style Hush */
// Valeurs de base = celles de Hush (un réglage absent d'une scène reprend la valeur de base de Hush)
const LOOK_DEF = { layout: "strip", bg: "pinkspace", ring: "solid", avAnim: "db", shape: "round", names: true, camera: true, glow: 25,
  bgColor: "#fcbbdd", bgColor2: "#9b7bff", ringColor: null, ringColor2: "#7c6cff", ringFrom: "origin", voiceMin: 0.4, speed: 1,
  avShadow: false, avOutline: false, avOutlineColor: "black", avOutlineCustom: "#ff4fa3", joinAnim: "pop", fxTv: false,
  namePos: "top", nameShift: 0, nameSize: 1, nameFit: false, font: "Chomsky", nameMask: "none",
  bgBlur: 0, blurType: "gaussian", bgFade: 0, bgZoom: 1, bgFit: "cover" };
const LAYOUTS = [["strip", "Bande"], ["film", "Cinéma 3D"], ["cinema", "Dynamique"], ["plunge", "Plongée"], ["grid", "Grille"], ["orbit", "Orbite"], ["free", "Libre"], ["scene", "Scène"], ["discord", "Discord"]];
const BGS = [["pinkspace", "Espace rose"], ["space", "Espace"], ["solid", "Uni"], ["gradient", "Dégradé"], ["duo", "Double dégradé"], ["profile", "Profil"], ["image", "Image / GIF"]];
const RINGS = [["solid", "Plein"], ["aura", "Spaghetti"], ["wave", "Ondes"], ["gradient", "Dégradé"]];
const RING_FROM = [["origin", "Base"], ["avatar", "Profil"], ["ambi", "Ambilight"], ["custom", "Unicolor"], ["duo", "Dégradé 2 couleurs"]];
const ANIMS = [["db", "Selon le volume"], ["rhythm", "En rythme"], ["off", "Immobile"]];
const JOINS = [["pop", "Rebond"], ["fade", "Fondu"], ["none", "Aucune"]];
const OUTLINES = [["black", "Noir"], ["auto", "Couleur de l'avatar"], ["custom", "Au choix"]];
const NAME_MASKS = [["none", "Non"], ["hide", "Masqués"], ["blur", "Flous"]];
const BLURS = [["gaussian", "Doux"], ["motion", "Mouvement"], ["frost", "Verre dépoli"]];
const FITS = [["cover", "Remplir"], ["native", "Taille réelle"], ["contain", "Entière"]];
const FONTS = ["Chomsky", "Alhambra", "Super Whales", "Super Mario 256", "Jersey 75", "Tropi Land", "Fat Kat", "Minecraft", "Kiwi Soda", "TypoSlab Irregular", "JoJo"];
const label = (list, v) => (list.find((x) => x[0] === v) || [, v])[1];
const lookVal = (look, k) => (k in look ? look[k] : LOOK_DEF[k]);
const lookLabel = (look) => [label(LAYOUTS, lookVal(look, "layout")), label(BGS, lookVal(look, "bg")), look.presetName].filter(Boolean).join(" · ");

function select(kind, id = null) {
  Sel.kind = kind;
  Sel.id = id;
  renderInspector();
}

function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
}
function seg(list, value, onPick, cls = "seg wrap") {
  return h("div", { class: cls, role: "group" }, list.map(([v, l]) => h("button", { "aria-pressed": String(v === value), onclick: () => onPick(v) }, l)));
}
function field(labelTxt, ...kids) { return h("label", { class: "field" }, h("span", {}, labelTxt), ...kids); }
function slider(min, max, step, value, onInput, onCommit) {
  const i = h("input", { type: "range", min, max, step, value });
  i.addEventListener("pointerdown", beginGesture);
  i.addEventListener("input", () => onInput(+i.value));
  i.addEventListener("change", () => { endGesture(); onCommit && onCommit(); });
  return i;
}

function renderInspector() {
  const box = $("#inspector");
  box.textContent = "";
  if (Sel.kind === "person" && person(Sel.id)) return personPanel(box, person(Sel.id));
  if (Sel.kind === "clip" && clip(Sel.id)) return clipPanel(box, clip(Sel.id));
  if (Sel.kind === "scene" && scene(Sel.id)) return scenePanel(box, scene(Sel.id));
  projectPanel(box);
}

function projectPanel(box) {
  box.append(h("h3", {}, "Ton projet"));
  if (!P.people.length && !P.clips.length) {
    box.append(h("p", {}, "Importe un enregistrement pour commencer. Avec un zip Craig, chaque personne arrive sur sa propre ligne avec son pseudo."));
    return;
  }
  box.append(h("p", {}, `${P.people.length} personne(s) · ${fmt(duration(), false)} · ${P.format === "9:16" ? "vertical" : "horizontal"}`));
  box.append(h("h4", {}, "Personnes"));
  box.append(h("div", { class: "people-list" }, P.people.map((p) => h("button", { onclick: () => select("person", p.id) }, h("span", { class: "dot", style: `background:${p.color}` }), p.name))));
  box.append(h("h4", {}, "Style"));
  box.append(h("button", { style: "width:100%", onclick: () => select("scene", sceneAt(now()).id) }, "Régler le style de la scène"));
  box.append(h("h4", {}, "Raccourcis"));
  box.append(h("p", { class: "note" }, "Espace : lecture · S : couper · Suppr : effacer · Ctrl+Z / Ctrl+Y : annuler / rétablir · Alt pendant un glisser : sans aimant · Double-clic sur la ligne d'une personne : ajouter un passage où elle parle · Maintiens 1 à 9 pendant la lecture : la personne 1 à 9 parle."));
}

function personPanel(box, p) {
  box.append(h("h3", {}, h("span", { class: "dot", style: `width:12px;height:12px;border-radius:50%;background:${p.color}` }), "Personne"));
  const av = h("div", { class: "av", title: "Changer la photo", style: p.avatar ? `background-image:url("${p.avatar}")` : "" }, p.avatar ? "" : (p.name[0] || "?").toUpperCase());
  av.onclick = async () => {
    const img = await window.hs.pickImage();
    if (!img) return;
    checkpoint();
    p.avatar = await shrinkImage(img, 256);
    renderInspector();
  };
  const avBox = h("div", { class: "av-pick" }, av, h("div", {},
    h("div", { class: "row" }, h("button", { onclick: () => av.onclick() }, "Choisir une photo"),
      p.avatar ? h("button", { class: "ghost", onclick: () => { checkpoint(); p.avatar = null; renderInspector(); } }, "Retirer") : null),
    p.discordId ? h("div", { class: "note", style: "margin-top:6px" }, `Discord : ${p.discordId}`) : null));
  box.append(avBox);
  const name = h("input", { type: "text", value: p.name, maxlength: 40 });
  name.addEventListener("focus", beginGesture);
  name.addEventListener("input", () => { p.name = name.value || "?"; if (window.onProjectChange) window.onProjectChange(true); });
  name.addEventListener("blur", endGesture);
  box.append(field("Pseudo", name));
  const col = h("input", { type: "color", value: p.color });
  col.addEventListener("pointerdown", beginGesture);
  col.addEventListener("input", () => { p.color = col.value; });
  col.addEventListener("change", endGesture);
  box.append(h("div", { class: "swatch" }, col, "Couleur sur la timeline"));
  box.append(h("h4", {}, "Son"));
  const volTxt = h("span", {}, `Volume : ${Math.round(p.vol * 100)} %`);
  box.append(h("label", { class: "field" }, volTxt, slider(0, 2, 0.01, p.vol, (v) => { p.vol = v; volTxt.textContent = `Volume : ${Math.round(v * 100)} %`; })));
  const senTxt = h("span", {}, `Sensibilité de l'anneau : ${Math.round(p.sens * 100)} %`);
  box.append(h("label", { class: "field" }, senTxt, slider(0.3, 3, 0.01, p.sens, (v) => { p.sens = v; senTxt.textContent = `Sensibilité de l'anneau : ${Math.round(v * 100)} %`; Scene.lastSent = ""; })));
  box.append(h("p", { class: "note" }, "La sensibilité règle à partir de quel volume l'anneau s'allume, sans changer le son."));
  box.append(h("h4", {}, "Dans Hush"));
  const flag = (txt, k) => toggleRow(txt, !!p[k], (v) => { checkpoint(); p[k] = v; Scene.lastSent = ""; renderInspector(); });
  box.append(flag("Micro coupé", "muted"), flag("Casque coupé (sourdine)", "deaf"), flag("Badge caméra", "video"), flag("Badge LIVE (en stream)", "stream"));
  box.append(h("p", { class: "note" }, "Comme sur Discord, pour toute la vidéo. Micro ou casque coupé : l'anneau ne s'allume plus, même si la piste a du son (le son reste dans la vidéo)."));
  box.append(h("h4", {}, "Ajouter"));
  box.append(h("div", { class: "row" },
    h("button", { onclick: () => importInto(p.id) }, "Un fichier audio"),
    h("button", { onclick: () => { checkpoint(); const c = { id: uid(), row: p.id, kind: "talk", file: null, name: "Parle", start: now(), in: 0, dur: 2, srcDur: Infinity, gain: 1 }; P.clips.push(c); select("clip", c.id); } }, "Un passage « parle »")));
  box.append(h("h4", {}, " "));
  box.append(h("button", { class: "danger", style: "width:100%", onclick: () => removePerson(p.id) }, "Supprimer cette personne"));
}

function clipPanel(box, c) {
  box.append(h("h3", {}, c.kind === "talk" ? "Passage « parle »" : "Bloc audio"));
  if (c.kind === "audio") box.append(h("p", { class: "note", title: c.file }, baseName(c.file)));
  else box.append(h("p", { class: "note" }, "La personne s'anime pendant ce passage, sans fichier audio (pratique avec un enregistrement mélangé)."));
  box.append(h("p", {}, `Début ${fmt(c.start)} · Durée ${fmt(c.dur)}`));
  const rowsList = [...P.people.map((p) => [p.id, p.name]), ...(c.kind === "audio" ? [[SONS, "Sons (n'anime personne)"]] : [])];
  const sel = h("select", {}, rowsList.map(([v, l]) => h("option", { value: v, selected: v === c.row }, l)));
  sel.onchange = () => { checkpoint(); c.row = sel.value; renderInspector(); };
  box.append(field("Sur la ligne de", sel));
  if (c.kind === "audio") {
    const t = h("span", {}, `Volume du bloc : ${Math.round((c.gain ?? 1) * 100)} %`);
    box.append(h("label", { class: "field" }, t, slider(0, 2, 0.01, c.gain ?? 1, (v) => { c.gain = v; t.textContent = `Volume du bloc : ${Math.round(v * 100)} %`; Scene.lastSent = ""; })));
  }
  box.append(h("div", { class: "row" }, h("button", { onclick: cutAtPlayhead }, "Couper ici (S)"), h("button", { class: "danger", onclick: deleteSelection }, "Effacer (Suppr)")));
}

function scenePanel(box, s) {
  const i = P.scenes.indexOf(s);
  const next = P.scenes[i + 1];
  box.append(h("h3", {}, `Scène ${i + 1}`));
  box.append(h("p", {}, `De ${fmt(s.start, false)} à ${fmt(next ? next.start : duration(), false)}`));
  const set = (k, v) => { checkpoint(); s.look[k] = v; delete s.look.presetName; renderInspector(); };
  box.append(h("div", { class: "row" },
    h("button", { onclick: async () => {
      try {
        const pr = await window.hs.pickPreset();
        if (!pr) return;
        checkpoint();
        s.look = { ...pr.data, presetName: pr.name };
        renderInspector();
        toast(`Préréglage « ${pr.name} » appliqué à la scène ${i + 1}`);
      } catch (e) { toast(e.message || "Préréglage illisible"); }
    } }, "Importer un préréglage Hush"),
  ));
  box.append(h("p", { class: "note" }, "Dans Hush : Paramètres › Préréglages › ⇩ exporte un fichier .hush à importer ici. Tout le visuel est repris."));
  // Un curseur : la scène bouge pendant le glisser, une seule étape d'annulation au lâcher
  const range = (txt, k, min, max, step, show = (v) => v) => {
    const t = h("span", {}, `${txt} : ${show(lookVal(s.look, k))}`);
    return h("label", { class: "field", style: "margin-top:10px" }, t, slider(min, max, step, lookVal(s.look, k), (v) => { s.look[k] = v; delete s.look.presetName; t.textContent = `${txt} : ${show(v)}`; }));
  };
  const pct = (v) => `${Math.round(v * 100)} %`;
  const gap = () => h("div", { style: "height:8px" });

  box.append(h("h4", {}, "Disposition"));
  box.append(seg(LAYOUTS, lookVal(s.look, "layout"), (v) => set("layout", v)));
  box.append(toggleRow("Caméra qui suit celui qui parle", lookVal(s.look, "camera"), (v) => set("camera", v)));

  box.append(h("h4", {}, "Fond"));
  box.append(h("div", { class: "bg-grid" }, BGS.map(([v, l]) => h("button", { "aria-pressed": String(v === lookVal(s.look, "bg")), onclick: async () => {
    if (v === "image") {
      const img = await window.hs.pickImage();
      if (!img) return;
      checkpoint();
      s.look.bgImage = await shrinkImage(img, 1920);
      s.look.bg = "image";
      delete s.look.presetName;
      return renderInspector();
    }
    set("bg", v);
  } }, l))));
  const c1 = colorPick(lookVal(s.look, "bgColor"), (v) => (s.look.bgColor = v));
  const c2 = colorPick(lookVal(s.look, "bgColor2"), (v) => (s.look.bgColor2 = v));
  box.append(h("div", { class: "row", style: "margin-top:8px" }, h("div", { class: "swatch" }, c1, "Couleur 1"), h("div", { class: "swatch" }, c2, "Couleur 2")));
  if (lookVal(s.look, "bg") === "image") {
    box.append(gap(), seg(FITS, lookVal(s.look, "bgFit"), (v) => set("bgFit", v), "seg"));
    box.append(range("Zoom de l'image", "bgZoom", 0.25, 3, 0.05, pct));
  }
  box.append(range("Flou", "bgBlur", 0, 80, 1));
  box.append(gap(), seg(BLURS, lookVal(s.look, "blurType"), (v) => set("blurType", v), "seg"));
  box.append(range("Assombrir", "bgFade", 0, 0.9, 0.05, pct));

  box.append(h("h4", {}, "Anneau"));
  box.append(seg(RINGS, lookVal(s.look, "ring"), (v) => set("ring", v)));
  box.append(h("p", { class: "note", style: "margin:10px 0 4px" }, "Couleur"));
  const from = lookVal(s.look, "ringFrom");
  box.append(seg(RING_FROM, from, (v) => {
    checkpoint();
    s.look.ringFrom = v;
    if ((v === "custom" || v === "duo") && !s.look.ringColor) s.look.ringColor = "#fcbbdd";
    delete s.look.presetName;
    renderInspector();
  }));
  if (from === "custom" || from === "duo") {
    const rc = colorPick(lookVal(s.look, "ringColor") || "#fcbbdd", (v) => { s.look.ringColor = v; });
    const rc2 = from === "duo" ? colorPick(lookVal(s.look, "ringColor2"), (v) => { s.look.ringColor2 = v; }) : null;
    box.append(h("div", { class: "row", style: "margin-top:8px" }, h("div", { class: "swatch" }, rc, from === "duo" ? "Couleur 1" : "Couleur de l'anneau"),
      rc2 ? h("div", { class: "swatch" }, rc2, "Couleur 2") : null));
  }
  box.append(range("Lueur", "glow", 0, 100, 1));
  box.append(range("Ignorer les voix trop faibles", "voiceMin", 0, 1, 0.01, pct));
  box.append(h("p", { class: "note" }, "Sous ce volume (souffle, bruit de fond), l'anneau ne s'allume pas et la caméra ne va pas sur la personne."));

  box.append(h("h4", {}, "Avatars"));
  box.append(seg(ANIMS, lookVal(s.look, "avAnim"), (v) => set("avAnim", v)));
  box.append(range("Vitesse des animations", "speed", 0.4, 2, 0.1, (v) => `× ${(+v).toFixed(1)}`));
  box.append(gap(), seg([["round", "Ronds"], ["squircle", "Carrés"]], lookVal(s.look, "shape"), (v) => set("shape", v), "seg"));
  box.append(h("p", { class: "note", style: "margin:10px 0 4px" }, "Arrivée d'une personne"));
  box.append(seg(JOINS, lookVal(s.look, "joinAnim"), (v) => set("joinAnim", v), "seg"));
  box.append(toggleRow("Ombre portée (couleurs de la photo)", lookVal(s.look, "avShadow"), (v) => set("avShadow", v)));
  box.append(toggleRow("Contour", lookVal(s.look, "avOutline"), (v) => set("avOutline", v)));
  if (lookVal(s.look, "avOutline")) {
    box.append(seg(OUTLINES, lookVal(s.look, "avOutlineColor"), (v) => set("avOutlineColor", v), "seg"));
    if (lookVal(s.look, "avOutlineColor") === "custom") box.append(h("div", { class: "swatch", style: "margin-top:8px" }, colorPick(lookVal(s.look, "avOutlineCustom"), (v) => (s.look.avOutlineCustom = v)), "Couleur du contour"));
  }
  box.append(toggleRow("Vieille télé (noir et blanc, lignes, neige)", lookVal(s.look, "fxTv"), (v) => set("fxTv", v)));

  box.append(h("h4", {}, "Pseudos"));
  box.append(toggleRow("Afficher les pseudos", lookVal(s.look, "names"), (v) => set("names", v)));
  if (lookVal(s.look, "names")) {
    box.append(seg([["top", "En haut"], ["bottom", "En bas"]], lookVal(s.look, "namePos"), (v) => set("namePos", v), "seg"));
    const font = h("select", {}, FONTS.map((f) => h("option", { value: f, selected: f === lookVal(s.look, "font") }, f)));
    font.onchange = () => set("font", font.value);
    box.append(h("div", { style: "margin-top:10px" }, field("Police", font)));
    box.append(range("Taille", "nameSize", 0.5, 2, 0.05, pct));
    box.append(range("Hauteur", "nameShift", -40, 40, 1));
    box.append(toggleRow("Adapter la taille à chaque pseudo", lookVal(s.look, "nameFit"), (v) => set("nameFit", v)));
    box.append(h("p", { class: "note", style: "margin:6px 0 4px" }, "Cacher les pseudos"));
    box.append(seg(NAME_MASKS, lookVal(s.look, "nameMask"), (v) => set("nameMask", v), "seg"));
  }
  box.append(h("h4", {}, "Découper"));
  box.append(h("div", { class: "row" },
    h("button", { onclick: () => splitScene(now()) }, "Nouvelle scène ici"),
    i > 0 ? h("button", { class: "danger", onclick: deleteSelection }, "Fusionner") : null));
}
function colorPick(value, onInput) {
  const c = h("input", { type: "color", value: value || "#fcbbdd" });
  c.addEventListener("pointerdown", beginGesture);
  c.addEventListener("input", () => { onInput(c.value); });
  c.addEventListener("change", endGesture);
  return c;
}
function toggleRow(txt, on, onChange) {
  const i = h("input", { type: "checkbox" });
  i.checked = !!on;
  i.onchange = () => onChange(i.checked);
  return h("label", { class: "toggle" }, txt, i);
}

// Images rangées dans le projet en petite taille (le projet reste léger)
function shrinkImage(dataUrl, max) {
  if (dataUrl.startsWith("data:image/gif")) return Promise.resolve(dataUrl); // un GIF garde son animation
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      res(c.toDataURL("image/webp", 0.9));
    };
    img.onerror = () => res(dataUrl);
    img.src = dataUrl;
  });
}
