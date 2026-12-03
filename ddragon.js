// Riot's official static game data ("Data Dragon"): champions, abilities, runes, summoner spells
// and art. Public, no key needed. JSON is cached on disk per game version so the app starts fast
// and works offline after the first run. Item icons are saved locally too (the overlay shows them
// constantly in game, so they shouldn't depend on the network); other images load from Riot's CDN.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const CDN = 'https://ddragon.leagueoflegends.com';

// Stat shards aren't in Data Dragon's rune data.
const SHARDS = {
  5008: 'Adaptive Force', 5005: 'Attack Speed', 5007: 'Ability Haste', 5010: 'Move Speed',
  5001: 'Health Scaling', 5011: 'Health', 5013: 'Tenacity and Slow Resist', 5002: 'Armor', 5003: 'Magic Resist',
};

function createDataDragon(cacheRoot) {
  let version = null;
  const mem = new Map();

  async function getJson(url, file) {
    if (file && fs.existsSync(file)) {
      try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    }
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`Riot data returned ${res.status}`);
    const json = await res.json();
    if (file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(json));
    }
    return json;
  }

  async function latestVersion() {
    if (version) return version;
    try {
      version = (await getJson(`${CDN}/api/versions.json`))[0];
      fs.mkdirSync(cacheRoot, { recursive: true });
      fs.writeFileSync(path.join(cacheRoot, 'version.txt'), version);
    } catch {
      // Offline: fall back to the last version we downloaded.
      version = fs.existsSync(path.join(cacheRoot, 'version.txt')) ? fs.readFileSync(path.join(cacheRoot, 'version.txt'), 'utf8').trim() : null;
      if (!version) throw new Error("Couldn't reach Riot's data server. Check your internet connection.");
    }
    return version;
  }

  // Asks Riot again which patch is live. Returns true when it changed since the last look, so the
  // app can pick up a new patch without being restarted.
  async function refreshVersion() {
    const before = version;
    let latest;
    try {
      latest = (await getJson(`${CDN}/api/versions.json`))[0];
    } catch {
      return false; // offline: keep what we have
    }
    if (!latest || latest === before) return false;
    version = latest;
    try {
      fs.mkdirSync(cacheRoot, { recursive: true });
      fs.writeFileSync(path.join(cacheRoot, 'version.txt'), version);
    } catch {}
    return !!before;
  }

  async function cached(name, url) {
    const v = await latestVersion();
    const key = `${v}:${name}`;
    if (!mem.has(key)) mem.set(key, await getJson(url(v), path.join(cacheRoot, v, `${name}.json`)));
    return mem.get(key);
  }

  // Everything the app needs on start, in one compact bundle.
  async function bundle() {
    const v = await latestVersion();
    const [champs, runes, spells, itemJson] = await Promise.all([
      cached('champion', (ver) => `${CDN}/cdn/${ver}/data/en_US/champion.json`),
      cached('runesReforged', (ver) => `${CDN}/cdn/${ver}/data/en_US/runesReforged.json`),
      cached('summoner', (ver) => `${CDN}/cdn/${ver}/data/en_US/summoner.json`),
      itemData(),
    ]);
    const champions = Object.values(champs.data).map((c) => ({
      id: c.id,
      key: Number(c.key),
      name: c.name,
      title: c.title,
      tags: c.tags,
      info: c.info,
      partype: c.partype,
      stats: { attackrange: c.stats.attackrange },
      icon: `${CDN}/cdn/${v}/img/champion/${c.image.full}`,
      loading: `${CDN}/cdn/img/champion/loading/${c.id}_0.jpg`,
      splash: `${CDN}/cdn/img/champion/splash/${c.id}_0.jpg`,
    })).sort((a, b) => a.name.localeCompare(b.name));

    const perks = {};
    const styles = runes.map((s) => {
      perks[s.id] = { id: s.id, name: s.name, icon: `${CDN}/cdn/img/${s.icon}`, style: true };
      return {
        id: s.id,
        name: s.name,
        icon: `${CDN}/cdn/img/${s.icon}`,
        slots: s.slots.map((slot) => slot.runes.map((r) => {
          perks[r.id] = { id: r.id, name: r.name, icon: `${CDN}/cdn/img/${r.icon}`, desc: r.shortDesc, styleId: s.id };
          return r.id;
        })),
      };
    });
    for (const [id, name] of Object.entries(SHARDS)) perks[id] = { id: Number(id), name, shard: true };

    const summonerSpells = {};
    for (const s of Object.values(spells.data)) summonerSpells[s.key] = { name: s.name, icon: `${CDN}/cdn/${v}/img/spell/${s.image.full}` };

    const items = {};
    const missing = [];
    for (const [id, it] of Object.entries(itemJson.data)) {
      if (!it.maps?.['11']) continue;
      const remote = `${CDN}/cdn/${v}/img/item/${it.image.full}`;
      const local = path.join(cacheRoot, v, 'img', 'item', it.image.full);
      const have = fs.existsSync(local);
      if (!have) missing.push({ remote, local });
      items[id] = { name: it.name, gold: it.gold?.total || 0, icon: have ? pathToFileURL(local).href : remote };
    }
    saveIcons(missing); // in the background; used from the next start

    return { version: v, champions, styles, perks, summonerSpells, items, profileIconBase: `${CDN}/cdn/${v}/img/profileicon/` };
  }

  // Saves images locally, a few at a time, without holding anything up.
  let saving = false;
  async function saveIcons(list) {
    if (saving || !list.length) return;
    saving = true;
    const queue = list.slice();
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          const res = await fetch(job.remote, { signal: AbortSignal.timeout(15000) });
          if (!res.ok) continue;
          fs.mkdirSync(path.dirname(job.local), { recursive: true });
          fs.writeFileSync(job.local, Buffer.from(await res.arrayBuffer()));
        } catch {}
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    saving = false;
  }

  // Riot's full item data (stats, tags, descriptions), used by the build advisor.
  function itemData() {
    return cached('item', (ver) => `${CDN}/cdn/${ver}/data/en_US/item.json`);
  }

  // Full details for one champion: abilities, tips, lore.
  async function champion(id) {
    const v = await latestVersion();
    const json = await cached(`champion-${id}`, (ver) => `${CDN}/cdn/${ver}/data/en_US/champion/${encodeURIComponent(id)}.json`);
    const c = json.data[id];
    const strip = (s) => String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    return {
      id: c.id,
      name: c.name,
      title: c.title,
      lore: c.lore,
      tags: c.tags,
      info: c.info,
      partype: c.partype,
      allytips: c.allytips || [],
      enemytips: c.enemytips || [],
      passive: { key: 'P', name: c.passive.name, desc: strip(c.passive.description), icon: `${CDN}/cdn/${v}/img/passive/${c.passive.image.full}` },
      spells: c.spells.map((s, i) => ({
        key: 'QWER'[i],
        name: s.name,
        desc: strip(s.description),
        cooldown: s.cooldownBurn,
        cooldowns: s.cooldown || [],
        maxrank: s.maxrank,
        cost: s.costBurn,
        icon: `${CDN}/cdn/${v}/img/spell/${s.image.full}`,
      })),
    };
  }

  return { bundle, champion, itemData, latestVersion, refreshVersion };
}

module.exports = { createDataDragon, CDN };
