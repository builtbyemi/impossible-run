# IMPOSSIBLE RUN

A futuristic 3D endless runner built with Three.js (WebGL2) and Vite using plain ES modules. Dodge parked cars and buses, jump barriers and pits, slide under hanging signs and beams, and collect coins. The run gets faster and denser while the weather and time of day change around you.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173  (also exposed on your LAN for phone testing)
npm run build      # production build into dist/
npm run preview    # serve the production build
```

The game must be served over HTTP. Opening `index.html` directly as a file will not load the models.

**Competition, leaderboards and admin:** see [DEPLOYMENT.md](DEPLOYMENT.md) (Supabase + Vercel setup, environment variables, organiser checklist) and [SECURITY.md](SECURITY.md) (how scores are verified and what remains possible). Locally, `npm run dev` runs the game **and** the API with an embedded database; the admin dashboard is at `/admin.html` (`/admin` on Vercel).

## Weekly competition

- **First tournament:** IMPOSSIBLE RUN ₦5,000 CHALLENGE, **3 Dec 2026 00:00 WAT → 10 Dec 2026 12:00 WAT**. Free entry, unlimited attempts, first place only.
- **Ranking:** the highest single **verified** run per player. Attempts are never added together. Ties go to whoever reached the score first (server time).
- **Schedule:** controlled by the server (`competitions` table) using the database clock, so the player's device clock is never trusted. States: UPCOMING, ACTIVE, COMPLETED (24 h of "final results"), then ARCHIVED (stays in history forever).
- **Closing:** at the deadline, submissions stop and the final top 10 is frozen automatically. No cron job and no manual step is needed.
- **In game:**
  - the competition card on the menu (prize, live countdown, your best, your rank)
  - LEADERBOARDS → Weekly Top 10 / All-time Top 10 / My Records / History
- **Identity:**
  - Players register with a unique username plus WhatsApp or Telegram (private, admin-only).
  - They get a one-time **recovery code** to restore the account on a new device.
- **Admin (`/admin`):**
  - overview, runs (search, sort, filter, suspicious only), run inspection with replay details
  - players with contact details, competition standings, frozen results and winner details
  - confirm winner, mark prize paid, schedule the next competition, reset a player's recovery code
  - everything is audit-logged

## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Start a run | PLAY button, or Space / Enter | PLAY button |
| Change lane | ← → or A D | Swipe left / right |
| Jump | ↑, W or Space | Swipe up |
| Slide | ↓ or S (in the air: fast-fall into a slide) | Swipe down |
| Pause / resume | Esc or P, or the ⏸ button | ⏸ button |
| Retry after game over | RETRY, or Space / Enter | RETRY |

Jump and slide presses made just before landing are buffered and still fire. Swipes trigger as soon as the finger passes the threshold, so you don't have to lift it. The page can't scroll or zoom during play.

### Demo and verification keys

| Key | Effect |
|---|---|
| 1 / 2 / 3 / 4 / 5 / 6 | Ease to Day / Afternoon / Sunset / Night / Morning / Dawn (overrides the cycle) |
| 0 | Return to the automatic time-of-day schedule |
| R / G / C | Force Rain / Wind / Clear |
| X | Return to the automatic weather schedule |
| T | Toggle 8× schedule speed (time of day and weather) |
| F | FPS, quality tier, pixel ratio, draw calls, triangles and obstacle count |
| K | Crash on purpose (failure animation and game over) |
| M | Mute audio |

### URL parameters

| Parameter | Example | Effect |
|---|---|---|
| `tod` | `?tod=night` | Start in a preset: `day`, `afternoon`, `sunset`, `dusk`, `night` |
| `weather` | `?weather=rain` | Start in a weather state: `sunny`, `windy`, `rain` |
| `quality` | `?quality=low` | Force a quality tier: `low`, `medium`, `high` |
| `fps` | `?fps` | Show the performance readout |
| `god` | `?god` | Testing only: collisions off (runs are never ranked) |
| `warp` | `?warp=3000` | Testing only: start runs 3000 m in (never ranked) |

In the browser console, `__game.debugSnapshot()` returns the state, score, distance, difficulty, obstacle spawn counts per type, crash cause, current clip, last sound effect, music position, time of day, weather, FPS, draw calls and triangle count.

## Gameplay

### Obstacles

The obstacle system is in `js/world/Obstacles.js`; the models and hitboxes are in `ObstacleModels.js`.

| Move | Obstacles |
|---|---|
| Change lane | Parked cars, abandoned buses |
| Jump | Roadblocks, concrete (jersey) barriers, construction barriers, road debris, pits |
| Slide | Hanging signs (one lane), construction beams (all three lanes) |

### Patterns

Rows are built from weighted templates. Harder templates unlock as difficulty rises:

- a single blocker
- two blocked lanes with one open
- a full-width row you must jump or slide
- pits beside cars
- mixed rows that need a different move in each lane
- two-row combos: slide then jump, a forced switch across two lanes, jump then slide

Every row keeps at least one passable lane. Row spacing is measured in seconds of running, not metres, so reaction time stays fair at any speed.

### Collision

The check compares the runner's sideways position, feet height and hitbox height (shorter while sliding) with each obstacle's hitbox. It covers the whole distance moved in a frame, so obstacles can't be skipped at low frame rates. Hitboxes are slightly forgiving. A pit only takes you if you are on the ground and mostly over the hole.

### Failure

- **Hitting an obstacle**: the Death clip with knock-back, camera shake, a red flash and an impact sound.
- **Falling into a pit**: the hit-react clip while the runner drops through the gap.

Crash animations can't be interrupted by the run cycle. The results screen appears after 1.35 s.

### Scoring

- 1 point per metre × the multiplier. The multiplier goes from ×1 to ×5, rising by one every 500 m.
- Coins: 25 × multiplier.
- Near misses beside a car or bus: 10 × multiplier.
- Best score and best distance are saved in LocalStorage.

### Difficulty (by distance, not time)

| Distance | Speed | What changes |
|---|---|---|
| 0–500 m | 14 → 16.5 m/s | single blockers, time to learn |
| 500–2,000 m | → 21 m/s | denser rows, two-lane blocks, pits, full-width jumps/slides |
| 2,000–5,000 m | → 26 m/s | mixed rows, two-row combos, shorter gaps |
| 5,000–10,000 m | → 31 m/s | consecutive sequences (pit then beam, mixed rows back to back) |
| 10,000 m+ | → 35 m/s at 20 km, then +0.25 m/s per km up to 40 | extreme combos, minimum gaps |

- Every generated row keeps at least one escape lane. This is tested for 200 seeds over 30 km.
- Collision is swept per 1/120 s tick, so nothing can be skipped at high speed.
- All of it is tunable in `config.js` (`RUN.speedCurve`, `DIFFICULTY.curve`, `SCORE`).
- Changing anything that affects gameplay requires bumping `SIM_VERSION` in `js/sim/determinism.js`.

### Audio

- **Music**: `MusicSystem.js` is an original procedural synthwave track at 124 BPM with pad, arpeggio, bass, drums and a lead melody. Notes are scheduled ahead on the audio clock, so the loop has no gaps or seams. Layers build with difficulty. The music is muffled in the menu and pause, and drops to the pad alone on game over.
- **Sound effects**: synthesised jump, land, slide, lane change, wall bump, coin, near miss, impact, fall, game over, new best and UI clicks.
- **Ambience**: rain, wind, air rush, city hum and footsteps.

Music volume, effects volume and mute are under SETTINGS and are saved.

## Architecture

```
js/
  main.js                    boot + error surface
  config.js                  all tunables: lanes, run, difficulty, score, time of day, weather, quality tiers
  game/        Game.js       orchestrator: loading, state flow, gameplay rules, update order, render
               GameState.js  READY (menu) / PLAYING / PAUSED / GAME_OVER with guarded transitions
               GameLoop.js   rAF loop, clamped delta time, stops when the tab is hidden
  world/       Obstacles.js  pooled obstacle + coin spawner, pattern generator, swept collision
               ObstacleModels.js procedural obstacle meshes + gameplay hitboxes
               World.js      scene composition + combines time of day and weather into one render state
               TimeOfDay.js  preset keyframes, interpolated over survival time
               WeatherSystem.js  weather controller (sequence or weighted random, eased intensities, wetness)
               WeatherEffects.js GPU rain, splashes, dust/leaves, wind streaks
               SkySystem.js  physical sky + clouds rendered to a cube map, stars, moon, PMREM environment
               Track.js      three-lane deck, markings, barriers, walkways, arches, lamps
               Environment.js ground, recycled instanced city, skyline, instanced trees with wind sway
               Treadmill.js  helpers for evenly spaced scrolling props
  player/      Player.js     GLTF character, secondary motion, crash physics, contact shadow
               CharacterController.js lanes / ballistic jump / slide / input buffering (no rendering)
               AnimationController.js clip discovery by name + cross-fading, crash lock
  camera/      CameraController.js chase cam, menu showcase orbit, trauma shake
  rendering/   Renderer.js, Lighting.js, Effects.js (optional bloom), textures.js
  systems/     AudioManager.js (mix, SFX, ambience), MusicSystem.js, Input.js, AssetManager.js,
               PerformanceManager.js, Storage.js
  ui/          HUD.js, Menus.js (main menu, pause, game over, settings), LoadingScreen.js
```

### Forward motion

The runner stays at the world origin and the world moves toward the camera. Evenly spaced props (lane dashes, arches, lamps) sit in "treadmill" groups offset by `distance % spacing`. Towers and trees are instanced and recycled to the far end when they pass behind the camera. Obstacles live in one group that is shifted by the distance travelled, so their instance data only changes when an obstacle spawns or is recycled.

### Time of day

A continuous repeating cycle, defined in `config.TIME_OF_DAY.cycle` with presets in `TimeOfDay.js`:

Morning → Day → Afternoon → Sunset → Dusk → **Night (the longest phase)** → Dawn → Morning …

- The full cycle is about 5 minutes. Every phase blends smoothly into the next.
- The clock keeps running across runs and only stops while paused. (It used to reset to day on every run and stop at night.)
- Weather is independent of the cycle and also keeps cycling across runs.

### Weather

Set in `config.WEATHER`. The controller eases rain, wind, clouds and gloom toward the current weather event; wetness follows rain and dries slowly. Weather and time of day only meet in `World.combine()`, so any combination works.

### Performance

- The quality tier is guessed from the device.
- Adaptive resolution steps the pixel ratio down when the frame rate drops below about 50 fps and back up when there is headroom. As a last resort, the shadow map is switched off once.
- The sky is rendered to a cube map about 4× per second instead of every frame.
- Rain, splashes and dust are animated in shaders.
- Obstacles and coins use fixed-size pools of instanced meshes (one or two draw calls per obstacle type), so nothing is allocated as the run goes on. In a 110 s run the JS heap stayed around 30 MB and the GPU geometry and texture counts did not change.
