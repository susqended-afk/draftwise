// Explains a build in plain words: for each item, what it gives you and why it fits this matchup
// (from the opponent's kit), plus how often players build it and how it wins. Also jungle pets,
// boots alternatives and situational items with when to buy them.
//
// Plain Node: main.js passes in the items (with features), both kits and the OP.GG build.

const STAT_NAMES = { ap: 'ability power', ad: 'attack damage', as: 'attack speed', crit: 'critical strike', hp: 'health', armor: 'armor', mr: 'magic resist', ah: 'ability haste', mana: 'mana', ms: 'move speed', ls: 'life steal', vamp: 'omnivamp', apen: 'armor penetration', mpen: 'magic penetration', onhit: 'on-hit damage' };
const PETS = {
  1101: 'burns and slows champions you hit, best for ganking and duelling',
  1102: 'extra move speed in brush and after camps, best for fast clears and roaming',
  1103: 'a shield after camps and extra tenacity, best for tanky, safe clears',
};
PETS[1105] = PETS[1103];
PETS[1106] = PETS[1102];
PETS[1107] = PETS[1101];

function statsOf(it, n = 3) {
  return Object.entries(STAT_NAMES).filter(([k]) => (it.feat?.[k] || 0) > 0).sort((a, b) => it.feat[b[0]] - it.feat[a[0]]).slice(0, n).map(([, v]) => v);
}

// What this item answers about the opponent's kit (null when nothing specific).
function versusReason(it, opp) {
  if (!opp || !it.feat) return null;
  const f = it.feat;
  const k = opp.kit || {};
  const name = opp.name;
  const ult = opp.ult || 'ultimate';
  const cc = (k.hardCc || [])[0];
  const physical = opp.type === 'physical';
  const magic = opp.type === 'magic';
  if (f.stasis && opp.burst) return `stasis lets you dodge ${name}'s ${ult}`;
  if (f.gw && (k.heals || []).length) return `cuts ${name}'s healing from ${k.heals[0]}`;
  if (f.antishield && (k.shields || []).length) return `breaks ${name}'s ${/shield/i.test(k.shields[0]) ? k.shields[0] : k.shields[0] + ' shield'}`;
  if (f.spellshield && (magic || cc)) return `spell shield blocks ${name}'s ${cc || ult}`;
  if (f.cleanse && cc) return `removes ${name}'s ${cc}`;
  if (f.tenacity && cc) return `shorter crowd control from ${name}'s ${cc}`;
  if (f.armor && physical) return `armor against ${name}'s physical damage`;
  if (f.mr && magic) return `magic resist against ${name}'s magic damage`;
  if (f.shield && opp.burst) return `a lifesaving shield against ${name}'s burst`;
  if (f.maxhp && opp.tanky) return `max-health damage to cut through ${name}`;
  return null;
}

// When to buy a situational item.
function whenReason(it, opp) {
  const f = it.feat || {};
  const v = versusReason(it, opp);
  if (v) return v;
  if (f.gw) return 'buy when the enemy team heals a lot';
  if (f.stasis) return 'buy when an assassin or diver is fed';
  if (f.spellshield) return 'buy against magic burst or a key crowd-control ability';
  if (f.mr) return 'buy when their magic damage gets ahead';
  if (f.armor) return 'buy when their physical damage gets ahead';
  if (f.mpen) return 'buy when they stack magic resist';
  if (f.apen) return 'buy when they stack armor';
  if (f.maxhp) return 'buy against tanks and high-health teams';
  if (f.antishield) return 'buy against shields';
  const s = statsOf(it, 2);
  return s.length ? `more ${s.join(' and ')}` : 'a strong late-game option';
}

const pctOf = (x) => `${Math.round(x * 100)}%`;
function dataNote(o, slot) {
  if (!o || !o.games) return '';
  return `${pctOf(o.pick)} of players buy it${slot ? ` as item ${slot}` : ''}, ${pctOf(o.win)} win`;
}

// b: build from opgg.js (core, boots, slots, starter, pet, spells); items: all items with features;
// opp: { name, kit, type, ult, burst, tanky } or null.
function explainBuild(b, items, opp) {
  const it = (id) => items[id] || null;
  // Prefer the slot the item is planned for (core item 2 -> slot 2), else wherever it's most built.
  const slotStat = (id, prefer) => {
    const at = prefer ? (b.slots[prefer] || []).find((x) => x.id === id) : null;
    if (at) return { o: at, s: prefer };
    let best = null;
    for (const s of [1, 2, 3, 4, 5, 6]) {
      const o = (b.slots[s] || []).find((x) => x.id === id);
      if (o && (!best || o.pick > best.o.pick)) best = { o, s };
    }
    return best;
  };
  const start = (b.starter?.ids || []).filter((id, i, a) => a.indexOf(id) === i).map((id) => {
    const x = it(id);
    if (!x) return null;
    const count = b.starter.ids.filter((y) => y === id).length;
    if (PETS[id]) return { id, name: x.name, why: PETS[id] };
    if (x.tags.includes('Consumable')) return { id, name: `${x.name}${count > 1 ? ` ×${count}` : ''}`, why: 'sustain to stay in lane longer' };
    const vs = versusReason(x, opp);
    const s = statsOf(x);
    return { id, name: x.name, why: [vs, s.length ? s.join(', ') : ''].filter(Boolean).join(' · ') };
  }).filter(Boolean);
  const startData = b.starter && b.starter.play ? `${pctOf(b.starter.pick_rate || 0)} of players start this way, ${pctOf(b.starter.win / b.starter.play)} win` : '';

  const core = b.core.map((id, i) => {
    const x = it(id);
    if (!x) return null;
    const vs = versusReason(x, opp);
    const s = statsOf(x);
    const st = slotStat(id, i + 1);
    return { id, name: x.name, step: i + 1, why: [vs ? `vs ${opp.name}: ${vs}` : '', s.length ? `gives ${s.join(', ')}` : ''].filter(Boolean).join(' · '), data: st ? dataNote(st.o, st.s) : '' };
  }).filter(Boolean);

  const bootsTop = b.boots[0] ? it(b.boots[0].id) : null;
  const boots = bootsTop ? { id: bootsTop.id, name: bootsTop.name, why: versusReason(bootsTop, opp) || statsOf(bootsTop, 2).join(' and ') || 'move speed', data: dataNote(b.boots[0]) } : null;
  // A boots switch worth knowing about for this opponent.
  let bootsAlt = null;
  if (opp && bootsTop) {
    const pool = Object.values(items).filter((x) => x.boots && x.finished && x.id !== bootsTop.id);
    const steel = pool.find((x) => x.feat.armor > 0);
    const mercs = pool.find((x) => x.feat.mr > 0 && x.feat.tenacity);
    if (opp.type === 'physical' && steel && !(bootsTop.feat.armor > 0)) bootsAlt = { id: steel.id, name: steel.name, why: `if ${opp.name}'s physical damage is hurting you` };
    else if (((opp.kit?.hardCc || []).length >= 2 || opp.type === 'magic') && mercs && !(bootsTop.feat.mr > 0)) bootsAlt = { id: mercs.id, name: mercs.name, why: `if ${opp.name}'s ${(opp.kit?.hardCc || [])[0] || 'magic damage'} keeps catching you` };
  }

  const seen = new Set([...b.core, ...(b.boots || []).map((x) => x.id)]);
  const situational = [];
  for (const s of [4, 5, 6]) {
    for (const o of (b.slots[s] || []).filter((x) => x.games >= 30 && x.pick >= 0.04)) {
      if (seen.has(o.id) || situational.length >= 3) continue;
      const x = it(o.id);
      if (!x) continue;
      seen.add(o.id);
      situational.push({ id: o.id, name: x.name, why: whenReason(x, opp), data: dataNote(o, s) });
    }
  }
  return { start, startData, core, boots, bootsAlt, situational };
}

module.exports = { explainBuild, versusReason, statsOf };
