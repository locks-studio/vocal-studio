// Certificats du système pour les connexions HTTPS du processus principal (Node).
// Electron ne lit que sa propre liste de certificats publics. Or certains antivirus (Norton, Avast, Kaspersky,
// Bitdefender…) analysent le HTTPS : ils re-signent chaque site avec leur propre certificat racine, installé dans
// Windows. Windows et Chrome lui font confiance, mais Node répond « unable to verify the first certificate » :
// plus de catalogue, plus de téléchargement, plus de bot. On ajoute donc les certificats racine de Windows à ceux
// d'Electron (on ajoute, on ne remplace rien), pour https, fetch et les WebSocket.
// Ce fichier existe en deux copies identiques : le launcher (launcher/src) et Hush (vocal-studio-app/src).
const tls = require("tls");
const fs = require("fs");
const { spawn, spawnSync } = require("child_process");

// Une ligne base64 par certificat des magasins « Autorités de certification racines » (utilisateur et machine)
const PS = "Get-ChildItem Cert:\\CurrentUser\\Root, Cert:\\LocalMachine\\Root | ForEach-Object { [Convert]::ToBase64String($_.RawData) }";
const PS_ARGS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", PS];

let extra = [];
let patched = false;

// Ajoute des certificats (PEM) à tous les contextes TLS créés sans option « ca » explicite
function addCertificates(pems) {
  extra = [...new Set([...extra, ...pems])];
  if (patched) return;
  patched = true;
  const original = tls.createSecureContext;
  tls.createSecureContext = function (options, ...rest) {
    // Sans « ca » : liste publique de Node + certificats de Windows (fonctionne sur toutes les versions de Node)
    if (!options || !options.ca) options = { ...options, ca: [...tls.rootCertificates, ...extra] };
    return original.call(this, options, ...rest);
  };
}

function pemFromBase64Lines(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const b = line.trim();
    if (b.length < 100 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b)) continue;
    out.push(`-----BEGIN CERTIFICATE-----\n${b.match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`);
  }
  return [...new Set(out)];
}

const runPowerShell = () => spawnSync("powershell.exe", PS_ARGS, { encoding: "utf8", windowsHide: true, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });

// Certificats racine de Windows ; liste vide ailleurs ou en cas d'échec (on ne bloque jamais le démarrage)
function loadSystemCertificates({ platform = process.platform, run = runPowerShell } = {}) {
  if (platform !== "win32") return [];
  try {
    const r = run();
    return r && r.status === 0 ? pemFromBase64Lines(r.stdout) : [];
  } catch { return []; }
}

// Au démarrage : certificats gardés en cache (rapide) puis relus en arrière-plan ; sans cache, lus tout de suite.
// Le cache garde une ligne base64 par certificat (ce sont des certificats publics, rien de secret).
function useSystemCertificates(cacheFile) {
  if (process.platform !== "win32") return;
  let cached = [];
  try { cached = pemFromBase64Lines(fs.readFileSync(cacheFile, "utf8")); } catch {}
  if (cached.length) { addCertificates(cached); refresh(cacheFile); return; }
  const now = loadSystemCertificates();
  if (now.length) { addCertificates(now); save(cacheFile, now); }
}

const toLine = (pem) => pem.replace(/-----[^-]+-----|\s/g, "");
function save(file, pems) { try { fs.mkdirSync(require("path").dirname(file), { recursive: true }); fs.writeFileSync(file, pems.map(toLine).join("\n")); } catch {} }

let refreshing = false;
function refresh(cacheFile) {
  if (refreshing) return;
  refreshing = true;
  try {
    const p = spawn("powershell.exe", PS_ARGS, { windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => {});
    p.on("close", (code) => { const pems = code === 0 ? pemFromBase64Lines(out) : []; if (pems.length) { addCertificates(pems); save(cacheFile, pems); } });
  } catch {}
}

module.exports = { addCertificates, pemFromBase64Lines, loadSystemCertificates, useSystemCertificates };
