// TFT comp planner: you say which champions and item components you have, and it ranks the meta
// comps by how much of each you already hold and how many of its carry items you can build.
// It works only from what you click in; nothing is read from the game.
//
// Plain Node, no Electron.

// Items you can make right now from the components you hold (each pair of components).
function craftable(components, items) {
  const count = {};
  for (const c of components) count[c] = (count[c] || 0) + 1;
  const out = [];
  for (const it of Object.values(items)) {
    if (!it.recipe || it.recipe.length !== 2) continue;
    const [a, b] = it.recipe;
    if (a === b ? (count[a] || 0) >= 2 : (count[a] || 0) >= 1 && (count[b] || 0) >= 1) out.push(it.id);
  }
  return out;
}

// How many of the wanted items can be built at once from the components (greedy, in the order given).
function buildPlan(wanted, components, items) {
  const left = {};
  for (const c of components) left[c] = (left[c] || 0) + 1;
  const made = [];
  const half = [];
  for (const w of wanted) {
    const it = items[w.item];
    if (!it || !it.recipe || it.recipe.length !== 2) continue;
    const [a, b] = it.recipe;
    const ok = a === b ? (left[a] || 0) >= 2 : (left[a] || 0) >= 1 && (left[b] || 0) >= 1;
    if (ok) {
      left[a]--;
      left[b]--;
      made.push(w);
    } else if ((left[a] || 0) >= 1 || (left[b] || 0) >= 1) {
      half.push({ ...w, need: (left[a] || 0) >= 1 ? b : a });
    }
  }
  return { made, half };
}

const TIER = { OP: 1, S: 0.9, A: 0.7, B: 0.5, C: 0.3, D: 0.15 };

// have: { units: [championId], components: [itemId] }
function rankDecks(decks, have, items) {
  const mine = new Set(have.units || []);
  const comps = have.components || [];
  return decks.map((d) => {
    const weight = (u) => (u.core ? 2 : 1);
    const total = d.units.reduce((s, u) => s + weight(u), 0) || 1;
    const held = d.units.filter((u) => mine.has(u.id));
    const unitFit = held.reduce((s, u) => s + weight(u), 0) / total;
    const stage = (b) => (b && b.units.length ? b.units.filter((u) => mine.has(u.id)).length / b.units.length : 0);
    const earlyFit = Math.max(stage(d.early), stage(d.middle));
    // Carry items in priority order.
    const wanted = d.units.filter((u) => u.items.length).sort((a, b) => (a.priority || 9) - (b.priority || 9)).flatMap((u) => u.items.map((item) => ({ item, unit: u.id })));
    const plan = buildPlan(wanted, comps, items);
    const itemFit = wanted.length && comps.length ? Math.min(1, plan.made.length / Math.max(1, Math.floor(comps.length / 2))) : 0;
    const strength = TIER[d.tier] != null ? TIER[d.tier] : 0.5;
    const anything = mine.size || comps.length;
    const score = anything ? 0.5 * Math.max(unitFit, earlyFit * 0.8) + 0.25 * itemFit + 0.25 * strength : strength;
    return {
      id: d.id,
      score,
      have: held.map((u) => u.id),
      missing: d.units.filter((u) => !mine.has(u.id)).sort((a, b) => Number(b.core) - Number(a.core)).map((u) => u.id),
      earlyFit,
      build: plan.made,
      almost: plan.half.slice(0, 3),
    };
  }).sort((a, b) => b.score - a.score);
}

module.exports = { craftable, buildPlan, rankDecks };
