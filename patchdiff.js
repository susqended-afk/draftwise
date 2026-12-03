// What changed this patch for every champion and item, worked out by comparing Riot's game data
// with the previous patch: base stats, cooldowns and costs from Data Dragon, ability values
// (damage, healing, ratios...) from CommunityDragon's copy of the game files, and item prices,
// stats and text. Computed once per patch in the background and saved to disk.

const fs = require('fs');
const path = require('path');

const DD = 'https://ddragon.leagueoflegends.com';
const CD = 'https://raw.communitydragon.org';

const STAT_LABELS = {
  hp: 'Health', hpperlevel: 'Health per level', mp: 'Mana', mpperlevel: 'Mana per level',
  movespeed: 'Move speed', armor: 'Armor', armorperlevel: 'Armor per level',
  spellblock: 'Magic resist', spellblockperlevel: 'Magic resist per level', attackrange: 'Attack range',
  hpregen: 'Health regen', hpregenperlevel: 'Health regen per level', mpregen: 'Mana regen',
  mpregenperlevel: 'Mana regen per level', crit: 'Crit', critperlevel: 'Crit per level',
  attackdamage: 'Attack damage', attackdamageperlevel: 'Attack damage per level',
  attackspeedperlevel: 'Attack speed per level', attackspeed: 'Attack speed',
};

const json = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
};
const round = (n) => Math.round(n * 1000) / 1000;
const sum = (xs) => xs.reduce((a, b) => a + (Number(b) || 0), 0);
const fmtList = (xs) => (xs.every((x) => x === xs[0]) ? String(xs[0]) : xs.join('/'));
const words = (s) => String(s).replace(/_/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
const ABBR = { AS: 'attack speed', MS: 'move speed', AD: 'AD', AP: 'AP', HP: 'HP', BHP: 'bonus HP', MHP: 'max HP', BAD: 'bonus AD', TAD: 'total AD', CC: 'CC', Dmg: 'damage', Dur: 'duration', Pct: 'percent' };
const sentence = (s) => {
  const w = words(s).split(' ').map((x) => ABBR[x] || (/^[A-Z]{2,4}$/.test(x) ? x : x.toLowerCase())).join(' ');
  return w.charAt(0).toUpperCase() + w.slice(1);
};
// Ratios and percentages are stored as fractions (0.3 = 30%); durations and timers aren't.
const asPercent = (name, xs) => !/duration|time|delay|cooldown|seconds|range|radius/i.test(name) && xs.every((x) => x > 0 && x < 1);
const fmtValues = (name, xs, pct) => (pct ? fmtList(xs.map((x) => `${round(x * 100)}%`)) : fmtList(xs));

// Higher is better unless the name says it's a cost, a wait or a cooldown.
function direction(name, before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === after) return 'neutral';
  const n = name.toLowerCase();
  if (/cooldown|cost|mana|delay|cast ?time|windup|channel/.test(n)) return after < before ? 'buff' : 'nerf';
  if (/damage|dmg|ratio|heal|shield|bonus|range|speed|amount|percent|scaling|armor|resist|attack|health|slow|stun|root|sleep|duration|radius|width|power|gold|regen|crit|lethality|haste|steal|vamp|as$|ms$/.test(n)) return after > before ? 'buff' : 'nerf';
  return 'neutral';
}

function verdict(changes) {
  const buffs = changes.filter((c) => c.dir === 'buff').length;
  const nerfs = changes.filter((c) => c.dir === 'nerf').length;
  if (buffs && !nerfs) return 'buff';
  if (nerfs && !buffs) return 'nerf';
  return 'adjusted';
}

// Ability values from the game files: { spellName: { valueName: [rank1..] } }
function spellValues(bin) {
  const out = {};
  for (const [key, v] of Object.entries(bin || {})) {
    const spell = v && v.mSpell;
    if (!spell) continue;
    const name = key.split('/').pop();
    const vals = {};
    for (const dv of spell.DataValues || spell.mDataValues || []) {
      const name = dv && (dv.name || dv.mName);
      const values = dv && (dv.values || dv.mValues);
      if (name && Array.isArray(values)) vals[name] = values.slice(1, 6).map(round);
    }
    if (Object.keys(vals).length) out[name] = { ...(out[name] || {}), ...vals };
  }
  return out;
}

function slotLabel(champId, spellName, slots) {
  const i = slots.findIndex((s) => s.toLowerCase() === spellName.toLowerCase());
  if (i >= 0) return 'QWER'[i];
  const rest = spellName.replace(new RegExp(`^${champId}`, 'i'), '');
  if (/passive/i.test(spellName) || /^P($|[A-Z])/.test(rest)) return 'Passive';
  const slot = rest.match(/^([QWER])($|[A-Z\d])/);
  if (slot) return slot[1];
  return words(rest) || spellName;
}

// Ability values first (what players notice), then cooldowns and costs, then base stats.
function champChanges(id, a, b, binA, binB) {
  const changes = [];
  const stats = [];
  for (const k of Object.keys(a.stats)) {
    if (b.stats[k] === undefined || a.stats[k] === b.stats[k]) continue;
    stats.push({ label: STAT_LABELS[k] || k, from: String(b.stats[k]), to: String(a.stats[k]), dir: a.stats[k] > b.stats[k] ? 'buff' : 'nerf' });
  }
  const meta = [];
  a.spells.forEach((s, i) => {
    const t = b.spells[i];
    if (!t) return;
    const key = 'QWER'[i];
    if (s.cooldownBurn !== t.cooldownBurn) meta.push({ label: `${key} cooldown`, from: t.cooldownBurn, to: s.cooldownBurn, dir: sum(s.cooldown) < sum(t.cooldown) ? 'buff' : 'nerf' });
    if (s.costBurn !== t.costBurn && s.costType === t.costType) meta.push({ label: `${key} cost`, from: t.costBurn, to: s.costBurn, dir: sum(s.cost) < sum(t.cost) ? 'buff' : 'nerf' });
    if (s.rangeBurn !== t.rangeBurn && !/self/i.test(s.rangeBurn + t.rangeBurn)) meta.push({ label: `${key} range`, from: t.rangeBurn, to: s.rangeBurn, dir: sum(s.range) > sum(t.range) ? 'buff' : 'nerf' });
  });
  const slots = a.spells.map((s) => s.id);
  const va = spellValues(binA);
  const vb = spellValues(binB);
  const seen = new Set();
  for (const [spell, vals] of Object.entries(va)) {
    const old = vb[spell];
    if (!old) continue;
    const slot = slotLabel(id, spell, slots);
    const ranks = /^R$/.test(slot) ? 3 : 5;
    for (const [name, now] of Object.entries(vals)) {
      const before = old[name];
      if (!before) continue;
      const x = now.slice(0, ranks);
      const y = before.slice(0, ranks);
      if (x.join() === y.join()) continue;
      const label = `${slot} ${sentence(name)}`;
      if (seen.has(label)) continue;
      seen.add(label);
      const pct = asPercent(name, [...x, ...y]);
      changes.push({ label, from: fmtValues(name, y, pct), to: fmtValues(name, x, pct), dir: direction(name, sum(y), sum(x)) });
    }
  }
  return [...changes, ...meta, ...stats];
}

const stripLines = (html) => String(html || '')
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(stats|passive|active|li|mainText)>/gi, '\n')
  .replace(/<[^>]+>/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
const shape = (l) => l.replace(/[\d.]+/g, '#');
const firstNum = (l) => Number((l.match(/[\d.]+/) || [])[0]);

// Line-by-line comparison of two descriptions: a line whose numbers changed is a value change,
// anything else is a line that was added or removed.
function textChanges(nowHtml, beforeHtml) {
  const changes = [];
  const la = stripLines(nowHtml);
  const lb = stripLines(beforeHtml);
  const added = la.filter((l) => !lb.includes(l));
  const removed = lb.filter((l) => !la.includes(l));
  for (const l of added) {
    const i = removed.findIndex((r) => shape(r) === shape(l));
    if (i >= 0) {
      const r = removed.splice(i, 1)[0];
      const name = l.replace(/[\d.%]+/g, '').trim();
      changes.push({ label: name.slice(0, 60) || 'Value', from: r.slice(0, 160), to: l.slice(0, 160), dir: direction(name, firstNum(r), firstNum(l)) });
    } else {
      changes.push({ label: 'New', from: '', to: l.slice(0, 160), dir: 'neutral' });
    }
  }
  for (const r of removed) changes.push({ label: 'Removed', from: r.slice(0, 160), to: '', dir: 'neutral' });
  return changes;
}

function itemChanges(a, b) {
  const changes = [];
  if (a.gold.total !== b.gold.total) changes.push({ label: 'Cost', from: `${b.gold.total}g`, to: `${a.gold.total}g`, dir: a.gold.total < b.gold.total ? 'buff' : 'nerf' });
  return [...changes, ...textChanges(a.description, b.description)];
}

// Runes: Data Dragon only has their text, so a change shows as the line before and after.
function runeChanges(now, before) {
  const flat = (styles) => {
    const out = {};
    for (const s of styles || []) for (const slot of s.slots || []) for (const r of slot.runes || []) out[r.id] = { name: r.name, text: r.longDesc || r.shortDesc || '' };
    return out;
  };
  const a = flat(now);
  const b = flat(before);
  const out = {};
  for (const [id, r] of Object.entries(a)) {
    const old = b[id];
    // One sentence per line, so only the sentence that changed is shown. Whether a reworded rune
    // got better or worse can't be read from its text, so these are never called buffs or nerfs.
    const lines = (t) => String(t).replace(/([.!?])\s+(?=[A-Z<])/g, '$1<br>');
    const changes = old
      ? textChanges(lines(r.text), lines(old.text)).map((c) => ({ ...c, dir: 'neutral', label: c.from && c.to ? 'Changed' : c.to ? 'Added' : 'Removed' }))
      : [{ label: 'New rune', from: '', to: '', dir: 'neutral' }];
    if (changes.length) out[id] = { name: r.name, verdict: old ? 'adjusted' : 'new', changes };
  }
  return out;
}

// Summoner spells: cooldown and text.
function spellChanges(now, before) {
  const out = {};
  const old = Object.fromEntries(Object.values(before?.data || {}).map((s) => [s.key, s]));
  for (const s of Object.values(now?.data || {})) {
    if (!(s.modes || []).includes('CLASSIC')) continue;
    const t = old[s.key];
    const changes = [];
    if (!t) changes.push({ label: 'New summoner spell', from: '', to: '', dir: 'neutral' });
    else {
      if (s.cooldownBurn !== t.cooldownBurn) changes.push({ label: 'Cooldown', from: `${t.cooldownBurn}s`, to: `${s.cooldownBurn}s`, dir: sum(s.cooldown) < sum(t.cooldown) ? 'buff' : 'nerf' });
      changes.push(...textChanges(s.description, t.description));
    }
    if (changes.length) out[s.key] = { name: s.name, verdict: t ? verdict(changes) : 'new', changes };
  }
  return out;
}

const short = (v) => String(v).split('.').slice(0, 2).join('.');
const RETRY_PARTIAL = 2 * 60 * 60 * 1000;
const MAX_TRIES = 24;

function createPatchDiff(cacheRoot) {
  let pending = null;
  let result = null;

  async function compute() {
    const versions = await json(`${DD}/api/versions.json`);
    const cur = versions[0];
    // Compare with the last version of the previous patch. A hotfix (16.23.2 after 16.23.1) is the
    // same patch: comparing those two would hide everything the patch itself changed.
    const prev = versions.find((v) => short(v) !== short(cur)) || versions[1];
    const file = path.join(cacheRoot, cur, 'patchdiff-v2.json'); // bump when the output changes
    let tries = 0;
    if (fs.existsSync(file)) {
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        // A partial result (ability numbers weren't published yet) is only good for a while. After
        // two days of looking it is kept as it is.
        if (!saved.partial || Date.now() - saved.at < RETRY_PARTIAL || (saved.tries || 0) >= MAX_TRIES) return saved;
        tries = saved.tries || 0;
      } catch {}
    }
    const [fa, fb, ia, ib, ra, rb, sa, sb] = await Promise.all([
      json(`${DD}/cdn/${cur}/data/en_US/championFull.json`),
      json(`${DD}/cdn/${prev}/data/en_US/championFull.json`),
      json(`${DD}/cdn/${cur}/data/en_US/item.json`),
      json(`${DD}/cdn/${prev}/data/en_US/item.json`),
      json(`${DD}/cdn/${cur}/data/en_US/runesReforged.json`).catch(() => null),
      json(`${DD}/cdn/${prev}/data/en_US/runesReforged.json`).catch(() => null),
      json(`${DD}/cdn/${cur}/data/en_US/summoner.json`).catch(() => null),
      json(`${DD}/cdn/${prev}/data/en_US/summoner.json`).catch(() => null),
    ]);
    const champions = {};
    const ids = Object.keys(fa.data);
    const queue = ids.slice();
    let compared = 0;
    let noValues = 0; // champions whose ability numbers for the new patch couldn't be read
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        const a = fa.data[id];
        const b = fb.data[id];
        if (!b) {
          champions[a.key] = { id, name: a.name, verdict: 'new', changes: [{ label: 'New champion', from: '', to: '', dir: 'neutral' }] };
          continue;
        }
        const low = id.toLowerCase();
        const [binA, binB] = await Promise.all([
          json(`${CD}/${short(cur)}/game/data/characters/${low}/${low}.bin.json`).catch(() => null),
          json(`${CD}/${short(prev)}/game/data/characters/${low}/${low}.bin.json`).catch(() => null),
        ]);
        compared++;
        if (!binA) noValues++;
        const changes = champChanges(id, a, b, binA, binB);
        if (changes.length) champions[a.key] = { id, name: a.name, verdict: verdict(changes), changes };
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    const items = {};
    for (const [id, a] of Object.entries(ia.data)) {
      if (!a.maps?.['11'] || !a.gold?.purchasable || a.requiredChampion) continue;
      const b = ib.data[id];
      const changes = b ? itemChanges(a, b) : [{ label: 'New item', from: '', to: '', dir: 'neutral' }];
      if (changes.length) items[id] = { name: a.name, verdict: b ? verdict(changes) : 'new', changes };
    }
    const runes = ra && rb ? runeChanges(ra, rb) : {};
    const spells = sa && sb ? spellChanges(sa, sb) : {};
    // The game files for a new patch can appear a little after the patch itself. Until then the
    // ability numbers can't be compared: say so, and look again later instead of keeping the gap.
    const partial = compared > 0 && noValues / compared > 0.5;
    const out = { version: cur, previous: prev, patch: short(cur), champions, items, runes, spells, partial, tries: tries + 1, at: Date.now() };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(out));
    return out;
  }

  return {
    get() {
      if (result && !(result.partial && (result.tries || 0) < MAX_TRIES && Date.now() - result.at >= RETRY_PARTIAL)) return Promise.resolve(result);
      if (!pending) pending = compute().then((r) => { pending = null; return (result = r); }, (err) => { pending = null; throw err; });
      return pending;
    },
    // What's in memory right now, without starting any work.
    peek: () => result,
    // A new patch arrived (or it's time to look again): forget the answer and work it out afresh.
    reset() {
      result = null;
    },
  };
}

module.exports = { createPatchDiff, champChanges, itemChanges, runeChanges, spellChanges, textChanges, direction };
