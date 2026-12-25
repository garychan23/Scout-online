"use strict";
// Scout Online client. The server sends only your own hand + public info.
const $ = (id) => document.getElementById(id);
const SC = window.Scout;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const LS = {get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }};

let ws = null, V = null, wantCode = null, retry = 0, modalKey = null, chatSeen = 0, lastHint = null;
let ui = {};
const resetUI = () => { ui = {sel: null, mode: "idle", scoutEnd: 0, scoutFlip: 0, scoutPos: 0, posTouched: false, ss: null, hintMsg: ""}; };
resetUI();

// ------------------------------------------------------------------ connection
function connect() {
  ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
  ws.onopen = () => { retry = 0; if (wantCode) join(wantCode); };
  ws.onclose = () => { setTimeout(connect, Math.min(5000, 500 * 2 ** retry++)); if (V) toast("Reconnecting…"); };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === "joined") { wantCode = m.code; LS.set("scoutTok_" + m.code, m.token); history.replaceState(null, "", "/r/" + m.code); }
    else if (m.t === "error") { $("homeErr").textContent = m.msg; wantCode = null; show("home"); }
    else if (m.t === "kicked") { wantCode = null; V = null; history.replaceState(null, "", "/"); show("home"); $("homeErr").textContent = "The host removed you from the game."; }
    else if (m.t === "hint") showHint(m.picks);
    else if (m.t === "state") onState(m);
  };
}
const sendMsg = (o) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
function join(code) { sendMsg({t: "join", code, token: LS.get("scoutTok_" + code), name: myName()}); }
function myName() { return $("name").value.trim() || LS.get("scoutName") || ""; }
function toast(t) { const el = $("toast"); el.textContent = t; el.style.display = "block"; clearTimeout(toast.t); toast.t = setTimeout(() => (el.style.display = "none"), 2200); }
function show(sec) { ["home", "lobby", "game"].forEach((s) => $(s).classList.toggle("hidden", s !== sec)); }

// ------------------------------------------------------------------ home
let createSeats = 4, createFree = false;
$("cSeats").innerHTML = [2, 3, 4, 5].map((k) => `<button data-s="${k}">${k}</button>`).join("");
const paintCreate = () => {
  document.querySelectorAll("#cSeats button").forEach((b) => b.classList.toggle("on", +b.dataset.s === createSeats));
  document.querySelectorAll("#cLen button").forEach((b) => b.classList.toggle("on", (b.dataset.f === "1") === createFree));
};
document.querySelectorAll("#cSeats button").forEach((b) => (b.onclick = () => { createSeats = +b.dataset.s; paintCreate(); }));
document.querySelectorAll("#cLen button").forEach((b) => (b.onclick = () => { createFree = b.dataset.f === "1"; paintCreate(); }));
paintCreate();
$("name").value = LS.get("scoutName") || "";
$("name").onchange = () => LS.set("scoutName", $("name").value.trim());
const needName = () => { if (!$("name").value.trim()) { $("homeErr").textContent = "Enter your name first."; $("name").focus(); return true; } LS.set("scoutName", $("name").value.trim()); return false; };
$("btnCreate").onclick = () => { if (needName()) return; $("homeErr").textContent = ""; sendMsg({t: "create", name: myName(), seats: createSeats, free: createFree}); };
$("btnJoin").onclick = () => {
  if (needName()) return;
  const c = $("code").value.trim().toUpperCase();
  if (c.length !== 4) { $("homeErr").textContent = "Game codes are 4 letters."; return; }
  $("homeErr").textContent = ""; wantCode = c; join(c);
};
const urlCode = (location.pathname.match(/^\/r\/([A-Za-z]{4})/) || [])[1];
if (urlCode) { $("code").value = urlCode.toUpperCase(); if (LS.get("scoutName")) wantCode = urlCode.toUpperCase(); }

// ------------------------------------------------------------------ state
function onState(m) {
  const prevPhase = V && V.phase, prevRound = V && V.game && V.game.round;
  V = m;
  if (prevPhase !== m.phase || (m.game && m.game.round !== prevRound)) { resetUI(); if (modalKey && !["chat", "log", "rules", "menu"].includes(modalKey)) closeModal(); }
  if (m.game && m.game.table && m.game.table.toMove !== m.you && ui.mode !== "idle") resetUI();
  if (m.phase === "lobby") { show("lobby"); renderLobby(); }
  else { show("game"); renderGame(); }
  if (modalKey === "chat") renderChatList("chatList");
  const unread = m.chat.length - chatSeen;
  $("gChat").innerHTML = "Chat" + (unread > 0 && modalKey !== "chat" ? '<span class="dot"></span>' : "");
}
const nameOf = (p) => (p === V.you ? "You" : V.seats[p] ? V.seats[p].name : "?");

// ------------------------------------------------------------------ lobby
function renderLobby() {
  const me = V.seats[V.you] || {}, host = !!me.host, st = V.settings;
  $("lbCode").textContent = V.code;
  $("lbSeats").innerHTML = V.seats.map((s, k) => `<div class="seat"><span class="live ${s.connected ? "" : "off"}"></span>
    <span class="nm">${esc(s.name)}</span>${s.type === "bot" ? '<span class="tag">BOT</span>' : ""}${s.host ? '<span class="tag host">HOST</span>' : ""}${s.you ? '<span class="tag you">YOU</span>' : ""}
    ${host && !s.you ? `<button class="x" data-rm="${k}" title="Remove">✕</button>` : ""}</div>`).join("")
    + [...Array(Math.max(0, st.seats - V.seats.length))].map(() => '<div class="seat"><span class="live off"></span><span class="nm stat">Open seat — a bot will play if nobody joins</span></div>').join("");
  document.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => sendMsg({t: "removeSeat", seat: +b.dataset.rm})));
  $("lbHost").classList.toggle("hidden", !host); $("lbWait").classList.toggle("hidden", host);
  $("lbSize").innerHTML = [2, 3, 4, 5].map((k) => `<button data-s="${k}" class="${k === st.seats ? "on" : ""}" ${k < V.seats.length ? "disabled" : ""}>${k}</button>`).join("");
  document.querySelectorAll("#lbSize button").forEach((b) => (b.onclick = () => sendMsg({t: "settings", seats: +b.dataset.s})));
  document.querySelectorAll("#lbLen button").forEach((b) => { b.classList.toggle("on", (b.dataset.f === "1") === st.free); b.onclick = () => sendMsg({t: "settings", free: b.dataset.f === "1"}); });
  document.querySelectorAll("#lbLevel button").forEach((b) => { b.classList.toggle("on", b.dataset.l === st.level); b.onclick = () => sendMsg({t: "settings", level: b.dataset.l}); });
  document.querySelectorAll("#lbHints button").forEach((b) => { b.classList.toggle("on", (b.dataset.h === "1") === st.hints); b.onclick = () => sendMsg({t: "settings", hints: b.dataset.h === "1"}); });
  $("lbBot").disabled = V.seats.length >= 5;
  const bots = Math.max(0, st.seats - V.seats.length);
  $("lbNote").textContent = `${st.seats} players${st.seats === 2 ? " (2-player rules)" : ""}` + (bots ? ` · ${bots} bot${bots > 1 ? "s" : ""} will fill the empty seat${bots > 1 ? "s" : ""}` : "");
  renderChatList("lbChat");
}
$("lbCopy").onclick = async () => {
  const link = location.origin + "/r/" + V.code;
  try { if (navigator.share) await navigator.share({title: "Play Scout with me", text: `Join my Scout game (code ${V.code})`, url: link}); else { await navigator.clipboard.writeText(link); toast("Invite link copied"); } }
  catch (e) { try { await navigator.clipboard.writeText(link); toast("Invite link copied"); } catch (e2) { toast(link); } }
};
$("lbBot").onclick = () => sendMsg({t: "addBot"});
$("lbStart").onclick = () => sendMsg({t: "start"});
$("lbLeave").onclick = leaveGame;
function leaveGame() { sendMsg({t: "leave"}); wantCode = null; V = null; history.replaceState(null, "", "/"); closeModal(); show("home"); }
function renderChatList(id) {
  const el = $(id); if (!el) return;
  el.innerHTML = V.chat.map((c) => `<div><b>${esc(c.p === V.you ? "You" : c.name)}:</b> ${esc(c.text)}</div>`).join("") || '<span class="stat">No messages yet.</span>';
  el.scrollTop = el.scrollHeight;
  if (id === "chatList" || !$("lobby").classList.contains("hidden")) chatSeen = V.chat.length;
}
const sendChat = (inp) => { const t = inp.value.trim(); if (t) { sendMsg({t: "chat", text: t}); inp.value = ""; } };
$("lbSend").onclick = () => sendChat($("lbMsg"));
$("lbMsg").onkeydown = (e) => { if (e.key === "Enter") sendChat($("lbMsg")); };

// ------------------------------------------------------------------ cards
const cardHTML = (c, extra = "", attrs = "") => `<div class="card ${extra}" ${attrs}><span class="top v${c[0]}">${c[0]}</span><span class="bot v${c[1]}">${c[1]}</span></div>`;
const mini = (cs) => `<span class="mini">${cs.map((c) => cardHTML(c)).join("")}</span>`;
function describeKey(k) { if (!k) return ""; const n = Math.floor(k / 100), r = k % 100; return n === 1 ? "single" : n + "-card " + (r >= 50 ? "set" : "run"); }

// ------------------------------------------------------------------ game
function T() { return V.game.table; }
function myTurn() { const t = V.game && V.game.table; return V.phase === "play" && t && !t.over && t.toMove === V.you; }
function canScout() { const t = T(); return t.active.length > 0 && (V.game.n !== 2 || t.chips[V.you] > 0); }
function canSS() { const t = T(); return V.game.n !== 2 && t.active.length > 0 && !t.ssUsed[V.you]; }
function workingHand() {
  const h = V.game.myHand || [];
  if (!ui.ss) return h;
  const A = T().active, [end, flip, pos] = ui.ss, c = end === 0 ? A[0] : A[A.length - 1];
  return h.slice(0, pos).concat([flip ? [c[1], c[0]] : c], h.slice(pos));
}
function clientLegal(a) {     // quick check to enable buttons; the server re-checks everything
  if (!a || !myTurn()) return false;
  const t = T(), h = V.game.myHand;
  if (a[0] === 0) { const k = SC.comboKey(h.slice(a[1], a[2]).map((c) => c[0])); return k !== null && k > t.akey; }
  if (a[0] === 2 && !canSS()) return false;
  const A = t.active, c = a[1] === 0 ? A[0] : A[A.length - 1], rest = a[1] === 0 ? A.slice(1) : A.slice(0, -1);
  const nh = h.slice(0, a[3]).concat([a[2] ? [c[1], c[0]] : c], h.slice(a[3]));
  const rk = rest.length ? SC.comboKey(rest.map((x) => x[0])) : 0;
  const k = SC.comboKey(nh.slice(a[4], a[5]).map((x) => x[0]));
  return k !== null && k > rk;
}
function pendingAction() { if (!ui.sel) return null; return ui.ss ? [2, ui.ss[0], ui.ss[1], ui.ss[2], ui.sel[0], ui.sel[1] + 1] : [0, ui.sel[0], ui.sel[1] + 1]; }
function act(a) { sendMsg({t: "act", a}); resetUI(); }

function renderGame() {
  const g = V.game, n = g.n, me = V.you;
  $("gSub").textContent = `GAME ${V.code} · ${n} PLAYERS${V.settings.free ? " · FREE PLAY" : ""}`;
  $("gRound").innerHTML = g.nRounds === 1 ? "Free play" : `Round ${g.round + 1} / ${g.nRounds}`;
  $("gYou").textContent = me >= 0 ? g.totals[me] : "–";
  let lead = 0; g.totals.forEach((t, p) => { if (t > g.totals[lead]) lead = p; });
  $("gLead").textContent = `${nameOf(lead)} · ${g.totals[lead]}`;
  const t = g.table;
  const sizes = t ? t.handSizes : g.handSizes || [];
  const order = [...Array(n)].map((_, k) => (me + 1 + k) % n).filter((p) => p !== me);
  $("gOpps").innerHTML = order.map((p) => {
    const s = V.seats[p] || {}, turn = t && !t.over && t.toMove === p, rotating = V.phase === "rotate" && !g.rotated[p];
    const extra = t ? (n === 2 ? `chips ${t.chips[p]}` : `chips ${t.pts[p]}`) + ` · capt ${t.collected[p]}` : rotating ? "choosing…" : "ready";
    return `<div class="orow ${turn ? "turn" : ""}"><span class="live ${s.connected ? "" : "off"}"></span><span class="nm">${esc(s.name || "?")}</span>
      <span class="bk">${'<span class="back"></span>'.repeat(sizes[p] || 0)}</span>${n > 2 && t ? `<span class="badge ${t.ssUsed[p] ? "off" : ""}">S&amp;S</span>` : ""}
      <span class="st">${extra} · <b>${g.totals[p]}</b></span></div>`;
  }).join("");
  if (!t) {
    $("gYouInfo").textContent = ""; $("gActive").innerHTML = ""; $("gActLbl").textContent = "Choosing which way to hold hands…"; $("gMsg").textContent = "";
    $("gHand").innerHTML = ""; renderTray(false); renderButtons(); phaseModals(); return;
  }
  $("gYouInfo").innerHTML = me < 0 ? "" : (n === 2 ? "●".repeat(t.chips[me]) + "○".repeat(3 - t.chips[me]) + " · " : `chips ${t.pts[me]} · `) + `captured ${t.collected[me]}` + (n > 2 ? ` · S&S ${t.ssUsed[me] ? "used" : "ready"}` : "");
  const placing = ui.mode === "scout" || ui.mode === "ss";
  const A = t.active;
  $("gActLbl").textContent = A.length ? `${t.owner === me ? "Your" : esc(nameOf(t.owner)) + "'s"} ${describeKey(t.akey)}` + (myTurn() ? " — beat it, or tap an end card to scout" : "") : t.over ? "" : "Table is empty — show anything";
  $("gActive").innerHTML = A.map((c, i) => {
    const isEnd = i === 0 || i === A.length - 1, chosen = (ui.scoutEnd === 0 && i === 0) || (ui.scoutEnd === 1 && i === A.length - 1);
    let cls = "big";
    if ((placing || ui.mode === "ssShow") && chosen) cls += " dim";
    else if (myTurn() && isEnd && ui.mode === "idle" && canScout()) cls += " tappable";
    return cardHTML(c, cls, `data-a="${i}"`);
  }).join("");
  const last = g.log[g.log.length - 1];
  const lastTxt = !last ? "" : last.kind === "show" ? `${nameOf(last.p)} showed ${last.cards.map((c) => c[0]).join(" ")}${last.took.length ? `, took ${last.took.length}` : ""}`
    : last.kind === "scout" ? `${nameOf(last.p)} scouted ${last.card[0]}/${last.card[1]}` : `${nameOf(last.p)} scouted & showed ${last.cards.map((c) => c[0]).join(" ")}`;
  $("gMsg").textContent = ui.mode === "ssShow" ? "Now pick the cards to show" : myTurn() ? "Your turn" + (lastTxt ? ` · ${lastTxt}` : "") : t.over ? "" : `${nameOf(t.toMove)}'s turn` + (lastTxt ? ` · ${lastTxt}` : "");
  $("gTable").classList.toggle("hide", placing);
  $("gPickHead").classList.toggle("show", placing);
  $("gPickHead").textContent = ui.hintMsg && placing ? ui.hintMsg : "Tap a ▾ gap (or use Move) to choose where the green card goes";
  // hand
  const avail = Math.min(window.innerWidth, 560) - 20;
  let html = "";
  if (placing) {
    const H = g.myHand, nH = H.length, perRow = nH + 1 <= 7 ? nH + 1 : Math.ceil((nH + 1) / 2);
    const w = Math.max(38, Math.min(60, Math.floor(avail / (perRow * 1.3))));
    const cs = `width:${w}px;height:${Math.round(w * 1.55)}px`, fs = `font-size:${Math.round(w * 0.55)}px`, fs2 = `font-size:${Math.round(w * 0.27)}px`;
    const pc = scoutCard();
    for (let i = 0; i <= nH; i++) {
      if (i === ui.scoutPos) html += `<div class="card hcard newc" data-g="${i}" style="${cs}"><span class="top v${pc[0]}" style="${fs}">${pc[0]}</span><span class="bot v${pc[1]}" style="${fs2}">${pc[1]}</span></div>`;
      else html += `<div class="gapm" data-g="${i}" style="width:${Math.floor(w * 0.3)}px;font-size:${Math.round(w * 0.3)}px">▾</div>`;
      if (i === nH) break;
      const c = H[i];
      html += `<div class="card hcard" style="${cs}"><span class="top v${c[0]}" style="${fs}">${c[0]}</span><span class="bot v${c[1]}" style="${fs2}">${c[1]}</span></div>`;
    }
  } else if (g.myHand) {
    const H = workingHand(), w = Math.max(20, Math.min(56, Math.floor(avail / Math.max(H.length, 6))));
    const cs = `width:${w}px;height:${Math.round(w * 1.55)}px`, fs = `font-size:${Math.round(w * 0.55)}px`, fs2 = `font-size:${Math.round(w * 0.27)}px`;
    H.forEach((c, i) => {
      const sel = ui.sel && i >= ui.sel[0] && i <= ui.sel[1], isNew = ui.ss && i === ui.ss[2];
      html += `<div class="card hcard ${sel ? "sel" : ""}" data-h="${i}" style="${cs}${isNew ? ";border-color:#5fd39a" : ""}"><span class="top v${c[0]}" style="${fs}">${c[0]}</span><span class="bot v${c[1]}" style="${fs2}">${c[1]}</span></div>`;
    });
  }
  $("gHand").innerHTML = html;
  $("gHand").classList.toggle("placing", placing);
  renderTray(placing);
  renderButtons();
  phaseModals();
}
function renderButtons() {
  const g = V.game, mt = myTurn();
  const pa = pendingAction(), valid = mt && pa && clientLegal(pa);
  $("gCtl").classList.toggle("four", g.n !== 2 || V.settings.hints);
  $("bSS").classList.toggle("hidden", g.n === 2);
  $("bHint").classList.toggle("hidden", !V.settings.hints);
  $("bShow").disabled = !valid;
  $("bShow").textContent = ui.sel && !valid && mt ? "Not valid" : "Show";
  const busy = ui.mode !== "idle";
  $("bScout").disabled = !(mt && (busy || canScout()));
  $("bScout").textContent = busy ? "Cancel" : g.n === 2 && g.table ? `Scout (${g.table.chips[V.you]})` : "Scout";
  $("bSS").disabled = !(mt && canSS() && !busy);
  $("bHint").disabled = !mt || busy;
}

// ---------------------------------------------------------------- scouting tray
function scoutCard() { const A = T().active, c = ui.scoutEnd === 0 ? A[0] : A[A.length - 1]; return ui.scoutFlip ? [c[1], c[0]] : c; }
function bestPos(v) {
  const t = V.game.myHand.map((c) => c[0]); let best = t.length, bf = -1;
  for (let p = 0; p <= t.length; p++) { let f = 0;
    if (p > 0) f += t[p - 1] === v ? 2 : Math.abs(t[p - 1] - v) === 1 ? 1 : 0;
    if (p < t.length) f += t[p] === v ? 2 : Math.abs(t[p] - v) === 1 ? 1 : 0;
    if (f > bf) { bf = f; best = p; } }
  return bf > 0 ? best : t.length;
}
function autoPlace() { if (!ui.posTouched) ui.scoutPos = bestPos(scoutCard()[0]); }
function startScout(kind, end = 0) { resetUI(); ui.mode = kind; ui.scoutEnd = T().active.length === 1 ? 0 : end; autoPlace(); renderGame(); }
function renderTray(placing) {
  $("gTray").classList.toggle("show", placing); $("gCtl").style.display = placing ? "none" : "";
  if (!placing) { $("gTray").innerHTML = ""; return; }
  const A = T().active, L = A[0], R = A[A.length - 1], nH = V.game.myHand.length, pc = scoutCard(), one = A.length === 1;
  const base = ui.scoutFlip ? [pc[1], pc[0]] : pc;
  $("gTray").innerHTML = `
    <div class="trow">
      <div class="tgroup"><div class="glbl">TAKE</div><div class="gbtns">
        <button class="facebtn ${ui.scoutEnd === 0 ? "on" : ""}" id="tLeft">${cardHTML(L)}${one ? "Only card" : "Left"}</button>
        ${one ? "" : `<button class="facebtn ${ui.scoutEnd === 1 ? "on" : ""}" id="tRight">${cardHTML(R)}Right</button>`}</div></div>
      <div class="tgroup"><div class="glbl">SIDE UP</div><div class="gbtns">
        <button class="facebtn ${ui.scoutFlip ? "" : "on"}" id="tSideA">${cardHTML(base)}${base[0]} top</button>
        <button class="facebtn ${ui.scoutFlip ? "on" : ""}" id="tSideB">${cardHTML([base[1], base[0]])}${base[1]} top</button></div></div></div>
    <div class="trow"><button class="tbtn" id="tL" ${ui.scoutPos === 0 ? "disabled" : ""}>◀ Move</button>
      <span class="stat" style="flex:1;text-align:center">${ui.scoutPos === 0 ? "far left" : ui.scoutPos === nH ? "far right" : `after card ${ui.scoutPos}`}</span>
      <button class="tbtn" id="tR" ${ui.scoutPos === nH ? "disabled" : ""}>Move ▶</button></div>
    <div class="trow"><button class="tbtn" id="tCancel">Cancel</button><button class="tbtn go" id="tOk">${ui.mode === "ss" ? "Next: pick cards to show" : "Confirm scout"}</button></div>`;
  $("tLeft").onclick = () => { ui.scoutEnd = 0; ui.scoutFlip = 0; autoPlace(); renderGame(); };
  if (!one) $("tRight").onclick = () => { ui.scoutEnd = 1; ui.scoutFlip = 0; autoPlace(); renderGame(); };
  $("tSideA").onclick = () => { if (ui.scoutFlip) { ui.scoutFlip = 0; autoPlace(); renderGame(); } };
  $("tSideB").onclick = () => { if (!ui.scoutFlip) { ui.scoutFlip = 1; autoPlace(); renderGame(); } };
  $("tL").onclick = () => { ui.scoutPos = Math.max(0, ui.scoutPos - 1); ui.posTouched = true; renderGame(); };
  $("tR").onclick = () => { ui.scoutPos = Math.min(nH, ui.scoutPos + 1); ui.posTouched = true; renderGame(); };
  $("tCancel").onclick = () => { resetUI(); renderGame(); };
  $("tOk").onclick = () => {
    if (ui.mode === "scout") { act([1, ui.scoutEnd, ui.scoutFlip, ui.scoutPos]); renderGame(); return; }
    ui.ss = [ui.scoutEnd, ui.scoutFlip, ui.scoutPos]; ui.mode = "ssShow"; ui.sel = [ui.scoutPos, ui.scoutPos]; renderGame();
  };
}

// ---------------------------------------------------------------- input
$("gHand").addEventListener("click", (e) => {
  if (!myTurn()) return;
  if (ui.mode === "scout" || ui.mode === "ss") {
    const g = e.target.closest("[data-g]"); if (!g) return;
    const p = +g.dataset.g; if (p === ui.scoutPos) ui.scoutFlip ^= 1; else { ui.scoutPos = p; ui.posTouched = true; }
    renderGame(); return;
  }
  const c = e.target.closest("[data-h]"); if (!c || !(ui.mode === "idle" || ui.mode === "ssShow")) return;
  const i = +c.dataset.h;
  if (!ui.sel) ui.sel = [i, i];
  else if (i === ui.sel[0] && i === ui.sel[1]) ui.sel = null;
  else if (i === ui.sel[0] - 1) ui.sel = [i, ui.sel[1]];
  else if (i === ui.sel[1] + 1) ui.sel = [ui.sel[0], i];
  else if (i === ui.sel[0] && ui.sel[1] > i) ui.sel = [i + 1, ui.sel[1]];
  else if (i === ui.sel[1] && ui.sel[0] < i) ui.sel = [ui.sel[0], i - 1];
  else ui.sel = [i, i];
  renderGame();
});
$("gActive").addEventListener("click", (e) => {
  const c = e.target.closest("[data-a]"); if (!c || !myTurn()) return;
  const i = +c.dataset.a, last = T().active.length - 1;
  if (ui.mode === "idle") {
    if (!canScout()) { toast(V.game.n === 2 ? "No scout chips left this round" : "Nothing to scout"); return; }
    if (i !== 0 && i !== last) { toast("Only the cards at either end can be scouted"); return; }
    startScout("scout", i === 0 ? 0 : 1);
  }
});
$("bShow").onclick = () => { const pa = pendingAction(); if (pa && clientLegal(pa)) { act(pa); renderGame(); } };
$("bScout").onclick = () => { if (ui.mode !== "idle") { resetUI(); renderGame(); } else startScout("scout"); };
$("bSS").onclick = () => startScout("ss");
$("bHint").onclick = () => { modal("hint", '<h2>Suggestion</h2><p class="stat">Thinking…</p>'); sendMsg({t: "hint"}); };
window.addEventListener("resize", () => V && V.phase !== "lobby" && renderGame());

// ---------------------------------------------------------------- suggestions
function describeMove(a) {
  const t = T(), A = t.active, H = V.game.myHand;
  if (a[0] === 0) return `Show ${H.slice(a[1], a[2]).map((c) => c[0]).join("-")}` + (A.length ? ` — takes ${A.length}` : "");
  const c = a[1] === 0 ? A[0] : A[A.length - 1], up = a[2] ? [c[1], c[0]] : c;
  const where = a[3] === 0 ? "at the far left" : a[3] === H.length ? "at the far right" : `after your ${H[a[3] - 1][0]}`;
  const base = `${A.length > 1 ? (a[1] ? "right" : "left") + " card" : "the card"} (${c[0]}/${c[1]}) with ${up[0]} on top, ${where}`;
  if (a[0] === 1) return `Scout the ${base}`;
  const nh = H.slice(0, a[3]).concat([up], H.slice(a[3]));
  return `Scout & Show: take the ${base}, then show ${nh.slice(a[4], a[5]).map((x) => x[0]).join("-")}`;
}
function showHint(picks) {
  if (modalKey !== "hint" || !myTurn()) return;
  lastHint = picks;
  modal("hint", `<h2>Suggestion</h2><p>What the bot would do in your seat, using only your cards and the public moves.</p>
    ${picks.map((o, k) => `<div class="pick ${k === 0 ? "top1" : ""}"><b>${k + 1}. ${esc(describeMove(o.a))}</b>
      <div class="stat">picked ${Math.round(o.share * 100)}% of the time</div><div class="bar" style="width:${Math.max(4, Math.round(o.share * 100))}%"></div></div>`).join("")}
    <div class="row"><button class="btn alt" id="hClose">Close</button><button class="btn alt" id="hShow">Show me</button><button class="btn" id="hPlay">Play #1</button></div>`, true);
  $("hClose").onclick = closeModal;
  $("hPlay").onclick = () => { closeModal(); act(picks[0].a); renderGame(); };
  $("hShow").onclick = () => {
    closeModal(); const a = picks[0].a; resetUI();
    if (a[0] === 0) ui.sel = [a[1], a[2] - 1];
    else if (a[0] === 1) { ui.mode = "scout"; ui.scoutEnd = a[1]; ui.scoutFlip = a[2]; ui.scoutPos = a[3]; ui.posTouched = true; ui.hintMsg = "Suggested spot is shown in green — tap Confirm"; }
    else { ui.mode = "ssShow"; ui.scoutEnd = a[1]; ui.scoutFlip = a[2]; ui.ss = [a[1], a[2], a[3]]; ui.sel = [a[4], a[5] - 1]; }
    renderGame();
  };
}

// ---------------------------------------------------------------- phase modals (rotation, results)
function phaseModals() {
  const g = V.game, me = V.you;
  if (V.phase === "rotate" && me >= 0) {
    if (!g.rotated[me]) {
      const h = g.myPending;
      modal("rot" + g.round, `<h2>${g.nRounds === 1 ? "Free play" : `Round ${g.round + 1} of ${g.nRounds}`}</h2>
        <p>${g.start === me ? "You lead this round." : esc(nameOf(g.start)) + " leads this round."} You can't rearrange your cards, but you can turn your whole hand around once, now.</p>
        <div class="opt"><b>Keep</b>${mini(h)}</div><div class="opt"><b>Turn around</b>${mini(SC.rotateHand(h))}</div>
        <div class="row"><button class="btn alt" id="rKeep">Keep</button><button class="btn" id="rTurn">Turn around</button></div>`);
      $("rKeep").onclick = () => { sendMsg({t: "rotate", rotate: false}); modal("rotwait", '<h2>Waiting…</h2><p>Waiting for the other players to choose.</p>'); };
      $("rTurn").onclick = () => { sendMsg({t: "rotate", rotate: true}); modal("rotwait", '<h2>Waiting…</h2><p>Waiting for the other players to choose.</p>'); };
    } else if (modalKey !== "rotwait" && !["chat", "log", "rules", "menu"].includes(modalKey)) modal("rotwait", '<h2>Waiting…</h2><p>Waiting for the other players to choose.</p>');
    return;
  }
  if (modalKey === "rotwait" || (modalKey || "").startsWith("rot")) closeModal();
  if ((V.phase === "roundEnd" || V.phase === "gameEnd") && g.lastScores) {
    const L = g.lastScores, n = g.n, host = V.seats[me] && V.seats[me].host;
    const why = L.reason === "out" ? `${nameOf(L.exempt)} ran out of cards.` : L.reason === "stuck" ? `${nameOf(1 - L.exempt)} couldn't show and had no chips.` : L.reason === "allscouted" ? `Everyone scouted ${L.exempt === me ? "your" : esc(nameOf(L.exempt)) + "'s"} set.` : "";
    const rows = [...Array(n)].map((_, p) => `<tr class="${p === me ? "me" : ""}"><td>${esc(nameOf(p))}</td><td>${L.collected[p]}</td><td>${L.chips[p]}</td><td>${L.exempt === p || !L.left[p] ? 0 : "−" + L.left[p]}</td><td>${L.scores[p]}</td><td>${g.totals[p]}</td></tr>`).join("");
    let head = `Round ${g.round + 1} over`;
    if (V.phase === "gameEnd") {
      const top = Math.max(...g.totals), winners = g.totals.map((t, p) => (t === top ? p : -1)).filter((p) => p >= 0);
      head = winners.includes(me) ? (winners.length === 1 ? "You win! 🎪" : "Shared win!") : `${esc(winners.map(nameOf).join(" & "))} win${winners.length === 1 ? "s" : ""}`;
    }
    const key = V.phase + g.round;
    if (modalKey === key) return;
    modal(key, `<h2>${head}</h2><p>${why}</p><table class="sc"><tr><th></th><th>capt.</th><th>chips</th><th>hand</th><th>round</th><th>total</th></tr>${rows}</table>
      ${host ? `<div class="row"><button class="btn" id="mNext">${V.phase === "gameEnd" ? "Back to lobby" : `Start round ${g.round + 2}`}</button></div>` : `<p class="stat">Waiting for the host to continue…</p>`}`);
    if (host) $("mNext").onclick = () => sendMsg({t: "next"});
    return;
  }
  if (modalKey && (modalKey.startsWith("roundEnd") || modalKey.startsWith("gameEnd"))) closeModal();
}

// ---------------------------------------------------------------- side screens
$("gLog").onclick = () => {
  const g = V.game, L = g.log || [];
  const rows = L.slice().reverse().map((e) => `<div class="logrow"><span class="who">${esc(nameOf(e.p))}</span>` +
    (e.kind === "show" ? `<span class="what">showed</span>${mini(e.cards)}${e.took.length ? `<span class="what">took</span>${mini(e.took)}` : ""}`
      : e.kind === "scout" ? `<span class="what">scouted ${e.from ? "right" : "left"}</span>${mini([e.card])}`
      : `<span class="what">scout &amp; show: took</span>${mini([e.card])}<span class="what">showed</span>${mini(e.cards)}${e.took.length ? `<span class="what">took</span>${mini(e.took)}` : ""}`) + "</div>").join("")
    || '<p class="stat">Nothing played yet this round.</p>';
  const piles = [...Array(g.n)].map((_, p) => { const taken = L.filter((e) => e.p === p && e.took).flatMap((e) => e.took);
    return `<div class="opt"><b>${esc(nameOf(p))} <span class="stat">· captured ${taken.length}</span></b>${taken.length ? mini(taken) : ""}</div>`; }).join("");
  modal("log", `<h2>This round</h2>${piles}<h2 style="margin-top:12px">Plays, newest first</h2>${rows}<div class="row"><button class="btn" id="lgOk">Close</button></div>`);
  $("lgOk").onclick = closeModal;
};
$("gChat").onclick = () => {
  modal("chat", `<h2>Chat</h2><div class="chatbox" id="chatList"></div>
    <div class="row"><input class="txt" id="chatMsg" maxlength="200" placeholder="Say something"><button class="btn" id="chatSend" style="flex:0 0 70px">Send</button></div>
    <div class="row"><button class="btn alt" id="chatClose">Close</button></div>`);
  renderChatList("chatList");
  $("chatSend").onclick = () => sendChat($("chatMsg"));
  $("chatMsg").onkeydown = (e) => { if (e.key === "Enter") sendChat($("chatMsg")); };
  $("chatClose").onclick = () => { closeModal(); $("gChat").innerHTML = "Chat"; };
};
$("gRules").onclick = () => { modal("rules", `<h2>How to play</h2>
  <p><b>Your hand</b> can't be rearranged. Each card has a number at each end; the big one is in play. At the start of a round you may turn your whole hand around.</p>
  <p><b>Show:</b> tap neighbouring cards that are all the same number or a straight run (e.g. 4 5 6), then Show. It must beat the table: more cards wins; same count — a set beats a run; otherwise the higher lowest number wins. You take the cards you beat (1 point each).</p>
  <p><b>Scout:</b> tap a card at either end of the table, pick which number goes on top and where it goes in your hand, then Confirm.</p>
  <p><b>2 players:</b> 3 scout chips per round, you go again after scouting, unspent chips are 1 point each; 2 rounds.</p>
  <p><b>3–5 players:</b> scouting gives the set's owner a chip (1 point) and ends your turn. Once per round: Scout &amp; Show. A round also ends if everyone else scouts after a show. One round per player.</p>
  <p>Cards left in hand are −1 each, except for the player who went out or whose set nobody beat.</p>
  <div class="row"><button class="btn" id="rOk">Got it</button></div>`); $("rOk").onclick = closeModal; };
$("gMenu").onclick = () => {
  const me = V.seats[V.you] || {}, host = me.host;
  const dropped = V.seats.map((s, k) => [s, k]).filter(([s]) => s.type === "human" && !s.connected);
  modal("menu", `<h2>Game ${esc(V.code)}</h2>
    <div class="row"><button class="btn alt" id="mCopy">Copy invite link</button></div>
    ${host && dropped.length ? `<p>Players who dropped out can be replaced by a bot so the game can go on. They can rejoin with the same link and take their seat back.</p>
      ${dropped.map(([s, k]) => `<div class="row"><button class="btn alt" data-bt="${k}">Let a bot play for ${esc(s.name)}</button></div>`).join("")}` : ""}
    <div class="row"><button class="btn alt" id="mLeave">Leave game</button><button class="btn" id="mClose">Close</button></div>`);
  $("mCopy").onclick = () => $("lbCopy").onclick();
  document.querySelectorAll("[data-bt]").forEach((b) => (b.onclick = () => { sendMsg({t: "botTakeover", seat: +b.dataset.bt}); closeModal(); }));
  $("mLeave").onclick = leaveGame; $("mClose").onclick = closeModal;
};
function modal(key, html, force) {
  if (modalKey === key && !force && key !== "hint") return;
  modalKey = key; $("mpanel").innerHTML = html; $("modal").classList.add("show");
}
function closeModal() { modalKey = null; $("modal").classList.remove("show"); }

connect();
