// A player drops mid-game, the host lets a bot take the seat, the player rejoins with the same token.
process.env.PORT = "3998";
require("../server.js");
const WebSocket = require("ws");
const URL = "ws://localhost:3998/ws";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function client() { return new Promise((res) => { const ws = new WebSocket(URL), c = {ws, v: null};
  ws.on("open", () => res(c)); ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "joined") { c.code = m.code; c.token = m.token; } if (m.t === "state") c.v = m; });
  c.send = (o) => ws.send(JSON.stringify(o)); }); }
(async () => {
  const h = await client(); h.send({t: "create", name: "Host", seats: 3}); await wait(50);
  h.send({t: "settings", level: "easy"});
  const p = await client(); p.send({t: "join", code: h.code, name: "Pat"}); await wait(50);
  h.send({t: "start"}); await wait(300);
  const seat = p.v.you, before = JSON.stringify(p.v.game.myPending);
  p.ws.close(); await wait(200);
  const dropped = !h.v.seats[seat].connected;
  h.send({t: "botTakeover", seat}); await wait(300);
  const botNow = h.v.seats[seat].type === "bot";
  h.send({t: "rotate", rotate: false}); await wait(1500);     // host chooses; bots choose themselves
  const p2 = await client(); p2.send({t: "join", code: h.code, token: p.token, name: "Pat"}); await wait(300);
  const back = p2.v && p2.v.you === seat && p2.v.seats[seat].type === "human" && p2.v.seats[seat].connected;
  const hostStill = h.v.seats[h.v.you].host;
  console.log({dropped, botNow, back, sameSeat: p2.v.you === seat, hostStill, phase: p2.v.phase, handKept: !!(p2.v.game.myHand || p2.v.game.myPending)});
  // a stranger can't join a running game unless a bot is covering a dropped player
  const s = await client(); let err = null; s.ws.on("message", (d) => { const m = JSON.parse(d); if (m.t === "error") err = m.msg; });
  s.send({t: "join", code: h.code, name: "Stranger"}); await wait(200);
  console.log("stranger:", err);
  process.exit(dropped && botNow && back && hostStill && err ? 0 : 1);
})();
