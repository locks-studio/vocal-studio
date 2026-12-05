// Sauvegarde du compte sur le serveur du bot : pour tout retrouver en changeant de PC.
// Le jeton reste ici (processus principal) ; la fenêtre envoie le contenu et reçoit la décision.

// Que faire à la connexion d'un compte : pas de sauvegarde → on envoie celle du PC ;
// PC vierge → on récupère tout ; PC déjà réglé → on demande à la personne.
function decide({ remote, fresh }) {
  if (!remote) return "upload";
  return fresh ? "restore" : "ask";
}

class BackupClient {
  constructor(getServer, getToken) {
    this.getServer = getServer;
    this.getToken = getToken;
  }

  async call(path, opts = {}) {
    const token = this.getToken();
    if (!token) return { unlinked: true };
    try {
      const r = await fetch((this.getServer() || "").replace(/\/$/, "") + path, {
        method: opts.method,
        body: opts.body,
        headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.account ? { "X-Hush-Account": String(opts.account) } : {}) },
        signal: AbortSignal.timeout(30_000),
      });
      if (r.status === 401) return { unlinked: true };
      const text = await r.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch {}
      return { status: r.status, body };
    } catch {
      return { error: "Serveur Hush injoignable : la sauvegarde attendra." };
    }
  }

  // Vérification à la connexion : qui est connecté, et que faire de sa sauvegarde
  async check(fresh) {
    const me = await this.call("/auth/me");
    if (!me.status) return me;
    if (me.status !== 200 || !me.body || !me.body.id) return { error: "Compte introuvable sur le serveur Hush." };
    const id = String(me.body.id);
    const b = await this.call("/backup");
    if (!b.status) return b;
    if (b.status === 404) return { id, action: decide({ remote: null, fresh }) };
    if (b.status !== 200 || !b.body) return { error: (b.body && b.body.error) || "Sauvegarde illisible." };
    return { id, action: decide({ remote: b.body, fresh }), at: b.body.at, data: b.body.data };
  }

  // account : l'identifiant Discord vérifié par la fenêtre. Un autre compte connecté entre-temps → { recheck: true }
  async push(data, account) {
    const r = await this.call("/backup", { method: "PUT", body: JSON.stringify({ data }), account });
    if (!r.status) return r;
    if (r.status === 409) return { recheck: true };
    if (r.status === 200 && r.body) return { at: r.body.at };
    return { error: (r.body && r.body.error) || "Sauvegarde refusée par le serveur." };
  }

  async remove() {
    const r = await this.call("/backup", { method: "DELETE" });
    if (!r.status) return r;
    return r.status === 204 ? { ok: true } : { error: (r.body && r.body.error) || "Suppression refusée." };
  }
}

module.exports = { decide, BackupClient };
