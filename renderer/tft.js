// The TFT tab: meta comps, a comp planner, item recipes, champion item sets, augments and your
// recent games. Uses the helpers from app.js (api, $, $$, esc). Nothing here reads the game: the
// planner works from what you click in.
let tftData = null;
let tftLoadedAt = 0;
let tftLoading = false;
let tftTab = 'comps';
let tftOpenDeck = null;
let tftStage = 'final';
let tftSel = { kind: null, id: null, data: null }; // the champion or item whose details are open
let tftAugTier = 'all';
let tftAugQuery = '';
let tftYou = null;
let tftPlanResult = null;
let tftState = { inGame: false, queue: false, preview: false, phase: 'None' };
const tftHave = (() => {
  try { return { units: [], components: [], ...JSON.parse(localStorage.getItem('dw_tft_have') || '{}') }; } catch { return { units: [], components: [] }; }
})();
const saveHave = () => localStorage.setItem('dw_tft_have', JSON.stringify(tftHave));

const tPct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);
const tPlace = (x) => (x == null ? '–' : x.toFixed(2));
const tAgo = (iso) => {
  const ms = Date.now() - new Date(iso).getTime();
  if (!iso || Number.isNaN(ms)) return '';
  const h = Math.round(ms / 3600000);
  return h < 1 ? 'updated in the last hour' : h < 48 ? `updated ${h}h ago` : `updated ${Math.round(h / 24)} days ago`;
};
const champ = (id) => (tftData.champions[id] || { id, name: String(id).replace(/^DA_|\d+$/g, ''), cost: 0, icon: '', traits: [] });
const item = (id) => (tftData.items[id] || { id, name: String(id).replace(/^DA_/, ''), icon: '', recipe: [], category: 'other', desc: '' });
const trait = (id) => (tftData.traits[id] || { id, name: String(id).replace(/^DA_|\d+$/g, ''), icon: '' });
const STYLE = ['', 'bronze', 'silver', 'gold', 'prism', 'prism'];

function unitHtml(id, { stars = 0, items = [], size = '', on = false, dim = false, attr = '' } = {}) {
  const c = champ(id);
  const pic = c.icon ? `<img src="${esc(c.icon)}" alt="" loading="lazy" />` : '';
  return `<span class="t-unit cost-${c.cost || 0} ${size} ${on ? 'on' : ''} ${dim ? 'dim' : ''}" title="${esc(c.name)}" ${attr}>
    <span class="t-face">${pic}<i>${esc(c.name.slice(0, 2))}</i></span>
    ${stars > 1 ? `<span class="t-stars s${stars}">${'★'.repeat(stars)}</span>` : ''}
    ${items.length ? `<span class="t-items">${items.map((it) => itemHtml(it, 'xs')).join('')}</span>` : ''}
  </span>`;
}
function itemHtml(id, size = '', attr = '') {
  const it = item(id);
  return `<span class="t-item ${size} cat-${esc(it.category)}" title="${esc(it.name)}" ${attr}>${it.icon ? `<img src="${esc(it.icon)}" alt="" loading="lazy" />` : ''}<i>${esc(it.name.split(' ').map((w) => w[0]).join('').slice(0, 3))}</i></span>`;
}
const traitHtml = (t) => `<span class="t-trait ${STYLE[t.style] || ''}">${trait(t.id).icon ? `<img src="${esc(trait(t.id).icon)}" alt="" />` : ''}<b>${t.units}</b> ${esc(trait(t.id).name)}</span>`;

async function loadTft(force) {
  if (tftLoading) return;
  if (!force && tftData && tftData.ready && Date.now() - tftLoadedAt < 30 * 60 * 1000) return;
  tftLoading = true;
  if (!tftData) drawTft();
  try {
    tftData = await api.tftBundle();
    if (tftData.state) tftState = tftData.state;
    tftLoadedAt = Date.now();
    tftHave.units = tftHave.units.filter((id) => tftData.champions[id]);
    tftHave.components = tftHave.components.filter((id) => tftData.items[id]);
  } catch (err) {
    tftData = tftData || { ready: false, error: String(err), decks: [], champions: {}, traits: {}, items: {}, components: [], augments: [] };
  }
  tftLoading = false;
  drawTft();
}
function renderTft() {
  drawTft();
  loadTft();
}

const TABS = [['comps', 'Comps'], ['planner', 'Planner'], ['items', 'Items'], ['units', 'Champions'], ['augments', 'Augments'], ['guide', 'How to play'], ['you', 'Your games']];
function drawTft() {
  const body = $('#tftBody');
  if (!body) return;
  if (!tftData) {
    body.innerHTML = `<div class="page-head"><div><h2>Teamfight Tactics</h2><div class="sub">Loading the current set…</div></div></div><div class="t-skel"></div><div class="t-skel"></div><div class="t-skel"></div>`;
    return;
  }
  const d = tftData;
  const meta = [d.set ? `Set ${d.set}` : '', d.setVersion ? `patch ${d.setVersion}` : '', d.games ? `${(d.games / 1e6).toFixed(1)}M games` : '', tAgo(d.updated)].filter(Boolean).join(' · ');
  const pinned = d.decks.find((x) => x.id === d.pin);
  const head = `<div class="page-head t-head"><div><h2>Teamfight Tactics</h2><div class="sub">${esc(meta || 'What players are winning with right now')}</div></div>
    <div class="seg" id="tftTabs">${TABS.map(([k, n]) => `<button class="seg-btn ${tftTab === k ? 'active' : ''}" data-tft-tab="${k}">${n}</button>`).join('')}</div></div>
    ${tftState.inGame ? `<div class="t-live in"><span class="t-livedot"></span><b>TFT game in progress</b><span>${pinned ? `The overlay is showing ${esc(pinned.name)}. Press Ctrl+Shift+D in game to hide or show it.` : 'Open a comp below and pin it to keep its board, items and levels on screen over the game.'}</span></div>` : tftState.queue ? `<div class="t-live"><span class="t-livedot"></span><b>TFT ${tftState.phase === 'Matchmaking' ? 'queue' : tftState.phase === 'ReadyCheck' ? 'match found' : 'lobby'}</b><span>${pinned ? `${esc(pinned.name)} is pinned and will show on the overlay when the game starts.` : 'Pin a comp now and it will be on screen when the game starts.'}</span></div>` : ''}
    ${pinned ? `<div class="t-pinbar"><span class="chip chip-accent">Pinned</span><b>${esc(pinned.name)}</b><span class="t-muted">shows on the overlay during a TFT game</span><span class="grow"></span>${tftState.inGame ? '' : `<button class="link-btn" data-tft-preview>${tftState.preview ? 'Hide overlay preview' : 'Preview overlay'}</button>`}<button class="link-btn" data-tft-pin="">Unpin</button></div>` : ''}`;
  if (!d.ready && tftTab !== 'you' && tftTab !== 'guide') {
    body.innerHTML = `${head}<div class="glass card t-empty"><h4>TFT data didn't load</h4><p>DraftWise couldn't reach OP.GG for the current comps. Check your connection and try again.</p><button class="btn" data-tft-reload>Try again</button></div>`;
    return;
  }
  const draw = { comps: drawComps, planner: drawPlanner, items: drawItems, units: drawUnits, augments: drawAugments, guide: drawGuide, you: drawYou }[tftTab];
  body.innerHTML = head + draw();
  if (tftTab === 'planner' && !tftPlanResult) runPlan();
  if (tftTab === 'you' && !tftYou) loadYou();
}

// ---- Level and roll plans ----
// The usual timings for each way of levelling. They are guidelines players follow in every set,
// not numbers read from your game.
const STYLE_NAME = (d) => (d.style === 'slow' ? `Slow roll at ${d.rollLevel}` : d.style === 'roll7' ? 'Roll at 7' : d.style === 'fast8' ? 'Fast 8' : d.style === 'fast9' ? 'Fast 9' : '');
function styleSteps(d) {
  const three = d.units.filter((u) => u.stars >= 3).map((u) => champ(u.id).name);
  const carry = d.units.filter((u) => u.items.length).sort((a, b) => (a.priority || 9) - (b.priority || 9)).map((u) => champ(u.id).name)[0] || 'your carry';
  if (d.style === 'slow') {
    const when = d.rollLevel <= 5 ? 'Stay on level 5 after stage 2-5' : d.rollLevel === 6 ? 'Go level 6 at stage 3-2 and stay there' : 'Go level 7 at stage 3-5 or 4-1 and stay there';
    return [
      ['Stage 2', 'Build gold to 50 as fast as you can. Buy every copy of the comp\'s cheap champions you see; do not reroll yet.'],
      [`Level ${d.rollLevel}`, `${when}. This is the level where the champions you need show up most.`],
      ['Slow roll', `Every round, spend only the gold above 50 on rerolls, so you keep full interest. Keep going until ${three.length ? `${three.slice(0, 3).join(' and ')} ${three.length > 1 ? 'are' : 'is'} three-star` : 'your carries are three-star'}.`],
      ['Then level', 'Once the three-stars are done, put all your gold into levels to add the rest of the board.'],
      ['If you are dying', 'Below about 40 health with a weak board, roll past 50 to stabilise. A lost streak costs more than the interest.'],
    ];
  }
  if (d.style === 'roll7') {
    return [
      ['Stage 2 and 3', 'Play your strongest board and build gold to 50. Level 4 at 2-1, 5 at 2-5, 6 at 3-2.'],
      ['Level 7', 'Go level 7 at stage 3-5 or 4-1 and roll here for the three-cost champions and their two-stars.'],
      ['Stop rolling', `Stop when ${carry} is two-star and the board is stable, usually with 10 to 20 gold left.`],
      ['Rebuild', 'Go back to 50 gold, then level to 8 in stage 4 or 5 to add the last champions.'],
    ];
  }
  if (d.style === 'fast9') {
    return [
      ['Stage 2 and 3', 'Play whatever is strongest and protect your health. Level 4 at 2-1, 5 at 2-5, 6 at 3-2, 7 at 3-5 or 4-1.'],
      ['Level 8', 'Go 8 at stage 4-2. Roll only as much as you need to stop losing rounds.'],
      ['Level 9', 'Rebuild gold and go 9 at stage 5-1 or 5-2. Roll here: this is where the five-cost champions appear.'],
      ['Only when healthy', 'Fast 9 needs roughly 60 or more health entering stage 4. If you are lower, roll at 8 instead.'],
    ];
  }
  if (d.style === 'fast8') {
    return [
      ['Stage 2 and 3', 'Play your strongest board and build gold to 50. Level 4 at 2-1, 5 at 2-5, 6 at 3-2, 7 at 3-5 if you are winning or 4-1 otherwise.'],
      ['Level 8', 'Go 8 at stage 4-2 with 30 or more gold left (4-5 if you are short). Do not reroll before this.'],
      ['Roll down', `Roll at 8 until ${carry} is two-star and your front line is upgraded. Stop around 10 to 20 gold.`],
      ['After', 'Rebuild to 50, then go level 9 in stage 5 for the five-cost champions.'],
    ];
  }
  return [];
}

// ---- Comps ----
function boardHtml(units, suggested, compact) {
  // 4 rows of 7. Row 4 is the front line (drawn at the top, next to the enemy), row 1 the back.
  // Champions are cut to the same hexagon as the slot, with the cost colour as the rim.
  const at = {};
  for (const u of units) if (u.x != null) at[`${u.x},${u.y}`] = u;
  const ROWS = { 4: 'Front', 3: 'Mid front', 2: 'Mid back', 1: 'Back' };
  let out = '';
  for (let y = 4; y >= 1; y--) {
    out += `<div class="t-rowline"><span class="t-rowname">${ROWS[y]}</span><div class="t-row r${y}">`;
    for (let x = 1; x <= 7; x++) {
      const u = at[`${x},${y}`];
      if (!u) { out += '<span class="t-cell"><span class="t-hex"></span></span>'; continue; }
      const c = champ(u.id);
      out += `<span class="t-cell" title="${esc(c.name)}"><span class="t-hex full cost-${c.cost || 0}"><span class="t-hexin">${c.icon ? `<img src="${esc(c.icon)}" alt="" loading="lazy" />` : ''}<i>${esc(c.name.slice(0, 2))}</i></span></span>
        ${u.stars > 1 ? `<span class="t-stars s${u.stars}">${'★'.repeat(u.stars)}</span>` : ''}
        ${(u.items || []).length ? `<span class="t-items">${u.items.map((it) => itemHtml(it, 'xs')).join('')}</span>` : ''}</span>`;
    }
    out += '</div></div>';
  }
  const where = [4, 3, 2, 1].map((y) => {
    const list = units.filter((u) => u.y === y).sort((p, q) => p.x - q.x).map((u) => esc(champ(u.id).name));
    return list.length ? `<li><b>${ROWS[y]} row</b><span>${list.join(', ')}</span></li>` : '';
  }).join('');
  if (compact) return `<div class="t-board">${out}</div>${suggested ? '<p class="t-muted t-foot">Suggested positions.</p>' : ''}`;
  return `<div class="t-board"><span class="t-side">Enemy side</span>${out}<span class="t-side">Your side</span></div>
    <ul class="t-where">${where}</ul>
    ${suggested ? '<p class="t-muted t-foot">Suggested positions. OP.GG has no layout for this board, so each champion is placed by where it stands in other comps, its items, and whether it is melee or ranged. Move your carry away from enemy assassins and hooks.</p>' : ''}`;
}

// Augments to look for with a comp, matched on what each augment does: it names one of the
// comp's traits or carries, hands out an item or component the carries build, or helps the way
// the comp levels. No win rates are involved (Riot does not allow apps to use them).
function deckAugments(d) {
  const word = (s) => new RegExp(`(^|[^a-z])${String(s).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().replace(/ +/g, '[^a-z0-9]+')}([^a-z]|$)`);
  const carries = d.units.filter((u) => u.items.length).sort((a, b) => (a.priority || 9) - (b.priority || 9));
  const traits = d.traits.map((t) => ({ name: trait(t.id).name, main: t.style >= 2 })).filter((t) => t.name.length > 2);
  const names = [...new Set(d.units.filter((u) => u.core || u.items.length).map((u) => champ(u.id).name))].filter((n) => n.length > 2);
  const items = [...new Set(carries.flatMap((u) => u.items))];
  const comps = [...new Set(items.flatMap((it) => item(it).recipe))];
  const out = [];
  for (const a of tftData.augments) {
    const text = `${a.name} ${a.desc}`.toLowerCase().replace(/[’']/g, '');
    let best = null;
    const take = (score, group, why) => { if (!best || score > best.score) best = { score, group, why }; };
    for (const t of traits) if (word(t.name).test(text)) take(t.main ? 9 : 6, 'comp', `Adds to ${t.name}, ${t.main ? 'one of this comp\'s main traits' : 'a trait this comp runs'}`);
    for (const n of names) if (word(n).test(text)) take(8, 'comp', `Gives you ${n}, who this comp is built around`);
    for (const it of items) if (word(item(it).name).test(text)) take(7, 'items', `Gives ${item(it).name}, one of the carry items`);
    for (const c of comps) {
      if (!word(item(c).name).test(text)) continue;
      const makes = items.find((it) => item(it).recipe.includes(c));
      take(4, 'items', `Gives ${item(c).name}, a part of ${item(makes).name}`);
    }
    if (d.style === 'slow' && /reroll|refresh|shop/.test(text)) take(5, 'style', 'More rerolls: this comp rolls every round to hit three-stars');
    if (d.style !== 'slow' && /(^|[^a-z])(xp|experience|level up|levels?)([^a-z]|$)/.test(text)) take(5, 'style', `Faster levels: this comp wants level ${d.rollLevel || 8} early`);
    if (d.style !== 'slow' && /interest|(gain|get) \d+ gold|gold (per|each|every)/.test(text)) take(3, 'style', 'More gold: this comp saves up and rolls once at a high level');
    if (best) out.push({ ...a, ...best });
  }
  const tierRank = { prism: 0, gold: 1, silver: 2 };
  const pick = (group, n) => out.filter((a) => a.group === group).sort((a, b) => b.score - a.score || (tierRank[a.tier] ?? 3) - (tierRank[b.tier] ?? 3) || a.name.localeCompare(b.name)).slice(0, n);
  const groups = [['Made for this comp', pick('comp', 6)], ['Gives the items it builds', pick('items', 4)], [d.style === 'slow' ? 'Helps a slow roll' : 'Helps you level and save', pick('style', 4)]].filter(([, l]) => l.length);
  if (!groups.length) return '';
  const cardHtml = (a) => `<div class="t-augpick ${esc(a.tier)}">${a.icon ? `<img src="${esc(a.icon)}" alt="" loading="lazy" />` : '<i></i>'}<div><b>${esc(a.name)}<span>${a.tier === 'prism' ? 'Prismatic' : esc(a.tier)}</span></b><em>${esc(a.why)}.</em><p>${esc(a.desc)}</p></div></div>`;
  return `<h5>Recommended augments</h5><p class="t-muted t-augnote">Matched on what each augment does for this comp. Riot does not allow augment win rates.</p><div class="t-augrow">${groups.map(([name, list]) => `<h6>${name}</h6><div class="t-augpicks">${list.map(cardHtml).join('')}</div>`).join('')}</div>`;
}

// The board at every level, from level 1 to the comp's last level. OP.GG gives the boards players
// run at two points on the way (usually levels 5 and 7) and the final one; the levels between are
// filled in from those, keeping the champions you already have and adding the cheapest next.
function levelPath(d) {
  const ids = (b) => (b ? b.units.map((u) => u.id) : []);
  const F = d.units.map((u) => u.id);
  const anchors = [ids(d.early), ids(d.middle), F].filter((s) => s.length).sort((a, b) => a.length - b.length).filter((s, i, all) => !i || s.length > all[i - 1].length);
  if (!anchors.length) return [];
  const inLater = (id, from) => anchors.slice(from).filter((s) => s.includes(id)).length;
  const rows = [];
  let prev = [];
  for (let level = 1; level <= anchors[anchors.length - 1].length; level++) {
    const ai = anchors.findIndex((s) => s.length >= level);
    const target = anchors[ai];
    let board;
    if (target.length === level) board = [...target];
    else {
      board = [...target].sort((a, b) => Number(prev.includes(b)) - Number(prev.includes(a)) || inLater(b, ai) - inLater(a, ai) || champ(a).cost - champ(b).cost || champ(a).name.localeCompare(champ(b).name)).slice(0, level);
    }
    board.sort((a, b) => champ(a).cost - champ(b).cost || champ(a).name.localeCompare(champ(b).name));
    rows.push({ level, units: board, added: board.filter((id) => !prev.includes(id)), removed: prev.filter((id) => !board.includes(id)), exact: target.length === level });
    prev = board;
  }
  return rows;
}
function levelWhen(d, level) {
  if (level <= 3) return 'Stage 1';
  const slowAt = d.style === 'slow' ? d.rollLevel : 0;
  if (slowAt && level > slowAt) return 'After your three-stars';
  const fast = { 4: 'Stage 2-1', 5: 'Stage 2-5', 6: 'Stage 3-2', 7: d.style === 'fast8' || d.style === 'fast9' ? 'Stage 3-5 or 4-1' : 'Stage 4-1', 8: 'Stage 4-2 to 4-5', 9: 'Stage 5', 10: 'Stage 6' };
  return fast[level] || '';
}
function levelGold(d, level) {
  if (level <= 3) return '';
  const early = { 4: 'Keep 10+ gold', 5: 'Keep 20+ gold', 6: 'Keep 30+ gold' };
  if (d.style === 'slow') {
    if (level < d.rollLevel) return early[level] || 'Build to 50 gold';
    if (level === d.rollLevel) return 'Stay at 50, roll the rest';
    return 'All gold into levels';
  }
  const roll = d.rollLevel || 8;
  if (level < roll) return early[level] || 'Build to 50 gold';
  if (level === roll) return 'Roll down to 10 to 20';
  return 'Back to 50 first';
}
function whenToMake(d) {
  const carries = d.units.filter((u) => u.items.length).sort((a, b) => (a.priority || 9) - (b.priority || 9));
  const need = {};
  carries.slice(0, 1).forEach((u) => u.items.forEach((it) => item(it).recipe.forEach((c) => { need[c] = (need[c] || 0) + 1; })));
  const comps = Object.entries(need).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([id]) => item(id).name);
  const early = d.early ? d.early.units.slice().sort((a, b) => champ(a.id).cost - champ(b.id).cost).slice(0, 3).map((u) => champ(u.id).name) : [];
  const three = d.units.filter((u) => u.stars >= 3).map((u) => champ(u.id).name);
  const out = [];
  if (early.length) out.push(`Your opening shop gives you ${early.join(', ')} or other champions from its early board.`);
  if (comps.length) out.push(`Your first components include ${comps.join(' or ')}.`);
  if (d.style === 'slow' && three.length) out.push(`You find pairs of ${three.slice(0, 3).join(', ')} during stage 2.`);
  if (d.style === 'fast9') out.push('You are on a win streak or have about 60 health or more going into stage 4.');
  if (d.style === 'fast8' || d.style === 'roll7') out.push('You can reach 50 gold by stage 3 without bleeding too much health.');
  if (carries[0]) out.push(`No more than one other player is collecting ${champ(carries[0].id).name}.`);
  return out;
}
function levelPathHtml(d) {
  const rows = levelPath(d);
  if (rows.length < 3) return '';
  const carry = new Set(d.units.filter((u) => u.items.length).map((u) => u.id));
  return `<section class="t-card t-levels"><h5>Your board at every level</h5>
    <p class="t-muted">Read it top to bottom as the game goes on. Green ring: buy and add this champion at that level. The roll level is where this comp spends its gold.</p>
    <div class="t-lvlist">${rows.map((r) => `<div class="t-lv ${d.rollLevel === r.level ? 'roll' : ''}">
      <div class="t-lvhead"><b>Level ${r.level}</b><small>${esc(levelWhen(d, r.level))}</small>${levelGold(d, r.level) ? `<small class="gold">${esc(levelGold(d, r.level))}</small>` : ''}${d.rollLevel === r.level ? `<em>${d.style === 'slow' ? 'Slow roll here' : 'Roll here'}</em>` : ''}</div>
      <div class="t-lvunits">${r.units.map((id) => `<span class="t-lvunit ${r.added.includes(id) && r.level > 1 ? 'new' : ''}">${unitHtml(id, { size: 'sm' })}<small>${esc(champ(id).name)}</small>${carry.has(id) ? '<i>items</i>' : ''}</span>`).join('')}</div>
      <div class="t-lvnote">${r.removed.length ? `<span class="out">Sell ${r.removed.map((id) => esc(champ(id).name)).join(', ')}</span>` : ''}${r.added.length && r.level > 1 ? `<span class="in">Add ${r.added.map((id) => esc(champ(id).name)).join(', ')}</span>` : ''}</div>
    </div>`).join('')}</div>
    <p class="t-muted t-foot">${rows.filter((x) => x.exact).length > 1 ? `Levels ${rows.filter((x) => x.exact).map((x) => x.level).join(', ')} are the boards players run most at that level (OP.GG). The levels between are filled in from those boards.` : 'OP.GG has no early or mid-game boards for this comp yet, so the levels below the final board are filled in from it, cheapest champions first.'}${d.rollGuess ? ' The roll level is worked out from the board (three-star champions mean a slow roll).' : ''}</p></section>`;
}

// What to open with for a comp: the champions to buy in stage 2, the components to take first and
// the first item to make, then who to add at each level. All from the comp's own boards and items.
function startPlan(d) {
  const has = (b, id) => !!b && b.units.some((u) => u.id === id);
  const finalIds = new Set(d.units.map((u) => u.id));
  const byCost = (ids) => [...ids].sort((x, y) => champ(x).cost - champ(y).cost);
  const early = d.early ? byCost(d.early.units.map((u) => u.id)) : [];
  const mid = d.middle ? byCost(d.middle.units.map((u) => u.id).filter((id) => !has(d.early, id))) : [];
  const late = byCost(d.units.map((u) => u.id).filter((id) => !has(d.middle, id) && !has(d.early, id)));
  const placeholders = [...new Set([...(d.early ? d.early.units : []), ...(d.middle ? d.middle.units : [])].map((u) => u.id))].filter((id) => !finalIds.has(id));
  const carries = d.units.filter((u) => u.items.length).sort((a, b) => (a.priority || 9) - (b.priority || 9));
  // Components, most needed first: the main carry's items count double.
  const need = {};
  carries.forEach((u, i) => u.items.forEach((it) => item(it).recipe.forEach((c) => { need[c] = (need[c] || 0) + (i === 0 ? 2 : 1); })));
  const comps = Object.entries(need).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  const first = carries[0] ? carries[0].items.find((it) => item(it).recipe.length === 2) : null;
  const faces = (ids, mark) => ids.map((id) => `<span class="t-pickunit ${mark && !finalIds.has(id) ? 'temp' : ''}">${unitHtml(id)}<small>${esc(champ(id).name)}</small></span>`).join('');
  const steps = [];
  if (early.length) {
    const keep = early.filter((id) => finalIds.has(id));
    steps.push(['Buy first', `<div class="t-pickrow">${faces(early, true)}</div><p>Your stage 2 board, up to level ${d.early.level}. ${keep.length ? `${keep.map((id) => esc(champ(id).name)).join(', ')} ${keep.length > 1 ? 'stay' : 'stays'} in the final comp, so keep every copy.` : 'None of these stay to the end: they are here because they win early fights.'}${placeholders.length ? ' The dimmed ones are placeholders you sell later.' : ''}</p>`]);
  }
  if (comps.length) {
    steps.push(['Carousel priority', `<div class="t-pickrow t-carousel">${comps.slice(0, 5).map((id, i) => `${i ? '<em>›</em>' : ''}<span class="t-pickunit">${itemHtml(id, 'lg')}<small>${esc(item(id).name)}</small></span>`).join('')}</div><p>Take the leftmost component you can reach on every carousel, and keep these from early drops. They are ordered by how many of the carry items need them.</p>`]);
  }
  if (first && carries[0]) {
    const rec = item(first).recipe;
    steps.push(['Build first', `<div class="t-pickrow"><span class="t-recipe">${itemHtml(rec[0], 'lg')}<em>+</em>${itemHtml(rec[1], 'lg')}<em>=</em>${itemHtml(first, 'lg')}<b>${esc(item(first).name)}</b></span></div><p>Make it as soon as you have both parts and put it on whoever is fighting best. When you find ${esc(champ(carries[0].id).name)}, sell the holder to get the item back and move it over.</p>`]);
  }
  if (mid.length) steps.push([`Add by level ${d.middle.level}`, `<div class="t-pickrow">${faces(mid, true)}</div>`]);
  if (late.length) steps.push(['Finish with', `<div class="t-pickrow">${faces(late, false)}</div><p>${carries.length ? `${carries.map((u) => esc(champ(u.id).name)).join(' and ')} ${carries.length > 1 ? 'hold' : 'holds'} the items, so two-star ${carries.length > 1 ? 'them' : 'that champion'} first.` : ''}</p>`]);
  return steps.length ? `<h5>Game plan</h5><ol class="t-start">${steps.map(([k, v], i) => `<li><span class="t-num">${i + 1}</span><div><b>${k}</b>${v}</div></li>`).join('')}</ol>` : '';
}

// One comp, laid out as a guide: general info with the board on the left (then levelling, early
// and mid game plans, every level), and carousel order, team code, augments and carry items on
// the right. Every comp uses this same layout.
function stagePlan(d, key) {
  const b = d[key];
  if (!b) return '';
  const finalIds = new Set(d.units.map((u) => u.id));
  const carries = d.units.filter((u) => u.items.length).sort((x, y) => (x.priority || 9) - (y.priority || 9));
  const first = carries[0] ? carries[0].items.find((it) => item(it).recipe.length === 2) : null;
  const names = (ids) => ids.map((id) => champ(id).name).join(', ');
  const ids = b.units.map((u) => u.id).sort((x, y) => champ(x).cost - champ(y).cost);
  const keep = ids.filter((id) => finalIds.has(id));
  const temp = ids.filter((id) => !finalIds.has(id));
  const tips = [];
  if (key === 'early') {
    tips.push(`Field these ${ids.length} champions by level ${b.level}${b.winRate != null ? `. This board wins ${tPct(b.winRate)} of its early fights` : ''}.`);
    if (keep.length) tips.push(`${names(keep)} ${keep.length > 1 ? 'stay' : 'stays'} in the final comp: keep every copy you see.`);
    if (temp.length) tips.push(`${names(temp)} ${temp.length > 1 ? 'are' : 'is'} only here to win early rounds. Sell ${temp.length > 1 ? 'them' : 'it'} when the real champions arrive.`);
    tips.push('Level to 4 at stage 2-1 if your board is already upgraded; otherwise save the gold.');
    if (first) tips.push(`Build ${item(first).name} as soon as you have both parts and put it on your strongest champion.`);
  } else {
    const added = d.early ? ids.filter((id) => !d.early.units.some((u) => u.id === id)) : [];
    tips.push(d.style === 'slow' && d.rollLevel <= 6 ? `Go level ${d.rollLevel} at stage 3-2 and start slow rolling: spend only the gold above 50.` : 'Level to 6 at stage 3-2 and keep building towards 50 gold.');
    if (added.length) tips.push(`Add ${names(added)} as you level.`);
    tips.push(d.style === 'slow' && d.rollLevel === 7 ? 'Go level 7 at stage 3-5 or 4-1 and slow roll there for your three-stars.' : d.style === 'slow' ? 'Keep rolling above 50 until your carries are three-star, then level.' : `Play your strongest board until level ${d.rollLevel || 8}. If you find ${carries[0] ? champ(carries[0].id).name : 'your carry'} early, put the items on straight away.`);
    if (temp.length) tips.push(`${names(temp)} ${temp.length > 1 ? 'are' : 'is'} still a placeholder at this point.`);
  }
  return `<section class="t-card"><h5>${key === 'early' ? 'Early game plan' : 'Mid game plan'}<em>Level ${b.level}</em></h5>
    <div class="t-stage"><div class="t-stagetraits">${(b.traits || []).slice(0, 6).map(traitHtml).join('')}</div>
      <div class="t-stagemain"><div class="t-corerow">${ids.map((id) => `<span class="t-coreunit ${finalIds.has(id) ? '' : 'temp'}">${unitHtml(id)}<small>${esc(champ(id).name)}</small></span>`).join('')}</div>
        <div class="t-stagesplit"><div class="t-mini">${boardHtml(b.units, b.suggested, true)}</div><ul class="t-plan">${tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div></div></div></section>`;
}
function deckDetail(d) {
  const carries = d.units.filter((u) => u.items.length).sort((a, x) => (a.priority || 9) - (x.priority || 9));
  const mains = d.traits.filter((t) => t.style >= 2).slice(0, 2).map((t) => trait(t.id).name);
  const summary = `In this comp you play around ${mains.length ? mains.join(' and ') : 'the champions below'}. ${carries.length ? `${carries.slice(0, 3).map((u) => champ(u.id).name).join(', ').replace(/, ([^,]*)$/, ' and $1')} ${carries.length > 1 ? 'hold' : 'holds'} the items${carries.length ? `, with ${champ(carries[0].id).name} as the main carry` : ''}.` : ''}`;
  const steps = styleSteps(d);
  const when = whenToMake(d);
  const core = d.units.slice().sort((a, b) => (a.priority || 9) - (b.priority || 9) || champ(b.id).cost - champ(a.id).cost);

  // Levelling guide: level, stage and gold, left to right.
  const last = Math.max(d.units.length, (d.rollLevel || 8) + 1, 8);
  const levels = [];
  for (let l = 4; l <= Math.min(10, last); l++) levels.push(l);
  const levelling = `<section class="t-card"><h5>Levelling guide</h5><div class="t-lvstrip">${levels.map((l, i) => `${i ? '<em>›</em>' : ''}<div class="t-lvstep ${d.rollLevel === l ? 'roll' : ''}"><b>${l}</b><span>${esc((/\d-\d/.test(levelWhen(d, l)) ? levelWhen(d, l).replace('Stage ', '') : levelWhen(d, l)) || '–')}</span><small>${esc(levelGold(d, l))}</small>${d.rollLevel === l ? `<i>${d.style === 'slow' ? 'Slow roll for carries' : 'Roll for carries'}</i>` : ''}</div>`).join('')}</div>
    ${d.rollGuess ? '<p class="t-muted t-foot">OP.GG gives no roll level for this comp; this one is worked out from the board.</p>' : ''}</section>`;

  const augs = deckAugments(d);
  const ROLE = ['Main carry', 'Second item holder', 'Third item holder'];
  const carryCards = carries.map((u, i) => `<div class="t-carrycard">
      ${unitHtml(u.id, { stars: u.stars, size: 'lg' })}
      <div class="t-carrybody"><span class="t-role">${ROLE[i] || 'Item holder'}</span><b>${esc(champ(u.id).name)}</b>
        <div class="t-bis">${u.items.map((it) => `<span class="t-bisitem">${itemHtml(it, 'lg')}<small>${esc(item(it).name)}</small>${item(it).recipe.length === 2 ? `<span class="t-bisrec">${item(it).recipe.map((c) => itemHtml(c, 'xs')).join('<em>+</em>')}</span>` : ''}</span>`).join('')}</div>
      </div></div>`).join('');
  const need = {};
  carries.forEach((u, i) => u.items.forEach((it) => item(it).recipe.forEach((c) => { need[c] = (need[c] || 0) + (i === 0 ? 2 : 1); })));
  const carousel = Object.entries(need).sort((x, y) => y[1] - x[1]).map(([id]) => id).slice(0, 5);

  return `<div class="t-guidegrid">
    <div class="t-gcol">
      <section class="t-card"><h5>General info</h5>
        <p class="t-summary">${esc(summary)}</p>
        ${boardHtml(d.units, d.suggested)}
        ${when.length ? `<h6>When to make</h6><ul class="t-plan">${when.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <h6>How to play${STYLE_NAME(d) ? `<em class="t-style ${esc(d.style)}">${esc(STYLE_NAME(d))}</em>` : ''}</h6>
        ${steps.length ? `<ol class="t-steps">${steps.map(([k, v]) => `<li><b>${esc(k)}</b><span>${esc(v)}</span></li>`).join('')}</ol>` : ''}
        <div class="t-corerow">${core.map((u) => `<span class="t-coreunit">${unitHtml(u.id, { stars: u.stars, items: u.items })}<small>${esc(champ(u.id).name)}</small></span>`).join('')}</div>
      </section>
      ${levelling}
      ${stagePlan(d, 'early')}
      ${stagePlan(d, 'middle')}
      ${levelPathHtml(d)}
    </div>
    <div class="t-gcol">
      <div class="t-actions"><button class="btn ${tftData.pin === d.id ? '' : 'btn-accent'}" data-tft-pin="${tftData.pin === d.id ? '' : esc(d.id)}">${tftData.pin === d.id ? 'Unpin from overlay' : 'Pin to in-game overlay'}</button>${d.teamCode ? `<button class="btn" data-tft-code="${esc(d.teamCode)}">Copy team code</button>` : ''}<button class="btn" data-tft-plan-for="${esc(d.id)}">Open in planner</button></div>
      ${carousel.length ? `<section class="t-card"><h5>Carousel priority</h5><div class="t-pickrow t-carousel">${carousel.map((id, i) => `${i ? '<em>›</em>' : ''}<span class="t-pickunit">${itemHtml(id, 'lg')}<small>${esc(item(id).name)}</small></span>`).join('')}</div></section>` : ''}
      ${augs ? `<section class="t-card">${augs}</section>` : ''}
      <section class="t-card"><h5>Carry items</h5>${carryCards || '<p class="t-muted">No item data for this comp yet.</p>'}</section>
    </div>
  </div>`;
}
function deckRow(d, extra = '') {
  const open = tftOpenDeck === d.id;
  return `<div class="t-deck glass ${open ? 'open' : ''}" data-deck="${esc(d.id)}">
    <button class="t-deck-head" data-tft-deck="${esc(d.id)}">
      <span class="t-tier tier-${esc(d.tier || 'x')}">${esc(d.tier || '–')}</span>
      <span class="t-name"><b>${esc(d.name)}${STYLE_NAME(d) ? `<em class="t-style ${esc(d.style)}">${esc(STYLE_NAME(d))}</em>` : ''}</b><span class="t-traits small">${d.traits.slice(0, 4).map(traitHtml).join('')}</span></span>
      <span class="t-units">${d.units.slice().sort((a, b) => champ(a.id).cost - champ(b.id).cost).map((u) => unitHtml(u.id, { stars: u.stars, size: 'sm', items: u.items })).join('')}</span>
      <span class="t-stat"><b>${tPlace(d.avgPlacement)}</b><small>avg place</small></span>
      <span class="t-stat"><b>${tPct(d.top4Rate)}</b><small>top 4</small></span>
      <span class="t-stat"><b>${tPct(d.winRate)}</b><small>1st</small></span>
      <span class="t-stat"><b>${d.pickRate != null ? `${(d.pickRate * 100).toFixed(1)}%` : '–'}</b><small>played</small></span>
    </button>
    ${extra}
    ${open ? deckDetail(d) : ''}
  </div>`;
}
function drawComps() {
  return `<p class="t-lede">Ranked by OP.GG from ranked games on this patch. Lower average place is better; open a comp for its board, items and level plan, and pin one to keep it on screen in game.</p>${tftData.decks.map((d) => deckRow(d)).join('')}`;
}

// ---- Planner ----
async function runPlan() {
  try {
    tftPlanResult = await api.tftPlan(tftHave);
  } catch {
    tftPlanResult = { ranked: [], craftable: [] };
  }
  if (tftTab === 'planner') drawTft();
}
function drawPlanner() {
  const d = tftData;
  const byCost = [1, 2, 3, 4, 5].map((c) => Object.values(d.champions).filter((x) => x.cost === c).sort((a, b) => a.name.localeCompare(b.name)));
  const count = (id) => tftHave.components.filter((x) => x === id).length;
  const picker = `<div class="glass card t-pick">
    <div class="card-head"><h4>What you have</h4><button class="link-btn" data-tft-clear ${tftHave.units.length || tftHave.components.length ? '' : 'disabled'}>Clear</button></div>
    <p class="t-muted">Click the champions on your board and bench, and add your item components. The comps on the right re-rank as you go.</p>
    ${byCost.map((list, i) => (list.length ? `<div class="t-costrow"><span class="t-costlabel cost-${i + 1}">${i + 1}</span><div>${list.map((c) => unitHtml(c.id, { size: 'sm', on: tftHave.units.includes(c.id), dim: !tftHave.units.includes(c.id), attr: `data-tft-have="${esc(c.id)}" role="button"` })).join('')}</div></div>` : '')).join('')}
    <h5>Components</h5>
    <div class="t-comps">${d.components.map((id) => `<span class="t-comp">${itemHtml(id)}<button data-tft-comp="${esc(id)}" data-d="-1" aria-label="One fewer ${esc(item(id).name)}">−</button><b>${count(id)}</b><button data-tft-comp="${esc(id)}" data-d="1" aria-label="One more ${esc(item(id).name)}">+</button></span>`).join('')}</div>
  </div>`;
  const r = tftPlanResult;
  const byId = Object.fromEntries(d.decks.map((x) => [x.id, x]));
  const any = tftHave.units.length || tftHave.components.length;
  const rows = r ? r.ranked.slice(0, any ? 6 : 10).map((p, i) => {
    const deck = byId[p.id];
    if (!deck) return '';
    const fit = `<div class="t-fit">
      <span class="chip ${p.have.length >= 4 ? 'chip-good' : p.have.length ? 'chip-accent' : ''}">You have ${p.have.length} of ${deck.units.length}</span>
      ${p.missing.length && any ? `<span class="t-need">Still need ${p.missing.slice(0, 6).map((id) => unitHtml(id, { size: 'xs' })).join('')}</span>` : ''}
      ${p.build.length ? `<span class="t-need good">Build now ${p.build.slice(0, 3).map((b) => `${itemHtml(b.item, 'xs')}<small>for ${esc(champ(b.unit).name)}</small>`).join('')}</span>` : ''}
      ${p.almost.length ? `<span class="t-need">One ${esc(item(p.almost[0].need).name)} away from ${itemHtml(p.almost[0].item, 'xs')}</span>` : ''}
    </div>`;
    return deckRow(deck, i === 0 && any ? `<div class="t-best">Best fit for what you have</div>${fit}` : any ? fit : '');
  }).join('') : '<div class="t-skel"></div><div class="t-skel"></div>';
  const craft = r && r.craftable.length ? `<div class="glass card"><div class="card-head"><h4>You can build right now</h4></div><div class="t-craft">${r.craftable.map((id) => `<span>${itemHtml(id)}<small>${esc(item(id).name)}</small></span>`).join('')}</div></div>` : '';
  return `<div class="t-planner"><div>${picker}${craft}</div><div>${rows}</div></div>`;
}

// ---- Items ----
function drawItems() {
  const d = tftData;
  const comps = d.components;
  const made = {};
  for (const it of Object.values(d.items)) if (it.recipe.length === 2) made[[...it.recipe].sort().join('+')] = it.id;
  const grid = comps.length ? `<div class="glass card"><div class="card-head"><h4>Recipes</h4><span class="card-meta">Row + column = item. Click an item for who holds it best.</span></div>
    <div class="t-grid" style="--n:${comps.length}"><span></span>${comps.map((c) => `<span class="t-gh">${itemHtml(c)}</span>`).join('')}
    ${comps.map((a) => `<span class="t-gh">${itemHtml(a)}</span>${comps.map((b) => {
      const id = made[[a, b].sort().join('+')];
      return `<span class="t-gc ${tftSel.kind === 'item' && tftSel.id === id ? 'on' : ''}">${id ? itemHtml(id, '', `data-tft-item="${esc(id)}" role="button"`) : ''}</span>`;
    }).join('')}`).join('')}</div></div>` : '';
  const groups = [['artifact', 'Artifacts'], ['radiant', 'Radiant items'], ['emblem', 'Emblems'], ['support', 'Support items']].map(([k, n]) => {
    const list = Object.values(d.items).filter((x) => x.category === k);
    return list.length ? `<div class="glass card"><div class="card-head"><h4>${n}</h4></div><div class="t-itemlist">${list.map((x) => itemHtml(x.id, '', `data-tft-item="${esc(x.id)}" role="button"`)).join('')}</div></div>` : '';
  }).join('');
  return `<div class="t-split"><div>${grid}${groups}</div><div>${selPanel('item')}</div></div>`;
}
function selPanel(kind) {
  if (tftSel.kind !== kind || !tftSel.id) return `<div class="glass card t-side-empty"><p class="t-muted">${kind === 'item' ? 'Pick an item to see what it does and which champions use it best.' : 'Pick a champion to see the items players win with on them.'}</p></div>`;
  if (kind === 'item') {
    const it = item(tftSel.id);
    const rows = tftSel.data;
    return `<div class="glass card t-sel"><div class="t-sel-head">${itemHtml(it.id, 'lg')}<div><h4>${esc(it.name)}</h4>${it.recipe.length ? `<div class="t-itemrow">${it.recipe.map((c) => `${itemHtml(c, 'xs')}<span>${esc(item(c).name)}</span>`).join('<em>+</em>')}</div>` : ''}</div></div>
      <p class="t-desc">${esc(it.desc)}</p>
      <h5>Best holders</h5>
      ${!rows ? '<div class="t-skel sm"></div>' : rows.length ? `<table class="t-table"><tr><th>Champion</th><th>Avg place</th><th>Top 4</th><th>Games</th></tr>${rows.map((h) => `<tr><td>${unitHtml(h.id, { size: 'xs' })} ${esc(champ(h.id).name)}</td><td>${tPlace(h.avgPlacement)}</td><td>${tPct(h.top4Rate)}</td><td>${h.games.toLocaleString()}</td></tr>`).join('')}</table>` : '<p class="t-muted">No holder data for this item.</p>'}</div>`;
  }
  const c = champ(tftSel.id);
  const u = tftSel.data;
  const inDecks = tftData.decks.filter((x) => x.units.some((y) => y.id === c.id));
  return `<div class="glass card t-sel"><div class="t-sel-head">${unitHtml(c.id, { size: 'lg' })}<div><h4>${esc(c.name)}</h4><div class="t-muted">${c.cost} cost${c.traits.length ? ` · ${c.traits.map((t) => esc(t.name)).join(' · ')}` : ''}</div></div></div>
    <h5>Item sets players run</h5>
    ${!u ? '<div class="t-skel sm"></div>' : u.sets.length ? `<table class="t-table"><tr><th>Items</th><th>Avg place</th><th>Top 4</th><th>Played</th></tr>${u.sets.map((s) => `<tr><td><span class="t-itemrow">${s.items.map((it) => itemHtml(it, 'sm')).join('')}</span></td><td>${tPlace(s.avgPlacement)}</td><td>${tPct(s.top4Rate)}</td><td>${s.share != null ? `${(s.share * 100).toFixed(1)}%` : s.games.toLocaleString()}</td></tr>`).join('')}</table>
      <h5>Best single items</h5><div class="t-singles">${u.items.map((s) => `<span>${itemHtml(s.id, 'sm')}<small>${tPlace(s.avgPlacement)}</small></span>`).join('')}</div>` : '<p class="t-muted">Not enough games with items on this champion yet.</p>'}
    ${inDecks.length ? `<h5>In meta comps</h5><div class="t-inlist">${inDecks.map((x) => `<button class="link-btn" data-tft-open="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>` : ''}</div>`;
}

// ---- Champions ----
function drawUnits() {
  const d = tftData;
  const rows = [1, 2, 3, 4, 5].map((cost) => {
    const list = Object.values(d.champions).filter((x) => x.cost === cost).sort((a, b) => a.name.localeCompare(b.name));
    return list.length ? `<div class="t-costrow big"><span class="t-costlabel cost-${cost}">${cost}</span><div>${list.map((c) => `<span class="t-ucell ${tftSel.kind === 'unit' && tftSel.id === c.id ? 'on' : ''}" data-tft-unit="${esc(c.id)}" role="button">${unitHtml(c.id)}<small>${esc(c.name)}</small></span>`).join('')}</div></div>` : '';
  }).join('');
  return `<div class="t-split"><div class="glass card">${rows}</div><div>${selPanel('unit')}</div></div>`;
}

// ---- Augments ----
function drawAugments() {
  const d = tftData;
  const q = tftAugQuery.trim().toLowerCase();
  const fits = (a) => {
    const text = `${a.name} ${a.desc}`.toLowerCase();
    return d.decks.filter((deck) => deck.traits.some((t) => t.style >= 2 && text.includes(trait(t.id).name.toLowerCase())) || deck.units.some((u) => u.core && new RegExp(`\\b${champ(u.id).name.toLowerCase().replace(/[^a-z ]/g, '')}\\b`).test(text))).slice(0, 3);
  };
  const list = d.augments.filter((a) => (tftAugTier === 'all' || a.tier === tftAugTier) && (!q || `${a.name} ${a.desc}`.toLowerCase().includes(q)));
  const tiers = [['all', 'All'], ['silver', 'Silver'], ['gold', 'Gold'], ['prism', 'Prismatic']];
  return `<div class="t-augbar"><input class="t-search" id="tftAugSearch" type="search" placeholder="Search augments" value="${esc(tftAugQuery)}" /><div class="seg">${tiers.map(([k, n]) => `<button class="seg-btn ${tftAugTier === k ? 'active' : ''}" data-tft-augtier="${k}">${n}</button>`).join('')}</div><span class="t-muted">${list.length} augments</span></div>
    <p class="t-lede">Riot does not allow apps to show augment win rates, so this is what each one does and which meta comps it names a trait or carry from.</p>
    <div class="t-augs">${list.slice(0, 150).map((a) => {
      const f = fits(a);
      return `<div class="t-aug glass ${esc(a.tier)}"><div><b>${a.icon ? `<img src="${esc(a.icon)}" alt="" loading="lazy" />` : ''}${esc(a.name)}</b><span class="t-augtier">${a.tier === 'prism' ? 'Prismatic' : esc(a.tier)}</span></div><p>${esc(a.desc)}</p>${f.length ? `<div class="t-inlist"><span class="t-muted">Fits</span>${f.map((x) => `<button class="link-btn" data-tft-open="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>` : ''}</div>`;
    }).join('') || '<p class="t-muted">No augments match.</p>'}</div>`;
}

// ---- How to play ----
function drawGuide() {
  const card = (title, lede, rows) => `<div class="glass card t-guide"><div class="card-head"><h4>${title}</h4></div>${lede ? `<p class="t-lede">${lede}</p>` : ''}<ol class="t-steps">${rows.map(([k, v]) => `<li><b>${k}</b><span>${v}</span></li>`).join('')}</ol></div>`;
  const count = (st) => (tftData.decks || []).filter((d) => d.style === st).map((d) => `<button class="link-btn" data-tft-open="${esc(d.id)}">${esc(d.name)}</button>`).join('');
  const uses = (st) => (count(st) ? `<div class="t-inlist"><span class="t-muted">Comps that play this way</span>${count(st)}</div>` : '');
  return `<div class="t-guides">
    ${card('Gold', 'Gold is how you get levels and rerolls, so most games are decided by who manages it better.', [
      ['Interest', 'At the end of each round you get 1 extra gold for every 10 you hold, up to 5 at 50 gold. Getting to 50 and staying there is the base of every plan.'],
      ['Break points', 'Before a round ends, check if you are 1 or 2 gold short of the next 10. Selling a spare champion to reach it is usually right.'],
      ['Streaks', 'Winning or losing several rounds in a row pays bonus gold. A clean lose streak in stage 2 is fine; alternating wins and losses is the worst result.'],
      ['Spend when it matters', 'Gold in the bank does not fight. If you are under about 40 health and losing, roll to stabilise even if it costs interest.'],
    ])}
    ${card('Slow roll', 'For comps built on three-star one, two or three-cost champions.', [
      ['What it is', 'You stay on one level and reroll a little every round instead of levelling, to collect nine copies of cheap carries.'],
      ['How', 'Reach 50 gold first. Then each round spend only the gold above 50, so interest keeps paying for the rerolls.'],
      ['Which level', 'Level 5 for one-cost carries, level 6 for two-cost, level 7 for three-cost. That is where each cost appears most in the shop.'],
      ['When to stop', 'When your main carries are three-star, level up and add the rest of the board.'],
    ])}${uses('slow')}
    ${card('Fast 8', 'For comps carried by four-cost champions. The most common way to play.', [
      ['What it is', 'You do not reroll early. You save gold, level on a schedule, and do one big roll at level 8.'],
      ['Levels', 'Level 4 at stage 2-1, 5 at 2-5, 6 at 3-2, 7 at 3-5 or 4-1, and 8 at 4-2 if you can keep 30 or more gold (otherwise 4-5).'],
      ['The roll', 'At 8, roll until your four-cost carry is two-star and your front line is upgraded. Stop at 10 to 20 gold.'],
      ['After', 'Rebuild to 50 and go level 9 in stage 5.'],
    ])}${uses('fast8')}${uses('roll7')}
    ${card('Fast 9', 'For boards that end on five-cost champions. Only when you are healthy.', [
      ['What it is', 'You skip the big roll at 8 and push to level 9, where five-cost champions appear much more often.'],
      ['When', 'You are on a win streak or have about 60 or more health entering stage 4, with a board that holds on its own.'],
      ['How', 'Go 8 at 4-2 and roll only to stop bleeding. Go 9 at 5-1 or 5-2 and roll there.'],
    ])}${uses('fast9')}
    ${card('Items', '', [
      ['Build early', 'A finished item on the board now is worth more than a perfect item later. Make strong general items in stage 2 instead of sitting on components.'],
      ['Carry first', 'Finish your main carry\'s three items before spreading items around. One fully built carry beats three half-built ones.'],
      ['Then the tank', 'Your second set of items goes on the front-line champion who is hit first.'],
      ['Carousel', 'Pick the component that finishes an item for your carry. The Items tab shows every recipe and the Planner shows what you can build now.'],
    ])}
    ${card('Positioning', '', [
      ['Front and back', 'Tanks in the front row, carries in a back corner. The comp boards in the Comps tab show a standard layout.'],
      ['Look at the others', 'Between rounds, check the boards of the players you may face next. Move your carry to the opposite side from their assassins or hooks.'],
      ['Late game', 'With three or four players left you know who you will fight. Position for that one player every round.'],
    ])}
    ${card('Picking and changing comps', '', [
      ['Start from what you are given', 'Your opening items and early champions should choose the comp, not the tier list alone. Use the Planner: click in what you have and take the best fit.'],
      ['Contested comps', 'If two or more other players are collecting the same carries, you will all struggle to find them. Switch to the next best fit early.'],
      ['Play for top 4', 'Fourth place gains rank and fifth loses it. When you are weak, stabilising for fourth is better than gambling for first.'],
    ])}
  </div>`;
}

// ---- Your games ----
async function loadYou() {
  tftYou = await api.tftYou().catch(() => ({ connected: false }));
  if (tftTab === 'you') drawTft();
}
function drawYou() {
  const y = tftYou;
  if (!y) return '<div class="t-skel"></div>';
  if (!y.connected) return `<div class="glass card t-empty"><h4>Open the League client</h4><p>Your TFT rank and recent games come from the client on this PC.</p><button class="btn" data-tft-you>Check again</button></div>`;
  const g = y.games || [];
  const avg = g.length ? g.reduce((s, x) => s + x.placement, 0) / g.length : null;
  const top4 = g.length ? g.filter((x) => x.placement <= 4).length / g.length : null;
  const carryCount = {};
  for (const x of g) for (const u of x.units.filter((v) => v.items.length >= 2)) (carryCount[u.id] = carryCount[u.id] || { n: 0, place: 0 }, carryCount[u.id].n++, carryCount[u.id].place += x.placement);
  const best = Object.entries(carryCount).filter(([, v]) => v.n >= 2).sort((a, b) => a[1].place / a[1].n - b[1].place / b[1].n).slice(0, 5);
  const rank = y.rank ? `${y.rank.tier[0]}${y.rank.tier.slice(1).toLowerCase()} ${y.rank.division && y.rank.division !== 'NA' ? y.rank.division : ''} · ${y.rank.lp} LP` : 'Unranked';
  return `<div class="t-you">
    <div class="glass card t-youstats"><div><small>Ranked TFT</small><b>${esc(rank)}</b></div><div><small>Avg place, last ${g.length}</small><b>${tPlace(avg)}</b></div><div><small>Top 4</small><b>${tPct(top4)}</b></div><div><small>Firsts</small><b>${g.filter((x) => x.placement === 1).length}</b></div></div>
    ${g.length ? `<div class="glass card"><div class="card-head"><h4>Recent games</h4><span class="card-meta">newest first</span></div><div class="t-strip">${g.map((x) => `<span class="p${x.placement}">${x.placement}</span>`).join('')}</div>
      ${best.length ? `<h5>Your best carries</h5><div class="t-singles">${best.map(([id, v]) => `<span>${unitHtml(id, { size: 'sm' })}<small>${(v.place / v.n).toFixed(1)} avg · ${v.n} games</small></span>`).join('')}</div>` : ''}
      <div class="t-games">${g.slice(0, 10).map((x) => `<div class="t-game"><span class="t-place p${x.placement}">${x.placement}</span><span class="t-units">${x.units.slice().sort((a, b) => b.items.length - a.items.length || champ(b.id).cost - champ(a.id).cost).map((u) => unitHtml(u.id, { stars: u.stars, size: 'sm', items: u.items.slice(0, 3) })).join('')}</span></div>`).join('')}</div></div>` : '<div class="glass card t-empty"><p>No recent TFT games found on this account.</p></div>'}
  </div>`;
}

// ---- Events ----
async function selectTft(kind, id) {
  tftSel = { kind, id, data: null };
  drawTft();
  const data = kind === 'item' ? await api.tftHolders(id).catch(() => []) : await api.tftUnit(id).catch(() => ({ sets: [], items: [] }));
  if (tftSel.kind === kind && tftSel.id === id) {
    tftSel.data = data;
    drawTft();
  }
}
document.addEventListener('click', async (e) => {
  const t = (sel) => e.target.closest(sel);
  let el;
  if (!e.target.closest('#view-tft')) return;
  if ((el = t('[data-tft-tab]'))) { tftTab = el.dataset.tftTab; tftOpenDeck = null; tftSel = { kind: null, id: null, data: null }; drawTft(); }
  else if ((el = t('[data-tft-stage]'))) { tftStage = el.dataset.tftStage; drawTft(); }
  else if ((el = t('[data-tft-pin]'))) { tftData.pin = await api.tftPin(el.dataset.tftPin); drawTft(); }
  else if ((el = t('[data-tft-code]'))) { try { await navigator.clipboard.writeText(el.dataset.tftCode); el.textContent = 'Copied. Paste it in the in-game Team Planner'; } catch { el.textContent = 'Could not copy'; } }
  else if ((el = t('[data-tft-preview]'))) { tftState = await api.tftPreview(!tftState.preview); drawTft(); }
  else if ((el = t('[data-tft-plan-for]'))) {
    const deck = tftData.decks.find((x) => x.id === el.dataset.tftPlanFor);
    tftTab = 'planner';
    tftOpenDeck = deck ? deck.id : null;
    tftPlanResult = null;
    drawTft();
  } else if ((el = t('[data-tft-open]'))) { tftTab = 'comps'; tftOpenDeck = el.dataset.tftOpen; tftStage = 'final'; drawTft(); const row = $(`[data-deck="${CSS.escape(tftOpenDeck)}"]`); if (row) row.scrollIntoView({ block: 'nearest' }); }
  else if ((el = t('[data-tft-deck]'))) { tftOpenDeck = tftOpenDeck === el.dataset.tftDeck ? null : el.dataset.tftDeck; tftStage = 'final'; drawTft(); }
  else if ((el = t('[data-tft-have]'))) {
    const id = el.dataset.tftHave;
    tftHave.units = tftHave.units.includes(id) ? tftHave.units.filter((x) => x !== id) : [...tftHave.units, id];
    saveHave();
    drawTft();
    runPlan();
  } else if ((el = t('[data-tft-comp]'))) {
    const id = el.dataset.tftComp;
    if (el.dataset.d === '1') { if (tftHave.components.length < 20) tftHave.components.push(id); } else { const i = tftHave.components.indexOf(id); if (i >= 0) tftHave.components.splice(i, 1); }
    saveHave();
    drawTft();
    runPlan();
  } else if (t('[data-tft-clear]')) { tftHave.units = []; tftHave.components = []; saveHave(); tftPlanResult = null; drawTft(); }
  else if ((el = t('[data-tft-item]'))) selectTft('item', el.dataset.tftItem);
  else if ((el = t('[data-tft-unit]'))) selectTft('unit', el.dataset.tftUnit);
  else if ((el = t('[data-tft-augtier]'))) { tftAugTier = el.dataset.tftAugtier; drawTft(); }
  else if (t('[data-tft-reload]')) { tftData = null; loadTft(true); }
  else if (t('[data-tft-you]')) { tftYou = null; drawTft(); loadYou(); }
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'tftAugSearch') return;
  tftAugQuery = e.target.value;
  const pos = e.target.selectionStart;
  drawTft();
  const box = $('#tftAugSearch');
  if (box) { box.focus(); box.setSelectionRange(pos, pos); }
});
// A picture that fails to load falls back to the champion's or item's initials.
document.addEventListener('error', (e) => {
  if (e.target.tagName === 'IMG' && e.target.closest('.t-unit, .t-item, .t-trait, .t-aug, .t-augpick, .t-hexin')) e.target.remove();
}, true);
api.onTftPin((id) => { if (tftData) { tftData.pin = id; if (currentView === 'tft') drawTft(); } });
// The client is in a TFT lobby, queue or game: say so in the status pill, open the TFT tab once
// when that starts, and keep the tab's banner current.
function tftPill() {
  const pill = $('#clientPill');
  if (!pill || !(tftState.queue || tftState.inGame)) return;
  const what = tftState.inGame ? 'In game' : { Lobby: 'Lobby', Matchmaking: 'In queue', ReadyCheck: 'Match found' }[tftState.phase] || '';
  pill.lastElementChild.textContent = `TFT${what ? ` · ${what}` : ''}`;
}
api.onTftGame((s) => {
  const was = tftState;
  tftState = s || tftState;
  if ((tftState.queue && !was.queue) || (tftState.inGame && !was.inGame)) show('tft');
  else if (currentView === 'tft') drawTft();
  if (!tftState.queue && was.queue) renderStatusPill();
  tftPill();
});
api.onStatus(() => setTimeout(tftPill, 0));
api.tftState().then((s) => { if (s) { tftState = s; tftPill(); } });
// A new League patch: the comps and item stats describe the old one.
api.onPatchNew(() => { tftPlanResult = null; tftLoadedAt = 0; if (currentView === 'tft') loadTft(true); });
