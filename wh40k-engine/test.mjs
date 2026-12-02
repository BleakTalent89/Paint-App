// Checks the exact engine against 200,000 simulated games per case.
import * as E from "./engine.js";

const termies = { id: "dw", name: "5 Deathwing Terminators", models: 5, w: 3, t: 5, sv: 2, inv: 4, keywords: ["INFANTRY", "TERMINATOR"], points: 180 };
const trygon = { id: "tr", name: "Trygon", models: 1, w: 14, t: 10, sv: 3, keywords: ["MONSTER"], points: 140 };
const gaunts = { id: "hg", name: "10 Hormagaunts", models: 10, w: 1, t: 3, sv: 5, keywords: ["INFANTRY"], points: 65 };
const knight = { id: "kn", name: "Knight", models: 1, w: 22, t: 11, sv: 3, inv: 5, fnp: 6, dmgReduction: 1, keywords: ["VEHICLE"], points: 400 };

const cases = [
  ["Plasma, sustained 1, lethal, reroll 1s vs Terminators", { name: "Plasma", weapons: [{ name: "plasma", attacks: "D3", count: 3, skill: 3, s: 8, ap: 3, d: 2, sustained: 1, lethal: true, rerollHit: "ones" }] }, termies],
  ["Dev wounds, anti-monster 4+ vs Trygon", { name: "Lances", weapons: [{ name: "lance", attacks: 2, count: 3, skill: 3, s: 12, ap: 3, d: "D6+2", dev: true, anti: [{ keyword: "MONSTER", on: 4 }] }] }, trygon],
  ["Torrent + blast mix vs Hormagaunts in cover", { name: "Flamers", weapons: [{ name: "flamer", attacks: "D6", count: 2, torrent: true, s: 4, ap: 0, d: 1 }, { name: "cannon", attacks: "D6", blast: true, skill: 4, s: 8, ap: 1, d: 2 }] }, { ...gaunts, cover: true }],
  ["Melta at half range vs Knight (-1 dmg, 6+ FNP)", { name: "Melta", weapons: [{ name: "melta", attacks: 1, count: 4, skill: 3, s: 9, ap: 4, d: "D6", melta: 2, twinLinked: true }] }, knight],
];

let worst = 0;
for (const [label, unit, target] of cases) {
  const ctx = { halfRange: true };
  const t0 = Date.now();
  const ex = E.analyze(unit, target, ctx);
  const ms = Date.now() - t0;
  const mc = E.simulate(unit, target, ctx, 200000);
  const diff = Math.max(Math.abs(ex.pDestroyed - mc.pDestroyed), ...ex.pAtLeastModels.map((p, k) => Math.abs(p - mc.pAtLeastModels[k])));
  worst = Math.max(worst, diff);
  console.log(`${label}\n  exact: destroy ${(ex.pDestroyed * 100).toFixed(1)}%, models ${ex.expModelsKilled.toFixed(2)}, wounds ${ex.expWoundsDealt.toFixed(2)} (${ms} ms)\n  dice : destroy ${(mc.pDestroyed * 100).toFixed(1)}%, models ${mc.expModelsKilled.toFixed(2)}, wounds ${mc.expWoundsDealt.toFixed(2)}  | largest gap ${(diff * 100).toFixed(2)} pts`);
}

// Planner: 4 units, 4 targets
const units = [
  { id: "u1", name: "Plasma squad", weapons: cases[0][1].weapons },
  { id: "u2", name: "Lances", weapons: cases[1][1].weapons },
  { id: "u3", name: "Flamers", weapons: cases[2][1].weapons },
  { id: "u4", name: "Meltas", weapons: cases[3][1].weapons },
];
const t0 = Date.now();
const p = E.plan(units, [termies, trygon, gaunts, knight], { ctx: { halfRange: true }, top: 3 });
console.log(`\nPlanner (${p.searched}, ${Date.now() - t0} ms)`);
p.plans.forEach((pl, i) => console.log(`  #${i + 1} score ${pl.score.toFixed(1)}: ` + pl.targets.map(t => `${t.attackers.join("+")} -> ${t.target} (${(t.pDestroyed * 100).toFixed(0)}% kill)`).join("; ")));

const z = E.solveZeroSum([[16, 7], [10, 13]]);
console.log(`\nSecret choice: pick option A ${(z.row[0] * 100).toFixed(0)}% of the time, value ${z.value.toFixed(2)}`);

console.log(`\nLargest gap between exact and dice: ${(worst * 100).toFixed(2)} percentage points`);
if (worst > 0.01) { console.error("FAIL: exact and simulated results disagree"); process.exit(1); }
console.log("PASS");
