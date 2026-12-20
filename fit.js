// Choosing a rune page that wins a matchup and fits the items and the champion.
//
// OP.GG counts rune pages and item builds separately: nothing in its data says which page a
// player ran with which items. So the page is chosen by how it wins in the same games the items
// come from, and checked against the champion by how League's runes work:
//  - Manaflow Band needs mana; Presence of Mind needs mana or energy. Neither does anything for
//    Garen, Katarina or other champions without them.
// Only rules Riot's own recommended pages never break are used. Riot recommends, for example,
// Hail of Blades on Poppy support, Lethal Tempo on Ashe support, Grasp on Tryndamere and the
// attack-speed shard on Ahri, so "keystone X needs item type Y" rules would throw out real,
// winning setups. (Checked against all 781 recommended pages in the client, patch 16.24.)
// A page that breaks a rule is passed over for the next best page that doesn't.
//
// Plain Node, no Electron.

const NEEDS_MANA = { 8226: 'Manaflow Band' };
const NEEDS_MANA_OR_ENERGY = { 8009: 'Presence of Mind' };

// What a core gives: how many items carry AP, AD, attack speed (incl. crit/on-hit), and tank stats.
function coreProfile(core, items) {
  const p = { n: 0, ap: 0, ad: 0, attack: 0, tank: 0, damage: 0, names: [] };
  for (const id of core || []) {
    const it = items[id];
    if (!it) continue;
    const f = it.feat || {};
    p.n++;
    p.names.push(it.name);
    if (f.ap > 0) p.ap++;
    if (f.ad > 0) p.ad++;
    if (f.as > 0 || f.crit > 0 || f.onhit > 0) p.attack++;
    if (f.hp > 0 || f.armor > 0 || f.mr > 0) p.tank++;
    if (f.ap > 0 || f.ad > 0 || f.as > 0 || f.crit > 0) p.damage++;
  }
  return p;
}

// page: { perkIds: [4 primary, 2 secondary, 3 shards] }. champ: { usesMana, energy }.
// core and items are kept for callers that describe the build; the rules only need the champion.
// Returns { ok, problems: [text] }.
function runeFit(page, core, items, champ = {}) {
  const ids = (page && page.perkIds) || [];
  const problems = [];
  for (const id of ids) {
    if (NEEDS_MANA[id] && champ.usesMana === false) problems.push(`${NEEDS_MANA[id]} needs mana, and this champion has none`);
    if (NEEDS_MANA_OR_ENERGY[id] && champ.usesMana === false && !champ.energy) problems.push(`${NEEDS_MANA_OR_ENERGY[id]} restores mana or energy, and this champion uses neither`);
  }
  return { ok: !problems.length, problems };
}

// OP.GG's rune data for one champion (matchup guide or champion analysis) -> candidate pages,
// grouped by keystone when OP.GG groups them (rune_pages), else the flat list (runes).
function candidatePages(d) {
  const asList = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const groups = asList(d && d.rune_pages).filter((g) => (g.builds || []).length);
  if (groups.length) {
    return groups.map((g) => ({ play: g.play || 0, win: g.win || 0, pick: g.pick_rate || 0, pages: [...g.builds].sort((a, b) => (b.play || 0) - (a.play || 0)) }));
  }
  return asList(d && d.runes).map((r) => ({ play: r.play || 0, win: r.win || 0, pick: r.pick_rate || 0, pages: [r] }));
}

const toPage = (r) => ({
  primaryStyleId: r.primary_page_id,
  subStyleId: r.secondary_page_id,
  perkIds: [...(r.primary_rune_ids || []), ...(r.secondary_rune_ids || []), ...(r.stat_mod_ids || [])],
  keystoneName: (r.primary_rune_names || [])[0] || '',
  primaryName: r.primary_page_name || '',
  secondaryName: r.secondary_page_name || '',
  games: r.play || 0,
  winRate: r.play ? r.win / r.play : null,
  pick: r.pick_rate || 0,
});
const complete = (r) => (r.primary_rune_ids || []).length === 4 && (r.secondary_rune_ids || []).length === 2 && (r.stat_mod_ids || []).length === 3;

// The page most players run in these games, so it matches the items they build there; the next
// most played that fits when it doesn't fit the champion.
//
// Not "the page with the best win rate": tested on all 1,291 counter matchups DraftWise lists
// (patch 16.24), picking another page whenever its win rate looked better switched pages as often
// as pure chance would (132 switches against 143 expected from noise), and at every stricter
// threshold tried (up to 1,000 games and 3 points) real and chance switches stayed equal. Inside
// one matchup, rune pages don't differ in a way the data can see, so a "better" page there is luck.
// Returns { page, fit, group, popular, popularFit, popularGroup, switchedFromPopular, alternatives }.
function chooseRunes(d, core, items, champ = {}) {
  const groups = candidatePages(d);
  if (!groups.length) return null;
  const top = groups.reduce((a, b) => (b.play > a.play ? b : a));
  const total = groups.reduce((n, g) => n + g.play, 0) || 1;
  const order = [top, ...groups.filter((g) => g !== top).sort((a, b) => b.play - a.play)];
  const popularRaw = top.pages.find(complete);
  const popular = popularRaw ? toPage(popularRaw) : null;
  let chosen = null;
  let chosenGroup = null;
  let fallback = null;
  for (const g of order) {
    for (const r of g.pages.filter(complete)) {
      const page = toPage(r);
      const fit = runeFit(page, core, items, champ);
      if (!fallback) fallback = { page, fit, g };
      if (fit.ok) { chosen = { page, fit }; chosenGroup = g; break; }
    }
    if (chosen) break;
  }
  const pick = chosen || fallback;
  if (!pick) return null;
  const g = chosenGroup || pick.g;
  // Other keystones players use here, by how many games run them (win rates left out: they don't
  // differ in a way the data can see, see above).
  const byKeystone = new Map();
  for (const x of groups) {
    const r = x.pages.find(complete);
    const name = r && (r.primary_rune_names || [])[0];
    if (!name || name === pick.page.keystoneName) continue;
    byKeystone.set(name, (byKeystone.get(name) || 0) + x.play);
  }
  const alternatives = [...byKeystone.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([keystoneName, games]) => ({ keystoneName, games, pick: games / total }));
  const popGroup = top;
  return {
    page: pick.page,
    fit: pick.fit,
    group: { games: g.play, winRate: g.play ? g.win / g.play : null, pick: g.play / total },
    popular,
    popularFit: popular ? runeFit(popular, core, items, champ) : null,
    popularGroup: { games: popGroup.play, winRate: popGroup.play ? popGroup.win / popGroup.play : null, pick: popGroup.play / total },
    switchedFromPopular: !!(popular && popular.perkIds.join() !== pick.page.perkIds.join()),
    alternatives,
  };
}

module.exports = { runeFit, chooseRunes, coreProfile, candidatePages };
