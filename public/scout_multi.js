// SCOUT 3-5 players (standard rules) + bots. JavaScript port of scout/nplayer.py.
// Actions: [0,i,j] show; [1,end,flip,pos] scout; [2,end,flip,pos,i,j] scout & show.
(function (root) {
  "use strict";
  const S = typeof module !== "undefined" && module.exports ? require("./scout_core.js") : root.Scout;
  const {comboKey, legalShows, scoutActions, rotateHand, cid, bestInsertion, handValue, minSegments} = S;
  const SHOW = 0, SCOUT = 1, SS = 2;

  function deckFor(n) {
    const out = [];
    for (let a = 1; a <= 10; a++) for (let b = a + 1; b <= 10; b++) {
      if (n === 3 && b === 10) continue;
      if (n === 4 && a === 9 && b === 10) continue;
      out.push([a, b]);
    }
    return out;
  }

  function ssActions(tops, active, akey) {
    const out = [];
    for (const [, end, flip, pos] of scoutActions(tops, active, true)) {
      const card = end === 0 ? active[0] : active[active.length - 1];
      const rest = end === 0 ? active.slice(1) : active.slice(0, -1);
      const rk = rest.length ? comboKey(rest.map((c) => c[0])) : 0;
      const v = flip ? card[1] : card[0];
      const nt = tops.slice(0, pos).concat([v], tops.slice(pos));
      for (const [i, j, k] of legalShows(nt, rk)) {
        const L = j - i;
        if (L === nt.length || (L >= 2 && ((i <= pos && pos < j) || (rest.length && k <= akey)))) out.push([SS, end, flip, pos, i, j]);
      }
    }
    return out;
  }

  class RoundStateN {
    constructor(hands, start) {
      this.n = hands.length; this.hands = hands.map((h) => h.map((c) => c.slice()));
      this.pts = new Array(this.n).fill(0); this.ssUsed = new Array(this.n).fill(false);
      this.collected = new Array(this.n).fill(0); this.active = []; this.akey = 0; this.owner = -1;
      this.toMove = start; this.over = false; this.exempt = -1;
    }
    clone() {
      const s = Object.create(RoundStateN.prototype);
      s.n = this.n; s.hands = this.hands.map((h) => h.slice()); s.pts = this.pts.slice(); s.ssUsed = this.ssUsed.slice();
      s.collected = this.collected.slice(); s.active = this.active.slice(); s.akey = this.akey; s.owner = this.owner;
      s.toMove = this.toMove; s.over = this.over; s.exempt = this.exempt; return s;
    }
    tops(p) { return this.hands[p].map((c) => c[0]); }
    legalActions() {
      const p = this.toMove, tops = this.tops(p);
      const acts = legalShows(tops, this.akey).map((x) => [SHOW, x[0], x[1]]);
      if (this.active.length) {
        acts.push(...scoutActions(tops, this.active, true));
        if (!this.ssUsed[p]) acts.push(...ssActions(tops, this.active, this.akey));
      }
      return acts;
    }
    _scout(p, end, flip, pos) {
      let card = end === 0 ? this.active.shift() : this.active.pop();
      if (flip) card = [card[1], card[0]];
      this.hands[p].splice(pos, 0, card);
      this.pts[this.owner]++;
      this.akey = this.active.length ? comboKey(this.active.map((c) => c[0])) : 0;
    }
    _show(p, i, j) {
      const hand = this.hands[p], seg = hand.slice(i, j), key = comboKey(seg.map((c) => c[0]));
      if (key === null || key <= this.akey) throw new Error("illegal show");
      hand.splice(i, j - i);
      this.collected[p] += this.active.length; this.active = seg; this.akey = key; this.owner = p;
      if (!hand.length) { this.over = true; this.exempt = p; } else this.toMove = (p + 1) % this.n;
    }
    apply(a) {
      const p = this.toMove;
      if (a[0] === SHOW) this._show(p, a[1], a[2]);
      else if (a[0] === SCOUT) {
        if (!this.active.length) throw new Error("nothing to scout");
        this._scout(p, a[1], a[2], a[3]);
        this.toMove = (p + 1) % this.n;
        if (this.toMove === this.owner) { this.over = true; this.exempt = this.owner; }
      } else {
        if (this.ssUsed[p] || !this.active.length) throw new Error("illegal scout & show");
        this.ssUsed[p] = true; this._scout(p, a[1], a[2], a[3]); this._show(p, a[4], a[5]);
      }
    }
    isLegal(a) {
      const h = this.hands[this.toMove].length;
      if (a[0] !== SHOW && (a[3] < 0 || a[3] > h)) return false;
      if (a[0] !== SHOW && this.active.length === 1 && a[1] === 1) return false;
      try { this.clone().apply(a); return true; } catch (e) { return false; }
    }
    roundScores() {
      return this.hands.map((h, p) => this.collected[p] + this.pts[p] - (this.exempt === p ? 0 : h.length));
    }
  }

  function publicEvent(st, a) {
    const p = st.toMove;
    if (a[0] === SHOW) return {type: "show", player: p, cards: st.hands[p].slice(a[1], a[2])};
    const end = a[1], card = end === 0 ? st.active[0] : st.active[st.active.length - 1];
    if (a[0] === SCOUT) return {type: "scout", player: p, end, card};
    const placed = a[2] ? [card[1], card[0]] : card;
    const h = st.hands[p].slice(0, a[3]).concat([placed], st.hands[p].slice(a[3]));
    return {type: "scoutshow", player: p, end, card, cards: h.slice(a[4], a[5])};
  }

  class InfoStateN {
    constructor(seat, n) { this.me = seat; this.n = n; this.deck = deckFor(n); this.roundNo = 0; this.nRounds = n; this.totals = new Array(n).fill(0); this.reset(); }
    reset() {
      const n = this.n;
      this.hand = []; this.sizes = new Array(n).fill(this.deck.length / n); this.pts = new Array(n).fill(0);
      this.ssUsed = new Array(n).fill(false); this.collected = new Array(n).fill(0); this.active = []; this.akey = 0;
      this.owner = -1; this.toMove = 0; this.known = Array.from({length: n}, () => new Set()); this.seen = new Set();
    }
    newRound(r, hand, start, totals) {
      this.reset(); this.roundNo = r; this.totals = totals.slice(); this.hand = hand.map((c) => c.slice()); this.toMove = start;
      for (const c of hand) this.seen.add(cid(c));
    }
    rotate() { this.hand = rotateHand(this.hand); }
    _scout(p, end, act) {
      const card = end === 0 ? this.active.shift() : this.active.pop();
      this.pts[this.owner]++;
      if (p === this.me) { this.hand.splice(act[3], 0, act[2] ? [card[1], card[0]] : card); this.sizes[p] = this.hand.length; }
      else { this.sizes[p]++; this.known[p].add(cid(card)); }
      this.akey = this.active.length ? comboKey(this.active.map((c) => c[0])) : 0;
    }
    _show(p, cards, act) {
      if (p === this.me) { const i = act[0] === SHOW ? act[1] : act[4], j = act[0] === SHOW ? act[2] : act[5];
        this.hand.splice(i, j - i); this.sizes[p] = this.hand.length; }
      else { this.sizes[p] -= cards.length; for (const c of cards) this.known[p].delete(cid(c)); }
      for (const c of cards) this.seen.add(cid(c));
      this.collected[p] += this.active.length; this.active = cards.map((c) => c.slice());
      this.akey = comboKey(this.active.map((c) => c[0])); this.owner = p; this.toMove = (p + 1) % this.n;
    }
    onEvent(ev) {
      const p = ev.player, act = ev.action;
      if (ev.type === "show") this._show(p, ev.cards, act);
      else if (ev.type === "scout") { this._scout(p, ev.end, act); this.toMove = (p + 1) % this.n; }
      else if (ev.type === "scoutshow") { this.ssUsed[p] = true; this._scout(p, ev.end, act); this._show(p, ev.cards, act); }
      else if (ev.type === "round_end") this.totals = ev.totals.slice();
    }
    legalActions() {
      const tops = this.hand.map((c) => c[0]);
      const acts = legalShows(tops, this.akey).map((x) => [SHOW, x[0], x[1]]);
      if (this.active.length) {
        acts.push(...scoutActions(tops, this.active, true));
        if (!this.ssUsed[this.me]) acts.push(...ssActions(tops, this.active, this.akey));
      }
      return acts;
    }
    determinize(rnd) {
      const pool = this.deck.filter((c) => !this.seen.has(cid(c)));
      const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
      shuffle(pool);
      const hands = []; let k = 0;
      for (let p = 0; p < this.n; p++) {
        if (p === this.me) { hands[p] = this.hand; continue; }
        const h = [...this.known[p]].map((s) => s.split("-").map(Number));
        const need = this.sizes[p] - h.length;
        for (let q = 0; q < need; q++) h.push(pool[k++]);
        hands[p] = shuffle(h).map((c) => (rnd() < 0.5 ? [c[1], c[0]] : [c[0], c[1]]));
      }
      const s = new RoundStateN(hands, this.toMove);
      s.pts = this.pts.slice(); s.ssUsed = this.ssUsed.slice(); s.collected = this.collected.slice();
      s.active = this.active.slice(); s.akey = this.akey; s.owner = this.owner;
      return s;
    }
  }

  function rolloutActionN(st, rnd) {
    const p = st.toMove, tops = st.tops(p), shows = legalShows(tops, st.akey);
    if (shows.length && rnd() < 0.08) { const x = shows[Math.floor(rnd() * shows.length)]; return [SHOW, x[0], x[1]]; }
    if (shows.length) {
      let maxlen = 0; for (const x of shows) maxlen = Math.max(maxlen, x[1] - x[0]);
      if (!(maxlen === 1 && st.active.length && rnd() < 0.3)) {
        let cand = shows.filter((x) => x[1] - x[0] === maxlen);
        const lo = Math.min(...cand.map((x) => x[2])); cand = cand.filter((x) => x[2] === lo);
        const x = cand[Math.floor(rnd() * cand.length)]; return [SHOW, x[0], x[1]];
      }
    }
    const act = st.active, end = act.length === 1 ? 0 : Math.floor(rnd() * 2);
    const card = end === 0 ? act[0] : act[act.length - 1];
    const [flip, pos] = bestInsertion(tops, card, rnd);
    if (!st.ssUsed[p] && rnd() < 0.5) {
      const rest = end === 0 ? act.slice(1) : act.slice(0, -1);
      const rk = rest.length ? comboKey(rest.map((c) => c[0])) : 0;
      const v = flip ? card[1] : card[0];
      const nt = tops.slice(0, pos).concat([v], tops.slice(pos));
      let best = null;
      for (const [i, j] of legalShows(nt, rk)) if (j - i >= 2 && i <= pos && pos < j && (!best || j - i > best[1] - best[0])) best = [i, j];
      if (best) return [SS, end, flip, pos, best[0], best[1]];
    }
    return [SCOUT, end, flip, pos];
  }

  function smartRolloutN(st, rnd) {
    const p = st.toMove, tops = st.tops(p), shows = legalShows(tops, st.akey);
    if (shows.length) {
      if (rnd() < 0.05) { const x = shows[Math.floor(rnd() * shows.length)]; return [SHOW, x[0], x[1]]; }
      let best = null, bs = -1e9; const m = st.active.length;
      for (const [i, j] of shows) {
        const nt = tops.slice(0, i).concat(tops.slice(j));
        const v = (nt.length ? -minSegments(nt) - 0.25 * nt.length : 10) + 0.6 * m + rnd() * 0.01;
        if (v > bs) { bs = v; best = [i, j]; }
      }
      return [SHOW, best[0], best[1]];
    }
    const act = st.active, n = tops.length;
    let bf = -1, cands = [];
    for (const end of act.length === 1 ? [0] : [0, 1]) {
      const card = end === 0 ? act[0] : act[act.length - 1];
      for (const flip of [0, 1]) {
        const v = flip ? card[1] : card[0];
        for (let pos = 0; pos <= n; pos++) {
          let f = 0;
          if (pos > 0) { const d = tops[pos - 1] - v; f += d === 0 ? 2 : (d === 1 || d === -1) ? 1 : 0; }
          if (pos < n) { const d = tops[pos] - v; f += d === 0 ? 2 : (d === 1 || d === -1) ? 1 : 0; }
          if (pos > 0 && pos < n && f === 0) continue;
          if (f > bf) { bf = f; cands = [[end, flip, pos]]; } else if (f === bf) cands.push([end, flip, pos]);
        }
      }
    }
    const [end, flip, pos] = cands[Math.floor(rnd() * cands.length)];
    if (!st.ssUsed[p]) {
      const card = end === 0 ? act[0] : act[act.length - 1];
      const rest = end === 0 ? act.slice(1) : act.slice(0, -1);
      const rk = rest.length ? comboKey(rest.map((c) => c[0])) : 0;
      const v = flip ? card[1] : card[0];
      const nt = tops.slice(0, pos).concat([v], tops.slice(pos));
      let b2 = null;
      for (const [i, j] of legalShows(nt, rk)) if (j - i >= 2 && (!b2 || j - i > b2[1] - b2[0])) b2 = [i, j];
      if (b2 && rnd() < 0.7) return [SS, end, flip, pos, b2[0], b2[1]];
    }
    return [SCOUT, end, flip, pos];
  }

  function greedyValueN(tops, active, a) {
    if (a[0] === SHOW) { const nt = tops.slice(0, a[1]).concat(tops.slice(a[2])); return handValue(nt) + 0.6 * active.length + (nt.length ? 0 : 10); }
    const card = a[1] === 0 ? active[0] : active[active.length - 1], val = a[2] ? card[1] : card[0];
    const nt = tops.slice(0, a[3]).concat([val], tops.slice(a[3]));
    if (a[0] === SS) { const nt2 = nt.slice(0, a[4]).concat(nt.slice(a[5])); return handValue(nt2) + 0.6 * (active.length - 1) - 1.8 + (nt2.length ? 0 : 10); }
    return handValue(nt) - 0.6;
  }
  function topKActions(tops, active, acts, k) {
    if (acts.length <= k) return acts;
    return acts.map((a) => [greedyValueN(tops, active, a), a]).sort((x, y) => y[0] - x[0]).slice(0, k).map((x) => x[1]);
  }

  function greedyChoiceN(tops, active, acts, rnd) {
    let best = -1e9, bestA = null;
    for (const a of acts) {
      let v;
      if (a[0] === SHOW) { const nt = tops.slice(0, a[1]).concat(tops.slice(a[2])); v = handValue(nt) + 0.6 * active.length + (nt.length ? 0 : 10); }
      else {
        const card = a[1] === 0 ? active[0] : active[active.length - 1], val = a[2] ? card[1] : card[0];
        const nt = tops.slice(0, a[3]).concat([val], tops.slice(a[3]));
        v = handValue(nt) - 0.6;
        if (a[0] === SS) { const nt2 = nt.slice(0, a[4]).concat(nt.slice(a[5])); v = handValue(nt2) + 0.6 * (active.length - 1) - 1.8 + (nt2.length ? 0 : 10); }
      }
      v += rnd() * 1e-3;
      if (v > best) { best = v; bestA = a; }
    }
    return bestA;
  }
  function greedyRolloutN(st, rnd) {
    if (rnd() < 0.1) return rolloutActionN(st, rnd);
    return greedyChoiceN(st.tops(st.toMove), st.active, st.legalActions(), rnd);
  }

  function utilsN(s, info) {
    const n = s.n, rs = s.roundScores(), fin = info.roundNo === info.nRounds - 1;
    const tot = rs.map((r, p) => info.totals[p] + r), top = Math.max(...tot), nTop = tot.filter((t) => t === top).length;
    const sum = (a) => a.reduce((x, y) => x + y, 0), srs = sum(rs), stot = sum(tot);
    return rs.map((r, p) => {
      if (fin) { const relt = tot[p] - (stot - tot[p]) / (n - 1), win = tot[p] === top ? 1 / nTop : 0;
        return 0.6 * (2 * win - 1) + 0.4 * Math.tanh(relt / 6); }
      return Math.tanh((r - (srs - r) / (n - 1)) / 6);
    });
  }

  function ismctsChooseN(info, opt) {
    const iters = opt.iterations || 1500, c = opt.c || 0.7, rnd = opt.rnd || Math.random;
    const play = opt.rollout === "fast" ? rolloutActionN : opt.rollout === "greedy" ? greedyRolloutN : smartRolloutN;
    const topK = opt.topK === undefined ? 10 : opt.topK, cache = new Map();
    const me = info.me, n = info.n, legal = info.legalActions();
    if (legal.length === 1) return opt.stats ? {action: legal[0], ranked: [{a: legal[0], n: 1, q: 0}], iterations: 0} : legal[0];
    const rollout = (s) => { let k = 0; while (!s.over && k < 300) { s.apply(play(s, rnd)); k++; } return utilsN(s, info); };
    const root = {ch: new Map()};
    for (let it = 0; it < iters; it++) {
      const s = info.determinize(rnd);
      let node = root; const path = [];
      while (!s.over) {
        const mover = s.toMove, acts = s.legalActions(), keyed = new Map();
        if (mover === me) {
          let cand = acts;
          if (topK) { cand = cache.get(node); if (!cand) { cand = topKActions(s.tops(me), s.active, acts, topK); cache.set(node, cand); } }
          for (const a of cand) keyed.set(a.join(","), a);
        }
        else {
          const hand = s.hands[mover];
          for (const a of acts) {
            let k;
            if (a[0] === SHOW) k = "S" + JSON.stringify(hand.slice(a[1], a[2]));
            else if (a[0] === SCOUT) k = "C" + a[1];
            else k = "X" + a[1] + JSON.stringify(publicEvent(s, a).cards);
            if (!keyed.has(k)) keyed.set(k, a[0] === SCOUT ? null : a);
          }
        }
        const untried = [];
        for (const k of keyed.keys()) { const ch = node.ch.get(k); if (!ch) untried.push(k); else ch.av++; }
        const expand = untried.length > 0;
        let k, ch;
        if (expand) { k = untried[Math.floor(rnd() * untried.length)]; ch = {ch: new Map(), n: 0, w: new Array(n).fill(0), av: 1, mover}; node.ch.set(k, ch); }
        else {
          let bv = -1e18;
          for (const kk of keyed.keys()) { const cc = node.ch.get(kk);
            const u = cc.w[mover] / cc.n + c * Math.sqrt(Math.log(cc.av) / cc.n); if (u > bv) { bv = u; k = kk; } }
          ch = node.ch.get(k);
        }
        let a = keyed.get(k);
        if (a === null) { const end = Number(k.slice(1)), card = end === 0 ? s.active[0] : s.active[s.active.length - 1];
          const [flip, pos] = bestInsertion(s.tops(mover), card, rnd); a = [SCOUT, end, flip, pos]; }
        s.apply(a); path.push(ch); node = ch;
        if (expand) break;
      }
      const u = s.over ? utilsN(s, info) : rollout(s);
      for (const p of path) { p.n++; for (let q = 0; q < n; q++) p.w[q] += u[q]; }
    }
    let bestA = legal[0], bestN = -1;
    const lk = new Map(legal.map((a) => [a.join(","), a]));
    for (const [k, ch] of root.ch) if (ch.n > bestN && lk.has(k)) { bestN = ch.n; bestA = lk.get(k); }
    if (opt.stats) {
      const ranked = [...root.ch].filter(([k]) => lk.has(k)).map(([k, ch]) => ({a: lk.get(k), n: ch.n, q: ch.w[me] / ch.n}))
        .sort((x, y) => y.n - x.n);
      return {action: bestA, ranked, iterations: iters};
    }
    return bestA;
  }

  function chooseRotationN(info, opt) {
    const rnd = opt.rnd || Math.random, base = info.hand, m = Math.max(30, Math.floor((opt.iterations || 1500) / 15));
    const sc = [base, rotateHand(base)].map((h) => {
      info.hand = h; let tot = 0;
      for (let k = 0; k < m; k++) { const s = info.determinize(rnd); let q = 0;
        while (!s.over && q < 300) { s.apply(smartRolloutN(s, rnd)); q++; } tot += utilsN(s, info)[info.me]; }
      return tot / m + 0.02 * handValue(h.map((c) => c[0]));
    });
    info.hand = base;
    return sc[1] > sc[0];
  }

  const api = {SHOW, SCOUT, SS, deckFor, ssActions, RoundStateN, InfoStateN, publicEvent, rolloutActionN,
    greedyChoiceN, greedyValueN, topKActions, smartRolloutN, utilsN, ismctsChooseN, chooseRotationN};
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ScoutN = api;
})(typeof self !== "undefined" ? self : this);
