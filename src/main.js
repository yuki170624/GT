// ============================================================================
// LOS METRO // V — Master Game Loop, Camera Director, VFX & Input Integration
// ============================================================================
import * as THREE from 'three';
import {
  CITY_HALF,
  ROAD_COORDS,
  WEAPONS,
  CAR_SPECS,
  TIME_PRESETS,
  SAVE_KEY
} from './config.js';
import { loadCoreAssets, initGraphics } from './graphics.js';
import { buildMetropolisWorld, updateWorldAnimations } from './world.js';
import {
  spawnVehicle,
  repaintVehicle,
  damageVehicle,
  punctureVehicleTire,
  repairVehicleTires,
  getVehicleTireWorldPos,
  updatePlayerDriving,
  updateTrafficVehicles
} from './vehicles.js';
import {
  initPlayerCharacter,
  triggerPlayerKnockdown,
  updatePlayerOnFoot,
  firePlayerWeapon,
  startReload,
  switchWeapon,
  damageFootEnemy,
  spawnPedestrians,
  updateFootEnemiesAndPeds,
  updateProjectiles
} from './characters.js';
import {
  buildAllInteriors,
  beginCounterRobbery,
  smashDisplayCase,
  detonateFuelPump,
  spillArmoredVanCash,
  handleInteractE,
  handleEnterExitVehicle,
  getActiveInteractionPrompt,
  spawnPoliceCar,
  updateHeistsAndPolice
} from './interiors_heists.js';
import {
  AudioFX,
  createDOMStructure,
  setLoadingProgress,
  hideLoadingOverlay,
  initUI,
  updateHUD,
  drawMinimap,
  toggleWeaponWheel,
  addToast,
  showBanner,
  popDmg,
  triggerHitmarker,
  openShopModal,
  closeShopModal,
  refreshShopModal,
  openLegendModal,
  closeLegendModal,
  openPauseModal,
  closePauseModal,
  showFailScreen,
  hideFailScreen,
  syncTitleScreenStats
} from './ui_audio.js';

// ==================== PERSISTENT SAVE STATE ====================
const saveData = {
  bankCash: 15000,
  weaponMk2: false,
  unlockedCars: ['turismo', 'comet']
};

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.bankCash === 'number' && Number.isFinite(parsed.bankCash)) {
        saveData.bankCash = parsed.bankCash;
      }
      saveData.weaponMk2 = !!parsed.weaponMk2;
      if (Array.isArray(parsed.unlockedCars) && parsed.unlockedCars.length > 0) {
        saveData.unlockedCars = parsed.unlockedCars;
      }
    }
  } catch (_) {}
}

function writeSave() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(saveData));
  } catch (_) {}
}

// ==================== PLAYER & WORLD CONTEXT ====================
let _unbankedLoot = 0;
let _wepIdx = 0;

const P = {
  x: 0,
  y: 0.25,
  z: 46,
  vx: 0,
  vy: 0,
  vz: 0,
  yaw: Math.PI,
  onGround: true,
  hp: 100,
  maxHp: 100,
  armor: 75,
  maxArmor: 100,
  stamina: 100,
  inCar: null,
  wanted: 0,
  heatPts: 0,
  spotted: false,
  evading: false,
  evadeProg: 0,
  bustedProg: 0,
  dead: false,
  wasted: false,
  busted: false,
  lkpX: 0,
  lkpZ: 46,
  lastSeenX: 0,
  lastSeenZ: 46,
  ammo: WEAPONS.map(w => w.mag),
  reserve: WEAPONS.map(w => w.maxRes),
  fireCd: 0,
  reloading: false,
  reloadTimer: 0,
  reloadDur: 1.05,
  ragdollTimer: 0,
  ragdollMax: 2.35,
  ragdollCooldown: 0
};

// Unified property aliases across all 5 subsystems
Object.defineProperties(P, {
  unbankedLoot: {
    get: () => _unbankedLoot,
    set: v => { _unbankedLoot = Math.max(0, Number.isFinite(v) ? Math.round(v) : 0); },
    enumerable: true
  },
  loot: {
    get: () => _unbankedLoot,
    set: v => { _unbankedLoot = Math.max(0, Number.isFinite(v) ? Math.round(v) : 0); },
    enumerable: true
  },
  cash: {
    get: () => saveData.bankCash,
    set: v => { if (Number.isFinite(v)) saveData.bankCash = Math.max(0, Math.round(v)); },
    enumerable: true
  },
  wepIdx: {
    get: () => _wepIdx,
    set: v => { if (Number.isFinite(v)) _wepIdx = ((v % WEAPONS.length) + WEAPONS.length) % WEAPONS.length; },
    enumerable: true
  },
  weaponIdx: {
    get: () => _wepIdx,
    set: v => { if (Number.isFinite(v)) _wepIdx = ((v % WEAPONS.length) + WEAPONS.length) % WEAPONS.length; },
    enumerable: true
  },
  inVehicle: {
    get: () => P.inCar,
    set: v => { P.inCar = v; },
    enumerable: false
  },
  vehicle: {
    get: () => P.inCar,
    set: v => { P.inCar = v; },
    enumerable: false
  }
});

const ctx = {
  scene: null,
  camera: null,
  renderer: null,
  composer: null,
  gfx: null,
  assets: null,
  walls: [],
  ramps: [],
  props: [],
  trafficLights: [],
  palmFronds: [],
  robStores: [],
  caseStores: [],
  bank: null,
  gunShops: [],
  repairShops: [],
  safehouse: null,
  fuelPumps: [],
  cashDrops: [],
  heli: null,
  vehicles: [],
  policeCars: [],
  enemiesFoot: [],
  peds: [],
  particles: [],
  tracers: [],
  shells: [],
  skidMarks: [],
  explosions: [],
  projectiles: [],
  player: P,
  playerMesh: null,
  saveData,
  appState: 'loading',
  timePreset: 'golden',
  camMode: 0,
  screenShake: 0,
  timeScale: 1.0,
  callbacks: {}
};

// ==================== INPUT STATE ====================
const keys = {};
let mouseL = false;
let mouseR = false;
let weaponWheelOpen = false;
let isPointerLocked = false;
let camYaw = 0;
let camPitch = 0.16;
const camSmoothLook = new THREE.Vector3(0, 1.5, 46);

// ==================== REUSABLE VFX GEOMETRIES ====================
const sharedBoxGeo = new THREE.BoxGeometry(1, 1, 1);
const sharedShellGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.075, 6);
sharedShellGeo.rotateX(Math.PI / 2);
const sharedSkidGeo = new THREE.PlaneGeometry(0.42, 1.45);
sharedSkidGeo.rotateX(-Math.PI / 2);
const sharedTracerGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 6);
sharedTracerGeo.rotateX(Math.PI / 2);
const sharedSphereGeo = new THREE.SphereGeometry(1, 14, 12);

function spawnParticles(x, y, z, col = 0xf97316, count = 10, speed = 8, size = 0.2, life = 0.5) {
  if (!ctx.scene) return;
  for (let i = 0; i < count; i++) {
    if (ctx.particles.length > 260) {
      const old = ctx.particles.shift();
      ctx.scene.remove(old.mesh);
      old.mesh.material.dispose();
    }
    const mat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
    const m = new THREE.Mesh(sharedBoxGeo, mat);
    const s = size * (0.65 + Math.random() * 0.7);
    m.scale.set(s, s, s);
    m.position.set(x, y, z);
    const vel = new THREE.Vector3(
      (Math.random() - 0.5) * speed,
      1.4 + Math.random() * speed * 0.75,
      (Math.random() - 0.5) * speed
    );
    ctx.scene.add(m);
    const dur = life * (0.7 + Math.random() * 0.55);
    ctx.particles.push({ mesh: m, vel, life: dur, maxLife: dur, gravity: 18 });
  }
}

function spawnShellCasing(origin, yaw = 0) {
  if (!ctx.scene || !origin) return;
  if (ctx.shells.length > 42) {
    const old = ctx.shells.shift();
    ctx.scene.remove(old.mesh);
  }
  const m = new THREE.Mesh(
    sharedShellGeo,
    new THREE.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.85, roughness: 0.25 })
  );
  m.position.copy(origin);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const vel = new THREE.Vector3(
    rx * (2.2 + Math.random() * 1.4),
    2.4 + Math.random() * 1.2,
    rz * (2.2 + Math.random() * 1.4)
  );
  ctx.scene.add(m);
  ctx.shells.push({ mesh: m, vel, life: 1.4 });
}

function spawnSkidMark(x, z, yaw = 0) {
  if (!ctx.scene) return;
  if (ctx.skidMarks.length > 160) {
    const old = ctx.skidMarks.shift();
    ctx.scene.remove(old.mesh);
    old.mesh.material.dispose();
  }
  const mat = new THREE.MeshBasicMaterial({
    color: 0x07090d,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });
  const m = new THREE.Mesh(sharedSkidGeo, mat);
  m.position.set(x, 0.045, z);
  m.rotation.y = yaw;
  ctx.scene.add(m);
  ctx.skidMarks.push({ mesh: m, life: 9.0, maxLife: 9.0 });
}

// Supports both (vecA, vecB, col, thick, dur) and (x1, y1, z1, x2, y2, z2, col)
function spawnTracer(a, b, c = 0xfde047, d = 0.036, e = 0.11, f, g) {
  if (!ctx.scene) return;
  let startVec, endVec, col, thick, dur;
  if (typeof a === 'number') {
    startVec = new THREE.Vector3(a, b, c);
    endVec = new THREE.Vector3(d, e, f);
    col = g ?? 0xfde047;
    thick = 0.036;
    dur = 0.11;
  } else {
    startVec = a;
    endVec = b;
    col = c ?? 0xfde047;
    thick = d ?? 0.036;
    dur = e ?? 0.11;
  }
  if (!startVec || !endVec) return;
  const dist = startVec.distanceTo(endVec);
  if (dist < 0.08) return;
  const len = Math.min(dist, 165);
  const end = startVec.clone().lerp(endVec, len / dist);
  const mat = new THREE.MeshBasicMaterial({
    color: col,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const m = new THREE.Mesh(sharedTracerGeo, mat);
  const scaleThick = thick / 0.032;
  m.scale.set(scaleThick, scaleThick, len);
  m.position.copy(startVec).lerp(end, 0.5);
  m.lookAt(end);
  ctx.scene.add(m);
  ctx.tracers.push({ mesh: m, life: dur, maxLife: dur });
}

function triggerExplosion(x, y, z, radius = 9.5, maxDmg = 180, byPlayer = false) {
  if (!ctx.scene) return;
  AudioFX.explosion();
  ctx.screenShake = Math.max(ctx.screenShake, 0.65);

  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const fireMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const ringGeo = sharedSkidGeo;
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfdba74,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(x, Math.max(0.08, y + 0.08), z);
  ctx.scene.add(ring);

  const core = new THREE.Mesh(sharedSphereGeo, coreMat);
  const fire = new THREE.Mesh(sharedSphereGeo, fireMat);
  core.position.set(x, y + 0.6, z);
  fire.position.set(x, y + 0.8, z);
  const flashLight = new THREE.PointLight(0xff7b1c, 11.0, radius * 4.8, 1.5);
  flashLight.position.set(x, y + 2.0, z);
  ctx.scene.add(core, fire, flashLight);
  ctx.explosions.push({ core, fire, ring, flashLight, age: 0, dur: 0.68, maxR: radius * 0.78 });

  spawnParticles(x, y + 0.8, z, 0xfef08a, 18, 21, 0.34, 0.55);
  spawnParticles(x, y + 0.9, z, 0xf97316, 32, 18, 0.46, 0.85);
  spawnParticles(x, y + 1.1, z, 0xef4444, 22, 14, 0.42, 0.82);
  spawnParticles(x, y + 1.4, z, 0x1e293b, 24, 9.5, 0.68, 1.45);

  if (byPlayer) triggerWanted(2, 75);

  const pd = Math.hypot(P.x - x, P.z - z);
  if (pd < radius) {
    const falloff = 1 - pd / radius;
    const dmg = Math.round(maxDmg * 0.42 * falloff);
    if (dmg > 4) {
      if (!P.inCar) triggerPlayerKnockdown(ctx, P.x - x, P.z - z, 14 * falloff + 6);
      damagePlayer(dmg);
    }
  }

  for (const e of ctx.enemiesFoot) {
    if (!e || e.dead || e.alive === false) continue;
    const ed = Math.hypot(e.x - x, e.z - z);
    if (ed < radius) {
      const f = 1 - ed / radius;
      const dir = new THREE.Vector3(e.x - x, 0.3, e.z - z).normalize();
      damageFootEnemy(ctx, e, maxDmg * f * 1.35, false, new THREE.Vector3(e.x, 1.1, e.z), dir);
    }
  }

  for (const v of ctx.vehicles) {
    if (v.wrecked) continue;
    const vd = Math.hypot(v.x - x, v.z - z);
    if (vd < radius && vd > 0.35) {
      damageVehicle(ctx, v, maxDmg * (1 - vd / radius) * 0.85, byPlayer);
    }
  }

  for (const cop of ctx.policeCars) {
    if (cop.wrecked || cop.dead) continue;
    const cd = Math.hypot(cop.x - x, cop.z - z);
    if (cd < radius) {
      cop.hp = (cop.hp ?? 140) - maxDmg * (1 - cd / radius);
      if (cop.hp <= 0) {
        cop.dead = true;
        cop.wrecked = true;
        cop.despawnTimer = 8;
        spawnParticles(cop.x, 1.2, cop.z, 0xf97316, 18, 12, 0.35, 0.7);
      }
    }
  }
}

function updateVFXAndProps(dt) {
  for (let i = ctx.particles.length - 1; i >= 0; i--) {
    const p = ctx.particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      ctx.scene.remove(p.mesh);
      p.mesh.material.dispose();
      ctx.particles.splice(i, 1);
      continue;
    }
    p.vel.y -= (p.gravity ?? 16) * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    if (p.mesh.position.y < 0.08) {
      p.mesh.position.y = 0.08;
      p.vel.y *= -0.28;
      p.vel.x *= 0.75;
      p.vel.z *= 0.75;
    }
    p.mesh.material.opacity = Math.max(0, (p.life / p.maxLife) * 0.92);
  }

  for (let i = ctx.tracers.length - 1; i >= 0; i--) {
    const tr = ctx.tracers[i];
    tr.life -= dt;
    if (tr.life <= 0) {
      ctx.scene.remove(tr.mesh);
      tr.mesh.material.dispose();
      ctx.tracers.splice(i, 1);
    } else {
      tr.mesh.material.opacity = tr.life / tr.maxLife;
    }
  }

  for (let i = ctx.shells.length - 1; i >= 0; i--) {
    const s = ctx.shells[i];
    s.life -= dt;
    if (s.life <= 0) {
      ctx.scene.remove(s.mesh);
      ctx.shells.splice(i, 1);
      continue;
    }
    s.vel.y -= 18 * dt;
    s.mesh.position.addScaledVector(s.vel, dt);
    s.mesh.rotation.x += 12 * dt;
    s.mesh.rotation.z += 9 * dt;
    if (s.mesh.position.y < 0.06) {
      s.mesh.position.y = 0.06;
      s.vel.y *= -0.42;
      s.vel.x *= 0.65;
      s.vel.z *= 0.65;
    }
  }

  for (let i = ctx.skidMarks.length - 1; i >= 0; i--) {
    const sk = ctx.skidMarks[i];
    sk.life -= dt;
    if (sk.life <= 0) {
      ctx.scene.remove(sk.mesh);
      sk.mesh.material.dispose();
      ctx.skidMarks.splice(i, 1);
    } else if (sk.life < 2.0) {
      sk.mesh.material.opacity = (sk.life / 2.0) * 0.44;
    }
  }

  for (let i = ctx.explosions.length - 1; i >= 0; i--) {
    const ex = ctx.explosions[i];
    ex.age += dt;
    const u = ex.age / ex.dur;
    if (u >= 1) {
      ctx.scene.remove(ex.core, ex.fire, ex.flashLight);
      if (ex.ring) {
        ctx.scene.remove(ex.ring);
        ex.ring.material.dispose();
      }
      ex.core.material.dispose();
      ex.fire.material.dispose();
      ctx.explosions.splice(i, 1);
      continue;
    }
    const scCore = 0.5 + Math.sin(Math.min(1, u * 1.6) * Math.PI * 0.5) * ex.maxR * 0.62;
    const scFire = 0.6 + Math.pow(u, 0.45) * ex.maxR;
    ex.core.scale.setScalar(scCore);
    ex.fire.scale.setScalar(scFire);
    ex.fire.position.y += dt * 2.4;
    if (ex.ring) {
      const scRing = 1.0 + Math.pow(u, 0.55) * ex.maxR * 2.6;
      ex.ring.scale.set(scRing, 1, scRing * 0.32);
      ex.ring.material.opacity = Math.max(0, (1 - u * 1.4) * 0.78);
    }
    ex.core.material.opacity = Math.max(0, (1 - u * 1.35) * 0.95);
    ex.fire.material.opacity = Math.max(0, (1 - u) * 0.82);
    ex.flashLight.intensity = Math.max(0, (1 - u) * 11.0);
  }

  // Smashable street props rigid-body knockback, topple & distant respawn
  if (Array.isArray(ctx.props)) {
    for (let i = 0; i < ctx.props.length; i++) {
      const pr = ctx.props[i];
      if (!pr || !pr.hit || !pr.mesh) continue;
      if (pr.origX === undefined) {
        pr.origX = pr.mesh.position.x;
        pr.origY = pr.mesh.position.y;
        pr.origZ = pr.mesh.position.z;
        pr.origRotY = pr.mesh.rotation.y;
      }
      if (pr.poolMesh && pr.poolMesh.visible) {
        pr.poolMesh.visible = false;
      }
      pr.hitAge = (pr.hitAge || 0) + dt;
      if (!pr.settled) {
        pr.vy = (pr.vy || 0) - 18.5 * dt;
        pr.x += (pr.vx || 0) * dt;
        pr.y = (pr.y ?? pr.origY) + pr.vy * dt;
        pr.z += (pr.vz || 0) * dt;
        pr.mesh.position.set(pr.x, pr.y, pr.z);
        pr.mesh.rotation.x += (pr.rotX || 0) * dt;
        pr.mesh.rotation.z += (pr.rotZ || 0) * dt;

        const groundY = 0.20;
        if (pr.y <= groundY) {
          pr.y = groundY;
          pr.mesh.position.y = groundY;
          pr.vy = Math.abs(pr.vy) > 1.2 ? -pr.vy * 0.26 : 0;
          pr.vx = (pr.vx || 0) * 0.62;
          pr.vz = (pr.vz || 0) * 0.62;
          pr.rotX = (pr.rotX || 0) * 0.58;
          pr.rotZ = (pr.rotZ || 0) * 0.58;
          if (Math.hypot(pr.vx, pr.vz) < 0.22 && Math.abs(pr.vy) < 0.25 && pr.hitAge > 1.1) {
            pr.settled = true;
          }
        }
      } else if (pr.hitAge > 38 && Math.hypot(pr.origX - P.x, pr.origZ - P.z) > 135) {
        pr.hit = false;
        pr.settled = false;
        pr.hitAge = 0;
        pr.x = pr.origX;
        pr.y = pr.origY;
        pr.z = pr.origZ;
        pr.vx = pr.vy = pr.vz = 0;
        pr.rotX = pr.rotZ = 0;
        pr.mesh.position.set(pr.origX, pr.origY, pr.origZ);
        pr.mesh.rotation.set(0, pr.origRotY || 0, 0);
      }
    }
  }
}

// ==================== GAMEPLAY CALLBACKS ====================
function triggerWanted(minStars, pts = 40) {
  const addPts = typeof pts === 'number' && Number.isFinite(pts) ? pts : Math.max(40, (minStars || 1) * 95);
  P.heatPts += addPts;
  const prev = P.wanted;
  if (minStars > P.wanted) P.wanted = minStars;
  if (P.heatPts >= 520 && P.wanted < 5) P.wanted = 5;
  else if (P.heatPts >= 330 && P.wanted < 4) P.wanted = 4;
  else if (P.heatPts >= 165 && P.wanted < 3) P.wanted = 3;

  P.spotted = true;
  P.evadeProg = 0;
  P.lkpX = P.x;
  P.lkpZ = P.z;
  P.lastSeenX = P.x;
  P.lastSeenZ = P.z;

  if (P.wanted > prev) {
    AudioFX.wantedUp();
    const msgs = [
      '',
      'LSPD パトロール部隊が急行中！',
      '警官隊が増援を展開！裏路地で視界を切れ！',
      '高速インターセプター出撃！',
      '警察ヘリ＆SWAT装甲部隊が出動！',
      '最高手配 ★5 — ロス・メトロ全包囲網展開！'
    ];
    showBanner(`WANTED ★${P.wanted}`, msgs[P.wanted] || '', 2300);
    addToast(`手配度上昇 ★${P.wanted}`, 'police');
  }
}

function bankAllLoot(bonusOrMsg = 0) {
  const numBonus = typeof bonusOrMsg === 'number' && Number.isFinite(bonusOrMsg) ? bonusOrMsg : 0;
  const total = Math.round(P.unbankedLoot + numBonus);
  if (total <= 0) return;
  saveData.bankCash += total;
  P.unbankedLoot = 0;
  writeSave();
  AudioFX.escaped();
  const sub = typeof bonusOrMsg === 'string' && bonusOrMsg
    ? `${bonusOrMsg} (+$${total.toLocaleString()})`
    : `+$${total.toLocaleString()} を銀行口座へ確保しました`;
  showBanner('ESCAPED // 資金洗浄完了', sub, 2800);
  addToast(`戦利品入金 +$${total.toLocaleString()}`, 'cash');
}

function damagePlayer(dmg) {
  if (ctx.appState !== 'playing' || dmg <= 0) return;
  let rem = dmg;
  if (P.armor > 0) {
    const absorb = Math.min(P.armor, rem * 0.65);
    P.armor -= absorb;
    rem -= absorb;
  }
  P.hp = Math.max(0, P.hp - rem);
  ctx.screenShake = Math.max(ctx.screenShake, Math.min(0.35, dmg * 0.012));
  if (P.hp <= 0) {
    P.dead = true;
    P.wasted = true;
    triggerFailState('wasted');
  }
}

function triggerFailState(kind = 'wasted') {
  if (ctx.appState === 'failed') return;
  ctx.appState = 'failed';
  ctx.timeScale = 0.22;
  mouseL = false;
  mouseR = false;
  if (document.pointerLockElement) document.exitPointerLock();
  const lost = P.unbankedLoot;
  P.unbankedLoot = 0;
  const sub =
    kind === 'busted'
      ? `LSPDに包囲・逮捕された。未入金の戦利品 ($${lost.toLocaleString()}) は押収されたが、銀行口座残高は維持されている。`
      : `重傷により搬送された。未入金の戦利品 ($${lost.toLocaleString()}) を失ったが、銀行残高と所有車両は維持されている。`;
  showFailScreen(kind, sub, ctx);
}

function respawnAfterFail() {
  hideFailScreen();
  ctx.timeScale = 1.0;
  P.hp = P.maxHp;
  P.armor = 60;
  P.stamina = 100;
  P.dead = false;
  P.wasted = false;
  P.busted = false;
  P.wanted = 0;
  P.heatPts = 0;
  P.spotted = false;
  P.evading = false;
  P.evadeProg = 0;
  P.bustedProg = 0;
  P.ragdollTimer = 0;
  P.inCar = null;
  P.x = 0;
  P.y = 0.25;
  P.z = 46;
  P.vx = P.vy = P.vz = 0;
  if (ctx.playerMesh?.root) {
    ctx.playerMesh.root.visible = true;
    ctx.playerMesh.root.position.set(P.x, P.y, P.z);
  }
  for (const cop of ctx.policeCars) {
    const node = cop.mesh || cop.vis?.root;
    if (node) ctx.scene.remove(node);
  }
  ctx.policeCars.length = 0;
  for (let i = ctx.enemiesFoot.length - 1; i >= 0; i--) {
    const e = ctx.enemiesFoot[i];
    if (!e.isIndoorGuard && e.kind !== 'guard') {
      const node = e.rig?.root || e.vis?.root || e.mesh;
      if (node) ctx.scene.remove(node);
      ctx.enemiesFoot.splice(i, 1);
    }
  }
  if (ctx.heli) {
    ctx.heli.active = false;
    if (ctx.heli.root) ctx.heli.root.visible = false;
    if (ctx.heli.grp) ctx.heli.grp.visible = false;
    if (ctx.heli.spotlightPivot) ctx.heli.spotlightPivot.visible = false;
    if (ctx.heli.groundDisc) ctx.heli.groundDisc.visible = false;
  }
  ctx.appState = 'playing';
  requestGamePointerLock();
  addToast('セントラル医療センター前で復帰しました', '');
}

// ==================== CAMERA DIRECTOR ====================
function updateCamera(dt, nowMs, drivingTel) {
  const camera = ctx.camera;
  if (!camera) return;

  if (ctx.camOverride) {
    camera.position.set(ctx.camOverride.px, ctx.camOverride.py, ctx.camOverride.pz);
    camera.lookAt(ctx.camOverride.lx, ctx.camOverride.ly, ctx.camOverride.lz);
    if (ctx.camOverride.fov && Math.abs(camera.fov - ctx.camOverride.fov) > 0.05) {
      camera.fov = ctx.camOverride.fov;
      camera.updateProjectionMatrix();
    }
    return;
  }

  if (ctx.appState === 'title' || ctx.appState === 'loading') {
    // Cinematic low-angle hero orbit framing the Rosso Corsa Ferrari, palm boulevard, Downtown towers & LOS METRO sign
    const sweep = Math.sin(nowMs * 0.00028);
    const focusX = 5.2;
    const focusZ = 38.5;
    camera.position.set(
      focusX + 5.8 + sweep * 2.8,
      2.05 + Math.sin(nowMs * 0.00042) * 0.35,
      focusZ + 8.6 + Math.cos(nowMs * 0.00028) * 1.6
    );
    camera.lookAt(focusX - 4.2, 5.4, focusZ - 42);
    camera.fov = 54;
    camera.updateProjectionMatrix();
    return;
  }

  const targetPos = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  let desiredFov = 64;

  if (P.inCar) {
    const car = P.inCar;
    const spdRatio = Math.min(1, (drivingTel?.spdKmh || 0) / 215);
    const fwdX = -Math.sin(car.yaw);
    const fwdZ = -Math.cos(car.yaw);

    if (ctx.camMode === 2) {
      targetPos.set(car.x + fwdX * 0.35, car.y + 1.38, car.z + fwdZ * 0.35);
      lookTarget.set(car.x + fwdX * 26, car.y + 1.22, car.z + fwdZ * 26);
      desiredFov = 72 + spdRatio * 10;
      camera.position.lerp(targetPos, Math.min(1, dt * 24));
      camSmoothLook.lerp(lookTarget, Math.min(1, dt * 24));
    } else {
      const dist = (ctx.camMode === 1 ? 5.6 : 7.4) + spdRatio * 1.45 + (drivingTel?.nitroActive ? 0.9 : 0);
      const height = ctx.camMode === 1 ? 2.15 : 2.65;
      targetPos.set(
        car.x + Math.sin(car.yaw) * dist,
        car.y + height,
        car.z + Math.cos(car.yaw) * dist
      );
      lookTarget.set(car.x + fwdX * 4.5, car.y + 1.15, car.z + fwdZ * 4.5);
      desiredFov = 64 + spdRatio * 11 + (drivingTel?.nitroActive ? 6 : 0);
      camera.position.lerp(targetPos, Math.min(1, dt * 11));
      camSmoothLook.lerp(lookTarget, Math.min(1, dt * 14));
    }
  } else {
    const isRagdoll = P.ragdollTimer > 0;
    const ads = mouseR && !isRagdoll && ctx.appState === 'playing';
    const dist = isRagdoll ? 5.0 : ads ? 1.85 : ctx.camMode === 1 ? 2.85 : 3.85;
    const height = isRagdoll ? 1.05 : ads ? 1.56 : 1.62;
    const shoulder = isRagdoll ? 0 : ads ? 0.56 : 0.44;

    const rightX = Math.cos(camYaw);
    const rightZ = -Math.sin(camYaw);
    const backX = Math.sin(camYaw) * Math.cos(camPitch);
    const backZ = Math.cos(camYaw) * Math.cos(camPitch);

    const pivotX = P.x + rightX * shoulder;
    const pivotY = P.y + height;
    const pivotZ = P.z + rightZ * shoulder;

    let safeDist = dist;
    const dirVec = new THREE.Vector3(backX, Math.sin(camPitch), backZ).normalize();
    for (let i = 0; i < ctx.walls.length; i++) {
      const w = ctx.walls[i];
      if (w.active === false || pivotY > w.h) continue;
      for (const frac of [0.45, 0.72, 1.0]) {
        const sx = pivotX + dirVec.x * dist * frac;
        const sz = pivotZ + dirVec.z * dist * frac;
        if (sx > w.minX - 0.28 && sx < w.maxX + 0.28 && sz > w.minZ - 0.28 && sz < w.maxZ + 0.28) {
          safeDist = Math.min(safeDist, Math.max(0.85, dist * frac - 0.35));
          break;
        }
      }
    }

    targetPos.set(
      pivotX + dirVec.x * safeDist,
      Math.max(0.45, pivotY + dirVec.y * safeDist),
      pivotZ + dirVec.z * safeDist
    );
    lookTarget.set(
      pivotX - Math.sin(camYaw) * Math.cos(camPitch) * 24,
      pivotY - Math.sin(camPitch) * 24,
      pivotZ - Math.cos(camYaw) * Math.cos(camPitch) * 24
    );
    desiredFov = ads ? 46 : 64;
    camera.position.lerp(targetPos, Math.min(1, dt * 18));
    camSmoothLook.lerp(lookTarget, Math.min(1, dt * 24));
  }

  if (ctx.screenShake > 0.001) {
    const mag = ctx.screenShake;
    camera.position.x += (Math.random() - 0.5) * mag;
    camera.position.y += (Math.random() - 0.5) * mag;
    ctx.screenShake = Math.max(0, ctx.screenShake - dt * 1.8);
  }

  camera.lookAt(camSmoothLook);
  if (Math.abs(camera.fov - desiredFov) > 0.08) {
    camera.fov += (desiredFov - camera.fov) * Math.min(1, dt * 10);
    camera.updateProjectionMatrix();
  }
}

// ==================== SHOP & UI ACTIONS ====================
function requestGamePointerLock() {
  if (ctx.qaMode) return;
  const canvas = document.getElementById('game-canvas');
  if (canvas && canvas.requestPointerLock) {
    try {
      const res = canvas.requestPointerLock();
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch (_) {}
  }
}

function openShopAndUnlockPointer() {
  if (ctx.appState !== 'playing') return;
  ctx.appState = 'shop';
  mouseL = false;
  mouseR = false;
  if (document.pointerLockElement) document.exitPointerLock();
  openShopModal(ctx);
}

const uiActions = {
  startGame() {
    AudioFX.init();
    AudioFX.inGame = true;
    AudioFX.ui();
    const titleEl = document.getElementById('title-screen');
    const hudEl = document.getElementById('hud');
    if (titleEl) titleEl.classList.add('hidden');
    if (hudEl) hudEl.classList.remove('hidden');
    ctx.appState = 'playing';
    ctx.timeScale = 1.0;
    requestGamePointerLock();
    showBanner('LOS METRO // V', '街を自由に駆け抜け、強盗・逃走せよ', 2400);
  },
  closeShop() {
    closeShopModal();
    if (ctx.appState === 'shop') {
      ctx.appState = 'playing';
      requestGamePointerLock();
    }
  },
  buyArmor() {
    const cost = 1500;
    if (P.armor >= P.maxArmor) { addToast('ボディアーマーは満タンです', ''); return; }
    if (saveData.bankCash < cost) { addToast('銀行残高が不足しています', 'danger'); return; }
    saveData.bankCash -= cost;
    P.armor = P.maxArmor;
    writeSave();
    AudioFX.cash();
    refreshShopModal(ctx);
    addToast('ヘビーボディアーマーを装着しました', 'cash');
  },
  buyAmmo() {
    const cost = 1200;
    if (saveData.bankCash < cost) { addToast('銀行残高が不足しています', 'danger'); return; }
    saveData.bankCash -= cost;
    WEAPONS.forEach((w, i) => {
      P.ammo[i] = w.mag;
      P.reserve[i] = w.maxRes;
    });
    writeSave();
    AudioFX.reload();
    refreshShopModal(ctx);
    addToast('全5種武器の弾薬をフル補充しました', 'cash');
  },
  buyWeaponUpgrade() {
    const cost = 45000;
    if (saveData.bankCash < cost || saveData.weaponMk2) return;
    saveData.bankCash -= cost;
    saveData.weaponMk2 = true;
    writeSave();
    AudioFX.cash();
    refreshShopModal(ctx);
    addToast('Mk.II 強化バレル解放！全武器威力 +35%！', 'cash');
  },
  buyOrSpawnCar(carId) {
    const spec = CAR_SPECS[carId];
    if (!spec) return;
    const owned = saveData.unlockedCars.includes(carId) || spec.price === 0;
    if (!owned) {
      if (saveData.bankCash < spec.price) {
        addToast('銀行残高が不足しています', 'danger');
        return;
      }
      saveData.bankCash -= spec.price;
      saveData.unlockedCars.push(carId);
      writeSave();
      AudioFX.cash();
    }
    const sx = P.x + 3.5;
    const sz = Math.min(CITY_HALF - 12, P.z + 10.5);
    spawnVehicle(ctx, carId, sx, sz, Math.PI * 0.5);
    closeShopModal();
    ctx.appState = 'playing';
    requestGamePointerLock();
    addToast(`${spec.name} を店舗前の道路へ出庫しました！`, 'cash');
  },
  setTimeOfDay(preset) {
    if (!TIME_PRESETS.includes(preset)) return;
    ctx.timePreset = preset;
    ctx.gfx?.setTimeOfDay(preset);
    const labels = { golden: 'ゴールデンアワー', noon: '快晴の正午', dusk: 'トワイライト夕暮れ', night: 'ネオンナイト' };
    addToast(`時間帯変更: ${labels[preset] || preset}`, '');
  },
  setPostFXQuality(mode) {
    ctx.gfx?.setPostFXQuality(mode);
    addToast(`描画品質: ${mode.toUpperCase()}`, '');
  },
  cycleCamera() {
    ctx.camMode = (ctx.camMode + 1) % 3;
    const names = ['標準チェイス視点', 'ダイナミック近接視点', 'ボンネット/ダッシュ視点'];
    addToast(`カメラ切替: ${names[ctx.camMode]}`, '');
  },
  resumeGame() {
    closePauseModal();
    ctx.appState = 'playing';
    requestGamePointerLock();
  },
  returnToTitle() {
    closePauseModal();
    ctx.appState = 'title';
    AudioFX.inGame = false;
    if (document.pointerLockElement) document.exitPointerLock();
    const hudEl = document.getElementById('hud');
    const titleEl = document.getElementById('title-screen');
    if (hudEl) hudEl.classList.add('hidden');
    if (titleEl) titleEl.classList.remove('hidden');
    syncTitleScreenStats(ctx);
  },
  respawnAfterFail
};

// ==================== POPULATE LIVING METROPOLIS ====================
function populateLivingWorld() {
  // Parked curbside out of active traffic lanes so NPCs never dent the hero supercars on boot
  spawnVehicle(ctx, 'turismo', 8.6, 38.5, 0.24, { customColor: 0xd9141e });
  spawnVehicle(ctx, 'comet', -8.8, 41.0, -0.22, { customColor: 0xfacc15 });
  spawnVehicle(ctx, 'kuruma', 14.0, 52.0, Math.PI * 0.5);

  const civPool = ['sedan', 'suv', 'comet', 'tuner', 'turismo', 'sedan'];
  for (let i = 0; i < 22; i++) {
    const axis = i % 2 === 0 ? 'x' : 'z';
    const dir = Math.random() < 0.5 ? 1 : -1;
    const road = ROAD_COORDS[1 + (i % 5)];
    const along = ((i * 53) % 560) - 280;
    const x = axis === 'x' ? along : road + dir * 4.8;
    const z = axis === 'z' ? along : road - dir * 4.8;
    if (Math.hypot(x - P.x, z - P.z) < 22) continue;
    const yaw = axis === 'z' ? (dir > 0 ? Math.PI : 0) : dir > 0 ? -Math.PI / 2 : Math.PI / 2;
    spawnVehicle(ctx, civPool[i % civPool.length], x, z, yaw, { isTraffic: true, axis, dir });
  }

  spawnVehicle(ctx, 'armored', 0, -110, Math.PI, {
    isTraffic: true,
    isArmoredVan: true,
    axis: 'z',
    dir: 1
  });

  spawnPedestrians(ctx, 32);
}

// ==================== INPUT LISTENERS ====================
function bindInputs() {
  document.addEventListener('pointerlockchange', () => {
    isPointerLocked = !!document.pointerLockElement;
  });

  const canvas = document.getElementById('game-canvas');
  canvas?.addEventListener('mousedown', e => {
    if (ctx.appState !== 'playing') return;
    AudioFX.init();
    if (!isPointerLocked && !weaponWheelOpen) {
      requestGamePointerLock();
    }
    if (e.button === 0) {
      mouseL = true;
      if (!P.inCar && !weaponWheelOpen) firePlayerWeapon(ctx, ctx.camera, mouseR);
    } else if (e.button === 2) {
      mouseR = true;
    }
  });

  window.addEventListener('mouseup', e => {
    if (e.button === 0) mouseL = false;
    if (e.button === 2) mouseR = false;
  });

  window.addEventListener('contextmenu', e => e.preventDefault());

  window.addEventListener('mousemove', e => {
    if (ctx.appState !== 'playing' || weaponWheelOpen) return;
    if (!isPointerLocked && !mouseL && !mouseR) return;
    const sens = mouseR ? 0.0015 : 0.0023;
    camYaw -= e.movementX * sens;
    camPitch = Math.max(-0.68, Math.min(0.75, camPitch + e.movementY * sens));
  });

  window.addEventListener('wheel', e => {
    if (ctx.appState !== 'playing' || P.inCar) return;
    const next = (P.wepIdx + (e.deltaY > 0 ? 1 : WEAPONS.length - 1)) % WEAPONS.length;
    switchWeapon(ctx, next);
  }, { passive: true });

  window.addEventListener('keydown', e => {
    const code = e.code;
    keys[code] = true;

    if (code === 'KeyM') { AudioFX.toggleMute(); return; }
    if (code === 'KeyB') { AudioFX.toggleBGM(); return; }

    if (code === 'Escape') {
      if (ctx.appState === 'playing') {
        ctx.appState = 'paused';
        if (document.pointerLockElement) document.exitPointerLock();
        openPauseModal(ctx);
      } else if (ctx.appState === 'paused') {
        uiActions.resumeGame();
      } else if (ctx.appState === 'shop') {
        uiActions.closeShop();
      } else if (ctx.appState === 'legend') {
        closeLegendModal();
        ctx.appState = 'playing';
      }
      return;
    }

    if (ctx.appState !== 'playing') return;

    if (code === 'Tab' || code === 'KeyQ') {
      e.preventDefault();
      if (!P.inCar && !weaponWheelOpen) {
        weaponWheelOpen = true;
        toggleWeaponWheel(true, ctx);
      }
      return;
    }

    if (code >= 'Digit1' && code <= 'Digit5') {
      switchWeapon(ctx, parseInt(code.slice(5), 10) - 1);
    } else if (code === 'KeyF') {
      handleEnterExitVehicle(ctx);
    } else if (code === 'KeyE') {
      handleInteractE(ctx);
    } else if (code === 'KeyR') {
      if (P.inCar) {
        P.inCar.vx = P.inCar.vz = 0;
        P.inCar.y = 0;
        addToast('車両姿勢をリセットしました', '');
      } else {
        startReload(ctx);
      }
    } else if (code === 'KeyV') {
      uiActions.cycleCamera();
    } else if (code === 'KeyT') {
      const nextIdx = (TIME_PRESETS.indexOf(ctx.timePreset) + 1) % TIME_PRESETS.length;
      uiActions.setTimeOfDay(TIME_PRESETS[nextIdx]);
    } else if (code === 'KeyL') {
      ctx.appState = 'legend';
      if (document.pointerLockElement) document.exitPointerLock();
      openLegendModal();
    }
  });

  window.addEventListener('keyup', e => {
    keys[e.code] = false;
    if ((e.code === 'Tab' || e.code === 'KeyQ') && weaponWheelOpen) {
      weaponWheelOpen = false;
      const picked = toggleWeaponWheel(false, ctx);
      if (typeof picked === 'number' && picked >= 0 && picked < WEAPONS.length) {
        switchWeapon(ctx, picked);
      }
    }
  });

  window.addEventListener('resize', () => {
    ctx.gfx?.resizeGraphics(window.innerWidth, window.innerHeight);
  });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      ctx.gfx?.resizeGraphics(window.innerWidth, window.innerHeight);
    });
    ro.observe(document.documentElement);
  }
}

// ==================== QA / VISUAL AUDIT HARNESS (?qa=1 ONLY) ====================
function setupQAHarness() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('qa') !== '1') return null;
  ctx.qaMode = true;

  let nanGeos = 0;
  ctx.scene?.traverse(obj => {
    if (obj.isMesh && obj.geometry) {
      if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
      const r = obj.geometry.boundingSphere?.radius;
      if (typeof r === 'number' && Number.isNaN(r)) nanGeos++;
    }
  });

  let hudVisible = params.get('hud') !== '0';
  let cleanMode = params.get('clean') === '1';

  const bar = document.createElement('div');
  bar.id = 'qa-bar';
  bar.style.cssText = [
    'position:fixed', 'top:8px', 'left:8px', 'z-index:99999',
    'display:flex', 'flex-wrap:wrap', 'gap:4px', 'align-items:center',
    'background:rgba(4,8,16,0.84)', 'border:1px solid rgba(56,189,248,0.45)',
    'border-radius:6px', 'padding:4px 8px', 'font:600 11px/1.3 Consolas,monospace',
    'color:#e2e8f0', 'pointer-events:auto', 'backdrop-filter:blur(6px)'
  ].join(';');

  const statsSpan = document.createElement('span');
  statsSpan.id = 'qa-stats';
  statsSpan.style.marginRight = '6px';
  statsSpan.textContent = 'QA INIT';
  bar.appendChild(statsSpan);

  const syncVisibility = () => {
    const hud = document.getElementById('hud');
    const title = document.getElementById('title-screen');
    const toastStack = document.getElementById('toast-stack');
    if (ctx.appState !== 'title') {
      if (hud) hud.classList.toggle('hidden', !hudVisible || cleanMode);
      if (title) title.classList.add('hidden');
    }
    bar.style.display = cleanMode ? 'none' : 'flex';
    if (toastStack) toastStack.style.top = cleanMode ? '' : '44px';
  };

  const ensurePlaying = () => {
    if (ctx.appState === 'title') {
      uiActions.startGame();
    }
    ctx.camOverride = null;
  };

  const exitCarIfInOne = () => {
    if (P.inCar) {
      handleEnterExitVehicle(ctx);
    }
  };

  const syncPlayerRig = () => {
    const root = ctx.playerRig?.root || ctx.playerMesh?.root || ctx.playerMesh;
    if (root && root.position) {
      root.position.set(P.x, P.y, P.z);
      if (root.rotation) root.rotation.y = P.yaw || 0;
      root.visible = !P.inCar;
    }
  };

  let frames = 0;
  let acc = 0;
  let lastFps = 60;

  const refreshStatsText = () => {
    const info = ctx.renderer?.info?.render;
    const calls = ctx.scene?.userData?.lastRenderCalls ?? info?.calls ?? 0;
    const tris = ctx.scene?.userData?.lastRenderTris ?? info?.triangles ?? 0;
    statsSpan.textContent = `FPS:${lastFps} | Calls:${calls} | Tris:${Math.round(tris / 1000)}k | NaN:${nanGeos} | View:${ctx.qaPreset || ctx.appState}`;
  };

  const clearTransientVFX = () => {
    for (let i = ctx.particles.length - 1; i >= 0; i--) {
      const p = ctx.particles[i];
      if (p?.mesh) {
        ctx.scene?.remove(p.mesh);
        p.mesh.material?.dispose?.();
      }
    }
    ctx.particles.length = 0;
    for (let i = ctx.tracers.length - 1; i >= 0; i--) {
      const tr = ctx.tracers[i];
      if (tr?.mesh) {
        ctx.scene?.remove(tr.mesh);
        tr.mesh.material?.dispose?.();
      }
    }
    ctx.tracers.length = 0;
    for (let i = ctx.explosions.length - 1; i >= 0; i--) {
      const ex = ctx.explosions[i];
      if (ex) {
        ctx.scene?.remove(ex.core, ex.fire, ex.flashLight);
        if (ex.ring) {
          ctx.scene?.remove(ex.ring);
          ex.ring.material?.dispose?.();
        }
        ex.core?.material?.dispose?.();
        ex.fire?.material?.dispose?.();
      }
    }
    ctx.explosions.length = 0;
    ctx.screenShake = 0;
  };

  const applyPreset = name => {
    ctx.qaPreset = name;
    ctx.qaChaseStageActive = false;
    if (name === 'title') {
      ctx.camOverride = null;
      uiActions.setTimeOfDay('golden');
      uiActions.returnToTitle();
      bar.style.display = cleanMode ? 'none' : 'flex';
      refreshStatsText();
      return;
    }
    ensurePlaying();
    if (name === 'downtown_golden') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('golden');
      P.wanted = 0; P.heatPts = 0;
      P.x = 0; P.y = 0.25; P.z = 48; P.yaw = Math.PI;
      syncPlayerRig();
      camYaw = 0; camPitch = 0.06;
      ctx.camOverride = null;
    } else if (name === 'supercar_closeup') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('golden');
      P.wanted = 0; P.heatPts = 0;
      const heroCar = ctx.vehicles.find(v => v.spec?.id === 'turismo' && !v.isTraffic) || spawnVehicle(ctx, 'turismo', 6.4, 38.0, 0.42, { customColor: 0xd9141e });
      heroCar.wrecked = false;
      heroCar.hp = heroCar.maxHp || 180;
      repairVehicleTires(heroCar);
      repaintVehicle(heroCar, 0xd9141e);
      heroCar.x = 5.4; heroCar.y = 0; heroCar.z = 38.0; heroCar.yaw = 0.48;
      heroCar.vx = heroCar.vz = 0;
      if (heroCar.vis?.root) {
        heroCar.vis.root.position.set(heroCar.x, 0, heroCar.z);
        heroCar.vis.root.rotation.set(0, heroCar.yaw, 0);
      }
      P.x = 1.6; P.y = 0.25; P.z = 39.2; P.yaw = -0.45;
      syncPlayerRig();
      ctx.camOverride = { px: 9.4, py: 1.48, pz: 43.2, lx: 3.6, ly: 1.05, lz: 34.0, fov: 50 };
    } else if (name === 'driving_action') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('golden');
      P.wanted = 0; P.heatPts = 0;
      const heroCar = ctx.vehicles.find(v => v.spec?.id === 'turismo' && !v.isTraffic) || spawnVehicle(ctx, 'turismo', 4.8, 36.0, 0, { customColor: 0xd9141e });
      heroCar.wrecked = false;
      heroCar.hp = heroCar.maxHp || 180;
      repairVehicleTires(heroCar);
      repaintVehicle(heroCar, 0xd9141e);
      heroCar.x = 4.8; heroCar.y = 0; heroCar.z = 36.0; heroCar.yaw = 0;
      heroCar.vx = 0; heroCar.vz = -28; heroCar.speed = 28;
      if (heroCar.vis?.root) {
        heroCar.vis.root.position.set(heroCar.x, 0, heroCar.z);
        heroCar.vis.root.rotation.set(0, heroCar.yaw, 0);
      }
      // Seat player directly inside heroCar for deterministic driving HUD + chase camera
      P.inCar = heroCar;
      heroCar.isPlayer = true;
      heroCar.driver = 'player';
      P.x = heroCar.x; P.y = heroCar.y; P.z = heroCar.z; P.yaw = heroCar.yaw;
      syncPlayerRig();
      ctx.camMode = 0;
      ctx.camOverride = null;
    } else if (name === 'beach_noon') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('noon');
      P.wanted = 0; P.heatPts = 0;
      P.x = -364; P.y = 0.25; P.z = 12; P.yaw = Math.PI * 0.62;
      syncPlayerRig();
      ctx.camOverride = { px: -355.0, py: 4.8, pz: 24.0, lx: -405.0, ly: 4.2, lz: -55.0, fov: 56 };
    } else if (name === 'vinewood_dusk') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('dusk');
      P.wanted = 0; P.heatPts = 0;
      P.x = 0; P.y = 0.25; P.z = -245; P.yaw = Math.PI;
      syncPlayerRig();
      ctx.camOverride = { px: 0.0, py: 9.2, pz: -228.0, lx: 0.0, ly: 38.0, lz: -542.0, fov: 54 };
    } else if (name === 'night_chase') {
      exitCarIfInOne();
      clearTransientVFX();
      uiActions.setTimeOfDay('night');

      // Clear any outdoor foot enemies & relocate central-boulevard NPC traffic so zero stray collisions occur
      for (let i = ctx.enemiesFoot.length - 1; i >= 0; i--) {
        const e = ctx.enemiesFoot[i];
        if (e && !e.isIndoorGuard && e.kind !== 'guard') {
          const node = e.rig?.root || e.vis?.root || e.mesh;
          if (node) ctx.scene?.remove(node);
          ctx.enemiesFoot.splice(i, 1);
        }
      }
      for (let i = 0; i < ctx.vehicles.length; i++) {
        const tv = ctx.vehicles[i];
        if (tv && tv.isTraffic && Math.abs(tv.x) < 16.5 && tv.z > -45 && tv.z < 62) {
          tv.x = 125.2;
          tv.z = -60 - i * 16;
          tv.roadCoord = 120;
          tv.axis = 'z';
          tv.dir = -1;
          tv.vx = 0;
          tv.vz = -16;
          if (tv.vis?.root) tv.vis.root.position.set(tv.x, 0, tv.z);
        }
      }

      // Hero Rosso Corsa Grotti Turismo R counter-steering cleanly through the central avenue
      const heroCar = ctx.vehicles.find(v => v.spec?.id === 'turismo' && !v.isTraffic) || spawnVehicle(ctx, 'turismo', 3.4, 24.5, 0.22, { customColor: 0xd9141e });
      heroCar.wrecked = false;
      heroCar.hp = heroCar.maxHp || 180;
      repairVehicleTires(heroCar);
      repaintVehicle(heroCar, 0xd9141e);
      heroCar.x = 3.4; heroCar.y = 0; heroCar.z = 24.5; heroCar.yaw = 0.22;
      heroCar.vx = 0; heroCar.vz = 0; heroCar.speed = 32;
      heroCar.steer = -0.26;
      heroCar.rollVis = -0.025;
      heroCar.pitchVis = 0.015;
      if (heroCar.vis?.root) {
        heroCar.vis.root.position.set(heroCar.x, 0, heroCar.z);
        heroCar.vis.root.rotation.set(0, heroCar.yaw, 0);
        heroCar.vis.chassis?.rotation.set(heroCar.pitchVis, 0, heroCar.rollVis);
        for (const fp of heroCar.vis.frontPivots || []) fp.rotation.y = heroCar.steer;
        if (heroCar.vis.beamPool) heroCar.vis.beamPool.visible = true;
        if (heroCar.vis.headlightCones) heroCar.vis.headlightCones.visible = true;
        if (heroCar.vis.brakeMat) heroCar.vis.brakeMat.emissiveIntensity = 3.2;
      }

      // Lay twin drift tire skid marks behind the Ferrari's rear tires for dynamic pursuit motion
      for (let s = 1; s <= 5; s++) {
        const tz = heroCar.z + 1.4 + s * 1.35;
        const tx = heroCar.x + s * 0.24;
        spawnSkidMark(tx - 0.82, tz, heroCar.yaw + s * 0.018);
        spawnSkidMark(tx + 0.82, tz, heroCar.yaw + s * 0.018);
      }

      P.inCar = heroCar;
      heroCar.isPlayer = true;
      heroCar.driver = 'player';
      P.x = heroCar.x; P.y = 0; P.z = heroCar.z; P.yaw = heroCar.yaw;
      P.bustedProg = 0;
      syncPlayerRig();
      triggerWanted(4, 420);

      // Rebuild clean 3-unit LSPD pursuit pack (2 Stanier Cruisers + 1 Fastback Interceptor GT) at 7.6m..13.7m spacing
      for (const oldCop of ctx.policeCars) {
        const node = oldCop.mesh || oldCop.vis?.root;
        if (node) ctx.scene?.remove(node);
      }
      ctx.policeCars.length = 0;
      const copKinds = ['cruiser', 'cruiser', 'interceptor'];
      for (let c = 0; c < 3; c++) {
        spawnPoliceCar(ctx, copKinds[c]);
      }

      // Golden-Ratio surround formation (zero overlap: 7.62m, 9.90m, 13.74m from heroCar!)
      const chaseFormation = [
        { x: -2.6, z: 29.2, yaw: -0.28, steer: -0.18 }, // Left-rear cruiser flanking hard
        { x: 6.8, z: 15.2, yaw: 2.58, steer: 0.20 },    // Right-ahead cruiser angling to block
        { x: -3.8, z: 12.8, yaw: -2.62, steer: -0.16 }  // Ahead-left LSPD Interceptor GT closing in
      ];
      for (let c = 0; c < 3; c++) {
        const cop = ctx.policeCars[c];
        const cf = chaseFormation[c];
        if (!cop || !cf) continue;
        cop.dead = false;
        cop.exploded = false;
        cop.hp = cop.maxHp || 165;
        repairVehicleTires(cop);
        cop.x = cf.x; cop.y = 0; cop.z = cf.z; cop.yaw = cf.yaw;
        cop.vx = 0; cop.vz = 0; cop.speed = 28;
        cop.sirenPhase = c * 2.1;
        if (cop.mesh) {
          cop.mesh.position.set(cf.x, 0, cf.z);
          cop.mesh.rotation.set(0, cf.yaw, 0);
        }
        if (cop.vis) {
          if (cop.vis.beamPool) cop.vis.beamPool.visible = true;
          if (cop.vis.headlightCones) cop.vis.headlightCones.visible = true;
          for (const fp of cop.vis.frontPivots || []) fp.rotation.y = cf.steer;
        }
      }

      // Position LSPD Maverick Helicopter in upper-left canyon sky aiming volumetric searchlight onto heroCar
      if (ctx.heli) {
        ctx.heli.active = true;
        ctx.heli.dead = false;
        ctx.heli.respawnCooldown = 0;
        ctx.heli.x = -10.5;
        ctx.heli.y = 17.2;
        ctx.heli.z = 0.0;
        ctx.heli.vx = 0;
        ctx.heli.vz = 0;
        ctx.heli.spotX = 3.2;
        ctx.heli.spotZ = 24.0;
        if (ctx.heli.root) {
          ctx.heli.root.visible = true;
          ctx.heli.root.position.set(ctx.heli.x, ctx.heli.y, ctx.heli.z);
        }
      }

      // Low-angle cinematic camera framing: Asphalt + Ferrari + 3 LSPD units + Heli & Searchlight + LOS METRO Sign + Crescent Moon!
      ctx.camOverride = { px: 8.6, py: 2.05, pz: 38.6, lx: -0.6, ly: 7.2, lz: 4.0, fov: 60 };
      ctx.qaChaseStageActive = true;
      ctx._qaChaseHero = heroCar;
      ctx._qaChaseFormation = chaseFormation;
    } else if (name === 'bank_interior') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('golden');
      P.wanted = 0; P.heatPts = 0;
      const bk = ctx.bank;
      if (bk) {
        P.x = bk.x - 2.2;
        P.y = 0.26;
        P.z = bk.z + 5.8;
        P.yaw = Math.PI;
        syncPlayerRig();
        ctx.camOverride = {
          px: bk.x + 2.4,
          py: 2.75,
          pz: bk.z + 10.2,
          lx: bk.x - 0.3,
          ly: 2.15,
          lz: bk.z - 4.5,
          fov: 62
        };
      }
    } else if (name === 'jewelry_interior') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('noon');
      P.wanted = 0; P.heatPts = 0;
      const jw = ctx.caseStores?.find(s => s.kind === 'jewelry') || ctx.caseStores?.[0];
      if (jw) {
        P.x = jw.x - 1.8;
        P.y = 0.26;
        P.z = jw.z + 4.8;
        P.yaw = Math.PI;
        syncPlayerRig();
        ctx.camOverride = {
          px: jw.x + 1.8,
          py: 2.38,
          pz: jw.z + 7.4,
          lx: jw.x - 0.4,
          ly: 1.45,
          lz: jw.z - 4.2,
          fov: 62
        };
      }
    } else if (name === 'pawn_interior') {
      exitCarIfInOne();
      uiActions.setTimeOfDay('golden');
      P.wanted = 0; P.heatPts = 0;
      const pw = ctx.caseStores?.find(s => s.kind === 'pawn') || ctx.caseStores?.[0];
      if (pw) {
        P.x = pw.x - 1.6;
        P.y = 0.26;
        P.z = pw.z + 4.2;
        P.yaw = Math.PI;
        syncPlayerRig();
        ctx.camOverride = {
          px: pw.x + 1.5,
          py: 2.28,
          pz: pw.z + 6.5,
          lx: pw.x - 0.3,
          ly: 1.38,
          lz: pw.z - 3.8,
          fov: 62
        };
      }
    }
    syncVisibility();
    refreshStatsText();
  };

  const presets = [
    ['Title', 'title'],
    ['Downtown', 'downtown_golden'],
    ['Supercar', 'supercar_closeup'],
    ['Drive', 'driving_action'],
    ['Beach', 'beach_noon'],
    ['Vinewood', 'vinewood_dusk'],
    ['NightChase', 'night_chase'],
    ['Bank', 'bank_interior'],
    ['Jewelry', 'jewelry_interior'],
    ['Pawn', 'pawn_interior']
  ];
  for (const [label, id] of presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = `qa-btn-${id}`;
    btn.textContent = label;
    btn.style.cssText = 'background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:4px;padding:2px 6px;cursor:pointer;font:600 10px Consolas,monospace;';
    btn.addEventListener('click', () => applyPreset(id));
    bar.appendChild(btn);
  }

  const hudBtn = document.createElement('button');
  hudBtn.type = 'button';
  hudBtn.id = 'qa-btn-hud';
  hudBtn.textContent = 'HUD';
  hudBtn.style.cssText = 'background:#0f766e;color:#fff;border:1px solid #14b8a6;border-radius:4px;padding:2px 6px;cursor:pointer;font:600 10px Consolas,monospace;';
  hudBtn.addEventListener('click', () => {
    hudVisible = !hudVisible;
    syncVisibility();
  });
  bar.appendChild(hudBtn);

  const cleanBtn = document.createElement('button');
  cleanBtn.type = 'button';
  cleanBtn.id = 'qa-btn-clean';
  cleanBtn.textContent = 'Clean(F9)';
  cleanBtn.style.cssText = 'background:#7c2d12;color:#fff;border:1px solid #f97316;border-radius:4px;padding:2px 6px;cursor:pointer;font:600 10px Consolas,monospace;';
  cleanBtn.addEventListener('click', () => {
    cleanMode = true;
    syncVisibility();
  });
  bar.appendChild(cleanBtn);

  document.body.appendChild(bar);

  window.addEventListener('keydown', e => {
    if (e.code === 'F9') {
      e.preventDefault();
      cleanMode = !cleanMode;
      syncVisibility();
    } else if (e.code === 'F8') {
      e.preventDefault();
      ctx.camOverride = null;
    }
  });

  const initTime = params.get('time');
  if (initTime && TIME_PRESETS.includes(initTime)) {
    uiActions.setTimeOfDay(initTime);
  }
  const initView = params.get('view');
  if (params.get('autostart') === '1' && !initView) {
    uiActions.startGame();
  }
  if (initView) {
    applyPreset(initView);
  }
  syncVisibility();

  return {
    update(rawDt) {
      frames++;
      acc += rawDt;
      if (acc >= 0.4) {
        lastFps = Math.round(frames / acc);
        frames = 0;
        acc = 0;
        refreshStatsText();
      }
    }
  };
}

// ==================== BOOTSTRAP & MASTER LOOP ====================
async function bootstrap() {
  loadSave();
  createDOMStructure();

  Object.assign(ctx.callbacks, {
    addToast,
    showBanner: (t, s, ms) => showBanner(t, s, typeof ms === 'number' ? ms : 2600),
    popDmg: (a, b, c, d, e) => {
      if (typeof a === 'number') {
        let cls = '';
        if (e === true || e === 'crit') cls = 'crit';
        else if (typeof e === 'string') {
          if (e.includes('4ade80') || e.includes('34d399') || e === 'cash') cls = 'cash';
          else if (e.includes('facc15') || e.includes('fbbf24') || e === 'loot') cls = 'loot';
          else cls = e;
        }
        popDmg({ x: a, y: b, z: c }, ctx.camera, d, cls);
      } else {
        popDmg(a, ctx.camera, b, c);
      }
    },
    triggerHitmarker,
    triggerWanted,
    bankAllLoot,
    damagePlayer,
    triggerFailState,
    triggerBusted: () => triggerFailState('busted'),
    triggerPlayerKnockdown: (vx, vz, spd) => triggerPlayerKnockdown(ctx, vx, vz, spd),
    damageVehicle: (v, dmg, byPlayer = false) => damageVehicle(ctx, v, dmg, byPlayer),
    punctureVehicleTire: (v, tireIdx, hitPos = null) => punctureVehicleTire(ctx, v, tireIdx, hitPos),
    repairVehicleTires: v => repairVehicleTires(v),
    onTireBurst: () => {
      AudioFX.glassShatter?.() || AudioFX.hit?.();
    },
    spawnParticles,
    spawnTracer,
    spawnShellCasing,
    spawnSkidMark,
    triggerExplosion,
    beginCounterRobbery: st => beginCounterRobbery(ctx, st),
    smashDisplayCase: (c, st) => smashDisplayCase(ctx, c, st),
    detonateFuelPump: fp => detonateFuelPump(ctx, fp),
    spillArmoredVanCash: v => spillArmoredVanCash(ctx, v),
    switchWeapon: idx => switchWeapon(ctx, idx),
    openShop: openShopAndUnlockPointer,
    writeSave
  });

  setLoadingProgress(5, 'PBRテクスチャ・HDRI・3Dモデルを読み込み中…');
  const assets = await loadCoreAssets((pct, label) => {
    setLoadingProgress(Math.min(82, pct * 0.82), label);
  });
  ctx.assets = assets;

  setLoadingProgress(86, 'WebGL2 PBR レンダリングエンジンを初期化中…');
  const canvas = document.getElementById('game-canvas');
  const gfx = initGraphics(canvas, assets);
  ctx.gfx = gfx;
  ctx.scene = gfx.scene;
  ctx.camera = gfx.camera;
  ctx.renderer = gfx.renderer;
  ctx.composer = gfx.composer;

  setLoadingProgress(91, '高層都市ロス・メトロ＆海岸・ヒルズを構築中…');
  buildMetropolisWorld(ctx);

  setLoadingProgress(95, '8種の店舗内装・中央銀行金庫・警察網を配置中…');
  buildAllInteriors(ctx);

  setLoadingProgress(98, 'プレイヤー・スーパーカー・市民トラフィックを生成中…');
  initPlayerCharacter(ctx);
  populateLivingWorld();
  gfx.setTimeOfDay('golden');

  initUI(ctx, uiActions);
  syncTitleScreenStats(ctx);
  bindInputs();

  setLoadingProgress(100, '準備完了 — WELCOME TO LOS METRO');
  hideLoadingOverlay();
  ctx.appState = 'title';
  const qaHarness = setupQAHarness();

  window.LMV = {
    ctx,
    uiActions,
    startGame: () => uiActions.startGame(),
    setTimeOfDay: preset => uiActions.setTimeOfDay(preset),
    cycleCamera: () => uiActions.cycleCamera(),
    spawnCar: id => spawnVehicle(ctx, id, P.x + 3.8, P.z - 5.5, P.yaw),
    damageVehicle: (v, dmg, byPlayer = false) => damageVehicle(ctx, v, dmg, byPlayer),
    punctureVehicleTire: (v, tireIdx, hitPos = null) => punctureVehicleTire(ctx, v, tireIdx, hitPos),
    getVehicleTireWorldPos,
    enterNearestCar: () => handleEnterExitVehicle(ctx),
    triggerWanted: stars => triggerWanted(stars, stars * 110),
    setCameraAngle: (yaw, pitch = 0.14) => { camYaw = yaw; camPitch = pitch; },
    teleport: (x, z, yaw = null) => {
      if (P.inCar) {
        P.inCar.x = x;
        P.inCar.z = z;
        P.inCar.vx = P.inCar.vz = 0;
        if (yaw !== null) P.inCar.yaw = yaw;
      } else {
        P.x = x;
        P.z = z;
        P.vx = P.vz = 0;
        if (yaw !== null) {
          P.yaw = yaw;
          camYaw = yaw - Math.PI;
        }
      }
    },
    setHUDVisible: vis => {
      const hud = document.getElementById('hud');
      const title = document.getElementById('title-screen');
      if (hud) hud.classList.toggle('hidden', !vis);
      if (!vis && title) title.classList.add('hidden');
    }
  };

  let lastTime = performance.now();
  function animate(nowMs) {
    requestAnimationFrame(animate);
    const rawDt = Math.min(0.05, Math.max(0.001, (nowMs - lastTime) / 1000));
    lastTime = nowMs;
    const dt = rawDt * ctx.timeScale;
    const nowSec = nowMs * 0.001;

    let drivingTel = null;
    let promptText = null;

    if (ctx.appState === 'playing' || ctx.appState === 'failed') {
      const input = {
        forward: !!(keys.KeyW || keys.ArrowUp),
        backward: !!(keys.KeyS || keys.ArrowDown),
        left: !!(keys.KeyA || keys.ArrowLeft),
        right: !!(keys.KeyD || keys.ArrowRight),
        throttle: !!(keys.KeyW || keys.ArrowUp),
        brake: !!(keys.KeyS || keys.ArrowDown),
        sprint: !!(keys.ShiftLeft || keys.ShiftRight),
        nitro: !!(keys.ShiftLeft || keys.ShiftRight),
        jump: !!keys.Space,
        handbrake: !!keys.Space,
        aim: mouseR
      };

      if (
        ctx.qaChaseStageActive &&
        (!ctx.camOverride ||
          ctx.qaPreset !== 'night_chase' ||
          input.forward ||
          input.backward ||
          input.left ||
          input.right ||
          input.handbrake)
      ) {
        ctx.qaChaseStageActive = false;
      }

      if (ctx.appState === 'playing') {
        if (P.inCar) {
          drivingTel = updatePlayerDriving(ctx, dt, input);
          if (drivingTel?.gearShifted) AudioFX.gearShift();
          if (P.inCar) {
            P.x = P.inCar.x;
            P.y = P.inCar.y;
            P.z = P.inCar.z;
          }
        } else {
          const footRes = updatePlayerOnFoot(ctx, dt, input, camYaw, camPitch);
          if (footRes?.onStep) AudioFX.step();
          const curWep = WEAPONS[P.wepIdx];
          if (mouseL && curWep?.auto && !weaponWheelOpen) {
            firePlayerWeapon(ctx, ctx.camera, mouseR);
          }
        }
      }

      // Keep heroCar marked as high-speed chase during staged NightChase QA capture so police AI
      // runs sirens/rotors without triggering stopped-car dismount/ramming collisions
      if (ctx.qaChaseStageActive && ctx._qaChaseHero) {
        ctx._qaChaseHero.speed = 32;
      }

      updateTrafficVehicles(ctx, dt);
      updateFootEnemiesAndPeds(ctx, dt, nowSec);
      updateProjectiles(ctx, dt);
      updateHeistsAndPolice(ctx, dt, nowSec);
      updateVFXAndProps(dt);

      if (ctx.qaChaseStageActive && ctx.camOverride) {
        const hc = ctx._qaChaseHero;
        if (hc && !hc.wrecked) {
          hc.x = 3.4; hc.y = 0; hc.z = 24.5; hc.yaw = 0.22;
          hc.vx = 0; hc.vz = 0; hc.speed = 32;
          hc.steer = -0.26;
          if (hc.vis?.root) {
            hc.vis.root.position.set(hc.x, 0, hc.z);
            hc.vis.root.rotation.set(0, hc.yaw, 0);
            hc.vis.chassis?.rotation.set(0.015, 0, -0.025);
            for (const fp of hc.vis.frontPivots || []) fp.rotation.y = hc.steer;
            for (const w of hc.vis.allWheels || []) w.rotation.x -= rawDt * 42;
            if (hc.vis.brakeMat) hc.vis.brakeMat.emissiveIntensity = 3.2;
          }
          P.x = hc.x; P.y = 0; P.z = hc.z; P.yaw = hc.yaw;
          P.bustedProg = 0;
          P.spotted = true;
          P.evading = false;
        }
        const fm = ctx._qaChaseFormation;
        if (Array.isArray(fm)) {
          for (let c = 0; c < Math.min(fm.length, ctx.policeCars.length); c++) {
            const cop = ctx.policeCars[c];
            const cf = fm[c];
            if (!cop || !cf) continue;
            cop.x = cf.x; cop.y = 0; cop.z = cf.z; cop.yaw = cf.yaw;
            cop.vx = 0; cop.vz = 0; cop.speed = 28;
            if (cop.mesh) {
              cop.mesh.position.set(cf.x, 0, cf.z);
              cop.mesh.rotation.set(0, cf.yaw, 0);
            }
            if (cop.vis) {
              for (const fp of cop.vis.frontPivots || []) fp.rotation.y = cf.steer;
              for (const w of cop.vis.allWheels || []) w.rotation.x -= rawDt * 38;
            }
          }
          while (ctx.policeCars.length > 3) {
            const extra = ctx.policeCars.pop();
            if (extra?.mesh) ctx.scene?.remove(extra.mesh);
          }
        }
        if (ctx.heli) {
          ctx.heli.active = true;
          ctx.heli.x = -10.5 + Math.sin(nowSec * 0.9) * 0.35;
          ctx.heli.y = 17.2 + Math.sin(nowSec * 1.6) * 0.28;
          ctx.heli.z = 0.0 + Math.cos(nowSec * 0.8) * 0.30;
          ctx.heli.vx = 0;
          ctx.heli.vz = 0;
          ctx.heli.spotX = 3.2 + Math.sin(nowSec * 1.4) * 0.45;
          ctx.heli.spotZ = 24.2 + Math.cos(nowSec * 1.2) * 0.45;
          if (ctx.heli.root) {
            ctx.heli.root.visible = true;
            ctx.heli.root.position.set(ctx.heli.x, ctx.heli.y, ctx.heli.z);
            const hYaw = Math.atan2(3.4 - ctx.heli.x, 24.5 - ctx.heli.z);
            ctx.heli.root.rotation.set(0.10, hYaw, -0.05);
          }
          if (ctx.heli.spotlightPivot && ctx.heli.coneMesh) {
            ctx.heli.spotlightPivot.visible = true;
            ctx.heli.spotlightPivot.position.set(ctx.heli.x, ctx.heli.y - 1.1, ctx.heli.z);
            const spotTarget = new THREE.Vector3(ctx.heli.spotX, 0.08, ctx.heli.spotZ);
            ctx.heli.spotlightPivot.lookAt(spotTarget);
            ctx.heli.coneMesh.scale.set(1, 1, ctx.heli.spotlightPivot.position.distanceTo(spotTarget));
          }
          if (ctx.heli.groundDisc) {
            ctx.heli.groundDisc.visible = true;
            ctx.heli.groundDisc.position.set(ctx.heli.spotX, 0.06, ctx.heli.spotZ);
          }
          if (ctx.heli.spotGroundLight) {
            ctx.heli.spotGroundLight.position.set(ctx.heli.spotX, 3.2, ctx.heli.spotZ);
            ctx.heli.spotGroundLight.intensity = 4.6;
          }
        }
        if (drivingTel) {
          drivingTel.spdKmh = 148;
          drivingTel.gear = 'G4';
          drivingTel.rpm = 0.78;
        }
      }

      promptText = ctx.appState === 'playing' ? getActiveInteractionPrompt(ctx) : null;
      updateHUD(ctx, drivingTel, promptText, rawDt, nowSec);
      drawMinimap(ctx, nowSec);

      let nearestCopDist = Infinity;
      for (const cop of ctx.policeCars) {
        if (!cop.wrecked && !cop.dead) {
          nearestCopDist = Math.min(nearestCopDist, Math.hypot(cop.x - P.x, cop.z - P.z));
        }
      }
      const bankDrillX = ctx.bank?.drillPos?.x ?? ctx.bank?.doorX ?? ctx.bank?.x ?? 0;
      const bankDrillZ = ctx.bank?.drillPos?.z ?? ctx.bank?.doorZ ?? ctx.bank?.z ?? 0;
      const drillDist =
        ctx.bank?.drilling && !ctx.bank.vaultOpen
          ? Math.hypot(bankDrillX - P.x, bankDrillZ - P.z)
          : Infinity;

      AudioFX.updateContinuous(
        {
          inCar: !!P.inCar,
          rpm: drivingTel?.rpm ?? 0.2,
          spdKmh: drivingTel?.spdKmh ?? 0,
          squealAmt: drivingTel?.squealAmt ?? 0,
          nitroActive: !!drivingTel?.nitroActive,
          copDist: nearestCopDist,
          wanted: P.wanted,
          heliActive: !!ctx.heli?.active,
          drillDist
        },
        nowSec
      );
    } else {
      updateTrafficVehicles(ctx, rawDt * 0.65);
      AudioFX.updateContinuous({ inCar: false, wanted: 0, copDist: Infinity, drillDist: Infinity }, nowSec);
    }

    updateWorldAnimations(ctx, rawDt, nowSec);
    gfx.updateSunShadow(P.x, P.z);
    updateCamera(rawDt, nowMs, drivingTel);

    if (ctx.composer) {
      ctx.composer.render(rawDt);
    } else {
      ctx.renderer.render(ctx.scene, ctx.camera);
    }
    qaHarness?.update(rawDt);
  }

  requestAnimationFrame(animate);
}

bootstrap().catch(err => {
  console.error('LOS METRO // V bootstrap error:', err);
  setLoadingProgress(100, '起動エラー: ' + (err?.message || err));
});
