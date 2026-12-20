// Skill order: which ability to level up at each level.
//
// From win-rate data when there is some (the order high-elo players level their abilities in,
// read from Riot match timelines by stats.js). Otherwise the typical order for well-known
// champions, and for the rest an estimate from the champion's
// abilities: damage abilities with short cooldowns that gain the most from ranks are maxed first,
// utility-only abilities last. Either way the sequence follows League's rules: the ultimate at
// 6, 11 and 16, and a basic ability can only reach rank r at level 2r-1.
//
// Plain Node, no Electron.

const BASICS = ['Q', 'W', 'E'];

// Typical max orders on Summoner's Rift for champions where the standard order is well
// established (first > second > third). Used when there's no win-rate data yet; real data from
// ranked games always takes priority. Champions not listed fall back to the ability estimate.
const TYPICAL = {
  Aatrox: 'QEW', Ahri: 'QWE', Akali: 'QEW', Akshan: 'QEW', Anivia: 'EQW', Annie: 'QWE', Ashe: 'WQE', Azir: 'WQE',
  Bard: 'QWE', Blitzcrank: 'QEW', Caitlyn: 'QWE', Camille: 'QEW', Cassiopeia: 'EQW', Corki: 'QEW', Darius: 'QEW',
  Diana: 'QWE', DrMundo: 'QEW', Draven: 'QWE', Ekko: 'QEW', Elise: 'QWE', Evelynn: 'QEW', Ezreal: 'QEW',
  Fiora: 'QEW', Galio: 'QWE', Gangplank: 'QEW', Garen: 'EQW', Gnar: 'QWE', Gragas: 'QEW', Graves: 'QEW',
  Gwen: 'QEW', Illaoi: 'QEW', Irelia: 'QEW', JarvanIV: 'QEW', Jayce: 'QEW', Jhin: 'QWE', Jinx: 'QWE',
  Kaisa: 'QEW', Kalista: 'EQW', Karma: 'QEW', Karthus: 'QEW', Kassadin: 'QEW', Katarina: 'QEW', Kayn: 'QWE',
  Khazix: 'QWE', KogMaw: 'WQE', LeeSin: 'QWE', Lillia: 'QWE', Lissandra: 'QWE', Lucian: 'QEW', Lux: 'EQW',
  Malzahar: 'EQW', MasterYi: 'QEW', MissFortune: 'QWE', Mordekaiser: 'QEW', Nami: 'WEQ', Nocturne: 'QEW',
  Olaf: 'QEW', Orianna: 'QWE', Pantheon: 'QEW', Pyke: 'QEW', Quinn: 'QEW', Renekton: 'QEW', Rengar: 'QWE',
  Riven: 'QEW', Rumble: 'QEW', Ryze: 'QEW', Samira: 'QEW', Senna: 'QWE', Seraphine: 'QEW', Shen: 'QEW',
  Sivir: 'QWE', Sona: 'QWE', Syndra: 'QWE', Taliyah: 'QWE', Talon: 'WQE', Teemo: 'EQW', Thresh: 'QEW',
  Tristana: 'EQW', Tryndamere: 'EQW', Twitch: 'EQW', Vayne: 'QWE', Veigar: 'QWE', Vi: 'QEW', Viktor: 'EQW',
  Vladimir: 'QEW', Xerath: 'QWE', Yasuo: 'QEW', Yone: 'QWE', Zed: 'QEW', Ziggs: 'QEW',
};
const R_LEVELS = [6, 11, 16];

// Which basic ability to max first, second, third, estimated from the ability descriptions.
function estimateMaxOrder(detail) {
  const scored = detail.spells.slice(0, 3).map((s, i) => {
    const t = String(s.desc || '').toLowerCase();
    let score = 0;
    const damage = /damage/.test(t);
    if (damage) score += 3;
    if (/(magic|physical|true) damage/.test(t)) score += 1;
    const cds = (s.cooldowns || []).map(Number).filter((x) => x >= 0);
    const cd1 = cds.length ? cds[0] : 10;
    const cdN = cds.length ? cds[cds.length - 1] : cd1;
    score += (12 - Math.min(cd1, 24)) / 6; // short cooldowns get used (and gain from ranks) more
    if (cd1 > 0 && (cd1 - cdN) / cd1 >= 0.3) score += 0.8; // ranks cut the cooldown a lot
    if (!damage && /(shield|heal|dash|blink|speed|invisib|untargetable|stealth)/.test(t)) score -= 1.5;
    if (!damage && /(stun|root|knock|charm|taunt|fear|suppress|slow)/.test(t)) score -= 0.5;
    return { key: BASICS[i], score };
  });
  return scored.sort((a, b) => b.score - a.score).map((x) => x.key);
}

const canLevel = (key, rank, level, rMax = 3) => {
  if (key === 'R') return rMax === 3 ? rank < 3 && level >= R_LEVELS[rank] : rank < rMax;
  return rank < 5 && rank + 1 <= Math.ceil(level / 2);
};

// Levels 1-18 from a max order, optionally continuing a known start (from data).
function buildSequence(maxOrder, rMax = 3, start = []) {
  const lv = { Q: 0, W: 0, E: 0, R: 0 };
  const seq = [];
  for (let L = 1; L <= 18; L++) {
    let pick = start[L - 1];
    if (!pick || !canLevel(pick, lv[pick], L, rMax)) pick = null;
    // The ultimate at 6, 11 and 16 even when the data's sequence puts it a level late (OP.GG's
    // sequences sometimes have R at 12, when two levels came at once).
    if (rMax === 3 && R_LEVELS.includes(L) && canLevel('R', lv.R, L, rMax)) pick = 'R';
    if (!pick && rMax === 3 && R_LEVELS.includes(L)) pick = 'R';
    if (!pick && L <= 3) pick = maxOrder.find((k) => lv[k] === 0 && canLevel(k, lv[k], L, rMax)); // one point in each early
    if (!pick) pick = maxOrder.find((k) => canLevel(k, lv[k], L, rMax));
    if (!pick && rMax !== 3 && canLevel('R', lv.R, L, rMax)) pick = 'R';
    if (!pick) break;
    seq.push(pick);
    lv[pick] += 1;
  }
  return seq;
}

// Max order implied by a level-up sequence: which basic reaches its last rank first.
function maxOrderFrom(sequence) {
  const lv = { Q: 0, W: 0, E: 0 };
  const done = [];
  for (const k of sequence) {
    if (!(k in lv)) continue;
    lv[k] += 1;
    if (lv[k] === 5 && !done.includes(k)) done.push(k);
  }
  // Abilities not maxed in the sequence: by how many points they got.
  const rest = BASICS.filter((k) => !done.includes(k)).sort((a, b) => lv[b] - lv[a]);
  return [...done, ...rest];
}

// fromData: { order: 'QWEQQRQ...', games, winRate } or null. detail: Data Dragon champion detail.
function skillPlan(detail, fromData) {
  const typical = TYPICAL[detail.id];
  const rMax = detail.spells[3]?.maxrank || 3;
  const names = Object.fromEntries(detail.spells.map((s, i) => ['QWER'[i], s.name]));
  if (fromData && fromData.order) {
    // Only ability letters (Kha'Zix's sequences mark evolutions with "-").
    const start = fromData.order.replace(/[^QWER]/g, '').split('');
    const maxOrder = maxOrderFrom(start);
    return { source: 'data', games: fromData.games, winRate: fromData.winRate, maxOrder, sequence: buildSequence(maxOrder, rMax, start), rMax, names };
  }
  if (typical) {
    const maxOrder = typical.split('');
    return { source: 'typical', maxOrder, sequence: buildSequence(maxOrder, rMax), rMax, names };
  }
  const maxOrder = estimateMaxOrder(detail);
  return { source: 'estimate', maxOrder, sequence: buildSequence(maxOrder, rMax), rMax, names };
}

// The ability to level now, given current ranks and champion level (null if no point to spend).
function nextSkill(plan, ranks, level) {
  const spent = ranks.Q + ranks.W + ranks.E + ranks.R;
  if (level - spent <= 0) return null;
  // The ultimate always comes first when it can be levelled (6, 11, 16).
  if (plan.rMax === 3 && canLevel('R', ranks.R, level, 3)) return 'R';
  const planned = { Q: 0, W: 0, E: 0, R: 0 };
  for (let i = 0; i < Math.min(level, plan.sequence.length); i++) {
    const k = plan.sequence[i];
    planned[k] += 1;
    if (planned[k] > ranks[k] && canLevel(k, ranks[k], level, plan.rMax)) return k;
  }
  // Off-plan (e.g. a different start): the highest-priority ability that can still be levelled.
  if (canLevel('R', ranks.R, level, plan.rMax) && plan.rMax === 3) return 'R';
  return plan.maxOrder.find((k) => canLevel(k, ranks[k], level, plan.rMax)) || null;
}

module.exports = { skillPlan, nextSkill, estimateMaxOrder, buildSequence, maxOrderFrom, TYPICAL };
