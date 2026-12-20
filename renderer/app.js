const api = window.dw;
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// ---- Build override: user picks an alt build in champion select for the overlay ----
let _selBuildKey = null; // core IDs joined as "id1,id2,id3" — the active alt build
let _selBuildChampKey = null; // champ key the selection belongs to

// Inline onclick handlers are blocked by the page's Content-Security-Policy, so Use buttons are wired here.
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.alt-sel-btn');
  if (btn) selectAltBuild(btn);
});

function selectAltBuild(btn) {
  const core = btn.dataset.core.split(',').map(Number).filter(Boolean);
  const champKey = btn.dataset.ck;
  const role = btn.dataset.role;
  const label = btn.dataset.lbl;
  const selKey = btn.dataset.core;
  const toggling = _selBuildKey === selKey;

  _selBuildKey = toggling ? null : selKey;
  api.selectBuild(toggling ? null : champKey, toggling ? null : role, toggling ? null : core, toggling ? null : label).catch(() => {});

  // Update all Use buttons without a full re-render
  document.querySelectorAll('.alt-sel-btn').forEach((b) => {
    const active = !toggling && b.dataset.core === selKey;
    b.classList.toggle('active', active);
    b.textContent = active ? '✓ Active' : 'Use';
  });
  // Update the standard build "using alt" notice
  document.querySelectorAll('.std-build-notice').forEach((el) => {
    el.textContent = _selBuildKey ? `▼ Overlay: ${label}` : '';
    el.classList.toggle('on', !!_selBuildKey && !toggling);
  });
}

const SWATCHES = ['#36d1c4', '#7aa7ff', '#a970ff', '#ff5d8f', '#ff8a3d', '#e3c27a', '#3ee08f', '#e8eaf0'];
const ROLES = { top: 'Top', jungle: 'Jungle', middle: 'Mid', bottom: 'Bot', utility: 'Support' };
const PHASES = {
  None: ['Ready when you are', 'Queue up and DraftWise will follow you into champion select.'],
  Lobby: ['In the lobby', 'Start the queue when your party is ready.'],
  Matchmaking: ['Finding a match…', 'DraftWise jumps into champion select as soon as it starts.'],
  ReadyCheck: ['Match found!', 'Accept it in the League client.'],
  InProgress: ['Good luck out there', 'Your game is in progress.'],
  Reconnect: ['Reconnect to your game', 'Your game is still running.'],
  WaitingForStats: ['GG', 'Waiting for the post-game stats.'],
  PreEndOfGame: ['GG', 'Game over.'],
  EndOfGame: ['GG', 'Queue up again whenever you like.'],
};
const QUEUES = { 400: 'Normal Draft', 420: 'Ranked Solo/Duo', 430: 'Normal Blind', 440: 'Ranked Flex', 450: 'ARAM', 480: 'Swiftplay', 490: 'Quickplay', 700: 'Clash', 830: 'Co-op vs AI', 840: 'Co-op vs AI', 850: 'Co-op vs AI', 900: 'ARURF', 1700: 'Arena', 1900: 'URF' };
const TIER_COLOURS = { IRON: '#8a7a74', BRONZE: '#b47a58', SILVER: '#a7b1bc', GOLD: '#e3b64f', PLATINUM: '#52c2b4', EMERALD: '#36c77e', DIAMOND: '#7f9cff', MASTER: '#b36bff', GRANDMASTER: '#ef5b52', CHALLENGER: '#f4d47c' };

let config = {};
let data = null; // Riot static data bundle
const byKey = new Map();
const byId = new Map();
let status = { connected: false, phase: 'None', summoner: null };
let liveSession = null;
let demo = null; // preview session, when the preview is running
let advice = null; // in-game build advice while a game (or the in-game preview) runs
let adviceAt = 0;
let currentView = 'live';
let viewBeforeDetail = 'champs';

// ================= Helpers =================
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
let snackTimer;
function snack(msg, isError = false) {
  const el = $('#snack');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.remove('hidden');
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => el.classList.add('hidden'), 3800);
}
const setDot = (el, s) => (el.className = 'dot' + (s ? ' ' + s : ''));
function hexToRgb(hex) {
  const n = parseInt(String(hex).replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rankText = (r) => (r ? `${r.tier[0] + r.tier.slice(1).toLowerCase()}${['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(r.tier) ? '' : ' ' + r.division}` : 'Unranked');
const winRate = (r) => (r && r.wins + r.losses ? Math.round((r.wins / (r.wins + r.losses)) * 100) : null);
function ago(ts) {
  const d = (Date.now() - ts) / 1000;
  if (d < 3600) return `${Math.max(1, Math.floor(d / 60))}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
}
const fmtDuration = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// ================= Window & navigation =================
$('#winMin').addEventListener('click', () => api.minimize());
$('#winMax').addEventListener('click', () => api.maximize());
$('#winClose').addEventListener('click', () => api.close());
$('.titlebar').addEventListener('dblclick', (e) => !e.target.closest('button') && api.maximize());

function moveIndicator() {
  const railView = currentView === 'champ' ? 'champs' : currentView;
  const active = $(`.rail-item[data-view="${railView}"]`);
  if (!active) return;
  const ind = $('#railIndicator');
  ind.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.height = `${active.offsetHeight}px`;
}

function show(view) {
  if (view !== 'champ' && currentView !== 'champ') viewBeforeDetail = view;
  currentView = view;
  const railView = view === 'champ' ? 'champs' : view;
  $$('.rail-item').forEach((b) => b.classList.toggle('active', b.dataset.view === railView));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  moveIndicator();
  if (view === 'profile') renderProfile();
  if (view === 'settings') renderLeagueDisplay();
  if (view === 'tiers') renderTierList();
  if (view === 'patch') renderPatchNotes();
  if (view === 'lolpatch') renderLolPatch();
  if (view === 'tft' && typeof renderTft === 'function') renderTft();
  refreshArt();
}
$$('.rail-item').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-goto]');
  if (g) show(g.dataset.goto);
});
window.addEventListener('resize', moveIndicator);

// ================= Background art =================
let artChamp = null;
let detailChamp = null;
function refreshArt() {
  const champ = currentView === 'live' ? artChamp : currentView === 'champ' ? detailChamp : null;
  const hero = $('#backdropHero');
  const fill = $('#backdropFill');
  document.body.classList.toggle('dim', !champ);
  if (champ) {
    if (hero.getAttribute('src') !== champ.splash) hero.src = champ.splash;
    fill.style.backgroundImage = `url("${champ.splash}")`;
    hero.classList.add('on');
    fill.classList.add('on');
  } else {
    hero.classList.remove('on');
    fill.classList.remove('on');
  }
}

function showcaseHtml(champ, label = '', labelClass = '') {
  if (!champ) return `<div class="showcase-glow"></div><div class="showcase-empty">Hover a champion<br>in the League client</div>`;
  return `<div class="showcase-glow"></div><div class="showcase-card" data-champ="${champ.id}"><img src="${champ.loading}" alt="${esc(champ.name)}">${label ? `<div class="lock ${labelClass}">${esc(label)}</div>` : ''}</div>`;
}

// The cover leans gently toward the mouse.
document.addEventListener('mousemove', (e) => {
  if (config.reduceMotion) return;
  const card = document.querySelector('.view.active .showcase-card');
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty('--ry', `${-8 + ((e.clientX - (r.left + r.width / 2)) / innerWidth) * 18}deg`);
  card.style.setProperty('--rx', `${2 - ((e.clientY - (r.top + r.height / 2)) / innerHeight) * 12}deg`);
});

// ================= Rune rendering =================
function runePageCompact(page) {
  if (!page) return '';
  const perks = data.perks;
  const chip = (id, key = false) => (perks[id] ? `<span class="${key ? 'key' : ''}" title="${esc(perks[id].name)}${perks[id].desc ? ': ' + esc(String(perks[id].desc).replace(/<[^>]+>/g, '')) : ''}"><img src="${perks[id].icon}" alt="">${esc(perks[id].name)}</span>` : '');
  const tree = (styleId, ids, keyFirst) => `<div class="rc-tree">${perks[styleId] ? `<img class="rc-style" src="${perks[styleId].icon}" alt="" title="${esc(perks[styleId].name)}">` : ''}<div class="rune-chips">${ids.map((id, i) => chip(id, keyFirst && i === 0)).join('')}</div></div>`;
  const primary = page.perkIds.filter((id) => perks[id]?.styleId === page.primaryStyleId);
  const secondary = page.perkIds.filter((id) => perks[id]?.styleId === page.subStyleId);
  const shards = page.perkIds.filter((id) => perks[id]?.shard);
  return `<div class="rune-compact">${tree(page.primaryStyleId, primary, true)}${tree(page.subStyleId, secondary, false)}${shards.length ? `<div class="rc-shards">${shards.map((id) => `<span>${esc(perks[id].name)}</span>`).join('')}</div>` : ''}</div>`;
}

function runePageHtml(page) {
  if (!page) return '';
  const perks = data.perks;
  const primary = page.perkIds.filter((id) => perks[id]?.styleId === page.primaryStyleId);
  const secondary = page.perkIds.filter((id) => perks[id]?.styleId === page.subStyleId);
  const shards = page.perkIds.filter((id) => perks[id]?.shard);
  const rune = (id, key = false) => (perks[id] ? `<div class="rune ${key ? 'key' : ''}" title="${esc(perks[id].name)}${perks[id].desc ? ' - ' + esc(perks[id].desc.replace(/<[^>]+>/g, '')) : ''}"><img src="${perks[id].icon}" alt=""></div>` : '');
  const style = (id) => (perks[id] ? `<img class="style" src="${perks[id].icon}" alt="" title="${esc(perks[id].name)}">` : '');
  return `<div class="rune-page">
    <div class="rune-tree">${style(page.primaryStyleId)}${primary.map((id, i) => rune(id, i === 0)).join('')}</div>
    <div class="rune-sep"></div>
    <div class="rune-tree">${style(page.subStyleId)}${secondary.map((id) => rune(id)).join('')}</div>
    ${shards.length ? `<div class="rune-sep"></div><div class="shards">${shards.map((id) => `<span class="shard">${esc(perks[id].name)}</span>`).join('')}</div>` : ''}
  </div>`;
}

// A believable page built from Riot's rune data, for the preview.
function demoPages(champ) {
  const tag = champ.tags[0];
  const plan = { Mage: [8100, 8200], Assassin: [8100, 8200], Marksman: [8000, 8100], Fighter: [8000, 8400], Tank: [8400, 8300], Support: [8400, 8300] }[tag] || [8000, 8200];
  const st = (id) => data.styles.find((s) => s.id === id);
  const [p, s] = plan.map(st);
  return [0, 1].map((k) => {
    const keystone = p.slots[0][k] ?? p.slots[0][0];
    return {
      primaryStyleId: p.id,
      subStyleId: s.id,
      perkIds: [keystone, p.slots[1][0], p.slots[2][0], p.slots[3][0], s.slots[1][0], s.slots[2][0], 5008, 5008, 5011],
      keystoneName: data.perks[keystone]?.name || '',
    };
  });
}

// ================= Live: champion select =================
function parseSession(s) {
  const me = s.myTeam.find((p) => p.cellId === s.localPlayerCellId) || s.myTeam[0] || {};
  const actions = (s.actions || []).flat();
  const myPick = actions.find((a) => a.actorCellId === s.localPlayerCellId && a.type === 'pick');
  const champId = me.championId || me.championPickIntent || (myPick && myPick.championId) || 0;
  const locked = !!(me.championId && (!myPick || myPick.completed));
  const banIds = [...(s.bans?.myTeamBans || []), ...(s.bans?.theirTeamBans || []), ...actions.filter((a) => a.type === 'ban' && a.completed).map((a) => a.championId)];
  return {
    me,
    champ: byKey.get(champId) || null,
    locked,
    position: me.assignedPosition || '',
    allies: s.myTeam.map((p) => ({
      cellId: p.cellId,
      champ: byKey.get(p.championId || p.championPickIntent) || null,
      intent: !p.championId && !!p.championPickIntent,
      position: p.assignedPosition || '',
      puuid: p.puuid,
      name: p.gameName || p.summonerName || '',
      isMe: p.cellId === s.localPlayerCellId,
      demo: p.demo,
    })),
    enemies: (s.theirTeam || []).map((p) => ({ champ: byKey.get(p.championId || p.championPickIntent) || null, intent: !p.championId, position: p.assignedPosition || '' })),
    bans: [...new Set(banIds.filter((id) => id > 0))].map((id) => byKey.get(id)).filter(Boolean),
    timerPhase: s.timer?.phase || '',
    timeLeft: s.timer?.adjustedTimeLeftInPhase || 0,
  };
}

let deadline = 0;
let timerPhase = '';
setInterval(() => {
  const el = $('#csTimer');
  if (el) el.textContent = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) + 's';
}, 250);

const players = new Map(); // puuid -> info promise result
function playerInfo(puuid) {
  if (!puuid || players.has(puuid)) return players.get(puuid);
  players.set(puuid, null);
  api.player(puuid).then((r) => {
    if (r.ok) players.set(puuid, r.data);
    renderLive();
  });
  return null;
}

let runeKey = '';
let runePages = [];
let runeIndex = 0;
let runeLoading = false;
const imported = new Set();

async function loadRunes(champ, position) {
  const key = champ ? `${champ.key}:${position}:${laneOppKey}:${demo ? 'demo' : 'live'}` : '';
  if (key === runeKey) return;
  runeKey = key;
  runePages = [];
  runeIndex = 0;
  if (!champ) return renderRunes();
  if (demo) {
    runePages = demoPages(champ);
    return renderRunes();
  }
  runeLoading = true;
  renderRunes();
  const r = await api.runes(champ.key, position, laneOppKey);
  if (key !== runeKey) return;
  runeLoading = false;
  const seen = new Set();
  runePages = (r.ok ? r.data : []).filter((pg) => {
    const k = pg.perkIds.join(',');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  renderRunes();
  maybeAutoImport();
}

// Skill order for the champion you're on, under the runes.
let skillLineKey = '';
async function updateSkillLine(p) {
  // Shown once you've locked in (while you're still choosing, best picks need the room).
  const key = p.champ && p.locked ? `${p.champ.id}|${p.position}` : '';
  if (key === skillLineKey) return;
  skillLineKey = key;
  if (!key) { fillCard('skillCard', ''); return; }
  const plan = await api.skillPlan(p.champ.id, p.position);
  if (key !== skillLineKey || !plan) return;
  // Its own small card: max order, the first levels, and where the order comes from.
  fillCard('skillCard', `${cardHead('Skill order', `max <b>${plan.maxOrder.join(' › ')}</b>`)}${skillStripHtml({ ...plan, level: 0 })}<small class="sub" style="margin:0">${esc(SKILL_SOURCE(plan))}</small>`);
}

// Rune tweaks against the enemy team, from what their kits do.
let runeTweak = null;
let tweakKey = '';
async function updateRuneTweak(p) {
  const ids = p.enemies.filter((e) => e.champ).map((e) => e.champ.id);
  const key = ids.join(',');
  if (key === tweakKey) return;
  tweakKey = key;
  const kits = ids.length ? await api.kits(ids) : {};
  const cc = ids.filter((id) => kits[id] && kits[id].hardCc.length);
  const count = ids.reduce((n, id) => n + (kits[id] ? kits[id].hardCc.length : 0), 0);
  runeTweak = count >= 4 ? { shard: 5013, text: `Tenacity shard vs ${count} crowd-control abilities (${cc.map((id) => byId.get(id).name).slice(0, 3).join(', ')})` } : null;
  renderRunes();
}
function tweaked(page) {
  if (!page || !runeTweak || !config.runeTweaks) return page;
  const ids = page.perkIds.slice();
  const last = ids.length - 1;
  if (![5011, 5001].includes(ids[last])) return page;
  ids[last] = runeTweak.shard;
  return { ...page, perkIds: ids, tweakedBy: runeTweak.text };
}

function renderRunes() {
  const champ = currentParsed?.champ;
  $('#runesTitle').textContent = champ ? `Runes for ${champ.name}` : 'Recommended runes';
  const cur = runePages[runeIndex];
  $('#runesTitle').title = '';
  $('#runesSource').textContent = demo ? 'Preview: in a real game these are the pages that win your matchup' : cur && cur.source && cur.source !== 'Riot' ? `${cur.source}${cur.winRate ? ` · ${pctText(cur.winRate)} win rate over ${cur.games.toLocaleString('en-US')} games` : ''}` : "Riot's recommended page for your champion and role";
  $('#autoImport').checked = !!config.autoImportRunes;
  $('#importBtn').disabled = !runePages.length;
  const srcLabel = (p) => (p.kind === 'matchup' ? 'Matchup' : p.kind === 'meta' ? 'Meta' : p.kind === 'riot' ? 'Riot' : '');
  setHTML($('#runeTabs'), champ && runePages.length > 1
    ? runePages.map((p, i) => `<button class="seg-btn ${i === runeIndex ? 'active' : ''}" data-rune="${i}" title="${esc(p.source || '')}">${esc(p.keystoneName || `Page ${i + 1}`)}${p.winRate != null ? `<span class="rune-tab-wr ${p.winRate >= 0.52 ? 'good-wr' : p.winRate <= 0.48 ? 'bad-wr' : ''}">${pctText(p.winRate)}</span>` : ''}${srcLabel(p) ? `<small>${srcLabel(p)}</small>` : ''}</button>`).join('')
    : '');
  setHTML($('#runePage'), !champ
    ? '<div class="runes-empty">Hover a champion to see runes.</div>'
    : runeLoading
    ? '<div class="runes-empty">Loading runes from the League client…</div>'
    : runePages.length
    ? runePageCompact(tweaked(runePages[runeIndex]))
    : '<div class="runes-empty">No recommended page for this champion and role.</div>');
  setHTML($('#runesWhy'), champ && runePages.length ? runesWhyHtml(tweaked(runePages[runeIndex])) : '');
  const tp = runePages.length && champ ? tweaked(runePages[runeIndex]) : null;
  $('#runeTweak').classList.toggle('hidden', !(tp && tp.tweakedBy));
  if (tp && tp.tweakedBy) setHTML($('#runeTweak'), `<b>Matchup tweak:</b> ${esc(tp.tweakedBy)}`);
}
$('#runeTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rune]');
  if (!b) return;
  runeIndex = Number(b.dataset.rune);
  renderRunes();
});

async function importRunes(auto = false) {
  const champ = currentParsed?.champ;
  const page = tweaked(runePages[runeIndex]);
  if (!champ || !page) return;
  const label = `${champ.name}${currentParsed.position ? ' ' + ROLES[currentParsed.position] : ''}`;
  if (demo) {
    snack(`Preview: imported "${page.keystoneName}" runes${spellsReady() ? ` and ${spellNames(buildSpells)}` : ''} for ${champ.name}. In a real game they go straight into your client.`);
    return;
  }
  const [r, sp] = await Promise.all([api.importRunes(page, label), importSpells()]);
  if (!r.ok) return snack(r.error, true);
  const spellText = sp && sp.ok ? ` + ${spellNames(buildSpells)}` : '';
  snack(`${auto ? 'Auto-imported' : 'Imported'} ${page.keystoneName || 'runes'}${spellText} for ${champ.name}`);
  if (sp && !sp.ok) snack(`Runes imported, but spells couldn't be set: ${sp.error}`, true);
}

// The summoner spells of the build on screen (matchup build once the opponent is known).
let buildSpells = [];
let buildSpellsFor = null; // champion key the spells belong to
let spellsSetFor = '';
const spellNames = (ids) => ids.map((id) => data?.summonerSpells[id]?.name).filter(Boolean).join(' + ');
const spellsReady = () => config.importSpells !== false && buildSpells.length >= 2 && buildSpellsFor === currentParsed?.champ?.key;
async function importSpells() {
  if (!spellsReady()) return null;
  if (demo) return { ok: true, demo: true };
  const r = await api.setSpells(buildSpells);
  if (r.ok) spellsSetFor = spellsKey();
  return r;
}
const spellsKey = () => `${currentParsed?.champ?.key}:${currentParsed?.position}:${buildSpells.join(',')}:${demo ? 'demo' : 'live'}`;

function maybeAutoImport() {
  const p = currentParsed;
  if (!p?.champ || !p.locked || !config.autoImportRunes || !runePages.length) return;
  const key = `${p.champ.key}:${p.position}:${laneOppKey}:${demo ? 'demo' : 'live'}`;
  if (imported.has(key)) return maybeAutoSpells();
  imported.add(key);
  importRunes(true);
}
// Runes often import before the build (and its spells) has loaded: set the spells once they arrive,
// and again if the recommendation changes when the lane opponent is confirmed.
async function maybeAutoSpells() {
  const p = currentParsed;
  if (!p?.champ || !p.locked || !config.autoImportRunes || !spellsReady() || spellsSetFor === spellsKey()) return;
  spellsSetFor = spellsKey();
  const r = await importSpells();
  if (r && r.ok) snack(`${demo ? 'Preview: set' : 'Set'} ${spellNames(buildSpells)} for ${p.champ.name}`);
  else if (r) snack(`Couldn't set summoner spells: ${r.error}`, true);
}

$('#importBtn').addEventListener('click', () => importRunes(false));
$('#autoImport').addEventListener('change', async (e) => {
  config = await api.setConfig({ autoImportRunes: e.target.checked });
  syncSettings();
  maybeAutoImport();
});

let currentParsed = null;
let lastShowcase = '';

function renderSelect(session) {
  const p = parseSession(session);
  currentParsed = p;
  if (p.timerPhase !== timerPhase || Math.abs(deadline - (Date.now() + p.timeLeft)) > 1500) deadline = Date.now() + p.timeLeft;
  timerPhase = p.timerPhase;

  const phaseLabel = { PLANNING: 'Planning', BAN_PICK: 'Picks & bans', FINALIZATION: 'Finalizing' }[p.timerPhase] || 'Champion select';
  setHTML($('#csChips'), [
    demo ? '<button class="chip chip-warn" id="exitPreview" title="Exit preview">Preview · Exit</button>' : '',
    p.position ? `<span class="chip chip-accent">${ROLES[p.position] || p.position}</span>` : '',
    `<span class="chip">${phaseLabel} · <span id="csTimer">${Math.ceil(p.timeLeft / 1000)}s</span></span>`,
    p.champ ? (p.locked ? '<span class="chip chip-good">Locked in</span>' : '<span class="chip">Hovering</span>') : '',
    patchChip(p.champ, true),
    laneOppKey ? patchChip(byKey.get(laneOppKey), false) : '',
    sessionChip(),
    focusChip(),
  ].join(''));
  $('#csTitle').textContent = p.champ ? p.champ.name : 'Pick a champion';
  $('#csSub').textContent = p.champ ? p.champ.title : 'Hover a champion in the League client to see runes.';
  $('#csSub').classList.toggle('dim', !p.champ);

  const showKey = p.champ ? `${p.champ.id}:${p.locked}` : 'none';
  if (showKey !== lastShowcase) {
    const swapped = lastShowcase && lastShowcase.split(':')[0] !== (p.champ?.id || 'none');
    lastShowcase = showKey;
    $('#csShowcase').innerHTML = showcaseHtml(p.champ, p.champ ? (p.locked ? 'Locked in' : 'Hovering') : '', p.locked ? 'locked' : 'hover');
    if (swapped) $('#csShowcase .showcase-card')?.classList.add('swap');
  }

  const posOrder = ['top', 'jungle', 'middle', 'bottom', 'utility'];
  setHTML($('#allyTeam'), '<div class="team-label">Your team</div>' + p.allies.map((a) => {
    const info = a.demo || playerInfo(a.puuid) || null;
    const name = a.isMe ? (status.summoner?.gameName || info?.name || 'You') : info?.name || a.name || 'Teammate';
    const solo = info?.ranked?.solo;
    // The client only gives other players' wins (not losses), so their win rate comes from their
    // season profile when their name is visible, and is left out otherwise.
    const wr = a.isMe ? winRate(solo) : null;
    const season = info?.season;
    const q = season && (season.solo || season.flex);
    const onChamp = season && a.champ ? season.champs[a.champ.key] : null;
    const wrs = [wr != null ? `${wr}%` : q ? `${Math.round((q.wins / Math.max(1, q.wins + q.losses)) * 100)}%` : '', onChamp && onChamp.games ? `${Math.round((onChamp.wins / onChamp.games) * 100)}% on ${esc(a.champ.name)} (${onChamp.games})` : ''].filter(Boolean).join(' · ');
    const rank = info ? `<span class="tier" style="color:${solo ? TIER_COLOURS[solo.tier] : 'inherit'}">${rankText(solo)}</span>${wrs ? ` · ${wrs}` : ''}` : ROLES[a.position] || '';
    return `<div class="player ${a.isMe ? 'me' : ''}">
      ${a.champ ? `<img class="${a.intent ? 'intent' : ''}" src="${a.champ.icon}" alt="">` : '<div class="blank"></div>'}
      <div class="p-main"><b>${esc(name)}</b><small>${ROLES[a.position] ? ROLES[a.position] + ' · ' : ''}${rank}</small></div>
    </div>`;
  }).join(''));
  const bansHtml = p.bans.length ? `<span class="ban-icons" title="Bans">${p.bans.map((c) => `<img src="${c.icon}" alt="${esc(c.name)}" title="${esc(c.name)}">`).join('')}</span>` : '';
  setHTML($('#enemyTeam'), `<div class="team-label">${bansHtml}Enemy team</div>` + Array.from({ length: Math.max(5, p.enemies.length) }, (_, i) => p.enemies[i] || {}).slice(0, 5).map((e) =>
    `<div class="player">${e.champ ? `<img class="${e.intent ? 'intent' : ''}" src="${e.champ.icon}" alt="${esc(e.champ.name)}" title="${esc(e.champ.name)}">` : '<div class="blank"></div>'}</div>`
  ).join(''));
  setHTML($('#bans'), '');

  updateMatchups(p);
  updateRuneTweak(p);
  updateSkillLine(p);
  artChamp = p.champ;
  refreshArt();
  loadRunes(p.champ, p.position);
  renderRunes();
  maybeAutoImport();
}

// ---- Win-rate data in champion select ----
let statsSummary = { has: false };
let matchupKey = '';
const prewarmDone = new Set(); // "champKey|role" pairs whose counter data has been pre-fetched
const wrClass = (x) => (x >= 0.52 ? 'good-wr' : x <= 0.48 ? 'bad-wr' : '');
const pctText = (x) => `${(x * 100).toFixed(1)}%`;
// OP.GG rounds some numbers to whole percents; show those without a precision that isn't there.
const pctSmart = (x) => (Math.abs(x * 100 - Math.round(x * 100)) < 0.05 ? `${Math.round(x * 100)}%` : pctText(x));

const signed = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}`;
const record = (r) => `${r.wins}-${r.games - r.wins}`;
let personalGames = 0;
let laneOppKey = 0; // the enemy laner in champion select, once known (runes follow the matchup)
const tipsCache = new Map();
async function enemyTips(champ) {
  if (!tipsCache.has(champ.id)) tipsCache.set(champ.id, api.champion(champ.id).then((d) => d?.enemytips || []).catch(() => []));
  return tipsCache.get(champ.id);
}
// Same reading as the in-game advisor: ability text plus Riot's attack/magic ratings for the champion.
function damageLabel(kit, champ) {
  const { magic = 0, physical = 0 } = kit.dmg || {};
  const text = (magic - physical) / (magic + physical + 1);
  const rating = champ && champ.info ? (champ.info.magic - champ.info.attack) / 10 : 0;
  const lean = text * 0.6 + rating;
  return lean > 0.15 ? 'magic damage' : lean < -0.15 ? 'physical damage' : 'mixed damage';
}

// Champion select: who you're laning against, the best picks into them (global counters plus your
// own champions), your record in the matchup, ban ideas, and how to play it.
// Once you're locked in, put the build (for this matchup when known) into the in-game shop.
const itemsImported = new Set();
async function maybeImportItems(p, role) {
  if (!p.champ || !p.locked || !role || !config.autoImportItems) return;
  const key = `${p.champ.key}:${role}:${laneOppKey}:${demo ? 'demo' : 'live'}`;
  if (itemsImported.has(key)) return;
  itemsImported.add(key);
  const vs = laneOppKey && byKey.get(laneOppKey) ? ` vs ${byKey.get(laneOppKey).name}` : '';
  if (demo) return snack(`Preview: the ${p.champ.name}${vs} build would now be in your in-game shop (DraftWise item set).`);
  const r = await api.importItems(p.champ.key, role, laneOppKey);
  if (r.ok) snack(`Build added to your shop: ${r.data.title}`);
  else snack(`Couldn't add the item set: ${r.error}`, true);
}

// The blind-pick plan: right away if it's ready, otherwise worked out in the background and the
// panel redrawn when it arrives (the rest of champion select never waits for it).
const blindPlans = new Map();
const whyData = new Map(); // "pick|opp|role" -> why a pick counters an opponent (null while loading)
const whyOpen = new Set(); // which explanations are open
function blindFor(role, taken, pool) {
  const key = `${role}|${[...taken].sort().join(',')}|${pool.join(',')}`;
  if (blindPlans.has(key)) return blindPlans.get(key);
  blindPlans.set(key, null);
  api.metaBlind(role, taken, pool).then((plan) => {
    blindPlans.set(key, plan);
    if (plan && currentParsed) { matchupKey = ''; renderLive(); }
  }).catch(() => blindPlans.delete(key));
  return null;
}

// Your coach pool for a role: right away if known; otherwise fetched in the background and the
// panel redrawn when it arrives (champion select never waits for it).
const coachRoles = new Map();
function coachFor(role) {
  if (coachRoles.has(role)) return coachRoles.get(role) || [];
  coachRoles.set(role, null);
  api.coachRole(role).then((keys) => {
    coachRoles.set(role, keys || []);
    if (keys && keys.length && currentParsed) {
      matchupKey = '';
      renderLive();
    }
  }).catch(() => coachRoles.delete(role));
  return [];
}

// Champion select board: one card per question (your lane, best picks, team, bans, duo), filled from
// OP.GG, your games and the champions' kits.
function fillCard(id, html) {
  const el = $(`#${id}`);
  if (!el) return;
  setHTML(el, html || '');
  el.classList.toggle('hidden', !html);
}
const cardHead = (title, meta = '') => `<div class="card-head"><h4>${title}</h4>${meta ? `<span class="card-meta">${meta}</span>` : ''}</div>`;
const champCell = (ch, extra = '', below = '') => `<span class="r-champ"><img src="${ch.icon}" alt=""><span class="r-stack"><span class="r-name"><b>${esc(ch.name)}</b>${extra}</span>${below ? `<small class="r-reason">${esc(below)}</small>` : ''}</span></span>`;

// ---- Build card: visual icon grid with win rates (u.gg / op.gg style) ----
function buildWhyHtml(title, w, m, champKey, role, teamSec = '') {
  if (!w) return '';
  const it = (id) => (data && data.items[id]) || null;
  const itIcon = (id, tip = '') => { const x = it(id); return x ? `<img src="${x.icon}" alt="" title="${tip || esc(x.name)}">` : ''; };
  const wrBadge = (win, cls = '') => win != null ? `<span class="bw-wr ${win >= 0.53 ? 'good-wr' : win <= 0.47 ? 'bad-wr' : ''}${cls ? ' ' + cls : ''}">${pctText(win)}</span>` : '';
  const gCount = (g) => g >= 1000 ? `${(g / 1000).toFixed(0)}k` : String(g);
  const spells = (m && m.spells ? m.spells : []).map((k) => data && data.summonerSpells[k]).filter(Boolean);

  // Matchup win rate banner
  const winBanner = m && m.winRate != null && m.games >= 50 ? (() => {
    const wr = m.winRate;
    const cls = wr >= 0.52 ? 'good' : wr <= 0.48 ? 'bad' : 'even';
    const note = wr >= 0.54 ? 'Favored — play aggressive, snowball item leads early.' : wr <= 0.46 ? 'Tough matchup — build defensively, scale into later items.' : 'Even matchup — item choices and execution decide the game.';
    return `<div class="build-matchup-banner ${cls}"><span class="build-wr-num">${pctText(wr)}</span><div class="build-wr-right"><span class="build-wr-games">${m.games >= 1000 ? (m.games / 1000).toFixed(1) + 'k' : m.games} Emerald+ games</span><span class="build-wr-note">${esc(note)}</span></div></div>`;
  })() : '';

  // Summoner spells row
  const spellRow = spells.length ? `<div class="build-spell-row">${spells.map((s) => `<span class="spell-chip" title="${esc(s.name)}"><img src="${s.icon}" alt=""><b>${esc(s.name)}</b></span>`).join('')}${m && m.spellWin != null ? wrBadge(m.spellWin, 'spell-wr') : ''}</div>` : '';

  // Starting items
  const startSec = w.start.length ? (() => {
    const icons = w.start.map((r) => itIcon(r.id, r.why ? `${r.name}: ${r.why}` : r.name)).join('');
    const tip = w.start.map((r) => r.why).filter(Boolean)[0] || '';
    const stat = m && m.starterWin != null ? `${wrBadge(m.starterWin)} <span class="bw-games">${m.starterGames ? gCount(m.starterGames) + ' games' : ''}</span>` : (w.startData ? `<span class="bw-games">${esc(w.startData)}</span>` : '');
    return `<div class="build-sec"><div class="build-sec-head">Starting items ${stat}</div><div class="item-strip">${icons}</div>${tip ? `<div class="item-tip">${esc(tip)}</div>` : ''}</div>`;
  })() : '';

  // Core items: numbered path
  const coreSec = w.core.length ? (() => {
    const coreWrBadge = m && m.coreWin != null ? `${wrBadge(m.coreWin)} <span class="bw-games">${m.coreGames ? gCount(m.coreGames) + ' games' : ''}</span>` : '';
    const steps = w.core.map((r, i) => {
      const x = it(r.id);
      const tip = r.why ? r.why : (x ? x.name : '');
      return `<div class="core-step" title="${esc(tip)}">${itIcon(r.id)}<span class="core-num">${i + 1}</span>${x ? `<span class="core-name">${esc(x.name)}</span>` : ''}</div>${i < w.core.length - 1 ? '<span class="core-arrow">›</span>' : ''}`;
    }).join('');
    const stdNotice = `<span class="std-build-notice${_selBuildKey ? ' on' : ''}">${_selBuildKey ? '▼ Overlay uses an alt build' : ''}</span>`;
    const share = m && m.corePick >= 0.01 ? `<span class="bw-games">built by ${Math.round(m.corePick * 100)}% of players</span>` : '';
    return `<div class="build-sec"><div class="build-sec-head">Most popular build ${coreWrBadge} ${share} ${stdNotice}</div><div class="core-path">${steps}</div></div>`;
  })() : '';

  // Boots options with win rates
  const bootsSec = (() => {
    const bootsData = m && m.bootsData && m.bootsData.length ? m.bootsData : null;
    if (bootsData) {
      const opts = bootsData.filter((b) => it(b.id)).slice(0, 3).map((b) => {
        const x = it(b.id);
        return `<div class="boot-opt" title="${esc(x.name)}">${itIcon(b.id)}<span class="boot-name">${esc(x.name.replace(/ of .*/i, '').replace('Boots', '').trim() || x.name)}</span>${wrBadge(b.win)}</div>`;
      }).join('');
      return opts ? `<div class="build-sec"><div class="build-sec-head">Boots</div><div class="boots-row">${opts}</div></div>` : '';
    }
    if (w.boots) {
      const x = it(w.boots.id);
      const alt = w.bootsAlt && it(w.bootsAlt.id);
      return `<div class="build-sec"><div class="build-sec-head">Boots</div><div class="boots-row"><div class="boot-opt">${itIcon(w.boots.id)}<span class="boot-name">${x ? esc(x.name) : ''}</span></div>${alt ? `<div class="boot-opt boot-alt"><span class="bw-games">or vs CC:</span>${itIcon(w.bootsAlt.id)}<span class="boot-name">${esc(alt.name)}</span></div>` : ''}</div></div>`;
    }
    return '';
  })();

  // 4th / 5th / 6th item slots
  const laterSec = (() => {
    const later = m && m.later ? m.later : null;
    if (!later || later.every((slot) => !slot.length)) {
      // Fall back to situational from why
      if (!w.situational || !w.situational.length) return '';
      const rows = w.situational.slice(0, 4).map((r) => {
        const x = it(r.id);
        return `<div class="sit-item" title="${esc(r.why || '')}">${itIcon(r.id)}<span class="sit-name">${x ? esc(x.name) : ''}</span><span class="sit-why">${esc(r.why || '')}</span></div>`;
      }).join('');
      return `<div class="build-sec"><div class="build-sec-head">Situational</div><div class="sit-list">${rows}</div></div>`;
    }
    const labels = ['4th item', '5th item', '6th item'];
    const cols = later.map((slot, si) => {
      if (!slot.length) return '';
      const rows = slot.filter((s) => it(s.id)).slice(0, 3).map((s) => {
        const x = it(s.id);
        return `<div class="slot-opt" title="${esc(x.name)}">${itIcon(s.id)}<div class="slot-info">${wrBadge(s.win)}<span class="bw-games">${gCount(s.games)}</span></div></div>`;
      }).join('');
      return rows ? `<div class="slot-col"><div class="slot-label">${labels[si]}</div>${rows}</div>` : '';
    }).filter(Boolean).join('');
    return cols ? `<div class="build-sec"><div class="build-sec-head">Complete your build</div><div class="slot-grid">${cols}</div></div>` : '';
  })();

  // Strong vs / Weak vs: blind mode matchup overview
  const strongWeakSec = (() => {
    if (!m || !m.strong || !m.weak) return '';
    const ck = new Map(Object.values(data && data.champions || {}).map((c) => [Number(c.key), c]));
    const strongList = (m.strong || []).filter((s) => s.winRate != null && s.winRate >= 0.52 && ck.has(s.championId)).slice(0, 6);
    const weakList = (m.weak || []).filter((s) => s.winRate != null && s.winRate <= 0.48 && ck.has(s.championId)).slice(0, 6);
    if (!strongList.length && !weakList.length) return '';
    const iconRow = (list, cls) => list.map((s) => {
      const ch = ck.get(s.championId);
      return ch ? `<span class="sw-icon ${cls}" title="${esc(ch.name)}: ${pctText(s.winRate)} WR"><img src="${ch.icon}" alt="${esc(ch.name)}"><span class="sw-wr">${pctText(s.winRate)}</span></span>` : '';
    }).join('');
    return `<div class="build-sec strong-weak-sec"><div class="build-sec-head">Matchup overview</div>${strongList.length ? `<div class="sw-row"><span class="sw-label good">You beat</span><div class="sw-icons">${iconRow(strongList, 'good')}</div></div>` : ''}${weakList.length ? `<div class="sw-row"><span class="sw-label bad">Watch out</span><div class="sw-icons">${iconRow(weakList, 'bad')}</div></div>` : ''}</div>`;
  })();

  // Skill order section
  const skillSec = (() => {
    const sk = m && m.skills;
    if (!sk) return '';
    const letters = sk.order.split('');
    const cnt = { Q: 0, W: 0, E: 0 };
    letters.filter((k) => k !== 'R').forEach((k) => { if (cnt[k] !== undefined) cnt[k]++; });
    const maxOrder = ['Q', 'W', 'E'].sort((a, b) => cnt[b] - cnt[a]);
    const alts = (m.skillOptions || []).filter((s) => s.order !== sk.order && s.games >= 500).slice(0, 1).map((s) => {
      const c2 = { Q: 0, W: 0, E: 0 };
      s.order.split('').filter((k) => k !== 'R').forEach((k) => { if (c2[k] !== undefined) c2[k]++; });
      const ord2 = ['Q', 'W', 'E'].sort((a, b) => c2[b] - c2[a]).join('>');
      return `<span class="bw-games sk-alt">or ${ord2} ${pctText(s.winRate)}</span>`;
    }).join('');
    const pills = maxOrder.map((k) => `<span class="sp-key">${k}</span>`).join('<span class="sp-arr">›</span>');
    return `<div class="build-sec"><div class="build-sec-head">Skill priority ${wrBadge(sk.winRate)} <span class="bw-games">${gCount(sk.games)} games</span>${alts}</div><div class="skill-prio-row">${pills} <span class="bw-games">max order → R when available</span></div></div>`;
  })();

  // Alternative build sections — tier (Diamond+/Master+) and curated off-meta picks
  const altBuildsSec = (() => {
    const alts = m && m.altBuilds;
    if (!alts || !alts.length) return '';
    return alts.map((alt) => {
      // Filter to only resolvable items first so numbering is always 1, 2, 3…
      const validCore = (alt.core || []).filter((id) => it(id));
      const iconRow = validCore.map((id, i) => {
        const x = it(id);
        return `<div class="core-step" title="${esc(x.name)}">${itIcon(id)}<span class="core-num">${i + 1}</span><span class="core-name">${esc(x.name)}</span></div>${i < validCore.length - 1 ? '<span class="core-arrow">›</span>' : ''}`;
      }).join('');
      if (!iconRow) return '';
      const isCurated = alt.source === 'curated';
      const cls = isCurated ? 'alt-build-sec curated' : 'alt-build-sec';
      const typeTag = isCurated
        ? `<span class="ab-type-tag curated">OFF-META</span>`
        : alt.source === 'path' ? `<span class="ab-type-tag tier">OTHER PATH</span>` : alt.source === 'win' ? `<span class="ab-type-tag tier">Best record</span>` : `<span class="ab-type-tag tier">HIGH-ELO</span>`;
      const labelHtml = `<span class="alt-build-label ${isCurated ? 'curated' : ''}">${esc(alt.label)}</span>`;
      const statHtml = isCurated
        ? (alt.note ? `<span class="alt-build-note">${esc(alt.note)}</span>` : '')
        : (alt.coreWin != null ? `${wrBadge(alt.coreWin)} <span class="bw-games">${alt.coreGames ? gCount(alt.coreGames) + ' games' : ''}</span>` : '');
      const coreKey = alt.core.join(',');
      const isActive = _selBuildKey === coreKey;
      const useBtn = champKey ? `<button class="alt-sel-btn${isActive ? ' active' : ''}" data-core="${coreKey}" data-ck="${champKey}" data-role="${esc(role || '')}" data-lbl="${esc(alt.label)}">${isActive ? '✓ Active' : 'Use'}</button>` : '';
      return `<div class="build-sec ${cls}"><div class="build-sec-head"><div class="ab-label-group">${typeTag}${labelHtml}${alt.note ? `<span class="alt-build-note">${esc(alt.note)}</span>` : ''}</div><div class="ab-meta">${isCurated ? '' : statHtml} ${useBtn}</div></div><div class="core-path">${iconRow}</div></div>`;
    }).filter(Boolean).join('');
  })();

  const spellMeta = spells.length ? `<span class="why-spells">${spells.map((s) => `<img src="${s.icon}" alt="" title="${esc(s.name)}">`).join('')}${esc(spells.map((s) => s.name).join(' + '))}</span>` : 'what to buy and why';
  const body = [strongWeakSec, winBanner, spellRow, startSec, coreSec, teamSec, skillSec, bootsSec, laterSec, altBuildsSec].filter(Boolean).join('');
  return body ? `${cardHead(title, spellMeta)}${body}` : '';
}

// ---- Build card: items that answer their whole team, under the core build ----
function teamCountersHtml(t, enemyCount) {
  if (!t || !t.needs || !t.needs.length || !data) return '';
  const rows = t.needs.map((n) => {
    const items = n.items.map((x) => {
      const it = data.items[x.id];
      if (!it) return '';
      const note = x.inCore ? '<span class="tc-note in">in your core</span>' : x.rare ? '<span class="tc-note">rarely built here</span>' : x.win != null && x.games ? `<span class="bw-wr ${x.win >= 0.53 ? 'good-wr' : x.win <= 0.47 ? 'bad-wr' : ''}">${pctText(x.win)}</span>` : '';
      return `<span class="tc-item" title="${esc(it.name)}${x.games ? ` · ${x.games.toLocaleString('en-US')} games on this champion` : ''}"><img src="${it.icon}" alt=""><span class="tc-name">${esc(it.name)}</span>${note}</span>`;
    }).filter(Boolean).join('');
    return items ? `<div class="tc-row"><div class="tc-what"><b>${esc(n.title)}</b><small>${esc(n.why)}</small>${(n.also || []).map((a) => `<small class="tc-also">Also covers ${esc(a)}</small>`).join('')}</div><div class="tc-items">${items}</div></div>` : '';
  }).filter(Boolean).join('');
  return rows ? `<div class="build-sec tc-sec"><div class="build-sec-head">Counter their team <span class="bw-games">from their ${enemyCount} pick${enemyCount === 1 ? '' : 's'} so far</span></div>${rows}<p class="tc-foot">Swap one of these in after your first two core items, or sooner if that threat is ahead.</p></div>` : '';
}

// ---- Best picks: one line on why each one works ----
function pickReason(c, ch, kit, opp, oppKit, role) {
  const bits = [];
  if (!opp && c.blind) {
    bits.push(`${pctText(c.blind.fieldWinRate)} against the likely ${ROLES[role] || role}s`);
    if (c.blind.worst && byKey.get(c.blind.worst.championId)) bits.push(`worst case ${byKey.get(c.blind.worst.championId).name} ${pctText(c.blind.worst.winRate)}`);
  }
  const games = opp && c.g && c.g.games >= 100 ? `${c.g.games.toLocaleString('en-US')} games` : '';
  if (!opp && c.l) bits.push(`${pctSmart(c.l.winRate)} win rate this patch`);
  if (opp && kit && oppKit) {
    const oppType = damageLabel(oppKit, opp);
    if (role !== 'jungle' && kit.ranged && !oppKit.ranged) bits.push(`outranges ${opp.name}`);
    if (kit.hardCc.length >= 2 && (opp.tags.includes('Assassin') || opp.tags.includes('Fighter') || oppKit.stealth.length)) bits.push(`${kit.hardCc.length} hard CC to lock ${opp.name} down`);
    if ((ch.tags.includes('Tank') || ch.info.defense >= 7) && oppType === 'physical damage') bits.push('tanky into physical damage');
    if (kit.shields.length && opp.tags.includes('Assassin')) bits.push(`${/shield/i.test(kit.shields[0]) ? kit.shields[0] : kit.shields[0] + ' shield'} blunts ${opp.name}'s burst`);
    if (kit.heals.length && oppKit.ranged && !kit.ranged) bits.push(`heals back ${opp.name}'s poke`);
  }
  if (c.you) bits.push(`you're ${record(c.you)} on ${ch.name}`);
  return [...bits.slice(0, games ? 2 : 3), games].filter(Boolean).join(' · ');
}

const blindList0 = (list) => list.some((c) => c.blind);
// ---- Counters: the full explanation behind a pick ----
const whyAuto = new Set();
function whyBodyHtml(wk) {
  const w = whyData.get(wk);
  if (w === undefined || w === null) return '<div class="skeleton"></div><div class="skeleton short"></div>';
  if (w === false) return '<p class="why-none">Couldn\'t load this matchup just now. Close and open it to try again.</p>';
  const group = (title, cls, rows) => (rows && rows.length ? `<div class="why-group ${cls}"><h5>${title}</h5><ul>${rows.map((r) => `<li>${esc(r.text)}</li>`).join('')}</ul></div>` : '');
  const html = group('Why it works', 'good', w.why) + group('How to play it', 'play', w.how) + group('Watch out for', 'warn', w.watch) + planHtml(w.plan, wk);
  return html || '<p class="why-none">There aren\'t enough games in this matchup yet to say more than the win rate.</p>';
}

// ---- Counters: the plan to win the matchup (runes, spells, items, skills) ----
// From counterPlan in main.js: runes and items from the same games, the page checked to fit the
// build and the champion. Every number shows the games behind it.
function planHtml(plan, wk) {
  if (!plan || !data) return '';
  const [pickKey, oppKey] = wk.split('|').map(Number);
  const pick = byKey.get(pickKey);
  const opp = byKey.get(oppKey);
  if (!pick || !opp) return '';
  const it = (id) => data.items[id] || null;
  const icon = (id, tip) => { const x = it(id); return x ? `<img src="${x.icon}" alt="" title="${esc(tip || x.name)}">` : ''; };
  const g = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n || 0));
  const wr = (x, n) => (x != null && n ? `<span class="plan-stat"><span class="bw-wr ${x >= 0.53 ? 'good-wr' : x <= 0.47 ? 'bad-wr' : ''}">${pctText(x)}</span><span class="bw-games">${g(n)} games</span></span>` : n ? `<span class="plan-stat"><span class="bw-games">${g(n)} games</span></span>` : '');
  const sec = (title, body, meta = '') => (body ? `<div class="plan-sec"><div class="plan-head"><b>${title}</b>${meta}</div>${body}</div>` : '');
  const src = plan.source === 'matchup'
    ? `From ${g(plan.games)} Emerald+ games of ${esc(pick.name)} against ${esc(opp.name)} this patch.`
    : `Few games of ${esc(pick.name)} against ${esc(opp.name)} yet, so runes and items come from all ${esc(pick.name)} games this patch.`;

  // Runes
  let runeSec = '';
  if (plan.runes && plan.runes.page) {
    const r = plan.runes;
    const alts = (r.alternatives || []).filter((a) => a.keystone && a.games >= 20).map((a) => `${esc(a.keystone)} (${Math.round(a.pick * 100)}%, ${g(a.games)} games)`).join(', ');
    const lines = [...(r.why || []).map(esc), ...(r.fit && !r.fit.ok ? [`<span class="bad-wr">Check before importing: ${esc(r.fit.problems.join('; '))}.</span>`] : []), ...(alts ? [`Other keystones players run here: ${alts}.`] : [])];
    runeSec = sec('Runes', `${runePageCompact(r.page)}<ul class="plan-notes">${lines.map((l) => `<li>${l}</li>`).join('')}</ul><button class="btn plan-btn" data-plan-runes="${esc(wk)}">Import runes${plan.spells && plan.spells.ids.length >= 2 ? ' + spells' : ''}</button>`, `<span class="plan-stat"><span class="bw-games">run by ${Math.round(r.group.pick * 100)}% · ${g(r.group.games)} games</span></span>`);
  }
  // Summoner spells
  const sps = plan.spells ? plan.spells.ids.map((k) => data.summonerSpells[k]).filter(Boolean) : [];
  const spellSec = sps.length ? sec('Summoner spells', `<div class="build-spell-row">${sps.map((s) => `<span class="spell-chip"><img src="${s.icon}" alt=""><b>${esc(s.name)}</b></span>`).join('')}</div>`, wr(plan.spells.winRate, plan.spells.games)) : '';
  // Items
  const why = plan.itemWhy || {};
  const start = plan.starter && plan.starter.ids.length ? `<div class="plan-row"><small>Start</small><div class="item-strip">${plan.starter.ids.map((id) => icon(id, why[id] ? `${it(id)?.name}: ${why[id]}` : '')).join('')}</div>${plan.starter.supportItemAdded ? '<span class="bw-games">support item added: everyone in the role starts with it</span>' : wr(plan.starter.winRate, plan.starter.games)}</div>` : '';
  const core = plan.core.ids.length ? `<div class="plan-row"><small>Core</small><div class="core-path">${plan.core.ids.map((id, i) => `<div class="core-step" title="${esc(why[id] ? `${it(id)?.name}: ${why[id]}` : it(id)?.name || '')}">${icon(id)}<span class="core-num">${i + 1}</span><span class="core-name">${esc(it(id)?.name || '')}</span></div>${i < plan.core.ids.length - 1 ? '<span class="core-arrow">›</span>' : ''}`).join('')}</div>${plan.paths && plan.paths[0] ? `<span class="plan-stat"><span class="bw-games">path built by ${Math.round(plan.paths[0].share * 100)}% · ${g(plan.paths[0].games)} games</span></span>` : wr(plan.core.winRate, plan.core.games)}</div>` : '';
  // Other build paths players take: follow the one your first item puts you on.
  const winCore = (plan.paths || []).slice(1).map((pth) => `<div class="plan-row"><small>Or</small><div class="item-strip">${pth.ids.map((id) => icon(id)).join('')}</div><span class="plan-stat"><span class="bw-games">path built by ${Math.round(pth.share * 100)}% · ${g(pth.games)} games</span></span></div>`).join('');
  const boots = plan.boots.length ? `<div class="plan-row"><small>Boots</small><div class="item-strip">${plan.boots.map((b) => icon(b.id, `${it(b.id)?.name}: ${b.winRate != null ? pctText(b.winRate) + ' win, ' : ''}${g(b.games)} games`)).join('')}</div>${plan.bootsAlt && it(plan.bootsAlt.id) ? `<span class="bw-games">or ${esc(it(plan.bootsAlt.id).name)} ${esc(plan.bootsAlt.why)}</span>` : wr(plan.boots[0].winRate, plan.boots[0].games)}</div>` : '';
  const later = plan.later.length ? `<div class="plan-row"><small>Then</small><div class="item-strip">${plan.later.map((x) => icon(x.id, `${it(x.id)?.name}: item ${x.slot}, built by ${Math.round(x.pick * 100)}%, ${x.winRate != null ? pctText(x.winRate) + ' win, ' : ''}${g(x.games)} games`)).join('')}</div></div>` : '';
  const answers = plan.answers.filter((a) => it(a.id) && a.why).map((a) => `<li>${icon(a.id)} <b>${esc(it(a.id).name)}</b>: ${esc(a.why)}${a.data ? ` <span class="bw-games">${esc(a.data)}</span>` : ''}</li>`).join('');
  const itemSec = sec('Items', `${start}${core}${winCore}${boots}${later}${answers ? `<ul class="plan-notes plan-answers">${answers}</ul>` : ''}<button class="btn plan-btn" data-plan-items="${esc(wk)}">Import item set</button>`);
  // Skills
  const skillSec = plan.skills ? sec('Skills', `<div class="skill-prio-row">${plan.skills.maxOrder.map((k) => `<span class="sp-key">${k}</span>`).join('<span class="sp-arr">›</span>')}<span class="bw-games">max order · start ${plan.skills.first.join(' › ')} · R at 6, 11, 16</span></div>`, wr(plan.skills.winRate, plan.skills.games)) : '';
  return `<div class="why-group plan"><h5>Win it with</h5><p class="plan-src">${src}</p>${runeSec}${spellSec}${itemSec}${skillSec}</div>`;
}

// Import a counter's plan: the rune page (and its spells) or the item set, straight into the client.
document.addEventListener('click', async (e) => {
  const rb = e.target.closest('[data-plan-runes]');
  const ib = e.target.closest('[data-plan-items]');
  if (!rb && !ib) return;
  e.stopPropagation();
  const wk = (rb || ib).dataset.planRunes || (rb || ib).dataset.planItems;
  const w = whyData.get(wk);
  const plan = w && w.plan;
  const [pickKey, oppKey, role] = wk.split('|');
  const pick = byKey.get(Number(pickKey));
  const opp = byKey.get(Number(oppKey));
  if (!plan || !pick || !opp) return;
  if (demo) return snack(`Preview: in a real champion select this imports the ${rb ? 'runes' : 'item set'} for ${pick.name} vs ${opp.name}.`);
  if (rb) {
    const r = await api.importRunes(plan.runes.page, `${pick.name} vs ${opp.name}`);
    if (!r.ok) return snack(r.error, true);
    let spells = '';
    // Spells only go on the champion you're actually on: the client sets them for your own pick.
    if (plan.spells && plan.spells.ids.length >= 2 && currentParsed?.champ?.key === pick.key && config.importSpells !== false) {
      const s = await api.setSpells(plan.spells.ids);
      if (s.ok) spells = ` + ${spellNames(plan.spells.ids)}`;
    }
    snack(`Imported ${plan.runes.page.keystoneName} runes${spells} for ${pick.name} vs ${opp.name}`);
  } else {
    const r = await api.importItems(pick.key, role, opp.key);
    if (!r || r.ok === false) return snack((r && r.error) || 'Couldn\'t import the item set', true);
    snack(`Item set "${(r.data && r.data.title) || `${pick.name} vs ${opp.name}`}" is in your shop`);
  }
}, true);
function blindWhyHtml(b, role) {
  if (!b || !b.vs) return '';
  const rows = b.vs.filter((v) => byKey.get(v.championId)).sort((x, y) => y.chance - x.chance).map((v) => {
    const o = byKey.get(v.championId);
    return `<li><img src="${o.icon}" alt=""><span class="bv-name">${esc(o.name)}</span><span class="bv-chance">${Math.round(v.chance * 100)}% of games</span><b class="${wrClass(v.winRate)}">${v.games ? pctText(v.winRate) : '–'}</b></li>`;
  }).join('');
  return `<div class="why-group play"><h5>Against the ${esc(ROLES[role] || role)}s you're most likely to face</h5><ul class="bv-list">${rows}</ul><p class="why-foot">A safe first pick wins against most of these, not just one. A dash means too few games to judge.</p></div>`;
}
function ensureWhy(wk, delta) {
  if (whyData.has(wk)) return;
  whyData.set(wk, null);
  const [pick, oppK, role] = wk.split('|');
  api.counterWhy(Number(pick), Number(oppK), role, Number(delta)).then((w) => whyData.set(wk, w && w.ready ? w : false), () => whyData.set(wk, false)).then(() => {
    if (whyData.get(wk) === false) setTimeout(() => whyData.get(wk) === false && whyData.delete(wk), 15000);
    fillWhyBodies();
  });
}
// Explanations that finished loading: put them into the rows that are open.
function fillWhyBodies() {
  document.querySelectorAll('.why-item.open[data-why]').forEach((item) => {
    const wk = item.dataset.why;
    if (wk.startsWith('blind|') || !whyData.get(wk)) return;
    const body = item.querySelector('.why-body');
    if (body && body.querySelector('.skeleton')) body.innerHTML = whyBodyHtml(wk);
  });
}
document.addEventListener('click', (e) => {
  const head = e.target.closest('.why-head');
  if (!head) return;
  const item = head.closest('.why-item');
  const wk = item.dataset.why;
  const open = !whyOpen.has(wk);
  if (open) whyOpen.add(wk); else whyOpen.delete(wk);
  item.classList.toggle('open', open);
  head.setAttribute('aria-expanded', String(open));
  const body = item.querySelector('.why-body');
  if (!open) { body.innerHTML = ''; return; }
  if (wk.startsWith('blind|')) {
    const plan = lastBlindPicks.get(wk);
    body.innerHTML = plan ? blindWhyHtml(plan, wk.split('|')[2]) : '';
  } else {
    ensureWhy(wk, item.dataset.delta);
    body.innerHTML = whyBodyHtml(wk);
  }
});
const lastBlindPicks = new Map(); // "blind|champ|role" -> the pick's results, for opening its details

// ---- Runes: why this page ----
let runeWhy = null; // { vs, options } for the current matchup
const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
function runesWhyHtml(page) {
  if (!page || !data) return '';
  const perks = data.perks;
  const parts = [];
  if (page.winRate != null && page.games) {
    parts.push(`<div class="note-line"><span class="dot-i"></span><span><b>Why this page:</b> it wins ${pctText(page.winRate)} over ${page.games.toLocaleString('en-US')} games${page.kind === 'matchup' && page.vs ? ` against ${esc(page.vs)}` : ''}.</span></div>`);
  } else if (page.source === 'Riot') {
    parts.push('<div class="note-line"><span class="dot-i"></span><span><b>Riot\'s recommended page</b> for your champion and role.</span></div>');
  }
  const others = runeWhy && runeWhy.options ? runeWhy.options.filter((o) => o.keystone && o.keystone !== page.keystoneName && o.games >= 30) : [];
  if (others.length) parts.push(`<div class="note-line"><span class="dot-i"></span><span>Other pages players use here: ${others.map((o) => `${esc(o.keystone)} ${pctText(o.winRate)} (${o.games.toLocaleString('en-US')} games)`).join(', ')}.</span></div>`);
  const runes = page.perkIds.filter((id) => perks[id] && !perks[id].shard);
  const shards = page.perkIds.filter((id) => perks[id] && perks[id].shard).map((id) => perks[id].name);
  return parts.join('');
}

async function updateMatchups(p) {
  const enemyKeys = p.enemies.map((e) => (e.champ ? `${e.champ.key}:${e.position}` : 0)).join(',');
  const taken = [...p.allies, ...p.enemies].map((x) => (x.champ ? x.champ.key : 0)).join(',');
  const key = [p.champ ? p.champ.key : 0, p.position, enemyKeys, taken, p.bans.length, p.locked, p.timerPhase, personalGames].join('|');
  if (key === matchupKey) return;
  matchupKey = key;

  const role = p.position || '';
  const known = p.enemies.filter((e) => e.champ);

  // Pre-warm counter data the moment enemies are visible — before role assignment or the main
  // Promise.all. OP.GG caches guide responses on disk, so by the time the UI renders the
  // counters card the slow network call is already done.
  if (role) {
    for (const e of known) {
      const pw = `${e.champ.key}|${role}`;
      if (!prewarmDone.has(pw)) {
        prewarmDone.add(pw);
        api.metaCounters(e.champ.key, role, 0).catch(() => {});
      }
    }
  }

  const roles = known.length ? await api.enemyRoles(known.map((e) => ({ key: e.champ.key, position: e.position }))) : [];
  // Who could be your lane opponent: each picked enemy's chance of playing your role, worked out
  // from all of their picks together (see lanes.js). The rest is "not picked yet".
  const laneCands = role ? roles.map((r) => ({ key: r.key, c: byKey.get(r.key), p: r.sure ? (r.role === role ? 1 : 0) : (r.probs && r.probs[role]) || 0 })).filter((x) => x.c && x.p >= 0.08).sort((a, b) => b.p - a.p) : [];
  const laneOpen = known.length >= 5 ? 0 : Math.max(0, 1 - roles.reduce((n, r) => n + ((r.probs && r.probs[role]) || 0), 0));
  const laneGuess = laneCands[0] && laneCands[0].p >= 0.15 ? laneCands[0] : null;
  const opp = laneGuess ? laneGuess.c : null;
  // A guess counts as your opponent when it's clear: a one-role champion, most of their team picked,
  // or all five. Otherwise DraftWise plans for the likely field (with the guess first).
  const sure = !!opp && laneGuess.p >= 0.85;
  const laneAlts = laneCands.filter((x) => x !== laneGuess && x.p >= 0.1);
  const blindMode = !opp || !sure;
  if (key !== matchupKey) return;
  // Runes (and the shop item set) follow the matchup once the lane opponent is confirmed.
  if ((sure ? opp.key : 0) !== laneOppKey) {
    laneOppKey = sure ? opp.key : 0;
    loadRunes(p.champ, p.position);
  }
  if (!role) {
    fillCard('laneCard', `${cardHead('Your lane')}<div class="mu-hint">Your matchup, best picks and ban ideas appear once roles are assigned.</div>`);
    ['metaCard', 'carryCard', 'picksCard', 'teamCard', 'bansCard', 'duoCard', 'enemyScanCard'].forEach((id) => fillCard(id, ''));
    return;
  }
  const forKey = `${role}|${opp ? opp.key : 0}|${p.champ ? p.champ.key : 0}`;
  if ($('#laneCard').dataset.for !== forKey) {
    $('#laneCard').dataset.for = forKey;
    fillCard('laneCard', `${cardHead('Your lane', 'Loading…')}<div class="skeleton"></div><div class="skeleton short"></div>`);
  }

  // Everything at once: the first look at a matchup fetches several things from OP.GG.
  const takenKeys = [...p.allies, ...p.enemies].filter((x) => x.champ && x.champ !== p.champ).map((x) => x.champ.key).concat(p.bans.map((c) => c.key));
  const [mine, lane, m, counters, kits, oppTips, overall, syn, coach, laneList, allyExp, blind, teamC, bans] = await Promise.all([
    api.personalSelect(role, opp ? opp.key : 0, p.champ ? p.champ.key : 0),
    api.metaLane(role).catch(() => ({})),
    opp && p.champ ? api.metaMatchup(p.champ.key, opp.key, role).catch(() => null) : null,
    opp && !p.locked ? api.metaCounters(opp.key, role, p.champ ? p.champ.key : 0).catch(() => []) : [],
    api.kits([...new Set([...p.allies, ...p.enemies].filter((x) => x.champ).map((x) => x.champ.id))].slice(0, 10)).catch(() => ({})),
    opp ? enemyTips(opp) : [],
    blindMode && p.champ ? api.metaChampion(p.champ.key, role).catch(() => null) : null,
    p.champ ? api.metaSynergy(p.champ.key, role).catch(() => null) : null,
    coachFor(role),
    Promise.all(ROLE_LIST.map((r) => api.metaLane(r).catch(() => ({})))),
    api.allyExperience(p.allies.filter((x) => !x.isMe && x.puuid && x.champ).map((x) => ({ puuid: x.puuid, championId: x.champ.key }))).catch(() => ({})),
    blindMode ? blindFor(role, takenKeys, coachFor(role)) : null,
    p.champ && known.length >= 2 ? api.teamCounters(p.champ.key, role, known.map((e) => e.champ.key)).catch(() => null) : null,
    !p.locked && ['PLANNING', 'BAN_PICK'].includes(p.timerPhase) ? api.metaBans(role, p.champ ? p.champ.key : 0).catch(() => null) : null,
  ]);
  const coachSet = new Set(coach);
  const lanes = Object.fromEntries(ROLE_LIST.map((r, i) => [r, laneList[i]]));
  if (key !== matchupKey) return;
  // Not sure who you're laning against: look at every candidate, so the pick holds up whoever it is.
  const contested = blindMode && laneCands.length && laneCands[0].p >= 0.25 ? laneCands.slice(0, 3) : [];
  const candLists = contested.length ? await Promise.all(contested.map((x) => api.metaCounters(x.key, role, 0).catch(() => []))) : [];
  if (key !== matchupKey) return;
  contested.forEach((x, i) => {
    x.list = candLists[i] || [];
    const row = p.champ ? x.list.find((r) => r.championId === p.champ.key && r.games >= 100) : null;
    x.yours = row ? row.winRate : null; // your champion's win rate against this candidate
  });
  personalGames = mine.games;
  const unavailable = new Set([...p.allies, ...p.enemies].filter((x) => x.champ && x.champ !== p.champ).map((x) => x.champ.key).concat(p.bans.map((c) => c.key)));
  const tierTag = (k) => (lane[k] && lane[k].tier <= 1 ? `<span class="mu-tier">${lane[k].tier === 0 ? 'OP' : 'S'}</span>` : '');
  const roleName = ROLES[role] || role;

  // ---- Champion stats bar (tier/WR/rank/pick/ban for your own champ) ----
  const champStatsBar = (() => {
    if (!p.champ) return '';
    const s = lane[p.champ.key];
    if (!s) return '';
    const tierLabel = s.tier === 0 ? 'OP' : s.tier === 1 ? 'S' : s.tier === 2 ? 'A' : s.tier === 3 ? 'B' : 'C';
    const tierCls = s.tier === 0 ? 'tier-op' : s.tier === 1 ? 'tier-s' : s.tier === 2 ? 'tier-a' : 'tier-b';
    const rankTxt = s.rank ? `#${s.rank}` : '';
    return `<div class="champ-stats-bar">
      <span class="cs-tier ${tierCls}">${tierLabel}</span>
      <span class="cs-stat"><b class="${s.winRate >= 0.52 ? 'good-wr' : s.winRate <= 0.48 ? 'bad-wr' : ''}">${pctText(s.winRate)}</b><small>win rate</small></span>
      ${rankTxt ? `<span class="cs-stat"><b>${rankTxt}</b><small>${esc(roleName)}</small></span>` : ''}
      <span class="cs-stat"><b>${pctText(s.pickRate)}</b><small>pick rate</small></span>
      <span class="cs-stat"><b>${pctText(s.banRate)}</b><small>ban rate</small></span>
    </div>`;
  })();

  // ---- Your lane ----
  let laneHtml = '';
  if (opp && !blindMode) {
    const vs = mine.versus;
    const pills = [
      m && m.laneAdvantage ? `<span class="pill ${m.laneAdvantage === (p.champ && p.champ.key) ? 'good' : 'bad'}">${m.laneAdvantage === (p.champ && p.champ.key) ? 'You have lane advantage' : `${esc(opp.name)} has lane advantage`}</span>` : '',
      m && m.playStyle ? `<span class="pill">Play ${esc(m.playStyle)}</span>` : '',
      vs && vs.overall.games ? `<span class="pill ${vs.overall.wins * 2 >= vs.overall.games ? 'good' : 'bad'}">You're ${record(vs.overall)} vs ${esc(opp.name)}${vs.onChamp && vs.onChamp.games ? ` (${record(vs.onChamp)} on ${esc(p.champ.name)})` : ''}</span>` : '',
    ].filter(Boolean).join('');
    const h2h = m && m.winRate != null && m.games >= 30
      ? `<div class="h2h"><b class="${wrClass(m.winRate)}">${pctText(m.winRate)}</b><small>${m.games.toLocaleString('en-US')} games</small></div>`
      : p.champ ? '<div class="h2h"><small>Few games for this matchup</small></div>' : '<div class="h2h"><small>Hover a champion for your head-to-head</small></div>';
    const k = kits[opp.id];
    const notes = [];
    if (k) {
      notes.push(damageLabel(k, opp), k.ranged ? 'ranged' : 'melee');
      if (p.champ && kits[p.champ.id] && role !== 'jungle') {
        if (kits[p.champ.id].ranged && !k.ranged) notes.push('<span class="good-wr">you outrange them</span>');
        else if (!kits[p.champ.id].ranged && k.ranged) notes.push('<span class="bad-wr">they outrange you</span>');
      }
      if (k.hardCc.length) notes.push(`${k.hardCc.length} hard CC`);
      if (k.heals.length) notes.push(`heals (${esc(k.heals[0])}): plan anti-heal`);
      if (k.shields.length) notes.push(`shields (${esc(k.shields[0])})`);
      if (k.stealth.length) notes.push('goes invisible: buy Control Wards');
    }
    const tips = [m && m.tip ? m.tip : null, ...oppTips].filter(Boolean).slice(0, 2);
    // Who is stronger early, mid and late, from both champions' real win rates by game length this
    // patch (OP.GG). Shown only when that data is there: no guessing from champion classes.
    const spikeBar = (() => {
      if (!p.champ || !m || !m.scaling || !m.scaling.phases) return '';
      const LABEL = { early: ['Early', 'under 25 min'], mid: ['Mid', '25–30 min'], late: ['Late', '35 min+'] };
      const phases = m.scaling.phases.map((ph) => {
        const cls = ph.who === 'you' ? ' good-wr' : ph.who === 'them' ? ' bad-wr' : '';
        const tip = `${LABEL[ph.phase][1]}: ${p.champ.name} ${pctText(ph.mine)} win rate, ${opp.name} ${pctText(ph.theirs)}`;
        return `<div class="spike-phase" title="${esc(tip)}"><span class="sp-label">${LABEL[ph.phase][0]}</span><span class="sp-who${cls}">${ph.who}</span></div>`;
      });
      return `<div class="sub-head" title="Each champion's win rate in games of that length this patch, Emerald+">Power spikes</div><div class="spike-bar">${phases.join('')}</div>`;
    })();
    laneHtml = `${cardHead('Your lane', 'Emerald+ · this patch')}
      <div class="vs-row"><div class="vs-champs">${p.champ ? `<img src="${p.champ.icon}" alt="" title="${esc(p.champ.name)}">` : '<span class="vs-blank"></span>'}<span class="vs-x">vs</span><img src="${opp.icon}" alt="" title="${esc(opp.name)}"><div class="vs-name"><b>${esc(opp.name)}</b><small>${sure ? `Enemy ${roleName}` : `Likely enemy ${roleName}`}</small></div></div>${h2h}</div>
      ${laneAlts.length ? `<div class="note-line warn"><span class="dot-i"></span>Could also be ${laneAlts.map((x) => `${esc(x.c.name)} (${Math.round(x.p * 100)}%)`).join(' or ')}. DraftWise switches the moment their picks make it clear.</div>` : ''}
      ${pills ? `<div class="pills">${pills}</div>` : ''}
      ${spikeBar}
      ${m && m.scaling ? `<div class="note-line"><span class="dot-i"></span>${esc(m.scaling.text)}</div>` : ''}
      ${notes.length ? `<div class="note-line"><span class="dot-i"></span>${esc(opp.name)}: ${notes.join(' · ')}</div>` : ''}
      ${tips.length ? `<div class="sub-head">Playing against ${esc(opp.name)}</div><ul class="mu-tips">${tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}`;
  } else {
    const field = blind && blind.field ? blind.field.filter((f) => byKey.get(f.championId)).slice(0, 6) : [];
    const prep = blind && blind.prep ? blind.prep.filter((x) => byKey.get(x.opponent) && byKey.get(x.best.championId)) : [];
    const possible = opp ? `<div class="vs-row"><div class="vs-champs">${p.champ ? `<img src="${p.champ.icon}" alt="">` : '<span class="vs-blank"></span>'}<span class="vs-x">vs</span><img src="${opp.icon}" alt=""><div class="vs-name"><b>${esc(opp.name)}?</b><small>Picked, but could play another role</small></div></div>${m && m.winRate != null && m.games >= 30 ? `<div class="h2h"><b class="${wrClass(m.winRate)}">${pctText(m.winRate)}</b><small>${m.games.toLocaleString('en-US')} games</small></div>` : ''}</div>` : '';
    const guessPrep = opp && counters.length ? counters.find((c) => byKey.get(c.championId) && !unavailable.has(c.championId) && c.wins) : null;
    const whoRows = contested.map((x) => `<div class="who-row"><img src="${x.c.icon}" alt=""><span class="who-name">${esc(x.c.name)}</span><span class="who-bar"><i style="width:${Math.round(x.p * 100)}%"></i></span><b>${Math.round(x.p * 100)}%</b>${p.champ ? `<span class="who-you ${x.yours != null ? wrClass(x.yours) : ''}" title="${esc(p.champ.name)}'s win rate against ${esc(x.c.name)}">${x.yours != null ? pctText(x.yours) : '–'}</span>` : ''}</div>`).join('');
    const openRow = contested.length && laneOpen >= 0.08 ? `<div class="who-row open"><span class="who-blank"></span><span class="who-name">Not picked yet</span><span class="who-bar"><i style="width:${Math.round(laneOpen * 100)}%"></i></span><b>${Math.round(laneOpen * 100)}%</b>${p.champ ? '<span class="who-you"></span>' : ''}</div>` : '';
    const who = contested.length ? `<div class="sub-head">Who is their ${esc(roleName)}?${p.champ ? `<span class="who-head-you">${esc(p.champ.name)} wins</span>` : ''}</div><div class="who-list">${whoRows}${openRow}</div><div class="note-line"><span class="dot-i"></span>Their roles are hidden, so this is worked out from how often each of their champions is played in each lane, all five picks together. It firms up with every pick.</div>` : '';
    laneHtml = `${cardHead('Your lane', opp ? `enemy ${esc(roleName)} not confirmed` : `enemy ${esc(roleName)} not picked yet`)}${who || possible}
      ${contested.length && laneOpen < 0.25 ? '' : field.length ? `<div class="sub-head">${contested.length ? 'If their laner isn\'t picked yet' : 'Likely opponents'}</div><div class="likely">${field.map((f) => `<span title="${esc(byKey.get(f.championId).name)}: about ${Math.round(f.chance * 100)}% of ${esc(roleName)} games this patch"><img src="${byKey.get(f.championId).icon}" alt=""><small>${Math.round(f.chance * 100)}%</small></span>`).join('')}</div>` : Object.keys(lane).length ? '<div class="mu-hint">Working out the likely opponents…</div>' : '<div class="mu-hint">Matchup data (OP.GG) can\'t be reached right now, so counters, builds and win rates are missing. Runes from the League client and the team check still work. DraftWise tries again on your next pick.</div>'}
      ${prep.length || guessPrep ? `<div class="sub-head">Counters ready</div><div class="r-list">${guessPrep ? `<div class="r-row prep"><span class="r-champ"><img src="${opp.icon}" alt=""><span class="r-stack"><span class="r-name"><b>If ${esc(opp.name)} plays ${esc(roleName)}</b></span><small class="r-reason">pick ${esc(byKey.get(guessPrep.championId).name)} (wins ${pctText(guessPrep.winRate)} of ${guessPrep.games.toLocaleString('en-US')} games)</small></span></span><img class="prep-pick" src="${byKey.get(guessPrep.championId).icon}" alt=""></div>` : ''}${prep.filter((x) => !opp || x.opponent !== opp.key).slice(0, guessPrep ? 2 : 3).map((x) => {
        const o = byKey.get(x.opponent);
        const b = byKey.get(x.best.championId);
        const y = x.yours && byKey.get(x.yours.championId);
        return `<div class="r-row prep"><span class="r-champ"><img src="${o.icon}" alt=""><span class="r-stack"><span class="r-name"><b>If ${esc(o.name)}</b></span><small class="r-reason">pick ${esc(b.name)} (wins ${pctText(x.best.winRate)} of ${x.best.games.toLocaleString('en-US')} games)${y ? ` · from your pool: ${esc(y.name)} ${pctText(x.yours.winRate)}` : ''}</small></span></span><img class="prep-pick" src="${b.icon}" alt="" title="${esc(b.name)}"></div>`;
      }).join('')}</div>` : ''}`;
  }
  // ---- Team check ----
  const allyChamps = p.allies.filter((x) => x.champ).map((x) => x.champ);
  const enemyChamps = p.enemies.filter((x) => x.champ).map((x) => x.champ);
  const enemyComp = compOf(enemyChamps, kits);
  const ourComp = compOf(allyChamps.filter((c) => c !== p.champ || p.locked), kits);
  const needs = p.locked ? teamNeeds(compOf(allyChamps, kits)) : teamNeeds(ourComp);
  let teamHtml = '';
  let compWarnings = '';
  if (allyChamps.length >= 2 || enemyChamps.length >= 2) {
    const ours = compOf(allyChamps, kits);
    const theirs = compOf(enemyChamps, kits);
    const row = (label, c) => {
      const total = c.physical + c.magic || 1;
      const ad = Math.round((c.physical / total) * 100);
      return `<div class="comp-row"><span class="comp-l">${label}</span><div class="comp-bar" title="${Math.round(c.physical)} physical · ${Math.round(c.magic)} magic"><i class="ad" style="width:${ad}%"></i><i class="ap" style="width:${100 - ad}%"></i></div><span class="comp-n">${c.front} <small>frontline</small></span><span class="comp-n">${c.cc} <small>hard CC</small></span></div>`;
    };
    const lean = theirs.n >= 3 ? (theirs.physical >= theirs.n * 0.7 ? 'Enemy is mostly physical: armor is strong against them.' : theirs.magic >= theirs.n * 0.7 ? 'Enemy is mostly magic: magic resist is strong against them.' : '') : '';
    // No "Needs magic damage" warning: across 7,000+ teammate pairs (patch 16.24) mixing damage types,
    // having a frontline or adding crowd control showed no measurable effect on wins. The bars stay:
    // the enemy's damage mix still decides whether armor or magic resist is worth buying.
    const meta = '';
    teamHtml = `${cardHead('Team check', meta)}<div class="comp-legend"><span class="ad">Physical</span><span class="ap">Magic</span></div>${allyChamps.length ? row('Your team', ours) : ''}${enemyChamps.length ? row('Enemy', theirs) : ''}${lean ? `<div class="note-line"><span class="dot-i"></span>${lean}</div>` : ''}`;
    if (allyChamps.length >= 3 && enemyChamps.length >= 3) {
      const winCond = (comp, champs, ks) => {
        const poke = champs.filter((c) => ks[c.id] && ks[c.id].ranged).length;
        const assassins = champs.filter((c) => (c.tags || []).includes('Assassin')).length;
        const marksmen = champs.filter((c) => (c.tags || []).includes('Marksman')).length;
        if (comp.cc >= 3 && comp.front >= 2) return { short: 'hard engage', tip: 'Force fights with your CC chain at objectives.' };
        if (poke >= 3) return { short: 'poke & siege', tip: 'Poke to half HP before committing to a fight.' };
        if (assassins >= 2) return { short: 'catch out stragglers', tip: 'Pick off isolated targets. Force 5v4 before objectives.' };
        if (marksmen >= 2) return { short: 'scale into teamfights', tip: 'Farm early, dominate teamfights once carries are online.' };
        if (comp.front >= 2 && comp.cc >= 1) return { short: 'control objectives', tip: 'Contest every major objective. Your frontline wins extended fights.' };
        return { short: 'group and contest', tip: 'Play around neutral objectives and punish overextensions.' };
      };
      const ourWin = winCond(ours, allyChamps, kits);
      const theirWin = winCond(theirs, enemyChamps, kits);
    }
  }

  // ---- Meta picks (always visible: OP/S/A tier for the role this patch) ----
  let metaHtml = '';
  {
    const metaTierLabel = (t) => t === 0 ? 'OP' : t === 1 ? 'S' : t === 2 ? 'A' : 'B';
    const metaTierCls = (t) => t === 0 ? 'tier-op' : t === 1 ? 'tier-s' : t === 2 ? 'tier-a' : '';
    const metaTop = Object.entries(lane)
      .filter(([k, v]) => v.tier <= 2 && !v.rip && byKey.get(Number(k)) && !unavailable.has(Number(k)))
      .sort((a, b) => a[1].tier - b[1].tier || b[1].winRate - a[1].winRate)
      .slice(0, 8);
    if (metaTop.length) {
      const metaRows = metaTop.map(([k, v]) => {
        const ch = byKey.get(Number(k));
        const inPool = mine.pool.some((y) => y.championId === Number(k));
        const poolTag = inPool ? '<span class="mu-pool">pool</span>' : '';
        return `<div class="r-row">${champCell(ch, `<span class="mu-tier meta-tier ${metaTierCls(v.tier)}">${metaTierLabel(v.tier)}</span>${poolTag ? `<span class="r-tags">${poolTag}</span>` : ''}`)}<span class="r-num ${wrClass(v.winRate)}">${pctText(v.winRate)}</span><span class="r-edge">${(v.pickRate * 100).toFixed(0)}% pick</span></div>`;
      }).join('');
      metaHtml = `${cardHead(`${roleName} this patch`, 'tier · win rate · pick %')}<div class="r-list">${metaRows}</div>`;
    }
  }

  // ---- Best picks (counter-specific or blind) ----
  let picksHtml = '';
  if (!p.locked) {
    const poolBy = new Map(mine.pool.map((y) => [y.championId, y]));
    let list;
    let noCounter = false; // nothing in the lane wins this matchup on average
    if (opp && !blindMode) {
      const byIdC = new Map(counters.map((c) => [c.championId, c]));
      // Pull top 20 counters so the list is rich even without personal pool
      const cands = counters.slice(0, 20).map((c) => c.championId);
      for (const y of mine.pool) if (!cands.includes(y.championId)) cands.push(y.championId);
      for (const k of coachSet) if (!cands.includes(k)) cands.push(k);
      list = cands.map((id) => {
        const g = byIdC.get(id) || null;
        const you = poolBy.get(id) || null;
        const fills = byKey.get(id) ? fillsNeeds(byKey.get(id), needs, kits[byKey.get(id).id]) : [];
        const ctags = byKey.get(id)?.tags || [];
        const compFit = enemyComp.n >= 2 ? (() => {
          let b = 0;
          const eMR = enemyComp.n ? enemyComp.magic / enemyComp.n : 0;
          const eAss = enemyChamps.filter((ec) => (ec.tags || []).includes('Assassin')).length;
          if (eAss >= 2 && (ctags.includes('Tank') || ctags.includes('Fighter'))) b += 2;
          if (enemyComp.front >= 3 && (ctags.includes('Marksman') || ctags.includes('Mage'))) b += 1.5;
          if (enemyComp.cc >= 5 && (ctags.includes('Assassin') || ctags.includes('Mage'))) b += 1;
          if (eMR >= 0.65 && ctags.includes('Tank')) b += 1.5;
          return b;
        })() : 0;
        // A counter is ranked by its estimated real win rate against the opponent (g.smoothed: both
        // champions' strength plus as much of the matchup's own result as its games can be trusted,
        // main.js counterRow), in points above 50%. Your pool, team needs and their comp only break
        // near-ties: together they add at most 1.5 points.
        const wr = g ? ((g.smoothed != null ? g.smoothed : g.winRate) - 0.5) * 100 : -50;
        // No team-comp bonus: across 7,000+ teammate pairs (patch 16.24) mixing damage types, having a
        // frontline or adding crowd control showed no measurable effect (+0.04 +/- 0.07 points).
        // Plus how you do on the champion (personal.estimate: your record on it, trusted by its games as
        // measured from your own history): for the first user, champions differed by about 11 points for
        // them, several times what a counter is worth.
        const extras = (you && you.est ? you.est.edge * 100 : 0) + (coachSet.has(id) ? 0.3 : 0);
        return { id, g, you, score: wr + extras, fills, pool: coachSet.has(id) };
      }).filter((c) => byKey.get(c.id) && !unavailable.has(c.id) && c.g);
      // Only picks that win the matchup are counters: 50%+ in its games (100+) and an estimated real
      // win rate of 50%+. When nothing does, show the closest matchups and say so in the heading.
      const winners = list.filter((c) => c.g.wins);
      noCounter = !winners.length && list.length > 0;
      list = (winners.length ? winners : list).sort((a, b) => b.score - a.score).slice(0, 5);
    } else if (contested.length && contested.reduce((n, x) => n + x.p, 0) >= 0.5 && contested.some((x) => x.list.length)) {
      // Their laner is one of a few champions: rank picks by how they do against all of them,
      // weighted by how likely each is, and marked down if any one of them beats the pick.
      const withData = contested.filter((x) => x.list.length);
      const byPick = new Map();
      withData.forEach((x) => x.list.forEach((r) => {
        if (r.games < 100) return;
        if (!byPick.has(r.championId)) byPick.set(r.championId, []);
        byPick.get(r.championId).push({ x, r });
      }));
      list = [...byPick.entries()].filter(([id, rows]) => rows.length === withData.length && byKey.get(id) && !unavailable.has(id)).map(([id, rows]) => {
        const exp = rows.reduce((n, { x, r }) => n + x.p * r.winRate, 0) / rows.reduce((n, { x }) => n + x.p, 0);
        const worst = Math.min(...rows.map(({ r }) => r.winRate));
        const you = poolBy.get(id) || null;
        return { id, safe: { exp, worst, rows: rows.map(({ x, r }) => ({ name: x.c.name, winRate: r.winRate })) }, you, fills: [], pool: coachSet.has(id), score: exp - Math.max(0, 0.49 - worst) * 1.5 + (you ? 0.008 : 0) + (coachSet.has(id) ? 0.008 : 0) };
      }).sort((a, b) => b.score - a.score).slice(0, 5);
    } else if (blind && blind.picks && blind.picks.length) {
      list = blind.picks.filter((b) => byKey.get(b.championId) && !unavailable.has(b.championId)).slice(0, 5).map((b) => {
        const you = poolBy.get(b.championId) || null;
        const fills = fillsNeeds(byKey.get(b.championId), needs, kits[byKey.get(b.championId).id]);
        const ctags = byKey.get(b.championId)?.tags || [];
        const compFit = enemyComp.n >= 2 ? (() => {
          let fit = 0;
          const eMR = enemyComp.n ? enemyComp.magic / enemyComp.n : 0;
          const eAss = enemyChamps.filter((ec) => (ec.tags || []).includes('Assassin')).length;
          if (eAss >= 2 && (ctags.includes('Tank') || ctags.includes('Fighter'))) fit += 0.02;
          if (enemyComp.front >= 3 && (ctags.includes('Marksman') || ctags.includes('Mage'))) fit += 0.015;
          if (eMR >= 0.65 && ctags.includes('Tank')) fit += 0.015;
          return fit;
        })() : 0;
        return { id: b.championId, blind: b, you, fills, pool: coachSet.has(b.championId) || b.pool, score: b.fieldWinRate + (you && you.est ? you.est.edge : 0) };
      });
    } else {
      const cands = Object.entries(lane).filter(([, v]) => v.tier <= 2 && !v.rip).sort((a, b) => a[1].tier - b[1].tier || b[1].winRate - a[1].winRate).slice(0, 15).map(([k]) => Number(k));
      for (const y of mine.pool) if (!cands.includes(y.championId)) cands.push(y.championId);
      for (const k of coachSet) if (!cands.includes(k)) cands.push(k);
      list = cands.map((id) => {
        const l = lane[id];
        const you = poolBy.get(id) || null;
        const fills = byKey.get(id) ? fillsNeeds(byKey.get(id), needs, kits[byKey.get(id).id]) : [];
        const ctags = byKey.get(id)?.tags || [];
        const compFit = enemyComp.n >= 2 ? (() => {
          let b = 0;
          const eMR = enemyComp.n ? enemyComp.magic / enemyComp.n : 0;
          const eAss = enemyChamps.filter((ec) => (ec.tags || []).includes('Assassin')).length;
          if (eAss >= 2 && (ctags.includes('Tank') || ctags.includes('Fighter'))) b += 2;
          if (enemyComp.front >= 3 && (ctags.includes('Marksman') || ctags.includes('Mage'))) b += 1.5;
          if (eMR >= 0.65 && ctags.includes('Tank')) b += 1.5;
          return b;
        })() : 0;
        // Strength in this role (pulled toward 50% by 1,000 games) plus how you do on it, in win-rate points.
        const score = (l ? ((l.winRate * (l.play || 0) + 0.5 * 1000) / ((l.play || 0) + 1000) - 0.5) * 100 : -4) + (you && you.est ? you.est.edge * 100 : 0) + (coachSet.has(id) ? 0.3 : 0);
        return { id, l, you, score, fills, pool: coachSet.has(id) };
      }).filter((c) => byKey.get(c.id) && !unavailable.has(c.id)).sort((a, b) => b.score - a.score).slice(0, 5);
    }
    const pickKits = list.length ? await api.kits(list.map((c) => byKey.get(c.id).id)).catch(() => ({})) : {};
    if (key !== matchupKey) return;
    if (list.length) {
      const rows = list.map((c) => {
        const ch = byKey.get(c.id);
        const reason = c.safe ? c.safe.rows.map((r) => `${pctText(r.winRate)} vs ${r.name}`).join(' · ') : pickReason(c, ch, pickKits[ch.id], blindMode ? null : opp, !blindMode && opp ? kits[opp.id] : null, role);
        const compNote = (() => {
          if (!enemyComp || enemyComp.n < 2) return '';
          const ct = ch?.tags || [];
          const eMR = enemyComp.n ? enemyComp.magic / enemyComp.n : 0;
          const eAss = enemyChamps.filter((ec) => (ec.tags || []).includes('Assassin')).length;
          if (eAss >= 2 && (ct.includes('Tank') || ct.includes('Fighter'))) return 'durable vs their burst threat';
          if (eMR >= 0.65 && ct.includes('Tank')) return 'natural MR buy vs AP heavy comp';
          if (enemyComp.front >= 3 && ct.includes('Marksman')) return 'kites their heavy frontline';
          if (enemyComp.cc >= 5 && ct.includes('Assassin')) return 'mobile vs their CC chain';
          if (enemyComp.front >= 3 && ct.includes('Mage')) return 'poke threatens their frontline';
          return '';
        })();
        const fullReason = reason; // comp notes left out: no measurable effect (see the counter ranking above)
        const tags = [c.pool ? '<span class="mu-pool">pool</span>' : '', c.you ? `<span class="tag-sub">you ${record(c.you)}</span>` : '', ''].filter(Boolean).join('');
        const tip = [c.g && opp ? `${pctText(c.g.winRate)} win rate vs ${opp.name} over ${c.g.games.toLocaleString('en-US')} games; estimated real win rate ${pctText(c.g.smoothed)} once luck is taken out` : '', c.l ? `${pctText(c.l.winRate)} win rate, ${(c.l.pickRate * 100).toFixed(0)}% pick rate this patch` : '', c.you ? `You: ${record(c.you)} on ${ch.name}` : ''].filter(Boolean).join(' · ');
        const wr = c.safe ? c.safe.exp : c.g ? c.g.winRate : c.blind ? c.blind.fieldWinRate : c.l ? c.l.winRate : null;
        const edgeCls = c.safe ? (c.safe.worst >= 0.5 ? 'good-wr' : 'bad-wr') : c.g ? '' : c.blind ? (c.blind.fieldWinRate >= 0.5 ? 'good-wr' : 'bad-wr') : '';
        const edgeVal = c.safe ? pctText(c.safe.worst) : c.g ? (c.g.games >= 1000 ? `${(c.g.games / 1000).toFixed(1)}k` : String(c.g.games)) : c.blind ? signed(c.blind.fieldWinRate - 0.5) : c.l ? `${(c.l.pickRate * 100).toFixed(0)}%` : '';
        const rowHtml = `${champCell(ch, `${tierTag(c.id)}${tags ? `<span class="r-tags">${tags}</span>` : ''}`, fullReason)}<span class="r-num ${wr != null ? wrClass(wr) : ''}">${wr != null ? (c.g || c.safe ? pctText(wr) : pctSmart(wr)) : '–'}</span><span class="r-edge ${edgeCls}">${edgeVal}</span>`;
        // Counters open up into the full explanation; blind picks into their results against each likely opponent.
        const counter = !blindMode && opp && c.g;
        const wk = counter ? `${c.id}|${opp.key}|${role}` : c.blind && c.blind.vs && c.blind.vs.length ? `blind|${c.id}|${role}` : '';
        if (!wk) return `<div class="r-row tall${c.safe ? ' safe' : ''}" title="${esc(tip)}">${rowHtml}${c.safe ? '<span></span>' : ''}</div>`;
        if (counter && c === list[0] && !whyAuto.has(`${opp.key}|${role}`)) {
          whyAuto.add(`${opp.key}|${role}`); // the best counter starts open, once per opponent
          whyOpen.add(wk);
        }
        const open = whyOpen.has(wk);
        if (counter && open) ensureWhy(wk, c.g.delta);
        if (!counter) lastBlindPicks.set(wk, c.blind);
        const body = counter ? whyBodyHtml(wk) : blindWhyHtml(c.blind, role);
        return `<div class="why-item${open ? ' open' : ''}" data-why="${wk}" data-delta="${counter ? c.g.delta : ''}"><button type="button" class="r-row tall why-head" title="${esc(tip)}" aria-expanded="${open}">${rowHtml}<span class="why-caret" aria-hidden="true"></span></button><div class="why-body">${open ? body : ''}</div></div>`;
      }).join('');
      const blindList = blindMode && list.some((c) => c.blind);
      const safeList = list.some((c) => c.safe);
      const colHead = safeList ? '<div class="r-cols"><span></span><span title="Win rate across their possible laners, weighted by how likely each one is">Expected</span><span title="Against the worst of those matchups">Worst</span><span></span></div>' : !blindMode ? '<div class="r-cols"><span></span><span title="How often the pick beats this opponent in their lane, Emerald+ this patch">Win rate</span><span title="Lane games behind that win rate">Games</span><span></span></div>' : blindList0(list) ? '<div class="r-cols"><span></span><span>Win rate</span><span>vs 50%</span><span></span></div>' : '';
      const orNames = contested.filter((x) => x.list && x.list.length).map((x) => x.c.name);
      picksHtml = `${cardHead(safeList ? `Safe picks into ${esc(orNames.length > 1 ? `${orNames.slice(0, -1).join(', ')} or ${orNames[orNames.length - 1]}` : orNames[0] || '')}` : !blindMode ? (noCounter ? `No sure counter to ${esc(opp.name)}` : `Counters vs ${esc(opp.name)}`) : blindList ? 'Best blind picks' : `Strongest ${roleName} picks`, safeList ? 'good whoever takes the lane' : !blindMode ? (noCounter ? `nothing beats ${esc(opp.name)} on average · closest matchups` : 'click a pick to see why it works') : blindList ? `click a pick for its matchups` : 'win rate · pick rate')}${colHead}<div class="r-list">${rows}</div>`;
    }
  }

  // ---- Carry pick: the champion that beats their whole team, not just your lane ----
  let carryHtml = '';
  if (!p.locked && enemyChamps.length >= 2) {
    const cands = new Set();
    Object.entries(lane).filter(([, v]) => v.tier <= 2 && !v.rip).sort((a, b) => a[1].tier - b[1].tier || b[1].winRate - a[1].winRate).slice(0, 14).forEach(([k]) => cands.add(Number(k)));
    if (opp && !blindMode) counters.slice(0, 10).forEach((c) => cands.add(c.championId));
    mine.pool.slice(0, 8).forEach((y) => cands.add(y.championId));
    coachSet.forEach((k) => cands.add(k));
    const ids = [...cands].filter((k) => byKey.get(k) && !unavailable.has(k)).slice(0, 26);
    const candKits = ids.length ? await api.kits(ids.map((k) => byKey.get(k).id)).catch(() => ({})) : {};
    if (key !== matchupKey) return;
    const allies = p.allies.filter((x) => !x.isMe && x.champ).map((x) => x.champ);
    const carries = carryPicks({ ids, lane, counters: opp && !blindMode ? counters : [], opp: opp && !blindMode ? opp : null, pool: mine.pool, coachSet });
    if (carries.length) {
      const row = (c, i) => {
        const ch = byKey.get(c.id);
        const reasons = c.reasons.slice(0, 3).map((r) => `<span class="cp-why ${r.v >= 0 ? 'up' : 'down'}">${esc(r.text)}</span>`).join('');
        return `<div class="cp-row${i === 0 ? ' best' : ''}"><img src="${ch.icon}" alt=""><div class="cp-main"><div class="cp-name"><b>${esc(ch.name)}</b>${i === 0 ? '<span class="cp-best">Best pick</span>' : ''}${c.pool ? '<span class="mu-pool">pool</span>' : ''}</div><div class="cp-reasons">${reasons}</div></div><div class="cp-score"><b class="${wrClass(c.chance)}">${Math.round(c.chance * 100)}%</b><small>est. win</small></div></div>`;
      };
      carryHtml = `${cardHead('Strongest picks for this game', opp && !blindMode ? `strength + your lane vs ${esc(opp.name)}` : 'strength in your role')}<div class="cp-list">${carries.slice(0, 4).map(row).join('')}</div>`;
    }
  }

  // ---- Bans ----
  // main.js meta:bans: the champions that cost your lane the most games at your rank, and the ones that
  // beat the champion you're hovering. A ban only pays off in your own lane (anywhere else your teammate
  // is as likely to get the champion as the enemy), so the list is about your lane.
  let bansHtml = '';
  if (!p.locked && bans && bans.list && bans.list.length) {
    const rows = bans.list.filter((b) => byKey.get(b.championId) && !unavailable.has(b.championId)).slice(0, 5).map((b) => {
      const ch = byKey.get(b.championId);
      const vs = b.vsYou && p.champ ? `<span class="ban-tag cb-tag">BEATS ${esc(p.champ.name.toUpperCase())}</span> ` : '';
      const tip = `${ch.name}: the enemy ${roleName} in about ${Math.round(b.face * 100)}% of ${bans.rankLabel} games when not banned, and wins ${pctText(b.winRate)} there over ${b.games.toLocaleString('en-US')} games.${b.vsYou ? ` Against ${p.champ.name} it wins ${pctText(b.vsYou.winRate)} over ${b.vsYou.games.toLocaleString('en-US')} games, about ${(b.vsYou.delta * 100).toFixed(1)} points more than the two champions' strength predicts.` : ''} Banning it is worth about ${(b.value * 100).toFixed(2)} win-rate points per game.`;
      return `<div class="r-row two" title="${esc(tip)}">${champCell(ch)}<span class="r-why">${vs}${pctText(b.winRate)} win · enemy ${esc(roleName)} in ${Math.round(b.face * 100)}% of games</span></div>`;
    });
    if (rows.length) bansHtml = `${cardHead('Best bans', `your lane · ${esc(bans.rankLabel)} players`)}<div class="r-list">${rows.join('')}</div><div class="note-line"><span class="dot-i"></span>Bans only pay off in your own lane: anywhere else your teammate is as likely as the enemy to get the champion. Hover a ban for the numbers.</div>`;
  }

  // ---- Duo partner ----
  let duoHtml = '';
  if (p.champ && p.locked && syn && syn.list.length) {
    const mate = p.allies.find((x) => !x.isMe && x.position === syn.role && x.champ);
    // Ranked by the estimated win rate with you (main.js meta:synergy): the partner's strength plus the
    // part of the pair's record the data can trust, which only exists for bot + support and jungle + mid.
    const ranked = syn.list.map((s) => ({ ...s, score: s.estimate != null ? s.estimate : (s.winRate * s.games + 0.5 * 300) / (s.games + 300) })).sort((x, y) => y.score - x.score);
    const mateRow = mate ? syn.list.find((s) => s.championId === mate.champ.key) : null;
    const rows = ranked.filter((s) => byKey.get(s.championId) && !unavailable.has(s.championId)).slice(0, 3).map((s) => `<div class="r-row">${champCell(byKey.get(s.championId))}<span class="r-num ${wrClass(s.score)}" title="Together: ${pctText(s.winRate)} over ${s.games.toLocaleString('en-US')} games. Estimated real win rate with you: ${pctText(s.score)}${syn.trusted && s.synergy != null ? `, of which ${(s.synergy * 100).toFixed(1)} points come from the pairing itself` : ' (pairings in these roles make no measurable difference, so this is the partner\'s own strength)'}.">${pctText(s.score)}</span><span class="r-edge">${s.games >= 1000 ? `${(s.games / 1000).toFixed(1)}k` : s.games}</span></div>`).join('');
    duoHtml = `${cardHead(`Best ${ROLES[syn.role] || syn.role} with ${esc(p.champ.name)}`, mate ? `You + ${esc(mate.champ.name)}: ${mateRow ? `<b class="${wrClass(mateRow.winRate)}">${pctText(mateRow.winRate)}</b>` : 'rare pair'}` : 'win rate · games')}<div class="r-list">${rows}</div>`;
  }

  // Reset build selection when the player's champion changes.
  // Only clear the override when transitioning TO a non-null champion (new session start or champ
  // swap) — not when the champion goes null (session ending). This lets the override survive the
  // brief champion-select → loading-screen transition and apply correctly in the live game.
  const _newChampKey = p.champ?.key ?? null;
  if (_newChampKey !== _selBuildChampKey) {
    if (_newChampKey !== null && _selBuildKey) {
      _selBuildKey = null;
      api.selectBuild(null, null, null, null).catch(() => {});
    }
    _selBuildChampKey = _newChampKey;
  }
  const champK = p.champ?.key;
  if (key === matchupKey) {
    buildSpells = (!blindMode && m?.spells?.length ? m.spells : overall?.spells?.length ? overall.spells : m?.spells) || [];
    buildSpellsFor = p.champ?.key ?? null;
    maybeAutoSpells();
  }
  const teamSec = teamCountersHtml(teamC, known.length);
  const buildHtml = !blindMode && m && m.why ? buildWhyHtml(`Build vs ${esc(opp.name)}`, m.why, m, champK, role, teamSec) : overall && overall.why ? buildWhyHtml(`${esc(p.champ ? p.champ.name : '')} build`, overall.why, overall, champK, role, teamSec) : teamSec ? `${cardHead('Build', 'items against their team')}${teamSec}` : '';
  runeWhy = !blindMode && m ? { vs: opp.name, options: m.runeOptions || [] } : overall ? { vs: null, options: overall.runeOptions || [] } : null;
  const est = draftEstimate({ p, role, lanes, roles, m: blindMode ? null : m, needs, allyExp });
  const draftHtml = est.known >= 4 ? draftCardHtml(est, needs, !!(m && m.winRate != null && m.games >= 100)) : '';
  if (key !== matchupKey) return;
  fillCard('draftCard', draftHtml);
  fillCard('laneCard', champStatsBar + laneHtml);
  fillCard('buildCard', compWarnings + buildHtml);
  renderRunes();
  fillCard('metaCard', '');
  fillCard('carryCard', carryHtml);
  fillCard('picksCard', picksHtml);
  fillWhyBodies();
  fillCard('teamCard', teamHtml);
  fillCard('bansCard', bansHtml);
  fillCard('duoCard', '');
  maybeImportItems(p, role);

  // Enemy pick scan: for each confirmed enemy, detect their likely lane and show best counter
  const scanTargets = known.slice(0, 5).map((e) => {
    const r = roles.find((x) => x.key === e.champ.key);
    const detectedRole = (r && r.confidence >= 0.3 ? r.role : null) || e.position || null;
    return detectedRole ? { champ: e.champ, role: detectedRole, conf: r ? r.confidence : 0, confirmed: sure && !!opp && e.champ.key === opp.key } : null;
  }).filter(Boolean);

  // Jungle path prediction for enemy jungler
  const junglerTarget = scanTargets.find((t) => t.role === 'jungle');
  const junglerHint = junglerTarget ? (() => {
    const c = junglerTarget.champ;
    const k = kits[c.id];
    const tags = c.tags || [];
    const hasHardCc = k && k.hardCc && k.hardCc.length > 0;
    let start, route, ward;
    if (tags.includes('Assassin') || (tags.includes('Fighter') && !hasHardCc)) {
      start = 'red side — fast 3-camp clear';
      route = 'Likely invades or looks for early kill in your lane.';
      ward = 'Deep ward their red buff at 1:30.';
    } else if (hasHardCc && (tags.includes('Tank') || tags.includes('Support'))) {
      start = 'bot side — fights level 2';
      route = 'Level 2 bot gank, then clears up to mid.';
      ward = 'Ward bot-side river at 1:30.';
    } else {
      start = 'blue side — full clear';
      route = 'Full clear to level 4, then ganks pushed lanes.';
      ward = 'Ward your jungle entrance at 2:00.';
    }
    return `<div class="sub-head">Jungle threat</div><div class="r-row prep"><span class="r-champ"><img src="${c.icon}" alt=""><span class="r-stack"><span class="r-name"><b>${esc(c.name)}</b></span><small class="r-reason">starts ${esc(start)}</small></span></span><span class="r-why jungle-hint-text"><span>${esc(route)}</span><span class="jungle-ward">Ward: ${esc(ward)}</span></span></div>`;
  })() : '';

  if (scanTargets.length) {
    const scanCs = await Promise.all(scanTargets.map((t) => api.metaCounters(t.champ.key, t.role, 0).catch(() => [])));
    if (key !== matchupKey) return;
    const rows = scanTargets.map((t, i) => {
      const cands = (scanCs[i] || []).filter((c) => byKey.get(c.championId) && !unavailable.has(c.championId)).slice(0, 2);
      if (!cands.length) return '';
      const best = byKey.get(cands[0].championId);
      const alt = cands[1] && byKey.get(cands[1].championId);
      const roleLbl = ROLES[t.role] || t.role;
      const confLbl = t.confirmed ? '' : t.conf >= 0.85 ? '' : t.conf >= 0.5 ? ' (probable)' : ' (possible)';
      return `<div class="r-row prep"><span class="r-champ"><img src="${t.champ.icon}" alt=""><span class="r-stack"><span class="r-name"><b>${esc(t.champ.name)}</b></span><small class="r-reason">${t.confirmed ? esc(roleLbl) : `likely ${esc(roleLbl)}${confLbl}`}</small></span></span><span class="scan-best"><img class="prep-pick" src="${best.icon}" alt="" title="${esc(best.name)}"><span class="r-num ${wrClass(cands[0].winRate)}">${pctText(cands[0].winRate)}</span>${alt ? `<img class="prep-pick scan-alt" src="${alt.icon}" alt="" title="${esc(alt.name)} ${pctText(cands[1].winRate)}">` : ''}</span></div>`;
    }).filter(Boolean).join('');
    fillCard('enemyScanCard', (junglerHint || rows) ? `${cardHead('Enemy picks', p.locked ? 'role · top counters' : 'best picks against each')}${junglerHint}${rows}` : '');
  } else {
    fillCard('enemyScanCard', junglerHint ? `${cardHead('Enemy picks', 'jungle threat')}${junglerHint}` : '');
  }
}


api.onPersonal(() => {
  matchupKey = '';
  if (currentParsed) renderLive();
});

function renderLive() {
  const session = demo?.session || liveSession;
  const inGame = !session && !!advice;
  $('#liveIdle').classList.toggle('hidden', !!session || inGame || status.connected);
  $('#liveLobby').classList.toggle('hidden', !!session || inGame || !status.connected);
  $('#liveSelect').classList.toggle('hidden', !session);
  $('#liveGame').classList.toggle('hidden', !inGame);
  if (session) return renderSelect(session);
  if (inGame) return renderGame(advice);
  lastGameShowcase = '';
  currentParsed = null;
  artChamp = status.connected ? lobbyArt : null;
  lastShowcase = '';
  refreshArt();
  if (status.connected) {
    const s = status.summoner || {};
    $('#meCard').innerHTML = `<img src="${data ? data.profileIconBase + (s.profileIconId || 29) + '.png' : ''}" alt=""><div><b>${esc(s.gameName || s.displayName || 'Summoner')}${s.tagLine ? `<span style="color:var(--muted);font-weight:600"> #${esc(s.tagLine)}</span>` : ''}</b><small>Level ${s.summonerLevel || '–'}</small></div>`;
    const [title, text] = PHASES[status.phase] || PHASES.None;
    $('#lobbyTitle').textContent = title;
    $('#lobbyText').textContent = status.phase === 'ReadyCheck' && config.autoAccept ? 'DraftWise is accepting it for you.' : text;
  }
}

// ================= Skill order =================
const SKILL_SOURCE = (plan) => plan.source === 'data' ? `Most common order in ${Number(plan.games).toLocaleString('en-US')} ${plan.from ? plan.from + ' ' : 'ranked '}games (${Math.round(plan.winRate * 100)}% win rate)` : plan.source === 'typical' ? 'Typical order for this champion' : 'Estimated from abilities (collect win-rate data for the exact order)';
function skillGridHtml(plan, { icons = {}, level = 0, next = null } = {}) {
  if (!plan) return '';
  const rows = ['Q', 'W', 'E', 'R'];
  const head = '<div></div>' + Array.from({ length: 18 }, (_, i) => `<div class="hd ${i + 1 === level ? 'now' : ''}">${i + 1}</div>`).join('');
  const body = rows.map((k) => {
    const cells = Array.from({ length: 18 }, (_, i) => {
      const on = plan.sequence[i] === k;
      const isNext = next === k && i + 1 === level;
      return `<div class="c ${on ? 'on' : ''} ${on && k === 'R' ? 'r' : ''} ${level && i + 1 < level ? 'past' : ''} ${isNext ? 'next' : ''}">${on ? k : ''}</div>`;
    }).join('');
    return `<div class="nm">${icons[k] ? `<img src="${icons[k]}" alt="">` : ''}${k}</div>${cells}`;
  }).join('');
  return `<div class="skill-grid">${head}${body}</div>`;
}

// One row of 18 levels: which ability each level goes into, the current level highlighted.
function skillStripHtml(sk) {
  return `<div class="skill-strip">${sk.sequence.slice(0, 18).map((k, i) => `<span class="ss ${k === 'R' ? 'r' : ''} ${i + 1 < sk.level ? 'past' : ''} ${i + 1 === sk.level ? 'now' : ''}" title="Level ${i + 1}: ${esc(sk.names[k] || k)}"><small>${i + 1}</small>${k}</span>`).join('')}</div>`;
}

// ================= Live: in game =================
const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
let lastGameShowcase = '';
let laneFinishedSeen = null;
let laneGameKey = '';
setInterval(() => {
  const el = $('#gClock');
  if (el && advice) el.textContent = clock(advice.gameTime + Math.floor((Date.now() - adviceAt) / 1000));
}, 1000);

// Sets HTML only when it changed (the in-game screen updates several times a second).
function setHTML(el, value) {
  morph(el, value); // only the changed parts (morph.js), so icons don't flash
}
document.addEventListener('click', (e) => {
  if (e.target.closest('#exitGamePreview')) api.previewInGame(false);
  if (e.target.closest('#exitPreview')) stopPreview();
});

// Live win chance: the number, its trend this game, the best move right now and what drives it.
function winHtml(w) {
  if (!w) return '';
  const pct = Math.round(w.chance * 100);
  const cls = pct >= 55 ? 'good-wr' : pct <= 45 ? 'bad-wr' : '';
  const h = w.history || [];
  let spark = '';
  if (h.length >= 2) {
    const t0 = h[0].t;
    const span = Math.max(60, h[h.length - 1].t - t0);
    const pts = h.map((x) => `${((x.t - t0) / span) * 100},${(1 - x.c) * 40}`).join(' ');
    spark = `<svg class="wc-spark" viewBox="0 0 100 40" preserveAspectRatio="none"><line x1="0" y1="20" x2="100" y2="20" class="mid"/><polyline points="${pts}" class="${pct >= 50 ? 'up' : 'down'}"/></svg>`;
  }
  const m = w.move;
  const move = m ? `<div class="wc-move ${m.tone}"><span class="wc-move-tag">${m.tone === 'go' ? 'Do this' : m.tone === 'warn' ? 'Careful' : 'Plan'}</span><span>${esc(m.text)}</span>${m.gain ? `<b>+${m.gain}%</b>` : ''}</div>` : '';
  const factors = (w.factors || []).map((f) => `<span class="wc-f ${f.pct >= 0 ? 'up' : 'down'}">${esc(f.label)} <b>${f.pct >= 0 ? '+' : ''}${f.pct}%</b></span>`).join('');
  return `${cardHead('Win chance', 'live')}<div class="wc-top"><div class="wc-num"><b class="${cls}">${pct}%</b><small>est. win</small></div>${spark}</div>${move}${factors ? `<div class="wc-factors">${factors}</div>` : ''}`;
}

function renderGame(a) {
  currentParsed = null;
  const me = byId.get(a.me.id);
  const lane = a.lane ? byId.get(a.lane.id) : null;
  const item = (id) => (data && data.items[id]) || { name: 'Item', icon: '', gold: 0 };
  setHTML($('#gChips'), [
    a.preview ? '<button class="chip chip-warn" id="exitGamePreview">Preview · Exit</button>' : '',
    `<span class="chip chip-good"><span class="dot good"></span>In game · <span id="gClock">${clock(a.gameTime)}</span></span>`,
    a.me.position ? `<span class="chip chip-accent">${ROLES[a.me.position]}</span>` : '',
    `<span class="chip">Level ${a.me.level} · ${esc(a.me.kda)} · ${a.me.cs} CS</span>`,
    (() => { const f = farmInfo(a, a.gameTime); return f ? `<span class="chip chip-${f.cls === 'good' ? 'good' : f.cls === 'warn' ? 'warn' : 'bad'}" title="Emerald-level target for your role">${esc(f.text)}</span>` : ''; })(),
    a.farm && a.farm.cs10 != null && a.farm.cs10Target ? `<span class="chip ${a.farm.cs10 >= a.farm.cs10Target * 0.9 ? 'chip-good' : 'chip-bad'}">At 10:00: ${a.farm.cs10} CS (target ${a.farm.cs10Target})</span>` : '',
  ].join(''));
  $('#gTitle').textContent = me ? me.name : a.me.id;
  setHTML($('#gBuild'), a.build && a.build.core.length ? `<span class="t-label">Build${a.build.vs ? ` vs ${esc(a.build.vs)}` : ''}</span><span class="sub" style="margin:0">${a.build.coreWin ? `core wins ${pctText(a.build.coreWin)} · ` : ''}${esc(a.build.source)} games${a.build.winRate != null && a.build.vs ? ` · you win ${pctText(a.build.winRate)} of this matchup` : ''}</span>` : '');
  $('#gBuild').title = a.build && a.build.tip ? a.build.tip : '';
  $('#gSub').textContent = a.laneInfo ? `vs ${a.laneInfo.note} · ${a.lane.kda}` : lane ? `vs ${lane.name} in ${ROLES[a.lane.position] || 'lane'} (${a.lane.kda})` : 'Your build advisor is watching the game.';
  const swaps = [a.swap, a.bootsSwap].filter(Boolean);
  $('#gSwap').classList.toggle('hidden', !swaps.length);
  setHTML($('#gSwap'), swaps.map((w) => `<div class="swap-banner"><span class="tag">SWAP</span><img class="sell" src="${item(w.sell.id).icon}" alt=""><span class="arrow">›</span><img src="${item(w.buy.id).icon}" alt=""><div><b>Sell ${esc(w.sell.name)}, buy ${esc(w.buy.name)}</b><small>${esc(w.reason)} · you get ${w.sell.refund}g back</small></div></div>`).join(''));
  const plan = a.buyNow;
  const canBuy = plan && ((plan.items.length && plan.spend > 0) || plan.blocked);
  $('#gBuy').classList.toggle('hidden', !canBuy);
  if (canBuy && plan.blocked) {
    setHTML($('#gBuy'), `<span class="tag warn">BAG FULL</span>${plan.makeRoom ? `<img src="${item(plan.makeRoom.id).icon}" alt="" class="sell"><span>Sell ${esc(plan.makeRoom.name)} (+${plan.makeRoom.refund}g) to make room</span>` : `<span>All 6 slots are taken: save up to finish ${esc(plan.target.name)} (${plan.remaining}g)</span>`}`);
  } else if (canBuy) {
    setHTML($('#gBuy'), `<span class="tag">${plan.starter ? 'START' : 'BUY NOW'}</span>${plan.items.map((i) => `<img src="${item(i.id).icon}" alt="" title="${esc(i.name)}"><span>${esc(i.name)} ${i.cost}g</span>`).join('<span class="plus">+</span>')}<span class="sub" style="margin:0">${plan.starter ? 'the start that wins most' : plan.complete ? 'completes it' : `toward ${esc(plan.target.name)} (${plan.remaining}g total)`}</span>`);
  }
  const gk = `${a.preview ? "preview" : "live"}|${a.me.id}|${a.lane ? a.lane.id : ""}`;
  if (gk !== laneGameKey) { laneGameKey = gk; laneFinishedSeen = null; }
  if (a.laneInfo && laneFinishedSeen && lane) {
    const fresh = a.laneInfo.finished.filter((id) => !laneFinishedSeen.includes(id));
    if (fresh.length) snack(`${lane.name} finished ${item(fresh[0]).name}`);
  }
  laneFinishedSeen = a.laneInfo ? a.laneInfo.finished : null;
  $('#gGold').textContent = `${a.me.gold} gold${a.slots ? ` · ${a.slots.used}/6 slots` : ''}`;

  const cost = (p) => (p.gold <= a.me.gold ? '<div class="cost ready">You can buy this now</div>' : `<div class="cost">${p.gold}g · ${p.gold - a.me.gold} away</div>`);
  const pick = (p, n, boots = false) => `<div class="pick ${boots ? 'boots' : ''} ${p.counter ? 'counter' : ''} ${p.core ? 'core' : ''}" style="animation-delay:${n * 60}ms"><span class="n">${boots ? 'Boots' : n + 1}</span>
    <div class="top"><img src="${item(p.id).icon}" alt=""><b>${esc(p.name)}</b></div><small class="why">${esc(p.reason)}</small><small class="detail">${esc(p.detail || '')}</small>${cost(p)}</div>`;
  setHTML($('#gPicks'), a.picks.length || a.boots
    ? a.picks.map((p, i) => pick(p, i)).join('') + (a.boots ? pick(a.boots, 3, true) : '')
    : `<div class="full-build"><b>Full build: all 6 slots used.</b><span>${a.swap ? 'A swap above would fit this game better.' : 'Nothing better to buy right now. Spend spare gold on Control Wards and an Elixir.'}</span></div>`);
  setHTML($('#gFinal'), a.finalBuild && a.finalBuild.length ? `<span class="t-label">Final build · 6 slots</span><div class="fb-slots">${Array.from({ length: 6 }, (_, i) => a.finalBuild[i]).map((f) => (f ? `<span class="fb ${f.owned ? 'owned' : f.later ? 'later' : 'next'}" title="${esc(item(f.id).name)}${f.owned ? ' (owned)' : f.later ? ' (later)' : ''}"><img src="${item(f.id).icon}" alt=""></span>` : '<span class="fb empty"></span>')).join('')}</div>` : '');

  const ad = Math.round(a.threats.adShare * 100);
  $('#gAd').style.width = `${ad}%`;
  $('#gAp').style.width = `${100 - ad}%`;
  $('#gAdText').textContent = `${ad}% physical`;
  $('#gApText').textContent = `${100 - ad}% magic`;
  setHTML($('#gThreats'), [
    a.threats.healers.length ? `<span class="chip" title="${esc(a.threats.healers.join(', '))}">Healing: ${esc(a.threats.healers.slice(0, 3).join(', '))}</span>` : '',
    ...a.threats.fed.map((f) => `<span class="chip chip-bad">${esc(f.name)} is fed · ${esc(f.kda)}</span>`),
    a.threats.shielders && a.threats.shielders.length ? `<span class="chip">Shields: ${esc(a.threats.shielders.slice(0, 3).join(', '))}</span>` : '',
    a.threats.ccCount >= 4 ? `<span class="chip">${a.threats.ccCount} crowd-control abilities</span>` : '',
    a.laneInfo ? `<span class="chip ${a.laneInfo.goldDiff >= 0 ? 'chip-good' : 'chip-bad'}">${a.laneInfo.goldDiff >= 0 ? '+' : ''}${a.laneInfo.goldDiff}g items vs ${esc(lane ? lane.name : 'lane')}</span>` : '',
    a.matchup && a.matchup.games >= 10 && lane ? `<span class="chip ${a.matchup.winRate >= 0.5 ? 'chip-good' : 'chip-bad'}" title="Over ${a.matchup.games} ranked games${a.matchup.delta != null ? `, ${signed(a.matchup.delta)} vs what both champions' usual win rates predict` : ''}">vs ${esc(lane.name)}: ${pctText(a.matchup.winRate)} win rate</span>` : '',
    ...(a.tips || []).map((t) => `<span class="chip chip-warn">${esc(t)}</span>`),
  ].join(''));
  // Objective timers: real respawns from the game's event feed when we have it.
  {
    const gt = a.gameTime;
    const nx = a.win && a.win.next;
    const dragonAt = nx ? nx.dragon : 300;
    const baronAt = nx ? nx.baron : 1200;
    const untilFmt = (target) => { const rem = Math.max(0, target - gt); return `${Math.floor(rem / 60)}:${String(Math.floor(rem % 60)).padStart(2, '0')}`; };
    const dName = nx && nx.elder ? 'Elder' : 'Dragon';
    const dScore = nx && (nx.dragons[0] || nx.dragons[1]) ? ` <small>${nx.dragons[0]}–${nx.dragons[1]}</small>` : '';
    const objChips = [
      gt < dragonAt ? `<span class="obj-chip obj-dragon">${dName} <b>${untilFmt(dragonAt)}</b>${dScore}</span>` : `<span class="obj-chip obj-dragon active">${dName} up${dScore}</span>`,
      gt < baronAt ? `<span class="obj-chip obj-baron">Baron <b>${untilFmt(baronAt)}</b></span>` : `<span class="obj-chip obj-baron active">Baron up</span>`,
    ].join('');
    setHTML($('#gObjectives'), objChips);
  }
  fillCard('gWin', winHtml(a.win));

  const sk = a.skills;
  setHTML($('#gSkills'), sk ? `<div class="skills-head"><span class="t-label" title="${esc(SKILL_SOURCE(sk))}">Skills · max ${sk.maxOrder.join(' › ')}</span>${sk.next ? `<span class="lvl-now"><span class="k">${sk.next}</span>Level up ${esc(sk.names[sk.next] || sk.next)} now</span>` : ''}</div>${skillStripHtml(sk)}` : '');

  if (a.me.id !== lastGameShowcase) {
    lastGameShowcase = a.me.id;
    $('#gShowcase').innerHTML = showcaseHtml(me, 'In game', 'locked');
  }

  const row = (p, enemy) => {
    const c = byId.get(p.id);
    const isLane = enemy && a.lane && p.id === a.lane.id;
    const items = [...p.items.slice(0, 6), ...Array(Math.max(0, 6 - p.items.length)).fill(0)];
    return `<div class="sb-row ${p.isMe ? 'me' : ''} ${isLane ? 'lane' : ''} ${p.dead ? 'dead' : ''}">
      ${c ? `<img src="${c.icon}" alt="">` : '<span></span>'}
      <div class="sb-who"><b>${esc(p.isMe ? 'You' : p.name || (c ? c.name : p.id))} <small class="lv">Lv ${p.level}</small></b><small>${esc(c ? c.name : p.id)}${scoutLine(c, enemy)}</small></div>
      <div class="kda">${esc(p.kda)}<br><small>${p.cs} CS</small></div>
      <div class="sb-items">${items.map((id) => (id ? `<img src="${item(id).icon}" alt="" title="${esc(item(id).name)}">` : '<span></span>')).join('')}</div>
    </div>`;
  };
  const teamTag = (ally) => {
    if (!scouting) return '';
    const t = teamRecord(scouting.players.filter((x) => x.ally === ally));
    const bits = [t.season.games ? `${wrText(t.season)} season` : '', t.champ.games ? `${wrText(t.champ)} on their champions` : ''].filter(Boolean);
    return bits.length ? `<span class="team-wr">${bits.join(' · ')}</span>` : '';
  };
  setHTML($('#gScore'), `<div class="sb-team ally"><div class="team-label">Your team ${teamTag(true)}</div>${a.allies.map((p) => row(p, false)).join('')}</div>
    <div class="sb-team enemy"><div class="team-label">Enemy team ${teamTag(false)}</div>${a.enemies.map((p) => row(p, true)).join('')}</div>`);

  artChamp = me;
  refreshArt();
}

document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-preview-game]')) return;
  if (demo) stopPreview();
  show('live');
  await api.previewInGame(true);
});

api.onAdvice((a) => {
  const starting = a && !advice;
  advice = a;
  adviceAt = Date.now();
  if (starting && !a.preview && currentView !== 'live') show('live');
  renderLive();
});

// ================= Preview (demo champion select) =================
function startPreview() {
  if (!data) return;
  if (advice && advice.preview) api.previewInGame(false);
  const c = (id) => byId.get(id)?.key || 0;
  const rk = (tier, division, wins, losses) => ({ ranked: { solo: { tier, division, lp: 40, wins, losses } } });
  demo = {
    session: {
      localPlayerCellId: 2,
      myTeam: [
        { cellId: 0, championId: c('Garen'), assignedPosition: 'top', demo: { name: 'Ironclad', ...rk('GOLD', 'II', 61, 52) } },
        { cellId: 1, championId: c('LeeSin'), assignedPosition: 'jungle', demo: { name: 'Kickflip', ...rk('PLATINUM', 'IV', 88, 80) } },
        { cellId: 2, championId: 0, championPickIntent: c('Ahri'), assignedPosition: 'middle', demo: { name: 'You', ...rk('GOLD', 'I', 74, 63) } },
        { cellId: 3, championId: 0, championPickIntent: c('Jinx'), assignedPosition: 'bottom', demo: { name: 'Rocketeer', ...rk('SILVER', 'I', 40, 41) } },
        { cellId: 4, championId: c('Thresh'), assignedPosition: 'utility', demo: { name: 'Lanternist', ...rk('GOLD', 'III', 55, 49) } },
      ],
      theirTeam: [{ championId: c('Darius') }, { championId: c('Vi') }, { championId: 0, championPickIntent: c('Zed') }, { championId: 0 }, { championId: c('Lux') }],
      bans: { myTeamBans: [c('Yasuo'), c('MasterYi')], theirTeamBans: [c('Teemo'), c('Yone')] },
      actions: [],
      timer: { phase: 'BAN_PICK', adjustedTimeLeftInPhase: 27000 },
    },
  };
  imported.clear();
  runeKey = '';
  show('live');
  renderLive();
  // A few seconds later, "lock in" like a real pick.
  clearTimeout(demo.t);
  demo.t = setTimeout(() => {
    if (!demo) return;
    const me = demo.session.myTeam[2];
    me.championId = me.championPickIntent;
    demo.session.myTeam[3].championId = demo.session.myTeam[3].championPickIntent;
    demo.session.theirTeam[2].championId = demo.session.theirTeam[2].championPickIntent;
    demo.session.theirTeam[3].championId = c('Caitlyn');
    demo.session.timer = { phase: 'FINALIZATION', adjustedTimeLeftInPhase: 28000 };
    renderLive();
  }, 5000);
}

function stopPreview() {
  if (demo) clearTimeout(demo.t);
  demo = null;
  runeKey = '';
  renderLive();
}
$('#previewBtn').addEventListener('click', startPreview);
$('#previewBtn2').addEventListener('click', startPreview);

// ================= League client events =================
function renderStatusPill() {
  const pill = $('#clientPill');
  pill.title = status.connected ? '' : `DraftWise looks for the League client on this PC every few seconds.${status.lastError ? ` Last problem: ${status.lastError}` : ''}`;
  setDot(pill.querySelector('.dot'), status.connected ? 'good' : '');
  pill.lastElementChild.textContent = status.connected
    ? `Connected${status.phase && status.phase !== 'None' ? ' · ' + ({ ChampSelect: 'Champion select', InProgress: 'In game', Matchmaking: 'In queue', ReadyCheck: 'Match found', Lobby: 'Lobby' }[status.phase] || status.phase) : ''}`
    : 'League not running';
}

api.onStatus((s) => {
  setTimeout(renderScout, 0);
  setTimeout(renderReview, 0);
  if (s.phase !== 'ChampSelect') setTimeout(refreshLobby, 0);
  const wasConnected = status.connected;
  status = s;
  renderStatusPill();
  if (s.connected && !wasConnected) setTimeout(refreshClimb, 1500);
  if (s.connected && !wasConnected) snack(`Connected to League${s.summoner?.gameName ? ` as ${s.summoner.gameName}` : ''}`);
  renderLive();
  renderPlan();
  if (currentView === 'profile') renderProfile();
});

api.onChampSelect((session) => {
  liveSession = session;
  if (session && demo) stopPreview(); // a real champion select beats the preview
  if (session && currentView !== 'live') show('live');
  if (!session) { imported.clear(); runeKey = ''; players.clear(); prewarmDone.clear(); }
  renderLive();
});

// ================= Champions =================
let tagFilter = '';
let favorites = new Set();
try { favorites = new Set(JSON.parse(localStorage.getItem('dw_favorites') || '[]')); } catch {}

function renderChampGrid() {
  if (!data) return;
  const q = $('#champSearch').value.trim().toLowerCase();
  const list = data.champions.filter((c) => {
    if (tagFilter === '★fav') return favorites.has(c.id);
    return (!tagFilter || c.tags.includes(tagFilter)) && (!q || c.name.toLowerCase().includes(q));
  });
  $('#champCount').textContent = `${data.champions.length} champions · patch ${data.version}`;
  $('#champGrid').innerHTML = list.length
    ? list.map((c) => `<button class="champ-card" data-champ="${c.id}"><img loading="lazy" src="${c.loading}" alt=""><div class="shade"></div><div class="c-info"><b>${esc(c.name)}</b><small>${esc(c.tags.join(' · '))}</small></div><span class="fav-btn${favorites.has(c.id) ? ' active' : ''}" data-fav="${c.id}" title="Save champion">★</span></button>`).join('')
    : `<div class="empty" style="grid-column:1/-1"><b>${tagFilter === '★fav' ? 'No saved champions' : 'No champions match'}</b>${tagFilter === '★fav' ? 'Click ★ on any champion to save them here.' : 'Try a different name or role.'}</div>`;
}
$('#champSearch').addEventListener('input', renderChampGrid);
$$('#tagFilter .seg-btn').forEach((b) => b.addEventListener('click', () => {
  tagFilter = b.dataset.tag;
  $$('#tagFilter .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
  renderChampGrid();
}));
$('#champGrid').addEventListener('click', (e) => {
  const fav = e.target.closest('[data-fav]');
  if (fav) {
    e.stopPropagation();
    const id = fav.dataset.fav;
    if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
    try { localStorage.setItem('dw_favorites', JSON.stringify([...favorites])); } catch {}
    fav.classList.toggle('active', favorites.has(id));
    if (tagFilter === '★fav') renderChampGrid();
    return;
  }
  const card = e.target.closest('[data-champ]');
  if (card) openChampion(card.dataset.champ);
});
document.addEventListener('click', (e) => {
  const card = e.target.closest('.showcase-card[data-champ]');
  if (card && currentView === 'live') openChampion(card.dataset.champ);
});

let detailRole = 'middle';
let detailPages = [];
let detailPageIndex = 0;

async function openChampion(id) {
  const base = byId.get(id);
  if (!base) return;
  detailChamp = base;
  show('champ');
  $('#view-champ').scrollTop = 0;
  const box = $('#champDetail');
  box.innerHTML = `<div class="detail-left"><button class="btn back" id="backBtn"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>Back</button><h1>${esc(base.name)}</h1><div class="title">${esc(base.title)}</div><div class="sub">Loading…</div></div><div class="showcase">${showcaseHtml(base).replace('<div class="showcase-glow"></div>', '<div class="showcase-glow"></div>')}</div>`;
  $('#backBtn').addEventListener('click', () => show(viewBeforeDetail));
  let c;
  try {
    c = await api.champion(id);
  } catch {
    snack("Couldn't load champion details.", true);
    return;
  }
  if (detailChamp !== base) return;
  const abilities = [c.passive, ...c.spells];
  box.innerHTML = `
    <div class="detail-left">
      <button class="btn back" id="backBtn"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>Back</button>
      <div class="cs-chips">${c.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}<span class="chip">${esc(c.partype || 'No resource')}</span></div>
      <h1 style="margin-top:12px">${esc(c.name)}</h1>
      <div class="title">${esc(c.title)}</div>
      <div class="bars">${[['Attack', c.info.attack], ['Defense', c.info.defense], ['Magic', c.info.magic], ['Difficulty', c.info.difficulty]].map(([l, v]) => `<div class="bar"><label>${l}</label><div><span style="width:${v * 10}%"></span></div></div>`).join('')}</div>
      <div class="abilities">${abilities.map((a, i) => `<button class="ability ${i === 1 ? 'active' : ''}" data-ab="${i}" title="${esc(a.name)}"><img src="${a.icon}" alt=""><span>${a.key}</span></button>`).join('')}</div>
      <div class="ability-info glass" id="abilityInfo"></div>
      <div class="runes-panel glass" style="max-width:900px">
        <div class="runes-head">
          <div><h3>Recommended runes</h3><small id="detailRunesNote">Riot's recommended page, by role</small></div>
          <div class="import-row"><div class="seg" id="detailRoles">${Object.entries(ROLES).map(([k, v]) => `<button class="seg-btn ${k === detailRole ? 'active' : ''}" data-role="${k}">${v}</button>`).join('')}</div>
          <button class="btn btn-accent" id="detailImport"><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>Import</button></div>
        </div>
        <div class="rune-tabs" id="detailTabs"></div>
        <div id="detailRunes"></div>
      </div>
      <div class="glass" style="padding:16px 18px;margin-top:16px;max-width:900px" id="detailSkills"></div>
      <div id="detailStats"></div>
      <div class="tips">
        ${c.allytips.length ? `<div class="glass ally"><h4>Playing as ${esc(c.name)}</h4><ul>${c.allytips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
        ${c.enemytips.length ? `<div class="glass enemy"><h4>Playing against ${esc(c.name)}</h4><ul>${c.enemytips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
      </div>
    </div>
    <div class="showcase">${showcaseHtml(base)}</div>`;
  $('#backBtn').addEventListener('click', () => show(viewBeforeDetail));
  const showAbility = (i) => {
    const a = abilities[i];
    $$('#champDetail .ability').forEach((b) => b.classList.toggle('active', Number(b.dataset.ab) === i));
    const meta = [a.key === 'P' ? 'Passive' : `${a.key} ability`, a.cooldown && a.cooldown !== '0' ? `Cooldown ${a.cooldown}s` : '', a.cost && a.cost !== '0' ? `Cost ${a.cost}` : ''].filter(Boolean).join(' · ');
    $('#abilityInfo').innerHTML = `<h4>${esc(a.name)}</h4><div class="meta">${esc(meta)}</div><p>${esc(a.desc)}</p>`;
  };
  $$('#champDetail .ability').forEach((b) => b.addEventListener('click', () => showAbility(Number(b.dataset.ab))));
  showAbility(1);
  $$('#detailRoles .seg-btn').forEach((b) => b.addEventListener('click', () => {
    detailRole = b.dataset.role;
    $$('#detailRoles .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
    loadDetailRunes(base);
    loadDetailStats(base);
    loadDetailSkills(base, c);
  }));
  $('#detailImport').addEventListener('click', async () => {
    const page = detailPages[detailPageIndex];
    if (!page) return;
    const r = await api.importRunes(page, `${base.name} ${ROLES[detailRole]}`);
    snack(r.ok ? `Imported ${page.keystoneName || 'runes'} for ${base.name}` : r.error, !r.ok);
  });
  loadDetailRunes(base);
  loadDetailStats(base);
  loadDetailSkills(base, c);
}

async function loadDetailSkills(champ, detail) {
  const box = $('#detailSkills');
  if (!box) return;
  const role = detailRole;
  const plan = await api.skillPlan(champ.id, role);
  if (detailChamp !== champ || role !== detailRole || !plan) return;
  const icons = { P: detail.passive.icon };
  detail.spells.forEach((s) => (icons[s.key] = s.icon));
  box.innerHTML = `<div class="skills-head"><h3 style="font:700 15px var(--font-display)">Skill order</h3><span class="lvl-now"><span class="k">${plan.maxOrder[0]}</span>Max ${plan.maxOrder.join(' › ')}</span><span class="skill-src">${esc(SKILL_SOURCE(plan))}</span></div>${skillGridHtml(plan, { icons })}`;
}

async function loadDetailStats(champ) {
  const box = $('#detailStats');
  if (!box) return;
  const role = detailRole;
  box.innerHTML = '<div class="glass" style="padding:14px 18px;margin-top:16px;max-width:900px"><div class="mu-hint">Loading this patch\'s build…</div></div>';
  const m = await api.metaChampion(champ.key, role).catch(() => null);
  if (detailChamp !== champ || role !== detailRole) return;
  if (!m || !m.core.length) {
    box.innerHTML = `<div class="glass" style="padding:14px 18px;margin-top:16px;max-width:900px"><div class="mu-hint">No ${ROLES[role]} games recorded for ${esc(champ.name)} this patch. Try another role.</div></div>`;
    return;
  }
  const item = (id) => (data && data.items[id]) || null;
  const icon = (id) => (item(id) ? `<img src="${item(id).icon}" alt="" title="${esc(item(id).name)}">` : '');
  const champRow = (c) => { const ch = byKey.get(c.championId); return ch ? `<div class="stat-row"><img src="${ch.icon}" alt=""><span class="nm">${esc(ch.name)}</span><span class="${wrClass(c.winRate)}">${pctText(c.winRate)}</span><span class="g">${c.games.toLocaleString('en-US')}</span></div>` : ''; };
  const optRow = (o, slot) => { const d = item(o.id); return d ? `<div class="stat-row"><img src="${d.icon}" alt=""><span class="nm">${esc(d.name)} <small class="g">item ${slot}</small></span><span class="${wrClass(o.win)}">${pctText(o.win)}</span><span class="g">${o.games ? `${o.games.toLocaleString('en-US')} games` : ''}</span></div>` : ''; };
  const block = (title, rows) => `<div class="glass"><h4>${title}</h4><div class="stat-list">${rows || '<div class="sub" style="margin:0">Not enough games yet.</div>'}</div></div>`;
  const later = m.later.flatMap((opts, i) => opts.slice(0, 2).map((o) => optRow(o, i + 4))).join('');
  box.innerHTML = `<div class="glass detail-build" style="max-width:900px">
      <h4>${esc(champ.name)} ${ROLES[role]} · ${esc(m.source)} this patch</h4>
      <div class="db-stats"><span><b class="${wrClass(m.winRate)}">${pctText(m.winRate)}</b> win rate</span><span><b>${(m.pickRate * 100).toFixed(1)}%</b> pick</span><span><b>${(m.banRate * 100).toFixed(1)}%</b> ban</span><span><b>${m.games.toLocaleString('en-US')}</b> games</span></div>
      <div class="db-row"><span class="mu-sub">Start</span>${m.starter.map(icon).join('')}<span class="mu-sub">Core</span>${m.core.map(icon).join('<span class="arrow">›</span>')}<span class="mu-sub">Boots</span>${m.boots.slice(0, 1).map(icon).join('')}${m.coreWin ? `<span class="sub" style="margin:0">${pctText(m.coreWin)} win rate · ${m.coreGames.toLocaleString('en-US')} games</span>` : ''}</div>
    </div>
    <div class="stats-grid" style="max-width:900px">
      ${block(`Strong against · ${ROLES[role]}`, m.strong.map(champRow).join(''))}
      ${block(`Weak against · ${ROLES[role]}`, m.weak.map(champRow).join(''))}
      ${block('Later items (pick by game)', later)}
    </div>`;
}

async function loadDetailRunes(champ) {
  detailPages = [];
  detailPageIndex = 0;
  const box = $('#detailRunes');
  const note = $('#detailRunesNote');
  $('#detailImport').disabled = true;
  $('#detailTabs').innerHTML = '';
  if (!status.connected) {
    note.textContent = 'Open the League client to load Riot\'s recommended runes. Showing a sample page.';
    detailPages = demoPages(champ);
    box.innerHTML = runePageHtml(detailPages[0]);
    return;
  }
  note.textContent = "Riot's recommended page, by role";
  box.innerHTML = '<div class="runes-empty">Loading runes from the League client…</div>';
  const r = await api.runes(champ.key, detailRole);
  if (detailChamp !== champ) return;
  detailPages = r.ok ? r.data : [];
  const draw = () => {
    $('#detailTabs').innerHTML = detailPages.length > 1 ? detailPages.map((p, i) => `<button class="seg-btn ${i === detailPageIndex ? 'active' : ''}" data-i="${i}">${esc(p.keystoneName || `Page ${i + 1}`)}</button>`).join('') : '';
    $$('#detailTabs .seg-btn').forEach((b) => b.addEventListener('click', () => { detailPageIndex = Number(b.dataset.i); draw(); }));
    box.innerHTML = detailPages.length ? runePageHtml(detailPages[detailPageIndex]) : '<div class="runes-empty">No recommended page for this role.</div>';
    $('#detailImport').disabled = !detailPages.length;
  };
  draw();
}

// ================= Profile =================
let profileLoading = false;
let profileRank = null; // your solo rank, once the profile has loaded
// What Draftwise has learned from your saved games: where you win, and who beats you.
function personalHtml(mine) {
  if (!mine || !mine.games) return '';
  const champ = (x, extra) => { const c = byKey.get(x.championId); return c ? `<button class="m-champ" data-champ="${c.id}"><img src="${c.icon}" alt=""><div><b>${esc(c.name)}</b><small>${extra}</small></div></button>` : ''; };
  const roles = Object.entries(mine.roleCounts || {}).filter(([r]) => ROLES[r]).sort((x, y) => y[1] - x[1]).map(([r, n]) => `${ROLES[r]} ${n}`).join(' · ');
  return `<h3 class="section-title">Your champions <small class="sub" style="margin-left:8px;font-weight:500">from ${mine.games} saved games (${mine.wins}W ${mine.games - mine.wins}L)${roles ? ' · ' + roles : ''}. DraftWise saves every game you play, so this gets sharper over time.</small></h3>
    <div class="mastery">${mine.pool.slice(0, 8).map((x) => champ(x, `${x.wins}W ${x.games - x.wins}L · ${Math.round(x.winRate * 100)}%`)).join('')}</div>
    ${mine.toughest.length ? `<h3 class="section-title">Lane opponents you've lost to</h3><div class="mastery">${mine.toughest.map((x) => champ(x, `you're ${x.wins}-${x.losses} against them`)).join('')}</div><p class="sub">Records this short are mostly luck: across your opponents, results vary no more than chance would make them, so these aren't reasons to ban. Bans in champion select come from how often you'd face a champion in your lane at your rank and how much it wins there.</p>` : ''}`;
}

// Champion pool coach: a main and two backups per role, and what to drop.
async function loadCoach() {
  const box = $('#coachBox');
  if (!box) return;
  const r = await api.coachPools().catch(() => null);
  if (!$('#coachBox')) return;
  if (!r || !r.pools.some((p) => p.main)) {
    box.innerHTML = '<div class="sub">Play a few games and DraftWise will build your pool from what you win on.</div>';
    return;
  }
  const card = (c, label) => {
    const ch = byKey.get(c.championId);
    return ch ? `<div class="coach-card ${label === 'Main' ? 'main' : ''}"><img src="${ch.icon}" alt=""><div><span class="coach-label">${label}</span><b>${esc(ch.name)}</b><small>${c.reasons.map(esc).join(' · ')}</small></div></div>` : '';
  };
  box.innerHTML = r.pools.filter((p) => p.main).map((p) => `<div class="coach-role"><div class="team-label">${ROLES[p.role] || p.role}</div><div class="coach-cards">${card(p.main, 'Main')}${p.backups.map((b) => card(b, 'Backup')).join('')}</div>${p.main.weak && p.main.weak.length ? `<small class="sub" style="margin:0">${esc(byKey.get(p.main.championId)?.name || '')}'s hardest matchups: ${p.main.weak.map(esc).join(', ')}. Pick a backup into those.</small>` : ''}</div>`).join('') +
    (r.drop.length ? `<div class="coach-role"><div class="team-label">Rethink</div>${r.drop.map((d) => `<div class="coach-drop"><img src="${byKey.get(d.championId)?.icon || ''}" alt=""><span class="chip ${d.verdict === 'drop' ? 'chip-bad' : 'chip-warn'}">${d.verdict === 'drop' ? 'Drop' : d.verdict === 'offmeta' ? 'Weak this patch' : 'Practice'}</span><b>${esc(d.name)}</b><small>${esc(d.text)}</small></div>`).join('')}</div>` : '');
}

async function renderProfile() {
  const body = $('#profileBody');
  if (!status.connected) {
    body.innerHTML = `<header class="page-head"><div><div class="eyebrow">Your account</div><h2>Profile</h2></div></header>
      <div class="empty"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg><b>Open the League client</b>Your rank, top champions and recent matches show up here once DraftWise is connected.</div>`;
    return;
  }
  if (profileLoading) return;
  profileLoading = true;
  if (!body.querySelector('.profile-head')) body.innerHTML = '<div class="empty"><b>Loading your profile…</b></div>';
  const [r, mine] = await Promise.all([api.profile(), api.personalSummary().catch(() => null)]);
  profileLoading = false;
  if (!r.ok) {
    body.innerHTML = `<div class="empty"><b>Couldn't load your profile</b>${esc(r.error)}</div>`;
    return;
  }
  const { summoner: s = {}, ranked = {}, mastery = [], matches = [] } = r.data;
  profileRank = ranked.solo || null;
  const rankCard = (label, x) => `<div class="rank-card glass"><div class="q">${label}</div><div class="t" style="color:${x ? TIER_COLOURS[x.tier] : 'var(--muted)'}">${rankText(x)}</div><div class="l">${x ? `${x.lp} LP · ${x.wins}W ${x.losses}L · ${winRate(x)}%` : 'No games this season'}</div></div>`;
  const wins = matches.filter((m) => m.win).length;
  const k = matches.reduce((a, m) => a + m.kills, 0), d = matches.reduce((a, m) => a + m.deaths, 0), as = matches.reduce((a, m) => a + m.assists, 0);
  const kda = matches.length ? ((k + as) / Math.max(1, d)).toFixed(2) : '–';
  body.innerHTML = `
    <div class="profile-head">
      <img src="${data.profileIconBase}${s.profileIconId || 29}.png" alt="">
      <div><div class="eyebrow">Your account</div><h2>${esc(s.gameName || s.displayName || 'Summoner')} ${s.tagLine ? `<small>#${esc(s.tagLine)}</small>` : ''}</h2><div class="sub">Level ${s.summonerLevel || '–'}</div></div>
    </div>
    <div class="rank-cards">
      ${rankCard('Ranked Solo/Duo', ranked.solo)}
      ${rankCard('Ranked Flex', ranked.flex)}
      <div class="rank-card glass"><div class="q">Last ${matches.length} games</div><div class="t">${matches.length ? Math.round((wins / matches.length) * 100) + '%' : '–'}</div><div class="l">${wins}W ${matches.length - wins}L · ${kda} KDA</div></div>
    </div>
    ${(() => {
      const q = sessionQueue(sessionData);
      const d = q && sessionData && sessionData[q];
      const hist = d && d.history && d.history.filter((x) => x.ladder != null);
      if (!hist || hist.length < 3) return '';
      const W = 600, H = 72;
      const vals = hist.map((x) => x.ladder);
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const span = Math.max(1, hi - lo);
      const tx = (i) => ((i / (hist.length - 1)) * W).toFixed(1);
      const ty = (v) => (H - 10 - ((v - lo) / span) * (H - 20)).toFixed(1);
      const pts = hist.map((x, i) => `${tx(i)},${ty(x.ladder)}`).join(' ');
      const first = hist[0], last = hist[hist.length - 1];
      const rankStr = (x) => `${x.tier[0]}${x.tier.slice(1).toLowerCase()} ${x.division} ${x.lp}LP`;
      const delta = last.ladder - first.ladder;
      const deltaStr = `${delta >= 0 ? '+' : ''}${delta} LP since first game`;
      const dotColor = (i) => i === hist.length - 1 ? 'var(--accent)' : 'rgba(var(--accent-rgb),.45)';
      return `<h3 class="section-title">LP history <small class="sub" style="margin-left:8px;font-weight:500">${q === 'flex' ? 'Ranked Flex' : 'Ranked Solo/Duo'} · last ${hist.length} snapshots · ${esc(deltaStr)}</small></h3>
        <div class="glass lp-history-card"><svg class="lp-history-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
          <defs><linearGradient id="lpGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".18"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
          <polygon points="${pts} ${tx(hist.length - 1)},${H} 0,${H}" fill="url(#lpGrad)"/>
          <polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>
          ${hist.map((x, i) => `<circle cx="${tx(i)}" cy="${ty(x.ladder)}" r="${i === hist.length - 1 ? 4 : 2.5}" fill="${dotColor(i)}"/>`).join('')}
        </svg><div class="lp-history-meta"><span>${esc(rankStr(first))}</span><span class="lp-now">${esc(rankStr(last))}</span></div></div>`;
    })()}
    ${mastery.length ? `<h3 class="section-title">Top champions</h3><div class="mastery">${mastery.map((m) => {
      const c = byKey.get(m.championId);
      return c ? `<button class="m-champ" data-champ="${c.id}"><img src="${c.icon}" alt=""><div><b>${esc(c.name)}</b><small>Mastery ${m.level} · ${(m.points / 1000).toFixed(m.points >= 100000 ? 0 : 1)}k</small></div></button>` : '';
    }).join('')}</div>` : ''}
    <h3 class="section-title">Your roles <small class="sub" style="margin-left:8px;font-weight:500">your ranked win rate in each role this season: queue the ones you win on</small></h3>
    <div class="roles-box glass" id="rolesBox">${rolesHtml()}</div>
    <h3 class="section-title">Your champion pool <small class="sub" style="margin-left:8px;font-weight:500">a main and two backups per role: champions you win on, strong this patch, covering each other's bad matchups</small></h3>
    <div class="coach glass" id="coachBox"><div class="sub">Building your pool…</div></div>
    ${personalHtml(mine)}
    <h3 class="section-title">Recent matches</h3>
    ${matches.length ? `<div class="matches">${matches.map((m) => {
      const c = byKey.get(m.championId);
      return `<div class="match ${m.win ? 'win' : 'loss'}"><div class="stripe"></div>${c ? `<img src="${c.icon}" alt="">` : '<div></div>'}
        <div><b>${esc(c?.name || 'Unknown')}</b><small>${esc(QUEUES[m.queueId] || m.mode || 'Game')}</small></div>
        <div><span class="res">${m.win ? 'VICTORY' : 'DEFEAT'}</span><br><small>${fmtDuration(m.duration)}</small></div>
        <div><b>${m.kills} / ${m.deaths} / ${m.assists}</b><small>${((m.kills + m.assists) / Math.max(1, m.deaths)).toFixed(2)} KDA</small></div>
        <div class="hide-sm"><b>${m.cs} CS</b><small>${ago(m.created)}</small></div></div>`;
    }).join('')}</div>` : '<div class="empty"><b>No recent matches</b>Play a game and it shows up here.</div>'}`;
  body.querySelectorAll('.m-champ').forEach((b) => b.addEventListener('click', () => openChampion(b.dataset.champ)));
  loadCoach();
  if (!roleData) api.roleCoach().then((x) => { if (x && x.roles) roleData = x; const el = $('#rolesBox'); if (el) el.innerHTML = rolesHtml(); }).catch(() => {});
}

// ================= Settings =================
function applyAccent() {
  const hex = config.accent || '#36d1c4';
  document.documentElement.style.setProperty('--accent', hex);
  document.documentElement.style.setProperty('--accent-rgb', hexToRgb(hex).join(', '));
  aurora.setColour(hexToRgb(hex));
}
function syncSettings() {
  $$('[data-setting]').forEach((el) => (el.checked = !!config[el.dataset.setting]));
  $('#autoImport').checked = !!config.autoImportRunes;
  document.body.classList.toggle('reduce-motion', !!config.reduceMotion);
  aurora.setRunning(!config.reduceMotion);
  $('#swatches').innerHTML = SWATCHES.map((c) => `<button class="swatch ${c === config.accent ? 'sel' : ''}" data-swatch="${c}" style="background:${c}" title="${c}"></button>`).join('');
  $$('[data-swatch]').forEach((b) => b.addEventListener('click', async () => {
    config = await api.setConfig({ accent: b.dataset.swatch });
    applyAccent();
    syncSettings();
  }));
  applyAccent();
}
// Place the overlays: move mode on/off, and back to the default spots.
let overlayMoving = false;
function renderMoveButton() {
  $('#moveOverlays').textContent = overlayMoving ? 'Done moving' : 'Move overlays';
}
$('#moveOverlays').addEventListener('click', async () => {
  overlayMoving = await api.setOverlayMove(!overlayMoving);
  renderMoveButton();
  if (overlayMoving) snack('Drag the overlays where you want them, then click Done moving (or Ctrl + Shift + M).');
});
$('#resetOverlays').addEventListener('click', async () => {
  await api.resetOverlays();
  snack('Overlays moved back to their default spots');
});
api.onOverlayState((s) => {
  overlayMoving = !!s.moveMode;
  renderMoveButton();
});
$$('[data-setting]').forEach((el) => el.addEventListener('change', async () => {
  config = await api.setConfig({ [el.dataset.setting]: el.checked });
  syncSettings();
  if (el.dataset.setting === 'autoUpdate') renderVersion(lastUpdateStatus);
}));

// League's own display settings (attack range, turret range), changed through the League client.
async function renderLeagueDisplay() {
  const boxes = $$('[data-league-setting]');
  if (!boxes.length) return;
  const s = await api.leagueSettings().catch(() => ({ connected: false }));
  const note = $('#leagueDisplayNote');
  boxes.forEach((el) => {
    const v = s.values ? s.values[el.dataset.leagueSetting] : null;
    el.checked = !!v;
    el.disabled = !s.ready || v == null;
  });
  note.textContent = !s.connected ? 'Open the League client to change these. They switch League\'s own settings, the same as ticking them in League\'s settings menu.'
    : !s.ready ? 'The League client did not send its settings. Try again in a moment.'
    : 'These switch League\'s own settings, the same as ticking them in League\'s settings menu. They apply from your next game.';
}
$$('[data-league-setting]').forEach((el) => el.addEventListener('change', async () => {
  el.disabled = true;
  const r = await api.setLeagueSetting(el.dataset.leagueSetting, el.checked).catch((err) => ({ ok: false, error: String(err) }));
  if (r.ok) snack(el.checked ? 'Turned on in League. It applies from your next game.' : 'Turned off in League.');
  else snack(`Could not change it: ${r.error || 'unknown error'}`);
  renderLeagueDisplay();
}));
api.onStatus(() => { if (currentView === 'settings') renderLeagueDisplay(); });

// ================= Win-rate data settings =================
function renderStatsStatus(s, info) {
  const status = $('#statsStatus');
  const bar = $('#statsBar');
  const target = s.target || Number($('#statsTarget').value) || 2000;
  bar.style.width = `${Math.min(100, ((s.matches || 0) / target) * 100)}%`;
  $('#statsCollect').textContent = s.running ? 'Stop' : s.matches ? 'Collect more' : 'Collect games';
  if (s.error) status.innerHTML = `<span style="color:var(--bad)">${esc(s.error)}</span>`;
  else if (s.running) status.textContent = `Collecting from Riot: ${s.matches} games on patch ${s.patch} from ${s.players} players${s.waiting ? ` · waiting ${s.waiting}s for Riot's rate limit` : ''}…`;
  else if (s.matches) status.textContent = `${s.matches} ${s.bracketLabel || ''} ranked games on patch ${s.patch} (${(info && info.regions[s.region]) || s.region}). Counters and item win rates are live.`;
  else status.textContent = info && !info.hasKey ? 'No data yet. Add your key, then collect games.' : 'No data yet for this patch and region.';
}

let statsInfo = null;
async function initStatsSettings() {
  statsInfo = await api.statsInfo();
  $('#statsRegion').innerHTML = Object.entries(statsInfo.regions).map(([k, v]) => `<option value="${k}" ${k === statsInfo.region ? 'selected' : ''}>${esc(v)}</option>`).join('');
  $('#statsBracket').innerHTML = Object.entries(statsInfo.brackets).map(([k, v]) => `<option value="${k}" ${k === statsInfo.bracket ? 'selected' : ''}>${esc(v)}</option>`).join('');
  $('#statsKey').placeholder = statsInfo.hasKey ? 'Key saved (enter a new one to replace it)' : 'RGAPI-...';
  renderStatsStatus(statsInfo.status, statsInfo);
  statsSummary = await api.statsSummary();
}
$('#statsRegion').addEventListener('change', async (e) => {
  await api.statsSetRegion(e.target.value);
  await initStatsSettings();
  matchupKey = '';
  renderLive();
});
api.metaTiers().then((t) => {
  $('#buildTier').innerHTML = Object.entries(t.tiers).map(([k, v]) => `<option value="${k}" ${k === t.tier ? 'selected' : ''}>${esc(v)}</option>`).join('');
});
$('#buildTier').addEventListener('change', async (e) => {
  await api.metaSetTier(e.target.value);
  snack(`Builds now from ${e.target.selectedOptions[0].textContent} games`);
});
$('#statsBracket').addEventListener('change', async (e) => {
  await api.statsSetBracket(e.target.value);
  await initStatsSettings();
  matchupKey = '';
  renderLive();
});
$('#statsKeySave').addEventListener('click', async () => {
  const v = $('#statsKey').value.trim();
  if (!v) return;
  const ok = await api.statsSetKey(v);
  $('#statsKey').value = '';
  snack(ok ? 'Riot API key saved' : "Couldn't save the key", !ok);
  await initStatsSettings();
});
$('#statsGetKey').addEventListener('click', () => api.openExternal('https://developer.riotgames.com/'));
$('#statsCollect').addEventListener('click', async () => {
  const s = (await api.statsInfo()).status;
  if (s.running) return api.statsStop();
  const r = await api.statsCollect(Number($('#statsTarget').value));
  if (!r.ok) snack(r.error, true);
});
api.onStatsProgress(async (s) => {
  renderStatsStatus(s, statsInfo);
  if (s.done || s.error || s.matches % 20 === 0) {
    statsSummary = await api.statsSummary();
    matchupKey = '';
  }
});


// ================= Scouting (loading screen and in game) =================
let scouting = null;
const SCOUT_GOOD_FOR_US = new Set(['new', 'autofill', 'cold']); // weaknesses (on the enemy side)
function scoutRow(p) {
  const c = byKey.get(p.championId);
  const rank = p.rank ? `<span class="tier" style="color:${TIER_COLOURS[p.rank.tier] || 'inherit'}">${rankText(p.rank)}</span>${p.rankQueue === 'flex' ? ' <small>(flex)</small>' : ''}` : '<span class="tier" style="color:var(--muted)">Unranked</span>';
  const wrs = c ? seasonBits(p, c.name) : [];
  const exp = p.loading && !wrs.length ? 'loading games…' : `${p.champ.points ? `${Math.round(p.champ.points / 1000)}k mastery` : 'no mastery'}${wrs.length ? ` · ${wrs.join(' · ')}` : p.champ.games != null ? ` · ${p.champ.games} of last ${p.recent ? p.recent.games : 20} games` : ''}`;
  const tags = (p.tags || []).map((t) => {
    const weak = SCOUT_GOOD_FOR_US.has(t.kind);
    const cls = p.ally ? (weak ? 'chip-warn' : 'chip-good') : weak ? 'chip-good' : 'chip-bad';
    return `<span class="chip ${cls}">${esc(t.text)}</span>`;
  }).join('');
  return `<div class="scout-row ${p.isMe ? 'me' : ''}">${c ? `<img src="${c.icon}" alt="" title="${esc(c.name)}">` : '<span></span>'}<div class="sc-main"><b>${esc(p.isMe ? 'You' : c ? c.name : 'Player')}</b><small>${ROLES[p.position] ? ROLES[p.position] + ' · ' : ''}${rank} · ${exp}</small><div class="sc-tags">${tags}</div></div></div>`;
}
// The enemy to play against: the weakest player on their team, and what to do about it for your role.
function targetPlan(s) {
  if (!s || !s.players) return null;
  const me = s.players.find((p) => p.isMe);
  const enemies = s.players.filter((p) => !p.ally && p.weak && byKey.get(p.championId));
  if (!enemies.length) return null;
  const sorted = [...enemies].sort((a, b) => b.weak.score - a.weak.score);
  const target = sorted[0].weak.score >= 2 ? sorted[0] : null;
  const threat = sorted[sorted.length - 1].weak.score <= -2 && sorted[sorted.length - 1] !== target ? sorted[sorted.length - 1] : null;
  if (!target && !threat) return null;
  const myRole = me && me.position;
  const lanePhrase = (pos) => ({ top: 'top', jungle: 'their jungle', middle: 'mid', bottom: 'bot', utility: 'bot' }[pos] || 'their lane');
  let plan = '';
  if (target) {
    const c = byKey.get(target.championId).name;
    const tPos = target.position;
    const sameLane = myRole && (tPos === myRole || (['bottom', 'utility'].includes(tPos) && ['bottom', 'utility'].includes(myRole)));
    if (myRole === 'jungle' && tPos === 'jungle') plan = `Their jungler ${c} is the weak link: invade and contest scuttle early, and track them to counter-gank.`;
    else if (myRole === 'jungle') plan = `Gank ${lanePhrase(tPos)} first and keep pressuring ${c}. One early kill there snowballs the game.`;
    else if (sameLane) plan = `Your lane opponent is the weak link. Play aggressive at levels 2–3 and ping your jungler to camp your lane.`;
    else if (tPos === 'jungle') plan = `Their jungler ${c} is the weak link. Ward your jungle entrances and help your jungler fight for scuttle.`;
    else plan = `Push your wave, then roam or ping your jungler to play ${lanePhrase(tPos)} side. ${c} is the one to punish.`;
  }
  return { target, threat, plan };
}
function targetHtml(s) {
  const t = targetPlan(s);
  if (!t) return '';
  const champ = (p) => byKey.get(p.championId);
  const roleOfP = (p) => (ROLES[p.position] ? ` · ${ROLES[p.position]}` : '');
  return `<div class="tg-box">
    ${t.target ? `<div class="tg-row target"><img src="${champ(t.target).icon}" alt=""><div class="tg-main"><div class="tg-head"><span class="tg-tag">Target</span><b>${esc(champ(t.target).name)}</b><small>${roleOfP(t.target)}</small></div><div class="tg-why">${t.target.weak.why.slice(0, 3).map((w) => `<span>${esc(w)}</span>`).join('')}</div><div class="tg-plan">${esc(t.plan)}</div></div></div>` : ''}
    ${t.threat ? `<div class="tg-row threat"><img src="${champ(t.threat).icon}" alt=""><div class="tg-main"><div class="tg-head"><span class="tg-tag">Respect</span><b>${esc(champ(t.threat).name)}</b><small>${roleOfP(t.threat)}</small></div><div class="tg-why">${t.threat.weak.strong.slice(0, 3).map((w) => `<span>${esc(w)}</span>`).join('')}</div><div class="tg-plan">Don't fight them 1v1 early. Make them come to your team.</div></div></div>` : ''}
  </div>`;
}
function scoutHtml(s) {
  if (!s || !s.players || !s.players.length) return '';
  const allies = s.players.filter((p) => p.ally);
  const enemies = s.players.filter((p) => !p.ally);
  const name = (p) => (byKey.get(p.championId) || {}).name || 'an enemy';
  const weak = enemies.filter((p) => p.tags.some((t) => SCOUT_GOOD_FOR_US.has(t.kind)));
  const threats = enemies.filter((p) => p.tags.some((t) => t.kind === 'onetrick' || t.kind === 'hot'));
  const summary = [
    weak.length ? `<span class="good-wr">Weak spots:</span> ${weak.map((p) => `${esc(name(p))} (${esc(p.tags.find((t) => SCOUT_GOOD_FOR_US.has(t.kind)).text.split(':')[0].split(' (')[0].toLowerCase())})`).join(', ')}` : '',
    threats.length ? `<span class="bad-wr">Respect:</span> ${threats.map((p) => `${esc(name(p))} (${esc(p.tags.find((t) => t.kind === 'onetrick' || t.kind === 'hot').text.split(':')[0].toLowerCase())})`).join(', ')}` : '',
  ].filter(Boolean).join(' · ');
  return `<div class="runes-head"><div><h3>Scouting</h3><small>Ranks, champion experience, autofill and streaks for everyone in this game</small></div></div>
    ${targetHtml(s)}
    ${summary ? `<div class="scout-sum">${summary}</div>` : ''}
    <div class="scout-cols"><div><div class="team-label">Your team</div>${allies.map(scoutRow).join('')}</div><div><div class="team-label">Enemy team</div>${enemies.map(scoutRow).join('')}</div></div>`;
}
// "52% (120)": a win rate and how many games it's from.
function wrText(rec) {
  if (!rec) return '';
  const games = rec.games != null ? rec.games : rec.wins + rec.losses;
  if (!games) return '';
  const wr = rec.wins / games;
  return `<span class="${wrClass(wr)}">${Math.round(wr * 100)}%</span> <small>(${games})</small>`;
}
// Season record for a scouted player: overall, and on the champion they're playing (season if known,
// otherwise their recent games).
function seasonBits(p, champName) {
  const bits = [];
  if (p.season) bits.push(`${wrText(p.season)} season`);
  if (p.seasonChamp) bits.push(`${wrText(p.seasonChamp)} on ${esc(champName)}`);
  else if (p.champ && p.champ.games) bits.push(`${wrText({ wins: p.champ.wins, games: p.champ.games })} on ${esc(champName)} lately`);
  return bits;
}
// A team's combined record: all their season games, and their games on the champions they're playing.
function teamRecord(players) {
  const sum = (key) => players.reduce((acc, p) => (p[key] ? { wins: acc.wins + p[key].wins, games: acc.games + (p[key].games != null ? p[key].games : p[key].wins + p[key].losses) } : acc), { wins: 0, games: 0 });
  return { season: sum('season'), champ: sum('seasonChamp') };
}

// In the scoreboard: rank and the strongest flag for a player, from scouting.
function scoutLine(c, enemy) {
  if (!scouting || !c) return '';
  const p = scouting.players.find((x) => x.championId === c.key && x.ally === !enemy);
  if (!p) return '';
  const rank = p.rank ? ` · <span style="color:${TIER_COLOURS[p.rank.tier] || 'inherit'}">${rankText(p.rank)}</span>` : '';
  const wrs = seasonBits(p, c.name);
  const t = (p.tags || [])[0];
  const weak = t && SCOUT_GOOD_FOR_US.has(t.kind);
  const cls = !t ? '' : p.ally ? (weak ? 'warn' : 'good') : weak ? 'good' : 'bad';
  return `${rank}${wrs.length ? ` · ${wrs.join(' · ')}` : ''}${t ? ` <span class="sb-flag ${cls}" title="${esc(p.tags.map((x) => x.text).join(' · '))}">${esc(t.text.split(':')[0].split(' (')[0])}</span>` : ''}`;
}
function scoutSummaryHtml(s) {
  if (!s || !s.players) return '';
  const name = (p) => (byKey.get(p.championId) || {}).name || 'an enemy';
  const enemies = s.players.filter((p) => !p.ally);
  const weak = enemies.filter((p) => p.tags.some((t) => SCOUT_GOOD_FOR_US.has(t.kind)));
  const threats = enemies.filter((p) => p.tags.some((t) => t.kind === 'onetrick' || t.kind === 'hot'));
  if (!weak.length && !threats.length) return '';
  const row = (p, kinds, cls) => `<div class="r-row two"><span class="r-champ">${byKey.get(p.championId) ? `<img src="${byKey.get(p.championId).icon}" alt="">` : ''}<span class="r-name"><b>${esc(name(p))}</b></span></span><span class="r-why ${cls}">${esc(p.tags.find((t) => kinds(t.kind)).text)}</span></div>`;
  const rows = [...weak.map((p) => row(p, (k) => SCOUT_GOOD_FOR_US.has(k), 'good-wr')), ...threats.filter((p) => !weak.includes(p)).map((p) => row(p, (k) => k === 'onetrick' || k === 'hot', 'bad-wr'))].slice(0, 3);
  return `${cardHead('Scouting', 'enemy team')}<div class="r-list">${rows.join('')}</div>`;
}
function renderScout() {
  const html = scoutHtml(scouting);
  const inGame = ['InProgress', 'GameStart', 'Reconnect'].includes(status.phase) || !!(advice && !advice.preview);
  setHTML($('#scoutLobby'), inGame ? html : '');
  $('#scoutLobby').classList.toggle('hidden', !inGame || !html);
  setHTML($('#gScout'), '');
  $('#gScout').classList.add('hidden');
  renderPlan();
  if (advice && !$('#liveGame').classList.contains('hidden')) renderGame(advice); // scoreboard flags
}
api.onScout((s) => {
  scouting = s;
  renderScout();
  refreshPlan();
});
api.scoutCurrent().then((s) => {
  scouting = s;
  renderScout();
  refreshPlan();
});

// ================= Team composition (champion select) =================
const isFrontline = (c) => c.tags.includes('Tank') || (c.tags[0] === 'Fighter' && c.info.defense >= 6);
function damageOf(c, kit) {
  if (kit) return damageLabel(kit, c);
  return c.info.magic > c.info.attack ? 'magic damage' : 'physical damage';
}
function compOf(list, kits) {
  const comp = { n: list.length, physical: 0, magic: 0, front: 0, cc: 0 };
  for (const c of list) {
    const d = damageOf(c, kits[c.id]);
    if (d === 'magic damage') comp.magic += 1;
    else if (d === 'physical damage') comp.physical += 1;
    else { comp.magic += 0.5; comp.physical += 0.5; }
    if (isFrontline(c)) comp.front += 1;
    comp.cc += kits[c.id] ? kits[c.id].hardCc.length : 0;
  }
  return comp;
}
// What your team is missing, once enough of it is picked.
function teamNeeds(comp) {
  if (comp.n < 3) return [];
  const needs = [];
  if (comp.magic < 0.5) needs.push('magic');
  if (comp.physical < 0.5) needs.push('physical');
  if (comp.front === 0) needs.push('frontline');
  if (comp.n >= 4 && comp.cc < 3) needs.push('cc');
  return needs;
}
const NEED_TEXT = { magic: 'magic damage', physical: 'physical damage', frontline: 'a frontline', cc: 'crowd control' };
function fillsNeeds(c, needs, kit) {
  return needs.filter((n) => (n === 'magic' ? damageOf(c, kit) !== 'physical damage' : n === 'physical' ? damageOf(c, kit) !== 'magic damage' : n === 'frontline' ? isFrontline(c) : n === 'cc' ? (kit ? kit.hardCc.length >= 2 : c.tags.includes('Tank') || c.tags.includes('Support')) : false));
}
// Ranks candidate picks for this game by what the data supports (patch 16.24 research):
//  - champion strength in your role this patch,
//  - the lane matchup when the opponent is known: the estimated real win rate (main.js counterRow:
//    both champions' strength plus as much of the matchup's own record as its games can be trusted),
//  - your own record on the champion, as a small tie-break.
// "chance" is that estimated win rate. Kit-against-their-team rules (+2 for a marksman against two
// tanks and the like) and "your team needs magic damage" were taken out: across 7,000+ teammate pairs,
// damage mix, frontline and crowd control showed no measurable effect on wins (+0.04 +/- 0.07 points),
// and cross-team pairings outside the lane have no data to test them on.
function carryPicks({ ids, lane, counters, opp, pool, coachSet }) {
  const byCounter = new Map(counters.map((c) => [c.championId, c]));
  const byPool = new Map(pool.map((y) => [y.championId, y]));
  return ids.map((id) => {
    const c = byKey.get(id);
    if (!c) return null;
    const reasons = [];
    const l = lane[id];
    const g = opp ? byCounter.get(id) : null;
    // Lane win rates pulled toward 50% by 1,000 games, so a rare pick's lucky record doesn't count.
    const strength = l ? (l.winRate * (l.play || 0) + 0.5 * 1000) / ((l.play || 0) + 1000) : 0.5;
    let chance = g && g.smoothed != null ? g.smoothed : strength;
    if (l) reasons.push({ v: strength - 0.5, text: `${TIER_NAMES[Math.min(l.tier, 5)]} tier: wins ${pctText(l.winRate)} in this role` });
    if (g) reasons.push({ v: g.smoothed - 0.5, text: `${g.smoothed >= 0.5 ? 'Favoured' : 'Behind'} vs ${opp.name}: about ${pctText(g.smoothed)} (${g.games.toLocaleString('en-US')} games)` });
    const y = byPool.get(id);
    if (y && y.games >= 3) {
      reasons.push({ v: y.est ? y.est.edge : y.winRate - 0.5, text: `You're ${y.wins}–${y.games - y.wins} on it${y.est ? `: about ${y.est.edge >= 0 ? '+' : '−'}${Math.abs(y.est.edge * 100).toFixed(1)} for you` : ''}` });
      chance += y.est ? y.est.edge : 0;
    } else if (coachSet.has(id)) reasons.push({ v: 0.001, text: 'In your pool' });
    return { id, score: chance, chance: Math.max(0.35, Math.min(0.65, chance)), reasons, pool: coachSet.has(id) || !!y };
  }).filter((x) => x && x.reasons.length).sort((a, b) => b.score - a.score);
}
const compText = (comp) => `${Math.round(comp.physical)} physical · ${Math.round(comp.magic)} magic · ${comp.front} frontline${comp.cc ? ` · ${comp.cc} hard CC` : ''}`;

// ================= Tier list =================
// The best champions in each lane this patch, for a rank range you choose.
const TIER_NAMES = ['OP', 'S', 'A', 'B', 'C', 'D'];
let tierRole = 'middle';
let tierRank = '';
let tierSort = 'rank';
let tierRows = [];
let tierLoading = null; // { done, total } while a rank's list fills in
let tierRanks = null;
let tierPool = new Set();
const PATCH_NOTES = [
  {
    version: '0.46.7',
    date: 'December 2026',
    title: 'Bans, Picks And Comps At Your Rank',
    changes: [
      { type: 'improve', text: '<b>Bans for your rank and your lane:</b> Emerald+ numbers explain only about a third of champion strength in Bronze, and a ban only gains in your own lane (elsewhere your teammate is as likely to get the champion). Bans are now the champions you\'d most often face in your lane at your rank times how much they win there, plus anything that beats your hovered pick.' },
      { type: 'improve', text: '<b>Your own champions count:</b> measured from your games, your results differ by champion far more than counter-picking is worth. Counters, Ready picks and pick lists now add your estimated edge on each champion. Short "nemesis" records turned out to be luck and no longer drive bans.' },
      { type: 'fix', text: '<b>Team-comp rules out of the rankings:</b> across 7,000+ teammate pairs, mixing AP/AD, a frontline or crowd control made no measurable difference. No more points for "your team needs magic damage"; the carry card is now "Strongest picks for this game" with a real estimated win rate.' },
      { type: 'improve', text: '<b>Duo partners by real synergy:</b> pairings only matter measurably for bot + support (a little for jungle + mid); the partner list ranks by strength plus the trusted part of the pairing.' },
      { type: 'fix', text: '<b>Tier list:</b> other ranks now show each champion\'s numbers for the chosen role with exact win rates; "All ranks" (really Emerald+) is gone.' },
    ],
  },
  {
    version: '0.46.6',
    date: 'December 2026',
    title: 'Build Paths',
    changes: [
      { type: 'fix', text: '<b>Builds as paths, not one exact order:</b> the single three-item build matched only about 17% of a champion\'s players (9% for Kayn). Builds now show the paths players take: the main one matches about half of them, the paths shown together nearly 9 in 10.' },
      { type: 'fix', text: '<b>The in-game advisor follows your path:</b> once you finish your first item, advice follows players who built the same. Kayn opening Black Cleaver gets Rhaast items, not the Shadow Assassin build.' },
      { type: 'new', text: '<b>Other paths</b> in every build card and counter plan, with how many players take each.' },
      { type: 'improve', text: '<b>Bigger samples:</b> when a matchup has few games, the champion\'s paths come from its games against the lane\'s five most played opponents (about 2,000 games for the main path).' },
    ],
  },
  {
    version: '0.46.5',
    date: 'December 2026',
    title: 'Counter Plans',
    changes: [
      { type: 'new', text: '<b>A full plan for every counter:</b> open any pick under "Counters vs …" for the rune page, summoner spells, start, core items, boots, next items, items that answer the opponent and skill order for that exact matchup, with one-click import of the runes and the item set.' },
      { type: 'improve', text: '<b>Runes and items that go together:</b> both come from the same games: the page most players run in that matchup, never one that wastes a rune on your champion. The runes card, imported item set and in-game advisor use the same plan.' },
      { type: 'improve', text: '<b>Counters ranked by their real chances:</b> measured over 10,531 matchups, the matchup itself is worth only 1 to 2 win-rate points beyond champion strength, and small samples are mostly luck. Counters are ranked by an estimate that weighs both, so lucky records no longer top the list.' },
      { type: 'fix', text: '<b>No more "better" builds that were luck:</b> picking a rune page, core or start for a higher win rate than the most played one happened as often in shuffled data, so those picks (and "Highest win rate build") are gone. Twitch now starts Doran\'s Bow, not Doran\'s Ring.' },
    ],
  },
  {
    version: '0.46.4',
    date: 'December 2026',
    title: 'Builds Checked For Every Champion',
    changes: [
      { type: 'fix', text: '<b>Supports start with the support item:</b> OP.GG\'s starting items leave out World Atlas, so DraftWise told supports to start with only potions in champion select, in the imported item set and in game. World Atlas is now always part of a support\'s start.' },
      { type: 'fix', text: '<b>The right kind of damage in game:</b> the advisor now takes AP or AD from the build players win with on your champion, not from ability texts. No more AP items for AD Qiyana or Bel\'Veth, or AD items for AP Shaco.' },
      { type: 'fix', text: '<b>Mana items you can buy:</b> builds show Winter\'s Approach, Archangel\'s Staff, Manamune and Whispering Circlet instead of what they turn into, and the advisor can now suggest them, Stormsurge and Mejai\'s Soulstealer when players build them.' },
      { type: 'fix', text: '<b>Upgraded boots count as boots:</b> third-tier boots such as Gunmetal Greaves no longer make the advisor tell you to buy boots.' },
      { type: 'fix', text: '<b>Ultimate at 6, 11 and 16:</b> the in-game skill order no longer says to level your ultimate at 12.' },
      { type: 'fix', text: '<b>Off-meta builds:</b> builds that named Demonic Embrace (not in the game this patch) use Blackfire Torch, and their notes describe the idea without made-up numbers.' },
    ],
  },
  {
    version: '0.46.3',
    date: 'December 2026',
    title: 'Counters You Can Trust',
    changes: [
      { type: 'fix', text: '<b>Counters now always win the matchup:</b> "Counters vs …" only lists picks that beat that champion in their lane (50%+ over at least 100 Emerald+ games this patch), best first. Before, a pick could show up because it did a little better than expected even while losing, e.g. Kayn at 48.5% into Lillia. Your pool and your team\'s needs now only break near-ties. When nothing beats a champion, the list says so and shows the closest matchups.' },
      { type: 'improve', text: '<b>Games instead of "Edge":</b> the counter list\'s second column is now how many games the win rate comes from.' },
      { type: 'fix', text: '<b>Power spikes from real data:</b> Early, Mid and Late come from both champions\' win rates in games of that length this patch (hover for the numbers), not from champion classes. The line under them always agrees with the bar.' },
      { type: 'fix', text: '<b>Same fix elsewhere:</b> "Counters ready" before their pick, the draft reasons ("Beats …" / "Loses to …") and the in-game matchup chip all show the real win rate.' },
    ],
  },
  {
    version: '0.46.2',
    date: 'December 2026',
    title: 'Item Lists Follow Every Patch',
    changes: [
      { type: 'fix', text: '<b>Starting items from every patch:</b> when your bag is full, the build advice says which starting item to sell. That list now comes from each patch\'s item data, so new starters count right away. Doran\'s Bow and Doran\'s Helm were missing before and are fixed.' },
      { type: 'improve', text: '<b>Support items from every patch:</b> your match history tells supports from bot laners by the support item. DraftWise now learns that item from each patch\'s item data, so a new or reworked support item can\'t make support games show up as bot lane.' },
    ],
  },
  {
    version: '0.46.1',
    date: 'December 2026',
    title: 'Attack Range Setting',
    changes: [
      { type: 'new', text: '<b>Settings → League display:</b> switch on League\'s own "Show attack range" and "Show turret range" from DraftWise. Your range circle then shows whenever you attack-move or hold C. DraftWise changes League\'s setting through the client; it never presses or holds keys for you, so chat is never affected and there is nothing for anti-cheat to flag.' },
    ],
  },
  {
    version: '0.46.0',
    date: 'December 2026',
    title: 'TFT: Comp Guides',
    changes: [
      { type: 'new', text: '<b>Every comp is now a full guide page</b> with the same layout: general info with the board, when to make it and how to play it, a levelling guide (level, stage and gold in one strip), an early game plan and a mid game plan each with their own board and tips, and your board at every level.' },
      { type: 'new', text: '<b>Right-hand column:</b> carousel priority, recommended augments and carry items with recipes sit beside the guide instead of below it.' },
      { type: 'new', text: '<b>Copy team code:</b> copies the comp so you can paste it into the in-game Team Planner.' },
    ],
  },
  {
    version: '0.45.5',
    date: 'December 2026',
    title: 'TFT: Where Everyone Stands',
    changes: [
      { type: 'new', text: '<b>Positions for every comp:</b> comps that OP.GG publishes without a board layout now get suggested positions, worked out from where each champion stands in other comps, whether its items are defensive, and whether it is melee or ranged. Suggested boards are marked as such.' },
      { type: 'improve', text: '<b>Front, mid and back are labelled</b> on every board, and the same positions are written out under it: who is in the front row, the middle rows and the back row.' },
    ],
  },
  {
    version: '0.45.4',
    date: 'December 2026',
    title: 'Stays Connected In Game',
    changes: [
      { type: 'fix', text: '<b>"League not running" during a game:</b> the League client answers slowly while a game is running, and DraftWise treated one slow answer as the client being closed. It now only disconnects when the client has really gone.' },
      { type: 'fix', text: '<b>TFT games are recognised from the game itself</b> every few seconds, so the TFT status and overlay work even if the client is slow or closed during the game.' },
      { type: 'improve', text: 'Hover the status pill while it says "League not running" to see the last connection problem.' },
    ],
  },
  {
    version: '0.45.3',
    date: 'December 2026',
    title: 'TFT: Board Fix & Game Plans',
    changes: [
      { type: 'fix', text: '<b>Empty boards:</b> some comps have no published positions, and their board showed as an empty grid. Those comps now show their full lineup with pictures and items instead.' },
      { type: 'fix', text: '<b>Missing roll plans:</b> comps where OP.GG gives no roll level now get one worked out from the board (three-star champions mean a slow roll), so every comp has a level and roll plan.' },
      { type: 'new', text: '<b>When to play this comp:</b> a short checklist per comp: the opening champions, the components, and the gold or health you need for it.' },
      { type: 'new', text: '<b>Carousel priority:</b> the components to take, in order, for each comp.' },
      { type: 'new', text: '<b>Gold at every level:</b> the level-by-level board now also says how much gold to keep at each level and where to roll down.' },
    ],
  },
  {
    version: '0.45.2',
    date: 'December 2026',
    title: 'TFT: Every Level',
    changes: [
      { type: 'new', text: '<b>Your board at every level:</b> each comp now shows the champions to field from level 1 up to its last level, with when you usually reach that level, who to add (green ring), who to sell, which champions hold the items, and the level to roll at.' },
      { type: 'fix', text: '<b>TFT games now show up:</b> DraftWise says when you are in a TFT lobby, queue or game in the status pill and with a banner, and opens the TFT tab for you. It now also recognises a TFT game from the game itself, not only from the client.' },
    ],
  },
  {
    version: '0.45.1',
    date: 'December 2026',
    title: 'TFT: Clearer Comps',
    changes: [
      { type: 'new', text: '<b>What to start with:</b> every comp now opens with numbered steps: the champions to buy in stage 2, the components to take first, the first item to build and how to move it to your carry, who to add by level 7, and who finishes the board.' },
      { type: 'new', text: '<b>Augments to look for:</b> each comp lists augments that add to its traits or carries, give the items it builds, or help the way it levels, each with the reason. Chosen by what the augment does; Riot does not allow win rates.' },
      { type: 'improve', text: '<b>Bigger, cleaner boards:</b> champions fill their hex slots and are much larger everywhere, items sit on a plate under the champion instead of over the face, and each comp is laid out as board, final items, start plan, roll plan and augments.' },
    ],
  },
  {
    version: '0.45.0',
    date: 'December 2026',
    title: 'Teamfight Tactics',
    changes: [
      { type: 'new', text: '<b>TFT tab:</b> the current meta comps ranked by average placement, each with its final board, level 5 and level 7 boards, carries and their items, traits, and a level and roll plan. Refreshes every few hours and on every new patch.' },
      { type: 'new', text: '<b>Level and roll plans:</b> every comp is marked Slow roll, Fast 8 or Fast 9 with a step-by-step plan for when to level, when to roll and when to stop, plus a How to play page covering gold, rolling, items and positioning.' },
      { type: 'new', text: '<b>Comp planner:</b> click the champions and item components you have and the comps re-rank by fit, with which champions you still need and which carry items you can build right now.' },
      { type: 'new', text: '<b>Items and champions:</b> a recipe grid, the best holders for every item, and for every champion the item sets players run with their average placement and top 4 rate.' },
      { type: 'new', text: '<b>Augments:</b> every augment with what it does and the meta comps it fits. No win rates: Riot does not allow apps to show them.' },
      { type: 'new', text: '<b>Pinned comp overlay:</b> pin a comp and it stays on screen during a TFT game with its units, carry items and recipes, and early and mid boards. The League overlays stay out of the way in TFT.' },
      { type: 'new', text: '<b>Your TFT games:</b> rank, average placement and top 4 rate over your recent games, and your best carries.' },
      { type: 'improve', text: 'DraftWise does not read your TFT board, shop or gold during a game. The client does not provide them and Riot does not allow live advice in TFT, so everything here is from before the game or from what you click in.' },
    ],
  },
  {
    version: '0.44.2',
    date: 'December 2026',
    title: 'Update Fix',
    changes: [
      { type: 'fix', text: '<b>Updates that stopped at "Failed to uninstall old application files":</b> on some PCs the update closed DraftWise and then gave up, leaving the old version. The installer now carries on and writes the new version over the old one.' },
    ],
  },
  {
    version: '0.44.1',
    date: 'December 2026',
    title: 'Discord Status',
    changes: [
      { type: 'new', text: '<b>Discord status:</b> your Discord profile shows "Playing League using DraftWise" with what you\'re doing in League: in lobby, in queue, champion select, or in game with your champion, role and the game clock. Only while League is open and Discord is running on the same PC. Turn it off in Settings → Discord.' },
    ],
  },
  {
    version: '0.43.0',
    date: 'December 2026',
    title: 'Lane Card & In-Game Alerts',
    changes: [
      { type: 'new', text: '<b>Lane card at game start:</b> for the first 2:30 the in-game overlay shows your matchup in a few lines: your win rate in it, who holds the lane early and how to play it, and what to respect in their kit. It comes back whenever the overlay opens up (while dead, or Ctrl+Shift+D).' },
      { type: 'new', text: '<b>Who to play through:</b> when scouting finds a clear weak spot on their team (autofilled, first time on the champion, on a losing streak), the lane card names the lane to play through and why.' },
      { type: 'new', text: '<b>Power spike alerts:</b> a line on the overlay when your lane opponent or their jungler reaches level 6 (with the ultimate\'s name, and a warning if you are still 5), at your opponent\'s level 11 and 16, and when an enemy becomes fed.' },
      { type: 'new', text: '<b>Voidgrubs and Rift Herald reminders</b> one minute before they spawn (8:00 and 15:00), next to the dragon and Baron calls that were already there.' },
    ],
  },
  {
    version: '0.42.0',
    date: 'December 2026',
    title: 'Right Matchup, Counter Reasons & Live Patches',
    changes: [
      { type: 'new', text: '<b>Who is their laner?</b> Enemy roles are hidden in champion select. DraftWise now works out each enemy champion\'s real chance of playing your lane from all of their picks together, shows the candidates with percentages and your win rate against each, and only commits to a matchup once it is clear (85% or more). Until then, "Safe picks" ranks champions by how they do against every candidate, so you don\'t pick into the wrong one.' },
      { type: 'new', text: '<b>Counter their team:</b> under the build, the items that answer what their team does (healing, burst, all-physical or all-magic damage, crowd control, tanks, shields), chosen from what players actually build on your champion, with win rates.' },
      { type: 'improve', text: '<b>Core build is now the most popular build</b> for your champion (and matchup), with the share of players who build it. When a different build has the better record, it is listed below as "Best record" and can be switched to with Use.' },
      { type: 'new', text: '<b>Why a counter works:</b> click any pick under "Counters vs…" in champion select and it opens into the reasons: the head-to-head record and how much of it is the matchup itself, who holds the lane, who out-scales whom, what the two kits do to each other, how to play it and what to watch out for. The best counter starts open.' },
      { type: 'new', text: '<b>Blind picks show their matchups:</b> before your lane opponent is known, click a blind pick to see its win rate against each of the opponents you are most likely to face.' },
      { type: 'new', text: '<b>The Patch tab keeps itself current:</b> DraftWise now looks for a new League patch every 30 minutes, when the client connects and after each game. When one lands, champions, items, builds, tier lists and the patch comparison reload without restarting, and the Patch tab gets a dot until you have looked.' },
      { type: 'new', text: '<b>Rune and summoner spell changes</b> are listed in the Patch tab next to champions and items.' },
      { type: 'fix', text: '<b>Hotfixes no longer empty the Patch tab:</b> a mid-patch hotfix used to be compared with the same patch, which hid everything the patch changed. The comparison is now always against the previous patch.' },
      { type: 'fix', text: '<b>Ability numbers that arrive late are picked up:</b> if Riot\'s game files for a new patch are not out yet, the tab says so and fills in damage and ratio changes when they appear, instead of staying incomplete.' },
      { type: 'improve', text: '<b>New look:</b> the draft is now a board across the top with your team in blue and theirs in red, sections moved into the top bar to give champion select the full width, and names and win rates are set large so they read at a glance. Counters moved to the top of their column.' },
      { type: 'improve', text: '<b>The app icon is back</b> on the window, taskbar and installer.' },
      { type: 'improve', text: '<b>Fresher numbers in long sessions:</b> tier lists, counters and builds worked out hours ago are rebuilt instead of being kept until you restart.' },
      { type: 'fix', text: '<b>Champion pages:</b> later-item options showed "NaN% pick"; they now show how many games each option was built in.' },
      { type: 'detail', text: 'The experimental AI Coach from 0.39 has been removed.' },
    ],
  },
  {
    version: '0.38.1',
    date: 'October 2025',
    title: 'Updates Always Get Through',
    changes: [
      { type: 'fix', text: '<b>"Couldn\'t reach the update server" fixed:</b> if an earlier update was cut off partway, one of DraftWise\'s files could be left empty and the app could never update again. DraftWise now knows where its updates live without that file.' },
      { type: 'improve', text: '<b>Clearer update errors:</b> the message now says "couldn\'t check for updates", and hovering it shows the exact reason.' },
    ],
  },
  {
    version: '0.38.0',
    date: 'October 2025',
    title: 'Win Chance, Target & Carry Pick',
    changes: [
      { type: 'new', text: '<b>Live win chance:</b> your team\'s chance to win, updated every few seconds from items, levels, towers, dragons, soul, Baron, Elder and inhibitors, with a trend line for the whole game. It\'s in the in-game screen and in the overlay header.' },
      { type: 'new', text: '<b>Best move right now:</b> "Take Baron now: Caitlyn, Zed dead for 31s (+12%)", "Enemy is on soul point: contest dragon as five", "3 of your team dead: defend". Shown in the overlay so you never have to alt-tab.' },
      { type: 'new', text: '<b>Target the weakest enemy:</b> from each enemy\'s recent games (deaths, CS, KDA, vision, loss streaks, autofill, first time on the champion), DraftWise picks who to punish and tells you how for your role. It also marks who to respect.' },
      { type: 'new', text: '<b>Carry pick vs their team:</b> in champion select, your best picks ranked against all five enemies, not just your lane, with an estimated win chance and the reasons: lane matchup, squishy or tanky enemies, divers, what your team is missing, and your own record.' },
      { type: 'improve', text: '<b>Real objective timers:</b> dragon and Baron timers now follow actual kills in your game, with the dragon count for each team.' },
    ],
  },
  {
    version: '0.37.0',
    date: 'October 2025',
    title: 'Patch Tab',
    changes: [
      { type: 'new', text: '<b>Patch changes have their own tab:</b> find "Patch" in the sidebar under Updates. Every champion and item Riot changed, with old → new numbers.' },
      { type: 'improve', text: '<b>Your champions first:</b> champions you play are listed at the top and marked "You play".' },
      { type: 'improve', text: '<b>Filters:</b> show all changes, only buffs, only nerfs, other changes, or items.' },
      { type: 'detail', text: 'The Tier list page is back to just the tier list, and the lobby\'s "All changes" link opens the new tab.' },
    ],
  },
  {
    version: '0.36.0',
    date: 'October 2025',
    title: 'Patch Alerts & Auto-Accept',
    changes: [
      { type: 'new', text: '<b>Patch alerts:</b> DraftWise compares this patch with the last one using Riot\'s game data — ability damage, healing and ratios, cooldowns, costs, base stats, and item prices and stats — and marks every champion and item as buffed, nerfed or changed.' },
      { type: 'new', text: '<b>"Patch for you" in the lobby:</b> the changes to the champions you actually play, from your match history and ready picks.' },
      { type: 'new', text: '<b>Champion select chips:</b> "Buffed in 16.20" on your champion and "Zed nerfed in 16.20" on your lane opponent. Hover for the exact numbers.' },
      { type: 'new', text: '<b>Full patch list on the Tier list page:</b> every changed champion and item with old → new values, biggest changes first.' },
      { type: 'new', text: '<b>Auto-accept matches:</b> Settings → Champion select. Accepts the ready check about 1.5 seconds after a match pops, and never overrides a decline you make in the client.' },
    ],
  },
  {
    version: '0.35.0',
    date: 'October 2025',
    title: 'Summoner Spells With Your Runes',
    changes: [
      { type: 'new', text: '<b>Summoner spells import with your runes:</b> when runes go in (automatically on lock-in, or from the Import button), your spells switch to the build\'s — Flash + Ignite, Smite for junglers, Teleport where it wins. If the matchup is confirmed later and the best spells change, they update too.' },
      { type: 'improve', text: '<b>Your key layout is kept:</b> a spell you already have stays on the same key, so Flash stays on D or F wherever you put it.' },
      { type: 'new', text: '<b>New switch:</b> Settings → Champion select → "Set summoner spells with runes" (on by default).' },
    ],
  },
  {
    version: '0.34.1',
    date: 'October 2025',
    title: 'Use Button Works',
    changes: [
      { type: 'fix', text: '<b>Choosing an off-meta or high-elo build works again:</b> the Use button on alternative builds in champion select was silently blocked by the app\'s security settings, so clicking it did nothing. It now switches to "✓ Active", and your in-game build and overlay follow the build you picked.' },
    ],
  },
  {
    version: '0.34.0',
    date: 'October 2025',
    title: 'Hands-Free Updates',
    changes: [
      { type: 'new', text: '<b>Install updates automatically:</b> a new switch in Settings → About. When it\'s on, DraftWise restarts into a new version by itself a few seconds after it downloads. It always waits until you\'re out of champion select and out of game. Turn it off to install when you close DraftWise instead.' },
      { type: 'fix', text: '<b>"Check for updates" no longer shows an old answer:</b> it now says "checking for updates…" right away instead of repeating the result of the previous check.' },
    ],
  },
  {
    version: '0.33.0',
    date: 'October 2025',
    title: 'A Cleaner, Calmer DraftWise',
    changes: [
      { type: 'new', text: '<b>Full visual refresh:</b> graphite surfaces, one solid accent color, no neon glow or gradients. Every tab — Live, Champions, Profile, Tier list, Updates and Settings — now shares the same cards, buttons, labels and type scale.' },
      { type: 'improve', text: '<b>Calmer background:</b> champion art is softer and sits behind the content instead of competing with it; the floating particles are gone.' },
      { type: 'improve', text: '<b>Champion select fills the screen:</b> before you hover a champion, the empty build column no longer leaves a gap — the other two columns share the space.' },
      { type: 'improve', text: '<b>Lobby starts at the top</b> on large screens instead of floating in the middle, and build cards line up win rates and game counts cleanly.' },
      { type: 'fix', text: '<b>In-game objective timers</b> (Herald, Baron, Dragon) no longer stretch into tall empty bars or overlap the build panel.' },
      { type: 'fix', text: '<b>Boot names</b> in the build card are no longer cut off ("So…" now reads Sorcerer\'s Shoes).' },
    ],
  },
  {
    version: '0.32.0',
    date: 'October 2025',
    title: 'Off-Meta Overhaul & Build UI Redesign',
    changes: [
      { type: 'fix', text: '<b>Fixed broken off-meta builds:</b> Duskblade of Draktharr is disabled in patch 16.20 — all builds now use Eclipse and current-patch items. Items no longer show as 2, 3, 4 instead of 1, 2, 3.' },
      { type: 'new', text: '<b>30+ champion off-meta builds expanded:</b> every build now has 4–5 items based on OP YouTube one-shot strategies — assassins, bruisers, mages, ADCs, and supports all updated.' },
      { type: 'new', text: '<b>New champion builds added:</b> Cho\'Gath, Gragas, Tryndamere, Singed, Darius, Nasus (top), Nunu, Graves, Kha\'Zix, Evelynn, Rengar, Nidalee (jungle), Twisted Fate, Veigar, Talon, Akali, Kassadin (mid), Jhin, Tristana, Xayah (ADC), Blitzcrank, Thresh, Nami, Seraphine (support).' },
      { type: 'improve', text: '<b>Build card redesign:</b> OFF-META / HIGH-ELO type tags, bigger item icons (54px), numbered badge positioned over icon corner, cleaner label layout with gradient card backgrounds.' },
    ],
  },
  {
    version: '0.31.0',
    date: 'October 2025',
    title: 'Alt Build Overlay & Item Fixes',
    changes: [
      { type: 'fix', text: '<b>Use button now applies in-game:</b> clicking Use on an alt build in champion select correctly switches the in-game overlay — fixed a race condition where the session ending briefly cleared the selection.' },
      { type: 'fix', text: '<b>Trinity Force Bruiser (Warwick):</b> build now shows all 3 items — Trinity Force → Ravenous Hydra → Sterak\'s Gage.' },
    ],
  },
  {
    version: '0.30.0',
    date: 'October 2025',
    title: 'Updates Tab Always Current',
    changes: [
      { type: 'new', text: 'Every release now adds its notes to this tab automatically — you\'ll always see the full history here.' },
      { type: 'improve', text: 'Backfilled all releases from v0.22.0 through v0.29.0 so nothing is missing.' },
    ],
  },
  {
    version: '0.29.0',
    date: 'October 2025',
    title: 'Counter Picks Load Instantly',
    changes: [
      { type: 'fix', text: 'Counter pick data now starts loading the instant an enemy champion appears — before role assignment finishes, so the list is ready by your pick turn.' },
      { type: 'improve', text: 'Lowered the lane-opponent confidence threshold so DraftWise shows counters earlier in the draft instead of waiting for near-certainty.' },
    ],
  },
  {
    version: '0.28.0',
    date: 'October 2025',
    title: 'Updates Tab in Nav',
    changes: [
      { type: 'new', text: 'Patch notes are now their own <b>Updates</b> tab in the left sidebar, directly below Tier list — no longer buried as a sub-tab.' },
    ],
  },
  {
    version: '0.27.0',
    date: 'October 2025',
    title: 'Fix: Use Build Now Works In-Game',
    changes: [
      { type: 'fix', text: 'Clicking <b>Use</b> on an alt build in champion select now correctly switches the in-game overlay to that build. The fast synchronous build path was bypassing the override — fixed.' },
    ],
  },
  {
    version: '0.26.0',
    date: 'October 2025',
    title: 'Accurate Lane Prediction',
    changes: [
      { type: 'improve', text: 'Enemy lane assignment now uses OP.GG\'s real play-rate data (roleRate) instead of Riot\'s coarse position list. Flex picks like Yasuo, Lux, Teemo and Senna now get the correct primary lane.' },
      { type: 'detail', text: 'Priority: Riot-assigned position → your personal dataset → OP.GG live role-rate → LCU fallback.' },
    ],
  },
  {
    version: '0.25.0',
    date: 'October 2025',
    title: 'Patch Notes Tab',
    changes: [
      { type: 'new', text: 'Added the Updates tab (this screen) so every user can see what changed in each release.' },
    ],
  },
  {
    version: '0.24.0',
    date: 'October 2025',
    title: 'Choose Which Build the Overlay Uses',
    changes: [
      { type: 'new', text: 'Every alternative build card in champion select now has a <b>Use</b> button. Clicking it makes the in-game overlay follow that build instead of the standard one.' },
      { type: 'new', text: 'The button turns <b>✓ Active</b> (teal glow) and the standard build card shows a warning note so you know the overlay is using an alt path.' },
      { type: 'new', text: 'The in-game item advisor immediately switches to those core items for buy suggestions, swap recommendations, and the next-item indicator.' },
      { type: 'detail', text: 'Click <b>✓ Active</b> again to toggle back to the standard build. The selection resets automatically if you swap to a different champion.' },
    ],
  },
  {
    version: '0.23.0',
    date: 'October 2025',
    title: 'Multiple Alt Builds — Tier & Off-Meta',
    changes: [
      { type: 'new', text: 'Champion select now shows up to two high-elo tier builds (Diamond+, Master+) when their core path differs from the standard Emerald+ build.' },
      { type: 'new', text: 'Added a curated off-meta database covering ~30 champions (AP Malphite, AP Volibear, On-Hit Teemo, Tank Fizz, Lethality Miss Fortune, and more).' },
      { type: 'detail', text: 'Tier builds are shown with a gold border; curated off-meta builds use a teal border. Duplicate core paths are automatically filtered.' },
    ],
  },
  {
    version: '0.22.0',
    date: 'October 2025',
    title: 'High-Elo Alt Build in Champion Select',
    changes: [
      { type: 'new', text: 'Champion select now shows a ⚡ High Elo Build section when Master+ players run a different core item path than the standard Emerald+ build for your champion.' },
      { type: 'detail', text: 'Data is pulled live from OP.GG Master+ ranked games so it reflects the current patch immediately.' },
    ],
  },
];

function myRankKey() {
  const solo = players.get(status.summoner?.puuid)?.ranked?.solo || profileRank;
  const t = solo && solo.tier ? solo.tier.toLowerCase() : '';
  if (['master', 'grandmaster', 'challenger'].includes(t)) return 'master_plus';
  return t && tierRanks && tierRanks[t] ? t : 'emerald_plus';
}

async function renderTierList() {
  if (!tierRanks) tierRanks = await api.metaTierListRanks();
  // Default to your own rank (read once from the client).
  if (!profileRank && status.connected && status.summoner?.puuid) {
    const r = await api.player(status.summoner.puuid).catch(() => null);
    if (r && r.ok) profileRank = r.data.ranked?.solo || null;
  }
  if (!tierRank) tierRank = myRankKey();
  const box = $('#tierBody');
  const head = `<header class="page-head"><div><div class="eyebrow">Patch ${esc(data ? data.version.split('.').slice(0, 2).join('.') : '')}</div><h2>Tier list</h2><p class="sub">The strongest champions in each lane, ranked by DraftWise for the rank you pick.</p></div>
    <div class="head-actions"><label class="field" style="margin:0">Rank<select id="tierRank">${Object.entries(tierRanks).map(([k, v]) => `<option value="${k}" ${k === tierRank ? 'selected' : ''}>${esc(v)}${k === myRankKey() ? ' (your rank)' : ''}</option>`).join('')}</select></label>
    <div class="seg" id="tierRoles">${Object.entries(ROLES).map(([k, v]) => `<button class="seg-btn ${k === tierRole ? 'active' : ''}" data-role="${k}">${v}</button>`).join('')}</div></div></header>`;
  if (!box.querySelector('.page-head')) box.innerHTML = head + '<div id="tierTable"></div>';
  else {
    $$('#tierRoles .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.role === tierRole));
    $('#tierRank').value = tierRank;
  }
  const role = tierRole;
  const rank = tierRank;
  tierRows = [];
  tierLoading = rank === 'emerald_plus' ? null : { done: 0, total: 0 };
  drawTierTable();
  api.coachRole(role).then((keys) => { tierPool = new Set(keys || []); drawTierTable(); }).catch(() => {});
  const rows = await api.metaTierList(role, rank);
  if (role !== tierRole || rank !== tierRank) return;
  tierRows = rows;
  tierLoading = null;
  drawTierTable();
}
api.onTierListProgress((p) => {
  if (p.role !== tierRole || p.rank !== tierRank || !tierLoading) return;
  tierRows = p.rows;
  tierLoading = { done: p.done, total: p.total };
  drawTierTable();
});

function drawTierTable() {
  const el = $('#tierTable');
  if (!el) return;
  const sorters = {
    rank: (a, b) => a.tier - b.tier || (a.rank || 999) - (b.rank || 999) || b.winRate - a.winRate,
    win: (a, b) => b.winRate - a.winRate,
    pick: (a, b) => b.pickRate - a.pickRate,
    ban: (a, b) => b.banRate - a.banRate,
    games: (a, b) => b.games - a.games,
  };
  const rows = [...tierRows].filter((r) => byKey.get(r.championId)).sort(sorters[tierSort] || sorters.rank);
  // OP.GG rounds some lists to whole percents; don't show a precision that isn't there.
  const pct = (x) => (x == null ? '–' : Math.abs(x * 100 - Math.round(x * 100)) < 0.05 ? `${Math.round(x * 100)}%` : `${(x * 100).toFixed(1)}%`);
  const th = (k, label) => `<button class="tl-sort ${tierSort === k ? 'on' : ''}" data-sort="${k}">${label}</button>`;
  const progress = tierLoading ? `<div class="mu-hint">Loading ${tierRanks[tierRank]} games… ${tierLoading.total ? `${tierLoading.done} of ${tierLoading.total} champions` : ''} (the first look at a rank takes a little while; after that it's instant)</div>` : '';
  setHTML(el, `${progress}<div class="tl glass">
    <div class="tl-row tl-head"><span>#</span><span>Champion</span>${th('rank', 'Tier')}${th('win', 'Win rate')}${th('pick', 'Pick rate')}${th('ban', 'Ban rate')}${th('games', 'Games')}</div>
    ${rows.map((r, i) => {
      const c = byKey.get(r.championId);
      const t = TIER_NAMES[Math.min(Math.max(r.tier, 0), 5)];
      return `<button class="tl-row" data-champ="${c.id}"><span class="tl-n">${i + 1}</span><span class="tl-champ"><img src="${c.icon}" alt=""><b>${esc(c.name)}</b>${tierPool.has(r.championId) ? '<span class="mu-pool">your pool</span>' : ''}</span><span><span class="tl-tier t${Math.min(Math.max(r.tier, 0), 5)}">${t}</span></span><span class="${wrClass(r.winRate)}">${pct(r.winRate)}</span><span>${pct(r.pickRate)}</span><span>${pct(r.banRate)}</span><span class="tl-g">${(r.games || 0).toLocaleString('en-US')}</span></button>`;
    }).join('') || (tierLoading ? '' : '<div class="mu-hint" style="padding:14px">No data for this lane and rank yet.</div>')}
  </div><p class="mu-src" style="margin-top:8px">DraftWise ranks every champion from this patch's ranked solo games. Click a champion for its build in this lane.</p>`);
}

document.addEventListener('click', (e) => {
  const roleBtn = e.target.closest('#tierRoles .seg-btn');
  if (roleBtn) { tierRole = roleBtn.dataset.role; renderTierList(); return; }
  const sortBtn = e.target.closest('.tl-sort');
  if (sortBtn) { tierSort = sortBtn.dataset.sort; drawTierTable(); return; }
  const row = e.target.closest('.tl-row[data-champ]');
  if (row) { detailRole = tierRole; openChampion(row.dataset.champ); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'tierRank') { tierRank = e.target.value; renderTierList(); }
});

function renderPatchNotes() {
  const box = $('#patchBody');
  const head = `<header class="page-head"><div><div class="eyebrow">DraftWise</div><h2>What's new</h2><p class="sub">Every DraftWise release, newest first.</p></div></header>`;
  const TYPE_LABEL = { new: 'New', detail: 'Detail', fix: 'Fix', improve: 'Improved' };
  const notesHtml = PATCH_NOTES.map((n) => `
    <div class="pn-card glass">
      <div class="pn-head">
        <span class="pn-ver">v${esc(n.version)}</span>
        <b class="pn-title">${esc(n.title)}</b>
        <span class="pn-date">${esc(n.date)}</span>
      </div>
      <ul class="pn-list">
        ${n.changes.map((c) => `<li class="pn-item pn-${c.type}"><span class="pn-tag">${TYPE_LABEL[c.type] || c.type}</span><span>${c.text}</span></li>`).join('')}
      </ul>
    </div>`).join('');
  box.innerHTML = head + `<div class="pn-body">${notesHtml}</div>`;
}


// ================= Farming (in game) =================
// CS per minute against the target for your role (vision score per minute for supports).
function farmInfo(a, gameTime) {
  const f = a && a.farm;
  if (!f) return null;
  const mins = gameTime / 60;
  if (mins < 3) return null;
  const grade = (ratio) => (ratio >= 0.95 ? 'good' : ratio >= 0.8 ? 'warn' : 'bad');
  if (f.target) {
    const per = f.cs / mins;
    return { cls: grade(per / f.target), text: `${per.toFixed(1)} CS/min · target ${f.target}`, short: `${per.toFixed(1)} cs/m` };
  }
  if (f.wardTarget) {
    const per = f.ward / mins;
    return { cls: grade(per / f.wardTarget), text: `${per.toFixed(1)} vision/min · target ${f.wardTarget}`, short: `${per.toFixed(1)} vis/m` };
  }
  return null;
}

// ================= LP and session (between games) =================
let sessionData = null;
const GOALS = [0, 25, 50, 75, 100];
function sparkline(points) {
  if (points.length < 2) return '';
  const w = 160, h = 34;
  const min = Math.min(...points), max = Math.max(...points);
  const span = Math.max(1, max - min);
  const xy = points.map((v, i) => `${((i / (points.length - 1)) * w).toFixed(1)},${(h - 3 - ((v - min) / span) * (h - 6)).toFixed(1)}`);
  const up = points[points.length - 1] >= points[0];
  return `<svg class="spark ${up ? 'up' : 'down'}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${xy.join(' ')}" /></svg>`;
}
function sessionQueue(s) {
  if (!s) return null;
  const last = (q) => (s[q] && s[q].games[0] ? s[q].games[0].at : 0);
  return s.flex && last('flex') > last('solo') ? 'flex' : s.solo ? 'solo' : s.flex ? 'flex' : null;
}
function renderSession() {
  const el = $('#sessionCard');
  if (!el) return;
  const q = sessionQueue(sessionData);
  const d = q && sessionData[q];
  renderClimb(q);
  if (!d) { setHTML(el, ''); el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const c = d.current;
  const ss = d.session;
  const signedLp = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n)}`;
  const streak = d.streak > 1 ? `<span class="chip chip-good">Won ${d.streak} in a row</span>` : d.streak < -1 ? `<span class="chip chip-bad">Lost ${-d.streak} in a row</span>` : '';
  const goal = ss.goal;
  const progress = goal ? Math.max(0, Math.min(100, (ss.lp / goal) * 100)) : 0;
  const trend = d.history.map((x) => x.ladder).filter((x) => x != null);
  setHTML(el, `<div class="ses-head"><span class="emblem"><img src="https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${c.tier.toLowerCase()}.png" alt=""></span><div class="ses-id"><div class="t-label">${q === 'solo' ? 'Ranked Solo/Duo' : 'Ranked Flex'}</div><div class="ses-rank"><span style="color:${TIER_COLOURS[c.tier] || 'inherit'}">${rankText({ tier: c.tier, division: c.division })}</span> · ${c.lp} LP</div><small>${c.wins}W ${c.losses}L · ${Math.round((c.wins / Math.max(1, c.wins + c.losses)) * 100)}% this season</small></div>${trend.length >= 4 ? sparkline(trend) : ''}</div>
    <div class="ses-line"><b>This session:</b> ${ss.games ? `${ss.wins}W ${ss.losses}L · <span class="${ss.lp >= 0 ? 'good-wr' : 'bad-wr'}">${signedLp(ss.lp)} LP</span>` : 'no ranked games yet'} ${streak}</div>
    <div class="ses-goal"><label>Goal <select id="lpGoal">${GOALS.map((g) => `<option value="${g}" ${g === goal ? 'selected' : ''}>${g ? `+${g} LP` : 'Off'}</option>`).join('')}</select></label>${goal ? `<div class="ses-bar"><span style="width:${progress}%"></span></div><small>${ss.goalReached ? 'Goal reached: a good time to stop on a high.' : `${Math.max(0, goal - ss.lp)} LP to go`}</small>` : ''}</div>
    ${tiltNote() ? `<div class="note-line tilt"><span class="dot-i"></span>${esc(tiltNote())}</div>` : ''}
    ${d.games.length ? `<div class="ses-games">${d.games.slice(0, 10).map((g) => `<span class="ses-g ${g.win ? 'w' : 'l'}" title="${new Date(g.at).toLocaleString()}${g.estimated ? ' (estimated)' : ''}">${signedLp(g.delta)}</span>`).join('')}</div>` : ''}`);
}
api.sessionSummary().then((s) => { sessionData = s; renderSession(); });
refreshTilt();
api.onSession((s) => { sessionData = s; refreshTilt(); refreshClimb(); if (currentParsed) renderLive(); });
document.addEventListener('change', async (e) => {
  if (e.target.id !== 'lpGoal') return;
  config = await api.setConfig({ lpGoal: Number(e.target.value) || 0 });
});
// A short version for champion select.
function sessionChip() {
  const q = sessionQueue(sessionData);
  const d = q && sessionData[q];
  if (!d || !d.session.games) return '';
  const lp = d.session.lp;
  return `<span class="chip" title="This session in ${q === 'solo' ? 'Solo/Duo' : 'Flex'}">Session ${d.session.wins}W ${d.session.losses}L · <span class="${lp >= 0 ? 'good-wr' : 'bad-wr'}">${lp >= 0 ? '+' : '−'}${Math.abs(lp)} LP</span></span>`;
}


// ================= Lobby and queue =================
// Between games: what you queued for, a live queue timer, your ready picks for those roles and your
// session, over your main champion's art.
let lobbyInfo = null;
let lobbyArt = null;
let readyKey = '';
// ---- Patch changes: what changed this patch for your champions, your matchup and every item ----
let patchData = null;
let readyPickKeys = [];
const PD_WORD = { buff: 'Buffed', nerf: 'Nerfed', adjusted: 'Changed', new: 'New' };
const PD_CHIP = { buff: 'chip-good', nerf: 'chip-bad', adjusted: 'chip-warn', new: 'chip-accent' };
const patchOf = (key) => (patchData && key ? patchData.champions[String(key)] : null) || null;
const pdLine = (x) => (x.from && x.to ? `${x.label}: ${x.from} → ${x.to}` : `${x.label}: ${x.to || x.from}`);
const pdTag = (v) => `<span class="pd-tag pd-tag-${v}">${PD_WORD[v]}</span>`;
function patchChip(champ, mine) {
  const d = champ && patchOf(champ.key);
  if (!d) return '';
  const word = PD_WORD[d.verdict];
  return `<span class="chip ${PD_CHIP[d.verdict]}" title="${esc(d.changes.map(pdLine).join('\n'))}">${mine ? word : `${esc(champ.name)} ${word.toLowerCase()}`} in ${patchData.patch}</span>`;
}
function pdChanges(changes, max = 99) {
  const rows = changes.slice(0, max).map((x) => `<li class="pd-${x.dir}"><span class="pd-label">${esc(x.label)}</span>${x.from && x.to
    ? `<span class="pd-vals"><span class="pd-from">${esc(x.from)}</span><span class="pd-arrow">→</span><span class="pd-to">${esc(x.to)}</span></span>`
    : `<span class="pd-vals"><span class="pd-to">${esc(x.to || x.from)}</span></span>`}</li>`).join('');
  return `<ul class="pd-list">${rows}${changes.length > max ? `<li class="pd-more">+${changes.length - max} more</li>` : ''}</ul>`;
}
async function renderPatchCard() {
  if (!patchData || !status.connected) return fillCard('patchCard', '');
  const sum = await api.personalSummary().catch(() => null);
  const keys = [...new Set([...readyPickKeys, ...((sum && sum.pool) || []).map((x) => x.championId)].map(Number))];
  const mine = keys.map((k) => ({ c: byKey.get(k), d: patchOf(k) })).filter((x) => x.c && x.d);
  const body = mine.length
    ? mine.slice(0, 4).map(({ c, d }) => `<div class="pd-row"><img src="${c.icon}" alt=""><div class="pd-main"><div class="pd-name"><b>${esc(c.name)}</b>${pdTag(d.verdict)}</div>${pdChanges(d.changes, 2)}</div></div>`).join('')
    : `<div class="mu-hint">None of the champions you play changed in ${patchData.patch}.</div>`;
  const total = Object.keys(patchData.champions).length + Object.keys(patchData.items).length + Object.keys(patchData.runes || {}).length + Object.keys(patchData.spells || {}).length;
  fillCard('patchCard', `${cardHead(`Patch ${patchData.patch} for you`, total ? `<button class="link-btn" data-view-go="lolpatch">All ${total} changes ›</button>` : '')}${body}`);
}
// Riot's game data for the live patch. Loaded at start, and again whenever a new patch arrives.
async function loadBundle() {
  const next = await api.bundle();
  data = next;
  byKey.clear();
  byId.clear();
  for (const c of data.champions) { byKey.set(c.key, c); byId.set(c.id, c); }
  renderChampGrid();
}
let patchLoading = null;
function loadPatch() {
  if (!patchLoading) {
    patchLoading = api.patchDiff().then((r) => {
      if (r && r.ok) setPatch(r.data);
    }).catch(() => {}).finally(() => (patchLoading = null));
  }
  return patchLoading;
}
function setPatch(d) {
  patchData = d;
  markPatchNews();
  renderPatchCard();
  if (currentView === 'lolpatch') renderLolPatch();
}
// A dot on the Patch tab until you've looked at a new patch's changes.
function markPatchNews() {
  let seen = '';
  try { seen = localStorage.getItem('dw_patch_seen') || ''; } catch {}
  const fresh = !!patchData && patchData.patch !== seen;
  if (fresh && currentView === 'lolpatch') {
    try { localStorage.setItem('dw_patch_seen', patchData.patch); } catch {}
  }
  const item = $('.rail-item[data-view="lolpatch"]');
  if (item) item.classList.toggle('has-news', fresh && currentView !== 'lolpatch');
}
// A new patch went live while DraftWise was open: reload everything that came from the old one.
api.onPatchNew(async (info) => {
  patchData = null;
  blindPlans.clear();
  coachRoles.clear();
  tipsCache.clear();
  whyData.clear();
  matchupKey = '';
  try {
    await loadBundle();
  } catch {}
  snack(info && info.hotfix ? `Riot updated patch ${info.patch}. Champion and item data reloaded.` : `Patch ${info && info.patch ? info.patch : ''} is live. Champions, items, builds and tier lists are up to date.`);
  if (currentView === 'lolpatch') renderLolPatch();
  if (currentView === 'tiers') renderTierList();
  renderLive();
});
api.onPatchDiff((d) => d && setPatch(d));

// The Patch tab: every champion, item, rune and summoner spell Riot changed, yours first.
let lolPatchFilter = 'all';
let myChampKeys = new Set();
async function renderLolPatch() {
  const box = $('#lolPatchBody');
  if (!patchData || !data) {
    setHTML(box, `<header class="page-head"><div><div class="eyebrow">League of Legends</div><h2>Patch changes</h2><p class="sub">Comparing this patch with the last one…</p></div></header><div class="skeleton"></div><div class="skeleton short"></div>`);
    // Not loaded yet (or the first try failed, e.g. no internet at start): try again now.
    if (data) loadPatch();
    return;
  }
  markPatchNews();
  const sum = await api.personalSummary().catch(() => null);
  myChampKeys = new Set([...readyPickKeys, ...((sum && sum.pool) || []).map((x) => x.championId)].map(Number));
  drawLolPatch();
}
function drawLolPatch() {
  const box = $('#lolPatchBody');
  if (!box || !patchData || !data) return;
  const order = { buff: 0, nerf: 1, adjusted: 2, new: 3 };
  const champs = Object.entries(patchData.champions).map(([k, d]) => ({ key: Number(k), c: byKey.get(Number(k)), d })).filter((x) => x.c)
    .sort((a, b) => order[a.d.verdict] - order[b.d.verdict] || a.c.name.localeCompare(b.c.name));
  const items = Object.entries(patchData.items).map(([id, d]) => ({ it: data.items[id], d })).filter((x) => x.it);
  const runes = Object.entries(patchData.runes || {}).map(([id, d]) => ({ icon: data.perks[id]?.icon || '', d })).filter((x) => x.icon);
  const spells = Object.entries(patchData.spells || {}).map(([k, d]) => ({ icon: data.summonerSpells[k]?.icon || '', d })).filter((x) => x.icon);
  const other = items.length + runes.length + spells.length;
  const count = (v) => champs.filter((x) => x.d.verdict === v).length;
  const prev = patchData.previous.split('.').slice(0, 2).join('.');
  const filters = { all: 'All', buff: `Buffs ${count('buff')}`, nerf: `Nerfs ${count('nerf')}`, adjusted: `Changed ${count('adjusted') + count('new')}`, items: `${runes.length || spells.length ? 'Items and runes' : 'Items'} ${other}` };
  const keep = (d) => lolPatchFilter === 'all' || d.verdict === lolPatchFilter || (lolPatchFilter === 'adjusted' && d.verdict === 'new');
  const card = (icon, name, d, mine) => `<div class="pd-card${mine ? ' mine' : ''}"><div class="pd-name"><img src="${icon}" alt=""><b>${esc(name)}</b>${mine ? '<span class="pd-yours">You play</span>' : ''}${pdTag(d.verdict)}</div>${pdChanges(d.changes)}</div>`;
  const shownChamps = lolPatchFilter === 'items' ? [] : champs.filter((x) => keep(x.d));
  const mine = shownChamps.filter((x) => myChampKeys.has(x.key));
  const rest = shownChamps.filter((x) => !myChampKeys.has(x.key));
  const shownItems = lolPatchFilter === 'all' || lolPatchFilter === 'items' ? items : items.filter((x) => keep(x.d));
  const shownRunes = lolPatchFilter === 'all' || lolPatchFilter === 'items' ? runes : [];
  const shownSpells = lolPatchFilter === 'all' || lolPatchFilter === 'items' ? spells : spells.filter((x) => keep(x.d));
  const grid = (list) => `<div class="pd-grid">${list.join('')}</div>`;
  const sections = [
    mine.length ? `<div class="section-title">Champions you play</div>${grid(mine.map((x) => card(x.c.icon, x.c.name, x.d, true)))}` : '',
    rest.length ? `<div class="section-title">${mine.length ? 'Other champions' : 'Champions'}</div>${grid(rest.map((x) => card(x.c.icon, x.c.name, x.d, false)))}` : '',
    shownItems.length ? `<div class="section-title">Items</div>${grid(shownItems.map((x) => card(x.it.icon, x.it.name, x.d, false)))}` : '',
    shownRunes.length ? `<div class="section-title">Runes</div>${grid(shownRunes.map((x) => card(x.icon, x.d.name, x.d, false)))}` : '',
    shownSpells.length ? `<div class="section-title">Summoner spells</div>${grid(shownSpells.map((x) => card(x.icon, x.d.name, x.d, false)))}` : '',
  ].join('');
  const partial = patchData.partial ? `<div class="pd-partial"><b>Ability numbers for ${esc(patchData.patch)} aren't available yet.</b> Cooldowns, costs, base stats, items and runes are compared below. Damage, healing and ratio changes are added as soon as the game files for this patch can be read. DraftWise keeps looking.</div>` : '';
  setHTML(box, `<header class="page-head"><div><div class="eyebrow">League of Legends</div><h2>Patch ${esc(patchData.patch)}</h2><p class="sub">${count('buff')} buffed, ${count('nerf')} nerfed, ${count('adjusted') + count('new')} changed, ${items.length} item${items.length === 1 ? '' : 's'}${runes.length ? `, ${runes.length} rune${runes.length === 1 ? '' : 's'}` : ''}${spells.length ? `, ${spells.length} summoner spell${spells.length === 1 ? '' : 's'}` : ''}. Compared with patch ${esc(prev)}. <button class="link-btn" id="patchCheckNow">Check for a newer patch</button></p></div>
    <div class="head-actions"><div class="seg" id="lolPatchFilter">${Object.entries(filters).map(([k, v]) => `<button class="seg-btn ${k === lolPatchFilter ? 'active' : ''}" data-pdf="${k}">${v}</button>`).join('')}</div></div></header>
    ${partial}${sections || '<div class="empty"><b>Nothing here</b><span>No changes match this filter.</span></div>'}
    <p class="pd-note">From Riot's game data: ability damage, healing and ratios, cooldowns, costs, base stats, item prices and text, rune text and summoner spells. DraftWise checks for a new patch every 30 minutes and after each game. Changes Riot makes to how an ability works (not just its numbers) aren't listed.</p>`);
}
document.addEventListener('click', async (e) => {
  const check = e.target.closest('#patchCheckNow');
  if (check) {
    check.disabled = true;
    check.textContent = 'Checking…';
    const r = await api.patchCheck().catch(() => null);
    if (!r || !r.changed) snack(patchData ? `Patch ${patchData.patch} is the newest patch Riot has published.` : 'No new patch yet.');
    drawLolPatch();
    return;
  }
  const b = e.target.closest('[data-pdf]');
  if (!b) return;
  lolPatchFilter = b.dataset.pdf;
  drawLolPatch();
});

api.onReadyCheckAccepted(() => {
  if (status.phase === 'ReadyCheck') $('#lobbyText').textContent = 'Accepted. Get ready for champion select.';
  snack('Match accepted');
});

async function refreshLobby() {
  lobbyInfo = status.connected ? await api.queueInfo().catch(() => null) : null;
  if (lobbyInfo && lobbyInfo.search) lobbyInfo.search.at = Date.now();
  renderLobby();
}
const clockText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function tickQueue() {
  const q = lobbyInfo && lobbyInfo.search;
  const el = $('#queueTimer');
  if (!el) return;
  const on = status.phase === 'Matchmaking' && q;
  el.classList.toggle('hidden', !on);
  if (!on) return;
  const t = q.timeInQueue + (Date.now() - q.at) / 1000;
  $('#qtElapsed').textContent = clockText(t);
  $('#qtEstimate').textContent = q.estimated ? `Estimated ${clockText(q.estimated)}` : 'Searching';
}
setInterval(tickQueue, 1000);
async function renderLobby() {
  const tags = [];
  const qName = lobbyInfo && QUEUES[lobbyInfo.queueId];
  if (qName) tags.push(`<span class="pill">${esc(qName)}</span>`);
  if (lobbyInfo && lobbyInfo.positions.length) tags.push(`<span class="pill">${lobbyInfo.positions.map((r) => ROLES[r]).join(' · ')}</span>`);
  if (lobbyInfo && lobbyInfo.party > 1) tags.push(`<span class="pill">${lobbyInfo.party === 2 ? 'Duo' : `Party of ${lobbyInfo.party}`}</span>`);
  if (status.phase === 'ReadyCheck') tags.unshift('<span class="pill good">Match found</span>');
  setHTML($('#lobbyTags'), tags.join(''));
  $('#liveLobby').classList.toggle('found', status.phase === 'ReadyCheck');
  tickQueue();
  // Get the blind-pick plan ready while you wait, so champion select can show it at once.
  if (lobbyInfo && lobbyInfo.positions.length && ['Matchmaking', 'ReadyCheck', 'Lobby'].includes(status.phase)) {
    for (const r of lobbyInfo.positions.slice(0, 2)) api.metaBlind(r, [], coachFor(r)).catch(() => {});
  }
  // Ready picks for the roles you queued (or the roles you play most).
  let roles = lobbyInfo && lobbyInfo.positions.length ? lobbyInfo.positions.slice(0, 2) : [];
  if (!roles.length) {
    const sum = await api.personalSummary().catch(() => null);
    roles = Object.entries((sum && sum.roleCounts) || {}).filter(([r]) => ROLES[r]).sort((a, b) => b[1] - a[1]).map(([r]) => r).slice(0, 2);
  }
  const key = `${roles.join(',')}|${roleData ? 'r' : ''}|${lobbyInfo ? lobbyInfo.positions.join(',') : ''}`;
  if (!roles.length || key === readyKey) return;
  readyKey = key;
  const sections = await Promise.all(roles.map(async (r) => {
    const [keys, lane] = await Promise.all([api.coachRole(r).catch(() => []), api.metaLane(r).catch(() => ({}))]);
    return { role: r, keys: (keys || []).filter((k) => byKey.get(k)), lane };
  }));
  if (readyKey !== key) return;
  const tierName = ['OP', 'S', 'A', 'B', 'C', 'D'];
  const html = sections.filter((s) => s.keys.length).map((s) => `<div class="sub-head">${ROLES[s.role]}${roleStat(roleOf(s.role)) ? `<span class="sub-meta">you win ${roleStat(roleOf(s.role))}</span>` : ''}</div><div class="rp-tiles">${s.keys.slice(0, 3).map((k, i) => {
    const c = byKey.get(k);
    const l = s.lane[k];
    return `<button class="rp-tile ${i === 0 ? 'main' : ''}" data-champ="${c.id}" data-role="${s.role}" title="${i === 0 ? 'Main' : 'Backup'}: ${esc(c.name)}"><img src="${c.icon}" alt=""><span class="rp-name">${esc(c.name)}</span><span class="rp-meta">${l ? `<span class="tl-tier t${Math.min(l.tier, 5)}">${tierName[Math.min(l.tier, 5)]}</span> <span class="${wrClass(l.winRate)}">${pctSmart(l.winRate)}</span>` : (i === 0 ? 'Main' : 'Backup')}</span></button>`;
  }).join('')}</div>`).join('');
  fillCard('readyPicks', html ? `${cardHead('Ready picks', '<button class="link-btn" data-view-go="tiers">Tier list ›</button>')}${roleWarning()}${html}` : '');
  readyPickKeys = sections.flatMap((s) => s.keys.slice(0, 3));
  renderPatchCard();
  const main = sections.find((s) => s.keys.length);
  lobbyArt = main ? byKey.get(main.keys[0]) : null;
  if (!currentParsed && !advice && currentView === 'live') { artChamp = lobbyArt; refreshArt(); }
}
document.addEventListener('click', (e) => {
  const row = e.target.closest('#readyPicks [data-champ]');
  if (row) { detailRole = row.dataset.role; openChampion(row.dataset.champ); return; }
  const go = e.target.closest('[data-view-go]');
  if (go) show(go.dataset.viewGo);
});


// ================= Post-game review (between games) =================
let lastReview = null;
function renderReview() {
  const r = lastReview;
  const fresh = r && Date.now() - (r.created || 0) < 24 * 60 * 60 * 1000;
  if (!r || !fresh || ['InProgress', 'ChampSelect'].includes(status.phase)) return fillCard('reviewCard', '');
  const c = byKey.get(r.champ);
  const o = r.opp ? byKey.get(r.opp) : null;
  const tiles = r.metrics.map((m) => `<div class="rv-tile ${m.grade}"><small>${esc(m.label)}</small><b>${esc(m.value)}</b><span>target ${esc(m.target)}</span></div>`).join('');
  const list = (xs) => xs.map((t) => `<li>${esc(t)}</li>`).join('');
  fillCard('reviewCard', `${cardHead(`Last game: ${c ? esc(c.name) : 'You'}${o ? ` vs ${esc(o.name)}` : ''} · <span class="${r.win ? 'good-wr' : 'bad-wr'}">${r.win ? 'Victory' : 'Defeat'}</span>`, `${r.kda.join(' / ')} · ${Math.floor(r.duration / 60)} min`)}
    <div class="rv-tiles">${tiles}</div>
    <div class="rv-cols">${r.fixes.length ? `<div><div class="sub-head">Fix next game</div><ul class="mu-tips">${list(r.fixes.slice(0, 2))}</ul></div>` : ''}${r.strengths.length ? `<div><div class="sub-head">Went well</div><ul class="mu-tips good">${list(r.strengths.slice(0, 2))}</ul></div>` : ''}</div>`);
}
api.latestReview().then((r) => { lastReview = r; renderReview(); });
api.onReview((r) => { lastReview = r; renderReview(); refreshClimb(); });

// ================= Climbing: role coach, climb plan, focus, game plan =================
let climbData = null; // { plans: { solo, flex }, focus }
let roleData = null; // { roles, recommend }
let climbBusy = false;
let climbAgain = false;
async function refreshClimb() {
  if (!status.connected) return;
  if (climbBusy) { climbAgain = true; return; }
  climbBusy = true;
  const [c, r] = await Promise.all([api.climbPlan().catch(() => null), api.roleCoach().catch(() => null)]);
  climbBusy = false;
  if (climbAgain) { climbAgain = false; setTimeout(refreshClimb, 0); }
  climbData = c;
  if (r && r.roles) roleData = r;
  renderSession();
  renderClimb();
  renderFocus();
  readyKey = '';
  if (!liveSession && !advice) renderLobby();
  if (currentParsed) renderLive();
  renderPlan();
}
const roleOf = (r) => roleData && roleData.roles.find((x) => x.role === r);
const roleStat = (x) => (x && x.winRate != null ? `${Math.round(x.winRate * 100)}% · ${x.games} games` : '');

// In the session card: how far the next division is at your win rate and a few better ones.
function climbHtml(q) {
  const p = climbData && climbData.plans && climbData.plans[q];
  if (!p || !p.next) return '';
  const signed = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`;
  const nextName = p.next.division ? rankText({ tier: p.next.tier, division: p.next.division }) : 'Master';
  const rows = p.rows.map((r) => `<div class="cr ${r.yours ? 'yours' : ''} ${r.lpPerGame > 0 ? '' : 'neg'}" title="At ${Math.round(r.winRate * 100)}% win rate: ${r.gamesToNext ? `${r.gamesToNext} games to ${esc(nextName)}` : 'you lose LP over time, so you never rank up'}"><small>${Math.round(r.winRate * 100)}%${r.yours ? ' you' : ''}</small><b class="${r.gamesToNext ? '' : 'never'}">${r.gamesToNext ? r.gamesToNext : 'never'}</b><span>${signed(r.lpPerGame)} LP/g</span></div>`).join('');
  const at55 = p.rows.find((r) => Math.abs(r.winRate - 0.55) < 0.001);
  const tierName = p.nextTier.charAt(0) + p.nextTier.slice(1).toLowerCase();
  return `<div class="climb">
    <div class="climb-head"><span><span class="t-label">Climb plan</span> <b>${esc(nextName)}</b> · ${p.toDiv} LP away</span><span class="sub" style="margin:0">${p.gainKnown ? `+${Math.round(p.gain)} / −${Math.round(p.loss)} LP` : '±20 LP (estimate)'}</span></div>
    <div class="climb-rows" title="Games to ${esc(nextName)} at each win rate, using your LP per win and loss">${rows}</div>
    <small class="climb-note">Games to reach ${esc(nextName)} at each win rate. Each +1% win rate is worth about +${p.lpPerPercent} LP per 100 games${at55 && at55.gamesToTier ? `; ${tierName} is ${at55.gamesToTier} games away at 55%` : ''}.</small>
  </div>`;
}

function renderClimb(q = sessionQueue(sessionData)) {
  const el = $('#lobbyClimb');
  if (!el) return;
  const html = ['InProgress', 'GameStart', 'Reconnect'].includes(status.phase) ? '' : climbHtml(q);
  setHTML(el, html);
  el.classList.toggle('hidden', !html);
}

// One goal for the next game, from your post-game reviews.
function focusOf() {
  const f = climbData && climbData.focus;
  return f && f.key !== 'none' ? f : null;
}
function focusChip() {
  const f = focusOf();
  return f ? `<span class="chip chip-focus" title="${esc(f.text)}">Focus: ${esc(f.short)}</span>` : '';
}
function renderFocus() {
  const el = $('#lobbyFocus');
  if (!el) return;
  const f = climbData && climbData.focus;
  const show = f && !['InProgress', 'GameStart', 'Reconnect'].includes(status.phase);
  el.classList.toggle('hidden', !show);
  setHTML(el, show ? `<span class="tag ${f.key === 'none' ? 'good' : ''}">${f.key === 'none' ? 'ON TRACK' : 'NEXT GAME'}</span><div><b>${esc(f.key === 'none' ? f.short : `Focus: ${f.short}`)}</b><small>${esc(f.text)}</small></div>` : '');
}

// Ready picks: a warning when the roles you queued aren't the ones you win on.
function roleWarning() {
  if (!roleData || !lobbyInfo || !lobbyInfo.positions.length || !roleData.recommend.length) return '';
  const first = lobbyInfo.positions[0];
  const best = roleOf(roleData.recommend[0]);
  const mine = roleOf(first);
  if (!best || best.role === first || roleData.recommend.includes(first)) return '';
  const enough = mine && mine.games >= 8;
  if (enough && best.winRate - mine.winRate < 0.04) return '';
  const pc = (x) => `${Math.round(x.winRate * 100)}%`;
  return `<div class="note-line warn"><span class="dot-i"></span>${enough ? `You win ${pc(best)} as ${ROLES[best.role]} (${best.games} games) but ${pc(mine)} as ${ROLES[first]}.` : `You've played ${mine ? `only ${mine.games} games` : 'little'} as ${ROLES[first]}; you win ${pc(best)} as ${ROLES[best.role]} (${best.games} games).`} Queue ${roleData.recommend.map((r) => ROLES[r]).join(' / ')} to climb faster.</div>`;
}

// Profile: your season by role.
function rolesHtml() {
  if (!roleData || !roleData.roles.length) return '<div class="sub">Play a few ranked games and DraftWise will show which roles you win on.</div>';
  const max = Math.max(...roleData.roles.map((r) => r.games));
  return roleData.roles.map((r) => `<div class="role-row ${roleData.recommend.includes(r.role) ? 'rec' : ''}"><b>${ROLES[r.role]}</b><span class="role-bar"><i style="width:${Math.max(4, (r.games / max) * 100)}%"></i></span><span class="r-edge ${wrClass(r.winRate)}">${r.winRate != null ? `${Math.round(r.winRate * 100)}%` : '–'}</span><small>${r.games} games${r.basis === 'recent' ? ' (saved)' : ''}</small><span class="role-champs">${r.champs.map((c) => byKey.get(c.championId)).filter(Boolean).map((c) => `<img src="${c.icon}" alt="" title="${esc(c.name)}">`).join('')}</span>${roleData.recommend.includes(r.role) ? '<span class="chip chip-good">Queue this</span>' : ''}</div>`).join('');
}

// Game plan (loading screen and in game): scaling, team styles, weak spots, threats, items, your lane.
let gamePlanData = null;
let planFor = '';
async function refreshPlan() {
  if (!scouting || !scouting.players || !scouting.players.length) {
    gamePlanData = null;
    planFor = '';
    return renderPlan();
  }
  const k = `${scouting.gameId}|${scouting.players.filter((p) => !p.loading).length}`;
  if (k === planFor) return;
  planFor = k;
  const p = await api.gamePlan().catch(() => null);
  if (planFor !== k) return;
  gamePlanData = p;
  renderPlan();
}
const PLAN_LABEL = { focus: 'Focus', scaling: 'Scaling', style: 'Teams', weak: 'Weak spot', threat: 'Threat', items: 'Items', lane: 'Your lane' };
// compact (in game): short lines, and no weak spots or threats (the scoreboard flags those players).
function planHtml(p, compact = false) {
  if (!p || !p.lines || !p.lines.length) return '';
  const lines = compact ? p.lines.filter((l) => l.kind !== 'weak' && l.kind !== 'threat').map((l) => ({ ...l, text: l.short || l.text })) : [...p.lines];
  const f = focusOf();
  if (f) lines.unshift({ kind: 'focus', text: compact && f.brief ? f.brief.replace(/^./, (c) => c.toUpperCase()) : f.text.replace(/^This game: /, '') });
  const meta = p.scaling === 'us' ? 'you out-scale them' : p.scaling === 'them' ? 'they out-scale you' : 'this game';
  return `${cardHead('Game plan', meta)}<div class="plan-lines">${lines.map((l) => `<div class="pl ${l.kind}"><span class="pl-k">${PLAN_LABEL[l.kind] || ''}</span><span class="pl-t">${esc(l.text)}</span></div>`).join('')}</div>`;
}
function renderPlan() {
  const inGame = ['InProgress', 'GameStart', 'Reconnect'].includes(status.phase);
  const html = planHtml(gamePlanData);
  fillCard('lobbyPlan', inGame ? html : '');
  $('#liveLobby').classList.toggle('ingame', inGame);
  const tgt = targetHtml(scouting);
  fillCard('gScoutSum', tgt ? `${cardHead('Game plan', 'from their recent games')}${tgt}` : planHtml(gamePlanData, true) || scoutSummaryHtml(scouting));
  renderFocus();
  renderClimb();
}

// ================= When to stop (session card) =================
let tiltData = null;
async function refreshTilt() {
  tiltData = await api.tiltStats().catch(() => null);
  renderSession();
}
function tiltNote() {
  const t = tiltData;
  if (!t) return '';
  const pc = (x) => `${Math.round((x.wins / x.games) * 100)}%`;
  if (t.currentLosses >= 2) {
    const k = Math.min(3, t.currentLosses);
    const a = t.after[k];
    return a.games >= 5
      ? `You've lost ${t.currentLosses} in a row. After ${k} straight losses you've won ${pc(a)} of games (${a.wins} of ${a.games}). Take a break before queueing again.`
      : `${t.currentLosses} losses in a row: a 10–15 minute break does more for your LP than another queue right now.`;
  }
  const hour = new Date().getHours();
  if (hour < 5 && t.late.games >= 5 && t.day.games >= 5 && t.late.wins / t.late.games < t.day.wins / t.day.games - 0.08) {
    return `It's late: you win ${pc(t.late)} of games after midnight, ${pc(t.day)} earlier in the day.`;
  }
  return '';
}

// ================= Draft estimate (champion select) =================
const ROLE_LIST = ['top', 'jungle', 'middle', 'bottom', 'utility'];
// main.js MATCHUP_TRUST: how far to trust one matchup's own games, per role.
const MATCHUP_TRUST_UI = { top: 530, jungle: 1730, middle: 680, bottom: 730, utility: 1160 };
function draftEstimate({ p, role, lanes, roles, m, needs, allyExp }) {
  let lanesEdge = 0;
  let myLane = 0;
  let known = 0;
  for (const r of ROLE_LIST) {
    const ally = p.allies.find((a) => a.position === r && a.champ);
    const enemyKey = (roles.find((x) => x.role === r) || {}).key;
    if (ally) known += 1;
    if (enemyKey) known += 1;
    // Your lane: the estimated real matchup win rate, not the raw record (a few hundred games of one
    // matchup are mostly luck): both champions' strength, plus the matchup's own result trusted by its
    // games, with the per-role trust measured for counters (main.js MATCHUP_TRUST).
    if (r === role && m && m.winRate != null && m.games >= 100) {
      const mineBase = p.champ && lanes[r] ? lanes[r][p.champ.key]?.winRate : null;
      const oppBase = enemyKey && lanes[r] ? lanes[r][enemyKey]?.winRate : null;
      const expected = mineBase != null && oppBase != null ? mineBase - oppBase + 0.5 : 0.5;
      const k = MATCHUP_TRUST_UI[r] || 800;
      myLane = expected + (m.games / (m.games + k)) * (m.winRate - expected) - 0.5;
      continue;
    }
    const aBase = ally && lanes[r] ? lanes[r][ally.champ.key]?.winRate : null;
    const eBase = enemyKey && lanes[r] ? lanes[r][enemyKey]?.winRate : null;
    if (aBase != null) lanesEdge += aBase - 0.5;
    if (eBase != null) lanesEdge -= eBase - 0.5;
  }
  // No team-comp penalty: across 7,000+ teammate pairs (patch 16.24) a missing damage type, frontline or
  // crowd control showed no measurable effect on wins (+0.04 +/- 0.07 points). It used to cost up to 6.5.
  const comp = 0;
  let exp = 0;
  const expNotes = [];
  for (const a of p.allies) {
    if (a.isMe || !a.champ || !a.puuid || allyExp[a.puuid] == null) continue;
    const pts = allyExp[a.puuid];
    if (pts < 10000) { exp -= 0.015; expNotes.push(`${a.champ.name} is new to their champion`); }
    else if (pts >= 150000) { exp += 0.01; expNotes.push(`${a.champ.name} is a one-trick`); }
  }
  // A champion's win rate already includes its team's help, so adding up all ten overstates the
  // edge: count half of it.
  lanesEdge *= 0.5;
  const total = Math.max(0.35, Math.min(0.65, 0.5 + lanesEdge + myLane + comp + exp));
  return { total, lanesEdge, myLane, comp, exp, expNotes, known };
}
function draftCardHtml(est, needs, hasMyLane) {
  const pts = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}`;
  const label = est.total >= 0.53 ? ['Favoured', 'good'] : est.total >= 0.47 ? ['Even', ''] : est.total >= 0.43 ? ['Tough', 'warn'] : ['Very tough', 'bad'];
  const rows = [
    ['Champion strength, other lanes', est.lanesEdge],
    [hasMyLane ? 'Your lane matchup' : 'Your lane (no head-to-head yet)', est.myLane],
    ['Team comp (no measurable effect in the data)', est.comp],
    [est.expNotes.length ? `Teammates (${est.expNotes.join('; ')})` : 'Teammates on their champions', est.exp],
  ];
  const dodgeNote = (() => {
    if (est.total >= 0.47 || est.known < 6) return '';
    const q = sessionQueue(sessionData);
    const plan = climbData && climbData.plans && climbData.plans[q];
    if (!plan || !plan.gainKnown) return est.total < 0.43 ? '<div class="note-line"><span class="dot-i"></span>Very tough draft. Dodging costs a few LP; losing costs about 20.</div>' : '';
    const expLP = est.total * plan.gain - (1 - est.total) * plan.loss;
    if (expLP > -3) return '';
    const savings1 = Math.round(-expLP - 3), savings2 = Math.round(-expLP - 10);
    const cls = est.total < 0.43 ? 'bad' : 'warn';
    return `<div class="dodge-ev ${cls}"><span class="tag ${cls === 'bad' ? 'bad' : 'warn'}">${est.total < 0.43 ? 'DODGE' : 'CONSIDER'}</span><div><b>Worth dodging?</b> At ${Math.round(est.total * 100)}% you expect ${expLP.toFixed(1)} LP/game (your +${Math.round(plan.gain)}/−${Math.round(plan.loss)}). ${savings1 > 0 ? `First dodge costs 3 LP and saves ~${savings1} LP in expected value.` : savings2 > 0 ? `A dodge costs 10 LP and saves ~${savings2} LP in expected value.` : `A dodge costs 3–10 LP.`}</div></div>`;
  })();
  return `${cardHead('Draft estimate', `<span class="pill ${label[1]}">${label[0]}</span>`)}
    <div class="de-top"><b class="${est.total >= 0.5 ? 'good-wr' : 'bad-wr'}">${Math.round(est.total * 100)}%</b><small>estimated win chance from ${est.known} of 10 picks</small></div>
    <div class="de-factors">${rows.map(([l, v]) => `<span title="${esc(l)}">${esc(l.split(' (')[0].replace('Champion strength, other lanes', 'Other lanes').replace('Teammates on their champions', 'Teammates').replace(' (no head-to-head yet)', ''))} <b class="${v > 0.0005 ? 'good-wr' : v < -0.0005 ? 'bad-wr' : ''}">${pts(v)}</b></span>`).join('')}</div>${needs.length || est.expNotes.length ? `<div class="note-line"><span class="dot-i"></span>${esc([needs.length ? `Team is missing ${needs.map((n) => NEED_TEXT[n]).join(', ')}` : '', ...est.expNotes].filter(Boolean).join(' · '))}</div>` : ''}
    ${dodgeNote}
    <small class="sub" style="margin:0">An estimate from this patch's numbers, not a guarantee: you still decide the game.</small>`;
}

// ================= Updates =================
function showUpdate(s) {
  if (!s) return;
  const b = $('#updateBtn');
  b.textContent = `DraftWise ${s.version} ready · Restart`;
  b.classList.remove('hidden');
}
let appVersion = '';
function updateText(s) {
  if (!s) return '';
  if (s.state === 'checking') return 'checking for updates…';
  if (s.state === 'downloading') return `downloading ${s.version || 'an update'}${s.percent ? ` (${s.percent}%)` : ''}…`;
  if (s.state === 'ready') return config.autoUpdate ? `${s.version} is ready: restarting into it once you're out of champion select and game` : `${s.version} is ready: it installs when you close DraftWise`;
  if (s.state === 'current') return 'up to date';
  if (s.state === 'error') return "couldn't check for updates; will try again";
  if (s.state === 'dev') return 'development copy (no updates)';
  return config.autoUpdate === false ? 'updates install when you close DraftWise' : 'updates install automatically';
}
let lastUpdateStatus = null;
function renderVersion(s) {
  lastUpdateStatus = s;
  $('#versionLine').textContent = `DraftWise.lol ${appVersion} · ${updateText(s)}`;
  $('#versionLine').title = s && s.detail ? s.detail : '';
}
api.updateState().then((s) => {
  appVersion = s.version;
  showUpdate(s.ready);
  renderVersion(s.ready ? { state: 'ready', version: s.ready.version } : s.status);
});
api.onUpdateStatus(renderVersion);
$('#checkUpdates').addEventListener('click', async () => renderVersion(await api.checkUpdates()));
api.onUpdateReady(showUpdate);
$('#updateBtn').addEventListener('click', () => {
  if (advice && !advice.preview) return snack('Finish your game first. The update also installs by itself when you close DraftWise.');
  api.installUpdate();
});

// ================= Animated background =================
const aurora = (() => {
  const canvas = $('#aurora');
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, running = true, raf = 0, rgb = [54, 209, 196];
  const blobs = [
    { x: 0.8, y: 0.25, r: 0.55, sx: 0.00011, sy: 0.00007, p: 0 },
    { x: 0.95, y: 0.8, r: 0.45, sx: 0.00008, sy: 0.00012, p: 2 },
    { x: 0.45, y: 0.05, r: 0.4, sx: 0.00013, sy: 0.00009, p: 4 },
  ];
  const resize = () => { w = canvas.width = Math.ceil(innerWidth / 2); h = canvas.height = Math.ceil(innerHeight / 2); };
  function frame(t) {
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for (const b of blobs) {
      const x = (b.x + Math.sin(t * b.sx + b.p) * 0.12) * w, y = (b.y + Math.cos(t * b.sy + b.p) * 0.1) * h, r = b.r * Math.max(w, h);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${rgb.join(',')},0.07)`);
      g.addColorStop(1, `rgba(${rgb.join(',')},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.globalCompositeOperation = 'source-over';
    if (running) raf = requestAnimationFrame(frame);
  }
  resize();
  addEventListener('resize', resize);
  raf = requestAnimationFrame(frame);
  return {
    setColour(c) { rgb = c; },
    setRunning(v) { if (v === running) return; running = v; cancelAnimationFrame(raf); if (v) raf = requestAnimationFrame(frame); else ctx.clearRect(0, 0, w, h); },
  };
})();

// ================= Boot =================
(async function init() {
  config = await api.getConfig();
  syncSettings();
  moveIndicator();
  try {
    await loadBundle();
    loadPatch();
  } catch (err) {
    snack(err.message || "Couldn't load champion data.", true);
  }
  await initStatsSettings();
  status = await api.status();
  renderStatusPill();
  const s = await api.session();
  if (s.ok && s.data) liveSession = s.data;
  advice = await api.ingame();
  adviceAt = Date.now();
  renderLive();
  refreshLobby();
  renderReview();
  refreshClimb();
  setTimeout(() => $('#splash').classList.add('done'), config.reduceMotion ? 0 : 1100);
})();
