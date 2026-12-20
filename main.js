const { app, BrowserWindow, ipcMain, shell, screen, globalShortcut, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { LCU } = require('./lcu');
const { createDataDragon } = require('./ddragon');
const { createPatchDiff } = require('./patchdiff');
const { winChance } = require('./winchance');
const { LiveGame } = require('./livegame');
const { prepareItems, advise, laneOf } = require('./advisor');
const { OPGG, TIERS, buildFromGuide, buildFromAnalysis, first, list, setItemData, corePaths, mergeVariants, fixIds } = require('./opgg');
const { analyzeKit } = require('./kits');
const { StatsCollector, createQueries, REGION_NAMES, BRACKETS } = require('./stats');
const { createPersonal, learnSupportItems } = require('./personal');
const { roleWeights, assignRoles, roleChances } = require('./lanes');
const { scoutGame } = require('./scout');
const { scoreCandidates, reasonsFor, dropList } = require('./coach');
const { createSession } = require('./session');
const { reviewGame } = require('./review');
const { explainBuild } = require('./explain');
const offmeta = require('./offmeta');
const { roleCoach, climbPlan, focusFrom } = require('./climb');
const { gamePlan } = require('./plan');
const { createAlerts } = require('./alerts');
const { DiscordPresence } = require('./discord');
const { createTFT } = require('./tft');
const tftPlan = require('./tftplan');
const { champProfile, damageTypeOf, buildDamage } = require('./advisor');
const { chooseRunes } = require('./fit');
const { maxOrderFrom } = require('./skills');
const { gameWindowRect } = require('./gamewindow');
const { skillPlan, nextSkill } = require('./skills');
const { previewGame } = require('./preview');
let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {}

const DEFAULTS = {
  autoImportRunes: true,
  autoImportItems: true, // put the matchup build into the in-game shop as an item set
  runeTweaks: true,
  importSpells: true, // set the build's summoner spells whenever runes are imported
  autoAccept: false, // accept the ready check when a match is found
  accent: '#36d1c4',
  reduceMotion: false,
  alwaysOnTop: false,
  overlay: true,
  skillOverlay: true,
  autoUpdate: true, // restart into a downloaded update as soon as you're not in champion select or a game
  riotRegion: 'na1',
  buildTier: 'emerald_plus', // OP.GG rank range for builds when there's no lane opponent to match
  statsBracket: 'master', // whose games the win rates come from: master, diamond (Diamond+) or emerald (Emerald+)
  riotKey: '', // encrypted with Windows' data protection when available
  lpGoal: 0, // LP to win this session (0 = no goal)
  tftPin: '', // the TFT comp pinned to the in-game overlay
  discordPresence: true, // show "Playing League using DraftWise" with your League status on Discord
  overlayPos: {}, // where each overlay widget was dragged to: { build: { dx, dy }, skills: { dx, dy } }
};
const OVERLAY_HOTKEY = 'CommandOrControl+Shift+D'; // compact -> expanded -> hidden
const MOVE_HOTKEY = 'CommandOrControl+Shift+M'; // move overlays on/off

const configPath = () => path.join(app.getPath('userData'), 'config.json');
let config = { ...DEFAULTS };
let win = null;
const lcu = new LCU();
const live = new LiveGame();
let dd = null;
let patchDiff = null; // this patch's champion and item changes
const overlays = {}; // kind -> BrowserWindow
let overlayMode = 'compact'; // the hotkey cycles compact -> expanded -> hidden
let moveMode = false; // overlays can be dragged
let previewForMove = false; // preview started just so there's something to place
let advice = null; // latest in-game advice
let previewTimer = null;
let collector = null;
let queries = createQueries(null);
let personal = null; // your own games, from the client's match history
let opgg = null; // current-patch builds and matchups
let session = null; // LP per ranked game and how this session is going

function loadConfig() {
  try {
    config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configPath(), 'utf8')) };
  } catch {
    config = { ...DEFAULTS };
  }
  // Older versions stored a fixed corner instead of a dragged position.
  delete config.overlaySide;
  delete config.overlayPosition;
  if (!config.overlayPos || typeof config.overlayPos !== 'object') config.overlayPos = {};
}

function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

// IPC handlers that report errors to the page instead of throwing.
const safe = (fn) => async (...args) => {
  try {
    return { ok: true, data: await fn(...args) };
  } catch (err) {
    return { ok: false, error: err.message, full: !!err.full };
  }
};

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1040,
    minHeight: 660,
    backgroundColor: '#07090d',
    title: 'DraftWise.lol',
    frame: false,
    show: false,
    alwaysOnTop: !!config.alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  // The overlay is a window too; close it with the app so Draftwise actually quits.
  win.on('closed', () => {
    for (const o of Object.values(overlays)) if (!o.isDestroyed()) o.destroy();
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---- In-game overlay ----
// Two small transparent windows above the game: the build strip and the skill order. Clicks pass
// straight through them, except in move mode, when each can be dragged anywhere. Positions are
// saved relative to the League window, so they follow it. League has to run in Borderless or
// Windowed mode for any overlay to show above it.
const OVERLAY_KINDS = {
  build: { file: 'overlay.html', width: 310, height: 420 },
  skills: { file: 'skills-overlay.html', width: 270, height: 110 },
  tft: { file: 'tft-overlay.html', width: 320, height: 470 },
};
let gameRect = null; // the League game window, in screen DIPs, when we can find it

// The area overlays live in: the game window's content (below its title bar when windowed).
function overlayArea() {
  const display = screen.getPrimaryDisplay().bounds;
  if (!gameRect) return display;
  const windowed = gameRect.width < display.width - 4 || gameRect.height < display.height - 4;
  const bar = windowed ? 31 : 0;
  return { x: gameRect.x, y: gameRect.y + bar, width: gameRect.width, height: gameRect.height - bar };
}

function overlayBounds(kind) {
  const { width, height } = OVERLAY_KINDS[kind];
  const area = overlayArea();
  const saved = config.overlayPos[kind];
  let x;
  let y;
  if (saved) {
    x = area.x + saved.dx;
    y = area.y + saved.dy;
  } else if (kind === 'build') {
    x = area.x + 8; // top-left: empty in League's HUD
    y = area.y + 10;
  } else {
    x = area.x + Math.round((area.width - width) / 2); // centred, above the ability bar
    y = area.y + area.height - height - Math.round(area.height * 0.19);
  }
  // Keep at least part of it inside the game area.
  x = Math.min(Math.max(x, area.x - width + 60), area.x + area.width - 60);
  y = Math.min(Math.max(y, area.y), area.y + area.height - 40);
  return { x: Math.round(x), y: Math.round(y), width, height };
}

// Keep the overlay inside the game window while a game runs (it can be moved or resized).
let gameRectTimer = null;
async function trackGameWindow() {
  const rect = await gameWindowRect();
  const dip = rect && process.platform === 'win32' ? screen.screenToDipRect(null, rect) : rect;
  const changed = JSON.stringify(dip) !== JSON.stringify(gameRect);
  gameRect = dip;
  if (changed) syncOverlay();
}
function startTrackingGameWindow() {
  if (gameRectTimer) return;
  trackGameWindow();
  gameRectTimer = setInterval(trackGameWindow, 5000);
}
function stopTrackingGameWindow() {
  clearInterval(gameRectTimer);
  gameRectTimer = null;
  gameRect = null;
}

function overlayState() {
  return { mode: overlayMode, moveMode, skillOverlay: !!config.skillOverlay };
}
function sendOverlayState() {
  const s = overlayState();
  for (const o of Object.values(overlays)) if (!o.isDestroyed()) o.webContents.send('overlay:state', s);
  send('overlay:state', s);
}

function ensureOverlay(kind) {
  const existing = overlays[kind];
  if (existing && !existing.isDestroyed()) return existing;
  const o = new BrowserWindow({
    ...overlayBounds(kind),
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  o.setAlwaysOnTop(true, 'screen-saver');
  o.setIgnoreMouseEvents(!moveMode);
  o.loadFile(path.join(__dirname, 'renderer', OVERLAY_KINDS[kind].file));
  o.webContents.on('did-finish-load', () => {
    o.webContents.send('ingame:advice', advice);
    o.webContents.send('overlay:state', overlayState());
  });
  overlays[kind] = o;
  return o;
}

function syncOverlay() {
  sendOverlayState();
  for (const kind of Object.keys(OVERLAY_KINDS)) {
    // The TFT overlay shows the comp you pinned, during a TFT game (or its preview); the League
    // overlays show during a League game.
    const want = kind === 'tft'
      ? (tftActive() && !!config.tftPin && (moveMode || (config.overlay && overlayMode !== 'hidden')))
      : !tftActive() && (moveMode || (!!advice && config.overlay && overlayMode !== 'hidden')) && (kind !== 'skills' || config.skillOverlay);
    const o = overlays[kind];
    if (want) {
      const w = ensureOverlay(kind);
      if (!dragging[kind]) w.setBounds(overlayBounds(kind));
      w.setIgnoreMouseEvents(!moveMode);
      if (!w.isVisible()) w.showInactive();
    } else if (o && !o.isDestroyed() && o.isVisible()) {
      o.hide();
    }
  }
}

// Move mode: overlays take the mouse and can be dragged; positions are saved on release.
async function setMoveMode(on) {
  moveMode = !!on;
  if (moveMode && !advice && !live.active) {
    previewForMove = true;
    await startPreview();
  } else if (!moveMode && previewForMove) {
    previewForMove = false;
    stopPreview();
  }
  syncOverlay();
  return moveMode;
}
const dragging = {};
ipcMain.on('overlay:drag', (e, dx, dy) => {
  if (!moveMode) return;
  const kind = Object.keys(overlays).find((k) => overlays[k].webContents === e.sender);
  if (!kind) return;
  dragging[kind] = true;
  const [x, y] = overlays[kind].getPosition();
  overlays[kind].setPosition(Math.round(x + dx), Math.round(y + dy));
});
ipcMain.on('overlay:dragEnd', (e) => {
  const kind = Object.keys(overlays).find((k) => overlays[k].webContents === e.sender);
  if (!kind) return;
  dragging[kind] = false;
  const [x, y] = overlays[kind].getPosition();
  const area = overlayArea();
  config.overlayPos = { ...config.overlayPos, [kind]: { dx: x - area.x, dy: y - area.y } };
  saveConfig();
});
ipcMain.handle('overlay:move', (_e, on) => setMoveMode(on));
ipcMain.handle('overlay:reset', () => {
  config.overlayPos = {};
  saveConfig();
  syncOverlay();
  return true;
});
ipcMain.handle('overlay:state', () => overlayState());

// ---- Live game advice ----
let advisorCtx = null;
async function getAdvisorCtx() {
  if (advisorCtx) return advisorCtx;
  const [bundle, itemJson] = await Promise.all([dd.bundle(), dd.itemData()]);
  const champs = {};
  for (const c of bundle.champions) champs[c.id] = c;
  const { all, pool } = prepareItems(itemJson);
  learnSupportItems(itemJson);
  setItemData(itemJson); // OP.GG builds: buyable forms of upgraded items, the support start item
  builds.clear(); // builds read before the item data was in are read again
  advisorCtx = { champs, items: all, pool, kits: {}, stats: queries };
  return advisorCtx;
}

// What each champion in the game can actually do, read from their ability descriptions.
async function loadKits(ctx, game) {
  const ids = (game.allPlayers || []).map((p) => String(p.rawChampionName || '').split('_').pop()).filter((id) => ctx.champs[id] && !ctx.kits[id]);
  await Promise.all(ids.map(async (id) => {
    try {
      ctx.kits[id] = analyzeKit(await dd.champion(id), ctx.champs[id]);
    } catch {}
  }));
}

// ---- Win-rate data (Riot API) ----
async function currentPatch() {
  return String(await dd.latestVersion()).split('.').slice(0, 2).join('.');
}
async function refreshQueries() {
  try {
    collector.load(await currentPatch(), config.riotRegion, config.statsBracket);
    queries = createQueries(collector.data);
    if (advisorCtx) advisorCtx.stats = queries;
  } catch {}
}
function getKey() {
  if (!config.riotKey) return '';
  try {
    return config.riotKey.startsWith('enc:') ? safeStorage.decryptString(Buffer.from(config.riotKey.slice(4), 'base64')) : config.riotKey;
  } catch {
    return '';
  }
}
function setKey(key) {
  key = String(key || '').trim();
  config.riotKey = !key ? '' : safeStorage.isEncryptionAvailable() ? 'enc:' + safeStorage.encryptString(key).toString('base64') : key;
  saveConfig();
}
const QUERY_METHODS = new Set(['mainRole', 'roleShare', 'matchup', 'countersTo', 'matchupsFor', 'itemsFor', 'keystonesFor', 'itemLift', 'itemWinRate']);

ipcMain.handle('stats:info', async () => ({
  regions: REGION_NAMES,
  region: config.riotRegion,
  brackets: Object.fromEntries(Object.entries(BRACKETS).map(([k, v]) => [k, v.label])),
  bracket: config.statsBracket,
  hasKey: !!getKey(),
  patch: await currentPatch().catch(() => ''),
  status: collector.status(),
}));
ipcMain.handle('stats:setKey', (_e, key) => {
  setKey(key);
  return !!getKey();
});
ipcMain.handle('stats:setRegion', async (_e, region) => {
  if (!REGION_NAMES[region] || collector.running) return config.riotRegion;
  config.riotRegion = region;
  saveConfig();
  await refreshQueries();
  return config.riotRegion;
});
ipcMain.handle('stats:setBracket', async (_e, bracket) => {
  if (!BRACKETS[bracket] || collector.running) return config.statsBracket;
  config.statsBracket = bracket;
  saveConfig();
  await refreshQueries();
  return config.statsBracket;
});
ipcMain.handle('stats:collect', async (_e, target) => {
  const key = getKey();
  if (!key) return { ok: false, error: 'Add your Riot API key first.' };
  if (collector.running) return { ok: true };
  const ctx = await getAdvisorCtx();
  const finishedItems = new Set(ctx.pool.map((i) => i.id));
  collector.collect({ key, region: config.riotRegion, patch: await currentPatch(), finishedItems, target: Math.min(Math.max(Number(target) || 2000, 100), 20000), bracket: config.statsBracket });
  return { ok: true };
});
ipcMain.handle('stats:stop', () => collector.stop());
ipcMain.handle('stats:query', (_e, method, ...args) => {
  if (!QUERY_METHODS.has(method) || !queries.has) return null;
  return queries[method](...args);
});
ipcMain.handle('stats:summary', () => ({ has: queries.has, matches: queries.matches, patch: queries.patch, region: queries.region, bracketLabel: queries.bracketLabel }));

// Skill order for a champion and role: from ranked data when collected, else typical/estimate.
const skillPlans = new Map();
async function getSkillPlan(id, role) {
  const key = `${id}|${role}|${queries.matches}|${config.buildTier}`;
  if (skillPlans.has(key)) return skillPlans.get(key);
  const ctx = await getAdvisorCtx();
  const champ = ctx.champs[id];
  if (!champ) return null;
  const detail = await dd.champion(id);
  let fromData = queries.has && role ? queries.skillOrder(champ.key, role) : null;
  if (!fromData && role) {
    const b = await opggBuild(id, role, null).catch(() => null);
    if (b && b.skills) fromData = b.skills;
  }
  const plan = skillPlan(detail, fromData);
  if (fromData && !queries.has) plan.from = tierLabel();
  skillPlans.set(key, plan);
  return plan;
}
ipcMain.handle('data:skillPlan', async (_e, id, role) => {
  try {
    return await getSkillPlan(String(id).replace(/[^A-Za-z0-9]/g, ''), String(role || ''));
  } catch {
    return null;
  }
});

// ---- Builds and matchups (OP.GG) ----
// The build players win with, for your champion against your lane opponent (or overall when the
// opponent isn't known), fetched once and cached. The advisor works without it until it arrives.
const tierLabel = () => TIERS[config.buildTier] || 'Emerald+';

// Resolve offmeta.js item keywords against current DDragon items, return altBuilds entries.
function resolveOffMeta(champId, items) {
  const builds = offmeta[champId] || [];
  return builds.map((build) => {
    const core = build.itemKeywords
      .map((kw) => Object.entries(items).find(([, item]) => item.name && item.name.toLowerCase().includes(kw.toLowerCase()))?.[0])
      .filter(Boolean);
    return core.length >= 2 ? { label: build.label, note: build.note || '', source: 'curated', core } : null;
  }).filter(Boolean);
}

// Returns true when two build core arrays differ meaningfully (first 2 items).
function coreDiffers(a, b) {
  return !a || !b || a.length < 2 || b.length < 2 || a[0] !== b[0] || a[1] !== b[1];
}
const builds = new Map(); // key -> build | null | Promise
let selectedBuildCore = null; // { champId, role, core: number[] } set by user in champion select
function idOfKey(ctx, key) {
  return Object.values(ctx.champs).find((c) => c.key === Number(key))?.id || null;
}
// The data a matchup's plan comes from, the same everywhere (counter panel, runes card, imported
// item set, in-game advisor): the matchup's own games when its most played core has at least
// MIN_CORE_GAMES games, else the champion's overall data this patch, a far bigger sample. Spells,
// the lane tip and the head-to-head record always come from the matchup.
const MIN_CORE_GAMES = 60;

// A champion's build paths in a role (opgg.js corePaths), from its matchup guides against the lane's
// five most played opponents added together: thousands of games where OP.GG's champion analysis
// gives only its single most played exact core. null when none answer.
const champPathCache = new Map();
function champPaths(meId, role) {
  const key = `${meId}|${role}`;
  if (champPathCache.has(key)) return champPathCache.get(key);
  const p = (async () => {
    const ctx = await getAdvisorCtx();
    const lane = await opgg.laneMeta(role).catch(() => ({}));
    const byName = new Map(Object.values(ctx.champs).map((c) => [c.name, c]));
    const opps = Object.entries(lane).filter(([nm, v]) => !v.rip && byName.get(nm) && byName.get(nm).id !== meId).sort((a, b) => b[1].pickRate - a[1].pickRate).slice(0, 5).map(([nm]) => byName.get(nm).id);
    const guides = await Promise.all(opps.map((o) => opgg.guide(meId, o, role).catch(() => null)));
    const paths = corePaths(mergeVariants(guides.filter(Boolean).map((g) => list(g.data.core_items).map((v) => ({ ...v, ids: fixIds(v.ids || []) })))));
    return paths.length ? paths : null;
  })().catch(() => null);
  champPathCache.set(key, p);
  p.then((r) => { if (!r) champPathCache.delete(key); });
  return p;
}
// An analysis build with the champion's paths as its core (the most played path first).
function withPaths(b, paths) {
  if (!b || !paths || !paths.length) return b;
  const top = paths[0];
  const slots = { ...b.slots };
  top.core.forEach((id, i) => { if (i < 3) slots[i + 1] = [{ id, pick: top.share, win: top.win ?? 0, games: top.games }]; });
  return { ...b, core: top.core, coreGames: top.games, coreWin: top.win, corePick: top.share, paths, slots };
}

async function matchupData(meId, oppId, role) {
  const g = oppId ? await opgg.guide(meId, oppId, role).catch(() => null) : null;
  const bg = g ? buildFromGuide(g, 'Emerald+', role) : null;
  if (bg && bg.core.length && bg.coreGames >= MIN_CORE_GAMES) return { b: bg, d: g.data, g, source: 'matchup' };
  const [a, paths] = await Promise.all([opgg.analysis(meId, role, config.buildTier).catch(() => null), champPaths(meId, role)]);
  const ba = a ? withPaths(buildFromAnalysis(a, tierLabel(), role), paths) : null;
  if (ba && ba.core.length) {
    const b = bg ? { ...ba, vs: null, games: bg.games, winRate: bg.winRate, spells: bg.spells, tip: bg.tip, laneAdvantage: bg.laneAdvantage, playStyle: bg.playStyle } : ba;
    return { b, d: a, g, source: 'overall' };
  }
  return bg ? { b: bg, d: g.data, g, source: 'matchup' } : null;
}
// The rune page for a matchup: the one that wins most and fits its core and the champion (fit.js).
async function planRunes(ctx, meId, md) {
  if (!md || !md.d) return null;
  const facts = await oppFacts(ctx, meId);
  const partype = ctx.champs[meId]?.partype;
  return chooseRunes(md.d, md.b.core, ctx.items, { usesMana: facts?.kit ? facts.kit.usesMana : partype === 'Mana', energy: partype === 'Energy' });
}

async function opggBuild(meId, role, oppId) {
  await getAdvisorCtx();
  const key = `${meId}|${role}|${oppId || ''}|${config.buildTier}`;
  if (builds.has(key)) return Promise.resolve(builds.get(key)).then((b) => applyBuildOverride(b, meId, role));
  const p = (async () => {
    if (oppId) {
      const md = await matchupData(meId, oppId, role);
      if (md && md.b.core.length) return md.b;
    }
    const [a, paths] = await Promise.all([opgg.analysis(meId, role, config.buildTier).catch(() => null), champPaths(meId, role)]);
    return withPaths(buildFromAnalysis(a, tierLabel(), role), paths);
  })().then((b) => {
    builds.set(key, b);
    return b;
  }, () => {
    builds.delete(key);
    return null;
  });
  builds.set(key, p);
  return p.then((b) => applyBuildOverride(b, meId, role));
}

// Apply the user's manually selected build core over the fetched build (non-destructively).
function applyBuildOverride(b, meId, role) {
  if (!b || !selectedBuildCore) return b;
  if (selectedBuildCore.champId !== meId) return b;
  const selRole = cleanRole(selectedBuildCore.role);
  const curRole = cleanRole(role);
  if (selRole && curRole && selRole !== curRole) return b;
  if (!selectedBuildCore.core || selectedBuildCore.core.length < 2) return b;
  return { ...b, core: selectedBuildCore.core, paths: null }; // your chosen build, not the path-following
}

ipcMain.handle('build:select', async (_e, champKey, role, core, label) => {
  if (!champKey || !core) { selectedBuildCore = null; return null; }
  const ctx = await getAdvisorCtx().catch(() => null);
  const champId = ctx ? idOfKey(ctx, champKey) : null;
  if (!champId) { selectedBuildCore = null; return null; }
  selectedBuildCore = { champId, role: cleanRole(role), core, label };
  return true;
});

ipcMain.handle('build:selected', () => selectedBuildCore ? { label: selectedBuildCore.label } : null);

// Your role when the game doesn't say (Practice Tool, some modes): where the champion is played most.
const mainRoles = new Map();
async function mainRoleOf(champId) {
  if (mainRoles.has(champId)) return mainRoles.get(champId);
  const ctx = await getAdvisorCtx();
  const c = ctx.champs[champId];
  if (!c) return '';
  if (queries.has && queries.mainRole(c.key)) return queries.mainRole(c.key);
  const pos = await championPositions();
  const roles = (pos[c.key] || []).length ? pos[c.key] : ROLE_NAMES;
  let best = '';
  let most = -1;
  for (const r of roles) {
    const lane = await opgg.laneMeta(r).catch(() => ({}));
    const play = lane[c.name]?.play || 0;
    if (play > most) { most = play; best = r; }
  }
  mainRoles.set(champId, best);
  return best;
}
// The build for this game if it's ready; otherwise starts fetching it and updates the advice when it lands.
function buildNow(who) {
  const role = who.role || mainRoles.get(who.me);
  if (!role) {
    mainRoleOf(who.me).then(() => live.game && onGameData(live.game)).catch(() => {});
    return null;
  }
  const key = `${who.me}|${role}|${who.opp || ''}|${config.buildTier}`;
  const b = builds.get(key);
  if (b && !(b instanceof Promise)) return applyBuildOverride(b, who.me, role);
  if (!b) opggBuild(who.me, role, who.opp).then((x) => x && live.game && onGameData(live.game));
  return null;
}
// OP.GG rune pages: the one that wins in this matchup, and the most popular overall.
async function opggRunes(champKey, role, oppKey) {
  const ctx = await getAdvisorCtx();
  const me = idOfKey(ctx, champKey);
  const opp = oppKey ? idOfKey(ctx, oppKey) : null;
  if (!me) return [];
  const pages = [];
  // chosen: fit.js chooseRunes result (the page that wins most and fits the core and champion).
  const add = (chosen, label, kind, vs = '') => {
    const pg = chosen && chosen.page;
    if (!pg || pg.perkIds.length < 9) return;
    if (pages.some((p) => p.perkIds.join() === pg.perkIds.join())) return;
    pages.push({ ...pg, position: role, source: label, kind, vs, fit: chosen.fit, popularKeystone: chosen.popular ? chosen.popular.keystoneName : '', switched: chosen.switchedFromPopular, group: chosen.group });
  };
  if (opp) {
    const md = await matchupData(me, opp, role);
    const oppName = ctx.champs[opp].name;
    add(await planRunes(ctx, me, md), md && md.source === 'overall' ? `${tierLabel()} players (few games vs ${oppName})` : `Matchup vs ${oppName}`, 'matchup', oppName);
  }
  const a = await opgg.analysis(me, role, config.buildTier).catch(() => null);
  if (a) add(await planRunes(ctx, me, { d: a, b: buildFromAnalysis(a, tierLabel(), role), source: 'overall' }), `${tierLabel()} players`, 'meta');
  return pages;
}

// What the explanations need to know about an opponent: kit, damage type, ultimate, burst, tankiness.
async function oppFacts(ctx, oppId) {
  if (!oppId || !ctx.champs[oppId]) return null;
  const c = ctx.champs[oppId];
  const detail = await dd.champion(oppId).catch(() => null);
  if (detail && !ctx.kits[oppId]) ctx.kits[oppId] = analyzeKit(detail, c);
  const kit = ctx.kits[oppId] || null;
  const prof = champProfile(c, kit);
  return { name: c.name, kit, type: damageTypeOf(c, kit), ult: detail?.spells?.[3]?.name || '', burst: ['Assassin', 'Mage'].includes(c.tags[0]) || (c.tags.includes('Assassin')), tanky: prof.tanky };
}
// The top rune pages players use in a matchup, with how each one wins.
function runeOptions(d) {
  return list(d?.runes).slice(0, 3).map((r) => ({ keystone: r.primary_rune_names?.[0] || '', primary: r.primary_page_name, secondary: r.secondary_page_name, games: r.play || 0, winRate: r.play ? r.win / r.play : null, pick: r.pick_rate || 0, perkIds: [...(r.primary_rune_ids || []), ...(r.secondary_rune_ids || []), ...(r.stat_mod_ids || [])] }));
}

// Champion select and champion pages.
ipcMain.handle('meta:tiers', () => ({ tiers: TIERS, tier: config.buildTier }));
ipcMain.handle('meta:setTier', (_e, tier) => {
  if (TIERS[tier]) {
    config.buildTier = tier;
    saveConfig();
    skillPlans.clear();
  }
  return config.buildTier;
});
// Every champion's win rate and tier in a lane, keyed by champion key.
ipcMain.handle('meta:lane', async (_e, role) => {
  role = cleanRole(role);
  if (!role) return {};
  const [lane, ctx] = await Promise.all([opgg.laneMeta(role).catch(() => ({})), getAdvisorCtx()]);
  const byName = new Map(Object.values(ctx.champs).map((c) => [c.name.toLowerCase(), c.key]));
  const out = {};
  for (const [name, v] of Object.entries(lane)) {
    const key = byName.get(name.toLowerCase());
    if (key) out[key] = v;
  }
  return out;
});
// One lane matchup from your side: head-to-head win rate, who has lane advantage, a tip, and the
// build, runes and starting items that win it.
ipcMain.handle('meta:matchup', async (_e, champKey, oppKey, role) => {
  role = cleanRole(role);
  const ctx = await getAdvisorCtx();
  const me = idOfKey(ctx, champKey);
  const opp = idOfKey(ctx, oppKey);
  if (!me || !opp || !role) return null;
  const [g, theirs, aDiamond, aMaster] = await Promise.all([
    opgg.guide(me, opp, role).catch(() => null),
    opgg.guide(opp, me, role).catch(() => null),
    opgg.analysis(me, role, 'diamond_plus').catch(() => null),
    opgg.analysis(me, role, 'master_plus').catch(() => null),
  ]);
  if (!g) return null;
  // Items from the same data as the runes card and the counter plan (matchupData): the matchup's
  // own builds, or the champion's overall ones when the matchup's core has too few games.
  const md = await matchupData(me, opp, role);
  const b0 = buildFromGuide(g, 'Emerald+', role);
  const coreSource = md ? md.source : 'matchup';
  const b = coreSource === 'overall' ? { ...b0, core: md.b.core, coreGames: md.b.coreGames, coreWin: md.b.coreWin, corePick: md.b.corePick, boots: md.b.boots, slots: md.b.slots, starter: md.b.starter, pet: md.b.pet, pets: md.b.pets, winCore: null } : b0;
  const bDiamond = aDiamond ? buildFromAnalysis(aDiamond, 'Diamond+', role) : null;
  const bMaster = aMaster ? buildFromAnalysis(aMaster, 'Master+', role) : null;
  const altBuilds = [];
  // No 'Highest win rate build': in a matchup, a core with a better record than the most played
  // one turns up as often as pure chance would make it (105 vs 95 expected, 1,291 matchups, 16.24).
  if (bDiamond && coreDiffers(bDiamond.core, b.core)) altBuilds.push({ label: 'Diamond+ Build', source: 'tier', core: bDiamond.core.slice(0, 3), coreWin: bDiamond.coreWin, coreGames: bDiamond.coreGames });
  if (bMaster && coreDiffers(bMaster.core, b.core) && (!altBuilds.length || coreDiffers(bMaster.core, altBuilds[0].core))) altBuilds.push({ label: 'Master+ Build', source: 'tier', core: bMaster.core.slice(0, 3), coreWin: bMaster.coreWin, coreGames: bMaster.coreGames });
  const poolItemsMap = Object.fromEntries(ctx.pool.map((p) => [String(p.id), p]));
  for (const c of resolveOffMeta(me, poolItemsMap)) {
    const dup = [b.core, ...altBuilds.map((a) => a.core)].some((ex) => ex.length >= 2 && ex[0] === c.core[0] && ex[1] === c.core[1]);
    if (!dup) altBuilds.push(c);
  }
  const d = g.data;
  const adv = d.lane_advantage_champion ? Object.values(ctx.champs).find((c) => c.name.toLowerCase() === String(d.lane_advantage_champion).toLowerCase()) : null;
  return {
    games: b.games,
    winRate: b.winRate,
    coreSource,
    laneAdvantage: adv ? adv.key : null,
    playStyle: d.recommended_play_style || '',
    tip: d.opponent_champion_tip || '',
    core: b.core,
    coreWin: b.coreWin,
    coreGames: b.coreGames,
    corePick: b.corePick || 0,
    boots: b.boots.slice(0, 2).map((x) => x.id),
    bootsData: b.boots.slice(0, 3).map((x) => ({ id: x.id, win: x.win, games: x.games || 0 })),
    starter: b.starter ? b.starter.ids : [],
    starterWin: b.starter && b.starter.play ? b.starter.win / b.starter.play : null,
    starterGames: b.starter ? b.starter.play || 0 : 0,
    pet: b.pet,
    pets: b.pets,
    spells: first(d.summoner_spells)?.ids || [],
    spellWin: first(d.summoner_spells)?.play ? first(d.summoner_spells).win / first(d.summoner_spells).play : null,
    skills: b.skills,
    skillOptions: list(d.skills).slice(0, 3).map((s) => ({ order: (s.order || []).join(''), games: s.play, winRate: s.play ? s.win / s.play : 0, pickRate: s.pick_rate || 0 })),
    scaling: scalingOf(d.game_lengths, theirs?.data?.game_lengths, ctx.champs[opp].name),
    later: [4, 5, 6].map((s) => (b.slots[s] || []).slice(0, 4).map((x) => ({ id: x.id, win: x.win, games: x.games || 0 }))),
    why: explainBuild(b, ctx.items, await oppFacts(ctx, opp)),
    runeOptions: runeOptions(d),
    spellNames: first(d.summoner_spells)?.ids_names || [],
    spellPick: first(d.summoner_spells)?.pick_rate || 0,
    altBuilds,
  };
});
// Who is stronger early, mid and late: both champions' win rates by game length this patch, side
// by side. OP.GG's game-length rates are each champion's overall ones (the same whoever they face),
// so this says when each champion is strong, not who wins this particular matchup.
// Phases: early = games under 25 minutes, mid = 25-30, late = 35-40+.
// Returns { early, mid, late } (your rate minus theirs), phases [{ phase, mine, theirs, diff, who }]
// and a sentence that never contradicts the phases.
const SCALE_EVEN = 0.01;
function scalingOf(mine, theirs, oppName) {
  const at = (rows, len) => (rows || []).find((r) => r.game_length === len)?.rate;
  const avg = (rows, lens) => {
    const xs = lens.map((l) => at(rows, l)).filter((x) => x != null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const LENS = { early: [0], mid: [25, 30], late: [35, 40] };
  const phases = Object.entries(LENS).map(([phase, lens]) => {
    const m = avg(mine, lens);
    const t = avg(theirs, lens);
    if (m == null || t == null) return null;
    const diff = m - t;
    return { phase, mine: m, theirs: t, diff, who: diff > SCALE_EVEN ? 'you' : diff < -SCALE_EVEN ? 'them' : 'even' };
  });
  if (phases.some((p) => !p)) return null;
  const [early, mid, late] = phases;
  const whos = phases.map((p) => p.who);
  let text;
  if (whos.every((w) => w === 'them')) {
    text = `${oppName} wins more games than you at every game length this patch.${late.diff - early.diff >= 0.02 ? ' The gap shrinks the longer the game goes.' : ''}`;
  } else if (whos.every((w) => w === 'you')) {
    text = `You win more games than ${oppName} at every game length this patch.${early.diff - late.diff >= 0.02 ? ' Your edge is biggest early: press it.' : ''}`;
  } else if (late.who === 'you' && early.who !== 'you') {
    text = `You out-scale ${oppName}: ${early.who === 'them' ? `${oppName} is stronger early, ` : ''}you win more of the games that go past 35 minutes. Play safe early.`;
  } else if (late.who === 'them' && early.who !== 'them') {
    text = `${oppName} out-scales you: ${early.who === 'you' ? 'you are stronger early, ' : ''}${oppName} wins more of the games that go past 35 minutes. Press your lead and end early.`;
  } else if (whos.every((w) => w === 'even')) {
    text = `Even scaling: you and ${oppName} win about as often at every game length.`;
  } else {
    const strong = phases.filter((p) => p.who === 'you').map((p) => p.phase);
    const weak = phases.filter((p) => p.who === 'them').map((p) => p.phase);
    text = [strong.length ? `You're stronger ${strong.join(' and ')} game` : '', weak.length ? `${oppName} is stronger ${weak.join(' and ')} game` : ''].filter(Boolean).join('; ') + '.';
  }
  return { early: early.diff, mid: mid.diff, late: late.diff, phases, text };
}

// Duo partners: the champions that win most with yours in the paired role.
const PARTNER = { top: 'jungle', jungle: 'middle', middle: 'jungle', bottom: 'utility', utility: 'bottom' };
ipcMain.handle('meta:synergy', async (_e, champKey, role, allyRole) => {
  role = cleanRole(role);
  const ally = cleanRole(allyRole) || PARTNER[role];
  const ctx = await getAdvisorCtx();
  const me = idOfKey(ctx, champKey);
  if (!me || !role || !ally) return { role: ally, list: [] };
  const [list, allyLane] = await Promise.all([opgg.synergy(me, role, ally).catch(() => []), opgg.laneMeta(ally).catch(() => ({}))]);
  // Each partner's estimated win rate with you: the partner's own strength in its role, plus as much of
  // the pair's record beyond both champions' strength as its games can be trusted (SYNERGY_TRUST).
  const byName = new Map(Object.values(ctx.champs).map((c) => [c.key, c.name]));
  const rows = list.filter((x) => x.games >= 100);
  const tot = rows.reduce((a, r) => [a[0] + r.games, a[1] + r.winRate * r.games], [0, 0]);
  const mine = tot[0] ? tot[1] / tot[0] : 0.5; // your champion's record with any partner here
  const k = SYNERGY_TRUST[[role, ally].sort().join('|')] || Infinity;
  const avgPartner = Object.values(allyLane).reduce((a, v) => [a[0] + (v.play || 0), a[1] + (v.winRate || 0.5) * (v.play || 0)], [0, 0]);
  const laneMean = avgPartner[0] ? avgPartner[1] / avgPartner[0] : 0.5;
  return {
    role: ally,
    trusted: Number.isFinite(k),
    list: rows.map((x) => {
      const base = allyLane[byName.get(x.championId)]?.winRate ?? laneMean;
      const expected = mine + (base - laneMean);
      const w = Number.isFinite(k) ? x.games / (x.games + k) : 0;
      return { ...x, expected, estimate: expected + w * (x.winRate - expected), synergy: w * (x.winRate - expected) };
    }),
  };
});
// How far to trust one pair of teammates' own games, by roles: the pair's result beyond both champions'
// strength counts for games / (games + K). Measured on patch 16.24 over every pair with 100+ games: real
// synergy is about 1.3 points for bot + support, 0.8 for jungle + mid, 0.7 for top + mid, and not
// measurable (no more than chance) for the other seven role pairs, so there only strength counts.
const SYNERGY_TRUST = { 'bottom|utility': 1544, 'jungle|middle': 3759, 'middle|top': 5790 };

// The matchup build as an item set in the in-game shop: start, core in order, boots, then the
// options players win with for items 4 to 6.
ipcMain.handle('items:import', safe(async (_e, champKey, role, oppKey) => {
  role = cleanRole(role);
  const ctx = await getAdvisorCtx();
  const me = idOfKey(ctx, champKey);
  const opp = oppKey ? idOfKey(ctx, oppKey) : null;
  if (!me || !role) throw new Error('Pick a champion and role first');
  const b = await opggBuild(me, role, opp);
  if (!b || !b.core.length) throw new Error('No build data for this champion and role yet');
  const pct = (x) => (x == null ? '' : ` ${Math.round(x * 100)}%`);
  const vs = opp ? ` vs ${ctx.champs[opp].name}` : '';
  const pickOpts = (s) => (b.slots[s] || []).filter((x) => x.games >= 30 && x.pick >= 0.04 && !b.core.includes(x.id)).slice(0, 4).map((x) => x.id);
  const blocks = [
    { type: `Start${b.pet ? ` (${ctx.items[b.pet]?.name || 'jungle pet'})` : ''}${b.starter && b.starter.play ? pct(b.starter.win / b.starter.play) + ' win' : ''}`, items: b.starter ? b.starter.ids : [] },
    { type: `Core${vs}${b.coreWin ? pct(b.coreWin) + ' win' : ''}`, items: b.core },
    { type: 'Boots', items: b.boots.filter((x) => x.pick >= 0.05).slice(0, 2).map((x) => x.id) },
    { type: 'Item 4 options', items: pickOpts(4) },
    { type: 'Item 5 options', items: pickOpts(5) },
    { type: 'Item 6 options', items: pickOpts(6) },
    { type: 'Wards and potions', items: [2055, 2003] },
  ];
  await lcu.importItemSet(champKey, `DraftWise: ${ctx.champs[me].name}${vs}`, blocks);
  return { title: `${ctx.champs[me].name}${vs}` };
}));

// Best picks into a lane opponent: the opponent's results against every champion in the lane,
// turned around, and measured against what both champions' usual win rates predict.
ipcMain.handle('meta:counters', async (_e, oppKey, role, withKey) => {
  role = cleanRole(role);
  const ctx = await getAdvisorCtx();
  const opp = idOfKey(ctx, oppKey);
  if (!opp || !role) return [];
  const laneRaw = await opgg.laneMeta(role).catch(() => ({}));
  const baseByName = Object.fromEntries(Object.entries(laneRaw).map(([n, v]) => [n.toLowerCase(), v.winRate]));
  let other = withKey ? idOfKey(ctx, withKey) : null;
  if (!other || other === opp) {
    const top = Object.keys(laneRaw).map((n) => Object.values(ctx.champs).find((c) => c.name === n)).find((c) => c && c.id !== opp);
    other = top ? top.id : null;
  }
  if (!other) return [];
  const g = await opgg.guide(opp, other, role).catch(() => null);
  const rows = g?.data?.counters || [];
  const oppTotal = rows.reduce((a, r) => [a[0] + r.play, a[1] + r.win], [0, 0]);
  const oppBase = oppTotal[0] ? oppTotal[1] / oppTotal[0] : baseByName[ctx.champs[opp].name.toLowerCase()] || 0.5;
  return rows.filter((r) => r.play >= 100).map((r) => counterRow(r, baseByName, oppBase, role)).sort(byCounterStrength);
});

// How far to trust one matchup's own games, per role: the matchup's result counts for
// games / (games + K) and the rest comes from both champions' overall strength this patch.
// K = 0.25 / (real matchup effect)². Measured on patch 16.24 over every matchup with 100+ games
// (10,531 pairs): beyond champion strength, the matchup itself moves the real win rate by about
// 2.2 points top, 1.9 mid and bot, 1.5 support and 1.2 jungle, while chance alone spreads a
// typical sample (about 270 games) by about 3 points. A raw matchup win rate is mostly luck, and
// in the jungle the opponent barely matters.
const MATCHUP_TRUST = { top: 530, jungle: 1730, middle: 680, bottom: 730, utility: 1160 };

// One row of the opponent's results (OP.GG counts the opponent's wins), turned around to the pick's
// side. smoothed: the best estimate of the pick's real win rate against the opponent: what both
// champions' strength predicts (expected), moved toward the matchup's own result by how much its
// games can be trusted. Picks are ranked by it. A counter must win in its games (winRate) and be
// expected to win (smoothed). delta: the estimated matchup effect beyond champion strength.
function counterRow(r, baseByName, oppBase, role) {
  const winRate = 1 - r.win / r.play;
  const base = baseByName[String(r.champion_name).toLowerCase()] ?? 0.5;
  const expected = base - oppBase + 0.5;
  const k = MATCHUP_TRUST[role] || 800;
  const smoothed = expected + (r.play / (r.play + k)) * (winRate - expected);
  return { championId: r.champion_id, games: r.play, winRate, smoothed, expected, delta: smoothed - expected, margin: 1.96 * Math.sqrt((winRate * (1 - winRate)) / r.play), wins: winRate >= 0.5 && smoothed >= 0.5 };
}
const byCounterStrength = (a, b) => b.smoothed - a.smoothed || b.games - a.games;

// The full plan for playing a pick into a lane opponent: the rune page that wins and fits, summoner
// spells, start, core, boots and later items, skill order, and item answers to the opponent. Runes
// and items come from the same data (matchupData), and the page is checked against the core and
// the champion (fit.js). Every number comes with the games behind it.
async function counterPlan(ctx, pickId, oppId, role) {
  const md = await matchupData(pickId, oppId, role);
  if (!md || !md.b) return null;
  const b = md.b;
  const pick = ctx.champs[pickId];
  const opp = ctx.champs[oppId];
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const n = (x) => Number(x || 0).toLocaleString('en-US');
  const names = (ids) => ids.map((id) => ctx.items[id]?.name).filter(Boolean);
  const where = md.source === 'matchup' ? `against ${opp.name}` : `on ${pick.name} this patch (few games against ${opp.name})`;

  const ch = await planRunes(ctx, pickId, md);
  let runes = null;
  if (ch) {
    // Rune pages are described by how many players run them, not by their own win rates: inside
    // one champion's games those differ no more than chance would make them (fit.js chooseRunes).
    const why = [];
    if (ch.group.games) why.push(`The page ${Math.round(ch.group.pick * 100)}% of players run ${where} (${n(ch.group.games)} games), from the same games as the items below, so runes and items go together.`);
    if (ch.switchedFromPopular && ch.popular && ch.popularFit && !ch.popularFit.ok) why.push(`The most played page (${ch.popular.keystoneName}) was passed over: ${ch.popularFit.problems[0]}.`);
    const core = names(b.core);
    if (ch.fit.ok && core.length) why.push(`${ch.page.keystoneName} (${ch.page.primaryName} + ${ch.page.secondaryName}) with ${core.join(', ')}.`);
    runes = { page: ch.page, fit: ch.fit, group: ch.group, why, alternatives: ch.alternatives.map((a) => ({ keystone: a.keystoneName, games: a.games, pick: a.pick })) };
  }
  const opt = (x) => ({ id: x.id, games: x.games || 0, winRate: x.games ? x.win : null, pick: x.pick || 0 });
  const later = [];
  for (const s of [4, 5, 6]) {
    for (const x of (b.slots[s] || []).filter((x) => x.games >= 30 && ctx.items[x.id] && !b.core.includes(x.id))) {
      if (!later.some((l) => l.id === x.id)) later.push({ ...opt(x), slot: s });
    }
  }
  const order = b.skills && b.skills.order ? b.skills.order.replace(/[^QWER]/g, '') : '';
  const sp = b.spells && b.spells.ids ? b.spells : null;
  const explain = explainBuild(b, ctx.items, await oppFacts(ctx, oppId));
  return {
    source: md.source,
    games: b.games || 0,
    winRate: b.winRate,
    runes,
    spells: sp ? { ids: sp.ids, games: sp.play || 0, winRate: sp.play ? sp.win / sp.play : null } : null,
    starter: b.starter ? { ids: b.starter.ids, games: b.starter.play || 0, winRate: b.starter.play && !b.starter.addedSupportItem ? b.starter.win / b.starter.play : null, supportItemAdded: !!b.starter.addedSupportItem } : null,
    core: { ids: b.core, games: b.coreGames || 0, winRate: b.coreWin, pick: b.corePick || 0 },
    winCore: null, // a better-record core is noise in matchup samples (see meta:matchup)
    paths: (b.paths || []).slice(0, 3).filter((x, i) => i === 0 || x.share >= 0.08).map((x) => ({ ids: x.core, games: x.games, winRate: x.win, share: x.share })),
    boots: (b.boots || []).filter((x) => ctx.items[x.id]).slice(0, 2).map(opt),
    later: later.sort((x, y) => y.pick - x.pick).slice(0, 4),
    answers: (explain && explain.situational ? explain.situational : []).slice(0, 3).map((r) => ({ id: r.id, why: r.why, data: r.data || '' })),
    itemWhy: Object.fromEntries((explain ? [...explain.core, ...explain.start] : []).map((r) => [r.id, r.why])),
    bootsAlt: explain && explain.bootsAlt ? { id: explain.bootsAlt.id, why: explain.bootsAlt.why } : null,
    skills: order ? { maxOrder: maxOrderFrom(order.split('')), first: order.slice(0, 3).split(''), games: b.skills.games || 0, winRate: b.skills.winRate } : null,
  };
}

// Why a pick counters a lane opponent, in plain sentences. Every line comes from something
// checkable: the head-to-head record, who OP.GG gives the lane to, both champions' win rates by
// game length, and what each kit does (read from the ability texts). Nothing here is invented:
// when a fact isn't known, its line is left out.
const whyCache = new Map();
ipcMain.handle('meta:counterWhy', (_e, pickKey, oppKey, role, delta) => counterWhy(pickKey, oppKey, role, delta));
async function counterWhy(pickKey, oppKey, role, delta) {
  role = cleanRole(role);
  const ctx = await getAdvisorCtx();
  const pickId = idOfKey(ctx, cleanId(pickKey));
  const oppId = idOfKey(ctx, cleanId(oppKey));
  if (!pickId || !oppId || !role || pickId === oppId) return null;
  const key = `${pickId}|${oppId}|${role}`;
  if (whyCache.has(key)) return whyCache.get(key);
  const p = (async () => {
    const [g, theirs, pickFacts, oppF] = await Promise.all([
      opgg.guide(pickId, oppId, role).catch(() => null),
      opgg.guide(oppId, pickId, role).catch(() => null),
      oppFacts(ctx, pickId),
      oppFacts(ctx, oppId),
    ]);
    const pick = ctx.champs[pickId];
    const opp = ctx.champs[oppId];
    const d = g?.data || {};
    const row = (d.counters || []).find((c) => c.champion_id === opp.key || String(c.champion_name).toLowerCase() === opp.name.toLowerCase());
    const games = row ? row.play : 0;
    const winRate = row && row.play ? row.win / row.play : null;
    const edge = Number.isFinite(Number(delta)) ? Number(delta) : null;
    const pct = (x) => `${(x * 100).toFixed(1)}%`;
    const why = []; // what makes the pick work
    const watch = []; // what can still go wrong
    const how = []; // how to play it

    if (winRate != null && games >= 100) {
      if (winRate >= 0.5) {
        const more = edge != null && edge >= 0.005 ? ` Once luck is taken out, the matchup itself is worth about ${(edge * 100).toFixed(1)} points on top of what the two champions' strength predicts.` : edge != null ? ` Most of that comes from ${pick.name} being strong this patch rather than from this matchup.` : '';
        why.push({ kind: 'record', text: `${pick.name} wins ${pct(winRate)} of ${games.toLocaleString('en-US')} Emerald+ lane games against ${opp.name}.${more}` });
      } else {
        watch.unshift({ kind: 'record', text: `${pick.name} wins only ${pct(winRate)} of ${games.toLocaleString('en-US')} Emerald+ lane games against ${opp.name}, so it is not a counter: ${opp.name} wins this matchup more often.` });
      }
    }
    const adv = String(d.lane_advantage_champion || '').toLowerCase();
    if (adv === pick.name.toLowerCase()) why.push({ kind: 'lane', text: `${pick.name} has the lane advantage${d.recommended_play_style ? `. The recommended way to play it: ${d.recommended_play_style}.` : '.'}` });
    else if (adv === opp.name.toLowerCase()) watch.push({ kind: 'lane', text: `${opp.name} is stronger in the lane itself${winRate != null && winRate >= 0.5 ? `, so ${pick.name}'s win rate here comes from the rest of the game` : ''}${d.recommended_play_style ? `. The recommended way to play the lane: ${d.recommended_play_style}.` : '.'}` });
    const sc = scalingOf(d.game_lengths, theirs?.data?.game_lengths, opp.name);
    if (sc) {
      const [e, , l] = sc.phases;
      if (l.who === 'you' && e.who !== 'you') why.push({ kind: 'scaling', text: `${pick.name} out-scales ${opp.name}: it wins more of the games that go past 35 minutes this patch.` });
      else if (l.who === 'them' && e.who !== 'them') how.push({ kind: 'scaling', text: `${opp.name} out-scales ${pick.name}: use the early lead and close the game before 35 minutes.` });
    }

    // What the two kits do to each other.
    const k = pickFacts?.kit;
    const o = oppF?.kit;
    const names = (xs, n = 2) => [...new Set(xs)].slice(0, n).join(' and ');
    // Abilities named as crowd control must say so in plain terms about an enemy; the looser
    // reading used for counting would also catch things like "pulls back her orb".
    const SURE_CC = /\b(stun\w*|root\w*|snar\w*|immobiliz(?:es?|ing)|knock\w* (?!SELF\b)(?:\w+ ){0,3}(?:up|back|aside|airborne|away|into the air)|airborne|binds?|grabs?|drags?|dragging|suppress\w*|charm\w*|taunt\w*|fear\w*|terrif\w*|asleep|drowsy|polymorph\w*|pull\w* (?:\w+ ){0,3}(?:enem\w*|targets?|champions?|them))\b/i;
    const sureCc = async (id, list) => {
      const detail = await dd.champion(id).catch(() => null);
      if (!detail) return [];
      // The champion's own name becomes SELF, so "knocks Caitlyn back" isn't read as crowd control.
      // Passives are left out: they often only mention crowd control ("charges when he stuns...").
      const text = new Map(detail.spells.map((a) => [a.name, String(a.desc || '').split(detail.name).join('SELF')]));
      return list.filter((n) => SURE_CC.test(text.get(n) || ''));
    };
    const pickCc = k ? await sureCc(pickId, k.hardCc) : [];
    const oppCc = o ? await sureCc(oppId, o.hardCc) : [];
    if (k && o) {
      if (role !== 'jungle' && k.ranged && !o.ranged) why.push({ kind: 'kit', text: `Range: ${pick.name} is ranged and ${opp.name} is melee, so every minion ${opp.name} walks up to costs them health.` });
      if (role !== 'jungle' && !k.ranged && o.ranged) watch.push({ kind: 'kit', text: `${opp.name} outranges you. Expect poke before you can reach them: start with sustain and fight when their key ability is down.` });
      const slippery = opp.tags.includes('Assassin') || o.stealth.length > 0;
      if (pickCc.length && slippery) why.push({ kind: 'kit', text: `${names(pickCc)} can stop ${opp.name} mid all-in. Hold ${pickCc.length > 1 ? 'one' : 'it'} for the moment they jump on you.` });
      if (k.shields.length && oppF.burst) why.push({ kind: 'kit', text: `${names(k.shields, 1)} absorbs part of ${opp.name}'s burst.` });
      if (k.heals.length && o.ranged && !k.ranged) why.push({ kind: 'kit', text: `${names(k.heals, 1)} heals back the poke ${opp.name} relies on.` });
      if (k.dmg.true > 0 && oppF.tanky) why.push({ kind: 'kit', text: `Part of ${pick.name}'s damage is true damage, which ignores the armor and magic resist ${opp.name} builds.` });
      if (pickFacts.tanky && oppF.type !== 'mixed') why.push({ kind: 'kit', text: `${opp.name} deals mostly ${oppF.type} damage, so ${pick.name} can build ${oppF.type === 'physical' ? 'armor' : 'magic resist'} early and take much less of it.` });
      if (o.heals.length) how.push({ kind: 'item', text: `${opp.name} heals (${names(o.heals, 1)}): plan an early anti-heal item.` });
      if (oppCc.length >= 2) watch.push({ kind: 'kit', text: `${opp.name} has ${oppCc.length} crowd-control abilities (${names(oppCc, 3)}). One mistake in position can cost the fight.` });
      if (o.stealth.length) how.push({ kind: 'item', text: `${opp.name} can go unseen (${names(o.stealth, 1)}): keep a Control Ward in lane.` });
    }
    const tip = String(d.opponent_champion_tip || '').trim();
    if (tip) how.unshift({ kind: 'tip', text: tip });
    const plan = await counterPlan(ctx, pickId, oppId, role).catch(() => null);
    return { plan, pick: pick.key, opp: opp.key, games, winRate, lane: adv === pick.name.toLowerCase() ? 'pick' : adv === opp.name.toLowerCase() ? 'opp' : null, playStyle: String(d.recommended_play_style || ''), why: why.slice(0, 4), how: how.slice(0, 3), watch: watch.slice(0, 2), ready: !!g };
  })().then((r) => {
    if (!r.ready) whyCache.delete(key); // OP.GG didn't answer: try again next time it's asked
    return r;
  }, (err) => {
    whyCache.delete(key);
    throw err;
  });
  whyCache.set(key, p);
  return p;
}

// Items that answer the enemy team as a whole, next to the core build. What their five champions
// do (healing, shields, damage type, crowd control, burst, tanks) is read from their kits; the
// items offered for each are ones players actually build on your champion, with how they do, so
// nothing is suggested that doesn't fit the champion. Core items that already answer a threat
// are marked instead of repeated.
ipcMain.handle('meta:teamCounters', async (_e, champKey, role, enemyKeys) => {
  role = cleanRole(role);
  const ctx = await getAdvisorCtx();
  const me = idOfKey(ctx, cleanId(champKey));
  const ids = [...new Set((Array.isArray(enemyKeys) ? enemyKeys : []).map((k) => idOfKey(ctx, cleanId(k))).filter(Boolean))].slice(0, 5);
  if (!me || !role || ids.length < 2) return { known: ids.length, needs: [] };
  const [facts, mine, a] = await Promise.all([
    Promise.all(ids.map((id) => oppFacts(ctx, id))),
    oppFacts(ctx, me),
    opgg.analysis(me, role, config.buildTier).catch(() => null),
  ]);
  const foes = facts.filter(Boolean).map((f, i) => ({ ...f, tags: ctx.champs[ids[i]].tags }));
  const b = buildFromAnalysis(a, tierLabel(), role);
  const prof = champProfile(ctx.champs[me], mine?.kit || null, buildDamage(b, ctx.items));
  // What players build on this champion, and how it does.
  const built = new Map();
  const seen = (o) => { if (o && o.id && (!built.has(o.id) || o.games > built.get(o.id).games)) built.set(o.id, { win: o.win, games: o.games || 0, pick: o.pick || 0 }); };
  if (b) {
    for (const slot of Object.values(b.slots)) slot.forEach(seen);
    b.boots.forEach(seen);
  }
  const core = new Set(b ? b.core : []);
  const n = foes.length;
  const names = (xs) => { const v = xs.map((f) => f.name); return v.length <= 1 ? v.join('') : `${v.slice(0, -1).join(', ')} and ${v[v.length - 1]}`; };
  const physical = foes.filter((f) => f.type === 'physical');
  const magic = foes.filter((f) => f.type === 'magic');
  const healers = foes.filter((f) => f.kit && f.kit.heals.length);
  const shielders = foes.filter((f) => f.kit && f.kit.shields.length);
  const ccCount = foes.reduce((sum, f) => sum + (f.kit ? f.kit.hardCc.length : 0), 0);
  const ccFoes = foes.filter((f) => f.kit && f.kit.hardCc.length >= 2);
  const assassins = foes.filter((f) => f.tags.includes('Assassin'));
  const tanks = foes.filter((f) => f.tanky);
  const marksmen = foes.filter((f) => f.tags.includes('Marksman'));
  const needs = [];
  const need = (weight, key, title, why, feats) => needs.push({ weight, key, title, why, feats });
  if (healers.length) need(healers.length >= 2 ? 3 : 2, 'heal', 'Cut their healing', `${names(healers)} heal${healers.length === 1 ? 's' : ''} (${healers.slice(0, 2).map((f) => f.kit.heals[0]).join(', ')}).`, ['gw']);
  if (assassins.length && prof.squishy) need(assassins.length >= 2 ? 3 : 2, 'burst', 'Survive their burst', `${names(assassins)} ${assassins.length === 1 ? 'is' : 'are'} built to dive one target and burst it down.`, ['stasis', 'spellshield', 'shield']);
  if (n >= 3 && physical.length / n >= 0.6) need(physical.length / n >= 0.8 ? 3 : 2, 'armor', 'Armor', `${physical.length} of their ${n} deal mostly physical damage (${names(physical)}).`, ['armor']);
  if (n >= 3 && magic.length / n >= 0.6) need(magic.length / n >= 0.8 ? 3 : 2, 'mr', 'Magic resist', `${magic.length} of their ${n} deal mostly magic damage (${names(magic)}).`, ['mr']);
  if (ccCount >= 5 && ccFoes.length) need(2, 'cc', 'Shorten their crowd control', `Heavy crowd control from ${names(ccFoes)}.`, ['tenacity', 'cleanse']);
  if (tanks.length >= 2) need(2, 'tanks', 'Get through their tanks', `${names(tanks)} will stack ${prof.ap ? 'magic resist' : 'armor'} and health.`, prof.ap ? ['mpen', 'maxhp'] : ['apen', 'maxhp']);
  if (shielders.length >= 2) need(1.5, 'shields', 'Break their shields', `${names(shielders)} shield themselves or their team.`, ['antishield']);
  if (marksmen.length && prof.tanky) need(1, 'crit', 'Blunt their marksman', `${names(marksmen)} deals damage with attacks and critical strikes.`, ['anticrit', 'antias']);

  const statFit = (it) => Object.entries(prof.weights || {}).reduce((sum, [k, w]) => sum + w * (it.feat[k] || 0), 0);
  const out = [];
  const shown = new Set();
  for (const nd of needs.sort((x, y) => y.weight - x.weight)) {
    const cands = ctx.pool.filter((it) => nd.feats.some((f) => it.feat[f] > 0));
    const withData = cands.filter((it) => built.has(it.id) && built.get(it.id).games >= 30).sort((x, y) => built.get(y.id).pick - built.get(x.id).pick || built.get(y.id).games - built.get(x.id).games);
    let picks = withData.slice(0, 2).map((it) => ({ id: it.id, ...built.get(it.id), inCore: core.has(it.id) }));
    const inCore = cands.filter((it) => core.has(it.id) && !picks.some((x) => x.id === it.id)).slice(0, 1).map((it) => ({ id: it.id, win: null, games: 0, pick: 0, inCore: true }));
    picks = [...inCore, ...picks].slice(0, 2);
    if (!picks.length) {
      // Nobody builds an answer on this champion often enough to have a record: offer the one whose
      // stats suit the champion best, and say that it's off the usual build.
      const fit = cands.filter((it) => !it.boots).map((it) => ({ it, fit: statFit(it) })).filter((x) => x.fit >= 0.6).sort((x, y) => y.fit - x.fit)[0];
      if (fit) picks = [{ id: fit.it.id, win: null, games: 0, pick: 0, rare: true, inCore: false }];
    }
    // One item can answer two threats (Zhonya's: burst and physical damage). Show it once and
    // note the second thing it covers.
    const fresh = picks.filter((x) => !shown.has(x.id));
    if (!fresh.length && picks.length) {
      const earlier = out.find((o) => o.items.some((x) => x.id === picks[0].id));
      if (earlier) earlier.also.push(`${nd.title.toLowerCase()}: ${nd.why}`);
      continue;
    }
    fresh.forEach((x) => shown.add(x.id));
    if (fresh.length) out.push({ key: nd.key, title: nd.title, why: nd.why, items: fresh, also: [] });
    if (out.length >= 4) break;
  }
  return { known: n, needs: out, source: b ? b.source : '' };
});

// ---- Before your lane opponent is picked ----
// The likely field (the champions most played in your lane, minus anyone picked or banned), the
// picks that do best against that whole field, and the answer to each of the most likely opponents.
async function countersInto(ctx, oppId, role) {
  const laneRaw = await opgg.laneMeta(role).catch(() => ({}));
  const baseByName = Object.fromEntries(Object.entries(laneRaw).map(([n, v]) => [n.toLowerCase(), v.winRate]));
  const other = Object.keys(laneRaw).map((n) => Object.values(ctx.champs).find((c) => c.name === n)).find((c) => c && c.id !== oppId);
  if (!other) return [];
  const g = await opgg.guide(oppId, other.id, role).catch(() => null);
  const rows = g?.data?.counters || [];
  const oppTotal = rows.reduce((a, r) => [a[0] + r.play, a[1] + r.win], [0, 0]);
  const oppBase = oppTotal[0] ? oppTotal[1] / oppTotal[0] : 0.5;
  return rows.filter((r) => r.play >= 100).map((r) => counterRow(r, baseByName, oppBase, role)).sort(byCounterStrength);
}
const blindCache = new Map();
ipcMain.handle('meta:blind', async (_e, role, exclude, pool) => {
  role = cleanRole(role);
  if (!role) return null;
  const ex = new Set((Array.isArray(exclude) ? exclude : []).map(Number));
  const poolKeys = (Array.isArray(pool) ? pool : []).map(Number).filter((k) => !ex.has(k));
  const key = `${role}|${[...ex].sort().join(',')}|${poolKeys.join(',')}|${config.buildTier}`;
  if (blindCache.has(key)) return blindCache.get(key);
  const p = (async () => {
    const ctx = await getAdvisorCtx();
    const byName = new Map(Object.values(ctx.champs).map((c) => [c.name.toLowerCase(), c]));
    const lane = await opgg.laneMeta(role).catch(() => ({}));
    const entries = Object.entries(lane).map(([n, v]) => ({ c: byName.get(n.toLowerCase()), v })).filter((x) => x.c && !x.v.rip);
    // The field: most played first, as chances of facing each.
    const field = entries.filter((x) => !ex.has(x.c.key)).sort((a, b) => b.v.pickRate - a.v.pickRate).slice(0, 8);
    const total = field.reduce((n, x) => n + x.v.pickRate, 0) || 1;
    const fieldOut = field.map((x) => ({ championId: x.c.key, chance: x.v.pickRate / total, pickRate: x.v.pickRate, winRate: x.v.winRate }));
    // Candidates: the strongest picks this patch plus your pool.
    const strong = entries.filter((x) => x.v.tier <= 2 && !ex.has(x.c.key)).sort((a, b) => a.v.tier - b.v.tier || b.v.winRate - a.v.winRate).slice(0, 10).map((x) => x.c.key);
    const cands = [...new Set([...strong, ...poolKeys])].slice(0, 14);
    const picks = (await Promise.all(cands.map(async (k) => {
      const id = idOfKey(ctx, k);
      if (!id) return null;
      const vs = field.find((x) => x.c.id !== id);
      if (!vs) return null;
      const g = await opgg.guide(id, vs.c.id, role).catch(() => null);
      const rows = g?.data?.counters || [];
      const base = lane[ctx.champs[id].name]?.winRate ?? 0.5;
      let wr = 0;
      let weight = 0;
      let worst = null;
      const vsField = [];
      for (const f of fieldOut) {
        if (f.championId === k) continue;
        const r = rows.find((x) => x.champion_id === f.championId);
        const w = r && r.play >= 50 ? (r.win + 25 * base) / (r.play + 25) : base;
        vsField.push({ championId: f.championId, chance: f.chance, winRate: w, games: r && r.play >= 50 ? r.play : 0 });
        wr += w * f.chance;
        weight += f.chance;
        if (r && r.play >= 50 && f.chance >= 0.06 && (!worst || w < worst.winRate)) worst = { championId: f.championId, winRate: w };
      }
      return weight ? { championId: k, fieldWinRate: wr / weight, worst, base, vs: vsField, pool: poolKeys.includes(k) } : null;
    }))).filter(Boolean).sort((a, b) => b.fieldWinRate - a.fieldWinRate);
    // Be ready for the three most likely opponents.
    const prep = (await Promise.all(field.slice(0, 3).map(async (f) => {
      const list = await countersInto(ctx, f.c.id, role).catch(() => []);
      // A real answer wins the matchup outright (50%+); the list is already ranked by win rate.
      const best = list.find((c) => !ex.has(c.championId) && c.championId !== f.c.key && c.wins);
      const yours = list.find((c) => poolKeys.includes(c.championId) && c.wins);
      return { opponent: f.c.key, best: best || null, yours: yours && yours !== best ? yours : null };
    }))).filter((x) => x.best);
    return { field: fieldOut, picks, prep };
  })().catch((err) => {
    blindCache.delete(key);
    throw err;
  });
  blindCache.set(key, p);
  return p;
});
// A champion's build, runes, skill order and best/worst matchups in a role.
ipcMain.handle('meta:champion', async (_e, champKey, role) => {
  role = cleanRole(role);
  const ctx = await getAdvisorCtx();
  const me = idOfKey(ctx, champKey);
  if (!me || !role) return null;
  const tierIsTop = config.buildTier === 'master_plus' || config.buildTier === 'diamond_plus';
  const [a, aDiamondChamp, aMasterChamp] = await Promise.all([
    opgg.analysis(me, role, config.buildTier).catch(() => null),
    config.buildTier !== 'diamond_plus' && config.buildTier !== 'master_plus' ? opgg.analysis(me, role, 'diamond_plus').catch(() => null) : Promise.resolve(null),
    !tierIsTop ? opgg.analysis(me, role, 'master_plus').catch(() => null) : Promise.resolve(null),
  ]);
  if (!a) return null;
  const b = withPaths(buildFromAnalysis(a, tierLabel(), role), await champPaths(me, role));
  const bDiamondChamp = aDiamondChamp ? buildFromAnalysis(aDiamondChamp, 'Diamond+', role) : null;
  const bMasterChamp = aMasterChamp ? buildFromAnalysis(aMasterChamp, 'Master+', role) : null;
  const altBuildsChamp = [];
  if (bDiamondChamp && coreDiffers(bDiamondChamp.core, b.core)) altBuildsChamp.push({ label: 'Diamond+ Build', source: 'tier', core: bDiamondChamp.core.slice(0, 3), coreWin: bDiamondChamp.coreWin, coreGames: bDiamondChamp.coreGames });
  if (bMasterChamp && coreDiffers(bMasterChamp.core, b.core) && (!altBuildsChamp.length || coreDiffers(bMasterChamp.core, altBuildsChamp[0].core))) altBuildsChamp.push({ label: 'Master+ Build', source: 'tier', core: bMasterChamp.core.slice(0, 3), coreWin: bMasterChamp.coreWin, coreGames: bMasterChamp.coreGames });
  const poolItemsMapChamp = Object.fromEntries(ctx.pool.map((p) => [String(p.id), p]));
  for (const c of resolveOffMeta(me, poolItemsMapChamp)) {
    const dup = [b.core, ...altBuildsChamp.map((alt) => alt.core)].some((ex) => ex.length >= 2 && ex[0] === c.core[0] && ex[1] === c.core[1]);
    if (!dup) altBuildsChamp.push(c);
  }
  const avg = a.summary?.average_stats || {};
  const nameMap = new Map(Object.values(ctx.champs).map((c) => [c.name.toLowerCase(), c.key]));
  const mu = (xs) => (xs || []).slice(0, 8).map((x) => {
    const key = nameMap.get(String(x.champion_name || '').toLowerCase());
    return key ? { championId: key, games: x.play, winRate: x.my_win_rate } : null;
  }).filter(Boolean);
  return {
    source: tierLabel(),
    games: avg.play || 0,
    winRate: avg.win_rate ?? null,
    pickRate: avg.pick_rate ?? null,
    banRate: avg.ban_rate ?? null,
    tier: avg.tier ?? null,
    rank: avg.rank ?? null,
    core: b.core,
    coreWin: b.coreWin,
    coreGames: b.coreGames,
    corePick: b.corePick || 0,
    boots: b.boots.map((x) => x.id),
    bootsData: b.boots.slice(0, 3).map((x) => ({ id: x.id, win: x.win, games: x.games || 0 })),
    later: [4, 5, 6].map((s) => (b.slots[s] || []).slice(0, 4).map((x) => ({ id: x.id, win: x.win, games: x.games || 0 }))),
    starter: b.starter ? b.starter.ids : [],
    starterWin: b.starter && b.starter.play ? b.starter.win / b.starter.play : null,
    starterGames: b.starter ? b.starter.play || 0 : 0,
    pet: b.pet,
    skills: b.skills,
    skillOptions: list(a.skills).slice(0, 3).map((s) => ({ order: (s.order || []).join(''), games: s.play, winRate: s.play ? s.win / s.play : 0, pickRate: s.pick_rate || 0 })),
    runeOptions: runeOptions(a),
    spells: first(a.summoner_spells)?.ids || [],
    strong: mu(a.strong_counters),
    weak: mu(a.weak_counters),
    why: explainBuild(b, ctx.items, null),
    altBuilds: altBuildsChamp,
  };
});

// Only send advice when something in it changed (the clock alone doesn't count; the overlay keeps
// time itself), so the overlay never redraws for nothing.
let lastAdviceKey = '';
function publishAdvice(next) {
  const key = next ? JSON.stringify({ ...next, gameTime: 0 }) : '';
  if (key === lastAdviceKey && next) {
    advice = next;
    return;
  }
  lastAdviceKey = key;
  advice = next;
  send('ingame:advice', advice);
  for (const o of Object.values(overlays)) if (!o.isDestroyed()) o.webContents.send('ingame:advice', advice);
  syncOverlay();
}

// Always work on the newest game state: if an update arrives while one is being worked out, only
// the latest is processed next (no queue of stale updates).
let computing = false;
let pendingGame = null;
async function onGameData(game, isPreview = false) {
  if (computing) {
    pendingGame = { game, isPreview };
    return;
  }
  computing = true;
  try {
    await computeAdvice(game, isPreview);
  } finally {
    computing = false;
    if (pendingGame) {
      const next = pendingGame;
      pendingGame = null;
      onGameData(next.game, next.isPreview);
    }
  }
}

// Farming targets (what Emerald-level players average), per minute and at 10 minutes. Supports get a
// vision score target instead.
const CS_TARGET = { top: 7.0, jungle: 6.0, middle: 7.2, bottom: 7.5 };
const CS10_TARGET = { top: 70, jungle: 60, middle: 72, bottom: 75 };
let cs10 = null; // your CS when the clock passed 10:00 this game
let winHistory = []; // [{ t: seconds, c: chance }] every 30 s of game time, for the trend line

// The lane card for the start of the game: the matchup record, who holds the lane, and the two
// or three things to know about the opponent. Same checked facts as "why this counters" in
// champion select (counterWhy), cut down to short lines. Fetched once per matchup, in the
// background, and attached to the advice when it's ready.
const briefCache = new Map();
function briefFor(ctx, a) {
  if (!a.lane || !a.me || !ctx.champs[a.me.id] || !ctx.champs[a.lane.id]) return null;
  const role = cleanRole(a.me.position) || cleanRole(mainRoles.get(a.me.id)) || '';
  if (!role) return null;
  const key = `${a.me.id}|${a.lane.id}|${role}`;
  const hit = briefCache.get(key);
  if (hit) return hit.value;
  briefCache.set(key, { value: null });
  laneBrief(ctx, a.me.id, a.lane.id, role).then((value) => {
    if (value) briefCache.set(key, { value });
    else setTimeout(() => briefCache.delete(key), 20000); // OP.GG didn't answer: try again shortly
  }, () => briefCache.delete(key));
  return null;
}
async function laneBrief(ctx, meId, oppId, role) {
  const me = ctx.champs[meId];
  const opp = ctx.champs[oppId];
  const w = await counterWhy(me.key, opp.key, role, null);
  if (!w) return null;
  const lines = [];
  if (w.lane === 'pick') lines.push({ tone: 'good', text: `You hold the lane early${w.playStyle ? `: play ${w.playStyle}` : ''}.` });
  else if (w.lane === 'opp') lines.push({ tone: 'bad', text: `${opp.name} is stronger early${w.playStyle ? `: play ${w.playStyle}` : ': farm safely'}.` });
  const pickOne = (list, kind) => list.find((x) => x.kind === kind);
  for (const x of [pickOne(w.how, 'tip'), pickOne(w.watch, 'kit'), pickOne(w.why, 'kit'), pickOne(w.how, 'scaling') || pickOne(w.why, 'scaling'), pickOne(w.how, 'item')]) {
    if (x && lines.length < 4) lines.push({ tone: w.watch.includes(x) ? 'bad' : w.why.includes(x) ? 'good' : '', text: x.text });
  }
  if (!w.ready && !lines.length) return null;
  return { opp: opp.name, oppId, winRate: w.winRate != null && w.games >= 100 ? w.winRate : null, games: w.games, lines };
}

// Level 6, fed-enemy and one-time objective alerts (alerts.js), one at a time.
const spikes = createAlerts();
let spikeGame = '';
const ultNames = {};
async function spikeFor(ctx, a, isPreview) {
  const gameKey = `${isPreview ? 'preview' : 'live'}|${a.me.id}|${a.enemies.map((e) => e.id).join(',')}`;
  if (gameKey !== spikeGame) {
    spikeGame = gameKey;
    spikes.reset();
  }
  await Promise.all(a.enemies.filter((e) => !(e.id in ultNames)).map(async (e) => {
    const f = await oppFacts(ctx, e.id).catch(() => null);
    ultNames[e.id] = (f && f.ult) || '';
  }));
  return spikes.step({ gameTime: a.gameTime, mode: a.mode, me: a.me, laneId: a.lane ? a.lane.id : null, enemies: a.enemies, fed: a.threats.fed, ultOf: ultNames });
}

async function computeAdvice(game, isPreview) {
  try {
    const ctx = await getAdvisorCtx();
    await loadKits(ctx, game);
    const who = laneOf(game, ctx.champs);
    const build = who ? buildNow(who) : null;
    const a = advise(game, { ...ctx, build });
    if (a) {
      // Which ability to level now, from the live ranks and level.
      const plan = await getSkillPlan(a.me.id, a.me.position).catch(() => null);
      if (plan) {
        const ab = game.activePlayer?.abilities || {};
        const ranks = { Q: ab.Q?.abilityLevel || 0, W: ab.W?.abilityLevel || 0, E: ab.E?.abilityLevel || 0, R: ab.R?.abilityLevel || 0 };
        const level = game.activePlayer?.level || a.me.level || 1;
        a.skills = { ...plan, ranks, level, next: nextSkill(plan, ranks, level) };
      }
    }
    if (a) {
      const role = a.me.position || mainRoles.get(a.me.id) || '';
      if (!isPreview && a.gameTime >= 600 && cs10 == null) cs10 = a.me.cs;
      a.farm = {
        role,
        cs: a.me.cs,
        ward: a.me.ward,
        target: CS_TARGET[role] ?? null,
        wardTarget: role === 'utility' ? 1.2 : null,
        cs10: isPreview ? (a.gameTime >= 600 && a.gameTime < 1200 ? Math.round((a.me.cs * 600) / a.gameTime) : null) : cs10,
        cs10Target: CS10_TARGET[role] ?? null,
      };
    }
    if (a) {
      const w = winChance(game, ctx.items);
      if (w) {
        const slot = Math.floor(w.gameTime / 30) * 30;
        if (winHistory.length && slot < winHistory[winHistory.length - 1].t) winHistory = [];
        if (!winHistory.length || winHistory[winHistory.length - 1].t !== slot) winHistory.push({ t: slot, c: w.chance });
        else winHistory[winHistory.length - 1].c = w.chance;
        a.win = { ...w, history: winHistory.slice(-80) };
      }
    }
    if (a) {
      a.brief = briefFor(ctx, a);
      a.spike = await spikeFor(ctx, a, isPreview);
    }
    // A preview update that finishes after the preview was stopped (or a real game started) is dropped.
    if (isPreview && (!previewTimer || live.active)) return;
    publishAdvice(a ? { ...a, preview: isPreview } : null);
  } catch {}
}

live.on('data', (game) => {
  // A second sign of a TFT game, straight from the game itself, in case the client's queue info is missing.
  const isTft = !!(game && game.gameData && game.gameData.gameMode === 'TFT');
  if (isTft !== tftLive) { tftLive = isTft; refreshTftGame(); }
  if (previewTimer) stopPreview(); // a real game beats the preview
  startTrackingGameWindow();
  onGameData(game);
});
live.on('end', () => {
  if (tftLive) { tftLive = false; refreshTftGame(); }
  gameStartedAt = 0;
  setTimeout(updatePresence, 500);
  spikes.reset();
  spikeGame = '';
  cs10 = null;
  winHistory = [];
  stopTrackingGameWindow();
  overlayMode = 'compact';
  publishAdvice(null);
});

async function startPreview() {
  stopPreview();
  const startedAt = Date.now();
  const tick = async () => onGameData(previewGame(await getAdvisorCtx(), startedAt), true);
  await tick();
  previewTimer = setInterval(tick, 2000);
}
function stopPreview() {
  if (!previewTimer) return;
  if (moveMode && previewForMove && !live.active) return;
  clearInterval(previewTimer);
  previewTimer = null;
  if (!live.active) publishAdvice(null);
}

ipcMain.handle('ingame:current', () => advice);
ipcMain.handle('ingame:preview', async (_e, on) => {
  if (on) await startPreview();
  else stopPreview();
  return advice;
});

// ---- Window controls (the window is frameless) ----
ipcMain.on('window:minimize', () => win && win.minimize());
ipcMain.on('window:maximize', () => win && (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.on('window:close', () => win && win.close());

// ---- Settings ----
ipcMain.handle('config:get', () => config);
ipcMain.handle('config:set', (_e, patch) => {
  config = { ...config, ...patch };
  saveConfig();
  if ('alwaysOnTop' in patch && win) win.setAlwaysOnTop(!!config.alwaysOnTop);
  if ('overlay' in patch || 'skillOverlay' in patch) syncOverlay();
  if ('discordPresence' in patch) updatePresence();
  if ('lpGoal' in patch && session) send('session:updated', session.summary(config.lpGoal));
  return config;
});

// ---- Riot static data ----
ipcMain.handle('data:bundle', () => dd.bundle());
ipcMain.handle('data:champion', (_e, id) => dd.champion(String(id).replace(/[^A-Za-z0-9]/g, '')));
ipcMain.handle('data:kits', async (_e, ids) => {
  const ctx = await getAdvisorCtx();
  const wanted = (Array.isArray(ids) ? ids : []).map(String).filter((id) => ctx.champs[id]).slice(0, 10);
  await loadKits(ctx, { allPlayers: wanted.map((id) => ({ rawChampionName: `x_${id}` })) });
  return Object.fromEntries(wanted.filter((id) => ctx.kits[id]).map((id) => [id, ctx.kits[id]]));
});

// ---- League client ----
const status = () => ({ connected: lcu.connected, phase: lcu.phase, summoner: lcu.summoner });

// ---- Post-game review ----
// Your newest game, reviewed once (its timeline comes from the client).
async function reviewLatest() {
  for (let i = 0; i < 4; i++) if (!(await reviewOne())) break; // newest first, a few per sync
}
async function reviewOne() {
  try {
    const g = personal.needsReview();
    if (!g || !lcu.connected) return false;
    if ((g.duration || 0) < 15 * 60) { personal.markNoReview(g.id); return true; } // too short to judge
    const [full, timeline, ctx] = await Promise.all([lcu.get(`/lol-match-history/v1/games/${g.id}`), lcu.get(`/lol-match-history/v1/game-timelines/${g.id}`), getAdvisorCtx()]);
    const byKey = Object.fromEntries(Object.values(ctx.champs).map((c) => [c.key, c.name]));
    const r = reviewGame(full, timeline, lcu.summoner.puuid, (k) => byKey[k] || 'your opponent');
    if (!r) { personal.markNoReview(g.id); return true; }
    personal.saveReview(g.id, r);
    send('review:updated', personal.latestReview());
    return true;
  } catch {
    return false;
  }
}
ipcMain.handle('review:latest', () => personal.latestReview());
ipcMain.handle('personal:tilt', () => personal.tilt());

// ---- LP and session ----
const gameEndTime = (gameId) => {
  const g = personal.all().find((x) => x.id === gameId);
  return g && g.created ? g.created + (g.duration || 0) * 1000 : null;
};
async function updateSession() {
  try {
    await session.update(lcu, { timeOf: gameEndTime });
    send('session:updated', session.summary(config.lpGoal)); // also the first time, once your account is loaded
  } catch {}
}
ipcMain.handle('session:summary', () => session.summary(config.lpGoal));

// ---- Your games ----
// The client only lists your latest 20 games, so new ones are saved when the client connects and
// after each game; the history (and everything learned from it) grows the more you play.
let syncedFor = '';
let lastPhase = 'None';
let wasConnected = false;
async function syncPersonal() {
  if (!lcu.connected || !lcu.summoner?.puuid) return;
  personal.load(lcu.summoner.puuid);
  try {
    await personal.sync(lcu);
  } catch {}
  send('personal:updated', personal.summary());
  await updateSession();
  await reviewLatest();
  prewarmCoach();
}
// Accepts a found match after a short pause, unless you already answered it yourself.
async function autoAcceptMatch() {
  for (let attempt = 0; attempt < 4; attempt++) {
    await new Promise((r) => setTimeout(r, attempt ? 1000 : 1500));
    if (!config.autoAccept || lcu.phase !== 'ReadyCheck') return;
    const rc = await lcu.get('/lol-matchmaking/v1/ready-check').catch(() => null);
    if (!rc || rc.state !== 'InProgress') continue;
    if (rc.playerResponse && rc.playerResponse !== 'None') return;
    const ok = await lcu.request('POST', '/lol-matchmaking/v1/ready-check/accept').then(() => true, () => false);
    if (ok) return send('readycheck:accepted');
  }
}

// ---- Teamfight Tactics ----
// The TFT tab's data, the comp planner, and the pinned-comp overlay. Nothing here reads the TFT
// game itself: the overlay shows the comp you chose, the way a second monitor would.
let tft = null;
let tftGame = false; // a TFT game is running (from the client's game flow)
let tftQueue = false; // the lobby, queue or game the client is in is TFT
let tftLive = false; // the running game reports itself as TFT
let tftPreview = false;
const tftActive = () => tftGame || tftPreview;
const tftState = () => ({ inGame: tftGame, queue: tftQueue, preview: tftPreview, phase: lcu.phase });
// Ask the running game itself what mode it is (its local data service on port 2999). Works even
// when the League client is slow to answer or closed during the game.
function gameModeNow() {
  return new Promise((resolve) => {
    const req = require('https').get({ host: '127.0.0.1', port: 2999, path: '/liveclientdata/gamestats', rejectUnauthorized: false, timeout: 2500 }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        try { resolve(String(JSON.parse(raw).gameMode || '')); } catch { resolve(''); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(''));
  });
}
let tftChecking = false;
async function refreshTftGame() {
  if (tftChecking) return;
  tftChecking = true;
  let queue = false;
  try {
    if (lcu.connected && lcu.phase && lcu.phase !== 'None') {
      const s = await lcu.get('/lol-gameflow/v1/session').catch(() => null);
      const q = s && s.gameData && s.gameData.queue;
      const map = s && s.map;
      queue = !!((q && (q.gameMode === 'TFT' || q.mapId === 22 || /TFT|TEAMFIGHT/i.test(`${q.type || ''} ${q.category || ''} ${q.name || ''} ${q.description || ''}`))) || (map && (map.gameMode === 'TFT' || map.id === 22 || map.mapId === 22)));
    }
  } finally {
    tftChecking = false;
  }
  const mode = await gameModeNow().catch(() => '');
  if (mode) tftLive = mode === 'TFT';
  else if (!live.active) tftLive = false;
  if (tftLive) queue = true;
  const game = tftLive || (queue && ['GameStart', 'InProgress', 'Reconnect'].includes(lcu.phase));
  if (game !== tftGame || queue !== tftQueue) {
    tftGame = game;
    tftQueue = queue;
    send('tft:game', tftState());
    for (const o of Object.values(overlays)) if (!o.isDestroyed()) o.webContents.send('tft:game', tftState());
    syncOverlay();
    updatePresence();
  }
}
setInterval(refreshTftGame, 10000); // the client can report the queue a moment after the phase
ipcMain.handle('tft:state', () => tftState());
ipcMain.handle('tft:bundle', async () => {
  try {
    return { ...(await tft.bundle()), pin: config.tftPin, state: tftState() };
  } catch (err) {
    return { ready: false, error: String(err.message || err), decks: [], champions: {}, traits: {}, items: {}, components: [], augments: [], pin: config.tftPin };
  }
});
ipcMain.handle('tft:unit', (_e, id) => tft.unit(String(id || '')));
ipcMain.handle('tft:holders', (_e, id) => tft.holders(String(id || '')));
ipcMain.handle('tft:you', () => tft.you().catch(() => ({ connected: false })));
ipcMain.handle('tft:plan', async (_e, have) => {
  const b = await tft.bundle();
  const mine = { units: Array.isArray(have && have.units) ? have.units.map(String) : [], components: Array.isArray(have && have.components) ? have.components.map(String) : [] };
  return { ranked: tftPlan.rankDecks(b.decks, mine, b.items), craftable: tftPlan.craftable(mine.components, b.items) };
});
ipcMain.handle('tft:pin', (_e, id) => {
  config.tftPin = String(id || '');
  saveConfig();
  send('tft:pin', config.tftPin);
  for (const o of Object.values(overlays)) if (!o.isDestroyed()) o.webContents.send('tft:pin', config.tftPin);
  syncOverlay();
  return config.tftPin;
});
ipcMain.handle('tft:preview', (_e, on) => {
  tftPreview = !!on;
  send('tft:game', tftState());
  syncOverlay();
  return tftState();
});

// ---- League's own display settings ----
// Switches League's built-in options on or off through the League client, the same as ticking them
// in League's own settings menu. Nothing is sent to the game itself: League reads them when the
// next game starts.
const LEAGUE_SETTINGS = {
  ShowAttackRadius: 'HUD', // Interface > Show Attack Range
  ShowTurretRangeIndicators: 'General', // Game > Show Turret Range Indicators
};
function findSetting(all, name) {
  const want = name.toLowerCase();
  for (const [section, values] of Object.entries(all || {})) {
    if (!values || typeof values !== 'object') continue;
    const key = Object.keys(values).find((k) => k.toLowerCase() === want);
    if (key) return { section, key, value: values[key] };
  }
  return null;
}
const isOn = (v) => v === true || v === 1 || v === '1' || v === 'true';
ipcMain.handle('league:settings', async () => {
  if (!lcu.connected) return { connected: false };
  const all = await lcu.get('/lol-game-settings/v1/game-settings').catch(() => null);
  if (!all) return { connected: true, ready: false };
  const out = { connected: true, ready: true, values: {} };
  for (const name of Object.keys(LEAGUE_SETTINGS)) {
    const f = findSetting(all, name);
    out.values[name] = f ? isOn(f.value) : null;
  }
  return out;
});
ipcMain.handle('league:setting', async (_e, name, on) => {
  if (!(name in LEAGUE_SETTINGS)) return { ok: false, error: 'Unknown setting' };
  if (!lcu.connected) return { ok: false, error: 'Open the League client to change this.' };
  try {
    const all = await lcu.get('/lol-game-settings/v1/game-settings');
    const f = findSetting(all, name) || { section: LEAGUE_SETTINGS[name], key: name, value: false };
    // Keep the type the client uses for this setting (true/false, 1/0 or "1"/"0").
    const value = typeof f.value === 'number' ? (on ? 1 : 0) : typeof f.value === 'string' ? (on ? '1' : '0') : !!on;
    await lcu.request('PATCH', '/lol-game-settings/v1/game-settings', { [f.section]: { [f.key]: value } });
    await lcu.request('POST', '/lol-game-settings/v1/save').catch(() => {});
    const check = findSetting(await lcu.get('/lol-game-settings/v1/game-settings'), name);
    const now = check ? isOn(check.value) : !!on;
    return { ok: now === !!on, on: now, error: now === !!on ? '' : 'League did not accept the change.' };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
});

// ---- Discord status ----
// "Playing League using DraftWise" on your Discord profile, with what you're doing. Only while the
// League client or a game is open, and only when the switch in Settings is on. The application
// ID is public (it names the Discord application); it is not a secret.
const DISCORD_APP_ID = '1578198808276500652';
const discord = new DiscordPresence(DISCORD_APP_ID);
const ROLE_SHORT = { top: 'top', jungle: 'jungle', middle: 'mid', bottom: 'bot', utility: 'support' };
let selectSession = null;
let gameStartedAt = 0;
async function presenceNow() {
  if (!config.discordPresence || previewTimer) return null;
  const inGame = live.active && advice && !advice.preview;
  if (!inGame && !lcu.connected) return null;
  const bundle = await dd.bundle().catch(() => null);
  const champs = bundle ? bundle.champions : [];
  const withChamp = (c, role) => (c ? { image: /^https:/.test(c.icon) ? c.icon : undefined, imageText: c.name, who: `${c.name}${ROLE_SHORT[role] ? ` ${ROLE_SHORT[role]}` : ''}` } : {});
  if (tftGame) return { details: 'Teamfight Tactics', state: 'In game' };
  if (tftQueue && lcu.phase !== 'ChampSelect') return { details: 'Teamfight Tactics', state: { Lobby: 'In lobby', Matchmaking: 'In queue', ReadyCheck: 'Match found' }[lcu.phase] || 'In the client' };
  // The Discord application is named "League using DraftWise", so the first line is what you're
  // doing and the second is your champion and role.
  if (inGame) {
    if (!gameStartedAt) gameStartedAt = Date.now() - (advice.gameTime || 0) * 1000;
    const w = withChamp(champs.find((c) => c.id === advice.me.id), advice.me.position);
    return { details: 'In game', state: w.who, start: gameStartedAt, image: w.image, imageText: w.imageText };
  }
  gameStartedAt = 0;
  if (lcu.phase === 'ChampSelect') {
    const me = selectSession ? (selectSession.myTeam || []).find((p) => p.cellId === selectSession.localPlayerCellId) : null;
    const w = withChamp(me && me.championId ? champs.find((c) => c.key === me.championId) : null, me ? String(me.assignedPosition || '').toLowerCase() : '');
    return { details: 'Champion select', state: w.who, image: w.image, imageText: w.imageText };
  }
  const text = { Lobby: 'In lobby', Matchmaking: 'In queue', ReadyCheck: 'Match found', GameStart: 'Loading in', InProgress: 'In game', Reconnect: 'In game', WaitingForStats: 'Game over', PreEndOfGame: 'Game over', EndOfGame: 'Game over' }[lcu.phase];
  return { details: text || 'In the client' };
}
let presenceBusy = false;
let presenceAgain = false;
async function updatePresence() {
  if (presenceBusy) { presenceAgain = true; return; }
  presenceBusy = true;
  try {
    discord.set(await presenceNow());
  } catch {} finally {
    presenceBusy = false;
    if (presenceAgain) { presenceAgain = false; updatePresence(); }
  }
}
setInterval(updatePresence, 20000); // Discord opened later, or a missed change

lcu.on('status', (s) => {
  send('lcu:status', s);
  updatePresence();
  refreshTftGame();
  if (s.phase === 'ReadyCheck' && lastPhase !== 'ReadyCheck' && config.autoAccept) autoAcceptMatch();
  if (s.connected && s.summoner?.puuid && s.summoner.puuid !== syncedFor) {
    syncedFor = s.summoner.puuid;
    syncPersonal();
  }
  if (!s.connected) syncedFor = '';
  // Game over: the result shows up in the match history at the end-of-game screen.
  if (s.phase === 'EndOfGame' && lastPhase !== 'EndOfGame') setTimeout(checkForUpdates, 20000); // new versions arrive between games
  // A new League patch needs the client restarted, so a fresh connection is the moment to look.
  if ((s.connected && !wasConnected) || (s.phase === 'EndOfGame' && lastPhase !== 'EndOfGame')) setTimeout(() => checkForNewPatch(), 8000);
  wasConnected = !!s.connected;
  // The client can take a little while to post the LP change after a ranked game.
  if (s.phase === 'EndOfGame' && lastPhase !== 'EndOfGame') [20000, 60000].forEach((ms) => setTimeout(updateSession, ms));
  if (s.phase === 'EndOfGame' || (['InProgress', 'WaitingForStats', 'PreEndOfGame'].includes(lastPhase) && !['InProgress', 'WaitingForStats', 'PreEndOfGame', 'Reconnect'].includes(s.phase))) {
    setTimeout(syncPersonal, 3000);
  }
  if (['InProgress', 'GameStart'].includes(s.phase)) setTimeout(() => runScout(), 1500);
  if (s.phase === 'ChampSelect' && scouting) {
    scouting = null;
    send('scout:update', null);
  }
  lastPhase = s.phase;
});

const ROLE_NAMES = ['top', 'jungle', 'middle', 'bottom', 'utility'];
const cleanRole = (r) => (ROLE_NAMES.includes(r) ? r : '');
const cleanId = (v) => Number(v) || 0;
ipcMain.handle('personal:summary', () => {
  const sum = personal.summary();
  const roles = Object.fromEntries(ROLE_NAMES.map((r) => [r, personal.pool(r).slice(0, 6)]));
  return { ...sum, roleCounts: sum.roles, pool: personal.pool('').slice(0, 10), roles, toughest: personal.toughest('', 6) };
});
// Everything personal for champion select: your best picks in the role, your record against the
// lane opponent, and who beats you (ban ideas).
ipcMain.handle('personal:select', (_e, role, oppId, champId) => {
  role = cleanRole(role);
  return {
    games: personal.summary().games,
    // Each pool champion with your estimated win rate on it (personal.estimate, trusted by its games).
    pool: (() => { const t = personal.trust(); return personal.pool(role).slice(0, 8).map((v) => ({ ...v, est: personal.estimate(v, t) })); })(),
    trust: personal.trust(),
    versus: oppId ? personal.versus(cleanId(oppId), cleanId(champId) || null) : null,
    toughest: personal.toughest(role, 4),
  };
});
// The client's usual roles per champion; saved so they're known even before the client connects.
const positionsPath = () => path.join(app.getPath('userData'), 'positions.json');
let positionsCache = null;
async function championPositions() {
  try {
    const p = await lcu.championPositions();
    if (Object.keys(p).length && !positionsCache) fs.writeFile(positionsPath(), JSON.stringify(p), () => {});
    if (Object.keys(p).length) positionsCache = p;
  } catch {}
  if (!positionsCache) {
    try {
      positionsCache = JSON.parse(fs.readFileSync(positionsPath(), 'utf8'));
    } catch {}
  }
  return positionsCache || {};
}
// ---- Tier list ----
// Every champion in a lane for a rank range: OP.GG's own lane list for Emerald+ (one request), or
// each champion's stats at the chosen rank (one request per champion, results streamed in as they
// arrive and cached for hours).
const TIERLIST_RANKS = { iron: 'Iron', bronze: 'Bronze', silver: 'Silver', gold: 'Gold', platinum: 'Platinum', emerald: 'Emerald', diamond: 'Diamond', gold_plus: 'Gold+', platinum_plus: 'Platinum+', emerald_plus: 'Emerald+', diamond_plus: 'Diamond+', master_plus: 'Master+' };
const tierLists = new Map();
function tierList(role, rank) {
  const key = `${role}|${rank}`;
  if (tierLists.has(key)) return tierLists.get(key);
  const p = (async () => {
    const ctx = await getAdvisorCtx();
    const byName = new Map(Object.values(ctx.champs).map((c) => [c.name.toLowerCase(), c]));
    const lane = await opgg.laneMeta(role);
    const entries = Object.entries(lane).map(([name, v]) => ({ c: byName.get(name.toLowerCase()), v })).filter((x) => x.c);
    if (rank === 'emerald_plus') {
      return entries.map(({ c, v }) => ({ championId: c.key, tier: v.tier, rank: v.rank, winRate: v.winRate, pickRate: v.pickRate, banRate: v.banRate, games: v.play, roleRate: v.roleRate }));
    }
    const rows = [];
    let next = 0;
    const worker = async () => {
      while (next < entries.length) {
        const { c } = entries[next++];
        const s = await opgg.positionStats(c.id, role, rank).catch(() => null);
        if (s && s.play >= 100) rows.push({ championId: c.key, tier: s.tier, rank: s.rank, winRate: s.winRate, pickRate: s.pickRate, banRate: s.banRate, games: s.play, roleRate: s.roleRate });
        send('meta:tierlist-progress', { role, rank, done: next, total: entries.length, rows });
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    return rows;
  })().catch((err) => {
    tierLists.delete(key);
    throw err;
  });
  tierLists.set(key, p);
  return p;
}
ipcMain.handle('meta:tierlistRanks', () => TIERLIST_RANKS);

// ---- Bans ----
// Your solo queue rank as OP.GG names it, for numbers from players at your level: champion strength
// differs a lot between ranks (on patch 16.24 Emerald+ win rates explain only about 35% of how
// strong champions are in Bronze, where they also spread twice as wide). Emerald+ when unranked.
const RANK_KEYS = { IRON: 'iron', BRONZE: 'bronze', SILVER: 'silver', GOLD: 'gold', PLATINUM: 'platinum', EMERALD: 'emerald', DIAMOND: 'diamond', MASTER: 'master_plus', GRANDMASTER: 'master_plus', CHALLENGER: 'master_plus' };
let myRankCache = null;
async function myRank() {
  if (myRankCache && Date.now() - myRankCache.at < 30 * 60 * 1000) return myRankCache.rank;
  let rank = 'emerald_plus';
  if (lcu.connected) {
    const r = await lcu.rankedFor().catch(() => null);
    if (r && r.solo && RANK_KEYS[r.solo.tier]) rank = RANK_KEYS[r.solo.tier];
  }
  myRankCache = { at: Date.now(), rank };
  return rank;
}

// The bans that save you the most games. A ban takes the champion away from both teams, so in any role
// but yours your teammate is as likely to get it as the enemy and the ban gains nothing on average. It
// pays off in your own lane, where only the enemy can have it:
//   value = (chance the enemy laner is X when X isn't banned) x (how much X wins there, at your rank)
// plus, when your champion is known, how much more X beats it than the two champions' strength predicts
// (main.js counterRow, from Emerald+ matchups, the only rank OP.GG has them for). Win rates are pulled
// toward 50% by 1,000 games so a rarely played champion's lucky record can't top the list.
// Researched on patch 16.24 (Bronze): the old "OP picks" (Emerald+ top tier by ban + win rate) were worth
// about 0 win-rate points per role, sometimes less (Lee Sin, Darius lose more than average in Bronze);
// the best three by this measure 0.3 to 0.5. Personal "nemesis" records were left out: across 58 lane
// opponents faced 2+ times, the user's results varied less than chance alone would make them.
ipcMain.handle('meta:bans', async (_e, role, champKey) => {
  role = cleanRole(role);
  if (!role) return null;
  const ctx = await getAdvisorCtx();
  const rank = await myRank();
  const rows = await tierList(role, rank).catch(() => []);
  const vsMe = new Map();
  const me = champKey ? idOfKey(ctx, cleanId(champKey)) : null;
  if (me) {
    const laneRaw = await opgg.laneMeta(role).catch(() => ({}));
    const baseByName = Object.fromEntries(Object.entries(laneRaw).map(([n, v]) => [n.toLowerCase(), v.winRate]));
    const other = Object.keys(laneRaw).map((n) => Object.values(ctx.champs).find((c) => c.name === n)).find((c) => c && c.id !== me);
    const g = other ? await opgg.guide(me, other.id, role).catch(() => null) : null;
    const table = g?.data?.counters || [];
    const tot = table.reduce((a, r) => [a[0] + r.play, a[1] + r.win], [0, 0]);
    const myBase = tot[0] ? tot[1] / tot[0] : 0.5;
    // Rows are your results against each opponent; counterRow turns them around to the opponent's side.
    for (const r of table.filter((x) => x.play >= 100)) {
      const c = counterRow(r, baseByName, myBase, role);
      vsMe.set(r.champion_id, { delta: c.delta, winRate: c.winRate, games: r.play });
    }
  }
  const K = 1000;
  const list = rows.filter((r) => r.games >= 200 && r.championId !== (me ? ctx.champs[me].key : -1)).map((r) => {
    const wr = (r.winRate * r.games + 0.5 * K) / (r.games + K);
    const face = Math.min(1, (r.pickRate || 0) / (1 - Math.min(0.9, r.banRate || 0)) / 2);
    const mu = vsMe.get(r.championId);
    const edge = wr - 0.5 + (mu ? mu.delta : 0);
    return { championId: r.championId, value: face * edge, face, winRate: r.winRate, games: r.games, vsYou: mu && mu.delta >= 0.005 ? mu : null };
  }).filter((x) => x.value > 0).sort((a, b) => b.value - a.value);
  return { rank, rankLabel: TIERLIST_RANKS[rank] || 'Emerald+', role, list: list.slice(0, 12) };
});
ipcMain.handle('meta:tierlist', async (_e, role, rank) => {
  role = cleanRole(role);
  if (!role || !TIERLIST_RANKS[rank]) return [];
  return tierList(role, rank).catch(() => []);
});

// A player's season record (OP.GG public profile), by Riot ID, on your server.
async function playerProfile(gameName, tagLine) {
  const region = await lcu.region();
  return region ? opgg.profile(gameName, tagLine, region) : null;
}

// ---- Loading-screen scouting ----
// From the loading screen on: everyone's rank, experience on their champion, autofill and streaks.
let scouting = null;
let scoutingFor = 0;
async function runScout(force = false) {
  if (!lcu.connected) return null;
  try {
    const game = await lcu.gamePlayers();
    if (!game || (!force && game.gameId === scoutingFor)) return scouting;
    scoutingFor = game.gameId;
    return await scoutGame(lcu, (r) => {
      scouting = r;
      send('scout:update', scouting);
      for (const o of Object.values(overlays)) if (!o.isDestroyed()) o.webContents.send('scout:update', scouting);
    }, playerProfile);
  } catch {
    return scouting;
  }
}
ipcMain.handle('scout:current', () => scouting);
const allyMastery = new Map();
ipcMain.handle('select:allies', async (_e, list) => {
  const out = {};
  await Promise.all((Array.isArray(list) ? list : []).slice(0, 5).map(async (x) => {
    if (!x || !x.puuid || !x.championId) return;
    if (!allyMastery.has(x.puuid)) allyMastery.set(x.puuid, lcu.masteryOf(x.puuid).catch(() => ({})));
    const m = await allyMastery.get(x.puuid);
    out[x.puuid] = m[x.championId]?.points || 0;
  }));
  return out;
});

// What you're queued for: queue, your roles, party size, and the search timer while in queue.
ipcMain.handle('lcu:queue', async () => {
  if (!lcu.connected) return null;
  const [search, lobby] = await Promise.all([lcu.get('/lol-matchmaking/v1/search').catch(() => null), lcu.get('/lol-lobby/v2/lobby').catch(() => null)]);
  const me = lobby?.localMember || {};
  return {
    queueId: lobby?.gameConfig?.queueId || search?.queueId || 0,
    positions: [me.firstPositionPreference, me.secondPositionPreference].map((x) => String(x || '').toLowerCase()).filter((x) => ROLE_NAMES.includes(x)),
    party: (lobby?.members || []).length,
    search: search && search.isCurrentlyInQueue ? { timeInQueue: search.timeInQueue || 0, estimated: search.estimatedQueueTime || 0, state: search.searchState } : null,
  };
});
ipcMain.handle('scout:refresh', () => runScout(true));


// ---- Climbing: role coach, climb plan, game plan ----
// Each champion's main role this patch (where it's played most), for sorting your season by role.
let champRoles = null;
async function champRoleMap(ctx) {
  if (champRoles) return champRoles;
  const byName = new Map(Object.values(ctx.champs).map((c) => [c.name.toLowerCase(), c.key]));
  const best = {};
  for (const r of ROLE_NAMES) {
    const lane = await opgg.laneMeta(r).catch(() => ({}));
    for (const [name, v] of Object.entries(lane)) {
      const key = byName.get(name.toLowerCase());
      if (key && (!best[key] || v.play > best[key].play)) best[key] = { role: r, play: v.play };
    }
  }
  const map = Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.role]));
  if (Object.keys(map).length > 50) champRoles = map; // not when the lane lists failed to load
  return map;
}
let rolesCache = null;
ipcMain.handle('coach:roles', async () => {
  if (rolesCache && Date.now() - rolesCache.at < 30 * 60 * 1000 && rolesCache.games === personal.summary().games) return rolesCache.value;
  const ctx = await getAdvisorCtx();
  const s = lcu.summoner;
  const prof = s && s.gameName && s.tagLine ? await playerProfile(s.gameName, s.tagLine).catch(() => null) : null;
  const value = roleCoach(prof ? prof.champs : {}, await champRoleMap(ctx), personal.all());
  rolesCache = { at: Date.now(), games: personal.summary().games, value };
  return value;
});
ipcMain.handle('coach:climb', () => {
  const sum = session.summary(config.lpGoal);
  const of = (q) => (sum[q] ? climbPlan(sum[q].current, sum[q].games || []) : null);
  return { plans: { solo: of('solo'), flex: of('flex') }, focus: focusFrom(personal.reviews(10)) };
});

// Game plan from the players in the current game (scouting has their champions and flags).
const plans = new Map();
async function slopeOf(champId, oppId, role) {
  if (!champId || !oppId || !role) return null;
  const g = await opgg.guide(champId, oppId, role).catch(() => null);
  const rows = g?.data?.game_lengths || [];
  const at = (len) => rows.find((r) => r.game_length === len)?.rate;
  const early = at(0);
  const late = at(40) ?? at(35);
  return early != null && late != null ? late - early : null;
}
ipcMain.handle('plan:game', async () => {
  if (!scouting || !scouting.players || !scouting.players.length) return null;
  const doneFlags = scouting.players.filter((p) => !p.loading).length;
  const key = `${scouting.gameId}|${doneFlags}`;
  if (plans.has(key)) return plans.get(key);
  const p = (async () => {
    const ctx = await getAdvisorCtx();
    const byKey = Object.fromEntries(Object.values(ctx.champs).map((c) => [c.key, c]));
    const players = await Promise.all(scouting.players.map(async (sp) => {
      const c = byKey[sp.championId];
      if (!c) return null;
      if (!ctx.kits[c.id]) ctx.kits[c.id] = analyzeKit(await dd.champion(c.id), c);
      const kit = ctx.kits[c.id];
      const opp = scouting.players.find((x) => x.ally !== sp.ally && x.position && x.position === sp.position);
      const oppC = opp ? byKey[opp.championId] : null;
      return {
        ally: sp.ally,
        isMe: sp.isMe,
        position: sp.position,
        name: c.name,
        flags: sp.tags || [],
        oppId: oppC ? oppC.id : null,
        champ: { name: c.name, tags: c.tags, ranged: kit.ranged, hardCc: kit.hardCc.length, heals: kit.heals.length > 0, shields: kit.shields.length > 0, type: damageTypeOf(c, kit), tank: c.tags.includes('Tank') || champProfile(c, kit).tanky, slope: await slopeOf(c.id, oppC ? oppC.id : null, sp.position) },
        id: c.id,
      };
    }));
    const list = players.filter(Boolean);
    const me = list.find((x) => x.isMe);
    let myLane = null;
    if (me && me.oppId && me.position) {
      const g = await opgg.guide(me.id, me.oppId, me.position).catch(() => null);
      const d = g?.data;
      const oppName = ctx.champs[me.oppId].name;
      const b = g ? buildFromGuide(g, 'Emerald+', cleanRole(me.position)) : null;
      const adv = String(d?.lane_advantage_champion || '').toLowerCase();
      const bits = [b && b.games >= 100 && b.winRate != null ? `${Math.round(b.winRate * 100)}% win rate for your champion here` : '', adv ? (adv === oppName.toLowerCase() ? `${oppName} has the lane advantage, so farm safely early` : 'you have the lane advantage, so push it') : ''].filter(Boolean);
      const short = [b && b.games >= 100 && b.winRate != null ? `${Math.round(b.winRate * 100)}% matchup` : '', adv ? (adv === oppName.toLowerCase() ? `${oppName} wins lane early: farm safely` : 'you win lane early: push') : ''].filter(Boolean);
      if (bits.length) myLane = { text: `vs ${oppName}: ${bits.join('; ')}.`, short: `vs ${oppName}: ${short.join(' · ')}` };
    }
    return gamePlan(list, myLane);
  })().catch((err) => {
    plans.delete(key);
    throw err;
  });
  plans.set(key, p);
  return p;
});

// ---- Champion pool coach ----
const coachCache = new Map();
function coachPool(role) {
  const key = `${role}|${personal.summary().games}|${config.buildTier}`;
  if (!coachCache.has(key)) coachCache.set(key, computeCoachPool(role).catch((err) => { coachCache.delete(key); throw err; }));
  return coachCache.get(key);
}
async function computeCoachPool(role) {
  const ctx = await getAdvisorCtx();
  const champs = Object.values(ctx.champs);
  const [mastery, laneE, positions, rank] = await Promise.all([lcu.connected ? lcu.masteryOf().catch(() => ({})) : {}, opgg.laneMeta(role).catch(() => ({})), championPositions(), myRank()]);
  // Champion strength at your rank (tierList), Emerald+ when that's your rank or the list isn't in.
  let lane = laneE;
  if (rank !== 'emerald_plus') {
    const rows = await tierList(role, rank).catch(() => []);
    if (rows.length >= 20) {
      const nameOf = new Map(champs.map((c) => [c.key, c.name]));
      lane = Object.fromEntries(rows.filter((r) => nameOf.has(r.championId)).map((r) => [nameOf.get(r.championId), { winRate: r.winRate, tier: r.tier, play: r.games, roleRate: r.roleRate ?? laneE[nameOf.get(r.championId)]?.roleRate ?? 0.5 }]));
    }
  }
  const cands = scoreCandidates({ role, pool: personal.pool(role), mastery, lane, champs, positions, trust: personal.trust() });
  if (!cands.length) return { role, main: null, backups: [] };
  const main = cands[0];
  // Backups: strong picks that also beat the main's worst matchups.
  const a = await opgg.analysis(main.id, role, config.buildTier).catch(() => null);
  const weak = (a?.weak_counters || []).map((w) => ({ key: w.champion_id, name: w.champion_name })).slice(0, 3);
  const others = cands.slice(1, 7);
  await Promise.all(others.map(async (c) => {
    c.coverage = 0;
    c.covers = [];
    if (!weak.length) return;
    const g = await opgg.guide(c.id, idOfKey(ctx, weak[0].key) || main.id, role).catch(() => null);
    const rows = g?.data?.counters || [];
    const vs = weak.map((w) => rows.find((r) => r.champion_id === w.key)).filter((r) => r && r.play >= 50);
    if (!vs.length) return;
    c.coverage = vs.reduce((n, r) => n + (r.win / r.play - 0.5), 0) / vs.length;
    c.covers = vs.filter((r) => r.win / r.play >= 0.5).map((r) => `${r.champion_name} ${Math.round((r.win / r.play) * 100)}%`);
  }));
  const backups = others.map((c) => ({ ...c, total: c.score + (c.coverage || 0) * 40 })).sort((x, y) => y.total - x.total).slice(0, 2);
  const out = {
    role,
    main: { ...main, reasons: reasonsFor(main), weak: weak.map((w) => w.name) },
    backups: backups.map((b) => ({ ...b, reasons: [...reasonsFor(b), ...(b.covers && b.covers.length ? [`covers ${main.name}'s bad matchups (${b.covers.join(', ')})`] : [])] })),
    // Champions you know well that are weak this patch.
    offMeta: cands.filter((c) => c.points >= 80000 && c.meta && c.meta.tier >= 4 && c !== main && !backups.some((b) => b.championId === c.championId)).map((c) => ({ championId: c.championId, name: c.name, verdict: 'offmeta', text: `${Math.round(c.points / 1000)}k mastery, but ${c.meta.tierName} tier this patch (${Math.round(c.meta.winRate * 100)}% win rate): your pool wins more right now.` })),
  };
  return out;
}
// Worked out in the background once your games are loaded, so it's ready by champion select.
function prewarmCoach() {
  const sum = personal.summary();
  Object.entries(sum.roles || {}).filter(([r]) => ROLE_NAMES.includes(r)).sort((a, b) => b[1] - a[1]).slice(0, 2).forEach(([r]) => coachPool(r).catch(() => {}));
}
ipcMain.handle('coach:pool', async () => {
  const sum = personal.summary();
  const roles = Object.entries(sum.roles || {}).filter(([r]) => ROLE_NAMES.includes(r)).sort((a, b) => b[1] - a[1]).map(([r]) => r).slice(0, 2);
  if (!roles.length) roles.push('middle');
  const [pools, laneList, ctx] = await Promise.all([
    Promise.all(roles.map((r) => coachPool(r).catch(() => ({ role: r, main: null, backups: [] })))),
    Promise.all(ROLE_NAMES.map((r) => opgg.laneMeta(r).catch(() => ({})))),
    getAdvisorCtx(),
  ]);
  const byKey = Object.fromEntries(Object.values(ctx.champs).map((c) => [c.key, c]));
  const lanes = Object.fromEntries(ROLE_NAMES.map((r, i) => [r, laneList[i]]));
  const drop = dropList(personal.pool(''), lanes, byKey);
  for (const p of pools) for (const o of p.offMeta || []) if (!drop.some((d) => d.championId === o.championId)) drop.push(o);
  return { pools, drop };
});
// Your coach pool for one role (champion select marks these).
ipcMain.handle('coach:role', async (_e, role) => {
  role = cleanRole(role);
  if (!role) return [];
  const p = await coachPool(role).catch(() => null);
  return p && p.main ? [p.main.championId, ...p.backups.map((b) => b.championId)] : [];
});

// OP.GG role-rate cache: champKey → { top, jungle, middle, bottom, utility } (play fraction per role).
// Built from laneMeta roleRate which reflects actual ranked game frequency — far more accurate than
// Riot's LCU position list, which just lists roles a champ *can* play with no frequency data.
let opggRoleRates = null;
let opggRoleRatesFetch = null;
async function loadOpggRoleRates() {
  if (opggRoleRates) return opggRoleRates;
  if (opggRoleRatesFetch) return opggRoleRatesFetch;
  opggRoleRatesFetch = (async () => {
    const ctx = await getAdvisorCtx();
    // Normalize champion names the same way opgg.js does so lookups match.
    const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const byClean = new Map(Object.values(ctx.champs).map((c) => [clean(c.name), c]));
    const laneData = await Promise.all(ROLE_NAMES.map((r) => opgg.laneMeta(r).catch(() => ({}))));
    const out = {};
    laneData.forEach((lane, li) => {
      const role = ROLE_NAMES[li];
      for (const [name, v] of Object.entries(lane)) {
        const c = byClean.get(clean(name));
        if (!c) continue;
        if (!out[c.key]) out[c.key] = { top: 0, jungle: 0, middle: 0, bottom: 0, utility: 0 };
        out[c.key][role] = v.roleRate || 0;
      }
    });
    // Normalize rows so they sum to 1 (roleRate values from OP.GG should already, but guard against gaps).
    for (const k of Object.keys(out)) {
      const total = Object.values(out[k]).reduce((a, b) => a + b, 0);
      if (total > 0.01) for (const r of ROLE_NAMES) out[k][r] = (out[k][r] || 0) / total;
    }
    opggRoleRates = out;
    return out;
  })().catch(() => null);
  return opggRoleRatesFetch;
}

// Who plays which role on the enemy team. enemies: [{ key, position }] (position is usually hidden).
ipcMain.handle('select:enemyRoles', async (_e, enemies) => {
  const list = (Array.isArray(enemies) ? enemies : []).slice(0, 5).map((x) => ({ key: cleanId(x?.key), position: cleanRole(x?.position) }));
  const known = list.filter((x) => x.key);
  if (!known.length) return [];
  const [pos, ctx, opggRates] = await Promise.all([championPositions(), getAdvisorCtx(), loadOpggRoleRates().catch(() => null)]);
  const tagsOf = (key) => Object.values(ctx.champs).find((c) => c.key === key)?.tags || [];
  const weights = known.map((x) => {
    // Assigned position is ground truth — use it exactly.
    if (x.position) return Object.fromEntries(ROLE_NAMES.map((r) => [r, r === x.position ? 1 : 0]));
    // Personal stats (Riot API key collected data) are the most accurate per-player signal.
    const played = queries.has && queries.champGames(x.key) >= 20;
    if (played) return roleWeights(pos[x.key] || [], tagsOf(x.key), (r) => queries.roleShare(x.key, r));
    // OP.GG roleRate: actual play-rate fraction per role across ranked games — best general-purpose signal.
    const rates = opggRates?.[x.key];
    if (rates) return rates;
    // Last resort: Riot LCU position list (coarse — only lists possible roles, no frequency).
    return roleWeights(pos[x.key] || [], tagsOf(x.key), null);
  });
  const roles = roleChances(weights);
  // sure: the client itself told us the role (rare for the enemy team, but exact when it happens).
  return known.map((x, i) => ({ key: x.key, ...roles[i], sure: !!x.position }));
});
lcu.on('champselect', (s) => {
  selectSession = s;
  updatePresence();
  send('lcu:champselect', s);
  // Pre-warm OP.GG role-rate data so it's cached before the first enemyRoles call.
  loadOpggRoleRates().catch(() => {});
});

ipcMain.handle('lcu:status', () => status());
ipcMain.handle('lcu:session', safe(() => (lcu.phase === 'ChampSelect' ? lcu.get('/lol-champ-select/v1/session') : null)));
ipcMain.handle('lcu:profile', safe(async () => {
  const [ranked, mastery, matches] = await Promise.all([
    lcu.rankedFor(null).catch(() => ({})),
    lcu.mastery().catch(() => []),
    lcu.matches(20).catch(() => []),
  ]);
  return { summoner: lcu.summoner, ranked, mastery, matches };
}));
ipcMain.handle('lcu:player', safe(async (_e, puuid) => {
  const [summoner, ranked] = await Promise.all([lcu.summonerByPuuid(puuid).catch(() => null), lcu.rankedFor(puuid).catch(() => ({}))]);
  const name = summoner ? summoner.gameName || summoner.displayName : '';
  const tag = summoner?.tagLine || '';
  const season = name && tag ? await playerProfile(name, tag).catch(() => null) : null;
  return { name, tag, level: summoner?.summonerLevel, ranked, season };
}));
ipcMain.handle('lcu:runes', safe(async (_e, championId, position, oppKey) => {
  const role = cleanRole(String(position || ''));
  const [riot, ours] = await Promise.all([
    lcu.recommendedRunes(Number(championId), String(position || '')).catch(() => []),
    role ? opggRunes(Number(championId), role, cleanId(oppKey)).catch(() => []) : [],
  ]);
  return [...ours, ...riot.map((p) => ({ ...p, source: 'Riot', kind: 'riot' }))];
}));
ipcMain.handle('lcu:importRunes', safe((_e, page, name) => lcu.importRunes(page, String(name || 'Runes'))));
ipcMain.handle('lcu:setSpells', safe((_e, ids) => lcu.setSpells(ids)));
ipcMain.handle('patch:diff', safe(() => patchDiff.get()));

// ---- New League patches ----
// DraftWise is often left open for days. Riot's live patch is checked again every half hour, when
// the League client connects and after each game. When it changes, everything built from the old
// patch (champion and item data, builds, tier lists, matchups, the patch comparison) is dropped
// and rebuilt, and the window is told so it can reload. Never in champion select or mid-game.
let patchCheckBusy = false;
let cachesSince = Date.now();
const CACHE_LIFE = 6 * 60 * 60 * 1000; // as long as OP.GG answers are kept
async function checkForNewPatch(force = false) {
  if (patchCheckBusy || !dd) return { changed: false };
  if (!force && (live.active || lcu.phase === 'ChampSelect')) return { changed: false };
  patchCheckBusy = true;
  try {
    const was = await dd.latestVersion().catch(() => '');
    const changed = await dd.refreshVersion();
    if (changed) {
      advisorCtx = null;
      skillPlans.clear();
      builds.clear();
      blindCache.clear();
      whyCache.clear();
      mainRoles.clear();
      tierLists.clear();
      if (tft) tft.clear();
      coachCache.clear();
      cachesSince = Date.now();
      opggRoleRates = null;
      opggRoleRatesFetch = null;
      opgg.clear();
      champPathCache.clear();
      patchDiff.reset();
      dd.itemData().then(learnSupportItems).catch(() => {});
      await refreshQueries();
      const now = await dd.latestVersion();
      const short = (v) => String(v).split('.').slice(0, 2).join('.');
      send('patch:new', { version: now, patch: short(now), hotfix: short(was) === short(now) });
    }
    // Same patch, but the numbers move every day: lists worked out hours ago are rebuilt on next use.
    if (!changed && Date.now() - cachesSince > CACHE_LIFE) {
      builds.clear();
      champPathCache.clear();
      blindCache.clear();
      whyCache.clear();
      tierLists.clear();
      opggRoleRates = null;
      opggRoleRatesFetch = null;
      cachesSince = Date.now();
    }
    // The comparison: after a new patch, and again later while Riot's ability numbers for it
    // weren't published yet (a partial result).
    const before = patchDiff.peek();
    if (changed || (before && before.partial)) {
      const d = await patchDiff.get().catch(() => null);
      if (d && d !== before) send('patch:diff', d);
    }
    return { changed, patch: await currentPatch().catch(() => '') };
  } catch {
    return { changed: false };
  } finally {
    patchCheckBusy = false;
  }
}
ipcMain.handle('patch:check', () => checkForNewPatch(true));

// ---- Updates ----
// Installed copies check the Draftwise releases page on launch, every 2 hours and after each game,
// download a new version in the background, and install it when the app closes, right away from
// the "Restart to update" button, or by themselves once Draftwise has sat idle for a minute (no
// champion select or game, window not in use), so copies that are never closed still update.
let updateReady = null;
function startUpdates() {
  if (!autoUpdater || !app.isPackaged) return;
  // Where to look, set here rather than read from resources/app-update.yml: an install that was
  // cut off can leave that file empty, and then the app could never update itself again.
  autoUpdater.setFeedURL({ provider: 'github', owner: 'susqended-afk', repo: 'draftwise', releaseType: 'release' });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', (info) => {
    updateReady = { version: info.version };
    updateStatus = { state: 'ready', version: info.version };
    send('update:ready', updateReady);
    send('update:status', updateStatus);
  });
  autoUpdater.on('checking-for-update', () => setUpdateStatus({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => setUpdateStatus({ state: 'current', checkedAt: Date.now() }));
  autoUpdater.on('update-available', (info) => setUpdateStatus({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => setUpdateStatus({ ...updateStatus, state: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('error', (err) => setUpdateStatus({ state: 'error', checkedAt: Date.now(), detail: String((err && err.message) || err || '').split('\n')[0].slice(0, 200) }));
  setTimeout(checkForUpdates, 5000);
  setInterval(checkForUpdates, 2 * 60 * 60 * 1000);
  setInterval(installWhenIdle, 5000);
}
// Phases where restarting Draftwise for a few seconds can't get in your way.
const IDLE_PHASES = new Set(['None', 'Lobby', 'EndOfGame', 'PreEndOfGame', 'WaitingForStats', 'TerminatedInError']);
let idleSince = 0;
function installWhenIdle() {
  if (!updateReady || !autoUpdater || !config.autoUpdate) return; // off: installs when you close DraftWise
  const busy = live.active || !!previewTimer || moveMode || (lcu.connected && !IDLE_PHASES.has(lcu.phase));
  if (busy) {
    idleSince = 0;
    return;
  }
  if (!idleSince) idleSince = Date.now();
  if (Date.now() - idleSince >= 5000) autoUpdater.quitAndInstall(true, true); // silent, then reopens
}
let updateStatus = { state: 'idle' };
function setUpdateStatus(s) {
  if (updateReady) return; // a downloaded update stays "ready"
  updateStatus = s;
  send('update:status', updateStatus);
}
function checkForUpdates() {
  if (!autoUpdater || !app.isPackaged || updateReady) return;
  autoUpdater.checkForUpdates().catch(() => {});
}
ipcMain.handle('update:check', () => {
  if (!app.isPackaged) return { state: 'dev' };
  // Report "checking" now: the previous result would otherwise show until the new check answers.
  if (!updateReady) setUpdateStatus({ state: 'checking' });
  checkForUpdates();
  return updateStatus;
});
ipcMain.handle('update:state', () => ({ version: app.getVersion(), ready: updateReady, status: updateStatus }));
ipcMain.handle('update:install', () => {
  if (!updateReady || !autoUpdater) return false;
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
  return true;
});

ipcMain.handle('shell:external', (_e, url) => {
  if (/^https:\/\//i.test(url)) shell.openExternal(url);
});

app.whenReady().then(() => {
  loadConfig();
  dd = createDataDragon(path.join(app.getPath('userData'), 'ddragon'));
  patchDiff = createPatchDiff(path.join(app.getPath('userData'), 'ddragon'));
  collector = new StatsCollector(path.join(app.getPath('userData'), 'stats'));
  personal = createPersonal(path.join(app.getPath('userData'), 'history'));
  session = createSession(path.join(app.getPath('userData'), 'history'));
  opgg = new OPGG(path.join(app.getPath('userData'), 'opgg'), (id) => advisorCtx?.champs?.[id]?.name || id);
  tft = createTFT({ opgg, dd, lcu, dir: path.join(app.getPath('userData'), 'tft') });
  collector.on('progress', (s) => {
    send('stats:progress', s);
    if (s.done || s.error || s.matches % 20 === 0) {
      queries = createQueries(collector.data);
      if (advisorCtx) advisorCtx.stats = queries;
    }
  });
  refreshQueries();
  // This patch's support items, before match history is read (it tells supports from bot laners).
  dd.itemData().then(learnSupportItems).catch(() => {});
  createWindow();
  lcu.start();
  live.start();
  globalShortcut.register(OVERLAY_HOTKEY, () => {
    overlayMode = { compact: 'expanded', expanded: 'hidden', hidden: 'compact' }[overlayMode];
    syncOverlay();
  });
  globalShortcut.register(MOVE_HOTKEY, () => setMoveMode(!moveMode));
  startUpdates();
  setInterval(() => checkForNewPatch(), 30 * 60 * 1000);
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  discord.close();
});

app.on('window-all-closed', () => {
  lcu.stop();
  live.stop();
  stopPreview();
  if (collector) collector.stop();
  for (const o of Object.values(overlays)) if (!o.isDestroyed()) o.destroy();
  if (process.platform !== 'darwin') app.quit();
});
