// Teamfight Tactics data for the TFT tab.
//  - Static set data (champions, traits, items and their pictures) from Riot's Data Dragon.
//  - What players win with, from OP.GG's public data service (the same one the League side uses):
//    the current meta comps with their boards, carries and items, the best item sets for each
//    champion, who uses an item best, item recipes, and the augment list.
//  - Which traits each champion has, from the League client's own team planner data when the
//    client is open (always the live set), else CommunityDragon's copy of it.
// Everything is cached; OP.GG answers refresh every few hours and after a new patch.
//
// DraftWise does not read the TFT board, shop or gold during a game: the client doesn't offer
// them, and Riot's TFT rules don't allow advice computed from the live game. Augments are shown
// with descriptions only (no win rates), as Riot requires.
//
// Plain Node (fetch), no Electron.
const fs = require('fs');
const path = require('path');

const CDN = 'https://ddragon.leagueoflegends.com';
const PLANNER = 'plugins/rcp-be-lol-game-data/global/default/v1/tftchampions-teamplanner.json';
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function createTFT({ opgg, dd, lcu, dir }) {
  const mem = new Map();
  let plannerCache = null; // { at, map }

  async function getJson(url, file) {
    if (file) {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    const data = await res.json();
    if (file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFile(file, JSON.stringify(data), () => {});
    }
    return data;
  }

  // Champions, traits and items of the live set, with picture URLs.
  async function statics() {
    const v = await dd.latestVersion();
    if (mem.has(v)) return mem.get(v);
    const file = (n) => path.join(dir, v, `${n}.json`);
    // A file that fails to load only costs its names and pictures; the comps still show.
    const [c, t, i] = await Promise.all(['tft-champion', 'tft-trait', 'tft-item'].map((n) => getJson(`${CDN}/cdn/${v}/data/en_US/${n}.json`, file(n)).catch(() => null)));
    const complete = !!(c && t && i);
    const img = (group, full) => (full ? `${CDN}/cdn/${v}/img/${group}/${full}` : '');
    const champions = {};
    for (const x of Object.values((c && c.data) || {})) champions[x.id] = { id: x.id, name: x.name, cost: x.cost, icon: img('tft-champion', x.image && x.image.full), traits: [] };
    const traits = {};
    for (const x of Object.values((t && t.data) || {})) traits[x.id] = { id: x.id, name: x.name, icon: img('tft-trait', x.image && x.image.full) };
    const items = {};
    for (const x of Object.values((i && i.data) || {})) items[x.id] = { id: x.id, name: x.name, icon: img('tft-item', x.image && x.image.full) };
    const out = { version: v, champions, traits, items };
    mem.clear();
    if (complete) mem.set(v, out);
    return out;
  }

  // { championId: [{ id, name }] } for whichever set in the file holds our champions.
  function plannerMap(json, champions) {
    let best = null;
    for (const list of Object.values(json || {})) {
      if (!Array.isArray(list)) continue;
      const hits = list.filter((x) => champions[x.character_id]).length;
      if (hits && (!best || hits > best.hits)) best = { hits, list };
    }
    if (!best) return null;
    return Object.fromEntries(best.list.map((x) => [x.character_id, (x.traits || []).map((tr) => ({ id: tr.id, name: tr.name }))]));
  }
  async function planner(champions) {
    if (plannerCache && (plannerCache.map || Date.now() - plannerCache.at < 10 * 60 * 1000)) return plannerCache.map;
    let map = null;
    if (lcu && lcu.connected) {
      map = plannerMap(await lcu.get('/lol-game-data/assets/v1/tftchampions-teamplanner.json').catch(() => null), champions);
    }
    if (!map) {
      for (const channel of ['latest', 'pbe']) {
        map = plannerMap(await getJson(`https://raw.communitydragon.org/${channel}/${PLANNER}`).catch(() => null), champions);
        if (map) break;
      }
    }
    plannerCache = { at: Date.now(), map };
    return map;
  }

  const board = (b) => (b && Array.isArray(b.units) && b.units.length ? {
    level: Number(b.level) || b.units.length,
    units: b.units.map((u) => ({ id: u.characterId || u.key, x: u.cell ? u.cell.x : null, y: u.cell ? u.cell.y : null })),
    traits: (b.traits || []).filter((t) => t.style > 0).map((t) => ({ id: t.key, style: t.style, units: t.numUnits })),
    games: (b.win || 0) + (b.lose || 0),
    winRate: (b.win || 0) + (b.lose || 0) >= 200 ? b.win / (b.win + b.lose) : null,
  } : null);

  function deck(d) {
    const s = (d.stat && d.stat.deck) || {};
    const badge = Object.fromEntries((d.badge || []).map((b) => [b.key, b.value]));
    return {
      id: d.id,
      name: (d.name && (d.name.en_US || Object.values(d.name)[0])) || 'Comp',
      tier: (d.stat && d.stat.opTier) || '',
      score: num(d.stat && d.stat.opScore),
      avgPlacement: num(s.avgPlacement),
      top4Rate: num(s.top4Rate),
      winRate: num(s.winRate),
      pickRate: num(s.pickRate),
      games: s.compsCount || 0,
      rollLevel: Number(badge.reroll) || null,
      // How the comp is levelled: slow roll (stay on a level and reroll for three-stars), or level fast.
      style: (() => {
        const lvl = Number(badge.reroll) || 0;
        const threeStar = (d.units || []).some((u) => u.tier >= 3);
        if (!lvl) return '';
        if (lvl <= 6) return 'slow';
        if (lvl === 7) return threeStar ? 'slow' : 'roll7';
        return lvl >= 9 ? 'fast9' : 'fast8';
      })(),
      difficulty: Number(badge.difficulty) || null,
      teamCode: d.teamCode || '',
      units: (d.units || []).map((u) => ({ id: u.key, stars: u.tier || 1, items: (u.items || []).filter(Boolean), core: !!u.isCore, priority: u.priority || null, x: u.cell ? u.cell.x : null, y: u.cell ? u.cell.y : null })),
      traits: (d.traits || []).filter((t) => t.style > 0).sort((a, b) => b.style - a.style || b.numUnits - a.numUnits).map((t) => ({ id: t.key, style: t.style, units: t.numUnits })),
      early: board(d.early),
      middle: board(d.middle),
    };
  }

  // ---- Suggested positions ----
  // OP.GG publishes a board layout for only some comps. For the rest, each champion gets a row
  // from, in order: where it stands on the boards that do have a layout; whether its items are
  // defensive; whether the League champion of the same name is melee or ranged; and its traits.
  // Front row is 4 (next to the enemy), back row is 1.
  const DEFENSIVE = /warmog|gargoyle|bramble|dragons? ?claw|sunfire|spirit ?visage|steadfast|protectors? ?vow|evenshroud|redemption|stoneplate|randuin|crownguard/i;
  const FRONT_TRAIT = /bodyguard|juggernaut|frontman|bruiser|vanguard|sentinel|bastion|warden|guardian|brawler|protector|colossus|mosher|knight|defender/i;
  const BACK_TRAIT = /trickshot|sniper|marksman|arcanist|mage|sorcerer|gunslinger|sharpshooter|deadeye|invoker|scholar|strategist/i;
  function placeBoard(units, ctx) {
    const rows = { 4: [], 3: [], 2: [], 1: [] };
    for (const u of units) {
      const items = (u.items || []).map((it) => (ctx.items[it] ? ctx.items[it].name : it));
      const defensive = items.filter((n) => DEFENSIVE.test(n)).length;
      const seen = ctx.seen[u.id];
      const lol = ctx.lol[norm((ctx.champions[u.id] || {}).name)];
      const traitText = ((ctx.champions[u.id] || {}).traits || []).map((t) => t.name).join(' ');
      let row;
      if (seen && seen.length) row = Math.round(seen.reduce((a, b) => a + b, 0) / seen.length);
      else if (defensive >= 2) row = 4;
      else if (lol) row = lol.melee ? 4 : 1;
      else if (FRONT_TRAIT.test(traitText)) row = 4;
      else if (BACK_TRAIT.test(traitText) || items.length) row = 1;
      else row = 4;
      rows[Math.min(4, Math.max(1, row))].push({ u, tank: defensive >= 2 || (lol && lol.tank && !items.length), carry: items.length && defensive < 2, cost: (ctx.champions[u.id] || {}).cost || 0 });
    }
    // A row holds seven: spill extra front-liners back a row and extra back-liners forward.
    for (const [from, to] of [[4, 3], [1, 2], [3, 2], [2, 3]]) while (rows[from].length > 7) rows[to].push(rows[from].pop());
    const frontCols = [4, 3, 5, 2, 6, 1, 7]; // toughest in the middle
    const backCols = [7, 6, 5, 4, 3, 2, 1]; // main carry in the corner
    for (const y of [4, 3]) rows[y].sort((a, b) => Number(b.tank) - Number(a.tank) || b.cost - a.cost).forEach((e, i) => { e.u.x = frontCols[i]; e.u.y = y; });
    for (const y of [1, 2]) rows[y].sort((a, b) => (a.u.priority || 9) - (b.u.priority || 9) || Number(b.carry) - Number(a.carry) || b.cost - a.cost).forEach((e, i) => { e.u.x = backCols[i]; e.u.y = y; });
  }
  async function suggestPositions(decks, champions, items) {
    const boards = decks.flatMap((d) => [d, d.early, d.middle].filter(Boolean));
    const todo = boards.filter((b) => b.units.length && !b.units.some((u) => u.x != null));
    if (!todo.length) return;
    const seen = {};
    for (const b of boards) for (const u of b.units) if (u.x != null && u.y != null) (seen[u.id] = seen[u.id] || []).push(u.y);
    const lol = {};
    const league = await dd.bundle().catch(() => null);
    for (const c of (league && league.champions) || []) lol[norm(c.name)] = { melee: ((c.stats && c.stats.attackrange) || 0) <= 250, tank: (c.tags || [])[0] === 'Tank' };
    for (const b of todo) {
      placeBoard(b.units, { seen, lol, champions, items });
      b.suggested = true;
    }
  }

  // Everything the TFT tab draws.
  async function bundle() {
    const st = await statics();
    const [decksRaw, combos, augs, traitsOf] = await Promise.all([
      opgg.cached('tft_list_meta_decks', {}).catch(() => null),
      opgg.cached('tft_list_item_combinations', { lang: 'en_US' }).catch(() => null),
      opgg.cached('tft_list_augments', { lang: 'en_US' }).catch(() => null),
      planner(st.champions).catch(() => null),
    ]);
    const champions = {};
    for (const c of Object.values(st.champions)) champions[c.id] = { ...c, traits: (traitsOf && traitsOf[c.id]) || [] };
    const traits = { ...st.traits };
    for (const list of Object.values(traitsOf || {})) for (const t of list) if (!traits[t.id]) traits[t.id] = { id: t.id, name: t.name, icon: '' };

    // Items: OP.GG's list has the category, description and recipe; Data Dragon has the picture.
    const items = {};
    const rows = (combos && combos.data) || [];
    const byName = new Map(rows.map((r) => [norm(r.name), r.apiName]));
    for (const r of rows) {
      const pic = st.items[r.apiName];
      items[r.apiName] = {
        id: r.apiName,
        name: r.name,
        icon: pic ? pic.icon : '',
        category: r.category || 'other',
        desc: String(r.desc || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim(),
        recipe: (r.composition || []).map((n) => byName.get(norm(n))).filter(Boolean),
        traits: r.associatedTraits || [],
      };
    }
    for (const x of Object.values(st.items)) if (!items[x.id] && !rows.length) items[x.id] = { ...x, category: 'other', desc: '', recipe: [], traits: [] };
    const components = Object.values(items).filter((x) => x.category === 'component').map((x) => x.id);

    const head = (augs && augs.headers) || [];
    const col = (n) => head.indexOf(n);
    const augments = ((augs && augs.rows) || []).map((r) => ({ id: r[col('apiName')], name: r[col('name')], desc: String(r[col('desc')] || '').replace(/<[^>]+>/g, ''), tier: r[col('tier')] || '', icon: r[col('imageUrl')] || '' })).filter((a) => a.name);

    const decks = ((decksRaw && decksRaw.data) || []).map(deck).filter((d) => d.units.length);
    for (const d of decks) {
      // OP.GG leaves the roll level out for some comps. Work it out from the board: three-star
      // champions mean a slow roll at the level where their cost shows up most; otherwise it is
      // a level 8 comp, or level 9 when the board has nine champions.
      if (!d.rollLevel) {
        const three = d.units.filter((u) => u.stars >= 3).map((u) => (champions[u.id] ? champions[u.id].cost : 0)).filter(Boolean);
        if (three.length) {
          const top = Math.max(...three);
          d.rollLevel = top <= 1 ? 5 : top === 2 ? 6 : top === 3 ? 7 : 8;
          d.style = top <= 3 ? 'slow' : 'fast8';
        } else {
          d.rollLevel = 8;
          d.style = 'fast8';
        }
        d.rollGuess = true;
      }
    }
    await suggestPositions(decks, champions, items).catch(() => {});
    const meta = (decksRaw && decksRaw.metadata) || {};
    return {
      version: st.version,
      set: (combos && combos.set) || null,
      setVersion: (combos && combos.version) || '',
      updated: meta.gameStatDateTime || null,
      games: meta.gameStatCounts || 0,
      champions, traits, items, components, augments, decks,
      ready: !!decks.length,
    };
  }

  // The item sets players run on a champion: most played first, with how they place.
  async function unit(id) {
    const r = await opgg.cached('tft_get_champion_item_build', { champion_id: id }).catch(() => null);
    const rows = ((r && r.data) || []).filter((x) => Array.isArray(x.itemNames) && x.itemCount > 0);
    if (!rows.length) return { id, sets: [], items: [], ready: false };
    const total = rows[0].totalChampionCount || rows.reduce((s, x) => s + x.itemCount, 0);
    const sets = rows.sort((a, b) => b.itemCount - a.itemCount).slice(0, 8).map((x) => ({ items: x.itemNames, games: x.itemCount, share: total ? x.itemCount / total : null, avgPlacement: num(x.avgPlacement), top4Rate: num(x.top4Rate), winRate: num(x.winRate) }));
    // Single items, from every set they appear in.
    const agg = new Map();
    for (const x of rows) {
      for (const it of new Set(x.itemNames)) {
        const a = agg.get(it) || { id: it, games: 0, place: 0, top4: 0 };
        a.games += x.itemCount;
        a.place += (x.avgPlacement || 4.5) * x.itemCount;
        a.top4 += (x.top4Rate || 0) * x.itemCount;
        agg.set(it, a);
      }
    }
    const items = [...agg.values()].sort((a, b) => b.games - a.games).slice(0, 10).map((a) => ({ id: a.id, games: a.games, avgPlacement: a.place / a.games, top4Rate: a.top4 / a.games }));
    return { id, sets, items, games: total, ready: true };
  }

  // Who uses an item best (most played holders with their results).
  async function holders(itemId) {
    const r = await opgg.cached('tft_list_champions_for_item', { item_id: itemId }).catch(() => null);
    const rows = Array.isArray(r) ? r : (r && r.data) || [];
    return rows.filter((x) => x.totalCount > 0).sort((a, b) => b.totalCount - a.totalCount).slice(0, 10).map((x) => ({ id: x.characterId, games: x.totalCount, avgPlacement: num(x.avgPlacement), top4Rate: num(x.top4Rate), winRate: num(x.winRate) }));
  }

  // Your rank and recent games, from the League client.
  async function you() {
    if (!lcu || !lcu.connected) return { connected: false };
    const [ranked, me] = await Promise.all([lcu.get('/lol-ranked/v1/current-ranked-stats').catch(() => null), lcu.get('/lol-summoner/v1/current-summoner').catch(() => null)]);
    const q = ranked && ranked.queueMap && ranked.queueMap.RANKED_TFT;
    const rank = q && q.tier && q.tier !== 'NONE' && q.tier !== '' ? { tier: q.tier, division: q.division, lp: q.leaguePoints, wins: q.wins, losses: q.losses } : null;
    let games = [];
    if (me && me.puuid) {
      const h = await lcu.get(`/lol-match-history/v1/products/tft/${encodeURIComponent(me.puuid)}/matches?begin=0&count=20`).catch(() => null);
      const list = (h && (h.games || h.matches)) || (Array.isArray(h) ? h : []);
      games = list.map((g) => {
        const j = g.json || g.info || g;
        const p = (j.participants || []).find((x) => x.puuid === me.puuid);
        if (!p) return null;
        return {
          at: j.game_datetime || j.gameCreation || 0,
          queue: j.queue_id || j.queueId || 0,
          placement: p.placement,
          level: p.level,
          units: (p.units || []).map((u) => ({ id: u.character_id, stars: u.tier, items: u.itemNames || [] })),
          traits: (p.traits || []).filter((t) => (t.style || t.tier_current) > 0).map((t) => ({ id: t.name, style: t.style || t.tier_current, units: t.num_units })),
        };
      }).filter((g) => g && g.placement);
    }
    return { connected: true, rank, games };
  }

  return {
    bundle, unit, holders, you,
    clear() { mem.clear(); plannerCache = null; },
  };
}

module.exports = { createTFT };
