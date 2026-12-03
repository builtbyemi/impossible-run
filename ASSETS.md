# Asset sources and licences

Every third-party asset in this project was downloaded into the repository. Nothing is loaded from a third-party URL at runtime. All listed assets are **CC0 1.0 (public domain dedication)**: they may be used commercially, and attribution is not required. We credit the authors anyway.

## 3D models (`assets/models/`)

| File | Asset | Author | Source page | Original download | Licence | Changes |
|---|---|---|---|---|---|---|
| `runner.glb` | "Hoodie Character" (rigged, 24 animation clips) | Quaternius (quaternius.com) | https://poly.pizza/m/gKLBoRsyKe | https://static.poly.pizza/bcd66ec5-5e81-4901-a222-47abc875fe2a.glb | CC0 1.0 | None (the original file, renamed) |
| `tree_broadleaf.glb` | "Tree" | Quaternius | https://poly.pizza/m/QVOop92WmG | https://static.poly.pizza/2c5938cb-4005-4958-829b-e191be39b3b9.glb | CC0 1.0 | Textures downscaled from 1024² to 512² with glTF-Transform (dedup + prune + resize) |
| `tree_pine.glb` | "Pine" | Quaternius | https://poly.pizza/m/79gmlLnweB | https://static.poly.pizza/082c2026-56af-4e3f-bea7-9ae5de71101f.glb | CC0 1.0 | Textures downscaled from 1024² to 512² with glTF-Transform |

### Character animation clips used (`runner.glb`)

| Game state | Clip | Notes |
|---|---|---|
| idle (READY screen) | `CharacterArmature\|Idle_Neutral` | Neutral standing idle. The pack's `Idle` clip is a turned stance. |
| run | `CharacterArmature\|Run` | Playback speed follows run speed. Horizontal root motion is stripped. |
| slide | `CharacterArmature\|Roll` | Time-scaled to fit the 0.8 s slide window. |
| death / crash | `CharacterArmature\|Death` | Clamped on its last frame. |
| fall into a pit | `CharacterArmature\|HitRecieve` | Plays while the runner drops through the gap. |
| walk | `CharacterArmature\|Walk` | Mapped but not used yet. |
| jump | none in this pack | The jump is procedural. See "Known gaps" below. |

The model also contains `Run_Left` / `Run_Right` strafes, `Wave`, `Punch_*`, `Kick_*`, gun and sword clips. They are not used.

## Textures (`assets/textures/`)

All textures come from **ambientCG** (https://ambientcg.com), CC0 1.0. They were downloaded as `*_1K-JPG.zip`, then resized to 512×512 and re-encoded with mozjpeg at quality 82 to reduce mobile memory and download size. The normal maps use the OpenGL convention (`NormalGL`).

| Files | ambientCG asset | Source page | Used for |
|---|---|---|---|
| `asphalt_color/normal/roughness.jpg` | Asphalt026C | https://ambientcg.com/view?id=Asphalt026C | Track deck (and the wet-puddle mask) |
| `metalplates_color/normal/roughness/metalness.jpg` | MetalPlates006 | https://ambientcg.com/view?id=MetalPlates006 | Side barriers |
| `paving_color/normal/roughness.jpg` | PavingStones128 | https://ambientcg.com/view?id=PavingStones128 | Walkways |
| `concrete_color/normal/roughness.jpg` | Concrete034 | https://ambientcg.com/view?id=Concrete034 | City plazas |
| `grass_color/normal.jpg` | Grass004 | https://ambientcg.com/view?id=Grass004 | Ground |

## Generated in code (no external asset)

- **Sky**: the Preetham scattering and cloud shader from three.js `examples/jsm/objects/Sky.js` (MIT licence, shipped in the `three` npm package). It is rendered to a cube map.
- **Track geometry**: lane markings, energy strips, barriers, gantry arches, street lamps and light pools.
- **City**: instanced towers, building facade and window-emission textures (canvas-generated), neon crowns and the far skyline.
- **Weather particles**: rain, splashes, dust, leaves and wind streaks (GPU shaders).
- **Vehicles**: the oncoming cars and coaches are original procedural models built in code from extruded side profiles and boxes (`js/world/VehicleModels.js`): no external model files, no licence needed.
- **Obstacles and coins**: barriers, debris, signs, beams and coins are built in code from merged boxes (`js/world/ObstacleModels.js`). Pits are procedural 3D holes (stencil-cut opening, depth-shaded shaft, broken asphalt, debris and a canvas crack decal) in `js/world/PitModels.js`.
- **Music**: an original procedural composition written for this project (`js/systems/MusicSystem.js`). It uses no samples and copies no existing track.
- **Sound effects and ambience**: all synthesised with the Web Audio API. `assets/audio/` is intentionally empty.

## Known gaps

- The character pack has no jump clip. The jump uses the run clip slowed to about 35% while airborne, plus a forward tuck and a landing squash. The animation system already maps a `jump` / `land` clip automatically if a model provides one (see `js/player/AnimationController.js`).
