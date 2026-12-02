/*
 * 40K Engine: the "brain" for a Warhammer 40,000 coaching dashboard.
 *
 * No dependencies. Works as an ES module in the browser or in Node.
 *
 *   import * as Engine from "./engine.js";
 *   Engine.analyze(unit, target, ctx)        exact odds for one unit attacking one target
 *   Engine.plan(attackers, targets, opts)    best way to split many units across many targets
 *   Engine.solveZeroSum(matrix)              best mixed choice when both players pick in secret
 *   Engine.simulate(unit, target, ctx, n)    Monte Carlo check of analyze()
 *   Engine.engineTools                       tool definitions so an AI co-pilot can call the engine
 *
 * Exact means exact: every number comes from the full probability distribution
 * (no averages), including re-rolls, critical hits, Lethal Hits, Sustained Hits,
 * Devastating Wounds, Anti-X, saves/invulns/cover, damage modifiers, Feel No Pain,
 * and damage that does NOT carry over between models (except mortal wounds).
 *
 * Rules are written as data switches, not hard-coded edition text, so when a
 * rule changes you change a flag. See README.md for the data formats.
 */

/* ------------------------------------------------------------------ */
/* Probability helpers                                                 */
/* ------------------------------------------------------------------ */

const EPS = 1e-15;

function point(v) { const a = new Array(v + 1).fill(0); a[v] = 1; return a; }

function conv(a, b, cap = Infinity) {
  const n = Math.min(a.length + b.length - 1, cap + 1);
  const r = new Array(n).fill(0);
  for (let i = 0; i < a.length; i++) {
    if (a[i] < EPS) continue;
    for (let j = 0; j < b.length; j++) {
      const k = Math.min(i + j, cap);
      r[k] += a[i] * b[j];
    }
  }
  return r;
}

function power(a, n, cap = Infinity) { let r = [1]; for (let i = 0; i < n; i++) r = conv(r, a, cap); return r; }

function mean(a) { let m = 0; for (let i = 0; i < a.length; i++) m += i * a[i]; return m; }

function shift(a, add) {
  const out = new Array(Math.max(1, a.length + add)).fill(0);
  for (let i = 0; i < a.length; i++) out[Math.max(0, i + add)] += a[i];
  return out;
}

/** "3", 3, "D6", "2D6", "D3+1", "D6-1" -> distribution array (index = value). */
export function parseDice(x) {
  if (x === undefined || x === null || x === "") return point(0);
  if (typeof x === "number") return point(Math.max(0, Math.round(x)));
  const s = String(x).toUpperCase().replace(/\s/g, "");
  const m = s.match(/^(\d*)D(\d+)([+-]\d+)?$/);
  if (!m) {
    const n = parseInt(s, 10);
    if (Number.isNaN(n)) throw new Error(`Can't read dice value "${x}"`);
    return point(Math.max(0, n));
  }
  const k = m[1] ? +m[1] : 1, faces = +m[2], add = m[3] ? +m[3] : 0;
  const die = [0, ...new Array(faces).fill(1 / faces)];
  return shift(power(die, k), add);
}

/* 2D distributions: J[x][y], used for (normal hits, auto-wounds) and (wounds, devastating wounds). */
function conv2(A, B) {
  const nx = A.length + B.length - 1;
  const ny = Math.max(...A.map(r => r.length)) + Math.max(...B.map(r => r.length)) - 1;
  const R = Array.from({ length: nx }, () => new Array(ny).fill(0));
  for (let i = 0; i < A.length; i++) for (let j = 0; j < A[i].length; j++) {
    const a = A[i][j]; if (a < EPS) continue;
    for (let k = 0; k < B.length; k++) for (let l = 0; l < B[k].length; l++) {
      const b = B[k][l]; if (b < EPS) continue;
      R[i + k][j + l] += a * b;
    }
  }
  return R;
}
function add2(R, A, w) {
  for (let i = 0; i < A.length; i++) {
    if (!R[i]) R[i] = [];
    for (let j = 0; j < A[i].length; j++) R[i][j] = (R[i][j] || 0) + w * A[i][j];
  }
}
function fill2(R) { const ny = Math.max(1, ...R.map(r => r.length)); return R.map(r => Array.from({ length: ny }, (_, j) => r[j] || 0)); }

/* ------------------------------------------------------------------ */
/* Single dice rolls                                                   */
/* ------------------------------------------------------------------ */

const clampMod = m => Math.max(-1, Math.min(1, m));

/**
 * One D6 roll: {crit, normal, fail}. Unmodified 1 always fails, unmodified 6
 * always succeeds, unmodified >= critOn is a critical (always a success).
 * reroll: "none" | "ones" | "fails" | "noncrit" (fish for crits).
 */
export function rollProbs(need, mod, critOn = 6, reroll = "none") {
  const once = { crit: 0, normal: 0, fail: 0 };
  const cls = f => (f >= critOn ? "crit" : f === 1 ? "fail" : (f === 6 || f + mod >= need) ? "normal" : "fail");
  for (let f = 1; f <= 6; f++) once[cls(f)] += 1 / 6;
  const out = { crit: 0, normal: 0, fail: 0 };
  for (let f = 1; f <= 6; f++) {
    const c = cls(f);
    const again = (reroll === "ones" && f === 1) || (reroll === "fails" && c === "fail") || (reroll === "noncrit" && c !== "crit");
    if (again) { out.crit += once.crit / 6; out.normal += once.normal / 6; out.fail += once.fail / 6; }
    else out[c] += 1 / 6;
  }
  return out;
}

export function woundNeed(s, t) {
  if (s >= 2 * t) return 2;
  if (s > t) return 3;
  if (s === t) return 4;
  if (2 * s <= t) return 6;
  return 5;
}

/* ------------------------------------------------------------------ */
/* Profiles                                                            */
/* ------------------------------------------------------------------ */

const has = (list, kw) => (list || []).some(k => String(k).toUpperCase() === String(kw).toUpperCase());

/** Works out every number a weapon needs against this target in this situation. */
export function resolveProfile(w, target, ctx = {}) {
  const c = { ...ctx, ...(w.ctx || {}) };
  // attacks per weapon
  let atk = parseDice(w.attacks ?? 1);
  if (w.blast) atk = shift(atk, Math.floor((target.modelsRemaining ?? target.models) / 5));
  if (w.rapidFire && c.halfRange) atk = conv(atk, parseDice(w.rapidFire));
  const count = w.count ?? 1;
  const attacks = power(atk, count);

  // hit roll
  const hitMod = clampMod((w.hitMod || 0) + (w.heavy && c.stationary ? 1 : 0) + (target.hitModAgainst || 0) + (c.hitMod || 0));
  const hit = w.torrent ? { crit: 0, normal: 1, fail: 0 } : rollProbs(w.skill ?? 4, hitMod, w.critHitOn ?? c.critHitOn ?? 6, w.rerollHit || c.rerollHit || "none");

  // wound roll
  let critWoundOn = w.critWoundOn ?? 6;
  for (const a of w.anti || []) if (has(target.keywords, a.keyword)) critWoundOn = Math.min(critWoundOn, a.on);
  const woundMod = clampMod((w.woundMod || 0) + (w.lance && c.charged ? 1 : 0) + (target.woundModAgainst || 0) + (c.woundMod || 0));
  const rerollWound = w.rerollWound || c.rerollWound || (w.twinLinked ? "fails" : "none");
  const wound = rollProbs(woundNeed(w.s, target.t), woundMod, critWoundOn, rerollWound);

  // save
  const cover = (c.cover || target.cover) && !w.ignoresCover && !((target.sv ?? 7) <= 3 && (w.ap || 0) === 0);
  let need = (target.sv ?? 7) + (w.ap || 0) - (cover ? 1 : 0);
  if (target.inv) need = Math.min(need, target.inv);
  need = Math.max(2, need);
  const pSave = need > 6 ? 0 : (7 - need) / 6;

  // damage per unsaved wound, then Feel No Pain point by point
  let dmg = parseDice(w.d ?? 1);
  if (w.melta && c.halfRange) dmg = conv(dmg, parseDice(w.melta));
  if (w.dmgMod) dmg = shift(dmg, w.dmgMod);
  const after = new Array(dmg.length).fill(0);
  for (let v = 0; v < dmg.length; v++) {
    if (dmg[v] < EPS) continue;
    let x = v;
    if (x > 0 && target.halveDamage) x = Math.ceil(x / 2);
    if (x > 0 && target.dmgReduction) x = Math.max(1, x - target.dmgReduction);
    after[x] += dmg[v];
  }
  const fnp = target.fnp || 7;
  const points = fnpApply(after, fnp > 6 ? 1 : 1 - (7 - fnp) / 6);
  const devFnp = Math.min(target.fnp || 7, target.fnpMortal || 7);
  const devPoints = fnpApply(after, devFnp > 6 ? 1 : 1 - (7 - devFnp) / 6);

  return { attacks, hit, wound, pSave, points, devPoints, sustained: w.sustained ? parseDice(w.sustained) : null,
    lethal: !!w.lethal, dev: !!w.dev, torrent: !!w.torrent, needSave: need, critWoundOn,
    hitMod, woundMod, woundNeed: woundNeed(w.s, target.t), cover };
}

function fnpApply(dist, keep) {
  if (keep >= 1) return dist.slice();
  const out = new Array(dist.length).fill(0);
  for (let v = 0; v < dist.length; v++) {
    if (dist[v] < EPS) continue;
    let binom = [1];
    for (let i = 0; i < v; i++) binom = conv(binom, [1 - keep, keep]);
    for (let k = 0; k < binom.length; k++) out[k] += dist[v] * binom[k];
  }
  return out;
}

/* Joint distribution of (normal wounds, devastating wounds) for one weapon's whole volley. */
function volleyJoint(p) {
  // one hit -> (wound, dev)
  const wHit = [[p.wound.fail, 0], [p.dev ? p.wound.normal : p.wound.normal + p.wound.crit, 0]];
  if (p.dev) wHit[0][1] = p.wound.crit;
  // one attack -> (normal hits, auto wounds)
  const H = [];
  const put = (h, a, v) => { if (!H[h]) H[h] = []; H[h][a] = (H[h][a] || 0) + v; };
  put(0, 0, p.hit.fail);
  put(1, 0, p.hit.normal);
  const sus = p.sustained || [1];
  for (let x = 0; x < sus.length; x++) {
    if (sus[x] < EPS) continue;
    if (p.lethal) put(x, 1, p.hit.crit * sus[x]);
    else put(1 + x, 0, p.hit.crit * sus[x]);
  }
  const Hf = fill2(H);
  // per attack (wounds, dev)
  const hitPow = [[[1]]];
  for (let h = 1; h < Hf.length; h++) hitPow[h] = conv2(hitPow[h - 1], wHit);
  const A = [];
  for (let h = 0; h < Hf.length; h++) for (let a = 0; a < Hf[h].length; a++) {
    const pr = Hf[h][a]; if (pr < EPS) continue;
    const shifted = Array.from({ length: a }, () => [0]).concat(hitPow[h]);
    add2(A, shifted, pr);
  }
  const per = fill2(A);
  // whole volley
  const V = [];
  let cur = [[1]];
  for (let n = 0; n < p.attacks.length; n++) {
    if (n > 0) cur = conv2(cur, per);
    if (p.attacks[n] > EPS) add2(V, cur, p.attacks[n]);
  }
  return fill2(V);
}

/* ------------------------------------------------------------------ */
/* Target state: remaining wounds R in a unit of identical models.      */
/* With W wounds per model, models alive = ceil(R / W).                 */
/* ------------------------------------------------------------------ */

export function initialState(target) {
  const W = target.w, M = target.models;
  const R = target.woundsRemaining ?? (target.modelsRemaining ?? M) * W;
  return point(Math.min(R, M * W)).concat(new Array(Math.max(0, M * W - R)).fill(0));
}

function frontWounds(R, W) { return R - (Math.ceil(R / W) - 1) * W; }

function applyNormal(S, W, pSave, points) {
  const out = new Array(S.length).fill(0);
  for (let R = 0; R < S.length; R++) {
    const s = S[R]; if (s < EPS) continue;
    if (R === 0) { out[0] += s; continue; }
    out[R] += s * pSave;
    const cur = frontWounds(R, W), q = s * (1 - pSave);
    for (let d = 0; d < points.length; d++) {
      if (points[d] < EPS) continue;
      out[d >= cur ? R - cur : R - d] += q * points[d];
    }
  }
  return out;
}

function applyMortal(S, mortal, acc) {
  for (let R = 0; R < S.length; R++) {
    const s = S[R]; if (s < EPS) continue;
    for (let P = 0; P < mortal.length; P++) if (mortal[P] > EPS) acc[Math.max(0, R - P)] += s * mortal[P];
  }
}

/** Resolve one weapon against a target state distribution. Returns the new state distribution. */
export function resolveWeapon(w, target, S, ctx = {}) {
  const p = resolveProfile(w, target, ctx);
  const J = volleyJoint(p);
  const cap = target.models * target.w;
  const out = new Array(S.length).fill(0);
  let SN = S;
  const devPow = [[1]];
  for (let N = 0; N < J.length; N++) {
    if (N > 0) SN = applyNormal(SN, target.w, p.pSave, p.points);
    const row = J[N];
    const mix = [0];
    for (let D = 0; D < row.length; D++) {
      if (!devPow[D]) devPow[D] = conv(devPow[D - 1], p.devPoints, cap);
      if (row[D] < EPS) continue;
      const m = devPow[D];
      for (let i = 0; i < m.length; i++) mix[i] = (mix[i] || 0) + row[D] * m[i];
    }
    if (mix.some(x => x > EPS)) applyMortal(SN, mix.map(x => x || 0), out);
  }
  return out;
}

/** A unit is {name, weapons:[...]}; a bare weapon also works. */
const weaponsOf = u => (u.weapons ? u.weapons : [u]);

export function resolveUnit(unit, target, S, ctx = {}) {
  let cur = S;
  for (const w of weaponsOf(unit)) {
    if (w.skip) continue;
    const c = { ...ctx, ...(unit.ctx || {}) };
    if (!w.blast) { cur = resolveWeapon(w, target, cur, c); continue; }
    // Blast depends on how many models are left, so resolve each possible model count separately.
    const groups = new Map();
    cur.forEach((p, R) => {
      if (p < EPS) return;
      const m = Math.ceil(R / target.w);
      if (!groups.has(m)) groups.set(m, new Array(cur.length).fill(0));
      groups.get(m)[R] = p;
    });
    const next = new Array(cur.length).fill(0);
    for (const [m, sub] of groups) {
      const r = m === 0 ? sub : resolveWeapon(w, { ...target, modelsRemaining: m }, sub, c);
      r.forEach((p, R) => { next[R] += p; });
    }
    cur = next;
  }
  return cur;
}

/** Plain-language summary of a target state distribution. */
export function summarize(S, target) {
  const W = target.w, start = initialState(target);
  const R0 = start.indexOf(1);
  const models0 = Math.ceil(R0 / W);
  const killed = new Array(models0 + 1).fill(0);
  let expWounds = 0;
  for (let R = 0; R < S.length; R++) {
    if (S[R] < EPS) continue;
    killed[models0 - Math.ceil(R / W)] += S[R];
    expWounds += (R0 - R) * S[R];
  }
  const atLeast = killed.map((_, k) => killed.slice(k).reduce((s, x) => s + x, 0));
  return {
    pDestroyed: S[0],
    expModelsKilled: mean(killed),
    expWoundsDealt: expWounds,
    woundsAtStart: R0,
    modelsAtStart: models0,
    pAtLeastModels: atLeast,          // pAtLeastModels[k] = chance to kill k or more models
    modelsKilledDist: killed,
    woundsRemainingDist: S,
  };
}

/** Exact odds for one unit (or a list of units, in order) attacking one target. */
export function analyze(units, target, ctx = {}) {
  const list = Array.isArray(units) ? units : [units];
  let S = initialState(target);
  for (const u of list) S = resolveUnit(u, target, S, ctx);
  return summarize(S, target);
}

/** Step-by-step breakdown for one weapon: what the dice need and how often they succeed. */
export function explainWeapon(w, target, ctx = {}) {
  const p = resolveProfile(w, target, ctx);
  return {
    weapon: w.name, target: target.name,
    avgAttacks: mean(p.attacks),
    hitOn: w.torrent ? "auto" : `${w.skill}+${p.hitMod ? ` (${p.hitMod > 0 ? "+" : ""}${p.hitMod})` : ""}`,
    pHit: p.hit.crit + p.hit.normal, pCritHit: p.hit.crit,
    woundOn: `${p.woundNeed}+${p.woundMod ? ` (${p.woundMod > 0 ? "+" : ""}${p.woundMod})` : ""}`,
    critWoundOn: p.critWoundOn,
    pWound: p.wound.crit + p.wound.normal, pCritWound: p.wound.crit,
    saveOn: p.needSave > 6 ? "none" : `${p.needSave}+`, pFailSave: 1 - p.pSave, cover: p.cover,
    avgDamagePerUnsaved: mean(p.points),
  };
}

/* ------------------------------------------------------------------ */
/* Planner: split attackers across targets                              */
/* ------------------------------------------------------------------ */

/**
 * attackers: [{id, name, weapons:[...], ctx?, canTarget?:[targetIds]}]
 * targets:   [{id, name, models, w, t, sv, inv?, fnp?, keywords?, value?, ...}]
 * opts: {ctx, killWeight=1, damageWeight=0.25, allowHold=false, top=5, maxCombos=200000, beam=300, splitWeapons=false}
 *
 * Score for a target = value * (killWeight * P(destroyed) + damageWeight * share of its wounds removed).
 * value defaults to the target's points, or 1.
 */
export function plan(attackers, targets, opts = {}) {
  const o = { killWeight: 1, damageWeight: 0.25, allowHold: false, top: 5, maxCombos: 200000, beam: 300, ...opts };
  let units = attackers;
  if (o.splitWeapons) units = attackers.flatMap(a => a.weapons.map((w, i) => ({ ...a, id: `${a.id}#${i}`, name: `${a.name}: ${w.name}`, weapons: [w], parent: a.id })));
  const cache = new Map();
  const val = t => t.value ?? t.points ?? 1;
  function score(t, ids) {
    const key = t.id + "|" + ids.join(",");
    if (cache.has(key)) return cache.get(key);
    const us = ids.map(id => units.find(u => u.id === id));
    const s = analyze(us, t, o.ctx || {});
    const res = { score: val(t) * (o.killWeight * s.pDestroyed + o.damageWeight * s.expWoundsDealt / s.woundsAtStart), s };
    cache.set(key, res);
    return res;
  }
  const choices = units.map(u => {
    const ok = targets.filter(t => !u.canTarget || u.canTarget.includes(t.id)).map(t => t.id);
    return o.allowHold || ok.length === 0 ? [...ok, null] : ok;
  });
  const total = choices.reduce((p, c) => p * c.length, 1);
  const evaluate = assign => {
    let sc = 0; const per = [];
    for (const t of targets) {
      const ids = units.filter((u, i) => assign[i] === t.id).map(u => u.id);
      if (!ids.length) continue;
      const r = score(t, ids);
      sc += r.score;
      per.push({ target: t.name, targetId: t.id, attackers: ids.map(id => units.find(u => u.id === id).name),
        pDestroyed: r.s.pDestroyed, expModelsKilled: r.s.expModelsKilled, expWoundsDealt: r.s.expWoundsDealt });
    }
    return { score: sc, assign: [...assign], targets: per };
  };
  let results = [];
  if (total <= o.maxCombos) {
    const a = new Array(units.length);
    const rec = i => {
      if (i === units.length) { results.push(evaluate(a)); return; }
      for (const c of choices[i]) { a[i] = c; rec(i + 1); }
    };
    rec(0);
  } else {
    // beam search: assign one unit at a time, keep the best partial plans
    let beam = [[]];
    for (let i = 0; i < units.length; i++) {
      const next = [];
      for (const part of beam) for (const c of choices[i]) {
        const a = [...part, c];
        const padded = a.concat(new Array(units.length - a.length).fill(undefined));
        next.push({ a, sc: evaluate(padded).score });
      }
      next.sort((x, y) => y.sc - x.sc);
      beam = next.slice(0, o.beam).map(x => x.a);
    }
    results = beam.map(a => evaluate(a));
  }
  results.sort((x, y) => y.score - x.score);
  const seen = new Set(), best = [];
  for (const r of results) {
    const k = r.targets.map(t => t.targetId + ":" + t.attackers.join("+")).sort().join("|");
    if (seen.has(k)) continue; seen.add(k); best.push(r);
    if (best.length >= o.top) break;
  }
  return {
    searched: total <= o.maxCombos ? `all ${total} combinations` : `beam search over ${total} combinations`,
    plans: best.map(r => ({
      score: r.score,
      orders: units.map((u, i) => ({ attacker: u.name, target: r.assign[i] ? targets.find(t => t.id === r.assign[i]).name : "hold" })),
      targets: r.targets,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Secret simultaneous choices (pairings, stratagem guesses)            */
/* ------------------------------------------------------------------ */

/**
 * payoff[i][j] = your value if you pick row i and they pick column j.
 * Returns {value, row, col}: row = how often to pick each of your options.
 */
export function solveZeroSum(P, iterations = 20000) {
  const R = P.length, C = P[0].length;
  const rs = new Array(R).fill(0), cs = new Array(C).fill(0), rc = new Array(R).fill(0), cc = new Array(C).fill(0);
  let r = 0, c = 0;
  for (let t = 0; t < iterations; t++) {
    rc[r]++; cc[c]++;
    for (let i = 0; i < R; i++) rs[i] += P[i][c];
    for (let j = 0; j < C; j++) cs[j] += P[r][j];
    r = 0; for (let i = 1; i < R; i++) if (rs[i] > rs[r]) r = i;
    c = 0; for (let j = 1; j < C; j++) if (cs[j] < cs[c]) c = j;
  }
  const row = rc.map(x => x / iterations), col = cc.map(x => x / iterations);
  let value = 0;
  for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) value += row[i] * col[j] * P[i][j];
  return { value, row, col };
}

/* ------------------------------------------------------------------ */
/* Monte Carlo check                                                    */
/* ------------------------------------------------------------------ */

function sampleDist(d, rnd) { let r = rnd(), acc = 0; for (let i = 0; i < d.length; i++) { acc += d[i]; if (r < acc) return i; } return d.length - 1; }
function rollOne(pr, rnd) { const r = rnd(); return r < pr.crit ? "crit" : r < pr.crit + pr.normal ? "normal" : "fail"; }

/** Rolls the dice n times. Use it to check analyze() or when a rule is too odd to model exactly. */
export function simulate(units, target, ctx = {}, n = 100000, rnd = Math.random) {
  const list = Array.isArray(units) ? units : [units];
  const W = target.w, R0 = initialState(target).indexOf(1);
  const out = new Array(R0 + 1).fill(0);
  for (let it = 0; it < n; it++) {
    let R = R0;
    for (const u of list) for (const w of weaponsOf(u)) {
      if (w.skip || R === 0) continue;
      const p = resolveProfile(w, { ...target, modelsRemaining: Math.ceil(R / W) }, { ...ctx, ...(u.ctx || {}) });
      let wounds = 0, devs = 0;
      const A = sampleDist(p.attacks, rnd);
      for (let a = 0; a < A; a++) {
        const h = p.torrent ? "normal" : rollOne(p.hit, rnd);
        if (h === "fail") continue;
        let hits = 1;
        if (h === "crit") {
          const extra = p.sustained ? sampleDist(p.sustained, rnd) : 0;
          if (p.lethal) { wounds++; hits = extra; } else hits = 1 + extra;
        }
        for (let k = 0; k < hits; k++) {
          const wr = rollOne(p.wound, rnd);
          if (wr === "fail") continue;
          if (wr === "crit" && p.dev) devs++; else wounds++;
        }
      }
      for (let k = 0; k < wounds && R > 0; k++) {
        if (rnd() < p.pSave) continue;
        const d = sampleDist(p.points, rnd), cur = frontWounds(R, W);
        R -= d >= cur ? cur : d;
      }
      for (let k = 0; k < devs && R > 0; k++) R = Math.max(0, R - sampleDist(p.devPoints, rnd));
    }
    out[R]++;
  }
  return summarize(out.map(x => x / n), target);
}

/* ------------------------------------------------------------------ */
/* Tools an AI co-pilot can call (Claude tool use, or a page's sample() tools) */
/* ------------------------------------------------------------------ */

const weaponSchema = {
  type: "object",
  properties: {
    name: { type: "string" }, attacks: { type: ["string", "number"] }, count: { type: "number" },
    skill: { type: "number", description: "BS/WS, e.g. 3 for 3+" }, s: { type: "number" },
    ap: { type: "number", description: "positive number, AP-2 is 2" }, d: { type: ["string", "number"] },
    torrent: { type: "boolean" }, lethal: { type: "boolean" }, sustained: { type: ["string", "number"] },
    dev: { type: "boolean" }, twinLinked: { type: "boolean" }, blast: { type: "boolean" },
    rapidFire: { type: ["string", "number"] }, melta: { type: ["string", "number"] }, heavy: { type: "boolean" },
    lance: { type: "boolean" }, anti: { type: "array", items: { type: "object", properties: { keyword: { type: "string" }, on: { type: "number" } } } },
    hitMod: { type: "number" }, woundMod: { type: "number" }, rerollHit: { type: "string" }, rerollWound: { type: "string" },
  },
  required: ["s", "ap", "d"],
};
const unitSchema = { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, weapons: { type: "array", items: weaponSchema } }, required: ["name", "weapons"] };
const targetSchema = {
  type: "object",
  properties: {
    id: { type: "string" }, name: { type: "string" }, models: { type: "number" }, w: { type: "number" }, t: { type: "number" },
    sv: { type: "number" }, inv: { type: "number" }, fnp: { type: "number" }, keywords: { type: "array", items: { type: "string" } },
    dmgReduction: { type: "number" }, halveDamage: { type: "boolean" }, cover: { type: "boolean" },
    woundsRemaining: { type: "number" }, value: { type: "number" },
  },
  required: ["name", "models", "w", "t", "sv"],
};
const ctxSchema = { type: "object", properties: { halfRange: { type: "boolean" }, stationary: { type: "boolean" }, charged: { type: "boolean" }, cover: { type: "boolean" } } };

const round = x => Math.round(x * 1000) / 1000;

export const engineTools = [
  {
    name: "analyze_attack",
    description: "Exact odds of one or more units (resolved in order) attacking one target: chance to destroy it, expected models killed, chance to kill at least N models.",
    inputSchema: { type: "object", properties: { units: { type: "array", items: unitSchema }, target: targetSchema, ctx: ctxSchema }, required: ["units", "target"] },
    execute: ({ units, target, ctx }) => {
      const s = analyze(units, target, ctx || {});
      return { pDestroyed: round(s.pDestroyed), expModelsKilled: round(s.expModelsKilled), expWoundsDealt: round(s.expWoundsDealt),
        pAtLeastModels: s.pAtLeastModels.map(round) };
    },
  },
  {
    name: "plan_attacks",
    description: "Searches every way to split attacking units across targets and returns the best plans with each target's kill chance.",
    inputSchema: {
      type: "object",
      properties: { attackers: { type: "array", items: unitSchema }, targets: { type: "array", items: targetSchema }, ctx: ctxSchema,
        killWeight: { type: "number" }, damageWeight: { type: "number" }, top: { type: "number" } },
      required: ["attackers", "targets"],
    },
    execute: ({ attackers, targets, ctx, killWeight, damageWeight, top }) => {
      const ids = (a, p) => a.map((x, i) => ({ ...x, id: x.id || `${p}${i}` }));
      const r = plan(ids(attackers, "a"), ids(targets, "t"), { ctx, killWeight, damageWeight, top: top || 3 });
      return { searched: r.searched, plans: r.plans.map(p => ({ score: round(p.score), orders: p.orders,
        targets: p.targets.map(t => ({ target: t.target, attackers: t.attackers, pDestroyed: round(t.pDestroyed), expModelsKilled: round(t.expModelsKilled) })) })) };
    },
  },
  {
    name: "solve_secret_choice",
    description: "For a choice both players make in secret (pairings, guessing a stratagem): given payoff[yourOption][theirOption], returns how often to pick each option and the expected value.",
    inputSchema: { type: "object", properties: { payoff: { type: "array", items: { type: "array", items: { type: "number" } } } }, required: ["payoff"] },
    execute: ({ payoff }) => { const r = solveZeroSum(payoff); return { value: round(r.value), yourMix: r.row.map(round), theirMix: r.col.map(round) }; },
  },
];
