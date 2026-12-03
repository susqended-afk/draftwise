// The build widget. Next items with what they cost, then one line each for a swap, a lane alert,
// why the top item, and what to buy now. Opens up (reasons, enemy damage, lane, tips) while
// you're dead, for a few seconds when the top pick or a swap changes, or in "expanded" mode
// (Ctrl+Shift+D). Only the parts that change are redrawn.
const api = window.dw;
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const CHECK = '✓';

// Sets HTML only when it changed, so images and layout aren't rebuilt for nothing.
const cache = new Map();
function html(el, value) {
  if (cache.get(el) === value) return;
  cache.set(el, value);
  morph(el, value); // only the changed parts (morph.js), so icons don't flash
}
function show(el, on) {
  el.classList.toggle('hidden', !on);
}

let data = null;
let latest = null;
let receivedAt = 0;
let mode = 'compact';
let skillOverlay = true; // when the separate skill widget is off, the level-up shows here
let lastTopPick = null;
let lastSwap = null;
let peekUntil = 0;
let laneSeen = null;
let alert = null; // { text, until }
let lastGameKey = '';
let spikeId = 0; // the alert from the app (level 6, fed enemy, objective) being shown
let spikeUntil = 0;
const BRIEF_UNTIL = 150; // the lane card stays up for the first 2:30 of the game
let briefWasOn = false;
const gameNow = () => (latest ? latest.gameTime + Math.floor((Date.now() - receivedAt) / 1000) : 0);
let gameSeenAt = 0; // when this game (or preview) first showed up here
// The start of the game; in the preview, the first 25 seconds, so the card can be seen.
const isEarly = () => !!latest && (latest.preview ? Date.now() - gameSeenAt < 25000 : gameNow() < BRIEF_UNTIL);

function item(id) {
  return (data && data.items[id]) || { name: 'Item', icon: '' };
}

function render() {
  const a = latest;
  const on = !!(a && data);
  show($('#panel'), on);
  if (!on) return;
  const gold = a.me.gold;
  const swap = a.swap || a.bootsSwap;
  const sk = a.skills;

  show($('#badge'), !!a.preview);
  const lvlUp = sk && sk.next && !skillOverlay;
  show($('#lvl'), !!lvlUp);
  if (lvlUp) html($('#lvl'), `Level ${sk.next}`);

  const slot = (p, i, boots) => {
    const ready = p.gold - gold <= 0;
    return `<div class="slot ${boots ? 'boots' : ''} ${ready ? 'ready' : ''}"><div class="frame"><img src="${item(p.id).icon}" alt="">${boots ? '' : `<span class="rank">${i + 1}</span>`}</div><span class="cost">${ready ? CHECK : p.gold}</span></div>`;
  };
  html($('#items'),
    a.picks.map((p, i) => slot(p, i, false)).join('') +
    (a.boots ? `<div class="vsep"></div>${slot(a.boots, 0, true)}` : ''));

  // Live win chance in the header, and the best move when there's a call to make.
  const w = a.win;
  show($('#win'), !!w);
  if (w) {
    const pct = Math.round(w.chance * 100);
    $('#win').className = `win ${pct >= 55 ? 'up' : pct <= 45 ? 'down' : ''}`;
    $('#win').title = (w.factors || []).map((f) => `${f.label}: ${f.pct >= 0 ? '+' : ''}${f.pct}%`).join('\n');
    html($('#win'), `Win ${pct}%`);
  }
  const mv = w && w.move && w.move.tone !== 'neutral' ? w.move : null;
  show($('#move'), !!mv);
  if (mv) html($('#move'), `<span class="tag ${mv.tone === 'go' ? 'go' : 'careful'}">${mv.tone === 'go' ? 'Do this' : 'Careful'}</span><span class="txt">${esc(mv.text)}${mv.gain ? ` <b class="gain">+${mv.gain}%</b>` : ''}</span>`);

  // Swap: sell this, buy that.
  show($('#swap'), !!swap);
  if (swap) html($('#swap'), `<span class="tag swap">Swap</span><img class="mini sell" src="${item(swap.sell.id).icon}" alt=""><span class="arrow">›</span><img class="mini" src="${item(swap.buy.id).icon}" alt=""><span class="txt"><b>${esc(swap.buy.name)}</b> · ${esc(swap.reason)}</span>`);

  // Lane alert, for 10 seconds after your lane opponent finishes an item.
  const alertOn = !!(alert && Date.now() < alert.until);
  show($('#alert'), alertOn);
  if (alertOn) html($('#alert'), `<span class="tag alert">Lane</span><span class="txt">${esc(alert.text)}</span>`);

  // Level 6, fed enemy and objective alerts: 12 seconds each.
  const spikeOn = !!(a.spike && a.spike.id === spikeId && Date.now() < spikeUntil);
  show($('#spike'), spikeOn);
  if (spikeOn) html($('#spike'), `<span class="tag alert">${esc(a.spike.tag)}</span><span class="txt">${esc(a.spike.text)}</span>`);

  // Why the next item (or the level-up when the skill widget is off).
  const top = a.picks[0];
  if (lvlUp) html($('#why'), `<span class="tag lvlup">Level up</span><span class="txt"><b>${sk.next}</b> · ${esc(sk.names[sk.next] || '')} · max ${sk.maxOrder.join(' › ')}</span>`);
  else html($('#why'), top ? `<span class="tag why">Next</span><span class="txt"><b>${esc(top.name)}</b> · ${esc(top.reason)}</span>` : a.slots && a.slots.itemsLeft === 0 ? '<span class="tag why">Done</span><span class="txt"><b>Full build</b> · 6 of 6 slots</span>' : '');

  // What to buy with the gold you have.
  const plan = a.buyNow;
  const canBuy = !!(plan && ((plan.items.length && plan.spend > 0) || plan.blocked));
  show($('#buy'), canBuy);
  if (canBuy) {
    html($('#buy'), plan.blocked
      ? `<span class="tag buy">Bag full</span><span class="txt">${plan.makeRoom ? `Sell <b>${esc(plan.makeRoom.name)}</b> to make room` : `Save for <b>${esc(plan.target.name)}</b>`}</span>`
      : plan.starter
      ? `<span class="tag buy">Start</span><span class="txt">${plan.items.map((i) => esc(i.name)).join(' + ')} · ${plan.spend}g</span>`
      : plan.complete
      ? `<span class="tag buy">Buy now</span><span class="txt"><b>${esc(plan.target.name)}</b> · ${plan.spend}g</span>`
      : `<span class="tag buy">Buy now</span><span class="txt">${plan.items.map((i) => esc(i.name)).join(' + ')} · ${plan.spend}g</span>`);
  }

  // Details
  const expanded = mode === 'expanded' || a.me.dead || Date.now() < peekUntil;

  // Lane card: the matchup in a few lines, and who to play through, while you walk to lane.
  // Later it's part of the opened-up view.
  const b = a.brief;
  const early = isEarly();
  const briefOn = !!(b && (b.lines.length || b.winRate != null) && (early || expanded));
  briefWasOn = briefOn && early;
  show($('#brief'), briefOn);
  if (briefOn) {
    const wr = b.winRate != null ? `<span class="${b.winRate >= 0.5 ? 'up' : 'down'}">${Math.round(b.winRate * 100)}% for you</span>` : '';
    const call = early && !expanded ? scoutCall() : '';
    html($('#brief'), `<div class="b-head"><span class="tag why">Lane</span><b>vs ${esc(b.opp)}</b>${wr}</div>${b.lines.slice(0, expanded ? 2 : 4).map((l) => `<div class="b-line ${l.tone || ''}">${esc(l.text)}</div>`).join('')}${call}`);
  }
  show($('#details'), expanded);
  if (expanded) {
    const ad = Math.round(a.threats.adShare * 100);
    const swaps = [a.swap, a.bootsSwap].filter(Boolean);
    html($('#details'),
      swaps.map((w) => `<div class="d-row"><img src="${item(w.sell.id).icon}" alt="" style="filter:grayscale(1) brightness(.7)"><div class="t"><b>Sell ${esc(w.sell.name)} → ${esc(w.buy.name)}</b><span>${esc(w.reason)}</span></div><span class="g ok">+${w.sell.refund}g</span></div>`).join('') +
      [...a.picks, ...(a.boots ? [a.boots] : [])].map((p) => {
        const away = p.gold - gold;
        return `<div class="d-row"><img src="${item(p.id).icon}" alt=""><div class="t"><b>${esc(p.name)}</b><span>${esc(p.reason)}</span></div><span class="g ${away <= 0 ? 'ok' : ''}">${away <= 0 ? 'Ready' : `${away}g`}</span></div>`;
      }).join('') +
      `<div class="d-meta"><div class="lbl"><span class="ad">${ad}% physical</span><span>Enemy damage</span><span class="ap">${100 - ad}% magic</span></div><div class="split"><i class="ad" style="width:${ad}%"></i><i class="ap" style="width:${100 - ad}%"></i></div></div>` +
      (a.laneInfo ? `<div class="d-note">vs ${esc(a.laneInfo.note)} · <span class="${a.laneInfo.goldDiff >= 0 ? 'up' : 'down'}">${a.laneInfo.goldDiff >= 0 ? '+' : ''}${a.laneInfo.goldDiff}g items</span></div>` : '') +
      (sk && !skillOverlay ? `<div class="d-note">Skills: max ${sk.maxOrder.join(' › ')}, ultimate at 6, 11, 16</div>` : '') +
      (a.tips && a.tips.length ? `<div class="d-note tip">${esc(a.tips[0])}</div>` : '') +
      scoutNotes());
  }
  tickClock();
}

// Enemy scouting flags (one-tricks, autofill, new to the champion...), a line each.
let scout = null;
function scoutNotes() {
  if (!scout || !data) return '';
  const name = (p) => (data.champions.find((x) => x.key === p.championId) || {}).name || 'Enemy';
  const enemies = scout.players.filter((p) => !p.ally && p.weak).sort((a, b) => b.weak.score - a.weak.score);
  if (enemies.length && enemies[0].weak.score >= 2) {
    const t = enemies[0];
    return `<div class="d-note target">Target: <b>${esc(name(t))}</b> · ${esc(t.weak.why.slice(0, 2).join(', '))}</div>`;
  }
  return scout.players.filter((p) => !p.ally && p.tags && p.tags.length).slice(0, 3).map((p) => {
    const c = data.champions.find((x) => x.key === p.championId);
    return `<div class="d-note">${esc(c ? c.name : 'Enemy')}: ${esc(p.tags.map((t) => t.text).join(', '))}</div>`;
  }).join('');
}
// At game start: the enemy to play through, when scouting found a clear weak spot.
const LANE_NAMES = { top: 'top', jungle: 'their jungle', middle: 'mid', bottom: 'bot', utility: 'bot' };
function scoutCall() {
  if (!scout || !data) return '';
  const t = scout.players.filter((p) => !p.ally && p.weak).sort((x, y) => y.weak.score - x.weak.score)[0];
  if (!t || t.weak.score < 2) return '';
  const c = data.champions.find((x) => x.key === t.championId);
  const where = LANE_NAMES[t.position];
  return `<div class="b-line call"><b>${where ? `Play through ${esc(where)}` : 'Weak spot'}:</b> ${esc(c ? c.name : 'an enemy')} · ${esc(t.weak.why.slice(0, 2).join(', ').toLowerCase())}</div>`;
}
api.onScout((s) => {
  scout = s;
  render();
});
api.scoutCurrent().then((s) => (scout = s));

// CS per minute against your role's target (vision per minute for supports), from the 3rd minute.
function farm(a, t) {
  const f = a.farm;
  if (!f || t < 180) return null;
  const grade = (r) => (r >= 0.95 ? 'good' : r >= 0.8 ? 'warn' : 'bad');
  if (f.target) { const per = f.cs / (t / 60); return { cls: grade(per / f.target), text: `${per.toFixed(1)} cs/m`, tip: `target ${f.target}` }; }
  if (f.wardTarget) { const per = f.ward / (t / 60); return { cls: grade(per / f.wardTarget), text: `${per.toFixed(1)} vis/m`, tip: `target ${f.wardTarget}` }; }
  return null;
}

function tickClock() {
  if (!latest) return;
  const t = latest.gameTime + Math.floor((Date.now() - receivedAt) / 1000);
  html($('#clock'), clock(t));
  const f = farm(latest, t);
  show($('#cs'), !!f);
  if (f) {
    $('#cs').className = `cs ${f.cls}`;
    $('#cs').title = f.tip;
    html($('#cs'), f.text);
  }
}

api.onAdvice((a) => {
  if (a) {
    // A different game (or preview) started: forget the old one's alerts.
    const gameKey = `${a.preview ? 'preview' : 'live'}|${a.me.id}|${a.lane ? a.lane.id : ''}`;
    if (gameKey !== lastGameKey) {
      lastGameKey = gameKey;
      laneSeen = null;
      alert = null;
      spikeId = 0;
      spikeUntil = 0;
      gameSeenAt = Date.now();
      lastTopPick = null;
      lastSwap = null;
    }
    const top = a.picks[0] ? a.picks[0].id : null;
    const swapKey = a.swap ? `${a.swap.sell.id}>${a.swap.buy.id}` : a.bootsSwap ? `${a.bootsSwap.sell.id}>${a.bootsSwap.buy.id}` : null;
    if ((lastTopPick && top !== lastTopPick) || (swapKey && swapKey !== lastSwap)) peekUntil = Date.now() + 8000;
    lastTopPick = top;
    lastSwap = swapKey;
    if (a.spike && a.spike.id !== spikeId) {
      spikeId = a.spike.id;
      spikeUntil = Date.now() + 12000;
    }
    // Lane opponent finished a new item.
    const fin = a.laneInfo ? a.laneInfo.finished : [];
    if (laneSeen && a.lane && data) {
      const fresh = fin.filter((id) => !laneSeen.includes(id));
      if (fresh.length) {
        const champ = data.champions.find((c) => c.id === a.lane.id);
        alert = { text: `${champ ? champ.name : 'Your lane opponent'} finished ${item(fresh[0]).name}`, until: Date.now() + 10000 };
      }
    }
    laneSeen = fin;
  }
  latest = a;
  receivedAt = Date.now();
  render();
});
api.onOverlayState((s) => {
  mode = s.mode === 'expanded' ? 'expanded' : 'compact';
  skillOverlay = s.skillOverlay !== false;
  render();
});

setInterval(() => {
  if (!latest) return;
  tickClock();
  const now = Date.now();
  if ((peekUntil && now >= peekUntil) || (alert && now >= alert.until) || (spikeUntil && now >= spikeUntil) || (briefWasOn && !isEarly())) {
    if (spikeUntil && now >= spikeUntil) spikeUntil = 0;
    if (peekUntil && now >= peekUntil) peekUntil = 0;
    if (alert && now >= alert.until) alert = null;
    render();
  }
}, 1000);

(async () => {
  data = await api.bundle();
  const s = await api.overlayState();
  mode = s.mode === 'expanded' ? 'expanded' : 'compact';
  skillOverlay = s.skillOverlay !== false;
  latest = await api.ingame();
  receivedAt = Date.now();
  lastTopPick = latest && latest.picks[0] ? latest.picks[0].id : null;
  render();
})();
