// Scout online: a small authoritative game server.
// The server deals, keeps every hand, checks every move and runs the bots. Each browser
// only ever receives its OWN hand plus public information, so nobody can peek.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {WebSocketServer} = require("ws");
const S = require("./public/scout_core.js");
const N = require("./public/scout_multi.js");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const POLICY = fs.existsSync(path.join(__dirname, "policy_best.json"))
  ? JSON.parse(fs.readFileSync(path.join(__dirname, "policy_best.json"), "utf8")) : null;
const BOT_LEVELS = {easy: 200, normal: 1200, hard: 3000};
const BOT_NAMES = ["Bot Ada", "Bot Bo", "Bot Cy", "Bot Dot"];
const ROOM_IDLE_MS = 3 * 60 * 60 * 1000;

// ------------------------------------------------------------------ static files
const TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json"};
const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);
  if (url === "/healthz") { res.writeHead(200); res.end("ok"); return; }
  let file = path.normalize(path.join(PUBLIC, url === "/" || url.startsWith("/r/") ? "index.html" : url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, {"Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache"});
    res.end(data);
  });
});

// ------------------------------------------------------------------ rooms
const rooms = new Map();
const newCode = () => { let c; do { c = Array.from({length: 4}, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[crypto.randomInt(24)]).join(""); } while (rooms.has(c)); return c; };
const token = () => crypto.randomBytes(16).toString("hex");
const clean = (s, n) => String(s || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, n);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const orient = (cs) => cs.map((c) => (crypto.randomInt(2) ? [c[1], c[0]] : c.slice()));

function makeRoom(hostName) {
  const code = newCode();
  const room = {code, created: Date.now(), touched: Date.now(), phase: "lobby",
    settings: {seats: 4, free: false, hints: true, level: "normal"},
    seats: [], chat: [], game: null, timers: {}};
  rooms.set(code, room);
  return room;
}
function humanSeats(room) { return room.seats.filter((s) => s.type === "human"); }
function hostSeat(room) { return room.seats.find((s) => s.type === "human" && s.host); }
function ensureHost(room) {
  if (hostSeat(room)) return;
  const h = room.seats.find((s) => s.type === "human" && s.connected) || room.seats.find((s) => s.type === "human");
  if (h) h.host = true;
}

// ------------------------------------------------------------------ game setup
function startGame(room) {
  const n = room.seats.length;
  const g = {n, round: 0, nRounds: room.settings.free ? 1 : n === 2 ? 2 : n, totals: new Array(n).fill(0),
    first: crypto.randomInt(n), log: [], roundResults: [], st: null, infos: [], rotateChoice: []};
  if (n === 2) { const d = shuffle(S.ALL_CARDS.map((c) => c.slice()));
    g.deals = [[orient(d.slice(0, 11)), orient(d.slice(11, 22))], [orient(d.slice(22, 33)), orient(d.slice(33, 44))]]; }
  g.infos = room.seats.map((_, p) => (n === 2 ? new S.InfoState(p) : new N.InfoStateN(p, n)));
  room.game = g;
  startRound(room);
}

function startRound(room) {
  const g = room.game, n = g.n, r = g.round;
  let hands;
  if (n === 2) hands = g.deals[r].map((h) => h.map((c) => c.slice()));
  else { const d = shuffle(N.deckFor(n).map((c) => c.slice())), per = d.length / n;
    hands = [...Array(n)].map((_, k) => orient(d.slice(k * per, (k + 1) * per))); }
  g.start = n === 2 ? (r === 0 ? g.first : 1 - g.first) : (g.first + r) % n;
  g.infos.forEach((I, p) => { I.newRound(r, hands[p], g.start, g.totals); I.nRounds = g.nRounds; I.finalRound = r === g.nRounds - 1; });
  g.pending = hands; g.log = []; g.st = null; g.lastScores = null;
  g.rotateChoice = room.seats.map(() => null);
  room.phase = "rotate";
  room.seats.forEach((s, p) => { if (s.type === "bot") decideRotation(room, p); });
  maybeBeginPlay(room);
}

function botOpts(room) {
  const it = BOT_LEVELS[room.settings.level] || 1200;
  return room.game.n === 2 ? {iterations: it, policy: POLICY} : {iterations: it};
}
function decideRotation(room, p) {
  const g = room.game, I = g.infos[p];
  const rot = g.n === 2 ? S.chooseRotation(I, botOpts(room)) : N.chooseRotationN(I, botOpts(room));
  setRotation(room, p, rot);
}
function setRotation(room, p, rot) {
  const g = room.game;
  if (room.phase !== "rotate" || g.rotateChoice[p] !== null) return;
  g.rotateChoice[p] = !!rot;
  if (rot) { g.pending[p] = S.rotateHand(g.pending[p]); g.infos[p].rotate(); }
}
function maybeBeginPlay(room) {
  const g = room.game;
  if (room.phase !== "rotate" || g.rotateChoice.some((c) => c === null)) { broadcast(room); return; }
  g.st = g.n === 2 ? new S.RoundState(g.pending, g.start) : new N.RoundStateN(g.pending, g.start);
  room.phase = "play";
  broadcast(room);
  scheduleBot(room);
}

// ------------------------------------------------------------------ moves
function isLegal(g, a) {
  if (!Array.isArray(a) || a.length < 3 || a.length > 6 || !a.every(Number.isInteger)) return false;
  if (g.n !== 2) return g.st.isLegal(a);
  const k = a.join(",");
  return g.st.legalActions(false).some((x) => x.join(",") === k);
}
function applyMove(room, p, a) {
  const g = room.game, st = g.st;
  if (room.phase !== "play" || st.over || st.toMove !== p || !isLegal(g, a)) return false;
  const ev = N.publicEvent(st, a), beaten = st.active.slice();
  g.log.push(a[0] === 0 ? {p, kind: "show", cards: ev.cards, took: beaten}
    : a[0] === 1 ? {p, kind: "scout", card: ev.card, from: a[1]}
    : {p, kind: "ss", card: ev.card, from: a[1], cards: ev.cards, took: a[1] === 0 ? beaten.slice(1) : beaten.slice(0, -1)});
  st.apply(a);
  g.infos.forEach((I, q) => { const e = Object.assign({}, ev); if (q === p) e.action = a; I.onEvent(e); });
  if (st.over) endRound(room);
  broadcast(room);
  if (!st.over) scheduleBot(room);
  return true;
}
function scheduleBot(room) {
  const g = room.game;
  if (!g || room.phase !== "play" || g.st.over) return;
  const p = g.st.toMove;
  if (room.seats[p].type !== "bot") return;
  clearTimeout(room.timers.bot);
  room.timers.bot = setTimeout(() => {
    if (!rooms.has(room.code) || room.phase !== "play" || g.st.over || g.st.toMove !== p || room.seats[p].type !== "bot") return;
    const I = g.infos[p];
    const a = g.n === 2 ? S.ismctsChoose(I, botOpts(room)) : N.ismctsChooseN(I, botOpts(room));
    applyMove(room, p, a);
  }, 700);
}
function endRound(room) {
  const g = room.game, st = g.st, rs = st.roundScores();
  g.totals = g.totals.map((t, k) => t + rs[k]);
  g.infos.forEach((I) => I.onEvent({type: "round_end", totals: g.totals}));
  g.lastScores = {scores: rs, exempt: st.exempt, collected: st.collected.slice(),
    chips: g.n === 2 ? st.chips.slice() : st.pts.slice(), left: st.hands.map((h) => h.length),
    reason: st.exempt < 0 ? "" : st.hands[st.exempt].length === 0 ? "out" : g.n === 2 ? "stuck" : "allscouted"};
  g.roundResults.push(rs);
  room.phase = g.round >= g.nRounds - 1 ? "gameEnd" : "roundEnd";
}

// ------------------------------------------------------------------ what each seat may see
function view(room, seatIdx) {
  const g = room.game;
  const seats = room.seats.map((s, p) => ({name: s.name, type: s.type, connected: s.type === "bot" || !!s.connected, host: !!s.host, you: p === seatIdx}));
  const out = {t: "state", code: room.code, phase: room.phase, settings: room.settings, seats, you: seatIdx,
    chat: room.chat.slice(-40)};
  if (!g) return out;
  const st = g.st;
  out.game = {n: g.n, round: g.round, nRounds: g.nRounds, totals: g.totals, start: g.start,
    log: g.log, lastScores: g.lastScores, roundResults: g.roundResults};
  if (room.phase === "rotate") {
    out.game.myPending = seatIdx >= 0 ? g.pending[seatIdx] : null;   // only YOUR hand
    out.game.rotated = g.rotateChoice.map((c) => c !== null);
    out.game.handSizes = g.pending.map((h) => h.length);
  }
  if (st) {
    out.game.table = {toMove: st.toMove, active: st.active, akey: st.akey, owner: st.owner, over: st.over,
      collected: st.collected, handSizes: st.hands.map((h) => h.length),
      chips: g.n === 2 ? st.chips : null, pts: g.n === 2 ? null : st.pts, ssUsed: g.n === 2 ? null : st.ssUsed};
    out.game.myHand = seatIdx >= 0 ? st.hands[seatIdx] : null;          // only YOUR hand
  }
  return out;
}
function send(ws, obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(room) {
  room.touched = Date.now();
  room.seats.forEach((s, p) => { if (s.type === "human" && s.ws) send(s.ws, view(room, p)); });
  (room.watchers || []).forEach((ws) => send(ws, view(room, -1)));
}

// ------------------------------------------------------------------ lobby actions
function seatOf(room, ws) { return room.seats.findIndex((s) => s.ws === ws); }
function addBot(room) {
  if (room.phase !== "lobby" || room.seats.length >= 5) return;
  const used = new Set(room.seats.map((s) => s.name));
  room.seats.push({type: "bot", name: BOT_NAMES.find((b) => !used.has(b)) || "Bot"});
}
function fillBots(room) { while (room.seats.length < room.settings.seats) addBot(room); }

function handle(ws, msg) {
  let m; try { m = JSON.parse(msg); } catch (e) { return; }
  if (!m || typeof m.t !== "string") return;
  if (m.t === "create") {
    const room = makeRoom();
    room.settings.seats = Math.min(5, Math.max(2, parseInt(m.seats, 10) || 4));
    room.settings.free = !!m.free;
    const tk = token();
    room.seats.push({type: "human", name: clean(m.name, 16) || "Player 1", token: tk, ws, connected: true, host: true});
    ws.room = room.code;
    send(ws, {t: "joined", code: room.code, token: tk});
    broadcast(room); return;
  }
  if (m.t === "join") {
    const room = rooms.get(clean(m.code, 4).toUpperCase());
    if (!room) { send(ws, {t: "error", msg: "No game with that code."}); return; }
    // a player whose seat a bot took over comes back and gets it back
    const back = m.token && room.seats.find((s) => s.type === "bot" && s.wasHuman && s.oldToken === m.token);
    if (back) {
      Object.assign(back, {type: "human", name: back.oldName, token: m.token, ws, connected: true, wasHuman: false});
      ws.room = room.code; ensureHost(room);
      send(ws, {t: "joined", code: room.code, token: m.token}); broadcast(room); scheduleBot(room); return;
    }
    // reconnect by token
    const mine = m.token && room.seats.find((s) => s.type === "human" && s.token === m.token);
    if (mine) {
      if (mine.ws && mine.ws !== ws) try { mine.ws.close(); } catch (e) {}
      mine.ws = ws; mine.connected = true; ws.room = room.code;
      if (m.name) mine.name = clean(m.name, 16) || mine.name;
      ensureHost(room);
      send(ws, {t: "joined", code: room.code, token: mine.token}); broadcast(room); return;
    }
    if (room.phase !== "lobby") {
      // take over a bot seat that replaced a dropped player, if there is one
      const freeBot = room.seats.find((s) => s.type === "bot" && s.wasHuman);
      if (!freeBot) { send(ws, {t: "error", msg: "That game has already started."}); return; }
      const tk = token();
      Object.assign(freeBot, {type: "human", name: clean(m.name, 16) || freeBot.name, token: tk, ws, connected: true, wasHuman: false});
      ws.room = room.code; send(ws, {t: "joined", code: room.code, token: tk}); broadcast(room); scheduleBot(room); return;
    }
    if (room.seats.length >= 5) { send(ws, {t: "error", msg: "That table is full."}); return; }
    const tk = token();
    room.seats.push({type: "human", name: clean(m.name, 16) || `Player ${room.seats.length + 1}`, token: tk, ws, connected: true});
    ws.room = room.code;
    send(ws, {t: "joined", code: room.code, token: tk});
    broadcast(room); return;
  }
  const room = rooms.get(ws.room);
  if (!room) return;
  const p = seatOf(room, ws), me = room.seats[p];
  if (p < 0) return;
  const isHost = !!me.host;
  switch (m.t) {
    case "chat": {
      const text = clean(m.text, 200); if (!text) return;
      room.chat.push({p, name: me.name, text, at: Date.now()}); if (room.chat.length > 100) room.chat.shift();
      broadcast(room); return;
    }
    case "rename": me.name = clean(m.name, 16) || me.name; broadcast(room); return;
    case "settings":
      if (!isHost || room.phase !== "lobby") return;
      if (m.seats) room.settings.seats = Math.min(5, Math.max(2, parseInt(m.seats, 10) || room.settings.seats));
      if (m.free !== undefined) room.settings.free = !!m.free;
      if (m.hints !== undefined) room.settings.hints = !!m.hints;
      if (BOT_LEVELS[m.level]) room.settings.level = m.level;
      broadcast(room); return;
    case "addBot": if (isHost) { addBot(room); broadcast(room); } return;
    case "removeSeat": {
      if (!isHost || room.phase !== "lobby") return;
      const k = parseInt(m.seat, 10), s = room.seats[k];
      if (!s || s === me) return;
      if (s.type === "human") { send(s.ws, {t: "kicked"}); if (s.ws) s.ws.room = null; }
      room.seats.splice(k, 1); broadcast(room); return;
    }
    case "start":
      if (!isHost || room.phase !== "lobby") return;
      fillBots(room);
      if (room.seats.length < 2) return;
      room.settings.seats = room.seats.length;
      startGame(room); return;
    case "rotate": setRotation(room, p, !!m.rotate); maybeBeginPlay(room); return;
    case "act": applyMove(room, p, m.a); return;
    case "hint": {
      if (!room.settings.hints || room.phase !== "play" || room.game.st.toMove !== p) return;
      const g = room.game, I = g.infos[p];       // YOUR info only: your hand + public moves
      const r = g.n === 2 ? S.ismctsChoose(I, {iterations: 1500, policy: POLICY, stats: true}) : N.ismctsChooseN(I, {iterations: 1500, stats: true});
      const tot = r.ranked.reduce((x, y) => x + y.n, 0) || 1;
      send(ws, {t: "hint", picks: r.ranked.slice(0, 3).map((o) => ({a: o.a, share: o.n / tot}))});
      return;
    }
    case "next":
      if (!isHost) return;
      if (room.phase === "roundEnd") { room.game.round++; startRound(room); }
      else if (room.phase === "gameEnd") { room.phase = "lobby"; room.game = null; room.seats = room.seats.filter((s) => s.type === "human" || !s.wasHuman); broadcast(room); }
      return;
    case "botTakeover": {             // host replaces a disconnected player with a bot
      if (!isHost || !room.game) return;
      const k = parseInt(m.seat, 10), s = room.seats[k];
      if (!s || s.type !== "human" || s.connected) return;
      room.seats[k] = {type: "bot", name: s.name + " (bot)", wasHuman: true, oldToken: s.token, oldName: s.name};
      if (room.phase === "rotate" && room.game.rotateChoice[k] === null) { decideRotation(room, k); maybeBeginPlay(room); }
      broadcast(room); scheduleBot(room); return;
    }
    case "leave": {
      if (room.phase === "lobby") { room.seats.splice(p, 1); }
      else { me.connected = false; me.ws = null; me.host = false; }
      ws.room = null; ensureHost(room);
      if (!humanSeats(room).some((s) => s.connected)) { /* keep the room for reconnects until idle cleanup */ }
      broadcast(room); return;
    }
  }
}

const wss = new WebSocketServer({server, path: "/ws", maxPayload: 4096});
wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  ws.on("message", (data) => { try { handle(ws, data.toString()); } catch (e) { console.error(e); } });
  ws.on("close", () => {
    const room = rooms.get(ws.room); if (!room) return;
    const s = room.seats.find((x) => x.ws === ws); if (!s) return;
    s.ws = null; s.connected = false;
    if (room.phase === "lobby") {          // in the lobby a closed tab gives up the seat after a grace period
      setTimeout(() => { if (!s.connected && room.phase === "lobby" && room.seats.includes(s)) { room.seats.splice(room.seats.indexOf(s), 1); if (s.host) { s.host = false; ensureHost(room); } broadcast(room); } }, 60000);
    }
    if (s.host) { s.host = false; ensureHost(room); }
    broadcast(room);
  });
});
setInterval(() => {
  wss.clients.forEach((ws) => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; try { ws.ping(); } catch (e) {} });
  const now = Date.now();
  for (const [code, room] of rooms) if (now - room.touched > ROOM_IDLE_MS) { clearTimeout(room.timers.bot); rooms.delete(code); }
}, 30000);

server.listen(PORT, () => console.log(`Scout online running on http://localhost:${PORT}`));
module.exports = {server, rooms};
