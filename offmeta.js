// Curated off-meta / high-elo builds per champion.
// Keys are DDragon champion IDs (e.g. "MasterYi", "MissFortune").
// Each build: { label, note, itemKeywords: [...] }
// itemKeywords are substrings of DDragon item names — matched case-insensitively at runtime,
// so they survive item renames and are never stale beyond removal. Builds with < 2 resolved
// items are silently skipped. All builds carry 4-5 keywords so even 1 retired item still works.
module.exports = {
  // ---- Top Lane ----
  Malphite: [
    { label: 'Full AP One-Shot', note: 'R from fog of war one-shots 3 squishies — best into pure AD comps, Zhonya baits follow-up',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Teemo: [
    { label: 'AP Teemo', note: 'Liandry DoT on every mushroom tick melts tanks — Demonic makes DoT proc even through shields',
      itemKeywords: ['Liandry', 'Demonic', 'Shadowflame', 'Rabadon', 'Void Staff'] },
    { label: 'On-Hit Teemo', note: 'Nashor + Rageblade stack blind poison DoTs every hit — shreds tanks with Kraken true damage',
      itemKeywords: ['Nashor', 'Rageblade', "Wit's End", 'Kraken', 'Terminus'] },
  ],
  Sion: [
    { label: 'AP Sion', note: 'Fully-charged Q one-shots carries — Cosmic Drive haste lets you throw 3 Qs per fight',
      itemKeywords: ['Rod of Ages', 'Cosmic Drive', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Volibear: [
    { label: 'AP Volibear', note: 'Passive heal, W chomp, and ult all scale AP — Malignance shortens ult so it is always up for ganks',
      itemKeywords: ['Malignance', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Mordekaiser: [
    { label: 'Full AP Burst', note: 'Ult + combo one-shots any carry in the isolated realm — Void Staff melts MR stackers',
      itemKeywords: ['Riftmaker', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Quinn: [
    { label: 'Lethality Quinn', note: 'E blind + max armor pen shreds any laner — ult lets you roam globally faster than any jungler',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Garen: [
    { label: 'Infinite HP Garen', note: 'Heartsteel stacks into R execute — the more they ignore you the more damage you do',
      itemKeywords: ['Heartsteel', 'Warmog', 'Titanic Hydra', 'Sunfire', 'Overlord'] },
  ],
  Fiora: [
    { label: 'Crit Fiora', note: 'IE + Kraken — burst vitals crit for massive chunks, spikes at 2 items harder than any bruiser build',
      itemKeywords: ['Infinity Edge', 'Kraken', 'Navori', 'Ravenous Hydra', 'Collector'] },
  ],
  Chogath: [
    { label: 'AP Cho\'Gath', note: 'Each R stack multiplies AP burst — Shadowflame + Rabadon turns a 6-stack R into a 3000-damage one-shot',
      itemKeywords: ['Shadowflame', 'Rabadon', 'Void Staff', 'Riftmaker', 'Zhonya'] },
  ],
  Gragas: [
    { label: 'AP Gragas', note: 'Rocketbelt + E-flash body slam nukes a carry instantly — Zhonya survives the retaliation while barrels tick',
      itemKeywords: ['Rocketbelt', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Tryndamere: [
    { label: 'AP Tryndamere', note: 'E and crits convert to AP damage — Nashor turns every spin into magic burst, unkillable under ult',
      itemKeywords: ['Riftmaker', 'Nashor', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Singed: [
    { label: 'AP Singed', note: 'Fling + Rylai slow + Liandry DoT makes Singed unkillable while melting tanks — Demonic procs through shields',
      itemKeywords: ['Rylai', 'Liandry', 'Demonic', 'Shadowflame', 'Cosmic Drive'] },
  ],
  Darius: [
    { label: 'Lethality Darius', note: '5-stack Hemorrhage + R execute with full armor pen — Hubris stacks per kill to snowball the whole game',
      itemKeywords: ['Eclipse', 'Serpent', 'Hubris', 'Collector', 'Edge of Night'] },
  ],
  Nasus: [
    { label: 'AP Nasus', note: 'W slow scales 135% AP and E shreds magic resist — Liandry makes every stacked Q pulse extra DoT damage',
      itemKeywords: ['Liandry', 'Rylai', 'Demonic', 'Shadowflame', 'Rabadon'] },
  ],

  // ---- Jungle ----
  MasterYi: [
    { label: 'Lethality Yi', note: 'Delete carries through armor with max lethality — Hubris stacks per kill so every reset is stronger than the last',
      itemKeywords: ['Eclipse', 'Youmuu', 'Hubris', 'Collector', 'Edge of Night'] },
  ],
  Shaco: [
    { label: 'AP Shaco', note: 'Box 3-sec fear + clone + Lich Bane proc one-shots squishies from stealth with zero counterplay',
      itemKeywords: ['Rocketbelt', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Hecarim: [
    { label: 'AP Hecarim', note: 'E damage + R knock-up both scale AP — shock-value one-shot after a speed-ult gank through a wall',
      itemKeywords: ['Trinity Force', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Amumu: [
    { label: 'AP Amumu', note: 'W percent magic damage + Liandry stacks melt frontliners who never buy MR against a tank',
      itemKeywords: ['Liandry', 'Rylai', 'Demonic', 'Shadowflame', 'Rabadon'] },
  ],
  Fiddlesticks: [
    { label: "Zhonya's Rush", note: "Ult into Zhonya lets the full 1.5-sec fear channel complete uninterrupted — Void Staff ensures MR stacks don't save them",
      itemKeywords: ['Zhonya', 'Shadowflame', 'Rabadon', 'Void Staff', 'Luden'] },
  ],
  Warwick: [
    { label: 'Trinity Force Bruiser', note: 'Sheen Q proc + W lifesteal = unkillable bruiser that bursts squishies — Black Cleaver shreds armor for the team',
      itemKeywords: ['Trinity Force', 'Ravenous Hydra', "Sterak's Gage", 'Black Cleaver', 'Sundered Sky'] },
  ],
  Twitch: [
    { label: 'AP Twitch', note: 'W poison ticks and R barrage both scale 55% AP each — stealth into the backline and barrage melts an entire team',
      itemKeywords: ['Luden', 'Rabadon', 'Void Staff', 'Lich Bane', 'Shadowflame'] },
  ],
  Nunu: [
    { label: 'AP Nunu', note: 'Snowball slow + W chomp scale AP, R channel melts for 3 full seconds — Rylai keeps every target inside the blizzard',
      itemKeywords: ['Rylai', 'Liandry', 'Rabadon', 'Demonic', 'Void Staff'] },
  ],
  Graves: [
    { label: 'Full Lethality Graves', note: 'All four buckshot pellets with max armor pen — shreds any carry at medium range before they can react',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Khazix: [
    { label: 'Max Lethality Kha\'Zix', note: 'Evolved Q deletes isolated targets with full armor pen — each evolved ability adds 5 bonus lethality on top',
      itemKeywords: ['Eclipse', 'Youmuu', 'Hubris', 'Edge of Night', 'Collector'] },
  ],
  Evelynn: [
    { label: 'AP Evelynn', note: 'Last Caress executes at 30% HP for 200% damage — Shadowflame passive amplifies charm + W + execute to one-shot any carry',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Rengar: [
    { label: 'Lethality Rengar', note: 'Ferocity Q burst from stealth one-shots any ADC — Collector execute procs off the Q hit at under 5% HP',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Nidalee: [
    { label: 'AP Nidalee', note: 'Empowered spear on a low-HP target deals 200% bonus damage — Shadowflame passive ensures maximum amplification on every spear hit',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],

  // ---- Mid ----
  Fizz: [
    { label: 'Trinity + Lich Bane', note: 'Q + Sheen proc + W hybrid burst shreds even armor-stacking tanks better than pure AP',
      itemKeywords: ['Trinity Force', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Leblanc: [
    { label: 'Lethality LeBlanc', note: 'Armor pen bypasses Banshee and MR stacking — deletes AD carries who itemize any defensive item',
      itemKeywords: ['Eclipse', 'Collector', 'Serpent', 'Edge of Night', 'Youmuu'] },
  ],
  Katarina: [
    { label: 'AP Burst', note: 'Rocketbelt + Shunpo resets stack Shadowflame procs every reset — every dagger pickup reactivates passive burst',
      itemKeywords: ['Rocketbelt', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
    { label: 'AD Katarina', note: 'Shunpo scales AD — Eclipse sustain and Profane Hydra cleave make you tanky through every reset chain',
      itemKeywords: ['Eclipse', 'Ravenous Hydra', 'Collector', 'Serpent', 'Edge of Night'] },
  ],
  Sylas: [
    { label: 'AP Burst Sylas', note: 'Luden proc on Q chain + stolen ult combo melts carries before they process what happened',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Zed: [
    { label: 'Full Lethality', note: 'Max armor pen — ult + combo deletes any carry, Hubris stacks on every kill to snowball the whole game',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Hubris', 'Collector'] },
  ],
  Malzahar: [
    { label: 'Tank Shred Malzahar', note: 'DoT pool + Liandry ticks + Rylai + suppress = safely melts tanks while they cannot move or fight back',
      itemKeywords: ['Liandry', 'Rylai', 'Demonic', 'Shadowflame', 'Void Staff'] },
  ],
  Viktor: [
    { label: 'Rocketbelt Rush', note: 'Rocketbelt burst + E slow = insane kill pressure at 1 item — strongest early spike Viktor path this patch',
      itemKeywords: ['Rocketbelt', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  TwistedFate: [
    { label: 'AP TF', note: 'Gold Card stun into Q + passive proc one-shots at 2 items — global ult means enemies can never splitpush safely',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Veigar: [
    { label: 'One-Shot Veigar', note: 'W cage stun into Q + E + R one-shots any carry at 400 AP — infinite AP stacking means you only get stronger each game',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Talon: [
    { label: 'Full Lethality Talon', note: 'Fastest roaming assassin — 3-ability combo one-shots any squishy, vanish with W before retaliation lands',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Edge of Night', 'Collector'] },
  ],
  Akali: [
    { label: 'Lethality Akali', note: 'AD ratio on passive + Q means lethality outdamages pure AP into armor stackers — more consistent 2-item spike',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Edge of Night', 'Ravenous Hydra'] },
  ],
  Kassadin: [
    { label: 'AP Burst Kassadin', note: 'R spam at level 16 is unstoppable — every blink procs Lich Bane, Rabadon doubles the output across 30 charges per fight',
      itemKeywords: ['Luden', 'Shadowflame', 'Lich Bane', 'Rabadon', 'Void Staff'] },
  ],

  // ---- ADC ----
  MissFortune: [
    { label: 'Lethality MF', note: 'E + Bullet Time shreds backline through armor — Eclipse sustain keeps you alive long enough to channel the full ult',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Vayne: [
    { label: 'On-Hit Vayne', note: 'W true damage every 3rd AA plus on-hit = highest DPS vs tanks in the game — Kraken procs true damage too',
      itemKeywords: ['Kraken', 'Rageblade', "Wit's End", 'Ruined King', 'Terminus'] },
    { label: 'Lethality Vayne', note: 'True damage + armor pen decimates squishies — stronger early spike than on-hit, Collector executes before W triggers',
      itemKeywords: ['Eclipse', 'Collector', 'Ravenous Hydra', 'Serpent', 'Youmuu'] },
  ],
  KogMaw: [
    { label: 'Full On-Hit Kog', note: 'W doubles attack range + triggers on-hit every AA — highest sustained DPS in the game, 4 on-hit procs per second',
      itemKeywords: ['Kraken', 'Rageblade', "Wit's End", 'Ruined King', 'Terminus'] },
    { label: 'AP Kog (Bot)', note: 'W and R both scale heavily AP — R poke does disgusting damage from 1300 range across the entire map',
      itemKeywords: ['Luden', 'Rylai', 'Rabadon', 'Void Staff', 'Demonic'] },
  ],
  Ezreal: [
    { label: 'AP Ezreal', note: 'Q scales 105% AP + Lich Bane proc — long-range burst poke that one-shots squishies from across the map safely',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Lich Bane', 'Void Staff'] },
  ],
  Jinx: [
    { label: 'Lethality Jinx', note: 'Rockets + armor pen shreds in teamfights — Collector execute triggers off Super Mega Death Rocket at under 5% HP',
      itemKeywords: ['Eclipse', 'Youmuu', 'Collector', 'Serpent', 'Edge of Night'] },
  ],
  Jhin: [
    { label: 'Lethality Jhin', note: '4th shot crits naturally — full lethality gives 25% more damage on shots 1-3 and outperforms crit builds before first recall',
      itemKeywords: ['Eclipse', 'Youmuu', 'Collector', 'Serpent', 'Edge of Night'] },
  ],
  Tristana: [
    { label: 'AP Tristana', note: 'E charge explosion scales 100% AP — double bomb with W reset one-shots any carry under any turret at 3 items',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Xayah: [
    { label: 'Lethality Xayah', note: 'Feathers return hits all blades with armor pen — five-feather setup deletes any carry without crit RNG variance',
      itemKeywords: ['Eclipse', 'Youmuu', 'Collector', 'Serpent', 'Edge of Night'] },
  ],

  // ---- Support ----
  Senna: [
    { label: 'Lethality Senna', note: 'Long-range poke + execute proc — solo carry potential with 700-range autos, strongest 1v9 Senna path in high elo',
      itemKeywords: ['Eclipse', 'Collector', 'Youmuu', 'Serpent', 'Edge of Night'] },
    { label: 'Crit Senna', note: 'Soul stacking + IE + Statik = infinite scaling DPS — Navori reduces ult cooldown so you Q every 10 seconds late game',
      itemKeywords: ['Statik', 'Infinity Edge', 'Kraken', 'Navori', 'Ravenous Hydra'] },
  ],
  Brand: [
    { label: 'Tank Shred Brand', note: 'Passive + Liandry DoT chain melts percent HP — far better into 3-frontliner comps than burst builds',
      itemKeywords: ['Liandry', 'Rylai', 'Demonic', 'Shadowflame', 'Void Staff'] },
  ],
  Zyra: [
    { label: 'Liandry DoT', note: 'Plants + root ensure Liandry ticks constantly — Rylai root means every DoT tick continues uninterrupted',
      itemKeywords: ['Liandry', 'Rylai', 'Demonic', 'Shadowflame', 'Void Staff'] },
  ],
  Lux: [
    { label: 'Horizon Focus One-Shot', note: 'Horizon passive on bound/slowed targets + Luden = instant 1500-range kills before carry can react or flash',
      itemKeywords: ['Luden', 'Horizon Focus', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Blitzcrank: [
    { label: 'AP Blitzcrank', note: 'W speed + static field silence + Lich Bane — hook into knock-up into empowered AA one-shots any squishy',
      itemKeywords: ['Malignance', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Zhonya'] },
  ],
  Thresh: [
    { label: 'AP Thresh', note: 'Soul collection scales infinitely — Shadowflame burst turns the support slot into a second AP carry with no build cap',
      itemKeywords: ['Shadowflame', 'Rabadon', 'Void Staff', 'Luden', 'Zhonya'] },
  ],
  Nami: [
    { label: 'AP Nami', note: 'Empowered AAs proc Lich Bane after E buff — W heal scales AP massively and Tidal Wave damage is disgusting at 500 AP',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Lich Bane'] },
  ],
  Seraphine: [
    { label: 'AP Seraphine', note: 'Double-cast passive turns every ability into AoE — Echo Q + Luden procs delete entire teams from 800 range',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
};
