# Undermine

A 2D destructible-terrain sandbox multiplayer game for the phone, delivered as a PWA.

> Dig, build, sabotage. One round is a coffee break.

Built from `PRD-clonk-mobile.md` (working title "Pocket Clonk"). This README records what
was actually built, the decisions taken along the way, and where the PRD and the code
disagree.

**Ship name:** `Undermine`, chosen from the PRD 3.4 shortlist. Open question Q1 is
therefore answered provisionally — change it in `index.html`, `vite.config.ts`
(manifest) and `src/ui/app.ts` if you prefer Digworld, Gravel or Deep Cut.

---

## Run it

```bash
npm install
```

Client only (solo play works with no server at all):

```bash
npm run dev
```

Relay for online play, in a second terminal:

```bash
npm run relay
```

Then open http://localhost:5173, tap **Create a room**, and share the link (it carries
`?r=CODE`). Solo play needs no relay.

One-box production: `npm run build && npm run relay` — the relay serves `dist/` itself,
so a single small VM hosts the whole game (PRD 6.6).

Everything checked in CI, in one command:

```bash
npm run verify
```

### On a PC

It plays without a mouse. `M` swaps to a layout with one, and the choice is remembered.

| Input | Does |
|---|---|
| Arrows | Walk, jump, climb up and down, swim |
| `D` | Hold to dig, and steer with the arrows: down, sideways, or two together for a slant. Straight up only takes the roof within reach: the way up is a slant or a ladder. The worker follows its own tunnel until something hard stops it. Chops trees, and saws up felled ones. Works whatever tool is picked |
| Space | Use the tool in hand |
| `1`-`6` | Pick a tool |
| `Q` | Throw what you are carrying |
| `B` / `E` | Build / base. Arrows choose, Enter presses, numbers are shortcuts, `Esc` closes |
| `R` | Hold to put up a ladder. One wood from the base for every 16 cells |
| `C` `G` `V` | Crew: come here, work, stop |
| `H` / `X` | Hire / steer the next worker |
| `+`/`-`, `Tab` | Zoom, overview |
| `T` | Send the crew to a spot: arrows move the marker, Enter sends |
| `F`, `?` | Fullscreen, all keys |
| `P`, `Esc` | Pause: sound, music, save and leave |

With the mouse layout, `WASD` or the arrows walk, Space jumps, the left button digs towards
the cursor or uses the tool, the right button sends the crew to a spot and the wheel zooms.

The on-screen thumb controls hide themselves the moment you touch a mouse or a key, and
come back the moment you touch the screen - so a laptop with a touchscreen works either
way, and a phone player and a desktop player can share the same round.

Aim is a separate two-byte channel in the input frame, alongside the stick rather than
instead of it. That keeps PRD 5.2's thumb scheme intact while giving a mouse the thing a
mouse is actually good at, and it means desktop aim travels through the relay and is
exactly as deterministic as a phone player's stick. It also answers open question Q2 with
"both, depending on what you are holding".

---

## What is built

| PRD ID | Feature | State |
|---|---|---|
| M1 | Destructible material grid | Done. Earth, rock, coal, ore, gold, sand, water, granite, loose earth, structures, wood, leaves, plus lava, acid, oil, ice, snow and fire. Digging, collapse, falling material, liquids with density and viscosity (oil floats, lava crawls), lava quenched to rock by water, fire that spreads through wood, leaves, oil and coal, acid that eats soil, ice and snow that melt. Deep lava, sealed oil and acid pockets and snow caps on the peaks are generated into the island. |
| M2 | Clonk character control | Done. Walk, jump, climb, swim, dig, chop, carry one object, throw. Health, breath, fall damage, death and respawn. All fixed-point. |
| M3 | Touch control scheme | Done. Floating-origin stick, one contextual button, press-and-drag radial with four entries. **Not yet validated on a phone with real players - see the gate below.** Desktop mouse and keyboard also fully supported. |
| M4 | Deterministic simulation core | Done and enforced. Fixed-point Q16.16, 30 Hz, lint gate, CI hash comparison over 10 000 ticks. |
| M5 | Online lockstep, 4 players | Done for the mechanism; verified with 2 clients against a real relay. 4-player and mobile-network testing outstanding. |
| M6 | Lobby and matchmaking by link | Done. Room codes, shareable `?r=CODE` link, nickname only, no accounts. |
| M7 | Procedural island generator | Done. Seeded, deterministic, 2D density field with cliffs, overhangs, arches, chasms and a cave network. |
| M8 | One win condition | Done. Gold Rush: first team to bank N gold, or most gold at the 15 minute mark. |
| M9 | Minimal build system | Done. Flagpole, Foundry, Elevator, Lorry, Shovel - plus dynamite and loam, which need no building. |
| - | Crews that work | Route finding through open and solid ground (`src/sim/nav.ts`), climbing by holding up, ladders, whole trees felled, a walk-in base on ground nobody can dig, and bots that mine, haul, fell and build. |
| - | Settling | Construction sites the crew supplies, trade in coins, wind power, showers, forests that grow back, and a Settlement mode with a charter instead of a clock (`src/sim/settle.ts`). |
| - | Depth | Four-place pack that decides what a worker can do (`gear.ts`), brimstone and a powder house for charges and kegs, loam bridges at any angle with an outline before they are laid (`loam.ts`), rails and a powered hoist, pump with two hoses that move a liquid instead of destroying it (`hose.ts`), batteries and lulls, power lines that hang between near machines and masts for the long way (`wires.ts`), rotten roofs, pit gas and lightning with warning (`hazard.ts`), and seven scenarios (`scenario.ts`), three of them in other countries: desert, frozen sea and fire mountain (`climate.ts`). |
| M10 | PWA shell | Done. Installable, offline shell, wake lock, safe-area HUD, rotate prompt, audio unlocked on the join tap. |
| S3 | Sound and music | Done, synthesised, no audio files. Five tunes of its own (`src/audio/tunes.ts`), on bells and echo below ground. |
| S1 | Melee mode | **Done.** Shovel melee, thrown chunks that hurt, kill scoring, chosen in the lobby. |
| S2 | Explosives | **Done.** Dynamite with a lit fuse, chain reactions, terrain-reshaping blasts, structure destruction. |
| S5 | Reconnect | **Done.** A seat is held for two minutes and the same nickname takes it back, with a state resync. |
| S6 | 8 players | **Done.** Eight slots, any mix of people and bots. |
| C4 | Bot fill | **Done.** Empty slots become bots, computed from world state on every client so they cost no bandwidth. |
| S4 | Spectator after elimination | Not built - and not needed, because death is a respawn rather than elimination. |
| C1–C4 | Haptics, cosmetics, stats card, bots | Not built. C1 is impossible on iOS web anyway (PRD 6.7). |

### Measured against the PRD's non-functional requirements

| Requirement | Target | Measured |
|---|---|---|
| Initial payload | < 4 MB gzipped | **50 kB** total, 41 kB of JS. No asset downloads at all. |
| Simulation tick | < 12 ms at 30 Hz | **0.10–0.28 ms** per tick, 4 players, heavily dug map (desktop; `npm run check:determinism` prints it) |
| Island generation | < 500 ms | ~50 ms warm, ~190 ms cold |
| Determinism | identical state hash over 10 000 ticks | Passes on 3 seeds, two independent worker processes |
| Desync rate | < 1 in 1000 rounds | Not measurable yet. Detection, diagnosis and recovery are implemented and tested. |
| Frame rate, battery, network | 60 fps on iPhone 13, < 12 % drain, playable at 150 ms RTT | **Not measured. Needs a real device.** |

The three unmeasured rows are the honest gap in this build: everything here has been
verified on a desktop browser and in Node. The PRD's real gate (PRD 8.1) is three people
on a phone, and that has not happened.

---

## Architecture decisions

### ADR-001: engine strategy — inherited from the PRD

Option B from PRD 6.1: a purpose-built TypeScript engine reusing OpenClonk's *design*,
not its code. Implemented as specified. The simulation sits behind a clean boundary
(`src/sim`, importing only `src/fx` and `src/data`) precisely so the WASM escape hatch
stays open if the TS simulation misses its budget on a phone.

It currently runs at a few tenths of a millisecond per tick on a desktop against a 12 ms
budget, so the escape hatch has not been needed. Open question Q7 (spike a WASM grid module now?) can be
answered *no for now* on that evidence — but the number that matters is from an
iPhone, not a laptop.

### ADR-002: local prediction without world rollback — a deviation

**PRD 6.4 says:** deterministic lockstep with client-side input delay of 2–5 ticks, plus
rollback for local input.

**Built instead:** deterministic lockstep where *the relay owns the tick clock*, plus
forward prediction of the local clonk's movement only.

Two changes, each with a reason.

*The relay sequences input.* It emits one bundle per tick containing every player's most
recent input, filling gaps with their last known input. Because that decision is made in
exactly one place, every client consumes byte-identical bundles and determinism survives
jitter without clients having to agree on an input-delay negotiation. The cost is that
input latency is RTT-shaped rather than fixed; prediction covers it.

*Prediction replays movement, not the world.* Rolling the world back per frame is not
affordable: the material grid is 512 kB and snapshotting it per tick would cost more than
the entire frame budget. So `src/game/predict.ts` saves the local clonk's entity fields,
replays `moveClonk` — the same code, the same fixed-point maths — forward by the measured
latency, reads the position, and restores. Nothing else in the world is touched.

The consequence is honest and worth stating: **walking, jumping and climbing feel
immediate; the world's response to digging arrives one round trip later.** That is the
real trade for a mutable-terrain lockstep game, and it is why the dig brush is generous
and the dig probe reaches ahead — the mechanic is designed to tolerate the delay rather
than pretend it is not there.

### ADR-003: no React, not even for menus — a small deviation

PRD 6.2 allows React for lobby and menu screens. Three screens did not justify the
dependency: the whole client is 23 kB gzipped, which is a large part of why
time-to-first-round is dominated by network RTT rather than download. Menus are plain DOM
in `src/ui/`. If the lobby grows real complexity, add React then.

### ADR-004: original art in the Clonk idiom, not Clonk's art

The brief is that it should look and play like Clonk Planet. There is a hard line in the
way, and it is worth stating plainly: **Clonk Planet's graphics, sounds and music belong
to RedWolf Design.** Freeware distribution is not a free licence (PRD 3.2), so those files
cannot be shipped here under any name.

What is available: game mechanics are not copyrightable, so they can be reimplemented
freely, and OpenClonk's own sprites are CC-BY / CC-BY-SA and could be dropped in later.

So this build walks both roads. Every sprite is drawn procedurally in
`src/render/atlas.ts` and every sound is synthesised in `src/audio/audio.ts` - original
work in the Clonk visual idiom, no files.

The **landscape materials** are pictures too, because a function written by hand loses to
a real surface and keeps losing. They are this project's own: `scripts/ground.py` renders
earth, rock, coal, ore, gold, sand, granite and the back wall from height fields into
`public/ground.webp`, and `scripts/backdrop.py` does the same for the mountains, wooded
hills and clouds in `public/backdrop.webp`. Trees are painted at start-up by
`src/render/trees.ts`.

They are not used as colours. The Clonk Rage engine source (released by RedWolf Design
under ISC) shows how Clonk actually draws its ground: the texture is a *pattern* that
modulates the material's colour, sampled nearest-neighbour at one texel per landscape
pixel, then doubled. So the textures here are normalised to a mid-grey pattern, and the
shader multiplies each material's own colour by it. That is why coal, earth and tunnel
stay distinct while all carrying real grain; using the bitmaps' own colours had collapsed
them into one brown. The material colours themselves are read off a Clonk Rage
screenshot.

Three things do the work of making a cell grid look like Clonk's terrain rather than like
coloured squares, and they are worth naming because each was a deliberate fix:

1. **Detail finer than the grid.** Material *selection* is per cell, but texture is
   generated from a continuous world coordinate at three samples per cell. Without this,
   every cell is one flat colour and the ground reads as a mosaic - which is exactly what
   the first version looked like. Earth now has strata, grit and stones set into it; rock
   has quantised facets and hairline cracks; gold is nuggets sitting in rock rather than a
   solid yellow block; wood has grain.
2. **Chiselled edges.** A smoothed coverage field over the neighbouring cells gives a
   surface gradient that is lit directionally, plus an explicit bright rim on top faces, a
   dark rim under overhangs, and a contact shadow falling into the air below a ledge. That
   is what turns stair-stepped cell boundaries into carved rock.
3. **Real light.** Point lights with quadratic falloff: the clonk's own lamp, a furnace
   mouth flickering, a burning fuse, the afterglow of a blast. A cave lit only by what you
   carried into it is most of Clonk's atmosphere underground.

A second pass took the look from Clonk Planet's era towards Clonk Rage's:

4. **Antialiased silhouettes.** The same coverage field that drives the relief also decides
   how much of a pixel is solid, and the material is blended against the background across
   that transition. Terrain outlines became smooth curves instead of the stair-steps of the
   underlying cell grid - the difference between a tile map and a landscape. Water surfaces
   and tree canopies get the same treatment.
5. **Bloom, vignette and a colour grade.** The scene renders to an offscreen target and is
   composited in one sixteen-tap pass that glows anything bright - a furnace mouth, a fuse,
   an explosion, sunlit gold - darkens the corners and lifts contrast slightly. Glow around
   light sources is a large part of why OpenClonk reads as a lit world rather than as
   coloured tiles. The threshold is tuned above the daylit sky: lower, and the sky blooms
   into itself and the whole image goes hazy.
6. **Relief with a specular glint**, from the coverage gradient treated as a surface normal,
   stronger on rock than on soil.
7. **Contact shadows** under every entity, so sprites stand on the terrain instead of
   looking pasted onto it.
8. **Volume in the sprites.** Gradient and radial shading rather than flat fills, which the
   3x authoring resolution is high enough to carry.

A third pass closed the remaining gaps against OpenClonk:

9. **A background material layer.** The landscape as generated, before anyone dug, is kept
   in a second texture and drawn behind open space. A tunnel therefore shows the earth it
   was cut through instead of a void - and because a natural cavern was already empty when
   the island was made, it has no background and stays a dark opening. Caves and tunnels
   read differently without the simulation tracking the difference. This is how Clonk has
   always drawn background material, and it is the single detail that stops a dug tunnel
   from looking like a hole in a tile map.
10. **Translucent water.** A cell holds one material, so there is nothing "behind" water to
    see - except the background layer, which is exactly what was there before. Water is now
    blended over it, with a depth gradient from its own surface and caustic banding.
11. **Cast sun shadows.** Marched towards the light for a few dozen cells, near the surface
    only. Trees shade the ground, hills shade their valleys.

Foliage was redrawn at the same time: distinct leaf clusters with lit tops, dark pockets and
gaps for the sky, instead of a uniform green fog.

### The landscape is generated the way Clonk generates it

Two earlier generators tried to *imitate* Clonk's landscapes - a heightmap, then a 2D
density field with noise-carved caves - and both came out looking like something else. The
Clonk Rage engine source (ISC) settled it: Clonk never generates its landscape directly.
`src/sim/mapgen.ts` now does what `C4Map.cpp` and the zoom in `C4Landscape.cpp` do,
reimplemented in integer arithmetic so it can run inside the lockstep simulation.

1. **A small map first**, 128 by 64 cells. The surface is a sine curve plus a random walk
   with momentum - Clonk's exact shape, with the walk kept in units of 1e-5 so the integer
   version tracks the floating-point original step for step, and the sine taken from
   Bhaskara's integer approximation. Earth beneath it, water up to a level.
2. **Layers** - rock, granite, coal, ore, gold, loam, sand, water pockets and tunnels - each
   drawn as Clonk's short horizontal random walk, two rows thick, replacing only earth, so
   veins never overwrite each other. The number of walks is Clonk's own formula from a
   scenario count.
3. **The zoom.** Every map cell becomes an eight-cornered polygon whose corners are jittered
   by a counter seeded from the cell's position. The polygons overlap their neighbours, so
   boundaries come out lumpy and hanging, and "smooth" materials get Clonk's slope
   smoothers - wedges on every step - so a staircase of cells zooms to a slope. This step is
   most of what makes a Clonk landscape look like one.

Three deviations, each for the game rather than the look: the map's ends are pulled down to
the sea floor so the world is an island that ends in sea rather than at the frame; layers
have a minimum depth so gold is something you dig for; and tunnels zoom last, so a clonk
still fits through them after the earth around them has bulged in.

Porting it surfaced a bug that had nothing to do with terrain. Any chunk moving faster
than two pixels a tick used to hurt a clonk, and the fastest chunks in the game are the
ones a clonk has just dug, falling straight back down its own shaft - so digging through a
seam killed the digger with its own spoil. The old generator happened never to stack two
seams under a spawn; the new one did on its first test seed. Only a throw makes a
projectile now, it never hits its thrower, and nothing catches a chunk while it is in
flight.

Sprites are authored at **three atlas pixels per world pixel** and drawn back down at a
third scale, which is the same relationship Clonk has between its sprites and its material
map. At the zoom the game plays at one world pixel covers about four screen pixels, so a
sprite drawn one-to-one with the world can only ever be a mosaic; at 3x, a figure eleven
world pixels tall can have a hat with a brim, a belt, boots and a face. The foundry gets
plank lines, a stone footing, a window and a lit arched furnace mouth. Grass grows as
individual blades that sway, drawn in the shader above the soil line.

Consequences:

- The CC-BY-SA contamination risk (R6) is exactly zero. The one third-party file, the
  OpenClonk material textures, is CC-BY 3.0 and has its row in `ASSETS.csv`.
- Swapping in OpenClonk's sprites later touches one file.
- The art is the weakest part of the build and the easiest to improve. It is no longer a
  grey box, but a real artist would replace all of it.

---

## How determinism is enforced

Three independent mechanisms, because a single float in `src/sim` produces rare desyncs
that are miserable to debug (PRD R3).

1. **A lint gate.** `npm run check:sim` fails the build on `Math.random`, any wall-clock
   read, any non-exact `Math.*` function, floating point literals, the `/` operator, or an
   import from outside `src/sim`, `src/fx` and `src/data`. `src/fx` is the one audited
   exception: every operation in it is exact integer arithmetic.
2. **A CI harness.** `npm run check:determinism` bundles the simulation, runs the same
   seed and the same scripted input log on two independent worker threads for 10 000 ticks,
   and compares an FNV-1a hash of the full state every 100 ticks. Any divergence fails.
   It also prints ms/tick, which is how the PRD 6.5 budget gets tracked.
3. **In-round hash exchange.** Clients send a state hash every 30 ticks. The relay
   compares them and, on mismatch, reports *which half broke*: clients also send a rolling
   hash of the input bundles they have consumed, so the log says either "input streams
   AGREE, so this is a simulation divergence" (a bug in `src/sim`) or "input streams
   DIFFER, so this is a transport problem". Guessing which one it is used to be the
   expensive part of debugging a desync.

Recovery: the host serialises the full world (RLE material grid, entities, *and the
pending-material work queue* — two peers with identical material but different work queues
diverge within a few ticks), the relay forwards it and replays the bundles the recovering
client missed. Verified end-to-end by corrupting a client's memory mid-round: detected
within 26 ticks, and the game continues correctly.

Known rough edge: recovery currently costs two snapshot round trips rather than one, due
to a race between applying a snapshot and the replayed bundles arriving. It converges in
about a second and the trigger is a path that should never fire. Worth tidying, not worth
blocking on.

## Also unverified

The service worker could not be registered inside the embedded preview browser used
during development: the script is served correctly (200, `text/javascript`, fetchable) but
registration fails with a generic error, most likely a sandbox restriction rather than a
fault in the build. **The offline shell and the home-screen install therefore need a check
in real Safari and Chrome.** One real bug did surface while looking into it: the relay was
serving `sw.js` with a one-year immutable cache header, which pins a service worker in the
browser for a year and strands installed clients on an old build. Fixed - and observed
first-hand, because the poisoned entry survived in the dev browser's cache afterwards.

---

## Deploying

Two pieces, two hosts, and one reason they cannot share one: the game is static files,
the relay is a process that holds WebSocket connections open for fifteen minutes. Vercel
cannot do the second thing - serverless functions do not outlive a request - so the game
goes to Vercel and the relay goes to Render, Fly or any box with Docker. `vercel.json`,
`render.yaml`, `fly.toml` and a `Dockerfile` are all in the repository, and `DEPLOY.md`
has the commands.

To play on a phone without deploying anything, build and run the relay: it serves the
game as well, so both devices on the same wifi need only `http://<lan-address>:8787`. The
one thing that needs real HTTPS is the service worker, so Add to Home Screen and offline
mode wait for the deployed version.

## What makes it feel like Clonk

The mechanics that carry the feeling, rather than the ones that were cheapest to build:

- **A forest you cut down.** Trees are terrain, not objects: a wooden trunk and a canopy
  of leaves stamped into the grid. Chopping is the same verb as digging, leaves are
  walk-through, and the first foundry costs wood - so the forest is on the critical path
  from the first minute.
- **From tree to wood.** A felled tree stays lying as one trunk (`src/sim/trunk.ts`). A
  hand saw, 5 coins at the base, takes one log after another off it: double tap Dig beside
  the trunk and hold, about two and a half seconds a log. The sawmill (4 wood, 2 stones) does it by
  itself: take hold of the trunk with `Q` (tap Dig on a phone), drag it there, let go. It
  gets one log more out of each trunk and is three times as fast with power.
- **Dynamite, with no building required.** A lit stick with a visible fuse that falls,
  rolls, chains off other charges, blows a ragged crater, throws clonks and chunks, and
  destroys a foundry outright. It costs coal and wood, both available before anything is
  built, because PRD 5.3 puts interference at the centre of the game rather than at the
  end of a tech tree.
- **A second base** (`src/sim/outpost.ts`). For 20 coins a flag goes up on a building far from
  home, and it takes gold and goods, hands out gear and heals like the hut does.
- **What goes up comes down.** Your own throw is caught with a free hand and hits you with
  none. A flint dug loose with a full pack slips, lights as it lands and goes off.
- **Oil burns long.** Flames run along the top of a pool and eat their way down slowly.
- **Trees burn.** Only the axe fells a tree: digging past it or under it leaves it
  standing. An explosion sets it alight, and it chars and burns down without leaving wood.
- **Things in the ground.** Flints, stones, loam, coal, ore, gold nuggets and a few chests
  of coins are sown through all the earth, where they can be seen (`src/sim/finds.ts`). Dig
  one free and it is yours; stones and loam are picked up with the throw key.
- **The base is a house.** Up at its door goes in: goods are put away, nothing can hit you,
  and a coin heals 20. Stepping aside or down goes out again.
- **Plans.** A settlement starts with the simple buildings. Every other one opens through a
  small deed (`src/sim/plans.ts`) or for 25 coins. Rounds for gold have everything open.
- **The balloon** (`src/sim/balloon.ts`): up beside it climbs in and rises, down sinks, the
  wind carries it. Land and walk off, or jump out.
- **People and trunks burn too** (`src/sim/alight.ts`, `src/sim/trunk.ts`). Water, a hose, rain
  or the base's door put a worker out. A trunk burns down log by log to a lump of coal.
- **Skills** (`src/sim/skill.ts`): every other rank gives one, four of seven in all, and the
  strong ones need a higher rank. Climbing, swimming and digging also get faster by doing.
- **Winter** (`src/sim/season.ts`) comes to the valley every eight minutes in a settlement:
  open water freezes and carries, showers fall as snow, and then it thaws.
- **The gnawer** (`src/sim/gnawer.ts`) lives in the deep, hears digging, comes through earth
  and bites. Rock and props stop it, blows and throws drive it off, and it drops gold.
- **Buildings burn.** Blasts and flames set wooden buildings alight (`src/sim/burn.ts`). Beat
  the fire out with the dig key beside them, or in half a minute they come down and half
  the material lies about. A powder house explodes.
- **Earthquakes**, when dangers are on: a rumble first, then loose earth falls from every
  roof without props.
- **Day and night** pass over a settlement every six minutes (`src/render/daytime.ts`). Lamps
  burn in the houses and on every helmet. It is light only: the rules do not change.
- **The steam engine** burns coal from the store whenever the wind does not carry the
  machines, three units for 40 seconds a lump. Bringing home 6 coal opens its plan.
- **Buried flints go off in a blast**, one after the other, so look before you light a fuse.
- **Cave mushrooms** glow in the dark, grow back out of sight and mend whoever is hurt.
- **Swimming takes both arms.** Afloat nobody digs, chops or saws. Wading is fine.
- **Hares can be hunted.** Anything thrown brings one down (`src/sim/animal.ts`). It lies
  there for a minute and a half and heals the first hurt worker who walks over it.
- **Every material gives something.** Coal, ore, clay and brimstone drop pieces that are
  picked up in passing. Rock drops a stone now and then, which stays where it falls until
  it is taken with `Q` (tap Dig on a phone): a sawmill needs two. Gold still has to be
  blasted. Earth, sand, ice and snow give nothing.
- **Gold is money.** Each piece brought home counts for the round and pays 10 coins, and
  the base sells tools, flints and charges for coins under Pack.
- **Flints.** Lumps that go off on whatever they strike: floor, wall, rival or animal.
  Found in the ground, three for a brimstone and a coal, or three for 9 coins. Thrown by
  hand on key 7, or further from a catapult.
- **Goods go in by hand.** What a player carries stays in their hands on the way past the
  base. It is put down there with `Q`, or a tap on Dig on the phone. Crew members left to
  work still unload on their own.
- **Stakes.** A clonk has health and lungs. It drowns if held under, takes damage landing
  from a height (which is why an elevator is worth its metal), and dies to a blast at
  close range - dropping whatever it was hauling right where it fell. Death is a
  three-second penalty and a new clonk at the flag, not elimination: a round is fifteen
  minutes and watching is worse than a setback.
- **Flags stand.** The flag and the ground under it are blast-proof. Everything else is
  fair game.
- **The lorry.** Carrying one chunk at a time is the right constraint for the first
  minute and the wrong one for the tenth. A lorry is a heavy box you shove along a tunnel;
  it swallows chunks it is parked over and empties itself inside your flag ring, which
  turns a seam you found into a seam you are working.
- **Loam.** One chunk lays a bridge where you point it. A chasm stops being a wall and
  becomes a decision about whether it is worth a loam.
- **Fighting without a weapon.** Every clonk already carries a steel blade, so the shovel
  swings at whoever is in front; a chunk thrown hard enough hurts whoever it lands on. The
  lobby picks whether the round is settled by gold or by kills.
- **Bots.** Empty slots fill themselves. They are computed from world state on every
  client rather than sent over the wire, so they are deterministic, cost no bandwidth, and
  mean there is always a round to start - which is the answer to risk R9.

Deliberately still absent: vehicles, ranged weapons, the knowledge/construction-site
system, loam, melee mode. Those are PRD 4.2 territory, not MVP.

## Layout

```
src/fx/        Q16.16 fixed point. Imports nothing. The audited exception to the no-float rule.
src/data/      Tunables and material tables. Imports nothing.
src/sim/       The simulation. Imports only fx and data. No floats, no clocks, no randomness.
  grid.ts        material grid, falling material, water flow, structural collapse
  clonk.ts       movement (walk, run-up, climb, hang, roll), digging, carrying, depositing
  physics.ts     AABB against the grid
  gen.ts         seeded island generator
  wires.ts       which machines hang on one power line, and the masts between them
  climate.ts     desert, frost and fire: what the land is made of and what falls on it
  animal.ts      hares, fish, cave beetles and mushrooms in a settlement
  sim.ts         tick orchestration and win conditions
  hash.ts        FNV-1a state hash
  snapshot.ts    full-state serialisation for resync
  headless.ts    entry point for the CI determinism harness
src/render/    WebGL2. One shader for the material grid, one batch for sprites.
src/input/     Touch controls (and keyboard, for development only).
src/net/       Lockstep driver, wire protocol, relay client.
src/game/      Frame loop and local prediction.
src/ui/        Menu, lobby, in-game HUD. Plain DOM.
server/        The relay. One file, no database.
scripts/       Determinism harness, purity gate, bundle budget.
tests/         42 tests: fixed point, grid physics, core loop, determinism, lockstep.
```

The import boundary around `src/sim` is enforced, not merely intended.

---

## The gate this build has not passed

PRD 8.1 makes the control scheme the kill-or-continue question, and PRD 5.2 states the
gate precisely:

> if a first-time player cannot dig a tunnel, find coal, and return to base within
> 3 minutes of first launch without instruction, the control scheme has failed and the
> project pauses on engine work until it is fixed.

**That test has not been run.** Everything in this repo is engine work, which the PRD
explicitly says should not continue past a failed control gate. The next action is not
more features: it is three people, three phones, and a stopwatch.

Two things were tuned during the build that directly affect that test, and both are
guesses until a thumb touches them:

- The dig brush is deliberately much larger than the clonk (13 px versus a 7 × 11 body).
  An earlier version had a brush narrower than the clonk, which meant a dug shaft was too
  narrow to fall into and a dug tunnel too low to walk through. Generous tunnels also
  absorb the prediction delay from ADR-002.
- Digging follows the movement stick with no separate aim input, as PRD 5.2 proposes, and
  the dig probe reaches up to 10 px ahead so aiming is forgiving. Whether that survives
  contact with a real thumb is open question Q2.

## Open questions from the PRD

| # | Question | Status |
|---|---|---|
| Q1 | Ship name | Provisionally **Undermine**. Yours to confirm. |
| Q2 | Stick-directed digging, or a separate aim gesture? | Both. Stick-directed on touch, mouse-aimed on desktop, via a separate aim channel in the input frame. The touch half is still unvalidated on a real thumb. |
| Q3 | Is 1024 × 512 the right grid? | Implemented at 1024 × 512, in `src/data/config.ts` as a single constant so it is cheap to change. Unvalidated. |
| Q4 | Teams or free-for-all? | Both. The lobby toggles 2 teams / 4 teams / free-for-all; the simulation is parameterised. Defaults to 2. |
| Q5 | Is the OpenClonk sprite set legible at phone size? | Not answered — no OpenClonk sprites are used yet (ADR-004). |
| Q6 | Public repo from day one? | Yours to decide. Nothing in the code assumes either. |
| Q7 | Spike a WASM grid module? | Recommend **no for now**: a fraction of a millisecond per tick against a 12 ms budget. Revisit with an iPhone number. |

## Saved games

Games on your own are kept in the browser (`localStorage`): every 20 seconds, on pause and
when the page is hidden. There is one per scenario and one for the round against a rival. A
save is the same snapshot that resyncs a client in a multiplayer round, so it continues
exactly. Clearing the browser's site data removes it.

## Attribution

> Inspired by the Clonk series by RedWolf Design. Not affiliated with or endorsed by
> RedWolf Design.

The typeface is **Fredoka** by The Fredoka Project Authors, under the SIL Open Font
License 1.1 (`src/ui/fonts/OFL.txt`).

The landscape generator (the classic map creator and its chunk zoom) and the landscape
shading model (pattern modulation, nearest sampling, the doubling) are reimplemented from
the Clonk Rage engine source:

> Copyright (c) 2001-2014, RedWolf Design GmbH, http://www.clonk.de — ISC License.
> Permission to use, copy, modify, and/or distribute this software for any purpose with
> or without fee is hereby granted, provided that the above copyright notice and this
> permission notice appear in all copies.

That licence covers the engine code only, explicitly not game content, which is why no
Clonk graphics, sounds or scenarios are in this repository.

'Clonk' is a registered trademark of Matthes Bender. No Clonk Planet
assets are bundled, and none ever will be — that line is recorded in `ASSETS.csv`.

The word "Clonk" appears in this repository's internal documentation and in that single
in-game attribution line only — never in the product name, the icon, the manifest or any
store metadata (PRD 3.2).

## Licence

Engine code: ISC, matching the OpenClonk engine this project takes its design from.
See `LICENSE`.
