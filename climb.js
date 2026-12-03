// Climbing helpers: which role to queue, how far the next rank is at different win rates, and the
// one thing to focus on next game (from your post-game reviews).
//
// Plain Node: main.js passes in your games, season profile, rank and reviews.

const ROLES = ['top', 'jungle', 'middle', 'bottom', 'utility'];
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND'];
const DIVS = ['IV', 'III', 'II', 'I'];

// Pulled toward 50% by 20 games, so 8-4 doesn't beat 90-70.
const smooth = (r) => (r.games ? (r.wins + 10) / (r.games + 20) : 0.5);

// season: { championKey: { games, wins } }; champRole: { championKey: role } (where each champion is
// played most); recent: your saved games.
function roleCoach(season, champRole, recent) {
  const out = Object.fromEntries(ROLES.map((r) => [r, { role: r, season: { games: 0, wins: 0 }, recent: { games: 0, wins: 0 }, champs: [] }]));
  // Where you play each champion (from your saved games) beats where everyone else does.
  const mine = {};
  for (const g of recent || []) if (g.role && g.champ) (mine[g.champ] ||= {})[g.role] = (mine[g.champ][g.role] || 0) + 1;
  const roleFor = (key) => (mine[key] ? Object.entries(mine[key]).sort((a, b) => b[1] - a[1])[0][0] : champRole[key]);
  for (const [key, c] of Object.entries(season || {})) {
    const role = roleFor(key);
    if (!role || !out[role]) continue;
    out[role].season.games += c.games;
    out[role].season.wins += c.wins;
    out[role].champs.push({ championId: Number(key), ...c });
  }
  for (const g of recent || []) {
    if (!out[g.role]) continue;
    out[g.role].recent.games += 1;
    if (g.win) out[g.role].recent.wins += 1;
  }
  const roles = Object.values(out).map((r) => {
    // Season numbers when there are enough of them, otherwise your saved games.
    const basis = r.season.games >= 10 ? r.season : r.recent;
    return { ...r, basis: basis === r.season ? 'season' : 'recent', games: basis.games, winRate: basis.games ? basis.wins / basis.games : null, score: smooth(basis), champs: r.champs.sort((a, b) => b.games - a.games).slice(0, 3) };
  }).filter((r) => r.games > 0).sort((a, b) => b.score - a.score);
  const solid = roles.filter((r) => r.games >= 15);
  const recommend = (solid.length ? solid : roles).slice(0, 2).map((r) => r.role);
  return { roles, recommend };
}

function nextDivision(tier, division) {
  const t = TIERS.indexOf(tier);
  if (t < 0) return null;
  const d = DIVS.indexOf(division);
  if (d < 3) return { tier, division: DIVS[d + 1] };
  return t + 1 < TIERS.length ? { tier: TIERS[t + 1], division: 'IV' } : { tier: 'MASTER', division: '' };
}

// current: { tier, division, lp, wins, losses }; games: recent ranked games with LP deltas.
function climbPlan(current, games) {
  if (!current || TIERS.indexOf(current.tier) < 0) return null;
  const wins = games.filter((g) => g.win && g.delta > 0).map((g) => g.delta);
  const losses = games.filter((g) => !g.win && g.delta < 0).map((g) => -g.delta);
  const avg = (xs, d) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : d);
  const gain = avg(wins, 20);
  const loss = avg(losses, 20);
  const wr = current.wins + current.losses ? current.wins / (current.wins + current.losses) : 0.5;
  const toDiv = Math.max(1, 100 - (current.lp || 0));
  const next = nextDivision(current.tier, current.division);
  const t = TIERS.indexOf(current.tier);
  const toTier = toDiv + (3 - DIVS.indexOf(current.division)) * 100;
  const nextTier = t + 1 < TIERS.length ? TIERS[t + 1] : 'MASTER';
  const perGame = (w) => w * gain - (1 - w) * loss;
  const rows = [...new Set([Math.round(wr * 100) / 100, 0.5, 0.52, 0.55, 0.6])].sort((a, b) => a - b).map((w) => {
    const lp = perGame(w);
    return { winRate: w, yours: Math.abs(w - wr) < 0.006, lpPerGame: lp, gamesToNext: lp > 0 ? Math.ceil(toDiv / lp) : null, gamesToTier: lp > 0 ? Math.ceil(toTier / lp) : null };
  });
  // Each extra 1% of win rate is worth (gain + loss) / 100 LP a game: per 100 games, gain + loss.
  return { current, gain, loss, gainKnown: wins.length > 0, winRate: wr, next, toDiv, nextTier, toTier, rows, lpPerPercent: Math.round(gain + loss) };
}

// The weakest habit across your recent reviewed games, as one goal for the next game.
const parseNum = (m) => (m.num != null ? m.num : Number(String(m.value).replace('−', '-').replace(/[^0-9.\-]/g, '')) / (String(m.value).includes('%') ? 100 : 1));
function focusFrom(reviews) {
  if (!reviews || reviews.length < 2) return null;
  const by = {};
  for (const r of reviews) for (const m of r.metrics || []) {
    if (!['deaths14', 'cs10', 'vision', 'kp'].includes(m.key)) continue;
    const v = parseNum(m);
    if (!Number.isFinite(v)) continue;
    const goal = m.goal != null ? m.goal : m.key === 'deaths14' ? 2 : parseFloat(String(m.target)) / (String(m.target).includes('%') ? 100 : 1);
    const x = (by[m.key] ||= { sum: 0, ratio: 0, n: 0, goal }); // goal: your newest game's
    x.sum += v;
    x.ratio += goal ? v / goal : 1;
    x.n += 1;
  }
  const gaps = Object.entries(by).filter(([, x]) => x.n >= 2).map(([key, x]) => {
    const avg = x.sum / x.n;
    const gap = key === 'deaths14' ? (avg - x.goal) / 3 : 1 - x.ratio / x.n;
    return { key, avg, goal: x.goal, games: x.n, gap };
  }).filter((g) => g.gap > 0.05).sort((a, b) => b.gap - a.gap);
  const f = gaps[0];
  if (!f) return { key: 'none', short: 'Keep it up', text: `Your last ${reviews.length} games hit the targets for early deaths, farm, vision and fights. Keep doing what works.`, games: reviews.length };
  const pc = (x) => `${Math.round(x * 100)}%`;
  const T = {
    deaths14: { brief: `≤${f.goal} deaths before 14:00 (you average ${f.avg.toFixed(1)})`, short: `≤${f.goal} deaths before 14:00`, text: `This game: ${f.goal} or fewer deaths before 14:00. You average ${f.avg.toFixed(1)} over your last ${f.games} games. Ward the river and back off when their jungler isn't on the map.` },
    cs10: { brief: `${f.goal}+ CS at 10:00 (you average ${Math.round(f.avg)})`, short: `${f.goal}+ CS at 10:00`, text: `This game: ${f.goal}+ CS at 10:00. You average ${Math.round(f.avg)} over your last ${f.games} games. Last-hit every minion, including under your tower.` },
    vision: { brief: `a Control Ward every back (vision ${f.avg.toFixed(1)}/min, target ${f.goal})`, short: 'a Control Ward every back', text: `This game: buy a Control Ward every time you recall and use your trinket on cooldown. Your vision is ${f.avg.toFixed(1)} per minute (target ${f.goal}).` },
    kp: { brief: `group for fights (${pc(f.avg)} kill participation, target ${pc(f.goal)})`, short: `${pc(f.goal)}+ kill participation`, text: `This game: join your team for fights and dragons after laning. You're in ${pc(f.avg)} of kills on average (target ${pc(f.goal)}).` },
  }[f.key];
  return { key: f.key, ...T, avg: f.avg, goal: f.goal, games: f.games };
}

module.exports = { roleCoach, climbPlan, focusFrom, nextDivision };
