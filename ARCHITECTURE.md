# LOS METRO // V — Master Architecture & Subsystem Contract

Project root: the folder containing this file (portable — currently on USB at `D:\GTA\los-metro-v`). `tools/server.ps1` auto-detects it.

## Import Map (defined in `index.html`)
```json
{
  "imports": {
    "three": "./vendor/three/build/three.module.js",
    "three/addons/": "./vendor/three/addons/"
  }
}
```
All `src/*.js` modules MUST use `import * as THREE from 'three';` and `import { ... } from 'three/addons/...';` (for example `three/addons/loaders/GLTFLoader.js`, `three/addons/loaders/DRACOLoader.js`, `three/addons/loaders/RGBELoader.js`, `three/addons/utils/SkeletonUtils.js`, `three/addons/postprocessing/EffectComposer.js`, `three/addons/objects/Sky.js`, `three/addons/objects/Water.js`).

## Local Assets Available
- `/assets/hdri/sky_1k.hdr` (Daytime LA clear sky HDRI)
- `/assets/hdri/sunset_1k.hdr` (Golden hour sunset HDRI)
- `/assets/models/ferrari.glb` (Draco-compressed PBR supercar; decode via `DRACOLoader` with decoderPath `./assets/draco/`) + `/assets/models/ferrari_ao.png`
- `/assets/models/Soldier.glb` (Skinned animated humanoid with `Idle`, `Walk`, `Run` clips)
- `/assets/textures/asphalt_02_{diff,nor,rough}.jpg`
- `/assets/textures/concrete_pavement_{diff,nor,rough}.jpg`
- `/assets/textures/red_brick_{diff,nor,rough}.jpg`
- `/assets/textures/marble_01_{diff,nor,rough}.jpg`
Always wrap external file loads in graceful fallbacks so the game starts and runs cleanly even if an asset fails or takes a moment.

## Shared World State (`ctx` object passed across subsystems)
```js
ctx = {
  scene, camera, renderer, composer,
  assets: { hdri: {}, textures: {}, ferrariTemplate: null, soldierGltf: null },
  walls: [],          // { minX, maxX, minZ, maxZ, h, mesh, col, indoor }
  ramps: [],          // { x, z, w, l, h, dirX, dirZ }
  props: [],          // { mesh, kind, x, y, z, vx, vy, vz, rotX, rotZ, hit }
  trafficLights: [],  // animated intersection signals
  palmFronds: [],     // subtle wind sway
  robStores: [],      // counter robbery stores (24/7, Gas, Diner, Nightclub bar)
  caseStores: [],     // smashable glass case stores (Pawn, Vangelico Jewelry, VIP Vault)
  bank: null,         // Pacific Standard Bank vault & gold stacks
  gunShops: [],       // Walkable Ammu-Nation stores
  repairShops: [],    // LS Customs garages
  safehouse: null,    // Safehouse loot drop-off
  fuelPumps: [],      // Explosive gas pumps
  cashDrops: [],      // Dropped cash bags { mesh, x, z, val }
  heli: null,         // Police helicopter + volumetric spotlight
  vehicles: [],       // Player & traffic vehicles
  policeCars: [],     // Police cruisers, interceptors, SWAT trucks
  enemiesFoot: [],    // Armed cops, SWAT, security guards
  peds: [],           // Sidewalk & crosswalk civilians
  particles: [], tracers: [], shells: [], skidMarks: [], explosions: [],
  player: P,          // Player state object
  saveData,           // Persistent bankCash, weaponMk2, unlockedCars
  timePreset: 'golden',
  camMode: 0,         // 0: Standard Chase, 1: Close Action, 2: Hood/FPS Dash
  screenShake: 0,
  callbacks: {        // Cross-module hooks populated by main.js
    addToast, showBanner, popDmg, triggerHitmarker,
    triggerWanted, bankAllLoot, damagePlayer, triggerPlayerKnockdown,
    spawnParticles, spawnTracer, spawnShellCasing, spawnSkidMark, triggerExplosion,
    openShop, writeSave
  }
}
```

## Module Ownership & Exact Exports

### 1. `src/graphics.js` + `src/world.js`
- `export async function loadCoreAssets(onProgress)` -> loads HDRIs (`PMREMGenerator`), Poly Haven PBR textures (with `RepeatWrapping` & `anisotropy = 8`), `ferrari.glb` (`DRACOLoader`), and `Soldier.glb` (`GLTFLoader`), returning `assets`.
- `export function initGraphics(canvas, assets)` -> creates `scene`, `camera`, `renderer` (WebGL2, `PCFSoftShadowMap` 2048x2048, `ACESFilmicToneMapping`), dynamic sun `DirectionalLight` + `HemisphereLight` + `Sky` shader, and `EffectComposer` (`RenderPass`, subtle `GTAOPass`, tuned `UnrealBloomPass`, `SMAAPass`, `OutputPass`), returning `{ scene, camera, renderer, composer, setTimeOfDay, updateSunShadow, updateEnvironmentAnim, setPostFXQuality }`.
- `export function buildMetropolisWorld(ctx)` -> builds the dense 720m × 720m Los Santos city:
  - PBR multi-lane asphalt avenues with specular variation, double yellow lines, white lane dashes, stop lines, crosswalks, manhole decals, curb ramps.
  - Raised chamfered sidewalks, California palm trees, traffic light gantries at intersections, street lamps with emissive bulbs & night pools, fire hydrants, mailboxes, trash dumpsters & steam vents in narrow 8.8m drivable back-alleys.
  - High-detail multi-tier skyscrapers (curtain-wall reflective glass with interior depth rooms, travertine/limestone towers with colonnades, red brick apartments with exterior fire escapes, modern architectural setbacks, rooftop helipads/HVAC/red aviation beacons).
  - Surrounding GTA5 horizon: Pacific Ocean animated water + sandy Vespucci beachfront & boardwalk to the West (`x < -372`), Vinewood Hills + giant white `LOS METRO` hillside landmark sign to the North (`z < -375`), distant mountain silhouettes around the perimeter so there is NEVER an empty void edge!
  - Reserves exact building pads for `buildAllInteriors(ctx)` on designated blocks so exterior skyscrapers and walkable stores never overlap!
  - Designated Store Block Coordinates (`(bx, bz)` in `0..5`, where `cx = -300 + bx*120, cz = -300 + bz*120` — store occupies the South half `cz + 10 .. cz + 46`, skyscrapers occupy the North half `cz - 46 .. cz - 4`):
    - `(2, 2)`: Pacific Standard Central Bank
    - `(3, 3)`, `(1, 3)`, `(4, 2)`: 24/7 Supermarket
    - `(3, 1)`, `(0, 4)`: RON Gas Station
    - `(1, 1)`, `(4, 3)`: 24H Retro Diner
    - `(2, 1)`, `(4, 1)`: Luxury Pawn & Watch
    - `(2, 3)`, `(3, 2)`: Vangelico Fine Jewelry
    - `(1, 4)`, `(5, 1)`: Ammu-Nation Gun Store
    - `(0, 2)`: Tequi-La-La Neon Nightclub & VIP Lounge
    - `(1, 2)`: Central Palm Plaza & Fountain Park

### 2. `src/vehicles.js`
- `export function createCarVisual(spec, assets, opts = {})` -> builds photorealistic vehicle visual:
  - Uses cloned & custom-painted `assets.ferrariTemplate` (with customizable clearcoat metallic paint, tinted glass, spinning wheels, front steering pivots, brake lights, nitro exhaust flames, optional LSPD/Interceptor lightbar!) when `spec.kind === 'ferrari'` (and if `ferrariTemplate` is loaded), AND builds sculpted curved `ExtrudeGeometry` / beveled multi-material bodies (with 3D wheel arches, 5-spoke metallic rims + brake calipers, sloped windshields, side mirrors, spoilers, grilles, headlights with emissive glow + night SpotLights) for sports coupes, muscle/armored Kuruma, SUVs, sedans, SWAT Bearcat, and Gruppe Sechs Armored Van!
- `export function spawnVehicle(ctx, specId, x, z, yaw = 0, opts = {})`
- `export function updatePlayerDriving(ctx, dt, input)` -> realistic brake weight-transfer car physics:
  - High-speed cornering without braking causes realistic front-axle understeer (`highSpdUndersteer`) and triggers HUD brake cue when approaching tight turns fast.
  - Braking (`[S]`) shifts load forward (`pitchVis` nose dive + `brakeTurnBoost` front bite), enabling crisp apex turn-in.
  - Handbrake (`[SPACE]`) breaks rear traction for smooth counter-steer drifts, leaving twin tire skid marks + tire smoke + screech intensity (`squealAmt`).
  - Suspension body roll (`rollVis`), 6-speed auto transmission (`gear`, `rpm`), nitro boost (`[SHIFT]`), stunt ramp launches, prop smashing (hydrants gush water fountain! street lamps topple!), pedestrian & enemy vehicle collisions, vehicle HP smoke/fire/explosion.
- `export function updateTrafficVehicles(ctx, dt)` -> lane-following NPC traffic & armored cash van that obey road lanes, stop if blocked, and check collision against on-foot player (triggering `ctx.callbacks.triggerPlayerKnockdown`!) and pedestrians!

### 3. `src/characters.js`
- `export function createCharacterRig(ctx, role, shirtCol, skinCol = 0xf1d2b6, hasGun = false)` -> uses `SkeletonUtils.clone(ctx.assets.soldierGltf.scene)` + `AnimationMixer` (`Idle`, `Walk`, `Run`) tinted cleanly per faction, with an articulated procedural PBR humanoid fallback if GLTF unavailable. Includes `bodyPivot` for ragdoll tumble/knockdown and right-hand weapon mount (`gunMesh`, `muzzleTip`, `muzzleFlash`, weapon mesh switcher).
- `export function initPlayerCharacter(ctx)`
- `export function updatePlayerOnFoot(ctx, dt, input)` -> smooth GTA5 TPS movement, sprint, jump, ADS over-the-shoulder zoom, weapon recoil recovery, and **multi-stage Vehicle Hit Ragdoll Knockdown & Get-Up animation** (airborne tumble -> ground slide -> stunned lie -> push-up recovery!).
- `export function firePlayerWeapon(ctx)` / `export function startReload(ctx)` / `export function switchWeapon(ctx, idx)` -> analytical Ray-Sphere (headshot 2.5x + torso + legs) & Ray-AABB wall/glass/pump/van/vehicle ballistics, explosive grenade launcher projectiles/blasts, shell casings, bright tracers, muzzle flash `PointLight`, clerk intimidation boost!
- `export function spawnFootEnemy(ctx, kind, x, z)` / `export function damageFootEnemy(ctx, enemy, dmg, isHeadshot, hitPoint, hitDir)` / `export function updateFootEnemiesAndPeds(ctx, dt)` -> tactical enemy AI (cover/strafe/shoot with tracers), pedestrian sidewalk strolling, panic fleeing, and full pedestrian ragdoll launch on vehicle impact!

### 4. `src/interiors_heists.js`
- `export function buildAllInteriors(ctx)` -> constructs all 8 richly furnished walkable interiors on their designated block pads + Safehouse Garage + 3 LS Customs garages + Police Helicopter mesh with volumetric spotlight cone.
- `export function handleInteractE(ctx)` / `export function handleEnterExitVehicle(ctx)`
- `export function updateHeistsAndPolice(ctx, dt, now)` -> updates counter robberies, smashable display cases, Pacific Bank thermal drill + sparks + vault door swing + gold bullion looting, Tequi-La-La VIP safe heist, cash bag pickups, LS Customs repair & respray, Safehouse banking, and full ★1–★5 Police Cruisers / Interceptors / SWAT / Helicopter LOS pursuit, evasion timer, and BUSTED arrest logic!

### 5. `src/ui_audio.js`
- `export const AudioFX` -> procedural Web Audio synthesizer: 6-gear dual-oscillator + filter sports engine with shift pops, tire screech, Doppler siren wail/yelp, police helicopter rotor blades, 5 distinct punchy gunshots + urban slapback echo, explosion sub-bass, glass shatter, store alarm, thermal drill, ragdoll body thud, UI clicks, and toggleable dynamic heist synthwave BGM (`[B]`).
- `export function initUI(ctx, actions)` -> wires HUD, GTA5 radial Weapon Wheel (`[TAB]`/`[Q]`), Shop modal, Legend modal, Pause modal, Wasted/Busted slow-mo screen, District street-name banner, Time-of-Day & Camera toggles.
- `export function updateHUD(ctx, dt, now)` -> updates cash, unbanked loot, flashing/evading ★1–5 stars, weapon/ammo or digital+arc speedometer/gear/RPM, interaction prompts, heist progress bars.
- `export function drawMinimap(ctx, now)` -> GTA5-inspired tilted dark-glass radar minimap showing roads, 8.8m alleys, buildings, coastline, facility icons, GPS guide line to Safehouse when holding loot, and real-time Police LOS vision cones!

### 6. `src/main.js` + `index.html`
- Orchestrates loading screen with real progress bar, initializes `AudioFX`, `loadCoreAssets`, `initGraphics`, `buildMetropolisWorld`, `buildAllInteriors`, `initPlayerCharacter`, living traffic/peds, camera controller (smooth collision-aware TPS orbit + speed FOV kick + Ragdoll camera + Hood cam), particle/tracer/explosion/prop physics loop, pointer lock & keyboard/mouse bindings, and exposes `window.LMV` debug/inspection hooks for automated testing!
