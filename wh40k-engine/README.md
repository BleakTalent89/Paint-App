# 40K Engine

The brain for the 40K coaching dashboard. It's one file, `engine.js`, with no dependencies. It runs in a browser page or in Node.

```js
import * as Engine from "./engine.js";
```

## What it does

| Function | Answers |
|---|---|
| `analyze(units, target, ctx)` | Exact odds that one unit (or several, attacking in order) destroys a target. Also gives expected models killed, expected wounds and the chance to kill at least N models. |
| `plan(attackers, targets, opts)` | The best way to split all your units across all their targets. It checks every combination, or uses a beam search when there are too many. Returns the top plans with each target's kill chance. |
| `solveZeroSum(payoff)` | Choices both players make in secret, like pairings or guessing a stratagem. Says how often to pick each option. |
| `explainWeapon(weapon, target, ctx)` | The dice breakdown: hits on, wounds on, saves on, and the chance of each step. |
| `simulate(units, target, ctx, n)` | Rolls the dice n times. Use it to check `analyze()`. |
| `engineTools` | Tool definitions (name, description, input schema, execute) so the dashboard's AI co-pilot can call the engine directly. |

The odds come from the full probability distribution, not averages. They cover:

- re-rolls (ones, all fails, or fishing for crits)
- critical hits and wounds
- Lethal Hits, Sustained Hits X and Devastating Wounds
- Anti-X, Torrent, Blast, Rapid Fire, Melta, Heavy, Lance and Twin-linked
- hit and wound modifiers, capped at ±1
- saves, invulnerable saves and cover
- damage reduction, halved damage and Feel No Pain
- damage that doesn't carry over to the next model, while mortal wounds do

`node test.mjs` checks the exact math against 200,000 simulated games per case. All cases agree to within 0.1 percentage points.

## Data formats

The dashboard at home already has unit data. Map it into these shapes.

**Weapon**
```js
{ name: "Plasma cannon", attacks: "D3", count: 2, skill: 3, s: 8, ap: 3, d: 2,
  // optional switches:
  torrent, lethal, sustained: 1, dev, twinLinked, blast, rapidFire: 1, melta: 2,
  heavy, lance, anti: [{ keyword: "MONSTER", on: 4 }],
  hitMod, woundMod, rerollHit: "ones"|"fails"|"noncrit", rerollWound, critHitOn: 5 }
```
- `ap` is a positive number, so AP-3 is `3`.
- `count` is how many of that weapon fire.
- Dice values are strings like `"D6+2"` or `"2D6"`.

**Unit (attacker)**
```js
{ id: "dw1", name: "Deathwing Terminators", weapons: [ ... ], ctx: { charged: true }, canTarget: ["tr", "hg"] }
```
`canTarget` is optional. Use it for range and line of sight.

**Target**
```js
{ id: "tr", name: "Trygon", models: 1, w: 14, t: 10, sv: 3, inv: 0, fnp: 0,
  keywords: ["MONSTER"], dmgReduction: 1, halveDamage: false, cover: false,
  hitModAgainst: -1, woundModAgainst: 0, woundsRemaining: 9, points: 140, value: 140 }
```
- `woundsRemaining` gives the target's current damage during a game.
- `value` (or `points`) is what killing it is worth to the planner. For example, raise it for a unit sitting on an objective.

**Situation (`ctx`)**
```js
{ halfRange: true, stationary: true, charged: false, cover: false }
```

## Planner settings

```js
Engine.plan(attackers, targets, {
  ctx,                 // situation for everyone
  killWeight: 1,       // how much finishing a unit matters
  damageWeight: 0.25,  // how much partial damage matters
  allowHold: false,    // allow "don't shoot this unit"
  splitWeapons: false, // let each weapon in a unit pick its own target
  top: 5,
});
```

Each target's score is `value × (killWeight × chance destroyed + damageWeight × share of its wounds removed)`.

The planner never over-commits to one target. Adding a unit that only takes a target from 92% to 93% scores less than sending that unit somewhere it matters more.

## Hooking it to the AI co-pilot

- **Artifact page:** pass the tools straight to `sample`:
  ```js
  const sample = await claude.use("sample");
  await sample(prompt, { tools: Engine.engineTools });
  ```
- **Claude API:** send `engineTools.map(({name, description, inputSchema}) => ({name, description, input_schema: inputSchema}))` as `tools`. When Claude calls one, run `execute` with its input.

Either way, the co-pilot asks the engine for exact odds instead of guessing them.

## Rules to check

The rules are switches in the data, not fixed edition text.

- Mortal wounds from Devastating Wounds are applied after that weapon's normal wounds, and they carry over to the next model.
- Damage reduction applies to them too.
- Each weapon in a unit is resolved in the order listed.

If the current rules say otherwise, change `resolveWeapon`. Each target must be one profile with the same wounds on every model. To handle a character leading a unit, analyze the bodyguard first, then the character.
