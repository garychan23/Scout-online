// SCOUT 2-player engine + hidden-information bot (JavaScript port of the Python package).
// Cards are [top, bottom]; identity is "lo-hi". Actions: [0,i,j] show, [1,end,flip,pos] scout.
(function (root) {
  "use strict";
  const ALL_CARDS = [];
  for (let a = 1; a <= 10; a++) for (let b = a + 1; b <= 10; b++) if (!(a === 9 && b === 10)) ALL_CARDS.push([a, b]);
  const HAND_SIZE = 11, START_CHIPS = 3, SHOW = 0, SCOUT = 1;

  const cid = (c) => (c[0] < c[1] ? c[0] + "-" + c[1] : c[1] + "-" + c[0]);
  const rotateHand = (h) => h.slice().reverse().map((c) => [c[1], c[0]]);

  function comboKey(v) {
    const n = v.length;
    if (!n) return null;
    const v0 = v[0];
    if (n === 1) return 150 + v0;
    const d = v[1] - v0;
    if (d === 0) { for (let k = 2; k < n; k++) if (v[k] !== v0) return null; return n * 100 + 50 + v0; }
    if (d === 1 || d === -1) { for (let k = 2; k < n; k++) if (v[k] - v[k - 1] !== d) return null; return n * 100 + Math.min(v0, v[n - 1]); }
    return null;
  }

  function legalShows(tops, beat) {
    const res = [], n = tops.length;
    for (let i = 0; i < n; i++) {
      const v = tops[i];
      let k = 150 + v;
      if (k > beat) res.push([i, i + 1, k]);
      let j = i + 1;
      while (j < n && tops[j] === v) { j++; k = (j - i) * 100 + 50 + v; if (k > beat) res.push([i, j, k]); }
      for (const d of [1, -1]) {
        j = i + 1; let prev = v;
        while (j < n && tops[j] === prev + d) { prev = tops[j]; j++; k = (j - i) * 100 + (v < prev ? v : prev); if (k > beat) res.push([i, j, k]); }
      }
    }
    return res;
  }
  function canShow(tops, beat) {
    if (beat === 0) return tops.length > 0;
    if (Math.floor(beat / 100) > tops.length) return false;
    return legalShows(tops, beat).length > 0;
  }

  function scoutActions(tops, active, prune) {
    const acts = [], n = tops.length;
    const ends = active.length === 1 ? [0] : [0, 1];
    for (const end of ends) {
      const card = end === 0 ? active[0] : active[active.length - 1];
      for (const flip of [0, 1]) {
        const v = flip ? card[1] : card[0];
        for (let pos = 0; pos <= n; pos++) {
          if (prune && pos > 0 && pos < n) {
            const l = tops[pos - 1], r = tops[pos];
            if (Math.abs(l - v) > 1 && Math.abs(r - v) > 1) continue;
          }
          acts.push([SCOUT, end, flip, pos]);
        }
      }
    }
    return acts;
  }

  class RoundState {
    constructor(hands, start, chips) {
      this.hands = [hands[0].map((c) => c.slice()), hands[1].map((c) => c.slice())];
      this.chips = chips ? chips.slice() : [START_CHIPS, START_CHIPS];
      this.collected = [0, 0]; this.active = []; this.akey = 0; this.owner = -1;
      this.toMove = start; this.over = false; this.exempt = -1;
    }
    clone() {
      const s = Object.create(RoundState.prototype);
      s.hands = [this.hands[0].slice(), this.hands[1].slice()];  // cards are never mutated
      s.chips = this.chips.slice(); s.collected = this.collected.slice(); s.active = this.active.slice();
      s.akey = this.akey; s.owner = this.owner; s.toMove = this.toMove; s.over = this.over; s.exempt = this.exempt;
      return s;
    }
    tops(p) { return this.hands[p].map((c) => c[0]); }
    legalActions(prune) {
      const p = this.toMove, tops = this.tops(p);
      const acts = legalShows(tops, this.akey).map((x) => [SHOW, x[0], x[1]]);
      if (this.chips[p] > 0 && this.active.length) acts.push(...scoutActions(tops, this.active, prune));
      return acts;
    }
    apply(a) {
      let p = this.toMove;
      const hand = this.hands[p];
      if (a[0] === SHOW) {
        const seg = hand.slice(a[1], a[2]);
        const key = comboKey(seg.map((c) => c[0]));
        if (key === null || key <= this.akey) throw new Error("illegal show");
        hand.splice(a[1], a[2] - a[1]);
        this.collected[p] += this.active.length;
        this.active = seg; this.akey = key; this.owner = p;
        if (!hand.length) { this.over = true; this.exempt = p; return; }
        this.toMove = p = 1 - p;
      } else {
        if (this.chips[p] <= 0 || !this.active.length) throw new Error("illegal scout");
        let card = a[1] === 0 ? this.active.shift() : this.active.pop();
        if (a[2]) card = [card[1], card[0]];
        hand.splice(a[3], 0, card);
        this.chips[p]--;
        this.akey = this.active.length ? comboKey(this.active.map((c) => c[0])) : 0;
      }
      if (this.chips[p] === 0 && !canShow(this.tops(p), this.akey)) { this.over = true; this.exempt = this.owner; }
    }
    roundScores() {
      return [0, 1].map((p) => this.collected[p] + this.chips[p] - (this.exempt === p ? 0 : this.hands[p].length));
    }
  }

  // ---------------------------------------------------------------- what one seat knows
  class InfoState {
    constructor(seat) { this.me = seat; this.roundNo = 0; this.totals = [0, 0]; this.everSeen = new Set(); this.reset(); }
    reset() {
      this.hand = []; this.oppSize = HAND_SIZE; this.chips = [START_CHIPS, START_CHIPS]; this.collected = [0, 0];
      this.active = []; this.akey = 0; this.owner = -1; this.toMove = 0; this.knownOpp = new Set(); this.nEvents = 0;
    }
    newRound(roundNo, hand, start, totals) {
      this.reset(); this.roundNo = roundNo; this.totals = totals.slice(); this.hand = hand.map((c) => c.slice());
      this.toMove = start; for (const c of hand) this.everSeen.add(cid(c));
    }
    rotate() { this.hand = rotateHand(this.hand); }
    onEvent(ev) {
      const p = ev.player; this.nEvents++;
      if (ev.type === "show") {
        if (p === this.me) this.hand.splice(ev.action[1], ev.action[2] - ev.action[1]);
        else { this.oppSize -= ev.cards.length; for (const c of ev.cards) this.knownOpp.delete(cid(c)); }
        for (const c of ev.cards) this.everSeen.add(cid(c));
        this.collected[p] += this.active.length;
        this.active = ev.cards.map((c) => c.slice()); this.akey = comboKey(this.active.map((c) => c[0]));
        this.owner = p; this.toMove = 1 - p;
      } else if (ev.type === "scout") {
        const card = ev.end === 0 ? this.active.shift() : this.active.pop();
        this.chips[p]--;
        if (p === this.me) this.hand.splice(ev.action[3], 0, ev.action[2] ? [card[1], card[0]] : card);
        else { this.oppSize++; this.knownOpp.add(cid(card)); }
        this.akey = this.active.length ? comboKey(this.active.map((c) => c[0])) : 0;
        this.toMove = p;
      } else if (ev.type === "round_end") {
        this.totals = ev.totals.slice();
      }
    }
    legalActions(prune) {
      const tops = this.hand.map((c) => c[0]);
      const acts = legalShows(tops, this.akey).map((x) => [SHOW, x[0], x[1]]);
      if (this.chips[this.me] > 0 && this.active.length) acts.push(...scoutActions(tops, this.active, prune));
      return acts;
    }
    determinize(rnd) {
      const pool = ALL_CARDS.filter((c) => !this.everSeen.has(cid(c)));
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      const opp = [...this.knownOpp].map((s) => s.split("-").map(Number));
      const need = this.oppSize - opp.length;
      for (let k = 0; k < need; k++) opp.push(pool[k]);
      for (let i = opp.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [opp[i], opp[j]] = [opp[j], opp[i]]; }
      const oh = opp.map((c) => (rnd() < 0.5 ? [c[1], c[0]] : [c[0], c[1]]));
      const hands = [];
      hands[this.me] = this.hand; hands[1 - this.me] = oh;
      const s = new RoundState(hands, this.toMove, this.chips);
      s.collected = this.collected.slice(); s.active = this.active.slice(); s.akey = this.akey; s.owner = this.owner;
      return s;
    }
  }

  // ---------------------------------------------------------------- heuristics
  function minSegments(tops) {
    const n = tops.length, dp = new Array(n + 1).fill(99); dp[0] = 0;
    for (let j = 1; j <= n; j++) {
      const i = j - 1, v = tops[i]; let best = dp[i] + 1, k = i;
      while (k > 0 && tops[k - 1] === v) { k--; if (dp[k] + 1 < best) best = dp[k] + 1; }
      for (const d of [1, -1]) { k = i; let prev = v; while (k > 0 && tops[k - 1] === prev + d) { k--; prev = tops[k]; if (dp[k] + 1 < best) best = dp[k] + 1; } }
      dp[j] = best;
    }
    return dp[n];
  }
  function bestComboLen(tops) { let b = 0; for (const s of legalShows(tops, 0)) if (s[1] - s[0] > b) b = s[1] - s[0]; return b; }
  function handValue(tops) { if (!tops.length) return 5; return -minSegments(tops) - 0.25 * tops.length + 0.3 * bestComboLen(tops); }
  function fitScore(tops, pos, v) {
    let s = 0; const nb = [];
    if (pos > 0) nb.push(tops[pos - 1]); if (pos < tops.length) nb.push(tops[pos]);
    for (const x of nb) { if (x === v) s += 2; else if (Math.abs(x - v) === 1) s += 1; }
    return s;
  }
  function bestInsertion(tops, card, rnd) {
    let best = -1, cands = [];
    for (const flip of [0, 1]) { const v = flip ? card[1] : card[0];
      for (let pos = 0; pos <= tops.length; pos++) { const f = fitScore(tops, pos, v);
        if (f > best) { best = f; cands = [[flip, pos]]; } else if (f === best) cands.push([flip, pos]); } }
    if (best === 0) { const e = cands.filter((c) => c[1] === 0 || c[1] === tops.length); if (e.length) cands = e; }
    return cands[Math.floor(rnd() * cands.length)];
  }
  function rolloutAction(s, rnd) {
    const p = s.toMove, tops = s.tops(p), shows = legalShows(tops, s.akey);
    if (shows.length && rnd() < 0.08) { const x = shows[Math.floor(rnd() * shows.length)]; return [SHOW, x[0], x[1]]; }
    if (shows.length) {
      let maxlen = 0; for (const x of shows) maxlen = Math.max(maxlen, x[1] - x[0]);
      if (!(maxlen === 1 && s.chips[p] > 0 && s.active.length && rnd() < 0.25)) {
        let cand = shows.filter((x) => x[1] - x[0] === maxlen);
        const lo = Math.min(...cand.map((x) => x[2])); cand = cand.filter((x) => x[2] === lo);
        const x = cand[Math.floor(rnd() * cand.length)]; return [SHOW, x[0], x[1]];
      }
    }
    const act = s.active, end = act.length === 1 ? 0 : Math.floor(rnd() * 2);
    const card = end === 0 ? act[0] : act[act.length - 1];
    const [flip, pos] = bestInsertion(tops, card, rnd);
    return [SCOUT, end, flip, pos];
  }

  // ---------------------------------------------------------------- learned value net
  function handFeats(tops, akey, chips, collected) {
    const n = tops.length; let bestLen = 0, bestKey = 0, beat = 0;
    for (const [i, j, k] of legalShows(tops, 0)) { if (j - i > bestLen) bestLen = j - i; if (k > bestKey) bestKey = k; if (k > akey) beat = 1; }
    return [n / 11, (n ? minSegments(tops) : 0) / 11, bestLen / 6, bestKey / 1000, beat, chips / 3, collected / 11, n === 0 ? 1 : 0];
  }
  function features(s, p) {
    const o = 1 - p;
    return handFeats(s.tops(p), s.akey, s.chips[p], s.collected[p])
      .concat(handFeats(s.tops(o), s.akey, s.chips[o], s.collected[o]))
      .concat([s.active.length / 6, s.akey / 1000, s.owner === p ? 1 : 0, s.owner === o ? 1 : 0, s.toMove === p ? 1 : 0]);
  }
  function netPredict(net, f) {
    let out = net.b2;
    for (let h = 0; h < net.w1.length; h++) { const row = net.w1[h]; let z = net.b1[h];
      for (let i = 0; i < f.length; i++) z += f[i] * row[i];
      out += net.w2[h] * Math.tanh(z); }
    return out * 10;
  }

  // ---------------------------------------------------------------- learned playout policy
  const link = (a, b) => a === b || a - b === 1 || b - a === 1;
  function actionFeats(tops, active, akey, chips, a, cache) {
    const n = tops.length, m = active.length;
    if (a[0] === SHOW) {
      const i = a[1], j = a[2], L = j - i, key = comboKey(tops.slice(i, j));
      const isSet = L > 1 && key % 100 >= 50 ? 1 : 0;
      let brk = 0;
      if (i > 0 && link(tops[i - 1], tops[i])) brk++;
      if (j < n && link(tops[j], tops[j - 1])) brk++;
      const join = 0 < i && j < n && link(tops[i - 1], tops[j]) ? 1 : 0;
      const extra = akey ? Math.floor(key / 100) - Math.floor(akey / 100) : 0;
      return [1, L / 6, (L * L) / 36, m / 6, isSet, L === n ? 1 : 0, (n - L) / 11, extra / 3, (key % 50) / 10,
        brk / 2, join, 0, 0, 0, 0, 0, 0, 0, 0, akey === 0 ? 1 : 0];
    }
    const end = a[1], flip = a[2], pos = a[3];
    const card = end === 0 ? active[0] : active[m - 1], v = flip ? card[1] : card[0];
    let fit = 0;
    if (pos > 0) fit += tops[pos - 1] === v ? 2 : Math.abs(tops[pos - 1] - v) === 1 ? 1 : 0;
    if (pos < n) fit += tops[pos] === v ? 2 : Math.abs(tops[pos] - v) === 1 ? 1 : 0;
    const split = 0 < pos && pos < n && link(tops[pos - 1], tops[pos]) ? 1 : 0;
    let beat = cache[end];
    if (beat === undefined) {
      const rest = end === 0 ? active.slice(1) : active.slice(0, -1);
      const rk = rest.length ? comboKey(rest.map((c) => c[0])) : 0;
      beat = canShow(tops, rk) ? 1 : 0; cache[end] = beat;
    }
    return [0, 0, 0, m / 6, 0, 0, n / 11, 0, 0, 0, 0, 1, fit / 4, split, (chips - 1) / 3, beat, v / 10,
      pos === 0 || pos === n ? 1 : 0, fit >= 2 ? 1 : 0, 0];
  }
  function policyLogits(pol, tops, active, akey, chips, acts) {
    const cache = {}, w = pol.w;
    return acts.map((a) => { const f = actionFeats(tops, active, akey, chips, a, cache); let z = 0;
      for (let i = 0; i < f.length; i++) if (f[i]) z += f[i] * w[i]; return z; });
  }
  function policyRolloutAction(s, rnd, pol) {
    const p = s.toMove, acts = s.legalActions(true);
    if (acts.length === 1) return acts[0];
    const z = policyLogits(pol, s.tops(p), s.active, s.akey, s.chips[p], acts);
    const mx = Math.max(...z), ws = z.map((x) => Math.exp(x - mx));
    let r = rnd() * ws.reduce((x, y) => x + y, 0);
    for (let k = 0; k < acts.length; k++) { r -= ws[k]; if (r <= 0) return acts[k]; }
    return acts[acts.length - 1];
  }

  // ---------------------------------------------------------------- ISMCTS
  function ismctsChoose(info, opt) {
    const iters = opt.iterations || 1500, c = opt.c || 0.7, net = opt.net || null, depth = opt.depth || 4;
    const pol = opt.policy || null;
    const play = pol ? (s) => policyRolloutAction(s, rnd, pol) : (s) => rolloutAction(s, rnd);
    const rnd = opt.rnd || Math.random, me = info.me;
    const legal = info.legalActions(true);
    if (legal.length === 1) return opt.stats ? {action: legal[0], ranked: [{a: legal[0], n: 1, q: 0}], iterations: 0} : legal[0];
    const diffU = (diff) => {
      const last = info.finalRound !== undefined ? info.finalRound : info.roundNo === 1;
      if (last) { const tot = diff + info.totals[me] - info.totals[1 - me];
        return 0.75 * Math.sign(tot) + 0.25 * Math.tanh(tot / 6); }
      return Math.tanh(diff / 6);
    };
    const finU = (s) => { const r = s.roundScores(); return diffU(r[me] - r[1 - me]); };
    const rollout = (s) => {
      const lim = net ? depth : 200; let k = 0;
      while (!s.over && k < lim) { s.apply(play(s)); k++; }
      return s.over ? finU(s) : diffU(netPredict(net, features(s, me)));
    };
    const root = { ch: new Map(), n: 0, w: 0, av: 0, mover: -1 };
    const keyOf = (s, a) => {
      if (s.toMove === me) return a.join(",");
      if (a[0] === SHOW) return "S" + JSON.stringify(s.hands[s.toMove].slice(a[1], a[2]));
      return "C" + a[1];
    };
    for (let it = 0; it < iters; it++) {
      const s = info.determinize(rnd);
      let node = root; const path = []; let expanded = false;
      while (!s.over) {
        const mover = s.toMove, acts = s.legalActions(true);
        const keyed = new Map();
        for (const a of acts) { const k = keyOf(s, a); if (!keyed.has(k)) keyed.set(k, a); }
        const untried = [];
        for (const k of keyed.keys()) { const ch = node.ch.get(k); if (!ch) untried.push(k); else ch.av++; }
        let k, ch;
        if (untried.length) {
          k = untried[Math.floor(rnd() * untried.length)];
          ch = { ch: new Map(), n: 0, w: 0, av: 1, mover }; node.ch.set(k, ch); expanded = true;
        } else {
          let best = -1e18;
          for (const kk of keyed.keys()) { const cc = node.ch.get(kk);
            const u = cc.w / cc.n + c * Math.sqrt(Math.log(cc.av) / cc.n); if (u > best) { best = u; k = kk; } }
          ch = node.ch.get(k);
        }
        let a = keyed.get(k);
        if (mover !== me && a[0] === SCOUT) {
          const card = a[1] === 0 ? s.active[0] : s.active[s.active.length - 1];
          const [flip, pos] = bestInsertion(s.tops(mover), card, rnd); a = [SCOUT, a[1], flip, pos];
        }
        s.apply(a); path.push(ch); node = ch;
        if (expanded) break;
      }
      const u = s.over ? finU(s) : rollout(s);
      for (const p of path) { p.n++; p.w += p.mover === me ? u : -u; }
    }
    let bestA = legal[0], bestN = -1;
    const legalKeys = new Map(legal.map((a) => [a.join(","), a]));
    for (const [k, ch] of root.ch) if (ch.n > bestN && legalKeys.has(k)) { bestN = ch.n; bestA = legalKeys.get(k); }
    if (opt.stats) {
      const ranked = [...root.ch].filter(([k]) => legalKeys.has(k)).map(([k, ch]) => ({a: legalKeys.get(k), n: ch.n, q: ch.w / ch.n}))
        .sort((x, y) => y.n - x.n);
      return {action: bestA, ranked, iterations: iters};
    }
    return bestA;
  }

  function chooseRotation(info, opt) {
    const rnd = opt.rnd || Math.random, base = info.hand, n = Math.max(40, Math.floor((opt.iterations || 1500) / 10));
    const net = opt.net || null;
    const scores = [base, rotateHand(base)].map((h) => {
      info.hand = h; let tot = 0;
      for (let k = 0; k < n; k++) {
        const s = info.determinize(rnd);
        if (rnd() < 0.5) s.hands[1 - info.me] = rotateHand(s.hands[1 - info.me]);
        let st = 0; while (!s.over && st < 200) { s.apply(rolloutAction(s, rnd)); st++; }
        const r = s.roundScores(); tot += Math.tanh((r[info.me] - r[1 - info.me]) / 6);
      }
      return tot / n + 0.02 * handValue(h.map((c) => c[0]));
    });
    info.hand = base;
    return scores[1] > scores[0];
  }

  const api = { ALL_CARDS, HAND_SIZE, START_CHIPS, SHOW, SCOUT, cid, rotateHand, comboKey, legalShows, canShow,
    scoutActions, RoundState, InfoState, minSegments, handValue, features, netPredict, rolloutAction,
    bestInsertion, ismctsChoose, chooseRotation, actionFeats, policyLogits, policyRolloutAction };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Scout = api;
})(typeof self !== "undefined" ? self : this);
