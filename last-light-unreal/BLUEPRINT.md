# Last Light in Unreal: blueprint

Everything a new build needs from the browser game in `../last-light/`. Numbers were copied from `game.js`; if the two disagree, `game.js` is right.

Nothing in Unreal has been built yet. This file is a plan, not finished work.

## Ground rules
- All names, models, sounds and maps are original. Do not copy an existing game's assets or look. Marketplace or free assets are fine when their licence allows it; list each one and its licence in `ASSETS.md`.
- Look: a grounded late-medieval outpost (timber frames, plaster, rough stone, candlelight, heavy cloth) overrun at night, with modern guns.
- Aiming down sights must be exactly centred. Every gun has its own visible reload. Frame rate comes before effects: aim for a steady 60.
- Report honestly: say what was compiled, played and measured, and what was not.

## Setup to check first
Confirm each of these on the computer before writing code: Unreal version installed, Visual Studio with the "Game development with C++" workload, graphics card and its memory, free disk space. Use the Visual Studio version Epic lists for that Unreal version.

Use its own repository with Git LFS for `.uasset` and `.umap`. Ignore `Binaries/`, `Intermediate/`, `Saved/`, `DerivedDataCache/`. Do not put the Unreal project in the website repository.

## Conversion
Browser units are metres, Y up. Unreal is centimetres, Z up: multiply lengths and speeds by 100.

## Player
| | |
|---|---|
| Eye height | 1.65 m (0.55 when down), body radius 0.35 m |
| Walk / sprint / down | 4.6 / 7.0 / 0.8 m/s; sprint only forwards and not while aiming |
| Aiming | speed x0.6, field of view 75 to 55 (sniper 28); sprint adds 4 |
| Health | 100, or 250 with Ironhide; regenerates 70/s after 3 s unhurt |
| Weapons | 2 slots; starts with Glock 19, 15 + 45 rounds, 500 points |
| Grenades | starts with 2, +2 a round, most 4; radius 6 m, damage 500 + 90 x round |
| Knife | damage 150 before round 5, then 150 + 15 x round; finds targets to 3.4 m, lands at 0.13 s within 2.6 m, 0.55 s in all |
| Co-op down | 30 s to be revived; revive takes 3 s (1.5 with Quickhand), pays 100; bled out players return next round with the starting pistol |

## Weapons
Damage is per pellet. Head is the headshot multiplier. Pen is how many zombies a shot passes through.

| Gun | Damage | Head | RPM | Auto | Mag / reserve | Reload s | Spread | Pen | Other |
|---|---|---|---|---|---|---|---|---|---|
| Glock 19 | 45 | 2.5 | 420 | no | 15 / 90 | 1.4 | 0.010 | 1 | |
| Ranger Carbine | 110 | 3 | 380 | no | 10 / 120 | 2.0 | 0.006 | 2 | |
| Storm SMG | 48 | 2 | 820 | yes | 32 / 192 | 2.0 | 0.022 | 1 | |
| Trench Shotgun | 48 | 1.5 | 75 | no | 6 / 48 | 2.6 | 0.075 | 1 | 8 pellets |
| AR-7 Rifle | 80 | 3 | 650 | yes | 30 / 210 | 2.3 | 0.014 | 2 | |
| Bulldog LMG | 95 | 2.5 | 600 | yes | 80 / 320 | 4.0 | 0.020 | 2 | |
| Hand Cannon | 320 | 2.5 | 160 | no | 6 / 54 | 2.2 | 0.008 | 3 | revolver |
| Longshot Rifle | 700 | 4 | 55 | no | 5 / 45 | 3.0 | 0.002 | 6 | scope |
| Twin Boomstick | 70 | 1.5 | 280 | no | 2 / 44 | 2.2 | 0.100 | 1 | 10 pellets |
| Ray Projector | 1300 | 1 | 190 | no | 20 / 140 | 2.6 | 0.004 | - | splash 2.6 m |
| Vortex Siphon | 2400 | 1 | 120 | yes | 100 / 400 | 2.4 | 0 | - | splash 3.6 m; holds 4 zombies, 14 m reach, drains 15/s; aim button fires one back |

**Forge** (needs power): Forged costs 5000, Ascended 7500.

| | Forged | Ascended |
|---|---|---|
| Damage | x2.6 (Ray, Vortex x2) | x4.6 (x3.2) |
| Fire rate | x1 | x1.15 |
| Magazine | x1.5 (Boomstick 4) | x2 (Boomstick 6) |
| Reserve | x1.6 | x2.2 |
| Splash | x1.35 | x1.7 |
| Pen | +1 | +2 |
| Vortex capacity / reach | +2 / +4 m | +4 / +8 m |

Ascended kills have a 30% chance to burst: 3 m, 70% of the round's zombie health.

## Rounds
- Zombies in round r: 6 in round 1, then round(5 + 2.2r + 0.09r²). Online, +35% per extra player. At most 24 alive.
- Health: 150 + 100(r - 1) below round 10, then 950 x 1.1^(r - 9).
- Spawn gap: max(0.35, 2 - 0.1r) s, times 0.6 to 1.4. 10 s between rounds.
- Spawns come from windows in opened rooms, favouring ones near a player.
- Runner chance: 16% per round after round 3, up to 85%. Sprinter: 7% per round after round 11, up to 50%; sprinters are rolled first.
- Speeds: walker 1.5 to 2.0, runner 3.6 to 4.2, sprinter 5.0 to 5.5 m/s.
- Attack: 0.45 s swing, 1.15 s apart, hits within 1.8 m for 45 (55 after round 15).
- Zombies walk to a window, tear off boards one at a time, climb in, then chase.

**Bosses** arrive after 30% of the round has spawned. Health is the round's zombie health times the figure below, and 30% more for each boss already met.

| Boss | Rounds | Health | Speed | Moves | Reward |
|---|---|---|---|---|---|
| The Brute | 4, 8, 12... | x14 | 1.7 m/s, charge 7.5 | slam, charge; breaks a whole barrier at once | 1500 + Max Ammo |
| The Wanderer | 6, 10, 14... | x7 | 3.9 m/s | leaping strike, 50 damage (60 after round 15) within 2.2 m | 800 + random power-up |

## Points
Hit 10. Kill 60, headshot 100, knife 130. Board rebuilt 10. Kaboom 400.

**Power-ups:** 3.5% of kills, at most 4 a round, last 26 s. Max Ammo (reserves and grenades full), Insta-Kill 30 s, Double Points 30 s, Kaboom (kills all; bosses lose 25%).

## Shops
- Walls: Glock 250, Carbine 600, Storm 1000, AR-7 1400, Trench 1500. Ammo costs half the gun's price, or 2500 if forged.
- Mystery Crate 950: spins 3.4 s, offer lasts 10 s. Never a gun you own. Weights: Ray 1, Vortex 1, Longshot 2, others 3.
- Tonics: Ironhide 2500, Quickhand 2500 (reload and swap in half the time), Rapidfire 2000 (fire rate x1.33), Fleetfoot 2000 (walk x1.2, sprint x1.25), Second Wind 750 (one self-revive, works without power; being downed loses all tonics).

## Map
Each character is 3 x 3 m; walls are 3.2 m high. `#` wall, `w` window, `P` start, `A`-`D` debris doors, `m` crate, `u` Forge, `p` power switch. Tonics: `1` Second Wind, `2` Quickhand, `3` Rapidfire, `4` Ironhide, `5` Fleetfoot.

```
#####w#########w#######w####
#..........#3......#......4#
#..........#.......#.......#
w..........A.......C.......w
#....P.....#.......#.......#
#..........#...#...#.......#
#1.........#.......#.......#
#####B######.......#.......#
#..........#.......#.......#
#..........#.......#.####..#
#..........#...#..m#.......#
#..........#.......#.......#
w...###....#.......#u......#
#..........#.......#.......#
#..........#...#...#.......w
#..........D.......#.......#
#..........#.......#.......#
#..........#.......#.......#
#2........5#.......#......p#
#####w#########w#######w####
```

Doors: A 750 Mess Hall, B 1000 Laboratory, C 1250 Generator Room, D 1000 Laboratory.

Wall guns, as column,row from 0: Glock 3,7. Carbine 8,0. Storm 19,6. Trench 0,16. AR-7 27,9.

## Build order
Each step must compile and be played before the next starts.

1. **Grey boxes.** C++ first-person project, the map from the grid above in plain blocks, walking and sprinting, Glock firing and reloading, one zombie that paths to you, attacks and dies.
2. **The full loop.** Rounds, windows and boards, points, doors, wall guns, crate, power, tonics, Forge, power-ups, both bosses, pause menu with resume, restart and quit.
3. **Specialists in parallel**, once step 2 is stable. Each owns its own folders, because Unreal's binary files cannot be merged:
   - World: lighting, materials, props, fog (`Content/World`)
   - Zombies: bodies, clothing, wounds (`Content/Zombies`)
   - Animation: zombie movement, first-person arms and reloads (`Content/Animation`)
   - Feel: movement, recoil, camera, hit feedback (`Source/.../Player`, `Source/.../Weapons`)
   - Audio: guns, voices, footsteps, room echo, music (`Content/Audio`)
4. **Co-op**, controller support, settings, frame-rate work, and a packaged Windows build.

Plan for co-op from step 1: the server decides damage, points and spawns.
