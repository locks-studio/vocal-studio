// Essai des bots d'appoint avec de faux bots Discord : plusieurs vocaux du même serveur, en même temps
const path = require("path");
const assert = require("assert");
const BOT = path.join(__dirname, "..", "src", "bot.js");
const { EventEmitter } = require("events");
const Module = require("module");
// Fausses librairies Discord : le test tourne sans les dépendances du bot (comme sur GitHub)
const conns = new Map();
const Status = { Ready: "ready", Destroyed: "destroyed", Disconnected: "disconnected", Signalling: "signalling", Connecting: "connecting" };
const fakes = {
  "discord.js": {
    Client: class extends EventEmitter { isReady() { return false; } login() { return Promise.resolve(); } destroy() {} },
    GatewayIntentBits: {}, Events: {}, MessageFlags: {}, PermissionFlagsBits: { ViewChannel: 1n, Connect: 2n },
  },
  "prism-media": { opus: { Decoder: class extends EventEmitter {} } },
  "@discordjs/voice": {
    VoiceConnectionStatus: Status, EndBehaviorType: { AfterSilence: 1 },
    entersState: async () => {},
    joinVoiceChannel: (cfg) => {
      const c = new EventEmitter();
      c.joinConfig = cfg; c.state = { status: "ready" };
      c.receiver = { speaking: new EventEmitter(), subscribe: () => new EventEmitter() };
      c.destroy = () => { c.state = { status: "destroyed" }; conns.delete(cfg.group + ":" + cfg.guildId); c.emit("stateChange", {}, c.state); };
      conns.set(cfg.group + ":" + cfg.guildId, c);
      return c;
    },
    getVoiceConnection: (g, group = "default") => conns.get(group + ":" + g),
  },
};
const load = Module._load;
Module._load = function (req, ...rest) { return fakes[req] || load.call(this, req, ...rest); };
const { StudioBot } = require(BOT);

const perms = { has: () => true };
const mkGuild = (id, botUserId) => ({ id, voiceAdapterCreator: () => ({}), members: { me: { id: botUserId } }, channels: { cache: new Map() } });
const mkClient = (userId, guildIds) => {
  const guilds = new Map(guildIds.map((g) => [g, mkGuild(g, userId)]));
  return { isReady: () => true, user: { id: userId, username: "bot" + userId }, guilds: { cache: guilds }, destroy() {} };
};
const bot = new StudioBot("x");
bot.client = mkClient("B0", ["G"]);
bot.helpers = [{ client: mkClient("B1", ["G"]), group: "aide1", n: 1 }, { client: mkClient("B2", ["OTHER"]), group: "aide2", n: 2 }];
const hush = new Set(["u1", "u2", "u3"]);
bot.isHushUser = (id) => hush.has(id);
// Le serveur vu par le bot principal, avec 3 vocaux
const guild = bot.client.guilds.cache.get("G");
const members = (ids) => { const m = new Map(ids.map((id) => [id, { id, user: { bot: false } }])); m.some = (f) => [...m.values()].some(f); m.filter = (f) => ({ size: [...m.values()].filter(f).length }); return m; };
const chan = (id, ids) => ({ id, name: "vocal " + id, guild, members: members(ids), permissionsFor: () => perms });
const A = chan("A", ["u1"]), Bc = chan("B", ["u2"]), C = chan("C", ["u3"]);
for (const c of [A, Bc, C]) { guild.channels.cache.set(c.id, c); for (const h of bot.helpers) { const g = h.client.guilds.cache.get("G"); if (g) g.channels.cache.set(c.id, { ...c, permissionsFor: () => perms }); } }
guild.channels.cache.forEach((c, id) => { const g = bot.client.guilds.cache.get("G"); g.channels.cache.set(id, c); });

(async () => {
  await bot.join(A);
  await bot.join(Bc);
  assert.deepStrictEqual([...bot.botChannels("G")].sort(), ["A", "B"], "deux vocaux suivis en même temps");
  assert.strictEqual(bot.agentIn("G", "A").agent.n, 0, "le bot principal prend le premier vocal");
  assert.strictEqual(bot.agentIn("G", "B").agent.n, 1, "le bot d'appoint 1 prend le deuxième");
  await bot.join(A); // déjà suivi : rien ne change
  assert.strictEqual(bot.botChannels("G").size, 2);
  // Troisième vocal : plus de bot libre (le bot d'appoint 2 n'est pas sur ce serveur) et chaque vocal a quelqu'un avec Hush
  await assert.rejects(bot.join(C), /bot d'appoint/);
  // Personne avec Hush ne reste dans B : son bot peut être repris pour C
  hush.delete("u2");
  await bot.join(C);
  assert.deepStrictEqual([...bot.botChannels("G")].sort(), ["A", "C"], "le bot de B est repris pour C");
  // Quitter un vocal précis ne touche pas l'autre
  bot.leave("G", "A");
  assert.deepStrictEqual([...bot.botChannels("G")], ["C"]);
  bot.leave("G");
  assert.strictEqual(bot.botChannels("G").size, 0, "tout quitter sur le serveur");
  // Infos pour la vue admin
  const info = bot.helperInfo();
  assert.strictEqual(info.length, 2);
  assert.ok(/client_id=B1&scope=bot&permissions=1049600/.test(info[0].invite), "lien d'invitation : voir + rejoindre un vocal");
  console.log("bots d'appoint : tous les essais passent");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
