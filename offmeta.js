// Curated off-meta builds per champion: ideas players use outside the usual build. Unlike every
// other build in DraftWise these are not from game data, and the app labels them OFF-META.
// Keys are DDragon champion IDs (e.g. "MasterYi", "MissFortune").
// Each build: { label, note, itemKeywords: [...] }
// itemKeywords are substrings of DDragon item names, matched case-insensitively at runtime against
// the items this patch sells. Builds with fewer than 2 resolved items are skipped. Each keyword
// must name exactly one item: .github/scripts/patch-check.js fails when one matches none or several.
// Notes say what the build is for, in plain words; they make no claims about numbers or ratios.
module.exports = {
  // ---- Top Lane ----
  Malphite: [
    { label: 'Full AP One-Shot', note: 'Unstoppable Force as a burst combo: ability power instead of armor. Best into teams that deal mostly physical damage.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Teemo: [
    { label: 'AP Teemo', note: 'Damage over time from poison and mushrooms, with burn items that are strong against tanks.',
      itemKeywords: ['Liandry', 'Blackfire Torch', 'Shadowflame', 'Rabadon', 'Void Staff'] },
    { label: 'On-Hit Teemo', note: 'Attack-speed and on-hit items so every basic attack adds poison and extra damage.',
      itemKeywords: ['Nashor', 'Rageblade', "Wit's End", 'Kraken', 'Terminus'] },
  ],
  Sion: [
    { label: 'AP Sion', note: 'Ability power so a charged Decimating Smash bursts carries, instead of the usual tank build.',
      itemKeywords: ['Rod of Ages', 'Cosmic Drive', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Volibear: [
    { label: 'AP Volibear', note: 'Ability power and haste for more damage from his abilities and more frequent ultimates.',
      itemKeywords: ['Malignance', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Mordekaiser: [
    { label: 'Full AP Burst', note: 'Pure damage instead of health items: kill a carry inside Realm of Death before help arrives.',
      itemKeywords: ['Riftmaker', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Quinn: [
    { label: 'Lethality Quinn', note: 'Armor penetration for roaming and picking off squishy targets.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Garen: [
    { label: 'Infinite HP Garen', note: 'Stack health and win long fights; good into teams that lack sustained damage.',
      itemKeywords: ['Heartsteel', 'Warmog', 'Titanic Hydra', 'Sunfire', 'Overlord'] },
  ],
  Fiora: [
    { label: 'Crit Fiora', note: 'Critical strike items for bigger damage in short trades.',
      itemKeywords: ['Infinity Edge', 'Kraken', 'Navori', 'Ravenous Hydra', 'Collector'] },
  ],
  Chogath: [
    { label: 'AP Cho\'Gath', note: 'Ability power for burst from Rupture, Feral Scream and Feast instead of a tank build.',
      itemKeywords: ['Shadowflame', 'Rabadon', 'Void Staff', 'Riftmaker', 'Zhonya'] },
  ],
  Gragas: [
    { label: 'AP Gragas', note: 'Burst a carry with body slam into barrel, then use Zhonya\'s to survive.',
      itemKeywords: ['Rocketbelt', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Tryndamere: [
    { label: 'AP Tryndamere', note: 'An unusual ability-power build around Spinning Slash and on-hit magic damage.',
      itemKeywords: ['Riftmaker', 'Nashor', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Singed: [
    { label: 'AP Singed', note: 'Burn and slow items that make Poison Trail and Mega Adhesive deal more damage over time.',
      itemKeywords: ['Rylai', 'Liandry', 'Blackfire Torch', 'Shadowflame', 'Cosmic Drive'] },
  ],
  Darius: [
    { label: 'Lethality Darius', note: 'Armor penetration for faster kills with Noxian Guillotine on squishy teams.',
      itemKeywords: ['Eclipse', 'Serpent', 'Hubris', 'Collector', 'Edge of Night'] },
  ],
  Nasus: [
    { label: 'AP Nasus', note: 'Ability power for Wither and Spirit Fire with burn items, instead of stacking Siphoning Strike.',
      itemKeywords: ['Liandry', 'Rylai', 'Blackfire Torch', 'Shadowflame', 'Rabadon'] },
  ],

  // ---- Jungle ----
  MasterYi: [
    { label: 'Lethality Yi', note: 'Armor penetration to kill squishy carries quickly and reset with Alpha Strike.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Hubris', 'Collector', 'Edge of Night'] },
  ],
  Shaco: [
    { label: 'AP Shaco', note: 'Ability power for boxes and Two-Shiv Poison, burst from stealth.',
      itemKeywords: ['Rocketbelt', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Hecarim: [
    { label: 'AP Hecarim', note: 'Ability power for burst on engage instead of the usual bruiser build.',
      itemKeywords: ['Trinity Force', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Amumu: [
    { label: 'AP Amumu', note: 'Despair and burn items to melt frontline champions in long fights.',
      itemKeywords: ['Liandry', 'Rylai', 'Blackfire Torch', 'Shadowflame', 'Rabadon'] },
  ],
  Fiddlesticks: [
    { label: "Zhonya's Rush", note: 'Zhonya\'s early so you survive jumping in with Crowstorm.',
      itemKeywords: ['Zhonya', 'Shadowflame', 'Rabadon', 'Void Staff', 'Luden'] },
  ],
  Warwick: [
    { label: 'Trinity Force Bruiser', note: 'Bruiser items for duelling and staying alive in fights.',
      itemKeywords: ['Trinity Force', 'Ravenous Hydra', "Sterak's Gage", 'Black Cleaver', 'Sundered Sky'] },
  ],
  Twitch: [
    { label: 'AP Twitch', note: 'Ability power for Venom Cask and Contaminate burst instead of attack damage.',
      itemKeywords: ['Luden', 'Rabadon', 'Void Staff', 'Lich Bane', 'Shadowflame'] },
  ],
  Nunu: [
    { label: 'AP Nunu', note: 'Ability power for snowball ganks and Absolute Zero damage.',
      itemKeywords: ['Rylai', 'Liandry', 'Rabadon', 'Blackfire Torch', 'Void Staff'] },
  ],
  Graves: [
    { label: 'Full Lethality Graves', note: 'Armor penetration for burst on squishy targets.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Khazix: [
    { label: 'Max Lethality Kha\'Zix', note: 'All-in armor penetration for killing isolated targets.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Hubris', 'Edge of Night', 'Collector'] },
  ],
  Evelynn: [
    { label: 'AP Evelynn', note: 'Burst ability power for one-shot ganks from stealth.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Rengar: [
    { label: 'Lethality Rengar', note: 'Armor penetration for one-shots out of brush.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Nidalee: [
    { label: 'AP Nidalee', note: 'Ability power for long-range spear poke and cougar-form burst.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],

  // ---- Mid ----
  Fizz: [
    { label: 'Trinity + Lich Bane', note: 'Spellblade items for hybrid burst with basic attacks between abilities.',
      itemKeywords: ['Trinity Force', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Leblanc: [
    { label: 'Lethality LeBlanc', note: 'Attack damage and armor penetration, useful when the enemy stacks magic resist.',
      itemKeywords: ['Eclipse', 'Collector', 'Serpent', 'Edge of Night', 'Youmuu'] },
  ],
  Katarina: [
    { label: 'AP Burst', note: 'Ability power burst for reset chains in teamfights.',
      itemKeywords: ['Rocketbelt', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
    { label: 'AD Katarina', note: 'Attack damage and lethality instead of ability power.',
      itemKeywords: ['Eclipse', 'Ravenous Hydra', 'Collector', 'Serpent', 'Edge of Night'] },
  ],
  Sylas: [
    { label: 'AP Burst Sylas', note: 'Full burst instead of bruiser items, for killing carries with stolen ultimates.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Zhonya', 'Void Staff'] },
  ],
  Zed: [
    { label: 'Full Lethality', note: 'Maximum armor penetration for killing carries with Death Mark.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Hubris', 'Collector'] },
  ],
  Malzahar: [
    { label: 'Tank Shred Malzahar', note: 'Burn and slow items for damage over time against tanky teams.',
      itemKeywords: ['Liandry', 'Rylai', 'Blackfire Torch', 'Shadowflame', 'Void Staff'] },
  ],
  Viktor: [
    { label: 'Rocketbelt Rush', note: 'Rocketbelt first for an early dash and kill pressure.',
      itemKeywords: ['Rocketbelt', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  TwistedFate: [
    { label: 'AP TF', note: 'Burst ability power for picks with Gold Card and Destiny.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Veigar: [
    { label: 'One-Shot Veigar', note: 'Pure burst on top of Phenomenal Evil stacks.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Talon: [
    { label: 'Full Lethality Talon', note: 'Maximum armor penetration for roaming and picking off squishy targets.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Edge of Night', 'Collector'] },
  ],
  Akali: [
    { label: 'Lethality Akali', note: 'Attack damage and armor penetration instead of ability power.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Edge of Night', 'Ravenous Hydra'] },
  ],
  Kassadin: [
    { label: 'AP Burst Kassadin', note: 'Burst ability power with Lich Bane for Riftwalk combos.',
      itemKeywords: ['Luden', 'Shadowflame', 'Lich Bane', 'Rabadon', 'Void Staff'] },
  ],

  // ---- ADC ----
  MissFortune: [
    { label: 'Lethality MF', note: 'Armor penetration for burst with Double Up and Bullet Time.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Serpent', 'Collector', 'Edge of Night'] },
  ],
  Vayne: [
    { label: 'On-Hit Vayne', note: 'Attack-speed and on-hit items for sustained damage against tanks.',
      itemKeywords: ['Kraken', 'Rageblade', "Wit's End", 'Ruined King', 'Terminus'] },
    { label: 'Lethality Vayne', note: 'Armor penetration for faster kills on squishy targets.',
      itemKeywords: ['Eclipse', 'Collector', 'Ravenous Hydra', 'Serpent', 'Youmuu'] },
  ],
  KogMaw: [
    { label: 'Full On-Hit Kog', note: 'Attack-speed and on-hit items to make the most of Bio-Arcane Barrage.',
      itemKeywords: ['Kraken', 'Rageblade', "Wit's End", 'Ruined King', 'Terminus'] },
    { label: 'AP Kog (Bot)', note: 'Ability power for long-range Living Artillery poke.',
      itemKeywords: ['Luden', 'Rylai', 'Rabadon', 'Void Staff', 'Blackfire Torch'] },
  ],
  Ezreal: [
    { label: 'AP Ezreal', note: 'Ability power for Mystic Shot and Trueshot Barrage poke.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Lich Bane', 'Void Staff'] },
  ],
  Jinx: [
    { label: 'Lethality Jinx', note: 'Armor penetration for rocket and ultimate burst.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Collector', 'Serpent', 'Edge of Night'] },
  ],
  Jhin: [
    { label: 'Lethality Jhin', note: 'Armor penetration instead of critical strike, for early burst.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Collector', 'Serpent', 'Edge of Night'] },
  ],
  Tristana: [
    { label: 'AP Tristana', note: 'Ability power for Explosive Charge and Buster Shot burst.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
  Xayah: [
    { label: 'Lethality Xayah', note: 'Armor penetration for feather burst instead of critical strike.',
      itemKeywords: ['Eclipse', 'Youmuu', 'Collector', 'Serpent', 'Edge of Night'] },
  ],

  // ---- Support ----
  Senna: [
    { label: 'Lethality Senna', note: 'Armor penetration for long-range poke damage.',
      itemKeywords: ['Eclipse', 'Collector', 'Youmuu', 'Serpent', 'Edge of Night'] },
    { label: 'Crit Senna', note: 'Critical strike items for scaling damage, played like a carry.',
      itemKeywords: ['Statik', 'Infinity Edge', 'Kraken', 'Navori', 'Ravenous Hydra'] },
  ],
  Brand: [
    { label: 'Tank Shred Brand', note: 'Burn and slow items for damage over time against tanky teams.',
      itemKeywords: ['Liandry', 'Rylai', 'Blackfire Torch', 'Shadowflame', 'Void Staff'] },
  ],
  Zyra: [
    { label: 'Liandry DoT', note: 'Burn items that keep ticking while plants and roots hold enemies in place.',
      itemKeywords: ['Liandry', 'Rylai', 'Blackfire Torch', 'Shadowflame', 'Void Staff'] },
  ],
  Lux: [
    { label: 'Horizon Focus One-Shot', note: 'Long-range burst with Horizon Focus and Luden\'s.',
      itemKeywords: ['Luden', 'Horizon Focus', 'Shadowflame', 'Rabadon', 'Void Staff'] },
  ],
  Blitzcrank: [
    { label: 'AP Blitzcrank', note: 'Ability power so a hook into Power Fist and Static Field deals real damage.',
      itemKeywords: ['Malignance', 'Lich Bane', 'Shadowflame', 'Rabadon', 'Zhonya'] },
  ],
  Thresh: [
    { label: 'AP Thresh', note: 'Ability power for damage from Flay and The Box instead of support items.',
      itemKeywords: ['Shadowflame', 'Rabadon', 'Void Staff', 'Luden', 'Zhonya'] },
  ],
  Nami: [
    { label: 'AP Nami', note: 'Damage items instead of enchanter items, for poke with bubbles and Tidal Wave.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Lich Bane'] },
  ],
  Seraphine: [
    { label: 'AP Seraphine', note: 'Damage items for poke and teamfight burst instead of enchanter items.',
      itemKeywords: ['Luden', 'Shadowflame', 'Rabadon', 'Void Staff', 'Zhonya'] },
  ],
};
