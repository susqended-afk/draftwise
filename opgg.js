// Current-patch champion data from OP.GG's public data service (mcp-api.op.gg, the MCP server
// OP.GG offers for apps and AI tools). No Riot key needed. From millions of ranked games:
//  - laneMeta(role): every champion's win, pick and ban rate and tier in a lane,
//  - analysis(champ, role, tier): the build players win with (core items, boots, later item
//    options), runes, skill order, best and worst matchups,
//  - guide(champ, opponent, role): the same for one lane matchup (what wins *against that
//    champion*), plus the champion's results against every opponent in the lane, a lane tip, who
//    has lane advantage, and the recommended play style.
// Answers are cached on disk for a few hours, so each matchup is only fetched once.
//
// Plain Node (fetch), no Electron.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ENDPOINT = 'https://mcp-api.op.gg/mcp';
const TTL = 6 * 60 * 60 * 1000;
const ROLE = { top: 'top', jungle: 'jungle', middle: 'mid', bottom: 'adc', utility: 'support' };
// No 'all': OP.GG answers a request without a rank with its Emerald+ numbers, so 'All ranks' was
// Emerald+ under another name.
const TIERS = { gold_plus: 'Gold+', platinum_plus: 'Platinum+', emerald_plus: 'Emerald+', diamond_plus: 'Diamond+', master_plus: 'Master+' };

// ---- OP.GG's compact answer format ----
// "class Name: a,b\n...\n\nName(1,"x",[Other(2)])": constructors whose arguments map to the
// fields named in the class lines.
function parseCompact(text) {
  const classes = {};
  const lines = text.split('\n');
  let i = 0;
  for (; i < lines.length && lines[i].startsWith('class '); i++) {
    const m = lines[i].match(/^class (\w+): (.*)$/);
    if (m) classes[m[1]] = m[2].split(',').map((s) => s.trim());
  }
  const src = lines.slice(i).join('\n').trim();
  let p = 0;
  const ws = () => { while (/\s/.test(src[p])) p++; };
  function value() {
    ws();
    const c = src[p];
    if (c === '"') {
      let s = '';
      p++;
      while (src[p] !== '"') {
        if (src[p] === '\\') { s += JSON.parse(`"${src[p]}${src[p + 1]}"`); p += 2; } else s += src[p++];
      }
      p++;
      return s;
    }
    if (c === '[') {
      p++;
      const out = [];
      ws();
      if (src[p] === ']') { p++; return out; }
      for (;;) {
        out.push(value());
        ws();
        if (src[p] === ',') { p++; continue; }
        if (src[p] === ']') { p++; return out; }
        throw new Error('bad list');
      }
    }
    const word = src.slice(p).match(/^[-\w.+]+/)[0];
    p += word.length;
    if (src[p] === '(') {
      p++;
      const args = [];
      ws();
      if (src[p] === ')') p++;
      else {
        for (;;) {
          args.push(value());
          ws();
          if (src[p] === ',') { p++; continue; }
          if (src[p] === ')') { p++; break; }
          throw new Error('bad call');
        }
      }
      const fields = classes[word];
      if (!fields) return args;
      return Object.fromEntries(fields.map((f, k) => [f, args[k]]));
    }
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null' || word === 'None') return null;
    const n = Number(word);
    return Number.isNaN(n) ? word : n;
  }
  return value();
}

function parseAnswer(text) {
  const t = String(text || '').trim();
  if (t.startsWith('{') || t.startsWith('[')) return JSON.parse(t);
  return parseCompact(t);
}

// OP.GG names champions by display name in UPPER_SNAKE_CASE: Lee Sin -> LEE_SIN, Kai'Sa -> KAISA,
// Nunu & Willump -> NUNU_WILLUMP, Dr. Mundo -> DR_MUNDO.
const opName = (name) => String(name).replace(/[.'\u2019]/g, '').replace(/&/g, ' ').trim().split(/\s+/).join('_').toUpperCase();

class OPGG {
  // nameOf: champion id ("LeeSin") -> display name ("Lee Sin").
  constructor(dir, nameOf = (id) => id) {
    this.dir = dir;
    this.nameOf = nameOf;
    this.session = null;
    this.memory = new Map();
    this.inflight = new Map();
    this.since = 0; // answers saved before this moment are ignored (see clear)
  }

  // A new patch: everything fetched before now describes the old one.
  clear() {
    this.memory.clear();
    this.since = Date.now();
  }

  async post(body) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(this.session ? { 'Mcp-Session-Id': this.session } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.session = sid;
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`OP.GG returned ${res.status}`);
      err.status = res.status;
      throw err;
    }
    // Either plain JSON or a server-sent event stream with one JSON message.
    const json = text.trim().startsWith('{') ? text : (text.match(/^data: (.*)$/m) || [])[1];
    return json ? JSON.parse(json) : null;
  }

  async connect() {
    this.session = null;
    await this.post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'draftwise', version: '1' } } });
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => {});
  }

  async callTool(name, args) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (!this.session) await this.connect();
        const r = await this.post({ jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name, arguments: args } });
        if (r?.error) throw new Error(r.error.message || 'OP.GG error');
        const text = r?.result?.content?.[0]?.text;
        if (r?.result?.isError) throw new Error(String(text || 'OP.GG error').slice(0, 200));
        return parseAnswer(text);
      } catch (err) {
        this.session = null; // sessions expire; reconnect once
        if (attempt) throw err;
      }
    }
    return null;
  }

  // Cached call: memory, then disk (if fresh), then OP.GG. Concurrent identical calls share one request.
  async cached(name, args) {
    const key = crypto.createHash('sha1').update(name + JSON.stringify(args)).digest('hex').slice(0, 20);
    const mem = this.memory.get(key);
    if (mem && Date.now() - mem.at < TTL && mem.at >= this.since) return mem.value;
    const file = path.join(this.dir, `${key}.json`);
    try {
      const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Date.now() - disk.at < TTL && disk.at >= this.since) {
        this.memory.set(key, disk);
        return disk.value;
      }
    } catch {}
    if (this.inflight.has(key)) return this.inflight.get(key);
    const p = this.callTool(name, args).then((value) => {
      const entry = { at: Date.now(), value };
      this.memory.set(key, entry);
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFile(file, JSON.stringify(entry), () => {});
      return value;
    }).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  // Every champion in a lane: { name -> { winRate, pickRate, banRate, tier (1 best..5), play } }.
  async laneMeta(role) {
    const pos = ROLE[role];
    if (!pos) return {};
    const r = await this.cached('lol_list_lane_meta_champions', { lang: 'en_US', position: pos, desired_output_fields: [`data.positions.${pos}[].{ban_rate,champion,is_rip,kda,pick_rate,play,rank,role_rate,tier,win_rate}`] });
    const rows = r?.data?.positions?.[pos] || [];
    return Object.fromEntries(rows.map((x) => [x.champion, { winRate: x.win_rate, pickRate: x.pick_rate, banRate: x.ban_rate, tier: x.tier, rank: x.rank, play: x.play, roleRate: x.role_rate, rip: x.is_rip }]));
  }

  // The winning build for a champion in a role, at a rank range.
  async analysis(champId, role, tier = 'emerald_plus') {
    const pos = ROLE[role];
    if (!pos) return null;
    const fields = [
      'data.summary.average_stats.{ban_rate,kda,pick_rate,play,rank,tier,win_rate}',
      'data.core_items.{ids[],ids_names[],pick_rate,play,win}',
      'data.boots.{ids[],ids_names[],pick_rate,play,win}',
      'data.starter_items.{ids[],ids_names[],pick_rate,play,win}',
      'data.fourth_items[].{ids[],ids_names[],pick_rate,play,win}',
      'data.fifth_items[].{ids[],ids_names[],pick_rate,play,win}',
      'data.sixth_items[].{ids[],ids_names[],pick_rate,play,win}',
      'data.skills.{order[],pick_rate,play,win}',
      'data.skill_masteries.{ids[],pick_rate,play,win}',
      'data.runes.{id,pick_rate,play,primary_page_id,primary_page_name,primary_rune_ids[],primary_rune_names[],secondary_page_id,secondary_page_name,secondary_rune_ids[],secondary_rune_names[],stat_mod_ids[],stat_mod_names[],win}',
      'data.strong_counters[].{champion_id,champion_name,counter_win_rate,my_win_rate,play,win,win_rate}',
      'data.weak_counters[].{champion_id,champion_name,counter_win_rate,my_win_rate,play,win,win_rate}',
    ];
    const args = { game_mode: 'ranked', champion: opName(this.nameOf(champId)), position: pos, desired_output_fields: fields };
    if (tier && tier !== 'all') args.tier = tier;
    const r = await this.cached('lol_get_champion_analysis', args);
    return r?.data || null;
  }

  // A champion's numbers in one lane at a rank range: { play, winRate, pickRate, banRate, tier, rank, roleRate }.
  // OP.GG lists every position the champion is played in, its main one first: the one asked for is
  // picked by name (taking the first one gave Sion's top numbers in the jungle list). The win rate is
  // worked out from the exact games and wins, because OP.GG's own figure is rounded to a whole percent.
  async positionStats(champId, role, tier) {
    const pos = ROLE[role];
    if (!pos) return null;
    const args = { game_mode: 'ranked', champion: opName(this.nameOf(champId)), position: pos, desired_output_fields: ['data.summary.positions[].name', 'data.summary.positions[].stats.{ban_rate,kda,pick_rate,play,role_rate,win_rate}', 'data.summary.positions[].stats.tier_data.{rank,tier}', 'data.summary.positions[].roles[].stats.{play,role_rate,win,win_rate}'] };
    if (tier && tier !== 'all') args.tier = tier;
    const r = await this.cached('lol_get_champion_analysis', args);
    const p = (r?.data?.summary?.positions || []).find((x) => String(x.name || '').toLowerCase() === pos) || null;
    if (!p || !p.stats) return null;
    const play = (p.roles || []).reduce((n, x) => n + (x.stats?.play || 0), 0);
    const win = (p.roles || []).reduce((n, x) => n + (x.stats?.win || 0), 0);
    return { play: play || p.stats.play, winRate: play ? win / play : p.stats.win_rate, pickRate: p.stats.pick_rate, banRate: p.stats.ban_rate, roleRate: p.stats.role_rate, tier: p.stats.tier_data?.tier ?? 5, rank: p.stats.tier_data?.rank ?? null };
  }

  // A player's ranked season from their public OP.GG profile: { solo: { wins, losses, tier, division, lp },
  // flex: {...}, champs: { championKey: { games, wins } } }.
  async profile(gameName, tagLine, region) {
    if (!gameName || !tagLine || !region) return null;
    const r = await this.cached('lol_get_summoner_profile', { game_name: gameName, tag_line: tagLine, region: String(region).toUpperCase(), lang: 'en_US', desired_output_fields: ['data.summoner.league_stats[].{game_type,lose,win}', 'data.summoner.league_stats[].tier_info.{division,lp,tier}', 'data.summoner.ranked_most_champions.my_champion_stats[].{champion_name,id,lose,play,win}', 'data.summoner.most_champions.champion_stats[].{champion_name,id,lose,play,win}'] });
    const s = r?.data?.summoner;
    if (!s) return null;
    const league = (type) => {
      const x = (s.league_stats || []).find((l) => l.game_type === type);
      return x && x.win != null ? { wins: x.win, losses: x.lose || 0, tier: x.tier_info?.tier || null, division: x.tier_info?.division || null, lp: x.tier_info?.lp ?? null } : null;
    };
    const champs = {};
    for (const c of [...(s.most_champions?.champion_stats || []), ...(s.ranked_most_champions?.my_champion_stats || [])]) {
      if (!champs[c.id] || c.play > champs[c.id].games) champs[c.id] = { games: c.play || 0, wins: c.win || 0 };
    }
    return { solo: league('SOLORANKED'), flex: league('FLEXRANKED'), champs };
  }

  // Teammates that win most with champId: { championId, games, winRate, tier }.
  async synergy(champId, role, allyRole) {
    const pos = ROLE[role];
    const ally = ROLE[allyRole];
    if (!pos || !ally) return [];
    const r = await this.cached('lol_get_champion_synergies', { champion: opName(this.nameOf(champId)), my_position: pos, synergy_position: ally, lang: 'en_US', desired_output_fields: ['data.synergies[].{champion_id,champion_name,play,position,score,score_rank,synergy_champion_id,synergy_champion_name,synergy_position,win,win_rate}', 'data.synergies[].synergy_tier_data.{rank,rank_prev,rank_prev_patch,tier}'] });
    return (r?.data?.synergies || []).map((s) => ({ championId: s.synergy_champion_id, games: s.play, winRate: s.play ? s.win / s.play : s.win_rate, tier: s.synergy_tier_data?.tier ?? null }));
  }

  // One lane matchup: what wins for champId against oppId, and champId's results against everyone.
  async guide(champId, oppId, role) {
    const pos = ROLE[role];
    if (!pos || !champId || !oppId) return null;
    const r = await this.cached('lol_get_lane_matchup_guide', { lang: 'en_US', position: pos, my_champion: opName(this.nameOf(champId)), opponent_champion: opName(this.nameOf(oppId)) });
    return r?.data ? r : null;
  }
}

module.exports = { OPGG, parseCompact, opName, ROLE, TIERS };

// ---- Builds in the shape the in-game advisor uses ----
// { source, vs, games, winRate, core: [ids], coreGames, coreWin, boots: [{ id, pick, win }],
//   slots: { 1..6: [{ id, pick, win }] }, skills: { order, games, winRate }, runes }

// What this patch's items need to read OP.GG's builds right (set from Riot's item.json):
//  - OP.GG lists items in the form players end the game with. Some can't be bought: Fimbulwinter,
//    Seraph's Embrace, Muramana and Diadem of Songs are what Winter's Approach, Archangel's Staff,
//    Manamune and Whispering Circlet turn into. Builds show the item you buy (Riot's specialRecipe).
//  - OP.GG's starting items leave out the support item (everyone in the role starts with it), so
//    supports get it added (the Summoner's Rift lane item that pays gold and builds from nothing).
const ITEMS = { transform: {}, gold: {}, supportStart: null };
function setItemData(itemJson) {
  const d = (itemJson && itemJson.data) || {};
  const transform = {};
  const gold = {};
  let supportStart = null;
  for (const [id, it] of Object.entries(d)) {
    gold[id] = it.gold?.total || 0;
    if (it.specialRecipe && !it.gold?.purchasable && d[it.specialRecipe]?.gold?.purchasable) transform[id] = Number(it.specialRecipe);
    const t = it.tags || [];
    if (it.maps?.['11'] && Number(id) <= 99999 && it.gold?.purchasable && t.includes('GoldPer') && t.includes('Lane') && !(it.from || []).length) supportStart = Number(id);
  }
  ITEMS.transform = transform;
  ITEMS.gold = gold;
  ITEMS.supportStart = supportStart;
}
const buyable = (id) => ITEMS.transform[id] || Number(id);
const fixIds = (ids) => [...new Set((ids || []).map(buyable))];
const option = (x) => ({ id: buyable(x.ids[0]), pick: x.pick_rate || 0, win: x.play ? x.win / x.play : 0, games: x.play || 0 });

// Supports start with the support item; when OP.GG's start doesn't list it, it goes first and
// potions are dropped until the start fits the 500 starting gold.
function withSupportItem(starter, role) {
  const sup = ITEMS.supportStart;
  if (role !== 'utility' || !sup || !starter || (starter.ids || []).some((id) => id === sup || ITEMS.transform[id] === sup)) return starter;
  const ids = [sup, ...(starter.ids || [])];
  const cost = () => ids.reduce((n, id) => n + (ITEMS.gold[id] || 0), 0);
  while (cost() > 500 && ids.length > 1) ids.pop();
  return { ...starter, ids, ids_names: undefined, addedSupportItem: true };
}

// The core build that wins most, not just the most popular one. Each common variant's win rate is
// pulled toward the most popular build's by 800 games' worth, so a build only wins out on clear
// evidence, not a lucky few hundred games.
function bestCore(variants) {
  const list = (variants || []).filter((v) => v.ids?.length >= 2 && v.play >= 150 && (v.pick_rate || 0) >= 0.03);
  if (!list.length) return (variants || [])[0] || null;
  const top = list.reduce((a, b) => (b.play > a.play ? b : a));
  const base = top.win / top.play;
  const score = (v) => (v.win + 800 * base) / (v.play + 800);
  return list.reduce((a, b) => (score(b) > score(a) ? b : a));
}

// Jungle pets (the jungle starting item decides which pet you raise). 1105-1107 are the same pets
// under second ids.
const PETS = { 1101: 'Scorchclaw Pup', 1102: 'Gustwalker Hatchling', 1103: 'Mosstomper Seedling', 1105: 'Mosstomper Seedling', 1106: 'Gustwalker Hatchling', 1107: 'Scorchclaw Pup' };
const PET_ID = { 'Scorchclaw Pup': 1101, 'Gustwalker Hatchling': 1102, 'Mosstomper Seedling': 1103 };

// The starting items that win most. Junglers: the pet most players raise, unless another pet is
// common too (25%+ of games, 200+ games) and wins more after pulling it toward the average by 1,000
// games; then the most played start with that pet.
// Laners: the most played start (see the note at the end of bestStart).
const mostPlayed = (variants) => (variants || []).reduce((a, b) => (!a || (b.play || 0) > (a.play || 0) ? b : a), null);

function bestStart(variants) {
  const all = (variants || []).filter((v) => v.ids?.length);
  if (!all.length) return { starter: null, pet: null, pets: [] };
  const by = new Map();
  for (const v of all) {
    const petId = (v.ids || []).find((id) => PETS[id]);
    if (!petId) continue;
    const name = PETS[petId];
    const s = by.get(name) || { id: PET_ID[name], name, games: 0, wins: 0 };
    s.games += v.play;
    s.wins += v.win;
    by.set(name, s);
  }
  if (by.size) {
    const total = [...by.values()].reduce((n, s) => n + s.games, 0);
    const avg = [...by.values()].reduce((n, s) => n + s.wins, 0) / (total || 1);
    const pets = [...by.values()].map((s) => ({ ...s, pick: total ? s.games / total : 0, winRate: s.games ? s.wins / s.games : 0, score: (s.wins + 1000 * avg) / (s.games + 1000) })).sort((a, b) => b.games - a.games);
    const pet = pets.filter((p) => p === pets[0] || (p.pick >= 0.25 && p.games >= 200)).reduce((a, b) => (b.score > a.score ? b : a));
    const starter = all.filter((v) => v.ids.some((id) => PETS[id] === pet.name)).reduce((a, b) => (b.play > a.play ? b : a));
    return { starter, pet: pet.id, pets };
  }
  // Laners: the most played start. Picking the start with the better win rate instead switched as
  // often as pure chance would (58 vs 56 expected over 903 matchups, patch 16.24): e.g. Doran's
  // Ring on 333 games over Doran's Bow on 5,473 for Twitch, on a 0.3-point difference.
  return { starter: all.reduce((a, b) => (b.play > a.play ? b : a)), pet: null, pets: [] };
}

// Build paths. Players agree on their first two items and branch after that, so one exact
// three-item order covers few of them (a median of 17% of a champion's players on patch 16.24,
// under 5% for some): Kayn's most played exact core was 9% of Kayn players, and a Shadow Assassin
// build, though about as many players take the Rhaast path. Paths group the exact cores by their
// first two items (in any order); each path's full core is its most played exact core, and its
// games, win rate and share count every player on the path.
// variants: OP.GG core_items entries { ids, play, win }. Returns [{ core, games, win, share }],
// most played path first.
function corePaths(variants) {
  const vs = (variants || []).filter((v) => v.ids?.length >= 2 && v.play);
  if (!vs.length) return [];
  const total = vs.reduce((n, v) => n + v.play, 0);
  const groups = new Map();
  for (const v of vs) {
    const key = v.ids.slice(0, 2).map(Number).sort((a, b) => a - b).join(',');
    const g = groups.get(key) || { variants: [], play: 0, win: 0 };
    g.variants.push(v);
    g.play += v.play;
    g.win += v.win || 0;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.play - a.play).map((g) => {
    const top = g.variants.reduce((a, b) => (b.play > a.play ? b : a));
    return { core: top.ids.map(Number), games: g.play, win: g.play ? g.win / g.play : null, share: g.play / total };
  });
}
// Exact cores from several sources (e.g. one champion's guides against several opponents), added up.
function mergeVariants(lists) {
  const by = new Map();
  for (const v of lists.flat()) {
    if (!v || !v.ids?.length) continue;
    const ids = v.ids.map(Number);
    const k = ids.join(',');
    const m = by.get(k) || { ids, play: 0, win: 0 };
    m.play += v.play || 0;
    m.win += v.win || 0;
    by.set(k, m);
  }
  return [...by.values()];
}

// OP.GG answers some fields with one entry and others with a list of them, most popular first.
const first = (x) => (Array.isArray(x) ? x[0] || null : x || null);
const list = (x) => (Array.isArray(x) ? x : x ? [x] : []);

// role: our role name ('utility' for support), so a support's start includes the support item.
function buildFromGuide(g, tierLabel = 'Emerald+', role = '') {
  const d = g?.data;
  if (!d) return null;
  // The core is the most played build path (corePaths): players' first two items, then the third most
  // of them build. The other paths come along in paths, for the in-game advisor to follow yours.
  const variants = list(d.core_items).filter((v) => v.ids?.length >= 2).map((v) => ({ ...v, ids: fixIds(v.ids) }));
  const paths = corePaths(variants);
  const core = paths.length ? { ids: paths[0].core, play: paths[0].games, win: paths[0].win * paths[0].games, pick_rate: paths[0].share } : mostPlayed(variants);
  const winning = bestCore(variants);
  const popular = core;
  const slots = {};
  for (const s of d.single_items || []) slots[s.depth] = (s.items || []).filter((x) => x.ids?.length === 1).map(option);
  const opp = d.counters?.find((c) => String(c.champion_name).toLowerCase() === String(g.opponent_champion).toLowerCase());
  return {
    source: tierLabel, // shown as e.g. "Emerald+ players"
    vs: g.opponent_champion,
    games: opp ? opp.play : 0,
    winRate: opp && opp.play ? opp.win / opp.play : null,
    core: core ? core.ids : [],
    coreGames: core ? core.play : 0,
    coreWin: core && core.play ? core.win / core.play : null,
    boots: list(d.boots).filter((x) => x.ids?.length).map(option),
    slots,
    skills: first(d.skills)?.order ? { order: first(d.skills).order.join(''), games: first(d.skills).play, winRate: first(d.skills).play ? first(d.skills).win / first(d.skills).play : 0 } : null,
    runes: first(d.runes),
    ...(({ starter, pet, pets }) => ({ starter: withSupportItem(starter, role), pet, pets }))(bestStart(list(d.starter_items))),
    spells: first(d.summoner_spells),
    gameLengths: d.game_lengths || [],
    corePick: core ? core.pick_rate || 0 : 0,
    paths,
    variants,
    winCore: winning && core && winning.ids.join() !== core.ids.join() && winning.play ? { ids: winning.ids, games: winning.play, win: winning.win / winning.play } : null,
    popularCore: null,
    tip: d.opponent_champion_tip || '',
    laneAdvantage: d.lane_advantage_champion || '',
    playStyle: d.recommended_play_style || '',
  };
}

function buildFromAnalysis(a, tierLabel = 'Emerald+', role = '') {
  if (!a) return null;
  const rawCore = Array.isArray(a.core_items) ? mostPlayed(a.core_items.filter((v) => v.ids?.length >= 2)) : a.core_items;
  const core = rawCore ? { ...rawCore, ids: fixIds(rawCore.ids) } : null;
  const skills = first(a.skills);
  const boots = list(a.boots);
  const slots = {};
  (core?.ids || []).forEach((id, i) => (slots[i + 1] = [{ id, pick: core.pick_rate || 0, win: core.play ? core.win / core.play : 0, games: core.play || 0 }]));
  ['fourth_items', 'fifth_items', 'sixth_items'].forEach((k, i) => (slots[i + 4] = (a[k] || []).map(option)));
  const avg = a.summary?.average_stats;
  return {
    source: tierLabel, // shown as e.g. "Emerald+ players"
    vs: null,
    games: avg?.play || 0,
    winRate: avg?.win_rate ?? null,
    core: core?.ids || [],
    coreGames: core?.play || 0,
    coreWin: core?.play ? core.win / core.play : null,
    corePick: core?.pick_rate || 0,
    boots: boots.filter((x) => x.ids?.length).map(option),
    slots,
    skills: skills?.order ? { order: skills.order.join(''), games: skills.play, winRate: skills.play ? skills.win / skills.play : 0 } : null,
    runes: first(a.runes),
    ...(({ starter, pet, pets }) => ({ starter: withSupportItem(starter, role), pet, pets }))(bestStart(list(a.starter_items))),
  };
}

module.exports.setItemData = setItemData;
module.exports.corePaths = corePaths;
module.exports.mergeVariants = mergeVariants;
module.exports.fixIds = fixIds;
module.exports.buildFromGuide = buildFromGuide;
module.exports.bestCore = bestCore;
module.exports.bestStart = bestStart;
module.exports.PETS = PETS;
module.exports.buildFromAnalysis = buildFromAnalysis;
module.exports.first = first;
module.exports.list = list;
