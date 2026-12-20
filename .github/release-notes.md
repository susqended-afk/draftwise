# Bans, Picks And Comps From The Data, At Your Rank

## New in 0.46.7
- **Bans for your rank and your lane.** Emerald+ numbers explain only about a third of how strong champions are in Bronze, so bans now use players at your rank (read from your client). And a ban takes a champion from both teams: anywhere but your own lane your teammate is as likely to get it, so the ban gains nothing on average. Bans are now the champions you'd most often face in your lane times how much they win there, plus anything that beats the champion you're hovering. The old suggestions were worth about nothing in Bronze (Lee Sin and Darius even lose more than average there).
- **Your own champions count for more than counters.** Measured from your own games: your results really differ by champion, by far more than counter-picking is worth. Counters, Ready picks and pick lists now add your estimated edge on each champion, trusting each record by how many games it has. "Nemesis" records (a few games against one opponent) turned out to be luck and are no longer ban reasons.
- **Team-comp rules taken out of the rankings.** Across 7,000+ teammate pairs and millions of games, mixing AP and AD, having a frontline or adding crowd control made no measurable difference. Picks no longer get points for "your team needs magic damage", the draft estimate no longer subtracts for it, and the "Carry pick" card is now "Strongest picks for this game", ranked by strength, your lane matchup and your record, with a real estimated win rate.
- **Duo partners ranked by real synergy.** Pairings only matter measurably for bot + support (and a little for jungle + mid). The best partner list now ranks by each partner's strength plus the part of the pairing the data can trust.
- **Tier list fixed.** For ranks other than Emerald+, each champion now shows its numbers for the role you picked (it showed its main role's), with exact win rates instead of whole percents. "All ranks" was Emerald+ under another name and is gone.
- **Draft estimate:** your lane uses the estimated matchup, not the raw record.

## From 0.46.6
- **Builds as paths, not one exact order.** Players agree on their first two items and branch after that, so the single three-item build DraftWise showed matched only about 17% of players for a typical champion (9% for Kayn). Builds now show the paths players take: the main path matches about half of a champion's players, and the paths shown together cover nearly 9 in 10.
- **The in-game advisor follows your path.** Once you finish your first item, the advice follows players who built the same thing. A Kayn who opens Black Cleaver now gets Rhaast items (Death's Dance next), not the Shadow Assassin build.
- **Other paths in every build card** and counter plan, with how many players take each.
- **A much bigger sample when a matchup has few games.** The champion's paths come from its games against the lane's five most played opponents (a median of about 2,000 games for the main path), instead of one narrow build.

## From 0.46.5
- **A full plan for every counter.** Open any pick under "Counters vs …" and it now shows how to win that exact matchup: the rune page, summoner spells, start, core items in order, boots, what to build next, items that answer the opponent, and skill order. One click imports the runes (and spells, once you're on that champion) or the item set into League.
- **Runes and items that go together.** Runes and items come from the same games. The rune page is the one most players run in that matchup, never one that wastes a rune on your champion (Manaflow Band without mana, Presence of Mind without mana or energy). The runes card, the imported item set and the in-game advisor all use the same plan.
- **Counters ranked by their real chances.** We measured every matchup this patch (10,531 pairs): beyond how strong each champion is, the matchup itself is worth only about 1 to 2 win-rate points, and a few hundred games of one matchup are mostly luck. Counters are now ranked by an estimate that combines both champions' strength with as much of the matchup's own result as its games can be trusted. In the jungle, where the opponent matters least, strong champions now rank above lucky matchup records. When nothing is expected to beat a champion, the list says so.
- **No more "better" builds that were luck.** Picking a rune page, core or start because its win rate looked higher than the most played one turned out to be chance: it happened as often in randomly shuffled data. Those picks are gone ("Highest win rate build" too); you get what most players run, from the most games. That's also why Twitch now starts Doran's Bow (5,473 games) rather than Doran's Ring (333 games).
- **Few games, bigger sample.** When a matchup's core has fewer than 60 games, runes and items come from all of the champion's games this patch, and the plan says so.

## From 0.46.4
- **Supports start with the support item.** OP.GG's starting items leave out World Atlas, so DraftWise told supports to start with only potions in champion select, in the item set it imports into League and in game. World Atlas is now always part of a support's start.
- **The right kind of damage in game.** The in-game advisor now takes AP or AD from the build players win with on your champion, not from reading ability texts. It no longer offers AP items to AD Qiyana or Bel'Veth, or AD items to AP Shaco.
- **Mana items you can buy.** Builds show Winter's Approach, Archangel's Staff, Manamune and Whispering Circlet instead of what they turn into (Fimbulwinter, Seraph's Embrace, Muramana, Diadem of Songs), and the in-game advisor can now suggest them, Stormsurge and Mejai's Soulstealer when players build them.
- **Upgraded boots count as boots.** Wearing third-tier boots such as Gunmetal Greaves no longer makes the advisor tell you to buy boots.
- **Ultimate at 6, 11 and 16.** The in-game skill order no longer says to level your ultimate at 12 when the data's sequence puts it a level late.
- **Off-meta builds fixed.** Builds that named Demonic Embrace (not in the game this patch) use Blackfire Torch, and their notes now describe the idea without made-up numbers.

## From 0.46.3
- **Counters now always win the matchup.** "Counters vs …" only lists picks that beat that champion in their lane (50%+ over at least 100 Emerald+ games this patch), best first. Before, a pick could show up because it did a little better than expected even while losing, e.g. Kayn at 48.5% into Lillia. Your pool and your team's needs now only break near-ties. When nothing beats a champion, the list says so and shows the closest matchups.
- **The counter list shows games instead of "Edge".** The second column is now how many games the win rate comes from.
- **Power spikes from real data.** Early, Mid and Late come from both champions' win rates in games of that length this patch (hover for the numbers), not from champion classes. The line under them always agrees with the bar.
- **Fixed the same mix-up elsewhere:** "Counters ready" before their pick, the draft reasons ("Beats …" / "Loses to …") and the in-game matchup chip all show the real win rate.

## From 0.46.2
- **Starting items from every patch.** When your bag is full, the build advice says which starting item to sell. That list now comes from each patch's item data, so new starters count right away. Doran's Bow and Doran's Helm were missing before and are fixed.
- **Support items from every patch.** Your match history tells supports from bot laners by the support item. DraftWise now learns that item from each patch's item data, so a new or reworked support item can't make support games show up as bot lane.

## From 0.46.1
- **Settings → League display.** Switch on League's own "Show attack range" and "Show turret range" from DraftWise. Your range circle then shows whenever you attack-move or hold C. DraftWise changes League's setting through the client; it never presses or holds keys for you, so chat is never affected.

## From 0.46
- **Every comp is now a full guide page** with the same layout: general info with the board, when to make it and how to play it, a levelling guide (level, stage and gold in one strip), an early game plan and a mid game plan each with their own board and tips, and your board at every level.
- **Right-hand column.** Carousel priority, recommended augments and carry items with recipes sit beside the guide.
- **Copy team code.** Copies the comp so you can paste it into the in-game Team Planner.

## From 0.45.5
- **Positions for every comp.** Comps that OP.GG publishes without a board layout now get suggested positions, worked out from where each champion stands in other comps, whether its items are defensive, and whether it is melee or ranged. Suggested boards are marked as such.
- **Front, mid and back are labelled** on every board, and the same positions are written out under it.

## From 0.45.4
- **Fixed "League not running" during a game.** The League client answers slowly while a game is running, and DraftWise treated one slow answer as the client being closed. It now only disconnects when the client has really gone.
- **TFT games are recognised from the game itself** every few seconds, so the TFT status and overlay work even if the client is slow or closed during the game.
- Hover the status pill while it says "League not running" to see the last connection problem.

## From 0.45.3
- **Fixed empty boards.** Some comps have no published positions, and their board showed as an empty grid. Those comps now show their full lineup with pictures and items instead.
- **Fixed missing roll plans.** Comps where OP.GG gives no roll level now get one worked out from the board, so every comp has a level and roll plan.
- **When to play this comp.** A short checklist per comp: the opening champions, the components, and the gold or health you need for it.
- **Carousel priority.** The components to take, in order, for each comp.
- **Gold at every level.** The level-by-level board now also says how much gold to keep at each level and where to roll down.

## From 0.45.2
- **Your board at every level.** Each comp shows the champions to field from level 1 up to its last level, with when you usually reach that level, who to add, who to sell, which champions hold the items, and the level to roll at.
- **TFT games now show up.** DraftWise says when you are in a TFT lobby, queue or game in the status pill and with a banner, and opens the TFT tab for you. It now also recognises a TFT game from the game itself, not only from the client.

## From 0.45.1
- **What to start with.** Every comp opens with numbered steps: the champions to buy in stage 2, the components to take first, the first item to build and how to move it to your carry, who to add by level 7, and who finishes the board.
- **Augments to look for.** Each comp lists augments that add to its traits or carries, give the items it builds, or help the way it levels, each with the reason. Chosen by what the augment does; Riot does not allow win rates.
- **Bigger, cleaner boards.** Champions fill their hex slots and are much larger everywhere, items sit on a plate under the champion, and each comp is laid out as board, final items, start plan, roll plan and augments.

## From 0.45
- **TFT tab.** The current meta comps ranked by average placement, each with its final board, level 5 and level 7 boards, carries and their items, traits, and a level and roll plan. Refreshes every few hours and on every new patch.
- **Level and roll plans.** Every comp is marked Slow roll, Fast 8 or Fast 9 with a step-by-step plan for when to level, when to roll and when to stop, plus a How to play page covering gold, rolling, items and positioning.
- **Comp planner.** Click the champions and item components you have and the comps re-rank by fit, with which champions you still need and which carry items you can build right now.
- **Items and champions.** A recipe grid, the best holders for every item, and for every champion the item sets players run with their average placement and top 4 rate.
- **Augments.** Every augment with what it does and the meta comps it fits. No win rates: Riot does not allow apps to show them.
- **Pinned comp overlay.** Pin a comp and it stays on screen during a TFT game with its units, carry items and recipes, and early and mid boards.
- **Your TFT games.** Rank, average placement and top 4 rate over your recent games, and your best carries.
- DraftWise does not read your TFT board, shop or gold during a game. The client does not provide them and Riot does not allow live advice in TFT.

## From 0.44
- **Fixed updates that stopped at "Failed to uninstall old application files".** On some PCs the update closed DraftWise and then gave up, leaving the old version installed. The installer now carries on and writes the new version over the old one.

## From 0.44
- **Discord status.** Your Discord profile shows "Playing League using DraftWise" with what you're doing in League: in lobby, in queue, champion select, or in game with your champion, role and the game clock. Only while League is open and Discord is running on the same PC. Turn it off in Settings → Discord.

## From 0.43
- **Lane card at game start.** For the first 2:30 the in-game overlay shows your matchup in a few lines: your win rate in it, who holds the lane early and how to play it, and what to respect in their kit. It comes back whenever the overlay opens up (while dead, or Ctrl+Shift+D).
- **Who to play through.** When scouting finds a clear weak spot on their team (autofilled, first time on the champion, on a losing streak), the lane card names the lane to play through and why.
- **Power spike alerts.** A line on the overlay when your lane opponent or their jungler reaches level 6 (with the ultimate's name, and a warning if you are still 5), at your opponent's level 11 and 16, and when an enemy becomes fed.
- **Voidgrubs and Rift Herald reminders** one minute before they spawn (8:00 and 15:00), next to the dragon and Baron calls that were already there.

## From 0.42
- **Who is their laner?** Enemy roles are hidden in champion select. DraftWise now works out each enemy champion's real chance of playing your lane from all of their picks together, shows the candidates with percentages and your win rate against each, and only commits to a matchup once it is clear. Until then, **Safe picks** ranks champions by how they do against every candidate, so you don't pick into the wrong one.
- **Counter their team.** Under the build: the items that answer what their team does (healing, burst, all-physical or all-magic damage, crowd control, tanks, shields), chosen from what players actually build on your champion, with win rates.
- **Core build is the most popular build** for your champion and matchup. When a different build has the better record it is listed as "Best record" and can be switched to with Use.

## From 0.41
- **Why a counter works.** Click any pick under "Counters vs…" to open the reasons: the head-to-head record, who holds the lane, who out-scales whom, what the two kits do to each other, how to play it, and what to watch out for.
- **Blind picks show their matchups** against each opponent you are most likely to face.
- **The Patch tab keeps itself current.** A new League patch is picked up within 30 minutes without restarting, and rune and summoner spell changes are listed. A mid-patch hotfix no longer empties the tab.
- New look: the draft is a board across the top, sections moved to the top bar, names and win rates are set large. The app icon is back.
- The experimental AI Coach from 0.39 has been removed.
