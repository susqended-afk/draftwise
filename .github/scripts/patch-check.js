// New League patch check, run by .github/workflows/patch-watch.yml.
//
// DraftWise reads Riot's live data while it runs (champions, items, runes, TFT), so a new patch
// reaches installed copies without a new release. This script makes sure that still works on the
// patch Riot just shipped: it loads the new data through the app's own code (ddragon.js,
// advisor.js, kits.js, personal.js, opgg.js) and checks the results look sane, then writes a short
// report of what the patch added or removed.
//
//   node .github/scripts/patch-check.js [--force]
//
// Reads and updates .github/patch.json ({ "version": "16.24.1" }). Writes the report to
// patch-report.md and, on GitHub Actions, the outputs changed, version, patch and ok.
// Exits 1 when a check fails.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const STATE = path.join(ROOT, '.github', 'patch.json');
const REPORT = path.join(ROOT, 'patch-report.md');
const CDN = 'https://ddragon.leagueoflegends.com';

const { createDataDragon } = require(path.join(ROOT, 'ddragon.js'));
const { prepareItems, isStarter } = require(path.join(ROOT, 'advisor.js'));
const { analyzeKit } = require(path.join(ROOT, 'kits.js'));
const { supportItemIds } = require(path.join(ROOT, 'personal.js'));
const { PETS } = require(path.join(ROOT, 'opgg.js'));
const offmeta = require(path.join(ROOT, 'offmeta.js'));

const short = (v) => String(v).split('.').slice(0, 2).join('.');

async function json(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      return await res.json();
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

// Summoner's Rift items a player can buy (what the app recommends and reads from scoreboards).
function riftItems(itemJson) {
  const out = {};
  for (const [id, it] of Object.entries(itemJson.data)) {
    if (!it.maps?.['11'] || Number(id) > 99999 || !it.gold?.purchasable || it.inStore === false || it.hideFromAll) continue;
    out[id] = it;
  }
  return out;
}

async function main() {
  const force = process.argv.includes('--force');
  const latest = (await json(`${CDN}/api/versions.json`))[0];
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(STATE, 'utf8')).version || null; } catch {}

  const out = (k, v) => process.env.GITHUB_OUTPUT && fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
  const changed = latest !== previous;
  out('changed', changed);
  out('version', latest);
  out('patch', short(latest));
  if (!changed && !force) {
    console.log(`Still on ${latest}: nothing to do.`);
    return;
  }
  console.log(`Patch ${previous || '(none recorded)'} -> ${latest}`);

  const problems = [];
  const check = (ok, msg) => { if (!ok) problems.push(msg); return ok; };

  // ---- The app's own loading code, on the new patch ----
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-ddragon-'));
  const dd = createDataDragon(cache);
  let bundle = null;
  let itemJson = null;
  try {
    [bundle, itemJson] = await Promise.all([dd.bundle(), dd.itemData()]);
  } catch (e) {
    problems.push(`The app couldn't load the patch's data: ${e.message}`);
  }

  const lines = [];
  if (bundle && itemJson) {
    check(bundle.version === latest, `Loaded ${bundle.version}, expected ${latest}`);
    check(bundle.champions.length >= 160, `Only ${bundle.champions.length} champions loaded`);
    check(bundle.styles.length >= 5, `Only ${bundle.styles.length} rune trees loaded`);
    check(Object.keys(bundle.summonerSpells).length >= 9, 'Summoner spells missing');

    // Build advisor: finished items and boots it can recommend.
    let pool = [];
    try {
      ({ pool } = prepareItems(itemJson));
    } catch (e) {
      problems.push(`The build advisor failed on the new items: ${e.message}`);
    }
    const boots = pool.filter((i) => i.boots);
    check(pool.length - boots.length >= 60, `Build advisor sees only ${pool.length - boots.length} finished items`);
    check(boots.length >= 5, `Build advisor sees only ${boots.length} boots`);

    const rift = riftItems(itemJson);
    const starters = Object.entries(rift).filter(([, it]) => isStarter(it)).map(([id, it]) => `${it.name} (${id})`);
    check(starters.length >= 5, `Only ${starters.length} starting items found (Doran's, potions...)`);
    const support = supportItemIds(itemJson);
    check(support.length >= 1, 'No support item found (Lane + GoldPer tags): role detection in match history needs it');
    for (const id of Object.keys(PETS)) check(itemJson.data[id], `Jungle pet ${id} (${PETS[id]}) is gone from the item data: update PETS in opgg.js`);

    // Curated off-meta builds (offmeta.js): every keyword must name exactly one item this patch sells.
    for (const [champ, list] of Object.entries(offmeta)) {
      for (const ob of list) {
        for (const kw of ob.itemKeywords) {
          const hits = pool.filter((it) => it.name.toLowerCase().includes(kw.toLowerCase())).map((it) => it.name);
          check(hits.length === 1, `offmeta.js ${champ} "${ob.label}": "${kw}" matches ${hits.length ? hits.join(' / ') : 'no item'} this patch`);
        }
      }
    }
    // Upgraded items OP.GG lists (Fimbulwinter...) must lead back to an item you can buy. The support
    // item's quest upgrades (Runic Compass -> Bounty of Worlds) are earned, not bought: skipped.
    for (const [id, it] of Object.entries(itemJson.data)) {
      if (it.maps?.['11'] && it.specialRecipe && !it.gold?.purchasable && !(it.tags || []).includes('Lane')) check(itemJson.data[it.specialRecipe]?.gold?.purchasable, `${it.name} (${id}) upgrades from ${it.specialRecipe}, which can't be bought: builds would show it`);
    }

    // Every champion's kit reads (abilities -> damage types, healing, crowd control).
    const kitErrors = [];
    for (const c of bundle.champions) {
      try {
        const kit = analyzeKit(await dd.champion(c.id), c);
        if (!kit) kitErrors.push(c.name);
      } catch (e) {
        kitErrors.push(`${c.name} (${e.message})`);
      }
    }
    check(!kitErrors.length, `Champion kits that failed to read: ${kitErrors.join(', ')}`);

    // TFT set data the TFT tab loads.
    for (const n of ['tft-champion', 'tft-trait', 'tft-item']) {
      try {
        const d = await json(`${CDN}/cdn/${latest}/data/en_US/${n}.json`);
        check(Object.keys(d.data || {}).length > 0, `${n}.json is empty`);
      } catch (e) {
        problems.push(`TFT ${n}.json didn't load: ${e.message}`);
      }
    }

    // ---- What changed since the last patch ----
    if (previous) {
      try {
        const [oldItems, oldChamps] = await Promise.all([
          json(`${CDN}/cdn/${previous}/data/en_US/item.json`),
          json(`${CDN}/cdn/${previous}/data/en_US/champion.json`),
        ]);
        const before = riftItems(oldItems);
        const added = Object.keys(rift).filter((id) => !before[id]).map((id) => `${rift[id].name} (${id}, ${rift[id].gold?.total || 0}g)`);
        const removed = Object.keys(before).filter((id) => !rift[id]).map((id) => `${before[id].name} (${id})`);
        const oldIds = new Set(Object.keys(oldChamps.data));
        const newChamps = bundle.champions.filter((c) => !oldIds.has(c.id)).map((c) => c.name);
        lines.push(`**Changes since ${previous}**`, '');
        lines.push(`- New champions: ${newChamps.length ? newChamps.join(', ') : 'none'}`);
        lines.push(`- New items: ${added.length ? added.join(', ') : 'none'}`);
        lines.push(`- Removed items: ${removed.length ? removed.join(', ') : 'none'}`);
        lines.push('');
      } catch (e) {
        lines.push(`(Couldn't compare with ${previous}: ${e.message})`, '');
      }
    }
    lines.push(`**What the app sees on ${latest}**`, '');
    lines.push(`- ${bundle.champions.length} champions, all kits read: ${kitErrors.length ? 'no' : 'yes'}`);
    lines.push(`- ${pool.length - boots.length} finished items and ${boots.length} boots in the build advisor`);
    lines.push(`- Starting items (sold first when the bag is full): ${starters.join(', ')}`);
    lines.push(`- Support items: ${support.map((id) => `${itemJson.data[id].name} (${id})`).join(', ')}`);
    lines.push('');
  }

  const ok = problems.length === 0;
  const head = ok
    ? `Patch ${short(latest)} (${latest}) is live. DraftWise loads it on its own: installed copies pick it up within 30 minutes, no release needed.`
    : `Patch ${short(latest)} (${latest}) is live, and some of DraftWise's checks failed on it. Installed copies will still load the new data, but the parts below need a fix and a new release.`;
  const report = [head, '', ...(ok ? [] : ['**Needs fixing**', '', ...problems.map((p) => `- ${p}`), '']), ...lines].join('\n');
  fs.writeFileSync(REPORT, report);
  console.log(report);

  fs.writeFileSync(STATE, JSON.stringify({ version: latest, checked: new Date().toISOString().slice(0, 10), ok }, null, 2) + '\n');
  out('ok', ok);
  fs.rmSync(cache, { recursive: true, force: true });
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
