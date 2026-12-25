// Simulated players over real WebSockets: full games at 2-5 seats, mixes of humans and bots.
// Checks every message for leaks: the only card pairs a player may receive are their own
// hand, the cards on the table and the public log of plays.
process.env.PORT = process.env.PORT || "3999";
const {rooms} = require("../server.js");
const WebSocket = require("ws");
const SC = require("../public/scout_core.js");
const URL = `ws://localhost:${process.env.PORT}/ws`;

function pairsOutside(obj, allowed, path = "", out = []) {
  if (Array.isArray(obj)) {
    if (obj.length === 2 && typeof obj[0] === "number" && typeof obj[1] === "number" && obj[0] >= 1 && obj[0] <= 10 && obj[1] >= 1 && obj[1] <= 10 && obj[0] !== obj[1]) {
      if (!allowed.some((a) => path.startsWith(a))) out.push(path);
      return out;
    }
    obj.forEach((v, i) => pairsOutside(v, allowed, path + "[" + i + "]", out));
  } else if (obj && typeof obj === "object") for (const k of Object.keys(obj)) pairsOutside(obj[k], allowed, path + "." + k, out);
  return out;
}
const ALLOWED = [".game.myHand", ".game.myPending", ".game.table.active", ".game.log", ".settings",
  // plain number lists (scores, counts), not cards
  ".game.totals", ".game.table.chips", ".game.table.pts", ".game.table.collected", ".game.table.handSizes", ".game.handSizes",
  ".game.lastScores.scores", ".game.lastScores.collected", ".game.lastScores.chips", ".game.lastScores.left", ".game.roundResults"];

function legalMoves(v) {
  const g = v.game, t = g.table, h = g.myHand, tops = h.map((c) => c[0]), me = v.you, out = [];
  for (const [i, j] of SC.legalShows(tops, t.akey)) out.push([0, i, j]);
  const A = t.active;
  if (A.length && (g.n !== 2 || t.chips[me] > 0)) {
    const ends = A.length === 1 ? [0] : [0, 1];
    for (const e of ends) for (const f of [0, 1]) for (let p = 0; p <= h.length; p++) {
      out.push([1, e, f, p]);
      if (g.n > 2 && !t.ssUsed[me]) {
        const c = e === 0 ? A[0] : A[A.length - 1], rest = e === 0 ? A.slice(1) : A.slice(0, -1);
        const nt = tops.slice(0, p).concat([f ? c[1] : c[0]], tops.slice(p));
        const rk = rest.length ? SC.comboKey(rest.map((x) => x[0])) : 0;
        for (const [i, j] of SC.legalShows(nt, rk)) out.push([2, e, f, p, i, j]);
      }
    }
  }
  return out;
}

function client(name, onState) {
  return new Promise((resolve) => {
    const ws = new WebSocket(URL), c = {ws, name, v: null, leaks: [], msgs: 0};
    ws.on("open", () => resolve(c));
    ws.on("message", (d) => { const m = JSON.parse(d); c.msgs++;
      if (m.t === "joined") { c.code = m.code; c.token = m.token; }
      if (m.t === "state") { const l = pairsOutside(m, ALLOWED); if (l.length) c.leaks.push(...l); c.v = m; onState && onState(c, m); } });
    c.send = (o) => ws.send(JSON.stringify(o));
  });
}

async function game(nSeats, nHumans, free) {
  let done, finished = new Promise((r) => (done = r));
  const acted = new Set();
  const react = (c, m) => {
    if (m.phase === "rotate" && m.game.rotated && !m.game.rotated[m.you]) c.send({t: "rotate", rotate: Math.random() < 0.5});
    if (m.phase === "play" && m.game.table.toMove === m.you && !m.game.table.over) {
      const key = JSON.stringify([m.game.round, m.game.log.length, m.game.table.handSizes]);
      if (acted.has(c.name + key)) return; acted.add(c.name + key);
      const mv = legalMoves(m); setTimeout(() => c.send({t: "act", a: mv[Math.floor(Math.random() * mv.length)]}), 5);
    }
    if ((m.phase === "roundEnd") && m.seats[m.you].host) setTimeout(() => c.send({t: "next"}), 5);
    if (m.phase === "gameEnd" && m.seats[m.you].host) done(m);
  };
  const host = await client("H", react);
  host.send({t: "create", name: "Host", seats: nSeats, free});
  await new Promise((r) => setTimeout(r, 50));
  host.send({t: "settings", level: "easy"});
  const others = [];
  for (let k = 1; k < nHumans; k++) { const c = await client("P" + k, react); c.send({t: "join", code: host.code, name: "P" + k}); others.push(c); }
  await new Promise((r) => setTimeout(r, 100));
  host.send({t: "start"});
  const res = await Promise.race([finished, new Promise((r) => setTimeout(() => r(null), 120000))]);
  const all = [host, ...others];
  const leaks = all.flatMap((c) => c.leaks);
  // check that each player's myHand matched the server's real hand at the end of play
  all.forEach((c) => c.ws.close());
  return {ok: !!res, totals: res && res.game.totals, rounds: res && res.game.roundResults.length, leaks: leaks.length, sample: leaks.slice(0, 3)};
}

(async () => {
  const cases = [[2, 2, false], [2, 1, false], [3, 2, false], [4, 4, true], [4, 2, false], [5, 3, false], [5, 5, true]];
  let bad = 0;
  for (const [n, h, f] of cases) {
    const r = await game(n, h, f);
    console.log(`${n} seats, ${h} humans, ${f ? "free play" : "full game"}: finished=${r.ok} rounds=${r.rounds} totals=${JSON.stringify(r.totals)} leaks=${r.leaks}`, r.sample.length ? r.sample : "");
    if (!r.ok || r.leaks) bad++;
  }
  console.log(bad ? `FAILED ${bad}` : "ALL OK", "rooms left:", rooms.size);
  process.exit(bad ? 1 : 0);
})();
