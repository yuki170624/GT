// ============================================================================
// LOS METRO // V — Walkable Interiors, Heists, Garages & GTA5 LOS Police AI
// ============================================================================
import * as THREE from 'three';
import { CITY_HALF, ROAD_COORDS, ROAD_W, ALLEY_W, CAR_SPECS } from './config.js';
import { stdBox, addWallCollider, hasCityLOS, resolveCircleWalls } from './collision.js';
import { createCharacterRig, spawnFootEnemy, damageFootEnemy } from './characters.js';
import { createCarVisual, repaintVehicle } from './vehicles.js';
import * as VehiclesMod from './vehicles.js';
import { AudioFX } from './ui_audio.js';

// ----------------------------------------------------------------------------
// Reusable Scratch Objects & Shared Caches (Zero Per-Frame Allocations)
// ----------------------------------------------------------------------------
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _col = new THREE.Color();

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL_12 = new THREE.CylinderGeometry(1, 1, 1, 12);
const CYL_20 = new THREE.CylinderGeometry(1, 1, 1, 20);
const CYL_32 = new THREE.CylinderGeometry(1, 1, 1, 32);
const SPHERE_12 = new THREE.SphereGeometry(1, 12, 12);
const OCTA_GEO = new THREE.OctahedronGeometry(1, 0);
const ICOSA_GEO = new THREE.IcosahedronGeometry(1, 0);
const TORUS_WATCH = new THREE.TorusGeometry(0.145, 0.032, 12, 24);
const GOLD_BAR_GEO = new THREE.BoxGeometry(0.28, 0.11, 0.52);
const SIREN_POOL_GEO = new THREE.PlaneGeometry(15, 15);

function mergeBufferGeos(geos) {
  if (!geos || geos.length === 0) {
    const empty = new THREE.BoxGeometry(0.001, 0.001, 0.001);
    empty.computeBoundingSphere();
    return empty;
  }
  let totalVerts = 0;
  const nonIndexed = [];
  for (let i = 0; i < geos.length; i++) {
    const src = geos[i];
    if (!src || !src.attributes || !src.attributes.position) continue;
    const g = src.index ? src.toNonIndexed() : src;
    if (!g.attributes.normal) g.computeVertexNormals();
    nonIndexed.push({ g, src });
    totalVerts += g.attributes.position.count;
  }
  if (totalVerts === 0) {
    const empty = new THREE.BoxGeometry(0.001, 0.001, 0.001);
    empty.computeBoundingSphere();
    return empty;
  }
  const posArr = new Float32Array(totalVerts * 3);
  const normArr = new Float32Array(totalVerts * 3);
  const uvArr = new Float32Array(totalVerts * 2);
  let vOff = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const { g, src } = nonIndexed[i];
    const cnt = g.attributes.position.count;
    posArr.set(g.attributes.position.array.subarray(0, cnt * 3), vOff * 3);
    if (g.attributes.normal) {
      normArr.set(g.attributes.normal.array.subarray(0, cnt * 3), vOff * 3);
    }
    if (g.attributes.uv) {
      uvArr.set(g.attributes.uv.array.subarray(0, cnt * 2), vOff * 2);
    }
    if (g !== src) g.dispose();
    src.dispose();
    vOff += cnt;
  }
  // Guard against any accidental NaN in vertex positions or normals
  for (let i = 0; i < posArr.length; i++) {
    if (!Number.isFinite(posArr[i])) posArr[i] = 0;
    if (!Number.isFinite(normArr[i])) normArr[i] = i % 3 === 1 ? 1 : 0;
  }
  for (let i = 0; i < uvArr.length; i++) {
    if (!Number.isFinite(uvArr[i])) uvArr[i] = 0;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  merged.computeBoundingSphere();
  return merged;
}

function boxGeoWorldUV(w, h, d, uvScale = 0.24) {
  const g = new THREE.BoxGeometry(w, h, d);
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    if (nx > 0.5) {
      uv.setXY(i, pz * uvScale, py * uvScale);
    } else if (ny > 0.5) {
      uv.setXY(i, px * uvScale, pz * uvScale);
    } else {
      uv.setXY(i, px * uvScale, py * uvScale);
    }
  }
  return g;
}

const LS_CUSTOMS_PALETTE = [
  0xdc2626, // Candy Torino Red
  0xf97316, // Sunset Blaze Orange
  0xeab308, // Race Dew Yellow
  0x10b981, // Emerald Metallic Green
  0x06b6d4, // Ultra Cyan Pearl
  0x2563eb, // Midnight Sapphire Blue
  0x7c3aed, // Schafter Metallic Purple
  0xec4899, // Hot Pfister Pink
  0xf8fafc, // Ice Diamond White
  0x18181b, // Carbon Stealth Black
  0xd97706, // Brushed Champagne Gold
  0x14b8a6  // Gasoline Teal Metallic
];

const POLICE_SPECS = {
  cruiser: {
    id: 'police_cruiser',
    name: 'VAPID POLICE CRUISER',
    price: 0,
    col: 0x0f172a,
    trim: 0xf8fafc,
    maxSpd: 57,
    accel: 32,
    brakeDecel: 44,
    grip: 9.1,
    highSpdUndersteer: 0.58,
    brakeTurnBoost: 0.45,
    driftGrip: 2.55,
    turn: 2.42,
    hp: 165,
    maxHp: 165,
    mass: 1.35,
    kind: 'sedan',
    police: true
  },
  interceptor: {
    id: 'police_interceptor',
    name: 'BRAVADO INTERCEPTOR',
    price: 0,
    col: 0x090d16,
    trim: 0xe2e8f0,
    maxSpd: 69,
    accel: 41,
    brakeDecel: 50,
    grip: 9.9,
    highSpdUndersteer: 0.55,
    brakeTurnBoost: 0.49,
    driftGrip: 2.35,
    turn: 2.62,
    hp: 190,
    maxHp: 190,
    mass: 1.28,
    kind: 'ferrari',
    police: true
  },
  swat: {
    id: 'police_swat',
    name: 'DECLASSE SWAT BEARCAT',
    price: 0,
    col: 0x111827,
    trim: 0x1e293b,
    maxSpd: 50,
    accel: 28,
    brakeDecel: 42,
    grip: 8.8,
    highSpdUndersteer: 0.64,
    brakeTurnBoost: 0.40,
    driftGrip: 2.80,
    turn: 2.15,
    hp: 340,
    maxHp: 340,
    mass: 2.45,
    kind: 'swat',
    police: true
  }
};

// Runtime-calibrated vehicle forward sign (+1 if +Z is nose, -1 if -Z is nose; vehicles.js uses -Z forward)
let _carFwdSign = -1;
let _carFwdCalibrated = false;
let _policeIdSeq = 1;

// ----------------------------------------------------------------------------
// Audio & State Compatibility Helpers
// ----------------------------------------------------------------------------
function playSFX(ctx, methodNames, ...args) {
  const fx = ctx?.audio || AudioFX;
  if (!fx) return;
  for (let i = 0; i < methodNames.length; i++) {
    const fn = fx[methodNames[i]];
    if (typeof fn === 'function') {
      try {
        fn.apply(fx, args);
      } catch (_) {
        // Ignore audio context state errors if user hasn't interacted yet
      }
      return;
    }
  }
}

function getRigRoot(rig) {
  if (!rig) return null;
  if (rig.isObject3D) return rig;
  return rig.root || rig.group || rig.mesh || null;
}

function findArmBones(rig) {
  const res = { lArm: rig?.lArm || null, rArm: rig?.rArm || null };
  const root = getRigRoot(rig);
  if (!root || (res.lArm && res.rArm)) return res;
  root.traverse((obj) => {
    const n = (obj.name || '').toLowerCase();
    if (!res.lArm && (n.includes('leftarm') || n === 'arm_l' || n === 'upperarm_l')) {
      res.lArm = obj;
    }
    if (!res.rArm && (n.includes('rightarm') || n === 'arm_r' || n === 'upperarm_r')) {
      res.rArm = obj;
    }
  });
  return res;
}

function getPlayerCar(P) {
  if (!P) return null;
  if (P.car && typeof P.car === 'object') return P.car;
  if (P.vehicle && typeof P.vehicle === 'object') return P.vehicle;
  if (P.inCar && typeof P.inCar === 'object') return P.inCar;
  return null;
}

function setPlayerCar(P, carObj) {
  if (!P) return;
  if (P._inCarBoolSchema === undefined) {
    P._inCarBoolSchema = typeof P.inCar === 'boolean';
  }
  P.car = carObj || null;
  if ('vehicle' in P || carObj) P.vehicle = carObj || null;
  if (P._inCarBoolSchema) {
    P.inCar = !!carObj;
  } else {
    P.inCar = carObj || null;
  }
}

function getPlayerMoney(ctx) {
  const P = ctx.player;
  if (P && typeof P.cash === 'number') return P.cash;
  if (ctx.saveData && typeof ctx.saveData.bankCash === 'number') return ctx.saveData.bankCash;
  return 0;
}

function spendPlayerMoney(ctx, amount) {
  const P = ctx.player;
  if (P && typeof P.cash === 'number') {
    if (P.cash < amount) return false;
    P.cash -= amount;
    if (ctx.saveData && typeof ctx.saveData.bankCash === 'number') {
      ctx.saveData.bankCash = Math.max(0, P.cash);
    }
    ctx.callbacks?.writeSave?.();
    return true;
  }
  if (ctx.saveData && typeof ctx.saveData.bankCash === 'number') {
    if (ctx.saveData.bankCash < amount) return false;
    ctx.saveData.bankCash -= amount;
    ctx.callbacks?.writeSave?.();
    return true;
  }
  return false;
}

function bankDirtyLoot(ctx, reasonMsg) {
  const P = ctx.player;
  if (!P) return 0;
  const dirty = P.loot || 0;
  if (dirty <= 0) return 0;

  if (typeof ctx.callbacks?.bankAllLoot === 'function') {
    ctx.callbacks.bankAllLoot(reasonMsg);
  }
  // Fallback if bankAllLoot wasn't wired or left P.loot untouched
  if ((P.loot || 0) > 0) {
    const amt = P.loot;
    P.loot = 0;
    if (typeof P.cash === 'number' || !ctx.saveData) {
      P.cash = (P.cash || 0) + amt;
    }
    if (ctx.saveData) {
      ctx.saveData.bankCash = (ctx.saveData.bankCash || 0) + amt;
    }
    ctx.callbacks?.writeSave?.();
    if (reasonMsg) {
      ctx.callbacks?.addToast?.(`${reasonMsg} (+$${amt.toLocaleString()})`, 'cash');
    }
  }
  playSFX(ctx, ['playCash', 'cash', 'pickup', 'playClick', 'click']);
  return dirty;
}

function alertStoreGuards(store) {
  if (!store || !Array.isArray(store.guards)) return;
  for (let i = 0; i < store.guards.length; i++) {
    const g = store.guards[i];
    if (!g || g.dead) continue;
    g.aggro = true;
    g.hostile = true;
    g.alerted = true;
  }
}

// ----------------------------------------------------------------------------
// Procedural Textures (High-Contrast Neon Fascia Signs, Checkered Tiles, Halo)
// ----------------------------------------------------------------------------
const _texCache = new Map();

function makeSignTexture(title, subtitle, bgHex, textHex, accentHex, style = 'modern') {
  const key = `${title}|${subtitle}|${bgHex}|${textHex}|${accentHex}|${style}`;
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const g = canvas.getContext('2d');

  // Rich background gradient
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, bgHex);
  grad.addColorStop(1, '#070a10');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 256);

  // Subtle horizontal architectural scanlines
  g.fillStyle = 'rgba(255,255,255,0.035)';
  for (let y = 0; y < 256; y += 8) {
    g.fillRect(0, y, 1024, 2);
  }

  // Top & bottom neon accent bars
  g.fillStyle = accentHex;
  g.fillRect(16, 14, 992, style === 'classical' ? 8 : 14);
  g.fillRect(16, 228, 992, style === 'classical' ? 8 : 14);

  if (style === 'supermarket') {
    g.fillStyle = '#f97316';
    g.fillRect(16, 32, 992, 10);
  } else if (style === 'neon') {
    g.strokeStyle = accentHex;
    g.lineWidth = 6;
    g.strokeRect(26, 26, 972, 204);
  }

  // Glowing title typography
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = accentHex;
  g.shadowBlur = style === 'neon' ? 28 : 14;
  g.fillStyle = textHex;
  g.font = style === 'classical'
    ? 'bold 64px Georgia, "Times New Roman", serif'
    : '900 76px "Segoe UI", Impact, Arial, sans-serif';
  g.fillText(title, 512, subtitle ? 108 : 128, 940);

  if (subtitle) {
    g.shadowBlur = 8;
    g.fillStyle = accentHex;
    g.font = 'bold 34px "Segoe UI", Arial, sans-serif';
    g.fillText(subtitle, 512, 184, 920);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _texCache.set(key, tex);
  return tex;
}

function getCheckerFloorTexture() {
  if (_texCache.has('checker_diner')) return _texCache.get('checker_diner');
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const sq = 64;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      g.fillStyle = (x + y) % 2 === 0 ? '#f1f5f9' : '#111827';
      g.fillRect(x * sq, y * sq, sq, sq);
      g.strokeStyle = 'rgba(148,163,184,0.22)';
      g.lineWidth = 2;
      g.strokeRect(x * sq, y * sq, sq, sq);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 5);
  _texCache.set('checker_diner', tex);
  return tex;
}

function getSpotlightDiscTexture() {
  if (_texCache.has('heli_spot_disc')) return _texCache.get('heli_spot_disc');
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(256, 256, 6, 256, 256, 252);
  grad.addColorStop(0.0, 'rgba(226, 242, 255, 0.78)');
  grad.addColorStop(0.28, 'rgba(191, 219, 254, 0.44)');
  grad.addColorStop(0.58, 'rgba(125, 211, 252, 0.16)');
  grad.addColorStop(0.84, 'rgba(56, 189, 248, 0.04)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('heli_spot_disc', tex);
  return tex;
}

function getSirenGlowTexture() {
  if (_texCache.has('siren_ground_glow')) return _texCache.get('siren_ground_glow');
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 4, 128, 128, 126);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.30, 'rgba(255, 255, 255, 0.52)');
  grad.addColorStop(0.65, 'rgba(255, 255, 255, 0.14)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('siren_ground_glow', tex);
  return tex;
}

function getRotorBlurTexture() {
  if (_texCache.has('heli_rotor_blur')) return _texCache.get('heli_rotor_blur');
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 10, 128, 128, 124);
  grad.addColorStop(0.0, 'rgba(15, 23, 42, 0.45)');
  grad.addColorStop(0.25, 'rgba(148, 163, 184, 0.22)');
  grad.addColorStop(0.78, 'rgba(203, 213, 225, 0.16)');
  grad.addColorStop(0.94, 'rgba(248, 250, 252, 0.28)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('heli_rotor_blur', tex);
  return tex;
}

function getBankMedallionTexture() {
  if (_texCache.has('bank_medallion')) return _texCache.get('bank_medallion');
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  const cx = 256;
  const cy = 256;

  // Outer Nero Marquina dark marble ring
  g.beginPath();
  g.arc(cx, cy, 250, 0, Math.PI * 2);
  g.fillStyle = '#1c1917';
  g.fill();

  // Brushed gold outer & inner trim rings
  const rings = [
    [244, '#d97706'],
    [232, '#f5f5f4'],
    [196, '#b45309'],
    [188, '#292524'],
    [152, '#f59e0b'],
    [142, '#faf7ed']
  ];
  for (const [r, col] of rings) {
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
  }

  // 8-point gilded compass star
  g.save();
  g.translate(cx, cy);
  for (let i = 0; i < 8; i++) {
    g.save();
    g.rotate((i * Math.PI) / 4);
    const len = i % 2 === 0 ? 132 : 96;
    g.beginPath();
    g.moveTo(0, -len);
    g.lineTo(22, 0);
    g.lineTo(0, 18);
    g.closePath();
    g.fillStyle = '#fbbf24';
    g.fill();
    g.beginPath();
    g.moveTo(0, -len);
    g.lineTo(-22, 0);
    g.lineTo(0, 18);
    g.closePath();
    g.fillStyle = '#b45309';
    g.fill();
    g.restore();
  }
  g.beginPath();
  g.arc(0, 0, 32, 0, Math.PI * 2);
  g.fillStyle = '#1c1917';
  g.fill();
  g.lineWidth = 5;
  g.strokeStyle = '#fde68a';
  g.stroke();
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _texCache.set('bank_medallion', tex);
  return tex;
}

function getLimestoneAshlarTextures(rusticated = false) {
  const cacheKey = rusticated ? 'bank_limestone_rustic_pair' : 'bank_limestone_pair';
  if (_texCache.has(cacheKey)) return _texCache.get(cacheKey);

  const diffC = document.createElement('canvas');
  diffC.width = 512;
  diffC.height = 512;
  const dg = diffC.getContext('2d');

  const bumpC = document.createElement('canvas');
  bumpC.width = 512;
  bumpC.height = 512;
  const bg = bumpC.getContext('2d');

  // Deep architectural shadow mortar joints (rusticated ground floor has bold V-cut channels)
  dg.fillStyle = rusticated ? '#574c3d' : '#786b59';
  dg.fillRect(0, 0, 512, 512);
  bg.fillStyle = rusticated ? '#141414' : '#2b2b2b';
  bg.fillRect(0, 0, 512, 512);

  const rows = rusticated ? 6 : 8;
  const cols = rusticated ? 3 : 4;
  const rh = 512 / rows;
  const cw = 512 / cols;
  const joint = rusticated ? 6 : 3.5;

  for (let r = 0; r < rows; r++) {
    const stagger = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const bx = c * cw + stagger;
      const by = r * rh;
      const seed = ((r * 17 + (c + 3) * 31) % 21) - 10;
      const baseR = rusticated ? 196 : 208;
      const baseG = rusticated ? 182 : 195;
      const baseB = rusticated ? 156 : 170;
      const rCol = baseR + seed;
      const gCol = baseG + Math.round(seed * 0.9);
      const bCol = baseB + Math.round(seed * 0.8);

      // Warm Beaux-Arts California limestone / Roman travertine block face
      dg.fillStyle = `rgb(${rCol}, ${gCol}, ${bCol})`;
      dg.fillRect(bx + joint, by + joint, cw - joint * 2, rh - joint * 2);

      // Chiseled chamfered pillow bevel (top/left sun catch, bottom/right shadow)
      const bev = rusticated ? 6 : 3;
      dg.fillStyle = rusticated ? 'rgba(248, 240, 222, 0.45)' : 'rgba(252, 245, 230, 0.34)';
      dg.fillRect(bx + joint, by + joint, cw - joint * 2, bev);
      dg.fillRect(bx + joint, by + joint, bev, rh - joint * 2);
      dg.fillStyle = rusticated ? 'rgba(62, 50, 36, 0.42)' : 'rgba(78, 65, 48, 0.30)';
      dg.fillRect(bx + joint, by + rh - joint - bev, cw - joint * 2, bev);
      dg.fillRect(bx + cw - joint - bev, by + joint, bev, rh - joint * 2);

      if (rusticated) {
        // Raised vermiculated / drafted inner stone boss
        dg.strokeStyle = 'rgba(95, 80, 62, 0.26)';
        dg.lineWidth = 2;
        dg.strokeRect(bx + joint + 8, by + joint + 8, cw - (joint + 8) * 2, rh - (joint + 8) * 2);
      }

      // Sedimentary travertine veins & mineral flecks
      for (let v = 0; v < 5; v++) {
        const vy = by + joint + 6 + ((v * 13 + r * 7 + c * 5) % Math.max(8, rh - joint * 2 - 12));
        dg.fillStyle = v % 2 === 0 ? 'rgba(138, 122, 98, 0.24)' : 'rgba(242, 235, 218, 0.22)';
        dg.fillRect(bx + joint + 6, vy, cw - joint * 2 - 12, 2);
      }

      // Bump heightmap: deep mortar channel -> beveled slope -> raised stone boss
      const bShade = 216 + Math.round(seed * 1.4);
      bg.fillStyle = 'rgb(122,122,122)';
      bg.fillRect(bx + joint - 1, by + joint - 1, cw - (joint - 1) * 2, rh - (joint - 1) * 2);
      bg.fillStyle = `rgb(${bShade},${bShade},${bShade})`;
      bg.fillRect(bx + joint + bev, by + joint + bev, cw - (joint + bev) * 2, rh - (joint + bev) * 2);
      for (let v = 0; v < 3; v++) {
        const vy = by + joint + 10 + ((v * 15 + r * 9) % Math.max(8, rh - joint * 2 - 18));
        bg.fillStyle = 'rgb(172,172,172)';
        bg.fillRect(bx + joint + 10, vy, cw - (joint + 10) * 2, 2);
      }
    }
  }

  const map = new THREE.CanvasTexture(diffC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpC);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  const pair = { map, bumpMap };
  _texCache.set(cacheKey, pair);
  return pair;
}

function makeLimestoneMaterial(repeatX = 5, repeatY = 3, tint = 0xe8dec8, roughness = 0.66, bumpScale = 0.065, rusticated = false) {
  const key = `limestone_mat_${repeatX}_${repeatY}_${tint}_${roughness}_${rusticated ? 1 : 0}`;
  if (_texCache.has(key)) return _texCache.get(key);
  const base = getLimestoneAshlarTextures(rusticated);
  const map = base.map.clone();
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.needsUpdate = true;

  const bumpMap = base.bumpMap.clone();
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(repeatX, repeatY);
  bumpMap.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    color: tint,
    map,
    bumpMap,
    bumpScale,
    roughness,
    metalness: 0.05,
    envMapIntensity: 0.95
  });
  _texCache.set(key, mat);
  return mat;
}

function getBankArchedWindowTexture() {
  if (_texCache.has('bank_arched_window')) return _texCache.get('bank_arched_window');
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');

  // Dark oil-rubbed architectural bronze background
  g.fillStyle = '#1c1510';
  g.fillRect(0, 0, 256, 512);

  // Warm amber interior chandelier glow inside arched window aperture
  const grad = g.createLinearGradient(0, 32, 0, 496);
  grad.addColorStop(0.0, '#fef3c7');
  grad.addColorStop(0.28, '#fcd34d');
  grad.addColorStop(0.68, '#d97706');
  grad.addColorStop(1.0, '#78350f');

  g.save();
  g.beginPath();
  g.arc(128, 132, 106, Math.PI, 0, false);
  g.lineTo(234, 492);
  g.lineTo(22, 492);
  g.closePath();
  g.clip();

  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 512);

  // Subtle classical interior drapery/column depth shadows
  g.fillStyle = 'rgba(69, 26, 3, 0.28)';
  g.fillRect(22, 132, 28, 360);
  g.fillRect(206, 132, 28, 360);

  // Soft interior chandelier highlight bloom
  const bloom = g.createRadialGradient(128, 175, 6, 128, 175, 92);
  bloom.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
  bloom.addColorStop(0.5, 'rgba(254, 240, 138, 0.35)');
  bloom.addColorStop(1, 'rgba(251, 191, 36, 0.0)');
  g.fillStyle = bloom;
  g.fillRect(22, 26, 212, 300);

  // Dark bronze vertical & horizontal mullions
  g.fillStyle = '#261c14';
  for (const mx of [88, 125, 162]) {
    g.fillRect(mx, 132, 7, 360);
  }
  for (let my = 130; my <= 450; my += 76) {
    g.fillRect(22, my, 212, 8);
  }

  // Arched transom radial bronze fanlight muntins
  g.strokeStyle = '#261c14';
  g.lineWidth = 7;
  g.beginPath();
  g.arc(128, 132, 56, Math.PI, 0, false);
  g.stroke();
  for (let i = 1; i < 5; i++) {
    const a = Math.PI + (i / 5) * Math.PI;
    g.beginPath();
    g.moveTo(128, 132);
    g.lineTo(128 + Math.cos(a) * 108, 132 + Math.sin(a) * 108);
    g.stroke();
  }
  g.restore();

  // Outer bronze arch border & metallic specular pinstripe
  g.strokeStyle = '#5c4530';
  g.lineWidth = 8;
  g.beginPath();
  g.arc(128, 132, 106, Math.PI, 0, false);
  g.lineTo(234, 492);
  g.lineTo(22, 492);
  g.closePath();
  g.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _texCache.set('bank_arched_window', tex);
  return tex;
}

function getSafeDepositWallTexture() {
  if (_texCache.has('vault_lockers')) return _texCache.get('vault_lockers');
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#475569';
  g.fillRect(0, 0, 512, 512);
  const cols = 8;
  const rows = 12;
  const cw = 512 / cols;
  const ch = 512 / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cw;
      const y = r * ch;
      const shade = 168 + ((r * 7 + col * 13) % 28);
      g.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 18})`;
      g.fillRect(x + 3, y + 3, cw - 6, ch - 6);
      g.strokeStyle = '#1e293b';
      g.lineWidth = 2;
      g.strokeRect(x + 2, y + 2, cw - 4, ch - 4);
      // Brass number tag & dual keyholes
      g.fillStyle = '#d97706';
      g.fillRect(x + 8, y + ch * 0.35, 16, 8);
      g.fillStyle = '#0f172a';
      g.beginPath();
      g.arc(x + cw - 12, y + ch * 0.42, 3, 0, Math.PI * 2);
      g.arc(x + cw - 22, y + ch * 0.42, 3, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  _texCache.set('vault_lockers', tex);
  return tex;
}

function getGaugeTexture() {
  if (_texCache.has('vault_gauge')) return _texCache.get('vault_gauge');
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#fefce8';
  g.beginPath();
  g.arc(64, 64, 60, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#b45309';
  g.lineWidth = 6;
  g.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.strokeStyle = i >= 9 ? '#dc2626' : '#1c1917';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 42, 64 + Math.sin(a) * 42);
    g.lineTo(64 + Math.cos(a) * 52, 64 + Math.sin(a) * 52);
    g.stroke();
  }
  g.strokeStyle = '#dc2626';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(64, 64);
  g.lineTo(96, 38);
  g.stroke();
  g.fillStyle = '#1c1917';
  g.beginPath();
  g.arc(64, 64, 7, 0, Math.PI * 2);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('vault_gauge', tex);
  return tex;
}

function getTargetPosterTexture() {
  if (_texCache.has('ammu_target_poster')) return _texCache.get('ammu_target_poster');
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 384;
  const g = c.getContext('2d');
  g.fillStyle = '#f1f5f9';
  g.fillRect(0, 0, 256, 384);
  g.strokeStyle = '#334155';
  g.lineWidth = 8;
  g.strokeRect(8, 8, 240, 368);
  // Tactical silhouette
  g.fillStyle = '#0f172a';
  g.beginPath();
  g.arc(128, 88, 36, 0, Math.PI * 2);
  g.fill();
  g.fillRect(58, 128, 140, 208);
  // Scoring rings
  for (const [r, col] of [[56, '#f8fafc'], [38, '#facc15'], [20, '#ef4444']]) {
    g.strokeStyle = col;
    g.lineWidth = 3;
    g.beginPath();
    g.arc(128, 210, r, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = '#ef4444';
  g.beginPath();
  g.arc(128, 88, 10, 0, Math.PI * 2);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('ammu_target_poster', tex);
  return tex;
}

function getCoolerInteriorTexture() {
  if (_texCache.has('stocked_cooler')) return _texCache.get('stocked_cooler');
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#bae6fd');
  bg.addColorStop(0.5, '#e0f2fe');
  bg.addColorStop(1, '#7dd3fc');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 256);

  const brandCols = ['#22c55e', '#ef4444', '#0284c7', '#f97316', '#eab308', '#a855f7'];
  for (let shelf = 0; shelf < 4; shelf++) {
    const sy = 14 + shelf * 60;
    g.fillStyle = '#334155';
    g.fillRect(0, sy + 46, 512, 6);
    for (let b = 0; b < 24; b++) {
      const bx = 8 + b * 20.8;
      g.fillStyle = brandCols[(shelf * 5 + Math.floor(b / 3)) % brandCols.length];
      g.fillRect(bx, sy + 8, 15, 37);
      g.fillStyle = 'rgba(255,255,255,0.65)';
      g.fillRect(bx + 2, sy + 18, 11, 9);
      g.fillStyle = '#f8fafc';
      g.fillRect(bx + 4, sy + 3, 7, 5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('stocked_cooler', tex);
  return tex;
}

function getMarbleMaterial(ctx, repeatX = 6, repeatY = 5, tint = 0xf8fafc, roughness = 0.20) {
  const mTex = ctx.assets?.textures?.marble || ctx.assets?.textures?.marble_01;
  const baseDiff = mTex?.isTexture ? mTex : (mTex?.diff || mTex?.map || mTex?.albedo || mTex?.color);
  if (baseDiff) {
    const diff = baseDiff.clone();
    diff.wrapS = THREE.RepeatWrapping;
    diff.wrapT = THREE.RepeatWrapping;
    diff.repeat.set(repeatX, repeatY);
    diff.needsUpdate = true;

    let nor = null;
    const baseNor = mTex?.nor || mTex?.normal || mTex?.normalMap;
    if (baseNor) {
      nor = baseNor.clone();
      nor.wrapS = THREE.RepeatWrapping;
      nor.wrapT = THREE.RepeatWrapping;
      nor.repeat.set(repeatX, repeatY);
      nor.needsUpdate = true;
    }
    let rough = null;
    const baseRough = mTex?.rough || mTex?.roughness || mTex?.roughnessMap;
    if (baseRough) {
      rough = baseRough.clone();
      rough.wrapS = THREE.RepeatWrapping;
      rough.wrapT = THREE.RepeatWrapping;
      rough.repeat.set(repeatX, repeatY);
      rough.needsUpdate = true;
    }
    return new THREE.MeshStandardMaterial({
      color: tint,
      map: diff,
      normalMap: nor,
      roughnessMap: rough,
      roughness,
      metalness: 0.08,
      envMapIntensity: 1.4
    });
  }

  // Rich procedural veined Calacatta / Carrara marble fallback
  const cacheKey = `proc_marble_${repeatX}_${repeatY}`;
  if (!_texCache.has(cacheKey)) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#f8f6f0';
    g.fillRect(0, 0, 512, 512);
    // Subtle tile joints
    g.strokeStyle = 'rgba(180, 172, 158, 0.28)';
    g.lineWidth = 2;
    g.strokeRect(2, 2, 252, 252);
    g.strokeRect(258, 2, 252, 252);
    g.strokeRect(2, 258, 252, 252);
    g.strokeRect(258, 258, 252, 252);
    // Organic grey & warm gold Calacatta veins
    for (let i = 0; i < 24; i++) {
      g.strokeStyle = i % 5 === 0 ? 'rgba(202, 138, 4, 0.18)' : 'rgba(148, 163, 184, 0.28)';
      g.lineWidth = 1 + (i % 3);
      g.beginPath();
      let x = (i * 43) % 512;
      let y = 0;
      g.moveTo(x, y);
      while (y < 512) {
        y += 28;
        x += Math.sin(y * 0.028 + i * 1.3) * 24;
        g.lineTo(x, y);
      }
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    _texCache.set(cacheKey, t);
  }
  return new THREE.MeshStandardMaterial({
    color: tint,
    map: _texCache.get(cacheKey),
    roughness,
    metalness: 0.08,
    envMapIntensity: 1.35
  });
}

function getHerringboneWoodTexture() {
  if (_texCache.has('herringbone_walnut')) return _texCache.get('herringbone_walnut');
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');

  g.fillStyle = '#361c0f';
  g.fillRect(0, 0, 512, 512);

  const plankW = 64;
  const plankH = 16;
  const tones = ['#4a2614', '#5c311a', '#3f2010', '#68381e', '#4e2916'];
  for (let row = -2; row < 34; row++) {
    for (let col = -2; col < 10; col++) {
      const x = col * plankW;
      const y = row * plankH;
      const tone = tones[(Math.abs(row * 3 + col * 7)) % tones.length];
      g.save();
      g.translate(x + (row % 2 === 0 ? 0 : plankW * 0.5), y);
      g.rotate((col + row) % 2 === 0 ? 0.22 : -0.22);
      g.fillStyle = tone;
      g.fillRect(0, 0, plankW - 2, plankH - 2);
      g.fillStyle = 'rgba(255, 224, 180, 0.08)';
      g.fillRect(2, 2, plankW - 6, 3);
      g.strokeStyle = 'rgba(20, 10, 4, 0.55)';
      g.lineWidth = 1.5;
      g.strokeRect(0, 0, plankW - 2, plankH - 2);
      g.restore();
    }
  }

  // Subtle brass inlay border grid
  g.strokeStyle = 'rgba(217, 119, 6, 0.24)';
  g.lineWidth = 3;
  g.strokeRect(4, 4, 504, 504);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 4);
  tex.anisotropy = 4;
  _texCache.set('herringbone_walnut', tex);
  return tex;
}

function getLuxuryBrandPanelTexture(variant = 'jewelry_necklace') {
  const key = `lux_panel_${variant}`;
  if (_texCache.has(key)) return _texCache.get(key);

  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const g = c.getContext('2d');

  const isWatch = variant.startsWith('watch');
  const grad = g.createRadialGradient(256, 172, 18, 256, 192, 290);
  if (variant === 'jewelry_necklace') {
    grad.addColorStop(0, '#172554');
    grad.addColorStop(0.55, '#0b1120');
    grad.addColorStop(1, '#04060c');
  } else if (variant === 'jewelry_ring') {
    grad.addColorStop(0, '#134e4a');
    grad.addColorStop(0.55, '#09191f');
    grad.addColorStop(1, '#04070b');
  } else if (variant === 'watch_chrono') {
    grad.addColorStop(0, '#14532d');
    grad.addColorStop(0.58, '#092214');
    grad.addColorStop(1, '#050c08');
  } else {
    grad.addColorStop(0, '#3b1d0e');
    grad.addColorStop(0.58, '#1a0d07');
    grad.addColorStop(1, '#090504');
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 384);

  // Double gold gallery border
  g.strokeStyle = '#f59e0b';
  g.lineWidth = 6;
  g.strokeRect(14, 14, 484, 356);
  g.strokeStyle = 'rgba(253, 230, 138, 0.45)';
  g.lineWidth = 2;
  g.strokeRect(24, 24, 464, 336);

  if (!isWatch) {
    // Haute Joaillerie Diamond Rivière Necklace / Solitaire Artwork
    const glow = g.createRadialGradient(256, 178, 4, 256, 178, 128);
    glow.addColorStop(0, 'rgba(224, 242, 254, 0.42)');
    glow.addColorStop(1, 'rgba(14, 165, 233, 0.0)');
    g.fillStyle = glow;
    g.fillRect(80, 50, 352, 240);

    if (variant === 'jewelry_necklace') {
      g.strokeStyle = '#e2e8f0';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(256, 128, 96, 0.22, Math.PI - 0.22, false);
      g.stroke();
      for (let i = -6; i <= 6; i++) {
        const a = Math.PI * 0.5 + i * 0.16;
        const dx = 256 + Math.cos(a) * 96;
        const dy = 128 + Math.sin(a) * 96;
        const sz = i === 0 ? 15 : Math.max(6, 12 - Math.abs(i));
        g.fillStyle = i === 0 ? '#bae6fd' : '#ffffff';
        g.beginPath();
        g.moveTo(dx, dy - sz);
        g.lineTo(dx + sz * 0.72, dy);
        g.lineTo(dx, dy + sz * 1.18);
        g.lineTo(dx - sz * 0.72, dy);
        g.closePath();
        g.fill();
      }
    } else {
      // Platinum & Emerald Solitaire Ring Illustration
      g.strokeStyle = '#f8fafc';
      g.lineWidth = 10;
      g.beginPath();
      g.arc(256, 198, 54, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = '#34d399';
      g.beginPath();
      g.moveTo(256, 98);
      g.lineTo(286, 128);
      g.lineTo(256, 154);
      g.lineTo(226, 128);
      g.closePath();
      g.fill();
      g.strokeStyle = '#fde68a';
      g.lineWidth = 3;
      g.stroke();
    }

    g.fillStyle = '#fef3c7';
    g.textAlign = 'center';
    g.font = 'bold 34px Georgia, serif';
    g.fillText('VANGELICO', 256, 304);
    g.fillStyle = '#38bdf8';
    g.font = 'bold 16px "Segoe UI", Arial, sans-serif';
    g.fillText(
      variant === 'jewelry_necklace'
        ? 'COLLECTION DIAMANT IMPÉRIAL • ROCKFORD HILLS'
        : 'HAUTE JOAILLERIE • CERTIFIED EMERALD & PLATINUM',
      256,
      336
    );
  } else {
    // Swiss Chronograph Dial Illustration (10:10 iconic luxury watch graphic)
    const cx = 256;
    const cy = 166;
    g.beginPath();
    g.arc(cx, cy, 88, 0, Math.PI * 2);
    g.fillStyle = variant === 'watch_chrono' ? '#064e3b' : '#1e3a8a';
    g.fill();
    g.lineWidth = 12;
    g.strokeStyle = '#fbbf24';
    g.stroke();

    g.beginPath();
    g.arc(cx, cy, 74, 0, Math.PI * 2);
    g.lineWidth = 2;
    g.strokeStyle = '#fde68a';
    g.stroke();

    // Hour indices
    for (let h = 0; h < 12; h++) {
      const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
      g.strokeStyle = '#fef08a';
      g.lineWidth = h % 3 === 0 ? 5 : 2.5;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * 58, cy + Math.sin(a) * 58);
      g.lineTo(cx + Math.cos(a) * 70, cy + Math.sin(a) * 70);
      g.stroke();
    }
    // Chronograph subdials
    for (const [sxOff, syOff] of [[-28, 6], [28, 6], [0, 34]]) {
      g.beginPath();
      g.arc(cx + sxOff, cy + syOff, 15, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(253, 230, 138, 0.65)';
      g.lineWidth = 2;
      g.stroke();
    }
    // 10:10 Gold Hands
    g.strokeStyle = '#fde047';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx - 38, cy - 24);
    g.stroke();
    g.lineWidth = 4.5;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + 48, cy - 32);
    g.stroke();

    g.fillStyle = '#fef08a';
    g.textAlign = 'center';
    g.font = 'bold 31px Georgia, serif';
    g.fillText('CROWN HOROLOGY // GENÈVE', 256, 304);
    g.fillStyle = '#fbbf24';
    g.font = 'bold 16px "Segoe UI", Arial, sans-serif';
    g.fillText(
      variant === 'watch_chrono'
        ? 'OYSTER PERPETUAL COSMOGRAPH • 18K YELLOW GOLD'
        : 'ROYAL TOURBILLON CHRONOMETER • SWISS MADE',
      256,
      336
    );
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _texCache.set(key, tex);
  return tex;
}

function getHeliLiveryTexture() {
  if (_texCache.has('heli_lspd_livery')) return _texCache.get('heli_lspd_livery');
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');

  g.fillStyle = '#f8fafc';
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = '#0f172a';
  g.fillRect(0, 0, 512, 18);
  g.fillRect(0, 108, 512, 20);
  g.fillStyle = '#eab308';
  g.fillRect(0, 18, 512, 5);
  g.fillRect(0, 103, 512, 5);

  // LSPD Shield Star
  g.fillStyle = '#1e3a8a';
  g.beginPath();
  g.arc(72, 62, 30, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#fbbf24';
  g.lineWidth = 4;
  g.stroke();

  g.fillStyle = '#0f172a';
  g.font = '900 46px "Segoe UI", Impact, Arial, sans-serif';
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('LSPD // POLICE', 118, 56);
  g.fillStyle = '#dc2626';
  g.font = '900 32px monospace';
  g.fillText('AIR-32', 392, 84);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  _texCache.set('heli_lspd_livery', tex);
  return tex;
}

function buildPottedPalm(group, x, y, z, scale = 1.0, potCol = 0xd97706) {
  let cached = _showcaseGeoCache.get('potted_palm_merged');
  if (!cached) {
    const urnGeos = [];
    const woodGeos = [];
    const leafGeos = [];

    const urn = new THREE.CylinderGeometry(0.42, 0.28, 0.68, 14);
    urn.translate(0, 0.34, 0);
    urnGeos.push(urn);

    const rim = new THREE.TorusGeometry(0.42, 0.045, 8, 18);
    rim.rotateX(Math.PI / 2);
    rim.translate(0, 0.68, 0);
    urnGeos.push(rim);

    const baseFoot = new THREE.CylinderGeometry(0.32, 0.35, 0.08, 14);
    baseFoot.translate(0, 0.04, 0);
    urnGeos.push(baseFoot);

    const soil = new THREE.CylinderGeometry(0.38, 0.38, 0.06, 12);
    soil.translate(0, 0.66, 0);
    woodGeos.push(soil);

    for (const [tx, tz, rotZ, hScale] of [[0, 0, 0.04, 1.0], [-0.08, 0.05, -0.09, 0.78], [0.07, -0.05, 0.11, 0.85]]) {
      const trunk = new THREE.CylinderGeometry(0.055, 0.095, 1.48 * hScale, 8);
      trunk.rotateZ(rotZ);
      trunk.translate(tx, 0.66 + 0.74 * hScale, tz);
      woodGeos.push(trunk);
    }

    for (let tier = 0; tier < 2; tier++) {
      const count = tier === 0 ? 8 : 6;
      const crownY = tier === 0 ? 1.98 : 1.72;
      const len = tier === 0 ? 0.96 : 0.74;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + tier * 0.4;
        for (let seg = 0; seg < 2; seg++) {
          const lf = new THREE.BoxGeometry(0.22 - seg * 0.06, 0.026, len * 0.54);
          lf.rotateX(0.28 + seg * 0.36);
          lf.translate(0, crownY + 0.10 - seg * 0.08, 0.24 + seg * (len * 0.42));
          lf.rotateY(a);
          leafGeos.push(lf);
        }
      }
    }

    cached = {
      urnGeo: mergeBufferGeos(urnGeos),
      woodGeo: mergeBufferGeos(woodGeos),
      leafGeo: mergeBufferGeos(leafGeos),
      woodMat: new THREE.MeshStandardMaterial({ color: 0x5c2d16, roughness: 0.88 }),
      leafMat: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.48, metalness: 0.06 })
    };
    _showcaseGeoCache.set('potted_palm_merged', cached);
  }

  const matKey = `palm_urn_${potCol}`;
  if (!_texCache.has(matKey)) {
    _texCache.set(matKey, new THREE.MeshStandardMaterial({ color: potCol, roughness: 0.22, metalness: 0.82 }));
  }

  const pGroup = new THREE.Group();
  pGroup.position.set(x, y, z);
  pGroup.scale.setScalar(scale);
  pGroup.add(
    new THREE.Mesh(cached.urnGeo, _texCache.get(matKey)),
    new THREE.Mesh(cached.woodGeo, cached.woodMat),
    new THREE.Mesh(cached.leafGeo, cached.leafMat)
  );
  group.add(pGroup);
  return pGroup;
}

function buildVelvetStanchionRun(group, x1, z1, x2, z2, posts = 3, baseY = 0.26, ropeHex = 0x991b1b) {
  const brassGeos = [];
  const ropeGeos = [];

  for (let i = 0; i < posts; i++) {
    const t = posts === 1 ? 0 : i / (posts - 1);
    const px = THREE.MathUtils.lerp(x1, x2, t);
    const pz = THREE.MathUtils.lerp(z1, z2, t);

    const base = new THREE.CylinderGeometry(0.18, 0.20, 0.045, 16);
    base.translate(px, baseY + 0.022, pz);
    brassGeos.push(base);

    const pole = new THREE.CylinderGeometry(0.034, 0.034, 0.92, 10);
    pole.translate(px, baseY + 0.48, pz);
    brassGeos.push(pole);

    const ball = new THREE.SphereGeometry(0.064, 10, 10);
    ball.translate(px, baseY + 0.96, pz);
    brassGeos.push(ball);

    if (i < posts - 1) {
      const nt = (i + 1) / (posts - 1);
      const nx = THREE.MathUtils.lerp(x1, x2, nt);
      const nz = THREE.MathUtils.lerp(z1, z2, nt);
      const segLen = Math.hypot(nx - px, nz - pz);
      const yaw = Math.atan2(nx - px, nz - pz);
      for (let s = 0; s < 5; s++) {
        const st = (s + 0.5) / 5;
        const rx = THREE.MathUtils.lerp(px, nx, st);
        const rz = THREE.MathUtils.lerp(pz, nz, st);
        const sag = -Math.sin(st * Math.PI) * 0.13;
        const rSeg = new THREE.CylinderGeometry(0.032, 0.032, segLen * 0.23, 8);
        const m = new THREE.Matrix4().makeRotationFromEuler(
          new THREE.Euler(Math.PI / 2 + (st - 0.5) * 0.42, yaw, 0, 'YXZ')
        );
        rSeg.applyMatrix4(m);
        rSeg.translate(rx, baseY + 0.86 + sag, rz);
        ropeGeos.push(rSeg);
      }
    }
  }

  if (!_texCache.has('stanchion_brass_mat')) {
    _texCache.set('stanchion_brass_mat', new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.18, metalness: 0.92 }));
  }
  const ropeKey = `stanchion_rope_${ropeHex}`;
  if (!_texCache.has(ropeKey)) {
    _texCache.set(ropeKey, new THREE.MeshStandardMaterial({ color: ropeHex, roughness: 0.78, metalness: 0.08 }));
  }

  if (brassGeos.length > 0) group.add(new THREE.Mesh(mergeBufferGeos(brassGeos), _texCache.get('stanchion_brass_mat')));
  if (ropeGeos.length > 0) group.add(new THREE.Mesh(mergeBufferGeos(ropeGeos), _texCache.get(ropeKey)));
}

const _pillarGeoCache = new Map();

function buildClassicalMarblePillar(group, ctx, x, z, baseY, totalH, radius = 0.44) {
  if (!ctx._pillarSharedMats) {
    ctx._pillarSharedMats = {
      marble: getMarbleMaterial(ctx, 2, 4, 0xfcf9f2, 0.22),
      gold: new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        roughness: 0.2,
        metalness: 0.9,
        emissive: 0x92400e,
        emissiveIntensity: 0.22
      })
    };
  }

  const key = `${totalH.toFixed(3)}_${radius.toFixed(3)}`;
  let cached = _pillarGeoCache.get(key);
  if (!cached) {
    const shaftH = totalH - 1.15;
    const mGeos = [];
    const gGeos = [];

    // Stepped marble plinths + tapered shaft + 8 vertical flutes -> 1 single merged BufferGeometry
    const plLower = boxGeoWorldUV(radius * 2.66, 0.22, radius * 2.66, 0.35);
    plLower.translate(0, 0.19, 0);
    mGeos.push(plLower);

    const plUpper = boxGeoWorldUV(radius * 2.32, 0.24, radius * 2.32, 0.35);
    plUpper.translate(0, 0.41, 0);
    mGeos.push(plUpper);

    const shaftGeo = new THREE.CylinderGeometry(radius * 0.88, radius, shaftH, 20);
    shaftGeo.translate(0, 0.56 + shaftH / 2, 0);
    mGeos.push(shaftGeo);

    for (let f = 0; f < 8; f++) {
      const a = (f / 8) * Math.PI * 2;
      const fluteGeo = new THREE.BoxGeometry(0.055, shaftH - 0.14, 0.055);
      fluteGeo.rotateY(-a);
      fluteGeo.translate(Math.cos(a) * (radius * 0.94), 0.56 + shaftH / 2, Math.sin(a) * (radius * 0.94));
      mGeos.push(fluteGeo);
    }

    // Gilded base trim, torus base ring, astragal necking, Classical capital & abacus -> 1 single merged BufferGeometry
    const basePlinth = new THREE.BoxGeometry(radius * 2.82, 0.08, radius * 2.82);
    basePlinth.translate(0, 0.04, 0);
    gGeos.push(basePlinth);

    const baseRing = new THREE.TorusGeometry(radius * 1.06, 0.055, 10, 24);
    baseRing.rotateX(Math.PI / 2);
    baseRing.translate(0, 0.55, 0);
    gGeos.push(baseRing);

    const neckRing = new THREE.TorusGeometry(radius * 0.92, 0.038, 8, 20);
    neckRing.rotateX(Math.PI / 2);
    neckRing.translate(0, totalH - 0.60, 0);
    gGeos.push(neckRing);

    const capRing = new THREE.CylinderGeometry(radius * 1.24, radius * 0.9, 0.36, 20);
    capRing.translate(0, totalH - 0.42, 0);
    gGeos.push(capRing);

    const abacus = new THREE.BoxGeometry(radius * 2.6, 0.22, radius * 2.6);
    abacus.translate(0, totalH - 0.13, 0);
    gGeos.push(abacus);

    cached = {
      marbleGeo: mergeBufferGeos(mGeos),
      goldGeo: mergeBufferGeos(gGeos)
    };
    _pillarGeoCache.set(key, cached);
  }

  const p = new THREE.Group();
  p.position.set(x, baseY, z);

  const marbleMesh = new THREE.Mesh(cached.marbleGeo, ctx._pillarSharedMats.marble);
  marbleMesh.castShadow = true;
  marbleMesh.receiveShadow = true;
  p.add(marbleMesh);

  const goldMesh = new THREE.Mesh(cached.goldGeo, ctx._pillarSharedMats.gold);
  goldMesh.castShadow = true;
  p.add(goldMesh);

  group.add(p);
  return p;
}

function createCullableIndoorGroup(ctx, sx, sz, cullDist = 74) {
  const group = new THREE.Group();
  ctx.scene.add(group);
  ctx.cullableInteriors = ctx.cullableInteriors || [];
  const radius = Math.min(cullDist, 75);
  ctx.cullableInteriors.push({ group, x: sx, z: sz, radius, cullDist: radius });
  return group;
}

function isWithinHorizontalDist2(tx, tz, maxDist2, P, camPos, camOvr) {
  if (P && Number.isFinite(P.x) && Number.isFinite(P.z)) {
    const dx = tx - P.x;
    const dz = tz - P.z;
    if (dx * dx + dz * dz <= maxDist2) return true;
  }
  if (camPos && Number.isFinite(camPos.x) && Number.isFinite(camPos.z)) {
    const dx = tx - camPos.x;
    const dz = tz - camPos.z;
    if (dx * dx + dz * dz <= maxDist2) return true;
  }
  if (camOvr && Number.isFinite(camOvr.px) && Number.isFinite(camOvr.pz)) {
    const dx = tx - camOvr.px;
    const dz = tz - camOvr.pz;
    if (dx * dx + dz * dz <= maxDist2) return true;
  }
  return false;
}

function updateCullableInteriors(ctx) {
  const P = ctx.player;
  const camPos = ctx.camera?.position || null;
  const camOvr = ctx.camOverride || null;

  const list = ctx.cullableInteriors;
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (!entry || !entry.group) continue;
      const r = entry.radius ?? entry.cullDist ?? 74;
      entry.group.visible = isWithinHorizontalDist2(entry.x, entry.z, r * r, P, camPos, camOvr);
    }
  }

  const iLights = ctx.interiorLights;
  if (Array.isArray(iLights)) {
    const lightR2 = 76 * 76;
    for (let i = 0; i < iLights.length; i++) {
      const il = iLights[i];
      if (!il || !il.light) continue;
      il.light.visible = isWithinHorizontalDist2(il.x, il.z, lightR2, P, camPos, camOvr);
    }
  }
}

// ----------------------------------------------------------------------------
// Shared Architectural Shell & Prop Builders
// ----------------------------------------------------------------------------
function blockCenter(bx, bz) {
  return {
    cx: -300 + bx * 120,
    cz: -300 + bz * 120
  };
}

function registerInteriorLight(ctx, x, y, z, color, intensity = 2.6, distance = 22) {
  const light = new THREE.PointLight(color, intensity, distance, 1.75);
  light.position.set(x, y, z);
  light.castShadow = false;
  ctx.scene.add(light);
  ctx.interiorLights.push({ light, x, z });
  return light;
}

/**
 * Builds a seamlessly walkable, warmly illuminated building shell with wide
 * glass storefront windows facing +Z, beveled entrance threshold at y=0.26,
 * backlit fascia signboard, ceiling LED fixtures, and rooftop HVAC details.
 */
function buildWalkableShell(ctx, cfg) {
  const {
    sx,
    sz,
    w,
    d,
    h = 5.4,
    doorW = 4.6,
    wallCol = 0xd6d3d1,
    trimCol = 0x1e293b,
    floorMat = null,
    floorCol = 0xe7e5e4,
    mapCol = '#334155',
    signTitle = 'STORE',
    signSub = '',
    signBg = '#065f46',
    signText = '#ffffff',
    signAccent = '#34d399',
    signStyle = 'modern',
    lightCol = 0xfff1d6,
    lightIntensity = 2.8,
    glassTint = 0xdbeafe
  } = cfg;

  const group = new THREE.Group();
  ctx.scene.add(group);
  const shellIndoor = createCullableIndoorGroup(ctx, sx, sz, cfg.cullDist || 74);
  group.userData.indoorGroup = shellIndoor;

  // Record roofed interior footprint so Police Helicopter spotlight respects roofs
  ctx.interiorBounds.push({
    minX: sx - w / 2,
    maxX: sx + w / 2,
    minZ: sz - d / 2,
    maxZ: sz + d / 2
  });

  // 1. Interior Floor at y = 0.26
  const fMat = floorMat || new THREE.MeshStandardMaterial({
    color: floorCol,
    roughness: 0.36,
    metalness: 0.08,
    envMapIntensity: 1.05
  });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(w - 0.15, 0.26, d - 0.15), fMat);
  floor.position.set(sx, 0.13, sz);
  floor.receiveShadow = true;
  group.add(floor);

  // Beveled entrance threshold ramp at +Z doorway so stepping from sidewalk is seamless
  const thresh = stdBox(doorW + 1.1, 0.16, 1.35, 0x64748b, {
    roughness: 0.55,
    metalness: 0.32,
    noShadow: true
  });
  thresh.position.set(sx, 0.11, sz + d / 2 + 0.45);
  thresh.rotation.x = 0.12;
  group.add(thresh);

  // Branded dark entrance welcome mat (indoor culled)
  const matMesh = stdBox(doorW - 0.5, 0.02, 1.3, 0x1e293b, { roughness: 0.92, noShadow: true });
  matMesh.position.set(sx, 0.27, sz + d / 2 - 0.9);
  shellIndoor.add(matMesh);

  // 2. Perimeter Solid Walls (Back -Z, Left -X, Right +X) — exterior facade stays visible
  const wallT = 0.44;
  const backWallCol = addWallCollider(ctx, sx, sz - d / 2, w, h, wallT, wallCol, { roughness: 0.78, indoor: true }, mapCol);
  const leftWallCol = addWallCollider(ctx, sx - w / 2, sz, wallT, h, d, wallCol, { roughness: 0.78, indoor: true }, mapCol);
  const rightWallCol = addWallCollider(ctx, sx + w / 2, sz, wallT, h, d, wallCol, { roughness: 0.78, indoor: true }, mapCol);
  group.userData.wallMeshes = [backWallCol?.mesh, leftWallCol?.mesh, rightWallCol?.mesh].filter(Boolean);

  // 3. Storefront +Z Wings (Wide Transparent Showcase Windows + Merged Trim Frame)
  const wingW = (w - doorW) / 2;
  const frontZ = sz + d / 2;
  const leftWingX = sx - doorW / 2 - wingW / 2;
  const rightWingX = sx + doorW / 2 + wingW / 2;

  const glassOpts = {
    baseY: 0.76,
    transparent: true,
    opacity: 0.25,
    roughness: 0.06,
    metalness: 0.25,
    envMapIntensity: 1.65,
    noShadow: true,
    indoor: true
  };
  const winLCol = addWallCollider(ctx, leftWingX, frontZ, wingW - 0.1, 2.75, 0.18, glassTint, glassOpts, mapCol);
  const winRCol = addWallCollider(ctx, rightWingX, frontZ, wingW - 0.1, 2.75, 0.18, glassTint, glassOpts, mapCol);
  group.userData.windowMeshes = [winLCol?.mesh, winRCol?.mesh].filter(Boolean);

  if (!cfg.skipStorefrontTrim) {
    // Merge kickplates, doorway jambs, and upper fascia header into 1 exterior draw call!
    const trimGeos = [];
    const kpGeoL = new THREE.BoxGeometry(wingW, 0.76, 0.42);
    kpGeoL.translate(leftWingX, 0.38, frontZ);
    trimGeos.push(kpGeoL);

    const kpGeoR = new THREE.BoxGeometry(wingW, 0.76, 0.42);
    kpGeoR.translate(rightWingX, 0.38, frontZ);
    trimGeos.push(kpGeoR);

    for (const side of [-1, 1]) {
      const jambGeo = new THREE.BoxGeometry(0.22, 3.55, 0.48);
      jambGeo.translate(sx + side * (doorW / 2), 1.775, frontZ);
      trimGeos.push(jambGeo);
    }

    const upperH = h - 3.5;
    const headerGeo = new THREE.BoxGeometry(w + 0.15, upperH, 0.54);
    headerGeo.translate(sx, 3.5 + upperH / 2, frontZ + 0.04);
    trimGeos.push(headerGeo);

    const trimMat = new THREE.MeshStandardMaterial({ color: trimCol, roughness: 0.5, metalness: 0.32 });
    const trimMesh = new THREE.Mesh(mergeBufferGeos(trimGeos), trimMat);
    trimMesh.castShadow = true;
    trimMesh.receiveShadow = true;
    group.add(trimMesh);
    group.userData.trimMesh = trimMesh;
  }

  // Merged open glass double-doors swung slightly inward (indoor culled)
  const leafGeos = [];
  for (const side of [-1, 1]) {
    const lf = new THREE.BoxGeometry(0.95, 2.95, 0.08);
    lf.rotateY(side * 1.18);
    lf.translate(sx + side * (doorW / 2 - 0.32), 1.62, frontZ - 0.45);
    leafGeos.push(lf);
  }
  const leafMat = new THREE.MeshStandardMaterial({
    color: glassTint,
    transparent: true,
    opacity: 0.32,
    roughness: 0.08,
    metalness: 0.3
  });
  shellIndoor.add(new THREE.Mesh(mergeBufferGeos(leafGeos), leafMat));

  if (!cfg.skipDefaultSign) {
    // Illuminated Backlit Signboard on +Z Storefront (exterior visible)
    const signTex = makeSignTexture(signTitle, signSub, signBg, signText, signAccent, signStyle);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: 0xffffff,
      emissiveIntensity: signStyle === 'neon' ? 1.45 : 0.95,
      roughness: 0.28,
      metalness: 0.15
    });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w - 1.2, 17.5), 1.55, 0.22), signMat);
    signBoard.position.set(sx, h - 0.95, frontZ + 0.34);
    group.add(signBoard);
    group.userData.signBoard = signBoard;
  }

  // 4. Ceiling, Roof Parapet & Rooftop HVAC Unit (Exterior Visual)
  const roof = stdBox(w + 0.3, 0.34, d + 0.3, cfg.roofCol ?? 0x334155, { roughness: 0.85 });
  roof.position.set(sx, h - 0.12, sz);
  group.add(roof);
  group.userData.roofMesh = roof;

  const hvac = stdBox(2.8, 1.05, 2.2, 0x94a3b8, { roughness: 0.6, metalness: 0.45 });
  hvac.position.set(sx - w * 0.24, h + 0.55, sz - d * 0.2);
  group.add(hvac);

  // Warm recessed LED ceiling panels merged into 1 indoor-culled mesh!
  const panelGeos = [];
  for (let ix = 0; ix < 2; ix++) {
    for (let iz = 0; iz < 2; iz++) {
      const px = sx + (ix - 0.5) * (w * 0.46);
      const pz = sz + (iz - 0.5) * (d * 0.44);
      const pg = new THREE.BoxGeometry(2.4, 0.06, 0.85);
      pg.translate(px, h - 0.32, pz);
      panelGeos.push(pg);
    }
  }
  const panelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: lightCol,
    emissiveIntensity: 1.55,
    roughness: 0.2
  });
  shellIndoor.add(new THREE.Mesh(mergeBufferGeos(panelGeos), panelMat));

  // Distance-culled warm interior PointLight
  registerInteriorLight(ctx, sx, h - 0.9, sz + 0.8, lightCol, lightIntensity, Math.max(w, d) * 1.25);

  return group;
}

function createStoreClerk(ctx, x, z, yaw, shirtCol, skinCol = 0xf1d2b6, parentGroup = null) {
  const rig = createCharacterRig(ctx, 'clerk', shirtCol, skinCol, false);
  const root = getRigRoot(rig) || new THREE.Group();
  root.position.set(x, 0.26, z);
  root.rotation.y = yaw;
  (parentGroup || ctx.scene).add(root);
  const arms = findArmBones(rig);
  return { rig, root, lArm: arms.lArm, rArm: arms.rArm, baseY: 0.26 };
}

function buildCheckoutCounter(ctx, group, x, z, w, d, counterCol, screenCol = 0x22c55e) {
  // Waist-high collider (h=1.08 < 2.1 so LOS & upper-body gunfire pass cleanly across counter)
  const counterCollider = addWallCollider(ctx, x, z, w, 0.84, d, counterCol, {
    baseY: 0.26,
    roughness: 0.42,
    metalness: 0.18,
    indoor: true
  }, '#475569');
  if (counterCollider?.mesh && group) group.add(counterCollider.mesh);

  // Polished countertop slab
  const top = stdBox(w + 0.16, 0.08, d + 0.16, 0xf1f5f9, { roughness: 0.22, metalness: 0.15 });
  top.position.set(x, 1.14, z);
  group.add(top);

  // POS Cash Register & Glowing Screen
  const regBase = stdBox(0.52, 0.16, 0.44, 0x1e293b, { roughness: 0.4, metalness: 0.5 });
  regBase.position.set(x, 1.25, z + 0.05);
  group.add(regBase);

  const posScreen = stdBox(0.42, 0.32, 0.06, 0x0f172a, {
    emissive: screenCol,
    emissiveIntensity: 1.25,
    roughness: 0.2
  });
  posScreen.position.set(x, 1.46, z + 0.08);
  posScreen.rotation.x = -0.22;
  group.add(posScreen);
}

const _showcaseGeoCache = new Map();

function getDiamondShowcaseGeos() {
  if (_showcaseGeoCache.has('diamond_v2')) return _showcaseGeoCache.get('diamond_v2');

  const velvetGeos = [];
  const goldGeos = [];
  const platGeos = [];
  const diamondGeos = [];
  const emeraldGeos = [];
  const rubyGeos = [];
  const glintGeos = [];

  // 1. Center Sleek Black-Velvet Contoured Necklace Bust (0.24m tall above 0.04m riser -> y=0.04..0.28)
  const bustBase = new THREE.CylinderGeometry(0.076, 0.088, 0.016, 20);
  bustBase.translate(0, 0.048, 0);
  goldGeos.push(bustBase);

  const waist = new THREE.CylinderGeometry(0.046, 0.068, 0.066, 18);
  waist.translate(0, 0.085, -0.004);
  velvetGeos.push(waist);

  const torso = new THREE.CylinderGeometry(0.112, 0.052, 0.135, 22);
  torso.scale(1.16, 1.0, 0.56);
  torso.rotateX(-0.32);
  torso.translate(0, 0.175, 0.005);
  velvetGeos.push(torso);

  const neck = new THREE.CylinderGeometry(0.036, 0.048, 0.062, 18);
  neck.rotateX(-0.18);
  neck.translate(0, 0.252, -0.018);
  velvetGeos.push(neck);

  const neckCap = new THREE.CylinderGeometry(0.034, 0.036, 0.008, 18);
  neckCap.rotateX(-0.18);
  neckCap.translate(0, 0.282, -0.023);
  goldGeos.push(neckCap);

  // Back collar clasp arc around neck
  const backChain = new THREE.TorusGeometry(0.054, 0.0028, 6, 18, Math.PI * 1.05);
  backChain.rotateX(Math.PI / 2 - 0.24);
  backChain.rotateY(Math.PI);
  backChain.translate(0, 0.236, -0.008);
  platGeos.push(backChain);

  // Delicate U-arc of 13 glittering brilliant-cut white diamonds (0.018m gems) draped on contoured chest
  const cosT = Math.cos(0.32);
  const sinT = Math.sin(0.32);
  let prevPt = null;
  for (let i = 0; i < 13; i++) {
    const t = (i - 6) / 6; // -1.0 .. +1.0
    const yc = -0.024 + 0.070 * (t * t);
    const u = (yc + 0.0675) / 0.135;
    const rBase = 0.052 + (0.112 - 0.052) * u;
    const semiX = rBase * 1.16;
    const semiZ = rBase * 0.56;
    const gx = t * 0.095;
    const zFront = semiZ * Math.sqrt(Math.max(0.08, 1 - (gx / semiX) * (gx / semiX))) + 0.007;
    const gy = 0.175 + yc * cosT + zFront * sinT;
    const gz = 0.005 - yc * sinT + zFront * cosT;

    // Fine white-gold / platinum bezel setting cup behind each diamond
    const cup = new THREE.CylinderGeometry(0.007, 0.005, 0.005, 8);
    cup.rotateX(Math.PI / 2 - 0.32);
    cup.translate(gx, gy - 0.001, gz - 0.003);
    platGeos.push(cup);

    // Brilliant-cut 0.018m white diamond (center stone slightly accented at 0.022m)
    const gemSize = i === 6 ? 0.0115 : 0.0092; // Octahedron radius 0.0092 => 0.0184m diameter!
    const gem = new THREE.OctahedronGeometry(gemSize, 0);
    gem.scale(1.0, 1.15, 0.85);
    gem.rotateX(-0.25);
    gem.translate(gx, gy, gz + 0.002);
    diamondGeos.push(gem);

    if (prevPt) {
      const mx = (prevPt.x + gx) * 0.5;
      const my = (prevPt.y + gy) * 0.5;
      const mz = (prevPt.z + gz) * 0.5;
      const segLen = Math.hypot(gx - prevPt.x, gy - prevPt.y, gz - prevPt.z);
      const link = new THREE.BoxGeometry(segLen, 0.0026, 0.0026);
      link.rotateZ(Math.atan2(gy - prevPt.y, gx - prevPt.x));
      link.translate(mx, my, mz - 0.001);
      platGeos.push(link);
    }
    prevPt = { x: gx, y: gy, z: gz };

    // Delicate specular star glints on key stones
    if (i === 3 || i === 6 || i === 9) {
      for (const rz of [0, Math.PI / 2]) {
        const ray = new THREE.BoxGeometry(i === 6 ? 0.048 : 0.032, 0.0024, 0.0024);
        ray.rotateZ(rz);
        ray.translate(gx, gy + 0.002, gz + 0.009);
        glintGeos.push(ray);
      }
    }
  }

  // 2. Left & Right Angled Velvet Ring Pads + Gold/Platinum Rings (0.026m) + 0.024m Solitaire Gems
  const padConfigs = [
    {
      px: -0.48,
      pz: 0.04,
      ry: 0.22,
      rings: [
        { rxOff: -0.048, metal: 'gold', gem: 'emerald' },
        { rxOff: 0.048, metal: 'plat', gem: 'diamond' }
      ]
    },
    {
      px: 0.48,
      pz: 0.04,
      ry: -0.22,
      rings: [
        { rxOff: -0.048, metal: 'gold', gem: 'diamond' },
        { rxOff: 0.048, metal: 'plat', gem: 'ruby' }
      ]
    }
  ];

  const applyPadXform = (geo, px, pz, ry) => {
    geo.rotateX(0.36);
    geo.rotateY(ry);
    geo.translate(px, 0.026, pz);
    return geo;
  };

  for (const pc of padConfigs) {
    const padFrame = new THREE.BoxGeometry(0.21, 0.014, 0.148);
    goldGeos.push(applyPadXform(padFrame, pc.px, pc.pz, pc.ry));

    const padVelvet = new THREE.BoxGeometry(0.194, 0.032, 0.132);
    padVelvet.translate(0, 0.020, 0);
    velvetGeos.push(applyPadXform(padVelvet, pc.px, pc.pz, pc.ry));

    for (const rg of pc.rings) {
      // Delicate gold/platinum ring: exact TorusGeometry(0.026, 0.005, 8, 18)
      const band = new THREE.TorusGeometry(0.026, 0.005, 8, 18);
      band.rotateY(0.18);
      band.translate(rg.rxOff, 0.046, 0.004);
      applyPadXform(band, pc.px, pc.pz, pc.ry);
      if (rg.metal === 'gold') goldGeos.push(band);
      else platGeos.push(band);

      // 4-prong solitaire crown basket
      const prongCup = new THREE.CylinderGeometry(0.0085, 0.0045, 0.009, 8);
      prongCup.translate(rg.rxOff, 0.075, 0.004);
      applyPadXform(prongCup, pc.px, pc.pz, pc.ry);
      if (rg.metal === 'gold') goldGeos.push(prongCup);
      else platGeos.push(prongCup);

      // Small solitaire gem (0.024m diameter => radius 0.012m)
      const sol = new THREE.OctahedronGeometry(0.012, 0);
      sol.scale(1.0, 1.12, 1.0);
      sol.translate(rg.rxOff, 0.084, 0.004);
      applyPadXform(sol, pc.px, pc.pz, pc.ry);
      if (rg.gem === 'emerald') emeraldGeos.push(sol);
      else if (rg.gem === 'ruby') rubyGeos.push(sol);
      else diamondGeos.push(sol);

      for (const rz of [0, Math.PI / 2]) {
        const sRay = new THREE.BoxGeometry(0.036, 0.0022, 0.0022);
        sRay.rotateZ(rz);
        sRay.translate(rg.rxOff, 0.088, 0.015);
        applyPadXform(sRay, pc.px, pc.pz, pc.ry);
        glintGeos.push(sRay);
      }
    }
  }

  const res = {
    velvet: mergeBufferGeos(velvetGeos),
    gold: mergeBufferGeos(goldGeos),
    plat: mergeBufferGeos(platGeos),
    diamond: mergeBufferGeos(diamondGeos),
    emerald: mergeBufferGeos(emeraldGeos),
    ruby: mergeBufferGeos(rubyGeos),
    glint: mergeBufferGeos(glintGeos)
  };
  _showcaseGeoCache.set('diamond_v2', res);
  return res;
}

function getWatchShowcaseGeos() {
  if (_showcaseGeoCache.has('watch_v2')) return _showcaseGeoCache.get('watch_v2');

  const mahoganyGeos = [];
  const creamGeos = [];
  const goldGeos = [];
  const steelGeos = [];
  const dialGeos = [];

  for (let wi = 0; wi < 3; wi++) {
    const dx = (wi - 1) * 0.44;
    const baseY = wi === 1 ? 0.04 : 0.0;
    const ry = wi === 0 ? 0.16 : wi === 2 ? -0.16 : 0.0;
    const isSteelCase = wi === 2;

    const applyBoxXform = (geo) => {
      geo.rotateY(ry);
      geo.translate(dx, baseY, 0.02);
      return geo;
    };

    // 1. Open Luxury Mahogany/Leather Watch Presentation Box (0.16m x 0.07m x 0.15m)
    const boxBase = new THREE.BoxGeometry(0.16, 0.07, 0.15);
    boxBase.translate(0, 0.035, 0);
    mahoganyGeos.push(applyBoxXform(boxBase));

    const boxWell = new THREE.BoxGeometry(0.138, 0.014, 0.128);
    boxWell.translate(0, 0.066, 0);
    creamGeos.push(applyBoxXform(boxWell));

    const clasp = new THREE.BoxGeometry(0.038, 0.015, 0.008);
    clasp.translate(0, 0.050, 0.076);
    goldGeos.push(applyBoxXform(clasp));

    // Hinged open mahogany top lid + cream satin inner pad & gold crown bar
    const lid = new THREE.BoxGeometry(0.16, 0.020, 0.144);
    lid.translate(0, 0.010, -0.068);
    lid.rotateX(-1.18);
    lid.translate(0, 0.070, -0.070);
    mahoganyGeos.push(applyBoxXform(lid));

    const lidPad = new THREE.BoxGeometry(0.136, 0.008, 0.120);
    lidPad.translate(0, 0.003, -0.068);
    lidPad.rotateX(-1.18);
    lidPad.translate(0, 0.070, -0.070);
    creamGeos.push(applyBoxXform(lidPad));

    const lidCrest = new THREE.BoxGeometry(0.046, 0.004, 0.012);
    lidCrest.translate(0, -0.002, -0.072);
    lidCrest.rotateX(-1.18);
    lidCrest.translate(0, 0.070, -0.070);
    goldGeos.push(applyBoxXform(lidCrest));

    // 2. Cream Velvet Pillow + Realistic Wrist-Scale Swiss Chronograph (tilted toward +Z viewer)
    const applyWatchXform = (geo) => {
      geo.rotateX(0.68);
      geo.rotateY(ry);
      geo.translate(dx, baseY + 0.080, 0.014);
      return geo;
    };

    const pillow = new THREE.BoxGeometry(0.088, 0.048, 0.082);
    creamGeos.push(applyWatchXform(pillow));

    const pillowCrown = new THREE.CylinderGeometry(0.041, 0.041, 0.086, 14);
    pillowCrown.rotateZ(Math.PI / 2);
    pillowCrown.scale(1.0, 0.62, 0.96);
    creamGeos.push(applyWatchXform(pillowCrown));

    // Linked Bracelet wrapping around the cream velvet pillow
    const strapLoop = new THREE.TorusGeometry(0.036, 0.0085, 8, 20);
    strapLoop.rotateY(Math.PI / 2);
    strapLoop.scale(1.0, 0.80, 1.18);
    applyWatchXform(strapLoop);
    if (isSteelCase) steelGeos.push(strapLoop);
    else goldGeos.push(strapLoop);

    // Individual 3-row Jubilee/Oyster bracelet links above & below watch case
    for (const zSign of [-1, 1]) {
      for (let lk = 0; lk < 3; lk++) {
        const link = new THREE.BoxGeometry(0.020, 0.0045, 0.0075);
        link.rotateX(zSign * (0.18 + lk * 0.22));
        link.translate(0, 0.026 - lk * 0.004, zSign * (0.024 + lk * 0.0085));
        applyWatchXform(link);
        if (isSteelCase && lk % 2 === 0) steelGeos.push(link);
        else goldGeos.push(link);
      }
    }

    // 0.048m Gold/Steel Oyster Case (radius 0.024m => 0.048m diameter!) + 4 Lugs + Crown
    const watchCase = new THREE.CylinderGeometry(0.024, 0.024, 0.009, 24);
    watchCase.translate(0, 0.027, 0);
    applyWatchXform(watchCase);
    if (isSteelCase) steelGeos.push(watchCase);
    else goldGeos.push(watchCase);

    for (const lx of [-0.014, 0.014]) {
      for (const lz of [-0.019, 0.019]) {
        const lug = new THREE.BoxGeometry(0.0055, 0.007, 0.012);
        lug.translate(lx, 0.026, lz);
        applyWatchXform(lug);
        if (isSteelCase) steelGeos.push(lug);
        else goldGeos.push(lug);
      }
    }

    // Knurled winding crown + twin chronograph pushers on +X side
    for (const czOff of [-0.009, 0, 0.009]) {
      const cr = new THREE.CylinderGeometry(czOff === 0 ? 0.0038 : 0.0024, czOff === 0 ? 0.0038 : 0.0024, 0.005, 8);
      cr.rotateZ(Math.PI / 2);
      cr.translate(0.026, 0.027, czOff);
      goldGeos.push(applyWatchXform(cr));
    }

    // Fluted Gold/Steel Bezel (outer diameter ~0.048m)
    const bezel = new THREE.TorusGeometry(0.0212, 0.0032, 10, 24);
    bezel.rotateX(Math.PI / 2);
    bezel.translate(0, 0.032, 0);
    applyWatchXform(bezel);
    if (wi === 1 || wi === 0) goldGeos.push(bezel);
    else steelGeos.push(bezel);

    // 0.038m Chronograph Dial (radius 0.019m => exact 0.038m diameter!)
    const dial = new THREE.CylinderGeometry(0.019, 0.019, 0.0026, 24);
    dial.translate(0, 0.0315, 0);
    dialGeos.push(applyWatchXform(dial));

    // Tiny Gold Hour Markers + Tiny Gold Hands set at classic 10:10!
    for (let hi = 0; hi < 4; hi++) {
      const ha = (hi / 4) * Math.PI * 2;
      const pip = new THREE.BoxGeometry(0.002, 0.0016, 0.0042);
      pip.rotateY(-ha);
      pip.translate(Math.sin(ha) * 0.0145, 0.0335, -Math.cos(ha) * 0.0145);
      goldGeos.push(applyWatchXform(pip));
    }

    const hourHand = new THREE.BoxGeometry(0.0024, 0.0018, 0.0105);
    hourHand.translate(0, 0, -0.0042);
    hourHand.rotateY(0.95); // ~10 o'clock
    hourHand.translate(0, 0.0338, 0);
    goldGeos.push(applyWatchXform(hourHand));

    const minHand = new THREE.BoxGeometry(0.0019, 0.0018, 0.0155);
    minHand.translate(0, 0, -0.0065);
    minHand.rotateY(-0.98); // ~2 o'clock (10:10)
    minHand.translate(0, 0.0342, 0);
    goldGeos.push(applyWatchXform(minHand));
  }

  const res = {
    mahogany: mergeBufferGeos(mahoganyGeos),
    cream: mergeBufferGeos(creamGeos),
    gold: mergeBufferGeos(goldGeos),
    steel: mergeBufferGeos(steelGeos),
    dials: dialGeos
  };
  _showcaseGeoCache.set('watch_v2', res);
  return res;
}

function buildSmashableDisplayCase(ctx, group, store, x, z, opts = {}) {
  const {
    w = 1.65,
    d = 0.95,
    pedCol = 0x291d18,
    trimCol = 0xfbbf24,
    cushionCol = 0x991b1b,
    rimEmissive = 0x000000,
    loot = 18000,
    itemKind = 'watch'
  } = opts;

  // Invisible waist-low collider (h = 0.66) so bullets aimed at the glass vitrine (y = 0.98..1.80)
  // are NEVER pre-clipped by findWorldWallDist before hitting the display case AABB!
  const pedCollider = addWallCollider(ctx, x, z, w - 0.08, 0.66, d - 0.08, pedCol, {
    baseY: 0.26,
    transparent: true,
    opacity: 0.0,
    noShadow: true,
    indoor: true
  }, '#64748b');
  if (pedCollider?.mesh) pedCollider.mesh.visible = false;

  const goldTrimMat = new THREE.MeshStandardMaterial({
    color: trimCol,
    roughness: 0.18,
    metalness: 0.92,
    emissive: rimEmissive || trimCol,
    emissiveIntensity: rimEmissive ? 0.35 : 0.12
  });
  const pedBodyMat = new THREE.MeshStandardMaterial({
    color: pedCol,
    roughness: 0.26,
    metalness: 0.22,
    envMapIntensity: 1.3
  });

  // Cache merged pedestal trim, cushion, vitrine frame, and broken shards per (w, d, itemKind)
  const caseKey = `case_${w.toFixed(2)}_${d.toFixed(2)}_${itemKind}`;
  let caseGeos = _showcaseGeoCache.get(caseKey);
  const glassH = 0.78;
  if (!caseGeos) {
    const pTrim = [];
    const bp = new THREE.BoxGeometry(w + 0.08, 0.07, d + 0.08);
    bp.translate(0, 0.295, 0);
    pTrim.push(bp);
    for (const sxOff of [-1, 1]) {
      for (const szOff of [-1, 1]) {
        const pil = new THREE.BoxGeometry(0.055, 0.63, 0.055);
        pil.translate(sxOff * (w * 0.5 - 0.02), 0.64, szOff * (d * 0.5 - 0.02));
        pTrim.push(pil);
      }
    }
    const col = new THREE.BoxGeometry(w + 0.08, 0.06, d + 0.08);
    col.translate(0, 0.98, 0);
    pTrim.push(col);

    const pCush = [];
    const cPad = new THREE.BoxGeometry(w - 0.16, 0.06, d - 0.16);
    cPad.translate(0, 1.03, 0);
    pCush.push(cPad);

    const riserW = itemKind === 'diamond' ? 0.42 : itemKind === 'watch' ? 0.38 : w * 0.56;
    const riserD = itemKind === 'diamond' ? 0.36 : itemKind === 'watch' ? 0.34 : d * 0.52;
    const riserH = (itemKind === 'diamond' || itemKind === 'watch') ? 0.04 : 0.05;
    const cRiser = new THREE.BoxGeometry(riserW, riserH, riserD);
    cRiser.translate(0, 1.06 + riserH * 0.5, 0);
    pCush.push(cRiser);

    const fGeos = [];
    const frameT = 0.026;
    const hw = (w - 0.03) * 0.5;
    const hd = (d - 0.03) * 0.5;
    for (const fx of [-hw, hw]) {
      for (const fz of [-hd, hd]) {
        const post = new THREE.BoxGeometry(frameT, glassH, frameT);
        post.translate(fx, glassH * 0.5, fz);
        fGeos.push(post);
      }
    }
    for (const fz of [-hd, hd]) {
      const railX = new THREE.BoxGeometry(w, frameT, frameT);
      railX.translate(0, glassH, fz);
      fGeos.push(railX);
    }
    for (const fx of [-hw, hw]) {
      const railZ = new THREE.BoxGeometry(frameT, frameT, d);
      railZ.translate(fx, glassH, 0);
      fGeos.push(railZ);
    }
    const spotRing = new THREE.TorusGeometry(0.062, 0.010, 8, 18);
    spotRing.rotateX(Math.PI / 2);
    spotRing.translate(0, glassH - 0.012, 0);
    fGeos.push(spotRing);

    const sGeos = [];
    for (let i = 0; i < 10; i++) {
      const sh = new THREE.BoxGeometry(0.13, 0.16 + (i % 3) * 0.07, 0.025);
      const ang = (i / 10) * Math.PI * 2;
      sh.rotateX(i % 2 ? 0.22 : -0.22);
      sh.rotateY(-ang);
      sh.translate(Math.cos(ang) * (w * 0.43), 0.08, Math.sin(ang) * (d * 0.41));
      sGeos.push(sh);
    }

    caseGeos = {
      pedTrim: mergeBufferGeos(pTrim),
      cushion: mergeBufferGeos(pCush),
      frame: mergeBufferGeos(fGeos),
      shards: mergeBufferGeos(sGeos),
      glassBox: new THREE.BoxGeometry(w - 0.04, glassH, d - 0.04),
      spotCone: new THREE.ConeGeometry(Math.min(w * 0.42, 0.64), glassH - 0.05, 24, 1, true)
    };
    _showcaseGeoCache.set(caseKey, caseGeos);
  }

  const pedTrimMesh = new THREE.Mesh(caseGeos.pedTrim, goldTrimMat);
  pedTrimMesh.position.set(x, 0, z);
  group.add(pedTrimMesh);

  const pedBody = new THREE.Mesh(UNIT_BOX, pedBodyMat);
  pedBody.scale.set(w, 0.62, d);
  pedBody.position.set(x, 0.64, z);
  pedBody.castShadow = true;
  pedBody.receiveShadow = true;
  group.add(pedBody);

  const cushionMat = new THREE.MeshStandardMaterial({ color: cushionCol, roughness: 0.88, metalness: 0.04 });
  const cushionMesh = new THREE.Mesh(caseGeos.cushion, cushionMat);
  cushionMesh.position.set(x, 0, z);
  group.add(cushionMesh);

  // Intact Crystal-Clear Tempered Glass Vitrine + Soft Downward Spotlight Glow
  const glassMesh = new THREE.Group();
  glassMesh.position.set(x, 1.01, z);
  glassMesh.userData.noAO = true;

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xf0f9ff,
    transparent: true,
    opacity: 0.12,
    roughness: 0.04,
    metalness: 0.14,
    emissive: rimEmissive || 0xbae6fd,
    emissiveIntensity: rimEmissive ? 0.10 : 0.03,
    envMapIntensity: 0.95,
    depthWrite: false
  });
  glassMat.userData.noAO = true;
  const glassBox = new THREE.Mesh(caseGeos.glassBox, glassMat);
  glassBox.position.y = glassH / 2;
  glassBox.userData.noAO = true;
  glassMesh.add(glassBox);

  const frameMesh = new THREE.Mesh(caseGeos.frame, goldTrimMat);
  glassMesh.add(frameMesh);

  // Overhead Recessed Micro-LED Puck + Soft Downward Vitrine Spotlight Cone & Pool
  const puckMat = new THREE.MeshBasicMaterial({ color: 0xfffbeb });
  puckMat.userData.noAO = true;
  const puck = new THREE.Mesh(CYL_20, puckMat);
  puck.scale.set(0.055, 0.012, 0.055);
  puck.position.set(0, glassH - 0.012, 0);
  puck.userData.noAO = true;
  glassMesh.add(puck);

  const spotConeMat = new THREE.MeshBasicMaterial({
    color: itemKind === 'diamond' ? 0xe0f2fe : 0xfef3c7,
    transparent: true,
    opacity: 0.075,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  spotConeMat.userData.noAO = true;
  const spotCone = new THREE.Mesh(caseGeos.spotCone, spotConeMat);
  spotCone.position.set(0, glassH * 0.5 + 0.01, 0);
  spotCone.userData.noAO = true;
  glassMesh.add(spotCone);

  const spotPoolMat = new THREE.MeshBasicMaterial({
    map: getSpotlightDiscTexture(),
    color: itemKind === 'diamond' ? 0xe0f2fe : 0xfef08a,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  spotPoolMat.userData.noAO = true;
  const spotPool = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.72, d * 0.72), spotPoolMat);
  spotPool.rotation.x = -Math.PI / 2;
  spotPool.position.set(0, 0.055, 0.02);
  spotPool.userData.noAO = true;
  glassMesh.add(spotPool);

  group.add(glassMesh);

  // Broken jagged glass shards rim (hidden until smashed)
  const shardsGroup = new THREE.Group();
  shardsGroup.position.set(x, 1.03, z);
  shardsGroup.visible = false;
  const shardMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.55,
    roughness: 0.08,
    metalness: 0.4
  });
  shardsGroup.add(new THREE.Mesh(caseGeos.shards, shardMat));
  group.add(shardsGroup);

  // Haute-Joaillerie / Swiss Chronograph / VIP Loot Inside Vitrine
  const itemPivot = new THREE.Group();
  group.add(itemPivot);

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    roughness: 0.14,
    metalness: 0.96,
    emissive: 0xb45309,
    emissiveIntensity: 0.26,
    envMapIntensity: 2.0
  });
  const platMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.10,
    metalness: 0.97,
    envMapIntensity: 2.2
  });
  const glintMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.90,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  glintMat.userData.noAO = true;

  if (itemKind === 'watch') {
    itemPivot.position.set(x, 1.06, z);
    const wg = getWatchShowcaseGeos();

    const mahoganyMat = new THREE.MeshStandardMaterial({
      color: 0x3d160b,
      roughness: 0.28,
      metalness: 0.18,
      envMapIntensity: 1.25
    });
    const creamVelvetMat = new THREE.MeshStandardMaterial({
      color: 0xf5ecd8,
      roughness: 0.88,
      metalness: 0.04
    });

    itemPivot.add(new THREE.Mesh(wg.mahogany, mahoganyMat));
    itemPivot.add(new THREE.Mesh(wg.cream, creamVelvetMat));
    itemPivot.add(new THREE.Mesh(wg.gold, goldMat));
    itemPivot.add(new THREE.Mesh(wg.steel, platMat));

    // Deep Royal-Blue / Emerald / Black Chronograph Dials (0.038m)
    const dialPalette = [0x1e3a8a, 0x065f46, 0x090d16];
    for (let wi = 0; wi < 3; wi++) {
      const dMat = new THREE.MeshStandardMaterial({
        color: dialPalette[wi],
        roughness: 0.12,
        metalness: 0.72,
        emissive: dialPalette[wi],
        emissiveIntensity: wi === 2 ? 0.12 : 0.38,
        envMapIntensity: 1.8
      });
      itemPivot.add(new THREE.Mesh(wg.dials[wi], dMat));
    }
  } else if (itemKind === 'diamond' || itemKind === 'emerald' || itemKind === 'ruby') {
    itemPivot.position.set(x, 1.06, z);
    const dg = getDiamondShowcaseGeos();

    const blackVelvetMat = new THREE.MeshStandardMaterial({
      color: 0x111217,
      roughness: 0.92,
      metalness: 0.04
    });
    const diamondMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.02,
      metalness: 0.18,
      emissive: 0xe0f2fe,
      emissiveIntensity: 1.45,
      envMapIntensity: 2.8
    });
    const emeraldMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      roughness: 0.04,
      metalness: 0.22,
      emissive: 0x10b981,
      emissiveIntensity: 0.95,
      envMapIntensity: 2.4
    });
    const rubyMat = new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      roughness: 0.04,
      metalness: 0.22,
      emissive: 0xe11d48,
      emissiveIntensity: 0.95,
      envMapIntensity: 2.4
    });

    itemPivot.add(new THREE.Mesh(dg.velvet, blackVelvetMat));
    itemPivot.add(new THREE.Mesh(dg.gold, goldMat));
    itemPivot.add(new THREE.Mesh(dg.plat, platMat));
    itemPivot.add(new THREE.Mesh(dg.diamond, diamondMat));
    itemPivot.add(new THREE.Mesh(dg.emerald, emeraldMat));
    itemPivot.add(new THREE.Mesh(dg.ruby, rubyMat));

    const glints = new THREE.Mesh(dg.glint, glintMat);
    glints.userData.noAO = true;
    itemPivot.add(glints);
  } else {
    // VIP Safe Case: Pink Diamond Decanter + Banded $100 Cash Bricks + Gold Bullion
    itemPivot.position.set(x, 1.32, z);
    const cashMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      roughness: 0.5,
      emissive: 0x15803d,
      emissiveIntensity: 0.35
    });
    for (let k = 0; k < 6; k++) {
      const brick = new THREE.Mesh(UNIT_BOX, cashMat);
      brick.scale.set(0.26, 0.09, 0.15);
      brick.position.set((k % 2 - 0.5) * 0.34, -0.15 + Math.floor(k / 2) * 0.095, 0.14);
      itemPivot.add(brick);
    }
    const bar = new THREE.Mesh(GOLD_BAR_GEO, goldMat);
    bar.scale.setScalar(0.78);
    bar.position.set(-0.42, -0.14, -0.06);
    bar.rotation.y = 0.25;
    itemPivot.add(bar);

    const pinkMat = new THREE.MeshStandardMaterial({
      color: 0xf9a8d4,
      roughness: 0.05,
      metalness: 0.35,
      emissive: 0xec4899,
      emissiveIntensity: 0.95
    });
    const decanter = new THREE.Mesh(OCTA_GEO, pinkMat);
    decanter.scale.set(0.22, 0.32, 0.22);
    decanter.position.set(0.18, 0.08, -0.08);
    itemPivot.add(decanter);
    ctx.rotatableLoot.push(itemPivot);
  }

  const caseObj = {
    x,
    y: 1.37,
    z,
    w,
    h: glassH,
    d,
    minX: x - w / 2 - 0.08,
    maxX: x + w / 2 + 0.08,
    minY: 0.88,
    maxY: 1.88,
    minZ: z - d / 2 - 0.08,
    maxZ: z + d / 2 + 0.08,
    loot,
    val: loot,
    stars: store.stars,
    smashed: false,
    broken: false,
    cooldown: 0,
    glassMesh,
    shardsGroup,
    itemMesh: itemPivot,
    store
  };
  store.cases.push(caseObj);
  return caseObj;
}

function buildChandelier(group, x, y, z, radius = 1.65) {
  const key = `chandelier_merged_${radius.toFixed(2)}`;
  let cached = _showcaseGeoCache.get(key);
  if (!cached) {
    const goldGeos = [];
    const crystalGeos = [];

    const rod = new THREE.CylinderGeometry(0.055, 0.055, 1.2, 10);
    rod.translate(0, 0.6, 0);
    goldGeos.push(rod);

    const canopyCup = new THREE.CylinderGeometry(0.28, 0.14, 0.14, 14);
    canopyCup.translate(0, 1.15, 0);
    goldGeos.push(canopyCup);

    for (let tier = 0; tier < 2; tier++) {
      const r = radius * (tier === 0 ? 1.0 : 0.62);
      const ty = -tier * 0.42;
      const ring = new THREE.TorusGeometry(r, 0.055, 10, 28);
      ring.rotateX(Math.PI / 2);
      ring.translate(0, ty, 0);
      goldGeos.push(ring);

      for (let s = 0; s < 4; s++) {
        const sa = (s / 4) * Math.PI * 2;
        const spoke = new THREE.BoxGeometry(0.03, 0.03, r);
        spoke.translate(0, ty + 0.12, r * 0.5);
        spoke.rotateY(sa);
        goldGeos.push(spoke);
      }

      const bulbs = tier === 0 ? 12 : 8;
      for (let i = 0; i < bulbs; i++) {
        const a = (i / bulbs) * Math.PI * 2;
        const crystal = new THREE.OctahedronGeometry(1, 0);
        crystal.scale(0.11, 0.24, 0.11);
        crystal.translate(Math.cos(a) * r, ty - 0.15, Math.sin(a) * r);
        crystalGeos.push(crystal);
      }
    }

    cached = {
      goldGeo: mergeBufferGeos(goldGeos),
      crystalGeo: mergeBufferGeos(crystalGeos),
      goldMat: new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        roughness: 0.18,
        metalness: 0.92,
        emissive: 0xb45309,
        emissiveIntensity: 0.35
      }),
      crystalMat: new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xfde68a,
        emissiveIntensity: 1.85,
        roughness: 0.08
      })
    };
    _showcaseGeoCache.set(key, cached);
  }

  const ch = new THREE.Group();
  ch.position.set(x, y, z);
  ch.add(new THREE.Mesh(cached.goldGeo, cached.goldMat), new THREE.Mesh(cached.crystalGeo, cached.crystalMat));
  group.add(ch);
  return ch;
}

// ----------------------------------------------------------------------------
// 1. 24/7 Supermarket — (3,3), (1,3), (4,2)
// ----------------------------------------------------------------------------
function buildSupermarket(ctx, bx, bz, idx) {
  const { cx, cz } = blockCenter(bx, bz);
  const sx = cx;
  const sz = cz + 35;
  const w = 22;
  const d = 17;
  const h = 5.4;

  const marketShell = buildWalkableShell(ctx, {
    sx,
    sz,
    w,
    d,
    h,
    doorW: 4.6,
    wallCol: 0xf5f5f4,
    trimCol: 0x065f46,
    floorCol: 0xfafaf9,
    mapCol: '#15803d',
    signTitle: '24/7 SUPERMARKET',
    signSub: 'FRESH GROCERIES • COLD DRINKS • OPEN 24 HOURS',
    signBg: '#065f46',
    signText: '#ffffff',
    signAccent: '#4ade80',
    signStyle: 'supermarket',
    lightCol: 0xfff7ed,
    lightIntensity: 2.9
  });
  const group = marketShell.userData.indoorGroup;

  // Back-wall Glowing Drink Cooler Wall (Sprunk, eCola, Chilled Water)
  const coolerZ = sz - d / 2 + 0.72;
  const coolerHousing = stdBox(12.4, 3.3, 0.9, 0x1e293b, { roughness: 0.45, metalness: 0.5 });
  coolerHousing.position.set(sx + 2.8, 1.91, coolerZ);
  group.add(coolerHousing);

  const coolerGlow = stdBox(11.8, 2.75, 0.16, 0xe0f2fe, {
    emissive: 0x38bdf8,
    emissiveIntensity: 1.25,
    roughness: 0.15
  });
  coolerGlow.position.set(sx + 2.8, 1.92, coolerZ + 0.42);
  group.add(coolerGlow);

  // Stocked Grocery Gondola Aisles (2 aisles + Instanced colorful grocery packages)
  const aislePositions = [sx + 0.2, sx + 5.6];
  for (let a = 0; a < aislePositions.length; a++) {
    const ax = aislePositions[a];
    const aCol = addWallCollider(ctx, ax, sz + 0.2, 1.15, 1.48, 8.2, 0x334155, {
      baseY: 0.26,
      roughness: 0.5,
      metalness: 0.35,
      indoor: true
    }, '#166534');
    if (aCol?.mesh) group.add(aCol.mesh);
  }

  // Instanced colorful grocery boxes on shelves (1 single draw call!)
  const prodMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.08 });
  const prodCount = 64;
  const prodInst = new THREE.InstancedMesh(UNIT_BOX, prodMat, prodCount);
  const pkgPalette = [0xef4444, 0x22c55e, 0x3b82f6, 0xfacc15, 0xf97316, 0xa855f7];
  let pIdx = 0;
  for (let a = 0; a < aislePositions.length; a++) {
    for (let side of [-0.46, 0.46]) {
      for (let row = 0; row < 2; row++) {
        for (let slot = 0; slot < 8; slot++) {
          if (pIdx >= prodCount) break;
          _dummy.position.set(
            aislePositions[a] + side,
            0.78 + row * 0.56,
            sz - 3.2 + slot * 0.92
          );
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.set(0.22, 0.34, 0.32);
          _dummy.updateMatrix();
          prodInst.setMatrixAt(pIdx, _dummy.matrix);
          _col.setHex(pkgPalette[(pIdx * 5 + row) % pkgPalette.length]);
          prodInst.setColorAt(pIdx, _col);
          pIdx++;
        }
      }
    }
  }
  prodInst.instanceMatrix.needsUpdate = true;
  if (prodInst.instanceColor) prodInst.instanceColor.needsUpdate = true;
  group.add(prodInst);

  // Twin-Barrel Glowing Slushie Machine & Coffee Station on Left Wall
  const slushCounter = stdBox(1.1, 0.95, 3.6, 0x475569, { roughness: 0.4, metalness: 0.3 });
  slushCounter.position.set(sx - w / 2 + 0.9, 0.73, sz + 2.8);
  group.add(slushCounter);

  const slushRed = new THREE.Mesh(CYL_12, new THREE.MeshStandardMaterial({
    color: 0xf43f5e,
    emissive: 0xe11d48,
    emissiveIntensity: 1.4,
    roughness: 0.15
  }));
  slushRed.scale.set(0.22, 0.52, 0.22);
  slushRed.position.set(sx - w / 2 + 0.9, 1.52, sz + 2.35);
  group.add(slushRed);

  const slushBlue = new THREE.Mesh(CYL_12, new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 1.4,
    roughness: 0.15
  }));
  slushBlue.scale.set(0.22, 0.52, 0.22);
  slushBlue.position.set(sx - w / 2 + 0.9, 1.52, sz + 2.95);
  group.add(slushBlue);

  // Checkout Counter & Clerk on Back-Left
  const counterX = sx - 6.2;
  const counterZ = sz - 2.6;
  buildCheckoutCounter(ctx, group, counterX, counterZ, 4.2, 1.1, 0x065f46, 0x4ade80);
  const clerk = createStoreClerk(ctx, counterX, counterZ - 1.15, 0, 0x16a34a, 0xf1d2b6, group);

  ctx.robStores.push({
    id: `247_${idx}`,
    name: '24/7 SUPERMARKET',
    jaName: '24/7 スーパーマーケット',
    kind: 'supermarket',
    x: counterX,
    z: counterZ + 1.5,
    clerkX: counterX,
    clerkZ: counterZ - 1.15,
    loot: 22000,
    stars: 2,
    robbing: false,
    prog: 0,
    robProg: 0,
    intimidation: 0,
    cooldown: 0,
    clerk
  });
}

// ----------------------------------------------------------------------------
// 2. RON Gas Station & Mini-Mart — (3,1), (0,4)
// ----------------------------------------------------------------------------
function buildGasStation(ctx, bx, bz, idx) {
  const { cx, cz } = blockCenter(bx, bz);

  // A. Walkable Mini-Mart behind at cz + 24
  const martX = cx;
  const martZ = cz + 24;
  const mw = 18.5;
  const md = 10.5;
  const mh = 5.0;

  const martGroup = buildWalkableShell(ctx, {
    sx: martX,
    sz: martZ,
    w: mw,
    d: md,
    h: mh,
    doorW: 4.2,
    wallCol: 0xe2e8f0,
    trimCol: 0x1d4ed8,
    floorCol: 0xe5e7eb,
    mapCol: '#1d4ed8',
    signTitle: 'RON MINI-MART',
    signSub: 'MOTOR OIL • SNACKS • COLD BEER • ATM',
    signBg: '#1e3a8a',
    signText: '#ffffff',
    signAccent: '#f97316',
    signStyle: 'modern',
    lightCol: 0xfff3d6,
    lightIntensity: 2.6
  });
  const martIndoor = martGroup.userData.indoorGroup;

  // Mini-mart cooler & motor oil shelf
  const cooler = stdBox(7.5, 2.6, 0.7, 0x0f172a, {
    emissive: 0x38bdf8,
    emissiveIntensity: 0.85,
    roughness: 0.25
  });
  cooler.position.set(martX + 3.4, 1.56, martZ - md / 2 + 0.65);
  martIndoor.add(cooler);

  const shelfCol = addWallCollider(ctx, martX + 3.4, martZ + 0.4, 1.0, 1.35, 4.6, 0x334155, {
    baseY: 0.26,
    roughness: 0.5,
    indoor: true
  }, '#1e40af');
  if (shelfCol?.mesh) martIndoor.add(shelfCol.mesh);

  const counterX = martX - 4.8;
  const counterZ = martZ - 1.2;
  buildCheckoutCounter(ctx, martIndoor, counterX, counterZ, 3.8, 1.05, 0x1e3a8a, 0xf97316);
  const clerk = createStoreClerk(ctx, counterX, counterZ - 1.1, 0, 0x2563eb, 0xe8be9e, martIndoor);

  ctx.robStores.push({
    id: `ron_gas_${idx}`,
    name: 'RON GAS & MART',
    jaName: 'RON ガソリン＆ミニマート',
    kind: 'gas',
    x: counterX,
    z: counterZ + 1.5,
    clerkX: counterX,
    clerkZ: counterZ - 1.1,
    loot: 26000,
    stars: 2,
    robbing: false,
    prog: 0,
    robProg: 0,
    intimidation: 0,
    cooldown: 0,
    clerk
  });

  // B. Forecourt Pad & Illuminated Canopy at cz + 38
  const canZ = cz + 38;
  const canW = 24;
  const canD = 11.4;
  const canH = 5.4;

  // Forecourt concrete apron
  const apron = stdBox(28, 0.08, 16.5, 0x475569, { roughness: 0.8, noShadow: true });
  apron.position.set(cx, 0.04, cz + 37.5);
  martGroup.add(apron);

  // Canopy deck (visual overhead structure so vehicles & players drive freely beneath)
  const canRoof = stdBox(canW, 0.92, canD, 0xf8fafc, { roughness: 0.35, metalness: 0.2 });
  canRoof.position.set(cx, canH + 0.46, canZ);
  martGroup.add(canRoof);

  // Glowing blue & flame-orange RON canopy stripe bands
  const stripeOrange = stdBox(canW + 0.16, 0.32, canD + 0.16, 0xf97316, {
    emissive: 0xf97316,
    emissiveIntensity: 1.25,
    roughness: 0.25
  });
  stripeOrange.position.set(cx, canH + 0.58, canZ);
  martGroup.add(stripeOrange);

  const canSignTex = makeSignTexture('RON // PETROLEUM', 'PUT RON IN YOUR TANK', '#1e3a8a', '#ffffff', '#f97316');
  const canSignMat = new THREE.MeshStandardMaterial({
    map: canSignTex,
    emissiveMap: canSignTex,
    emissive: 0xffffff,
    emissiveIntensity: 1.05,
    roughness: 0.3
  });
  const frontFascia = new THREE.Mesh(new THREE.BoxGeometry(14, 0.86, 0.16), canSignMat);
  frontFascia.position.set(cx, canH + 0.48, canZ + canD / 2 + 0.08);
  martGroup.add(frontFascia);

  // 4 Canopy Support Columns & Under-Canopy Bright White LED Panels
  for (const dx of [-9.8, 9.8]) {
    for (const dz of [-4.2, 4.2]) {
      addWallCollider(ctx, cx + dx, canZ + dz, 0.68, canH, 0.68, 0xcbd5e1, {
        roughness: 0.45,
        metalness: 0.35
      }, '#f97316');
    }
  }
  const underLedMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xf0f9ff,
    emissiveIntensity: 1.75
  });
  for (const dx of [-5.2, 0, 5.2]) {
    const led = new THREE.Mesh(UNIT_BOX, underLedMat);
    led.scale.set(2.6, 0.06, 6.8);
    led.position.set(cx + dx, canH - 0.02, canZ);
    martGroup.add(led);
  }
  registerInteriorLight(ctx, cx, canH - 0.5, canZ, 0xe0f2fe, 2.5, 22);

  // C. Roadside Illuminated Fuel Price Pylon Sign
  const signX = cx - 15.2;
  const signZ = cz + 44.2;
  addWallCollider(ctx, signX, signZ, 0.65, 6.8, 0.45, 0x1e293b, { roughness: 0.4, metalness: 0.6 }, '#f97316');
  const priceTex = makeSignTexture('RON 3.89', 'PLUS 4.19 • SUPREME 4.49', '#0f172a', '#fb923c', '#ef4444', 'neon');
  const priceBoard = new THREE.Mesh(
    new THREE.BoxGeometry(2.8, 2.6, 0.36),
    new THREE.MeshStandardMaterial({
      map: priceTex,
      emissiveMap: priceTex,
      emissive: 0xffffff,
      emissiveIntensity: 1.2
    })
  );
  priceBoard.position.set(signX, 5.4, signZ);
  martGroup.add(priceBoard);

  // D. 4 Shootable / Rammable Explosive Fuel Pumps (ctx.fuelPumps)
  const pumpCoords = [
    [cx - 5.2, canZ - 2.1],
    [cx + 5.2, canZ - 2.1],
    [cx - 5.2, canZ + 2.1],
    [cx + 5.2, canZ + 2.1]
  ];
  for (let p = 0; p < pumpCoords.length; p++) {
    const [px, pz] = pumpCoords[p];

    // Raised concrete island curb
    const island = stdBox(2.2, 0.18, 1.35, 0x94a3b8, { roughness: 0.75 });
    island.position.set(px, 0.09, pz);
    martGroup.add(island);

    const intactGroup = new THREE.Group();
    intactGroup.position.set(px, 0.18, pz);
    martGroup.add(intactGroup);

    const body = stdBox(1.08, 1.95, 0.62, 0xf8fafc, { roughness: 0.32, metalness: 0.25 });
    body.position.y = 0.975;
    intactGroup.add(body);

    const header = stdBox(1.18, 0.42, 0.68, 0x1d4ed8, {
      emissive: 0x1e40af,
      emissiveIntensity: 0.65,
      roughness: 0.28
    });
    header.position.y = 2.05;
    intactGroup.add(header);

    const lcd = stdBox(0.66, 0.28, 0.66, 0x0f172a, {
      emissive: 0xf97316,
      emissiveIntensity: 1.35
    });
    lcd.position.y = 1.42;
    intactGroup.add(lcd);

    // Hose & nozzle detail
    const hose = stdBox(0.08, 1.15, 0.12, 0x090d16, { roughness: 0.85 });
    hose.position.set(0.58, 0.95, 0);
    intactGroup.add(hose);

    // Charred twisted wreck (shown after detonation)
    const wreckGroup = new THREE.Group();
    wreckGroup.position.set(px, 0.18, pz);
    wreckGroup.visible = false;
    martGroup.add(wreckGroup);

    const stump = stdBox(0.92, 0.68, 0.55, 0x18181b, {
      roughness: 0.95,
      emissive: 0xea580c,
      emissiveIntensity: 0.65
    });
    stump.position.y = 0.34;
    stump.rotation.set(0.14, 0.2, -0.18);
    wreckGroup.add(stump);

    ctx.fuelPumps.push({
      id: `pump_${idx}_${p}`,
      x: px,
      y: 1.15,
      z: pz,
      minX: px - 0.72,
      maxX: px + 0.72,
      minY: 0.15,
      maxY: 2.38,
      minZ: pz - 0.55,
      maxZ: pz + 0.55,
      radius: 1.05,
      hp: 35,
      exploded: false,
      dead: false,
      cooldown: 0,
      chainDelay: 0,
      intactGroup,
      wreckGroup
    });
  }
}

// ----------------------------------------------------------------------------
// 3. 24H Retro Diner — (1,1), (4,3)
// ----------------------------------------------------------------------------
function buildRetroDiner(ctx, bx, bz, idx) {
  const { cx, cz } = blockCenter(bx, bz);
  const sx = cx;
  const sz = cz + 35.5;
  const w = 22;
  const d = 15.5;
  const h = 5.2;

  const checkerMat = new THREE.MeshStandardMaterial({
    map: getCheckerFloorTexture(),
    roughness: 0.24,
    metalness: 0.08,
    envMapIntensity: 1.25
  });

  const shellGroup = buildWalkableShell(ctx, {
    sx,
    sz,
    w,
    d,
    h,
    doorW: 4.4,
    wallCol: 0xe2e8f0,
    trimCol: 0x9d174d,
    floorMat: checkerMat,
    mapCol: '#ec4899',
    signTitle: 'STARLITE 24H DINER',
    signSub: 'BURGERS • MILKSHAKES • HOT COFFEE',
    signBg: '#3b0764',
    signText: '#fdf2f8',
    signAccent: '#f472b6',
    signStyle: 'neon',
    lightCol: 0xffe4e6,
    lightIntensity: 2.75
  });

  // Exterior chrome & neon pink roofline perimeter tubes (4 edges — never a solid room-blocking slab!)
  const neonMatOpts = { emissive: 0xec4899, emissiveIntensity: 1.65, noShadow: true };
  for (const zSide of [-1, 1]) {
    const ntZ = stdBox(w + 0.5, 0.16, 0.18, 0xf472b6, neonMatOpts);
    ntZ.position.set(sx, h + 0.06, sz + zSide * (d / 2 + 0.16));
    shellGroup.add(ntZ);
  }
  for (const xSide of [-1, 1]) {
    const ntX = stdBox(0.18, 0.16, d + 0.5, 0xf472b6, neonMatOpts);
    ntX.position.set(sx + xSide * (w / 2 + 0.16), h + 0.06, sz);
    shellGroup.add(ntX);
  }

  const group = shellGroup.userData.indoorGroup;

  // Red Leatherette Booths, Chrome Formica Tables & Barstools (merged into 3 draw calls!)
  const boothSeatsMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.38, metalness: 0.12 });
  const tableMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.18, metalness: 0.25 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.16, metalness: 0.9 });

  const redGeos = [];
  const tblGeos = [];
  const chrGeos = [];

  for (const side of [-1, 1]) {
    for (let b = 0; b < 2; b++) {
      const bxPos = sx + side * 8.2;
      const bzPos = sz + 1.2 + b * 3.8;

      const tbl = new THREE.BoxGeometry(1.8, 0.08, 1.1);
      tbl.translate(bxPos, 0.98, bzPos);
      tblGeos.push(tbl);

      const ped = new THREE.CylinderGeometry(0.1, 0.1, 0.72, 10);
      ped.translate(bxPos, 0.62, bzPos);
      chrGeos.push(ped);

      for (const sOff of [-1.05, 1.05]) {
        const seat = new THREE.BoxGeometry(1.85, 0.52, 0.58);
        seat.translate(bxPos, 0.52, bzPos + sOff);
        redGeos.push(seat);

        const back = new THREE.BoxGeometry(1.85, 0.95, 0.2);
        back.translate(bxPos, 0.74, bzPos + sOff * 1.24);
        redGeos.push(back);
      }
    }
  }

  // Glowing Vintage Jukebox in Back-Right Corner
  const jukeX = sx + 8.6;
  const jukeZ = sz - d / 2 + 1.2;
  const jukeCol = addWallCollider(ctx, jukeX, jukeZ, 1.25, 1.85, 0.85, 0x78350f, {
    baseY: 0.26,
    roughness: 0.35,
    metalness: 0.3,
    indoor: true
  }, '#db2777');
  if (jukeCol?.mesh) group.add(jukeCol.mesh);
  const jukeGlow = stdBox(1.05, 1.45, 0.18, 0xfbbf24, {
    emissive: 0xf43f5e,
    emissiveIntensity: 1.55
  });
  jukeGlow.position.set(jukeX, 1.25, jukeZ + 0.42);
  group.add(jukeGlow);

  // Chrome Diner Counter, Red Barstools & Clerk
  const counterX = sx - 1.2;
  const counterZ = sz - 3.2;
  buildCheckoutCounter(ctx, group, counterX, counterZ, 8.6, 1.15, 0xbe123c, 0x38bdf8);

  for (let s = 0; s < 6; s++) {
    const stX = counterX - 3.3 + s * 1.32;
    const stZ = counterZ + 1.18;
    const pole = new THREE.CylinderGeometry(0.06, 0.06, 0.65, 10);
    pole.translate(stX, 0.58, stZ);
    chrGeos.push(pole);

    const cushion = new THREE.CylinderGeometry(0.26, 0.26, 0.1, 16);
    cushion.translate(stX, 0.92, stZ);
    redGeos.push(cushion);
  }

  group.add(
    new THREE.Mesh(mergeBufferGeos(redGeos), boothSeatsMat),
    new THREE.Mesh(mergeBufferGeos(tblGeos), tableMat),
    new THREE.Mesh(mergeBufferGeos(chrGeos), chromeMat)
  );

  const clerk = createStoreClerk(ctx, counterX + 1.2, counterZ - 1.15, 0, 0xf43f5e, 0xf1d2b6, group);

  ctx.robStores.push({
    id: `diner_${idx}`,
    name: '24H RETRO DINER',
    jaName: '24H レトロダイナー',
    kind: 'diner',
    x: counterX + 1.2,
    z: counterZ + 1.55,
    clerkX: counterX + 1.2,
    clerkZ: counterZ - 1.15,
    loot: 24000,
    stars: 2,
    robbing: false,
    prog: 0,
    robProg: 0,
    intimidation: 0,
    cooldown: 0,
    clerk
  });
}

// ----------------------------------------------------------------------------
// 4. Luxury Pawn & Watch — (2,1), (4,1) ($18,000 x 3 = $54,000 + Armed Guard)
// ----------------------------------------------------------------------------
function buildPawnShop(ctx, bx, bz, idx) {
  const { cx, cz } = blockCenter(bx, bz);
  const sx = cx;
  const sz = cz + 35;
  const w = 20;
  const d = 16;
  const h = 5.4;

  // Polished reflective herringbone walnut parquet floor
  const walnutFloor = new THREE.MeshStandardMaterial({
    color: 0xd4b294,
    map: getHerringboneWoodTexture(),
    roughness: 0.15,
    metalness: 0.10,
    envMapIntensity: 1.72
  });

  const pawnShell = buildWalkableShell(ctx, {
    sx,
    sz,
    w,
    d,
    h,
    doorW: 4.2,
    wallCol: 0x292524,
    trimCol: 0x78350f,
    floorMat: walnutFloor,
    mapCol: '#ca8a04',
    signTitle: 'CROWN PAWN & WATCH',
    signSub: 'SWISS CHRONOGRAPHS • GOLD • RARE ANTIQUES',
    signBg: '#14532d',
    signText: '#fef08a',
    signAccent: '#eab308',
    signStyle: 'classical',
    lightCol: 0xfde68a,
    lightIntensity: 3.1
  });
  const group = pawnShell.userData.indoorGroup;

  // Merged Boutique Architecture: Coffered Cream Ceiling, Mahogany Boiserie Panels,
  // Brushed-Brass Moldings & Trophy Curios, Crimson Velvet Drapes/Benches, and Warm Wall Coves!
  let pawnArch = _showcaseGeoCache.get('pawn_boutique_arch_v3');
  if (!pawnArch) {
    const ceilGeos = [];
    const woodGeos = [];
    const brassGeos = [];
    const velvetGeos = [];
    const coveGeos = [];

    // 1. Coffered cream ceiling + timber beams + warm perimeter LED wall coves
    const deck = new THREE.BoxGeometry(w - 0.5, 0.08, d - 0.5);
    deck.translate(0, h - 0.28, 0);
    ceilGeos.push(deck);

    for (const zr of [-5.2, 0, 5.2]) {
      const beam = new THREE.BoxGeometry(w - 0.6, 0.24, 0.42);
      beam.translate(0, h - 0.40, zr);
      woodGeos.push(beam);
      const bTrim = new THREE.BoxGeometry(w - 0.58, 0.04, 0.46);
      bTrim.translate(0, h - 0.53, zr);
      brassGeos.push(bTrim);
    }
    for (const xr of [-6.2, 6.2]) {
      const beam = new THREE.BoxGeometry(0.42, 0.24, d - 0.6);
      beam.translate(xr, h - 0.40, 0);
      woodGeos.push(beam);
    }

    // Perimeter upper warm indirect wall-cove light strips (Back, Left, Right)
    const coveBack = new THREE.BoxGeometry(w - 1.2, 0.08, 0.14);
    coveBack.translate(0, h - 0.62, -d / 2 + 0.34);
    coveGeos.push(coveBack);
    const valanceBack = new THREE.BoxGeometry(w - 1.0, 0.22, 0.22);
    valanceBack.translate(0, h - 0.72, -d / 2 + 0.38);
    woodGeos.push(valanceBack);

    for (const side of [-1, 1]) {
      const coveSide = new THREE.BoxGeometry(0.14, 0.08, d - 1.2);
      coveSide.translate(side * (w / 2 - 0.34), h - 0.62, 0);
      coveGeos.push(coveSide);
      const valSide = new THREE.BoxGeometry(0.22, 0.22, d - 1.0);
      valSide.translate(side * (w / 2 - 0.38), h - 0.72, 0);
      woodGeos.push(valSide);
    }

    // 2. Crimson velvet showroom carpet + double brass inlay border
    const rugOuter = new THREE.BoxGeometry(8.2, 0.014, 10.4);
    rugOuter.translate(0, 0.267, 0.8);
    brassGeos.push(rugOuter);
    const rugMain = new THREE.BoxGeometry(7.7, 0.022, 9.9);
    rugMain.translate(0, 0.273, 0.8);
    velvetGeos.push(rugMain);

    // 3. Full-height Mahogany Boiserie Pilasters & Wainscoting along Back & Side walls
    const wsBack = new THREE.BoxGeometry(w - 0.8, 1.18, 0.14);
    wsBack.translate(0, 0.85, -d / 2 + 0.28);
    woodGeos.push(wsBack);
    const brBack = new THREE.BoxGeometry(w - 0.76, 0.08, 0.18);
    brBack.translate(0, 1.45, -d / 2 + 0.30);
    brassGeos.push(brBack);

    for (const pxOff of [-9.1, -3.9, 3.9, 9.1]) {
      const pil = new THREE.BoxGeometry(0.42, h - 1.1, 0.22);
      pil.translate(pxOff, 0.26 + (h - 1.1) / 2, -d / 2 + 0.32);
      woodGeos.push(pil);
      const cap = new THREE.BoxGeometry(0.52, 0.12, 0.26);
      cap.translate(pxOff, h - 0.88, -d / 2 + 0.34);
      brassGeos.push(cap);
    }

    // Gold bezel frames + halo strips for 2 Back-Wall Brand Panels (x = -6.5, +6.5)
    for (const bxOff of [-6.5, 6.5]) {
      const pFrame = new THREE.BoxGeometry(3.25, 2.25, 0.12);
      pFrame.translate(bxOff, 2.78, -d / 2 + 0.31);
      brassGeos.push(pFrame);
      const pHalo = new THREE.BoxGeometry(3.42, 2.42, 0.04);
      pHalo.translate(bxOff, 2.78, -d / 2 + 0.26);
      coveGeos.push(pHalo);
    }

    // Side walls: wainscoting, pilasters, 2 backlit velvet horology curio alcoves + 1 brand frame + tufted velvet bench
    for (const side of [-1, 1]) {
      const wx = side * (w / 2 - 0.28);
      const wsSide = new THREE.BoxGeometry(0.14, 1.18, d - 0.8);
      wsSide.translate(wx, 0.85, 0);
      woodGeos.push(wsSide);
      const brSide = new THREE.BoxGeometry(0.18, 0.08, d - 0.76);
      brSide.translate(side * (w / 2 - 0.30), 1.45, 0);
      brassGeos.push(brSide);

      for (const pzOff of [-6.8, -2.2, 2.4, 6.8]) {
        const pil = new THREE.BoxGeometry(0.22, h - 1.1, 0.40);
        pil.translate(side * (w / 2 - 0.32), 0.26 + (h - 1.1) / 2, pzOff);
        woodGeos.push(pil);
      }

      // Center side-wall framed brand panel bezel (z = 0.1)
      const sFrame = new THREE.BoxGeometry(0.12, 2.15, 3.1);
      sFrame.translate(side * (w / 2 - 0.31), 2.75, 0.1);
      brassGeos.push(sFrame);
      const sHalo = new THREE.BoxGeometry(0.04, 2.32, 3.28);
      sHalo.translate(side * (w / 2 - 0.26), 2.75, 0.1);
      coveGeos.push(sHalo);

      // Flanking velvet curio shadowboxes with gold bullion/horology sculptures (z = -4.5, +4.6)
      for (const nzOff of [-4.5, 4.6]) {
        const boxFrame = new THREE.BoxGeometry(0.18, 1.42, 2.15);
        boxFrame.translate(side * (w / 2 - 0.33), 2.55, nzOff);
        brassGeos.push(boxFrame);

        const vBack = new THREE.BoxGeometry(0.08, 1.24, 1.96);
        vBack.translate(side * (w / 2 - 0.29), 2.55, nzOff);
        velvetGeos.push(vBack);

        const topStrip = new THREE.BoxGeometry(0.12, 0.06, 1.90);
        topStrip.translate(side * (w / 2 - 0.36), 3.14, nzOff);
        coveGeos.push(topStrip);

        // Miniature gilded horology dial & bullion display inside alcove
        const stand = new THREE.CylinderGeometry(0.18, 0.22, 0.06, 12);
        stand.translate(side * (w / 2 - 0.38), 2.02, nzOff);
        brassGeos.push(stand);
        const clockRing = new THREE.TorusGeometry(0.24, 0.035, 8, 18);
        clockRing.rotateY(Math.PI / 2);
        clockRing.translate(side * (w / 2 - 0.38), 2.48, nzOff);
        brassGeos.push(clockRing);
      }

      // Tufted crimson-velvet VIP appraisal bench against side wall (z = 0.1)
      const benchX = side * (w / 2 - 0.95);
      const benchBase = new THREE.BoxGeometry(0.68, 0.14, 2.35);
      benchBase.translate(benchX, 0.36, 0.1);
      brassGeos.push(benchBase);
      const benchCush = new THREE.BoxGeometry(0.64, 0.22, 2.28);
      benchCush.translate(benchX, 0.54, 0.1);
      velvetGeos.push(benchCush);
    }

    pawnArch = {
      ceilGeo: mergeBufferGeos(ceilGeos),
      woodGeo: mergeBufferGeos(woodGeos),
      brassGeo: mergeBufferGeos(brassGeos),
      velvetGeo: mergeBufferGeos(velvetGeos),
      coveGeo: mergeBufferGeos(coveGeos),
      ceilMat: new THREE.MeshStandardMaterial({ color: 0xf7efe0, emissive: 0xfde68a, emissiveIntensity: 0.24, roughness: 0.42 }),
      woodMat: new THREE.MeshStandardMaterial({ color: 0x3f1a09, roughness: 0.28, metalness: 0.16 }),
      brassMat: new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.18, metalness: 0.90, emissive: 0x92400e, emissiveIntensity: 0.18 }),
      velvetMat: new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.86, metalness: 0.05 }),
      coveMat: new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfbbf24, emissiveIntensity: 1.55, roughness: 0.15 })
    };
    _showcaseGeoCache.set('pawn_boutique_arch_v3', pawnArch);
  }

  for (const [geo, mat] of [
    [pawnArch.ceilGeo, pawnArch.ceilMat],
    [pawnArch.woodGeo, pawnArch.woodMat],
    [pawnArch.brassGeo, pawnArch.brassMat],
    [pawnArch.velvetGeo, pawnArch.velvetMat],
    [pawnArch.coveGeo, pawnArch.coveMat]
  ]) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(sx, 0, sz);
    group.add(m);
  }

  // Backlit Luxury Swiss Watch Brand Panels on Back & Side Walls
  const chronoTex = getLuxuryBrandPanelTexture('watch_chrono');
  const heritageTex = getLuxuryBrandPanelTexture('watch_heritage');
  const chronoMat = new THREE.MeshStandardMaterial({
    map: chronoTex,
    emissiveMap: chronoTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.82,
    roughness: 0.2
  });
  const heritageMat = new THREE.MeshStandardMaterial({
    map: heritageTex,
    emissiveMap: heritageTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.82,
    roughness: 0.2
  });

  const backArtL = new THREE.Mesh(new THREE.PlaneGeometry(2.98, 2.02), chronoMat);
  backArtL.position.set(sx - 6.5, 2.78, sz - d / 2 + 0.38);
  group.add(backArtL);

  const backArtR = new THREE.Mesh(new THREE.PlaneGeometry(2.98, 2.02), heritageMat);
  backArtR.position.set(sx + 6.5, 2.78, sz - d / 2 + 0.38);
  group.add(backArtR);

  const sideArtL = new THREE.Mesh(new THREE.PlaneGeometry(2.86, 1.92), heritageMat);
  sideArtL.rotation.y = Math.PI / 2;
  sideArtL.position.set(sx - w / 2 + 0.38, 2.75, sz + 0.1);
  group.add(sideArtL);

  const sideArtR = new THREE.Mesh(new THREE.PlaneGeometry(2.86, 1.92), chronoMat);
  sideArtR.rotation.y = -Math.PI / 2;
  sideArtR.position.set(sx + w / 2 - 0.38, 2.75, sz + 0.1);
  group.add(sideArtR);

  // Warm crystal chandelier & backlit center crest
  buildChandelier(group, sx, h - 1.25, sz + 0.6, 1.38);
  const pawnCrestTex = makeSignTexture('CROWN HOROLOGY', 'CERTIFIED SWISS TIMEPIECES & GOLD BULLION', '#14532d', '#fef08a', '#f59e0b', 'classical');
  const pawnCrest = new THREE.Mesh(
    new THREE.BoxGeometry(6.8, 1.12, 0.12),
    new THREE.MeshStandardMaterial({ map: pawnCrestTex, emissiveMap: pawnCrestTex, emissive: 0xffffff, emissiveIntensity: 0.80, roughness: 0.22 })
  );
  pawnCrest.position.set(sx, 3.35, sz - d / 2 + 0.36);
  group.add(pawnCrest);

  // 4 Potted Boutique Palms + Brass & Crimson Velvet Rope Stanchions
  buildPottedPalm(group, sx - 8.5, 0.26, sz - d / 2 + 1.35, 0.92, 0xd97706);
  buildPottedPalm(group, sx + 8.5, 0.26, sz - d / 2 + 1.35, 0.92, 0xd97706);
  buildPottedPalm(group, sx - 8.5, 0.26, sz + d / 2 - 1.45, 0.90, 0xd97706);
  buildPottedPalm(group, sx + 8.5, 0.26, sz + d / 2 - 1.45, 0.90, 0xd97706);
  buildVelvetStanchionRun(group, sx - 7.4, sz - d / 2 + 2.25, sx - 3.8, sz - d / 2 + 2.25, 3, 0.26, 0x991b1b);
  buildVelvetStanchionRun(group, sx + 3.8, sz - d / 2 + 2.25, sx + 7.4, sz - d / 2 + 2.25, 3, 0.26, 0x991b1b);

  const store = {
    id: `pawn_${idx}`,
    name: 'LUXURY PAWN & WATCH',
    jaName: '高級質屋＆時計ブティック',
    kind: 'pawn',
    x: sx,
    z: sz,
    stars: 2,
    cases: [],
    guards: []
  };

  // 3 Velvet Glass Display Cases with Open Mahogany Presentation Boxes & Swiss Chronographs ($18,000 x 3 = $54,000)
  buildSmashableDisplayCase(ctx, group, store, sx - 4.4, sz + 0.8, {
    loot: 18000,
    itemKind: 'watch',
    pedCol: 0x3b1909,
    trimCol: 0xfbbf24,
    cushionCol: 0x991b1b
  });
  buildSmashableDisplayCase(ctx, group, store, sx, sz - 0.8, {
    loot: 18000,
    itemKind: 'watch',
    pedCol: 0x3b1909,
    trimCol: 0xfbbf24,
    cushionCol: 0x14532d
  });
  buildSmashableDisplayCase(ctx, group, store, sx + 4.4, sz + 0.8, {
    loot: 18000,
    itemKind: 'watch',
    pedCol: 0x3b1909,
    trimCol: 0xfbbf24,
    cushionCol: 0x991b1b
  });

  // Back appraisal counter + Armed Shopkeeper Guard
  buildCheckoutCounter(ctx, group, sx, sz - d / 2 + 2.1, 6.2, 1.0, 0x451a03, 0xfacc15);
  const guard = spawnFootEnemy(ctx, 'guard', sx + 2.8, sz - d / 2 + 3.2);
  if (guard) {
    guard.aggro = false;
    guard.hostile = false;
    guard.isIndoorGuard = true;
    store.guards.push(guard);
  }

  ctx.caseStores.push(store);
}

// ----------------------------------------------------------------------------
// 5. Vangelico Fine Jewelry — (2,3), (3,2) ($22,000 x 4 = $88,000 + 2 Guards)
// ----------------------------------------------------------------------------
function buildVangelicoJewelry(ctx, bx, bz, idx) {
  const { cx, cz } = blockCenter(bx, bz);
  const sx = cx;
  const sz = cz + 34.5;
  const w = 24;
  const d = 18;
  const h = 6.2;

  // Mirror-polished Calacatta marble showroom floor with refined boutique reflections
  const marbleFloor = getMarbleMaterial(ctx, 6, 5, 0xfefcf7, 0.10);
  marbleFloor.metalness = 0.12;
  marbleFloor.envMapIntensity = 1.90;

  const vangShell = buildWalkableShell(ctx, {
    sx,
    sz,
    w,
    d,
    h,
    doorW: 4.8,
    wallCol: 0xf5f0e6,
    trimCol: 0xb45309,
    floorMat: marbleFloor,
    mapCol: '#06b6d4',
    signTitle: 'VANGELICO // FINE JEWELRY',
    signSub: 'HAUTE JOAILLERIE • CERTIFIED DIAMONDS • LOS SANTOS',
    signBg: '#090d16',
    signText: '#fef3c7',
    signAccent: '#22d3ee',
    signStyle: 'classical',
    lightCol: 0xfffbeb,
    lightIntensity: 3.8
  });
  const group = vangShell.userData.indoorGroup;

  // Merged Haute-Joaillerie Showroom Architecture: Coffered Ceiling, Full-Width Walnut & Velvet Feature Walls,
  // Indirect Wall Coves, Illuminated Shadowboxes with Gilded Necklace Sculptures, and VIP Velvet Lounges!
  let cofferGeos = _showcaseGeoCache.get('vangelico_boutique_arch_v3');
  if (!cofferGeos) {
    const creamGeos = [];
    const goldGeos = [];
    const coveGeos = [];
    const walnutGeos = [];
    const velvetGeos = [];
    const cyanGlowGeos = [];

    // 1. Coffered Cream-and-Gold Ceiling + Warm Cove Lighting
    const deck = new THREE.BoxGeometry(w - 0.4, 0.08, d - 0.4);
    deck.translate(0, h - 0.28, 0);
    creamGeos.push(deck);

    const zRibs = [-d / 2 + 0.55, -2.6, 2.6, d / 2 - 0.55];
    for (const zr of zRibs) {
      const rib = new THREE.BoxGeometry(w - 0.5, 0.34, 0.58);
      rib.translate(0, h - 0.46, zr);
      creamGeos.push(rib);
      const gStrip = new THREE.BoxGeometry(w - 0.48, 0.05, 0.64);
      gStrip.translate(0, h - 0.64, zr);
      goldGeos.push(gStrip);
    }
    const xRibs = [-w / 2 + 0.55, -3.8, 3.8, w / 2 - 0.55];
    for (const xr of xRibs) {
      const rib = new THREE.BoxGeometry(0.58, 0.34, d - 0.5);
      rib.translate(xr, h - 0.46, 0);
      creamGeos.push(rib);
      const gStrip = new THREE.BoxGeometry(0.64, 0.05, d - 0.48);
      gStrip.translate(xr, h - 0.64, 0);
      goldGeos.push(gStrip);
    }

    for (const cxOff of [-7.6, 0, 7.6]) {
      for (const czOff of [-5.5, 0, 5.5]) {
        const bayW = Math.abs(cxOff) > 1 ? 6.4 : 6.6;
        const bayD = Math.abs(czOff) > 1 ? 4.6 : 4.2;
        for (const s of [-1, 1]) {
          const cBarX = new THREE.BoxGeometry(bayW, 0.05, 0.12);
          cBarX.translate(cxOff, h - 0.36, czOff + s * (bayD * 0.5));
          coveGeos.push(cBarX);
          const cBarZ = new THREE.BoxGeometry(0.12, 0.05, bayD);
          cBarZ.translate(cxOff + s * (bayW * 0.5), h - 0.36, czOff);
          coveGeos.push(cBarZ);
        }
      }
    }
    for (const chX of [-3.6, 3.6]) {
      const ros = new THREE.CylinderGeometry(0.62, 0.72, 0.08, 20);
      ros.translate(chX, h - 0.66, 0.4);
      goldGeos.push(ros);
    }

    // 2. Royal Navy Showroom Carpet + Double Brushed-Gold Floor Inlay Borders
    const outerFloorRing = new THREE.BoxGeometry(17.8, 0.012, 13.4);
    outerFloorRing.translate(0, 0.265, 0.2);
    goldGeos.push(outerFloorRing);
    const innerMarbleMask = new THREE.BoxGeometry(17.3, 0.013, 12.9);
    innerMarbleMask.translate(0, 0.266, 0.2);
    creamGeos.push(innerMarbleMask);

    const goldInlay = new THREE.BoxGeometry(14.6, 0.016, 10.4);
    goldInlay.translate(0, 0.269, 0.2);
    goldGeos.push(goldInlay);
    const navyCarpet = new THREE.BoxGeometry(14.1, 0.022, 9.9);
    navyCarpet.translate(0, 0.275, 0.2);
    velvetGeos.push(navyCarpet);

    // 3. Full-Width Back Wall Walnut Cladding, Velvet Flanks, Indirect Wall Coves & Brand Panel Frames!
    const backWalnut = new THREE.BoxGeometry(w - 0.8, 4.75, 0.18);
    backWalnut.translate(0, 2.64, -d / 2 + 0.30);
    walnutGeos.push(backWalnut);

    const backCoveTop = new THREE.BoxGeometry(w - 1.0, 0.09, 0.16);
    backCoveTop.translate(0, 5.10, -d / 2 + 0.34);
    coveGeos.push(backCoveTop);

    const backChairRail = new THREE.BoxGeometry(w - 0.76, 0.08, 0.22);
    backChairRail.translate(0, 1.32, -d / 2 + 0.34);
    goldGeos.push(backChairRail);

    // Back-wall Left & Right Luxury Brand Panel Gold Frames & Cyan Backlight Halos (x = -8.1, +8.1)
    for (const bxOff of [-8.1, 8.1]) {
      const pVelvet = new THREE.BoxGeometry(4.4, 3.2, 0.06);
      pVelvet.translate(bxOff, 3.05, -d / 2 + 0.40);
      velvetGeos.push(pVelvet);

      const pFrame = new THREE.BoxGeometry(3.65, 2.55, 0.14);
      pFrame.translate(bxOff, 3.02, -d / 2 + 0.45);
      goldGeos.push(pFrame);

      const pHalo = new THREE.BoxGeometry(3.84, 2.74, 0.04);
      pHalo.translate(bxOff, 3.02, -d / 2 + 0.42);
      cyanGlowGeos.push(pHalo);
    }

    // 4. Left & Right Side Walls: Full Walnut Cladding, Indirect Wall Coves,
    // 2 Luxury Brand Panel Frames + 3 Sculpted Necklace Shadowboxes + VIP Velvet Seating!
    for (const side of [-1, 1]) {
      const sideWalnut = new THREE.BoxGeometry(0.18, 4.75, d - 1.0);
      sideWalnut.translate(side * (w / 2 - 0.30), 2.64, 0);
      walnutGeos.push(sideWalnut);

      const sideCove = new THREE.BoxGeometry(0.16, 0.09, d - 1.2);
      sideCove.translate(side * (w / 2 - 0.34), 5.10, 0);
      coveGeos.push(sideCove);

      const sideRail = new THREE.BoxGeometry(0.22, 0.08, d - 0.96);
      sideRail.translate(side * (w / 2 - 0.34), 1.32, 0);
      goldGeos.push(sideRail);

      // 3 Illuminated Jewelry Wall Shadowboxes (z = -5.6, 0, +5.6) with sculpted gold busts inside
      for (const nzPos of [-5.6, 0, 5.6]) {
        const frame = new THREE.BoxGeometry(0.18, 1.52, 2.15);
        frame.translate(side * (w / 2 - 0.40), 2.55, nzPos);
        goldGeos.push(frame);

        const backLit = new THREE.BoxGeometry(0.06, 1.32, 1.94);
        backLit.translate(side * (w / 2 - 0.36), 2.55, nzPos);
        cyanGlowGeos.push(backLit);

        const vMatPad = new THREE.BoxGeometry(0.05, 0.96, 1.42);
        vMatPad.translate(side * (w / 2 - 0.39), 2.48, nzPos);
        velvetGeos.push(vMatPad);

        const bustCollar = new THREE.TorusGeometry(0.22, 0.028, 8, 18);
        bustCollar.rotateY(Math.PI / 2);
        bustCollar.translate(side * (w / 2 - 0.43), 2.52, nzPos);
        goldGeos.push(bustCollar);
      }

      // 2 Side-Wall Framed Brand Panels in the bays between shadowboxes (z = -2.8, +2.8)
      for (const bzPos of [-2.8, 2.8]) {
        const bFrame = new THREE.BoxGeometry(0.12, 1.95, 2.55);
        bFrame.translate(side * (w / 2 - 0.40), 2.75, bzPos);
        goldGeos.push(bFrame);
        const bHalo = new THREE.BoxGeometry(0.04, 2.12, 2.72);
        bHalo.translate(side * (w / 2 - 0.36), 2.75, bzPos);
        coveGeos.push(bHalo);
      }

      // Tufted Royal-Navy Velvet VIP Fitting Ottoman Bench along side wall (z = 0)
      const benchX = side * (w / 2 - 1.05);
      const bPlinth = new THREE.BoxGeometry(0.72, 0.14, 2.6);
      bPlinth.translate(benchX, 0.36, 0);
      goldGeos.push(bPlinth);
      const bSeat = new THREE.BoxGeometry(0.68, 0.24, 2.52);
      bSeat.translate(benchX, 0.55, 0);
      velvetGeos.push(bSeat);
    }

    cofferGeos = {
      cream: mergeBufferGeos(creamGeos),
      gold: mergeBufferGeos(goldGeos),
      cove: mergeBufferGeos(coveGeos),
      walnut: mergeBufferGeos(walnutGeos),
      velvet: mergeBufferGeos(velvetGeos),
      cyanGlow: mergeBufferGeos(cyanGlowGeos),
      creamMat: new THREE.MeshStandardMaterial({ color: 0xfdf8ec, emissive: 0xfff3d1, emissiveIntensity: 0.34, roughness: 0.36 }),
      goldMat: new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.16, metalness: 0.92, emissive: 0x92400e, emissiveIntensity: 0.22 }),
      coveMat: new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfde68a, emissiveIntensity: 1.55, roughness: 0.15 }),
      walnutMat: new THREE.MeshStandardMaterial({ color: 0x26140d, roughness: 0.28, metalness: 0.16 }),
      velvetMat: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.86, metalness: 0.06 }),
      cyanMat: new THREE.MeshStandardMaterial({ color: 0xe0f2fe, emissive: 0x38bdf8, emissiveIntensity: 1.05, roughness: 0.12 })
    };
    _showcaseGeoCache.set('vangelico_boutique_arch_v3', cofferGeos);
  }

  for (const [geo, mat] of [
    [cofferGeos.cream, cofferGeos.creamMat],
    [cofferGeos.gold, cofferGeos.goldMat],
    [cofferGeos.cove, cofferGeos.coveMat],
    [cofferGeos.walnut, cofferGeos.walnutMat],
    [cofferGeos.velvet, cofferGeos.velvetMat],
    [cofferGeos.cyanGlow, cofferGeos.cyanMat]
  ]) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(sx, 0, sz);
    group.add(m);
  }

  // Backlit Haute-Joaillerie Brand Display Panels (Back Wall Flanks & Side Walls)
  const neckTex = getLuxuryBrandPanelTexture('jewelry_necklace');
  const ringTex = getLuxuryBrandPanelTexture('jewelry_ring');
  const neckMat = new THREE.MeshStandardMaterial({
    map: neckTex,
    emissiveMap: neckTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.88,
    roughness: 0.18
  });
  const ringMat = new THREE.MeshStandardMaterial({
    map: ringTex,
    emissiveMap: ringTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.88,
    roughness: 0.18
  });

  const vBackL = new THREE.Mesh(new THREE.PlaneGeometry(3.38, 2.30), neckMat);
  vBackL.position.set(sx - 8.1, 3.02, sz - d / 2 + 0.53);
  group.add(vBackL);

  const vBackR = new THREE.Mesh(new THREE.PlaneGeometry(3.38, 2.30), ringMat);
  vBackR.position.set(sx + 8.1, 3.02, sz - d / 2 + 0.53);
  group.add(vBackR);

  for (const side of [-1, 1]) {
    const p1 = new THREE.Mesh(new THREE.PlaneGeometry(2.32, 1.74), side < 0 ? ringMat : neckMat);
    p1.rotation.y = -side * (Math.PI / 2);
    p1.position.set(sx + side * (w / 2 - 0.47), 2.75, sz - 2.8);
    group.add(p1);

    const p2 = new THREE.Mesh(new THREE.PlaneGeometry(2.32, 1.74), side < 0 ? neckMat : ringMat);
    p2.rotation.y = -side * (Math.PI / 2);
    p2.position.set(sx + side * (w / 2 - 0.47), 2.75, sz + 2.8);
    group.add(p2);

    // Classical Fluted Marble Pillars flanking showroom (merged 2-draw-call pillars!)
    buildClassicalMarblePillar(group, ctx, sx + side * 9.8, sz + 4.4, 0.26, h - 0.90, 0.36);
    buildClassicalMarblePillar(group, ctx, sx + side * 9.8, sz - 4.4, 0.26, h - 0.90, 0.36);
  }

  const vangCrestTex = makeSignTexture('VANGELICO', 'ROCKFORD HILLS • DIAMONDS & HAUTE HORLOGERIE', '#090d16', '#fde68a', '#22d3ee', 'classical');
  const vangCrest = new THREE.Mesh(
    new THREE.BoxGeometry(8.4, 1.38, 0.14),
    new THREE.MeshStandardMaterial({ map: vangCrestTex, emissiveMap: vangCrestTex, emissive: 0xffffff, emissiveIntensity: 0.94, roughness: 0.2 })
  );
  vangCrest.position.set(sx, 3.72, sz - d / 2 + 0.44);
  group.add(vangCrest);

  // Potted Luxury Palms & Velvet VIP Rope Stanchions
  buildPottedPalm(group, sx - 10.5, 0.26, sz - d / 2 + 1.45, 1.0, 0xf8fafc);
  buildPottedPalm(group, sx + 10.5, 0.26, sz - d / 2 + 1.45, 1.0, 0xf8fafc);
  buildPottedPalm(group, sx - 10.5, 0.26, sz + d / 2 - 1.55, 0.96, 0xf8fafc);
  buildPottedPalm(group, sx + 10.5, 0.26, sz + d / 2 - 1.55, 0.96, 0xf8fafc);
  buildVelvetStanchionRun(group, sx - 8.6, sz - d / 2 + 2.3, sx - 4.0, sz - d / 2 + 2.3, 3, 0.26, 0x1e3a8a);
  buildVelvetStanchionRun(group, sx + 4.0, sz - d / 2 + 2.3, sx + 8.6, sz - d / 2 + 2.3, 3, 0.26, 0x1e3a8a);

  // Twin Warm Golden Crystal Chandeliers in showroom
  buildChandelier(group, sx - 3.6, h - 1.45, sz + 0.4, 1.55);
  buildChandelier(group, sx + 3.6, h - 1.45, sz + 0.4, 1.55);
  registerInteriorLight(ctx, sx, 4.4, sz - 3.2, 0xfffbeb, 2.8, 18);

  const store = {
    id: `vangelico_${idx}`,
    name: 'VANGELICO FINE JEWELRY',
    jaName: 'ヴァンジェリコ高級宝石店',
    kind: 'jewelry',
    x: sx,
    z: sz,
    stars: 3,
    cases: [],
    guards: []
  };

  // 4 Reinforced Cyan-Lit Diamond Display Cases ($22,000 x 4 = $88,000)
  const caseOffsets = [
    [-4.8, 2.2],
    [4.8, 2.2],
    [-4.8, -2.2],
    [4.8, -2.2]
  ];
  for (let i = 0; i < caseOffsets.length; i++) {
    const [dx, dz] = caseOffsets[i];
    buildSmashableDisplayCase(ctx, group, store, sx + dx, sz + dz, {
      w: 1.75,
      d: 1.05,
      loot: 22000,
      itemKind: 'diamond',
      pedCol: 0xf1f5f9,
      trimCol: 0xfbbf24,
      cushionCol: 0x0f172a,
      rimEmissive: 0x06b6d4
    });
  }

  // Back VIP Concierge Desk + 2 Armed Security Guards
  buildCheckoutCounter(ctx, group, sx, sz - d / 2 + 2.2, 5.6, 1.0, 0x1e293b, 0x22d3ee);

  const g1 = spawnFootEnemy(ctx, 'guard', sx - 7.8, sz - 3.6);
  const g2 = spawnFootEnemy(ctx, 'guard', sx + 7.8, sz - 3.6);
  for (const g of [g1, g2]) {
    if (g) {
      g.aggro = false;
      g.hostile = false;
      g.isIndoorGuard = true;
      store.guards.push(g);
    }
  }

  ctx.caseStores.push(store);
}

// ----------------------------------------------------------------------------
// 6. Ammu-Nation Gun Store — (1,4), (5,1)
// ----------------------------------------------------------------------------
function buildAmmuNation(ctx, bx, bz, idx) {
  const { cx, cz } = blockCenter(bx, bz);
  const sx = cx;
  const sz = cz + 35;
  const w = 22;
  const d = 17;
  const h = 5.5;

  const ammuShell = buildWalkableShell(ctx, {
    sx,
    sz,
    w,
    d,
    h,
    doorW: 4.4,
    wallCol: 0x334155,
    trimCol: 0x991b1b,
    floorCol: 0x1f2937,
    mapCol: '#dc2626',
    signTitle: 'AMMU-NATION',
    signSub: 'WEAPONS • MK.II UPGRADES • ARMOR • VEHICLES',
    signBg: '#7f1d1d',
    signText: '#ffffff',
    signAccent: '#facc15',
    signStyle: 'neon',
    lightCol: 0xffedd5,
    lightIntensity: 2.85
  });
  const group = ammuShell.userData.indoorGroup;

  // Illuminated Rifle Pegboard Wall behind counter
  const pegZ = sz - d / 2 + 0.45;
  const pegBoard = stdBox(13.5, 2.9, 0.18, 0x1e293b, {
    emissive: 0x78350f,
    emissiveIntensity: 0.45,
    roughness: 0.65
  });
  pegBoard.position.set(sx, 2.45, pegZ);
  group.add(pegBoard);

  const pegStrip = stdBox(13.6, 0.12, 0.32, 0xfef08a, {
    emissive: 0xfbbf24,
    emissiveIntensity: 1.75
  });
  pegStrip.position.set(sx, 3.92, pegZ + 0.12);
  group.add(pegStrip);

  // Sculpted rifle, shotgun & launcher silhouettes mounted on pegboard (merged into 1 draw call!)
  const gunMetal = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.3, metalness: 0.85 });
  const gunGeos = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 6; c++) {
      const gx = -5.2 + c * 2.08;
      const gy = 1.9 + r * 0.95;
      const rec = new THREE.BoxGeometry(0.88, 0.16, 0.08);
      rec.translate(gx, gy, 0.16);
      gunGeos.push(rec);

      const bar = new THREE.BoxGeometry(0.55, 0.06, 0.06);
      bar.translate(gx + 0.52, gy + 0.03, 0.16);
      gunGeos.push(bar);

      const mag = new THREE.BoxGeometry(0.1, 0.24, 0.07);
      mag.rotateZ(0.22);
      mag.translate(gx + 0.08, gy - 0.16, 0.16);
      gunGeos.push(mag);
    }
  }
  const gunsMesh = new THREE.Mesh(mergeBufferGeos(gunGeos), gunMetal);
  gunsMesh.position.set(sx, 0, pegZ);
  group.add(gunsMesh);

  // Glass Handgun Display Counter + Tactical Clerk
  const counterZ = sz - d / 2 + 3.2;
  const ammuCounterCol = addWallCollider(ctx, sx, counterZ, 9.6, 0.82, 1.15, 0x451a03, {
    baseY: 0.26,
    roughness: 0.45,
    indoor: true
  }, '#b91c1c');
  if (ammuCounterCol?.mesh) group.add(ammuCounterCol.mesh);
  const glassTop = stdBox(9.5, 0.26, 1.12, 0xe0f2fe, {
    transparent: true,
    opacity: 0.38,
    roughness: 0.08,
    metalness: 0.35
  });
  glassTop.position.set(sx, 1.21, counterZ);
  group.add(glassTop);

  // Olive-drab military ammo crates merged + shooting target posters (all indoor culled!)
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x3f6212, roughness: 0.72, metalness: 0.2 });
  const crateGeos = [];
  const cratePositions = [
    [sx - 7.8, sz + 1.5, 0.15],
    [sx - 7.4, sz + 2.9, -0.22],
    [sx + 7.6, sz + 1.8, -0.1]
  ];
  for (const [cxp, czp, rot] of cratePositions) {
    const cg = new THREE.BoxGeometry(1.35, 0.78, 0.85);
    cg.rotateY(rot);
    cg.translate(cxp, 0.65, czp);
    crateGeos.push(cg);
  }
  group.add(new THREE.Mesh(mergeBufferGeos(crateGeos), crateMat));

  const posterMat = new THREE.MeshStandardMaterial({ map: getTargetPosterTexture(), roughness: 0.55 });
  for (const side of [-1, 1]) {
    const poster = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.65), posterMat);
    poster.rotation.y = -side * (Math.PI / 2);
    poster.position.set(sx + side * (w / 2 - 0.26), 2.35, sz + 0.5);
    group.add(poster);
  }

  const clerk = createStoreClerk(ctx, sx, counterZ - 1.25, 0, 0x991b1b, 0xe8be9e, group);

  ctx.gunShops.push({
    id: `ammunation_${idx}`,
    name: 'AMMU-NATION',
    jaName: 'アミュネーション武器・車両ショップ',
    x: sx,
    z: counterZ + 1.75,
    clerkX: sx,
    clerkZ: counterZ - 1.25,
    radius: 4.8,
    clerk
  });
}

// ----------------------------------------------------------------------------
// 7. Pacific Standard Central Bank — (2,2) (cz + 26, 28m x 26m x 10m)
// ----------------------------------------------------------------------------
function buildPacificStandardBank(ctx) {
  const { cx, cz } = blockCenter(2, 2);
  const sx = cx;
  const sz = cz + 26;
  const w = 28;
  const d = 26;
  const h = 10.0;
  const doorW = 5.6;
  const frontZ = sz + d / 2;
  const backZ = sz - d / 2;
  const porticoZ = frontZ + 2.85;

  const marbleFloor = getMarbleMaterial(ctx, 8, 8, 0xfefbf3, 0.13);
  marbleFloor.metalness = 0.10;
  marbleFloor.envMapIntensity = 1.65;

  const limestoneUpperMat = makeLimestoneMaterial(1, 1, 0xe8ddc6, 0.65, 0.055, false);
  const limestoneRusticMat = makeLimestoneMaterial(1, 1, 0xd8c7aa, 0.72, 0.085, true);
  const graniteBaseMat = new THREE.MeshStandardMaterial({ color: 0x262320, roughness: 0.42, metalness: 0.22 });
  const bronzeExtMat = new THREE.MeshStandardMaterial({ color: 0x2c2117, roughness: 0.34, metalness: 0.78 });
  const goldAccentMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    roughness: 0.17,
    metalness: 0.93,
    emissive: 0x92400e,
    emissiveIntensity: 0.24
  });

  const extGroup = buildWalkableShell(ctx, {
    sx,
    sz,
    w,
    d,
    h,
    doorW,
    wallCol: 0xdfd3bc,
    trimCol: 0x2c2117,
    roofCol: 0xb5a78e,
    floorMat: marbleFloor,
    mapCol: '#eab308',
    glassTint: 0xfef3c7,
    skipStorefrontTrim: true,
    skipDefaultSign: true,
    cullDist: 75,
    lightCol: 0xfffbeb,
    lightIntensity: 4.0
  });
  const bankIndoor = extGroup.userData.indoorGroup;

  // Apply real world-UV Beaux-Arts limestone ashlar masonry to the 3 perimeter collider wall meshes!
  const wallMeshes = extGroup.userData.wallMeshes || [];
  const wallDims = [
    [w, h, 0.44],
    [0.44, h, d],
    [0.44, h, d]
  ];
  for (let i = 0; i < wallMeshes.length; i++) {
    const wm = wallMeshes[i];
    if (!wm) continue;
    const [bw, bh, bd] = wallDims[i] || [w, h, 0.44];
    wm.geometry.dispose();
    wm.geometry = boxGeoWorldUV(bw, bh, bd, 0.22);
    wm.material = limestoneUpperMat;
  }

  // ==========================================================================
  // A. MONUMENTAL BEAUX-ARTS / NEOCLASSICAL LIMESTONE EXTERIOR (Merged!)
  // ==========================================================================
  const extUpperStoneGeos = [];
  const extRusticStoneGeos = [];
  const extGraniteGeos = [];
  const extBronzeGeos = [];
  const extGoldGeos = [];
  const extWindowGeos = [];

  // 1. Grand Stepped Limestone & Granite Portico Plaza Steps (+Z)
  const stepUpper = boxGeoWorldUV(w + 1.8, 0.28, 6.6, 0.22);
  stepUpper.translate(sx, 0.14, frontZ + 3.0);
  extRusticStoneGeos.push(stepUpper);

  const stepMid = new THREE.BoxGeometry(w + 2.4, 0.18, 1.5);
  stepMid.translate(sx, 0.09, frontZ + 6.35);
  extGraniteGeos.push(stepMid);

  const stepRamp = new THREE.BoxGeometry(w + 2.8, 0.12, 1.4);
  stepRamp.rotateX(0.08);
  stepRamp.translate(sx, 0.05, frontZ + 7.2);
  extGraniteGeos.push(stepRamp);

  // 2. Deeply Chiseled Ground-Floor Rusticated Base (y = 0..3.95m), Granite Plinth,
  // Belt Course Cornice, and Alternating Corner Quoins on ALL 4 Facades!
  const wingW = (w - doorW) / 2;
  const leftWingX = sx - doorW / 2 - wingW / 2;
  const rightWingX = sx + doorW / 2 + wingW / 2;

  // Front (+Z) upper limestone wall & rusticated lower wings (leaving center portal open!)
  const frontUpper = boxGeoWorldUV(w + 0.4, h - 3.85, 0.62, 0.22);
  frontUpper.translate(sx, 3.85 + (h - 3.85) / 2, frontZ + 0.05);
  extUpperStoneGeos.push(frontUpper);

  for (const wx of [leftWingX, rightWingX]) {
    const fPlinth = new THREE.BoxGeometry(wingW + 0.1, 0.82, 0.72);
    fPlinth.translate(wx, 0.41, frontZ + 0.08);
    extGraniteGeos.push(fPlinth);

    // Rusticated piers flanking ground-floor storefront glass
    for (const pSide of [-1, 1]) {
      const pierX = wx + pSide * (wingW * 0.5 - 1.05);
      const rPier = boxGeoWorldUV(2.1, 3.15, 0.68, 0.25);
      rPier.translate(pierX, 0.82 + 1.575, frontZ + 0.06);
      extRusticStoneGeos.push(rPier);
    }

    // Bronze storefront grille & muntins over the ground-floor window wings
    const bFrameTop = new THREE.BoxGeometry(wingW - 1.8, 0.18, 0.36);
    bFrameTop.translate(wx, 3.52, frontZ + 0.14);
    extBronzeGeos.push(bFrameTop);
    const bSill = new THREE.BoxGeometry(wingW - 1.6, 0.16, 0.48);
    bSill.translate(wx, 0.84, frontZ + 0.18);
    extBronzeGeos.push(bSill);
    for (let gBar = -3; gBar <= 3; gBar++) {
      const bar = new THREE.BoxGeometry(0.06, 2.68, 0.12);
      bar.translate(wx + gBar * ((wingW - 2.4) / 7), 2.18, frontZ + 0.14);
      extBronzeGeos.push(bar);
    }
  }

  // Grand Bronze Entrance Portal Surround & Fanlight Transom Grille (+Z center)
  for (const side of [-1, 1]) {
    const bJamb = new THREE.BoxGeometry(0.36, 3.85, 0.76);
    bJamb.translate(sx + side * (doorW / 2 + 0.12), 1.925, frontZ + 0.10);
    extBronzeGeos.push(bJamb);

    const gCap = new THREE.BoxGeometry(0.48, 0.18, 0.84);
    gCap.translate(sx + side * (doorW / 2 + 0.12), 3.82, frontZ + 0.12);
    extGoldGeos.push(gCap);
  }
  const portalLintel = new THREE.BoxGeometry(doorW + 1.1, 0.38, 0.84);
  portalLintel.translate(sx, 3.92, frontZ + 0.14);
  extBronzeGeos.push(portalLintel);

  // Rusticated Ground-Floor Cladding + Granite Plinth on East (+X), West (-X), and North (-Z)
  for (const xSide of [-1, 1]) {
    const fx = sx + xSide * (w / 2 + 0.16);
    const sPlinth = new THREE.BoxGeometry(0.42, 0.82, d + 0.6);
    sPlinth.translate(fx, 0.41, sz);
    extGraniteGeos.push(sPlinth);

    const sRustic = boxGeoWorldUV(0.36, 3.12, d + 0.48, 0.25);
    sRustic.translate(fx, 0.82 + 1.56, sz);
    extRusticStoneGeos.push(sRustic);

    // Belt course & upper entablature bands along East/West facades
    const sBelt = boxGeoWorldUV(0.56, 0.34, d + 0.8, 0.24);
    sBelt.translate(fx, 4.02, sz);
    extRusticStoneGeos.push(sBelt);

    const sCornice = boxGeoWorldUV(0.76, 0.52, d + 1.1, 0.24);
    sCornice.translate(fx, h - 0.10, sz);
    extUpperStoneGeos.push(sCornice);
  }

  const bPlinth = new THREE.BoxGeometry(w + 0.6, 0.82, 0.42);
  bPlinth.translate(sx, 0.41, backZ - 0.16);
  extGraniteGeos.push(bPlinth);
  const bRustic = boxGeoWorldUV(w + 0.48, 3.12, 0.36, 0.25);
  bRustic.translate(sx, 0.82 + 1.56, backZ - 0.16);
  extRusticStoneGeos.push(bRustic);
  const bBelt = boxGeoWorldUV(w + 0.8, 0.34, 0.56, 0.24);
  bBelt.translate(sx, 4.02, backZ - 0.16);
  extRusticStoneGeos.push(bBelt);
  const fBelt = boxGeoWorldUV(w + 0.8, 0.36, 0.68, 0.24);
  fBelt.translate(sx, 4.02, frontZ + 0.16);
  extRusticStoneGeos.push(fBelt);

  // Alternating Sculpted Limestone Corner Quoins at all 4 Building Corners
  for (const cxSign of [-1, 1]) {
    for (const czSign of [-1, 1]) {
      for (let q = 0; q < 10; q++) {
        const qLong = q % 2 === 0 ? 1.35 : 0.88;
        const qShort = q % 2 === 0 ? 0.88 : 1.35;
        const qGeo = boxGeoWorldUV(qLong, 0.76, qShort, 0.28);
        qGeo.translate(
          sx + cxSign * (w / 2 - qLong * 0.5 + 0.34),
          0.95 + q * 0.86,
          sz + czSign * (d / 2 - qShort * 0.5 + 0.34)
        );
        extRusticStoneGeos.push(qGeo);
      }
    }
  }

  // 3. Arched Bronze Windows + Chiseled Stone Surrounds, Sills & Keystones (All 4 Sides!)
  const addExteriorArchedWindow = (wx, wy, wz, rotY, winW = 2.15, winH = 3.85) => {
    const applyWinXform = (g) => {
      if (rotY) g.rotateY(rotY);
      g.translate(wx, wy, wz);
      return g;
    };

    const pane = new THREE.PlaneGeometry(winW, winH);
    pane.translate(0, 0, 0.08);
    extWindowGeos.push(applyWinXform(pane));

    // Bronze outer frame + horizontal transom bar
    for (const s of [-1, 1]) {
      const bSide = new THREE.BoxGeometry(0.11, winH, 0.16);
      bSide.translate(s * (winW * 0.5 + 0.04), 0, 0.07);
      extBronzeGeos.push(applyWinXform(bSide));

      // Limestone pilaster surround jambs
      const stJamb = boxGeoWorldUV(0.28, winH + 0.2, 0.28, 0.3);
      stJamb.translate(s * (winW * 0.5 + 0.20), 0.02, 0.11);
      extUpperStoneGeos.push(applyWinXform(stJamb));
    }

    // Projecting stone sill + corbel brackets
    const sill = boxGeoWorldUV(winW + 0.82, 0.22, 0.44, 0.3);
    sill.translate(0, -winH * 0.5 - 0.10, 0.18);
    extRusticStoneGeos.push(applyWinXform(sill));

    // Classical stone lintel hood + keystone
    const lintelHood = boxGeoWorldUV(winW + 0.78, 0.30, 0.38, 0.3);
    lintelHood.translate(0, winH * 0.5 + 0.16, 0.16);
    extUpperStoneGeos.push(applyWinXform(lintelHood));

    const keystone = boxGeoWorldUV(0.42, 0.52, 0.46, 0.3);
    keystone.translate(0, winH * 0.5 + 0.24, 0.20);
    extRusticStoneGeos.push(applyWinXform(keystone));
  };

  // Front (+Z) upper arched windows (2 on left wing, 2 on right wing)
  for (const fxOff of [-10.4, -6.2, 6.2, 10.4]) {
    addExteriorArchedWindow(sx + fxOff, 6.65, frontZ + 0.34, 0, 2.05, 3.65);
  }
  // East (+X) & West (-X) grand arched window colonnade (5 bays per side — prominent from street!)
  for (const xSide of [-1, 1]) {
    for (const zOff of [-8.8, -4.4, 0, 4.4, 8.8]) {
      addExteriorArchedWindow(
        sx + xSide * (w / 2 + 0.22),
        6.55,
        sz + zOff,
        xSide > 0 ? Math.PI / 2 : -Math.PI / 2,
        2.15,
        3.85
      );
      // Ground-floor bronze security windows between rusticated piers on East/West
      if (Math.abs(zOff) !== 0 || xSide < 0) {
        addExteriorArchedWindow(
          sx + xSide * (w / 2 + 0.28),
          2.35,
          sz + zOff,
          xSide > 0 ? Math.PI / 2 : -Math.PI / 2,
          1.65,
          2.15
        );
      }
    }
  }
  // North (-Z) rear arched windows
  for (const xOff of [-9.6, -4.8, 0, 4.8, 9.6]) {
    addExteriorArchedWindow(sx + xOff, 6.55, backZ - 0.22, Math.PI, 2.05, 3.75);
  }

  // 4. 6 Monumental Fluted Corinthian Portico Columns (+Z)
  const colXList = [-11.8, -7.4, -3.6, 3.6, 7.4, 11.8];
  const shaftH = h - 1.75;
  for (let i = 0; i < colXList.length; i++) {
    const colX = sx + colXList[i];
    const colBaseCol = addWallCollider(ctx, colX, porticoZ, 1.32, 1.15, 1.32, 0xd6c7ae, { roughness: 0.65 }, '#ca8a04');
    if (colBaseCol?.mesh) colBaseCol.mesh.visible = false;

    const pedPlinth = new THREE.BoxGeometry(1.56, 0.36, 1.56);
    pedPlinth.translate(colX, 0.44, porticoZ);
    extGraniteGeos.push(pedPlinth);

    const pedDie = boxGeoWorldUV(1.38, 0.72, 1.38, 0.28);
    pedDie.translate(colX, 0.98, porticoZ);
    extRusticStoneGeos.push(pedDie);

    const torusBase = new THREE.TorusGeometry(0.68, 0.08, 10, 20);
    torusBase.rotateX(Math.PI / 2);
    torusBase.translate(colX, 1.38, porticoZ);
    extUpperStoneGeos.push(torusBase);

    const shaft = new THREE.CylinderGeometry(0.54, 0.64, shaftH - 0.4, 20);
    shaft.translate(colX, 1.40 + (shaftH - 0.4) / 2, porticoZ);
    extUpperStoneGeos.push(shaft);

    // 12 crisp vertical flutes around each portico column
    for (let f = 0; f < 12; f++) {
      const fa = (f / 12) * Math.PI * 2;
      const rib = new THREE.BoxGeometry(0.065, shaftH - 0.65, 0.065);
      rib.rotateY(-fa);
      rib.translate(colX + Math.cos(fa) * 0.59, 1.40 + (shaftH - 0.4) / 2, porticoZ + Math.sin(fa) * 0.59);
      extRusticStoneGeos.push(rib);
    }

    // Gilded Corinthian bell capital + limestone abacus
    const gNeck = new THREE.TorusGeometry(0.57, 0.05, 8, 18);
    gNeck.rotateX(Math.PI / 2);
    gNeck.translate(colX, h - 0.82, porticoZ);
    extGoldGeos.push(gNeck);

    const gBell = new THREE.CylinderGeometry(0.78, 0.55, 0.46, 18);
    gBell.translate(colX, h - 0.56, porticoZ);
    extGoldGeos.push(gBell);

    const abacus = boxGeoWorldUV(1.66, 0.28, 1.66, 0.3);
    abacus.translate(colX, h - 0.20, porticoZ);
    extUpperStoneGeos.push(abacus);
  }

  // 5. Classical Portico Entablature, Dentil Moulding & Sculpted Triangular Pediment!
  const entabZ = (frontZ + porticoZ) * 0.5 + 0.25;
  const entabD = porticoZ - frontZ + 1.45;

  // Portico soffit ceiling + architrave + frieze + dentils + projecting cornice
  const architrave = boxGeoWorldUV(w + 0.9, 0.52, entabD, 0.22);
  architrave.translate(sx, h + 0.20, entabZ);
  extUpperStoneGeos.push(architrave);

  const friezeBacking = new THREE.BoxGeometry(w + 0.7, 1.18, entabD - 0.18);
  friezeBacking.translate(sx, h + 1.02, entabZ);
  extGraniteGeos.push(friezeBacking);

  const upperCornice = boxGeoWorldUV(w + 1.5, 0.44, entabD + 0.65, 0.22);
  upperCornice.translate(sx, h + 1.80, entabZ + 0.12);
  extUpperStoneGeos.push(upperCornice);

  for (let dx = -13.2; dx <= 13.2; dx += 0.75) {
    const dentil = new THREE.BoxGeometry(0.32, 0.18, 0.28);
    dentil.translate(sx + dx, h + 1.54, porticoZ + 0.68);
    extRusticStoneGeos.push(dentil);
  }

  // Sculpted Triangular Pediment (25.6m span, rising +3.15m above portico cornice!)
  const pedSpanHalf = 12.8;
  const pedPeakH = 3.10;
  const pedBaseY = h + 2.00;
  const pedShape = new THREE.Shape();
  pedShape.moveTo(-pedSpanHalf, 0);
  pedShape.lineTo(pedSpanHalf, 0);
  pedShape.lineTo(0, pedPeakH);
  pedShape.closePath();

  const tympanumGeo = new THREE.ExtrudeGeometry(pedShape, { depth: entabD - 0.1, bevelEnabled: false });
  tympanumGeo.computeVertexNormals();
  // Map world-scale UVs onto extruded pediment triangle
  const tPos = tympanumGeo.attributes.position;
  const tUv = tympanumGeo.attributes.uv;
  for (let i = 0; i < tPos.count; i++) {
    tUv.setXY(i, tPos.getX(i) * 0.20, tPos.getY(i) * 0.20);
  }
  tympanumGeo.translate(sx, pedBaseY, frontZ - 0.15);
  extRusticStoneGeos.push(tympanumGeo);

  // Sloped raking cornice beams framing the triangular pediment + apex acroterion
  const rakeLen = Math.hypot(pedSpanHalf + 0.55, pedPeakH + 0.18);
  const rakeAng = Math.atan2(pedPeakH, pedSpanHalf);
  for (const s of [-1, 1]) {
    const rake = boxGeoWorldUV(rakeLen, 0.42, entabD + 0.78, 0.22);
    rake.rotateZ(-s * rakeAng);
    rake.translate(sx + s * (pedSpanHalf * 0.5 + 0.1), pedBaseY + pedPeakH * 0.5 + 0.16, entabZ + 0.14);
    extUpperStoneGeos.push(rake);

    const gTrimRake = new THREE.BoxGeometry(rakeLen - 0.3, 0.09, 0.12);
    gTrimRake.rotateZ(-s * rakeAng);
    gTrimRake.translate(sx + s * (pedSpanHalf * 0.5), pedBaseY + pedPeakH * 0.5 - 0.06, porticoZ + 0.88);
    extGoldGeos.push(gTrimRake);
  }

  // Gilded Relief Crest & Eagle/Star Medallion Centered Inside Pediment Tympanum
  const tympRing = new THREE.TorusGeometry(1.02, 0.11, 10, 28);
  tympRing.translate(sx, pedBaseY + 1.26, porticoZ + 0.62);
  extGoldGeos.push(tympRing);

  for (const wxOff of [-1.65, 1.65]) {
    const gWing = new THREE.BoxGeometry(1.25, 0.24, 0.14);
    gWing.rotateZ(wxOff < 0 ? 0.18 : -0.18);
    gWing.translate(sx + wxOff, pedBaseY + 1.28, porticoZ + 0.58);
    extGoldGeos.push(gWing);
  }

  const apexFinial = new THREE.SphereGeometry(0.38, 12, 12);
  apexFinial.translate(sx, pedBaseY + pedPeakH + 0.48, porticoZ + 0.62);
  extGoldGeos.push(apexFinial);

  // 6. Rooftop Classical Stone Balustrade & Corner Piers Around Perimeter!
  const balBaseY = h + 0.05;
  const addBalustradeRun = (x1, z1, x2, z2) => {
    const runLen = Math.hypot(x2 - x1, z2 - z1);
    const yaw = Math.atan2(x2 - x1, z2 - z1);
    const mx = (x1 + x2) * 0.5;
    const mz = (z1 + z2) * 0.5;

    for (const [ry, rh] of [[balBaseY + 0.14, 0.22], [balBaseY + 1.08, 0.20]]) {
      const rail = boxGeoWorldUV(0.42, rh, runLen, 0.28);
      rail.rotateY(yaw);
      rail.translate(mx, ry, mz);
      extUpperStoneGeos.push(rail);
    }
    const count = Math.max(3, Math.floor(runLen / 1.15));
    for (let b = 1; b < count; b++) {
      const t = b / count;
      const bx = THREE.MathUtils.lerp(x1, x2, t);
      const bz = THREE.MathUtils.lerp(z1, z2, t);
      const bal = new THREE.CylinderGeometry(0.11, 0.14, 0.74, 8);
      bal.translate(bx, balBaseY + 0.62, bz);
      extRusticStoneGeos.push(bal);
    }
  };

  addBalustradeRun(sx - w / 2, backZ, sx + w / 2, backZ);
  addBalustradeRun(sx - w / 2, backZ, sx - w / 2, frontZ);
  addBalustradeRun(sx + w / 2, backZ, sx + w / 2, frontZ);
  for (const cxSign of [-1, 1]) {
    for (const czSign of [-1, 1]) {
      const pier = boxGeoWorldUV(0.95, 1.45, 0.95, 0.3);
      pier.translate(sx + cxSign * (w / 2), balBaseY + 0.72, sz + czSign * (d / 2));
      extUpperStoneGeos.push(pier);
      const urn = new THREE.SphereGeometry(0.28, 10, 10);
      urn.translate(sx + cxSign * (w / 2), balBaseY + 1.62, sz + czSign * (d / 2));
      extGoldGeos.push(urn);
    }
  }

  // Gold Bezel Frame Around Main Portico Frieze Sign & Side Street Plaque
  const mainPlaqueFrame = new THREE.BoxGeometry(22.6, 1.14, 0.22);
  mainPlaqueFrame.translate(sx, h + 1.02, porticoZ + 0.66);
  extGoldGeos.push(mainPlaqueFrame);

  const sidePlaqueFrame = new THREE.BoxGeometry(0.20, 1.10, 11.4);
  sidePlaqueFrame.translate(sx + w / 2 + 0.44, 4.02, sz);
  extGoldGeos.push(sidePlaqueFrame);

  // Merge all exterior architectural meshes by material (minimal draw calls!)
  const archedWinMat = new THREE.MeshStandardMaterial({
    map: getBankArchedWindowTexture(),
    emissiveMap: getBankArchedWindowTexture(),
    emissive: 0xffe4a3,
    emissiveIntensity: 0.48,
    roughness: 0.22,
    metalness: 0.35
  });

  for (const [geos, mat, shadow] of [
    [extUpperStoneGeos, limestoneUpperMat, true],
    [extRusticStoneGeos, limestoneRusticMat, true],
    [extGraniteGeos, graniteBaseMat, true],
    [extBronzeGeos, bronzeExtMat, true],
    [extGoldGeos, goldAccentMat, false],
    [extWindowGeos, archedWinMat, false]
  ]) {
    if (geos.length === 0) continue;
    const m = new THREE.Mesh(mergeBufferGeos(geos), mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    extGroup.add(m);
  }

  // Tympanum Medallion Seal + Gilded "PACIFIC STANDARD PUBLIC DEPOSIT BANK" Plaques
  const medSealMat = new THREE.MeshStandardMaterial({
    map: getBankMedallionTexture(),
    roughness: 0.24,
    metalness: 0.68
  });
  const tympSeal = new THREE.Mesh(new THREE.CircleGeometry(0.96, 24), medSealMat);
  tympSeal.position.set(sx, pedBaseY + 1.26, porticoZ + 0.66);
  extGroup.add(tympSeal);

  const extSignTex = makeSignTexture(
    'PACIFIC STANDARD PUBLIC DEPOSIT BANK',
    'CENTRAL BULLION DEPOSITORY • ESTABLISHED 1904',
    '#14110f',
    '#fde68a',
    '#f59e0b',
    'classical'
  );
  const extSignMat = new THREE.MeshStandardMaterial({
    map: extSignTex,
    emissiveMap: extSignTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.88,
    roughness: 0.22,
    metalness: 0.35
  });

  const friezePlaque = new THREE.Mesh(new THREE.PlaneGeometry(22.2, 0.96), extSignMat);
  friezePlaque.position.set(sx, h + 1.02, porticoZ + 0.78);
  extGroup.add(friezePlaque);

  const sidePlaque = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 0.92), extSignMat);
  sidePlaque.rotation.y = Math.PI / 2;
  sidePlaque.position.set(sx + w / 2 + 0.55, 4.02, sz);
  extGroup.add(sidePlaque);

  // ==========================================================================
  // B. GRAND BEAUX-ARTS BANK LOBBY & REINFORCED VAULT INTERIOR (Indoor Culled!)
  // ==========================================================================
  const vaultWallZ = sz - 3.6;
  const portalW = 4.0;
  const partWingW = (w - 0.8 - portalW) / 2;

  const creamMarbleMat = getMarbleMaterial(ctx, 4, 3, 0xfcf8ee, 0.20);
  const darkMarbleMat = new THREE.MeshStandardMaterial({ color: 0x181512, roughness: 0.16, metalness: 0.24, envMapIntensity: 1.5 });
  const mahoganyMat = new THREE.MeshStandardMaterial({ color: 0x3b180b, roughness: 0.28, metalness: 0.16 });
  const coveWarmMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfde68a, emissiveIntensity: 1.55, roughness: 0.15 });
  const bulletGlassMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.28,
    roughness: 0.05,
    metalness: 0.25,
    envMapIntensity: 1.75
  });

  // Vault Partition Physical Colliders (visuals placed inside bankIndoor so culled cleanly!)
  const wingLCol = addWallCollider(ctx, sx - portalW / 2 - partWingW / 2, vaultWallZ, partWingW, h - 0.4, 0.75, 0xfbf6ea, {
    baseY: 0.26,
    roughness: 0.24,
    indoor: true
  }, '#475569');
  if (wingLCol?.mesh) {
    wingLCol.mesh.material = creamMarbleMat;
    bankIndoor.add(wingLCol.mesh);
  }

  const wingRCol = addWallCollider(ctx, sx + portalW / 2 + partWingW / 2, vaultWallZ, partWingW, h - 0.4, 0.75, 0xfbf6ea, {
    baseY: 0.26,
    roughness: 0.24,
    indoor: true
  }, '#475569');
  if (wingRCol?.mesh) {
    wingRCol.mesh.material = creamMarbleMat;
    bankIndoor.add(wingRCol.mesh);
  }

  // Merge Interior Beaux-Arts Coffered Ceiling, Marble Wainscoting, Fluted Pilasters,
  // Classical Arch Niches, and Brass-Grille Teller Cages into minimal draw calls!
  const intCreamGeos = [];
  const intDarkGeos = [];
  const intWoodGeos = [];
  const intGoldGeos = [];
  const intCoveGeos = [];
  const intGlassGeos = [];

  // 1. Grand Coffered Ceiling Above Banking Hall & Vault Header
  const ceilDeck = new THREE.BoxGeometry(w - 0.6, 0.08, d - 0.6);
  ceilDeck.translate(sx, h - 0.26, sz);
  intCreamGeos.push(ceilDeck);

  for (const bzOff of [11.8, 7.6, 3.2, -1.2, -3.6]) {
    const beam = new THREE.BoxGeometry(w - 0.7, 0.46, 0.68);
    beam.translate(sx, h - 0.48, sz + bzOff);
    intCreamGeos.push(beam);
    const gTrim = new THREE.BoxGeometry(w - 0.68, 0.06, 0.74);
    gTrim.translate(sx, h - 0.73, sz + bzOff);
    intGoldGeos.push(gTrim);
  }
  for (const bxOff of [-12.8, -6.2, 0, 6.2, 12.8]) {
    const beam = new THREE.BoxGeometry(0.68, 0.46, 16.4);
    beam.translate(sx + bxOff, h - 0.48, sz + 4.4);
    intCreamGeos.push(beam);
    const gTrim = new THREE.BoxGeometry(0.74, 0.06, 16.4);
    gTrim.translate(sx + bxOff, h - 0.73, sz + 4.4);
    intGoldGeos.push(gTrim);
  }
  // Illuminated amber ceiling coves inside each banking-hall coffer bay
  for (const cxBay of [-9.5, -3.1, 3.1, 9.5]) {
    for (const czBay of [9.7, 5.4, 1.0]) {
      const cStrip = new THREE.BoxGeometry(4.8, 0.05, 3.2);
      cStrip.translate(sx + cxBay, h - 0.34, sz + czBay);
      intCoveGeos.push(cStrip);
      const innerPanel = new THREE.BoxGeometry(4.4, 0.07, 2.8);
      innerPanel.translate(sx + cxBay, h - 0.36, sz + czBay);
      intCreamGeos.push(innerPanel);
    }
  }

  // Vault Header Wall above Vault Portal
  const vHeader = new THREE.BoxGeometry(portalW + 1.2, h - 4.4, 0.86);
  vHeader.translate(sx, 4.25 + (h - 4.4) / 2, vaultWallZ);
  intCreamGeos.push(vHeader);

  // 2. Vault Partition Wall: Nero Marquina Marble Baseboard, Mahogany & Gold Wainscoting,
  // Fluted Classical Pilasters, and Backlit Classical Arch Moulding Niches!
  for (const side of [-1, 1]) {
    const wingCenterX = sx + side * (portalW / 2 + partWingW / 2);

    const baseBoard = new THREE.BoxGeometry(partWingW - 0.1, 0.42, 0.18);
    baseBoard.translate(wingCenterX, 0.47, vaultWallZ + 0.42);
    intDarkGeos.push(baseBoard);

    const wainPanel = new THREE.BoxGeometry(partWingW - 0.16, 1.38, 0.14);
    wainPanel.translate(wingCenterX, 1.36, vaultWallZ + 0.40);
    intWoodGeos.push(wainPanel);

    const chairRail = new THREE.BoxGeometry(partWingW - 0.10, 0.11, 0.22);
    chairRail.translate(wingCenterX, 2.08, vaultWallZ + 0.43);
    intGoldGeos.push(chairRail);

    const entabBand = new THREE.BoxGeometry(partWingW - 0.08, 0.24, 0.26);
    entabBand.translate(wingCenterX, 8.35, vaultWallZ + 0.44);
    intGoldGeos.push(entabBand);

    // Fluted Pilasters flanking portal & wing edges
    for (const pxLocal of [sx + side * (portalW / 2 + 0.72), sx + side * 7.8, sx + side * 12.9]) {
      const pilShaft = new THREE.BoxGeometry(0.62, 7.85, 0.26);
      pilShaft.translate(pxLocal, 4.35, vaultWallZ + 0.44);
      intCreamGeos.push(pilShaft);

      for (const flOff of [-0.18, 0, 0.18]) {
        const flute = new THREE.BoxGeometry(0.06, 5.8, 0.06);
        flute.translate(pxLocal + flOff, 5.15, vaultWallZ + 0.58);
        intGoldGeos.push(flute);
      }

      const pilCap = new THREE.BoxGeometry(0.82, 0.28, 0.36);
      pilCap.translate(pxLocal, 8.22, vaultWallZ + 0.48);
      intGoldGeos.push(pilCap);
    }

    // Classical Semicircular Arch Moulding + Backlit Marble Relief Niche at center of each wing!
    for (const archX of [sx + side * 5.25, sx + side * 10.35]) {
      const nicheGlow = new THREE.BoxGeometry(2.65, 3.65, 0.06);
      nicheGlow.translate(archX, 4.65, vaultWallZ + 0.40);
      intCoveGeos.push(nicheGlow);

      const nicheInner = new THREE.BoxGeometry(2.38, 3.38, 0.08);
      nicheInner.translate(archX, 4.65, vaultWallZ + 0.43);
      intDarkGeos.push(nicheInner);

      const archRing = new THREE.TorusGeometry(1.26, 0.11, 10, 24, Math.PI);
      archRing.translate(archX, 5.85, vaultWallZ + 0.48);
      intGoldGeos.push(archRing);

      for (const aj of [-1.26, 1.26]) {
        const aJamb = new THREE.BoxGeometry(0.18, 3.10, 0.18);
        aJamb.translate(archX + aj, 4.30, vaultWallZ + 0.48);
        intGoldGeos.push(aJamb);
      }

      const medallionCrest = new THREE.TorusGeometry(0.56, 0.065, 8, 20);
      medallionCrest.translate(archX, 4.85, vaultWallZ + 0.50);
      intGoldGeos.push(medallionCrest);
    }

    // Side Lobby Walls (-X and +X): Marble Wainscoting, Pilasters & Classical Arch Mouldings
    const sideWallX = sx + side * (w / 2 - 0.28);
    const sBase = new THREE.BoxGeometry(0.18, 0.42, 16.2);
    sBase.translate(sideWallX, 0.47, sz + 4.6);
    intDarkGeos.push(sBase);

    const sWain = new THREE.BoxGeometry(0.14, 1.38, 16.2);
    sWain.translate(sideWallX, 1.36, sz + 4.6);
    intWoodGeos.push(sWain);

    const sRail = new THREE.BoxGeometry(0.22, 0.11, 16.2);
    sRail.translate(sideWallX, 2.08, sz + 4.6);
    intGoldGeos.push(sRail);

    for (const szPil of [-1.0, 3.6, 8.2, 12.2]) {
      const sPil = new THREE.BoxGeometry(0.26, 7.8, 0.58);
      sPil.translate(sideWallX, 4.35, sz + szPil);
      intCreamGeos.push(sPil);
      const sCap = new THREE.BoxGeometry(0.34, 0.26, 0.76);
      sCap.translate(sideWallX, 8.20, sz + szPil);
      intGoldGeos.push(sCap);
    }

    // 3. Left & Right Bank Teller Counters with Bulletproof Glass & Classical Brass Grille Cages!
    const tx = sx + side * 9.8;
    const tz = sz + 4.8;
    const tellerLen = 9.8;

    const tCol = addWallCollider(ctx, tx, tz, 1.35, 1.12, tellerLen, 0x3b180b, {
      baseY: 0.26,
      roughness: 0.30,
      metalness: 0.18,
      indoor: true
    }, '#92400e');
    if (tCol?.mesh) {
      tCol.mesh.material = mahoganyMat;
      bankIndoor.add(tCol.mesh);
    }

    // Nero Marquina kickplate + Calacatta marble transaction ledge + brass trim
    const tKick = new THREE.BoxGeometry(1.46, 0.24, tellerLen + 0.12);
    tKick.translate(tx, 0.38, tz);
    intDarkGeos.push(tKick);

    const tLedge = new THREE.BoxGeometry(1.68, 0.12, tellerLen + 0.28);
    tLedge.translate(tx - side * 0.08, 1.42, tz);
    intCreamGeos.push(tLedge);

    const cageX = tx - side * 0.48;
    const glassPane = new THREE.BoxGeometry(0.08, 1.75, tellerLen - 0.2);
    glassPane.translate(cageX, 2.35, tz);
    intGlassGeos.push(glassPane);

    // Brass teller cage cornice, vertical dividing mullions & security grille bars!
    const cageCornice = new THREE.BoxGeometry(0.32, 0.22, tellerLen + 0.24);
    cageCornice.translate(cageX, 3.32, tz);
    intGoldGeos.push(cageCornice);

    for (let postIdx = 0; postIdx <= 3; postIdx++) {
      const pzPost = tz - tellerLen * 0.5 + postIdx * (tellerLen / 3);
      const cPost = new THREE.BoxGeometry(0.24, 1.82, 0.24);
      cPost.translate(cageX, 2.36, pzPost);
      intCreamGeos.push(cPost);
      const cCap = new THREE.BoxGeometry(0.30, 0.10, 0.30);
      cCap.translate(cageX, 3.20, pzPost);
      intGoldGeos.push(cCap);
    }

    // Fine vertical brass security bars across each teller window bay
    for (let bay = 0; bay < 3; bay++) {
      const bayCenterZ = tz - tellerLen * 0.5 + (bay + 0.5) * (tellerLen / 3);
      const passSlot = new THREE.TorusGeometry(0.28, 0.03, 8, 16, Math.PI);
      passSlot.rotateY(Math.PI / 2);
      passSlot.translate(cageX, 1.50, bayCenterZ);
      intGoldGeos.push(passSlot);

      for (let bar = -4; bar <= 4; bar++) {
        if (Math.abs(bar) <= 1) continue; // Center pass-through arch opening
        const bRod = new THREE.CylinderGeometry(0.016, 0.016, 1.72, 6);
        bRod.translate(cageX, 2.34, bayCenterZ + bar * 0.30);
        intGoldGeos.push(bRod);
      }
    }

    // Two uniformed bank tellers per side wing (culled inside bankIndoor!)
    createStoreClerk(ctx, tx + side * 1.32, tz - 2.2, -side * (Math.PI / 2), 0x1e293b, 0xf1d2b6, bankIndoor);
    createStoreClerk(ctx, tx + side * 1.32, tz + 2.2, -side * (Math.PI / 2), 0x1e293b, 0xe8be9e, bankIndoor);
  }

  // Floor Medallion Outer Brass Bezel Ring
  const medRim = new THREE.TorusGeometry(2.92, 0.06, 8, 36);
  medRim.rotateX(Math.PI / 2);
  medRim.translate(sx, 0.27, sz + 4.8);
  intGoldGeos.push(medRim);

  for (const [geos, mat] of [
    [intCreamGeos, creamMarbleMat],
    [intDarkGeos, darkMarbleMat],
    [intWoodGeos, mahoganyMat],
    [intGoldGeos, goldAccentMat],
    [intCoveGeos, coveWarmMat],
    [intGlassGeos, bulletGlassMat]
  ]) {
    if (geos.length === 0) continue;
    const m = new THREE.Mesh(mergeBufferGeos(geos), mat);
    m.receiveShadow = true;
    bankIndoor.add(m);
  }

  // Inlaid Gilded Compass Floor Medallion Disc in Central Rotunda
  const floorMedallion = new THREE.Mesh(
    new THREE.CircleGeometry(2.88, 36),
    new THREE.MeshStandardMaterial({ map: getBankMedallionTexture(), roughness: 0.16, metalness: 0.38, envMapIntensity: 1.5 })
  );
  floorMedallion.rotation.x = -Math.PI / 2;
  floorMedallion.position.set(sx, 0.272, sz + 4.8);
  floorMedallion.receiveShadow = true;
  bankIndoor.add(floorMedallion);

  // Grand Golden Chandeliers + 6 Fluted Marble Rotunda Pillars + Velvet Queue Ropes + Palms
  buildChandelier(bankIndoor, sx, h - 1.85, sz + 6.4, 2.35);
  buildChandelier(bankIndoor, sx, h - 1.85, sz + 0.8, 2.15);
  registerInteriorLight(ctx, sx, 6.2, sz + 3.2, 0xfff4d6, 3.6, 26);
  registerInteriorLight(ctx, sx, 4.4, vaultWallZ + 2.8, 0xfff8e7, 3.2, 16);

  for (const side of [-1, 1]) {
    for (const pzOff of [8.2, 3.6, -1.0]) {
      buildClassicalMarblePillar(bankIndoor, ctx, sx + side * 6.2, sz + pzOff, 0.26, h - 0.55, 0.46);
    }
    buildVelvetStanchionRun(bankIndoor, sx + side * 3.8, sz + 7.4, sx + side * 3.8, sz + 1.0, 4, 0.26, 0x991b1b);
    buildPottedPalm(bankIndoor, sx + side * 12.1, 0.26, sz + 11.2, 1.08, 0xd97706);
    buildPottedPalm(bankIndoor, sx + side * 5.8, 0.26, vaultWallZ + 1.35, 1.02, 0xd97706);
  }

  // ==========================================================================
  // C. MASSIVE CHROME-STEEL VAULT PORTAL, RADIAL-BOLT DOOR & BULLION CHAMBER
  // ==========================================================================
  const brushedChromeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.18,
    metalness: 0.82,
    envMapIntensity: 1.85
  });
  const gunmetalSteelMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.28,
    metalness: 0.78,
    envMapIntensity: 1.45
  });
  const mirrorBoltMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.09,
    metalness: 0.94,
    envMapIntensity: 2.2
  });

  // Stepped Heavy Chrome-Steel Vault Portal Frame + Rivets + Triple Pressure Hinge Columns!
  const portalChromeGeos = [];
  const portalDarkGeos = [];
  const portalBrassGeos = [];

  for (const side of [-1, 1]) {
    const outerJamb = new THREE.BoxGeometry(0.58, 4.35, 1.04);
    outerJamb.translate(sx + side * (portalW / 2 + 0.26), 2.42, vaultWallZ + 0.08);
    portalChromeGeos.push(outerJamb);

    const innerStep = new THREE.BoxGeometry(0.22, 4.05, 1.18);
    innerStep.translate(sx + side * (portalW / 2 + 0.06), 2.28, vaultWallZ + 0.12);
    portalDarkGeos.push(innerStep);

    for (let r = 0; r < 8; r++) {
      const riv = new THREE.CylinderGeometry(0.036, 0.036, 0.08, 8);
      riv.rotateX(Math.PI / 2);
      riv.translate(sx + side * (portalW / 2 + 0.30), 0.75 + r * 0.48, vaultWallZ + 0.62);
      portalBrassGeos.push(riv);
    }
  }
  // Massive Left Hinge Stanchion Column with 3 Articulated Chrome Hinge Barrels
  const hingeColX = sx - portalW / 2 - 0.18;
  const mainHingeBar = new THREE.CylinderGeometry(0.14, 0.14, 3.85, 16);
  mainHingeBar.translate(hingeColX, 2.20, vaultWallZ + 0.68);
  portalChromeGeos.push(mainHingeBar);
  for (const hy of [0.95, 2.20, 3.45]) {
    const barrel = new THREE.CylinderGeometry(0.24, 0.24, 0.48, 18);
    barrel.translate(hingeColX, hy, vaultWallZ + 0.68);
    portalChromeGeos.push(barrel);
    const bRing = new THREE.TorusGeometry(0.245, 0.035, 8, 18);
    bRing.rotateX(Math.PI / 2);
    bRing.translate(hingeColX, hy, vaultWallZ + 0.68);
    portalBrassGeos.push(bRing);
  }

  // Stepped Chrome-Steel Portal Entablature Header + Threshold Sill
  const pLintel1 = new THREE.BoxGeometry(portalW + 1.24, 0.46, 1.14);
  pLintel1.translate(sx, 4.42, vaultWallZ + 0.10);
  portalChromeGeos.push(pLintel1);

  const pLintel2 = new THREE.BoxGeometry(portalW + 1.56, 0.28, 1.26);
  pLintel2.translate(sx, 4.76, vaultWallZ + 0.14);
  portalDarkGeos.push(pLintel2);

  const pCrownBrass = new THREE.BoxGeometry(portalW + 1.62, 0.10, 1.32);
  pCrownBrass.translate(sx, 4.94, vaultWallZ + 0.16);
  portalBrassGeos.push(pCrownBrass);

  const pThresh = new THREE.BoxGeometry(portalW + 1.1, 0.08, 1.24);
  pThresh.translate(sx, 0.28, vaultWallZ + 0.08);
  portalChromeGeos.push(pThresh);

  bankIndoor.add(
    new THREE.Mesh(mergeBufferGeos(portalChromeGeos), brushedChromeMat),
    new THREE.Mesh(mergeBufferGeos(portalDarkGeos), gunmetalSteelMat),
    new THREE.Mesh(mergeBufferGeos(portalBrassGeos), goldAccentMat)
  );

  const bankCrestTex = makeSignTexture(
    'FEDERAL BULLION VAULT // NO. 01',
    'TIME-LOCKED REINFORCED CHROME-STEEL DEPOSITORY',
    '#14110f',
    '#fde68a',
    '#f59e0b',
    'classical'
  );
  const bankCrest = new THREE.Mesh(
    new THREE.BoxGeometry(8.6, 1.38, 0.16),
    new THREE.MeshStandardMaterial({ map: bankCrestTex, emissiveMap: bankCrestTex, emissive: 0xffffff, emissiveIntensity: 0.88, roughness: 0.22 })
  );
  bankCrest.position.set(sx, 6.45, vaultWallZ + 0.48);
  bankIndoor.add(bankCrest);

  // Red Security Alarm Beacon Above Vault Door
  const alarmBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.55,
    roughness: 0.2
  });
  const alarmBeacon = new THREE.Mesh(CYL_12, alarmBeaconMat);
  alarmBeacon.scale.set(0.24, 0.34, 0.24);
  alarmBeacon.position.set(sx, 5.18, vaultWallZ + 0.68);
  bankIndoor.add(alarmBeacon);

  // Vault Door Dynamic Collider (doorCol.active = false once Thermal Drill completes!)
  const doorCol = addWallCollider(ctx, sx, vaultWallZ, portalW, 3.85, 0.65, 0x475569, {
    baseY: 0.26,
    transparent: true,
    opacity: 0.0,
    noShadow: true,
    indoor: true
  }, '#ef4444');
  doorCol.active = true;
  doorCol.mesh.visible = false;

  // Heavy Chrome-Steel Vault Door Hinged Pivot (Merged Multi-Material Masterpiece!)
  const doorPivot = new THREE.Group();
  doorPivot.position.set(sx - portalW / 2, 0.26, vaultWallZ);
  bankIndoor.add(doorPivot);

  const vdChromeGeos = [];
  const vdDarkGeos = [];
  const vdBoltGeos = [];
  const vdBrassGeos = [];
  const cxDoor = portalW / 2;
  const cyDoor = 1.98;

  // Brushed chrome carrier slab + recessed gunmetal armor plate
  const backSlab = new THREE.BoxGeometry(portalW - 0.08, 3.86, 0.34);
  backSlab.translate(cxDoor, 1.93, -0.02);
  vdDarkGeos.push(backSlab);

  const frontArmor = new THREE.BoxGeometry(portalW - 0.22, 3.70, 0.16);
  frontArmor.translate(cxDoor, 1.93, 0.18);
  vdChromeGeos.push(frontArmor);

  // Massive stepped circular chrome-steel main vault drum (3.44m diameter!)
  const outerDrum = new THREE.CylinderGeometry(1.72, 1.76, 0.42, 36);
  outerDrum.rotateX(Math.PI / 2);
  outerDrum.translate(cxDoor, cyDoor, 0.26);
  vdChromeGeos.push(outerDrum);

  const brassBezel = new THREE.TorusGeometry(1.70, 0.085, 12, 36);
  brassBezel.translate(cxDoor, cyDoor, 0.46);
  vdBrassGeos.push(brassBezel);

  const boltTrackRing = new THREE.TorusGeometry(1.36, 0.055, 10, 32);
  boltTrackRing.translate(cxDoor, cyDoor, 0.46);
  vdDarkGeos.push(boltTrackRing);

  const innerRecessDrum = new THREE.CylinderGeometry(1.22, 1.22, 0.14, 32);
  innerRecessDrum.rotateX(Math.PI / 2);
  innerRecessDrum.translate(cxDoor, cyDoor, 0.44);
  vdDarkGeos.push(innerRecessDrum);

  const centerBoss = new THREE.CylinderGeometry(0.78, 0.84, 0.16, 28);
  centerBoss.rotateX(Math.PI / 2);
  centerBoss.translate(cxDoor, cyDoor, 0.50);
  vdChromeGeos.push(centerBoss);

  // 16 Heavy Radial Chrome-Steel Locking Bolts + Machined Keeper Lugs!
  for (let b = 0; b < 16; b++) {
    const ang = (b / 16) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const bolt = new THREE.CylinderGeometry(0.068, 0.068, 0.66, 12);
    bolt.rotateZ(ang + Math.PI / 2);
    bolt.translate(cxDoor + ca * 1.44, cyDoor + sa * 1.44, 0.46);
    vdBoltGeos.push(bolt);

    const lug = new THREE.BoxGeometry(0.18, 0.20, 0.16);
    lug.rotateZ(ang);
    lug.translate(cxDoor + ca * 1.28, cyDoor + sa * 1.28, 0.47);
    vdBrassGeos.push(lug);
  }

  // Heavy Yoke Hinge Straps Connecting Door Drum to Left Hinge Column
  for (const hyOff of [-1.22, 0, 1.22]) {
    const strap = new THREE.BoxGeometry(cxDoor - 0.3, 0.26, 0.16);
    strap.translate(cxDoor * 0.42, cyDoor + hyOff, 0.50);
    vdChromeGeos.push(strap);
  }

  // Dual Brass Time-Lock Housing & Conduit Piping + 8-Spoke Chrome Spin Handwheel!
  const timeBox = new THREE.BoxGeometry(1.06, 0.48, 0.14);
  timeBox.translate(cxDoor, cyDoor + 0.58, 0.56);
  vdBrassGeos.push(timeBox);

  for (const dxDial of [-0.28, 0.28]) {
    const bezel = new THREE.TorusGeometry(0.17, 0.028, 8, 20);
    bezel.translate(cxDoor + dxDial, cyDoor + 0.58, 0.64);
    vdBoltGeos.push(bezel);
  }

  const wheelRim = new THREE.TorusGeometry(0.56, 0.048, 12, 28);
  wheelRim.translate(cxDoor, cyDoor - 0.18, 0.64);
  vdBoltGeos.push(wheelRim);

  const wheelHub = new THREE.CylinderGeometry(0.14, 0.16, 0.14, 16);
  wheelHub.rotateX(Math.PI / 2);
  wheelHub.translate(cxDoor, cyDoor - 0.18, 0.62);
  vdBrassGeos.push(wheelHub);

  for (let s = 0; s < 8; s++) {
    const sa = (s / 8) * Math.PI * 2;
    const spk = new THREE.CylinderGeometry(0.026, 0.026, 1.12, 8);
    spk.rotateZ(sa);
    spk.translate(cxDoor, cyDoor - 0.18, 0.64);
    vdBoltGeos.push(spk);
  }

  const doorChromeMesh = new THREE.Mesh(mergeBufferGeos(vdChromeGeos), brushedChromeMat);
  doorChromeMesh.castShadow = true;
  doorPivot.add(
    doorChromeMesh,
    new THREE.Mesh(mergeBufferGeos(vdDarkGeos), gunmetalSteelMat),
    new THREE.Mesh(mergeBufferGeos(vdBoltGeos), mirrorBoltMat),
    new THREE.Mesh(mergeBufferGeos(vdBrassGeos), goldAccentMat)
  );

  // Dual Chronometer Time-Lock Gauge Dials on Vault Door
  const gaugeMat = new THREE.MeshStandardMaterial({ map: getGaugeTexture(), roughness: 0.18, metalness: 0.2 });
  for (const dxDial of [-0.28, 0.28]) {
    const gFace = new THREE.Mesh(new THREE.CircleGeometry(0.155, 20), gaugeMat);
    gFace.position.set(cxDoor + dxDial, cyDoor + 0.58, 0.645);
    doorPivot.add(gFace);
  }

  // Thermal Drill Rig mounted on the front face of the Vault Door (hidden until [E] placed)
  const drillGroup = new THREE.Group();
  drillGroup.position.set(cxDoor + 0.35, 1.85, 0.68);
  drillGroup.visible = false;
  doorPivot.add(drillGroup);

  const drillBody = stdBox(0.62, 0.44, 0.78, 0xf97316, { roughness: 0.35, metalness: 0.55 });
  drillBody.position.z = 0.25;
  drillGroup.add(drillBody);

  const drillBit = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.55, 12), mirrorBoltMat);
  drillBit.rotation.x = -Math.PI / 2;
  drillBit.position.z = -0.14;
  drillGroup.add(drillBit);

  const hotSpotMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xf97316,
    emissiveIntensity: 3.2
  });
  const hotSpot = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 12), hotSpotMat);
  hotSpot.position.z = -0.22;
  drillGroup.add(hotSpot);

  const drillLight = new THREE.PointLight(0xfb923c, 0, 12, 1.8);
  drillLight.position.set(sx + 0.35, 2.15, vaultWallZ + 1.1);
  ctx.scene.add(drillLight);

  // Vault Interior Stainless Safe-Deposit Box Walls + Lighting + 4 Gleaming Gold Bullion Stacks ($280,000)
  registerInteriorLight(ctx, sx, 4.4, sz - 8.2, 0xfef08a, 3.6, 18);

  const lockerMat = new THREE.MeshStandardMaterial({
    map: getSafeDepositWallTexture(),
    roughness: 0.28,
    metalness: 0.78
  });
  const lockerGeos = [];
  const backLockers = new THREE.BoxGeometry(w - 1.4, 5.2, 0.32);
  backLockers.translate(sx, 2.86, backZ + 0.42);
  lockerGeos.push(backLockers);
  for (const side of [-1, 1]) {
    const sideLockers = new THREE.BoxGeometry(0.32, 5.2, 8.6);
    sideLockers.translate(sx + side * (w / 2 - 0.42), 2.86, sz - 8.3);
    lockerGeos.push(sideLockers);
  }
  bankIndoor.add(new THREE.Mesh(mergeBufferGeos(lockerGeos), lockerMat));

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.14,
    metalness: 0.96,
    emissive: 0xb45309,
    emissiveIntensity: 0.28,
    envMapIntensity: 1.9
  });
  const cartMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.75 });
  const cartGeos = [];

  const goldStacks = [];
  const stackPositions = [
    [sx - 4.4, sz - 6.8],
    [sx + 4.4, sz - 6.8],
    [sx - 4.4, sz - 10.2],
    [sx + 4.4, sz - 10.2]
  ];

  for (let i = 0; i < stackPositions.length; i++) {
    const [gx, gz] = stackPositions[i];
    const cg = new THREE.BoxGeometry(1.75, 0.62, 1.25);
    cg.translate(gx, 0.57, gz);
    cartGeos.push(cg);

    const stackGroup = new THREE.Group();
    stackGroup.position.set(gx, 0.92, gz);
    bankIndoor.add(stackGroup);

    const barsInst = new THREE.InstancedMesh(GOLD_BAR_GEO, goldMat, 18);
    let bi = 0;
    for (let layer = 0; layer < 3; layer++) {
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 3; col++) {
          _dummy.position.set((col - 1) * 0.34, layer * 0.115, (row - 0.5) * 0.56);
          _dummy.rotation.set(0, (layer % 2) * 0.04, 0);
          _dummy.scale.set(1, 1, 1);
          _dummy.updateMatrix();
          barsInst.setMatrixAt(bi++, _dummy.matrix);
        }
      }
    }
    barsInst.instanceMatrix.needsUpdate = true;
    stackGroup.add(barsInst);

    goldStacks.push({
      id: i,
      x: gx,
      z: gz,
      val: 70000,
      taken: false,
      mesh: stackGroup
    });
  }
  bankIndoor.add(new THREE.Mesh(mergeBufferGeos(cartGeos), cartMat));

  // 2 Armed Bank Security Guards positioned cleanly flanking the Vault Approach
  // (Zero overlap with QA bank_interior player at (bk.x - 2.2, bk.z + 5.8)!)
  const guards = [];
  const bg1 = spawnFootEnemy(ctx, 'guard', sx + 3.4, sz + 2.4);
  const bg2 = spawnFootEnemy(ctx, 'guard', sx - 3.4, sz - 1.8);
  for (const g of [bg1, bg2]) {
    if (g) {
      g.aggro = false;
      g.hostile = false;
      g.isIndoorGuard = true;
      g.yaw = Math.PI; // Soldier rig faces -Z when yaw=0, so yaw=Math.PI faces +Z toward lobby entrance!
      if (g.rig?.root) g.rig.root.rotation.y = g.yaw;
      guards.push(g);
    }
  }

  ctx.bank = {
    id: 'pacific_bank',
    name: 'PACIFIC STANDARD BANK',
    jaName: 'パシフィック・スタンダード中央銀行',
    x: sx,
    z: sz,
    doorX: sx,
    doorZ: vaultWallZ + 1.2,
    vaultX: sx,
    vaultZ: sz - 8.5,
    drilling: false,
    drillProg: 0,
    drillDuration: 13.5,
    vaultOpen: false,
    doorOpenAngle: 0,
    doorPivot,
    doorCol,
    drillGroup,
    drillBit,
    drillLight,
    alarmBeaconMat,
    goldStacks,
    cooldown: 0,
    guards
  };
}

// ----------------------------------------------------------------------------
// 8. Tequi-La-La Neon Nightclub — (0,2)
// ----------------------------------------------------------------------------
function buildTequiLaLaClub(ctx) {
  const { cx, cz } = blockCenter(0, 2);
  const sx = cx;
  const sz = cz + 33;
  const w = 24;
  const d = 20;
  const h = 6.0;

  const clubFloor = new THREE.MeshStandardMaterial({
    color: 0x090d16,
    roughness: 0.18,
    metalness: 0.35,
    envMapIntensity: 1.4
  });

  const clubShell = buildWalkableShell(ctx, {
    sx,
    sz,
    w,
    d,
    h,
    doorW: 4.6,
    wallCol: 0x0f172a,
    trimCol: 0x86198f,
    floorMat: clubFloor,
    mapCol: '#d946ef',
    signTitle: 'TEQUI-LA-LA // NIGHTCLUB',
    signSub: 'LIVE DJ • NEON LOUNGE • VIP BACKROOM',
    signBg: '#1e1b4b',
    signText: '#f0abfc',
    signAccent: '#22d3ee',
    signStyle: 'neon',
    lightCol: 0xe879f9,
    lightIntensity: 3.1,
    glassTint: 0x581c87
  });
  const group = clubShell.userData.indoorGroup;

  // Lit Colorful 4x4 Dancefloor Grid in Main Hall (indoor culled!)
  const dfCenterX = sx - 2.6;
  const dfCenterZ = sz + 3.2;
  const tilePalette = [0xd946ef, 0x06b6d4, 0x8b5cf6, 0xf43f5e, 0x3b82f6, 0xfacc15];
  for (let ix = 0; ix < 4; ix++) {
    for (let iz = 0; iz < 4; iz++) {
      const baseHex = tilePalette[(ix * 3 + iz) % tilePalette.length];
      const tMat = new THREE.MeshStandardMaterial({
        color: baseHex,
        emissive: baseHex,
        emissiveIntensity: 1.35,
        roughness: 0.14,
        metalness: 0.25
      });
      const tile = new THREE.Mesh(UNIT_BOX, tMat);
      tile.scale.set(1.72, 0.04, 1.72);
      tile.position.set(dfCenterX + (ix - 1.5) * 1.82, 0.28, dfCenterZ + (iz - 1.5) * 1.82);
      group.add(tile);
      ctx.danceTiles.push({ mat: tMat, phase: ix * 0.9 + iz * 1.3, paletteIdx: (ix + iz) % tilePalette.length, parentGroup: group });
    }
  }

  // DJ Booth & Equalizer Backdrop
  const djZ = sz - 1.2;
  const djCol = addWallCollider(ctx, dfCenterX, djZ, 3.8, 1.05, 1.2, 0x1e1b4b, {
    baseY: 0.26,
    emissive: 0x06b6d4,
    emissiveIntensity: 0.65,
    indoor: true
  }, '#a21caf');
  if (djCol?.mesh) group.add(djCol.mesh);

  // Glowing Bottle Bar Counter on Right Wing (loot: 28000, stars: 2)
  const barX = sx + 7.4;
  const barZ = sz + 2.8;
  buildCheckoutCounter(ctx, group, barX, barZ, 1.25, 7.6, 0x581c87, 0x22d3ee);

  // Instanced backlit neon bottles along right wall
  const bottleMat = new THREE.MeshStandardMaterial({
    roughness: 0.12,
    metalness: 0.2,
    emissive: 0xd946ef,
    emissiveIntensity: 0.65
  });
  const bottleInst = new THREE.InstancedMesh(CYL_12, bottleMat, 36);
  let bIdx = 0;
  for (let row = 0; row < 3; row++) {
    for (let s = 0; s < 12; s++) {
      _dummy.position.set(sx + w / 2 - 0.55, 1.35 + row * 0.62, barZ - 3.2 + s * 0.58);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(0.08, 0.36, 0.08);
      _dummy.updateMatrix();
      bottleInst.setMatrixAt(bIdx, _dummy.matrix);
      _col.setHex(tilePalette[(row + s) % tilePalette.length]);
      bottleInst.setColorAt(bIdx, _col);
      bIdx++;
    }
  }
  bottleInst.instanceMatrix.needsUpdate = true;
  if (bottleInst.instanceColor) bottleInst.instanceColor.needsUpdate = true;
  group.add(bottleInst);

  const bartender = createStoreClerk(ctx, barX + 1.35, barZ, -Math.PI / 2, 0xa21caf, 0xd4a373, group);
  const clubGuards = [];

  ctx.robStores.push({
    id: 'tequilala_bar',
    name: 'TEQUI-LA-LA BAR',
    jaName: 'テキーラ・ラ ネオンバー',
    kind: 'club',
    x: barX - 1.5,
    z: barZ,
    clerkX: barX + 1.35,
    clerkZ: barZ,
    loot: 28000,
    stars: 2,
    robbing: false,
    prog: 0,
    robProg: 0,
    intimidation: 0,
    cooldown: 0,
    clerk: bartender,
    guards: clubGuards
  });

  // VIP Backroom Partition + Smashable Safe Display Case ($45,000, stars: 3) + Armed Bouncer
  const vipWallZ = sz - 4.2;
  const vipWallL = addWallCollider(ctx, sx - 7.2, vipWallZ, 9.0, 3.2, 0.38, 0x3b0764, {
    baseY: 0.26,
    roughness: 0.45,
    indoor: true
  }, '#c026d3');
  if (vipWallL?.mesh) group.add(vipWallL.mesh);
  const vipWallR = addWallCollider(ctx, sx + 7.8, vipWallZ, 7.8, 3.2, 0.38, 0x3b0764, {
    baseY: 0.26,
    roughness: 0.45,
    indoor: true
  }, '#c026d3');
  if (vipWallR?.mesh) group.add(vipWallR.mesh);

  const vipStore = {
    id: 'tequilala_vip',
    name: 'TEQUI-LA-LA VIP VAULT',
    jaName: 'テキーラ・ラ VIPルーム金庫ケース',
    kind: 'vip_safe',
    x: sx + 3.2,
    z: sz - 7.4,
    stars: 3,
    cases: [],
    guards: clubGuards
  };

  buildSmashableDisplayCase(ctx, group, vipStore, sx + 3.2, sz - 7.4, {
    w: 2.0,
    d: 1.15,
    loot: 45000,
    itemKind: 'vip',
    pedCol: 0x1e1b4b,
    trimCol: 0xf43f5e,
    cushionCol: 0x3b0764,
    rimEmissive: 0xd946ef
  });

  const bouncer = spawnFootEnemy(ctx, 'guard', sx - 3.2, sz - 6.8);
  if (bouncer) {
    bouncer.aggro = false;
    bouncer.hostile = false;
    bouncer.isIndoorGuard = true;
    clubGuards.push(bouncer);
  }

  ctx.caseStores.push(vipStore);
}

// ----------------------------------------------------------------------------
// 9. Safehouse Garage (-180, -180) & 3 LS Customs Garages
// ----------------------------------------------------------------------------
function buildSafehouseAndRepairShops(ctx) {
  // A. Safehouse Hideout Garage & Drive-Through Loot Vault at (-180, -180)
  // Positioned cleanly in the block (1,1) alley corridor (north of Diner z=-167.75, south of skyscrapers z=-184.4)
  const shX = -180;
  const shZ = -180;
  const shGroup = new THREE.Group();
  ctx.scene.add(shGroup);

  ctx.interiorBounds.push({ minX: shX - 9, maxX: shX + 9, minZ: shZ - 4.4, maxZ: shZ + 9.2 });

  // Overhead clear-span Safehouse canopy spanning the alley bay (no road/alley-blocking colliders!)
  const canopy = stdBox(16.5, 0.55, 13.6, 0x1e293b, { roughness: 0.6, metalness: 0.45 });
  canopy.position.set(shX, 5.2, shZ + 2.2);
  shGroup.add(canopy);

  // Walk-in hideout garage alcove tucked between alley lane (z=-175.6) and Diner back wall (z=-168)
  addWallCollider(ctx, shX, shZ + 9.1, 16.0, 5.0, 0.42, 0x334155, { roughness: 0.75, indoor: true }, '#10b981');
  addWallCollider(ctx, shX - 7.8, shZ + 6.8, 0.42, 5.0, 4.6, 0x334155, { roughness: 0.75, indoor: true }, '#10b981');
  addWallCollider(ctx, shX + 7.8, shZ + 6.8, 0.42, 5.0, 4.6, 0x334155, { roughness: 0.75, indoor: true }, '#10b981');

  // Red tool chest, planning board & money counter table inside Safehouse alcove (indoor culled!)
  const shIndoor = createCullableIndoorGroup(ctx, shX, shZ + 6.0, 74);
  const toolChest = stdBox(2.4, 1.35, 0.75, 0xdc2626, { roughness: 0.35, metalness: 0.65 });
  toolChest.position.set(shX - 4.8, 0.68, shZ + 8.3);
  shIndoor.add(toolChest);

  const cashTable = stdBox(2.8, 0.88, 1.1, 0x475569, { roughness: 0.5, metalness: 0.4 });
  cashTable.position.set(shX + 3.8, 0.44, shZ + 8.1);
  shIndoor.add(cashTable);

  const shSignTex = makeSignTexture('SAFEHOUSE // HIDEOUT', 'AUTOMATIC LOOT LAUNDERING & HEAT CLEAR', '#064e3b', '#ecfdf5', '#34d399', 'neon');
  const shSignMat = new THREE.MeshStandardMaterial({
    map: shSignTex,
    emissiveMap: shSignTex,
    emissive: 0xffffff,
    emissiveIntensity: 1.2
  });
  for (const side of [-1, 1]) {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.25, 9.6), shSignMat);
    sign.position.set(shX + side * 8.2, 4.75, shZ);
    shGroup.add(sign);
  }

  // Glowing emerald loot-banking zone pad at (-180, -180)
  const shRingMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10b981,
    emissiveIntensity: 1.35,
    transparent: true,
    opacity: 0.55,
    roughness: 0.25
  });
  const shRing = new THREE.Mesh(new THREE.RingGeometry(4.2, 5.1, 32), shRingMat);
  shRing.rotation.x = -Math.PI / 2;
  shRing.position.set(shX, 0.055, shZ);
  shGroup.add(shRing);
  registerInteriorLight(ctx, shX, 4.4, shZ + 3.5, 0x6ee7b7, 2.4, 18);

  ctx.safehouse = {
    name: 'SAFEHOUSE GARAGE',
    jaName: 'セーフハウス隠れ家ガレージ',
    x: shX,
    z: shZ,
    radius: 8.2,
    ringMat: shRingMat,
    warnTimer: 0,
    healCooldown: 0
  };

  // B. 3 LS Customs Pay 'n' Spray Garages ([0, 180], [240, -120], [-240, 240])
  // High-clearance clear-span steel & neon pit-stop gantries with sidewalk corner towers
  // so NPC traffic & pursuing police never hit road-blocking walls!
  const lscLocations = [
    [0, 180],
    [240, -120],
    [-240, 240]
  ];
  const lscSignTex = makeSignTexture(
    'LOS SANTOS CUSTOMS',
    '$2,000 INSTANT REPAIR • METALLIC RESPRAY • -2★ CLEAR',
    '#0f172a',
    '#f8fafc',
    '#38bdf8',
    'neon'
  );
  const lscSignMat = new THREE.MeshStandardMaterial({
    map: lscSignTex,
    emissiveMap: lscSignTex,
    emissive: 0xffffff,
    emissiveIntensity: 1.3
  });

  for (let i = 0; i < lscLocations.length; i++) {
    const [rx, rz] = lscLocations[i];
    const g = new THREE.Group();
    ctx.scene.add(g);

    // 4 Sidewalk Corner Steel Truss Towers at +/-13.6m (completely outside 24m asphalt road!)
    const span = 13.6;
    const gantryH = 6.4;
    for (const sxOff of [-span, span]) {
      for (const szOff of [-6.8, 6.8]) {
        // Place tower only if off active road lanes
        const onZRoad = ROAD_COORDS.some((rc) => Math.abs((rz + szOff) - rc) < 12.2);
        const towerZ = onZRoad ? rz + Math.sign(szOff) * 13.6 : rz + szOff;
        const tower = stdBox(0.75, gantryH, 0.75, 0x1e293b, { roughness: 0.45, metalness: 0.75 });
        tower.position.set(rx + sxOff, gantryH / 2, towerZ);
        g.add(tower);

        const neonBar = stdBox(0.2, gantryH - 0.8, 0.2, 0x38bdf8, {
          emissive: 0x06b6d4,
          emissiveIntensity: 1.6,
          noShadow: true
        });
        neonBar.position.set(rx + sxOff - Math.sign(sxOff) * 0.42, gantryH / 2, towerZ);
        g.add(neonBar);
      }
    }

    // Clear-span overhead gantry truss & dual-sided illuminated LS Customs signs
    const crossBeam = stdBox(span * 2 + 1.2, 0.85, 2.2, 0x0f172a, { roughness: 0.4, metalness: 0.8 });
    crossBeam.position.set(rx, gantryH + 0.4, rz);
    g.add(crossBeam);

    for (const faceDir of [-1, 1]) {
      const sb = new THREE.Mesh(new THREE.BoxGeometry(15.5, 1.45, 0.18), lscSignMat);
      sb.position.set(rx, gantryH + 0.55, rz + faceDir * 1.18);
      if (faceDir < 0) sb.rotation.y = Math.PI;
      g.add(sb);
    }

    // Glowing Cyan/Amber Pay 'n' Spray Ground Bay Ring at (rx, rz)
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 1.45,
      transparent: true,
      opacity: 0.58,
      roughness: 0.2
    });
    const bayRing = new THREE.Mesh(new THREE.RingGeometry(4.8, 5.8, 36), ringMat);
    bayRing.rotation.x = -Math.PI / 2;
    bayRing.position.set(rx, 0.05, rz);
    g.add(bayRing);

    ctx.repairShops.push({
      id: `lsc_${i}`,
      name: 'LS CUSTOMS',
      jaName: 'ロスサントス・カスタム',
      x: rx,
      z: rz,
      radius: 8.4,
      price: 2000,
      cooldown: 0,
      playerInside: false,
      ringMat
    });
  }
}

// ----------------------------------------------------------------------------
// 10. LSPD Police Maverick Helicopter + Volumetric Spotlight Cone
// ----------------------------------------------------------------------------
function buildPoliceHelicopter(ctx) {
  const root = new THREE.Group();
  root.visible = false;
  ctx.scene.add(root);

  const navyMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.28, metalness: 0.65 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3, metalness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.52,
    roughness: 0.08,
    metalness: 0.5
  });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.85 });

  // Main Cabin Fuselage & White LSPD Livery Stripe
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.65, 3.8), navyMat);
  cabin.castShadow = true;
  root.add(cabin);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.48, 3.2), whiteMat);
  stripe.position.y = 0.05;
  root.add(stripe);

  // Sloped Aerodynamic Nose & Tinted Cockpit Canopy
  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.82, 1.15, 1.65), navyMat);
  nose.position.set(0, -0.2, 2.35);
  root.add(nose);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.95, 1.6), glassMat);
  canopy.position.set(0, 0.25, 2.05);
  canopy.rotation.x = 0.28;
  root.add(canopy);

  // Tapered Tail Boom & Vertical Stabilizer Fin
  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.58, 4.8), navyMat);
  boom.position.set(0, 0.22, -4.0);
  root.add(boom);

  const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.55, 0.95), whiteMat);
  tailFin.position.set(0, 0.72, -6.15);
  tailFin.rotation.x = -0.24;
  root.add(tailFin);

  // Twin Tubular Landing Skids & Struts
  for (const side of [-0.95, 0.95]) {
    const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 4.4, 10), metalMat);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(side, -1.35, 0.3);
    root.add(skid);

    for (const szOff of [-0.9, 1.2]) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.85, 8), metalMat);
      strut.position.set(side * 0.82, -1.0, szOff);
      strut.rotation.z = side * 0.32;
      root.add(strut);
    }
  }

  // Rotor Mast + Spinning 4-Blade Main Rotor + Motion-Blur Disc
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.62, 12), metalMat);
  mast.position.y = 1.08;
  root.add(mast);

  const mainRotor = new THREE.Group();
  mainRotor.position.y = 1.36;
  root.add(mainRotor);

  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.7 });
  for (let b = 0; b < 2; b++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.05, 0.34), bladeMat);
    blade.rotation.y = (b * Math.PI) / 2;
    mainRotor.add(blade);
  }
  const blurDisc = new THREE.Mesh(
    new THREE.CircleGeometry(4.8, 28),
    new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })
  );
  blurDisc.rotation.x = -Math.PI / 2;
  mainRotor.add(blurDisc);

  // Spinning Tail Rotor
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.18, 0.85, -6.2);
  const tBlade1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.55, 0.16), bladeMat);
  const tBlade2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 1.55), bladeMat);
  tailRotor.add(tBlade1, tBlade2);
  root.add(tailRotor);

  // Flashing Red/Blue Belly Strobe Beacon
  const strobeMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xef4444,
    emissiveIntensity: 2.5
  });
  const strobeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), strobeMat);
  strobeMesh.position.set(0, -0.88, -0.4);
  root.add(strobeMesh);

  // Gimbaled Belly Searchlight + Soft Fresnel Volumetric Spotlight Cone (Zero Screen Whiteout!)
  // Cone geometry built with apex at (0,0,0) extending 1.0 unit along +Z so .lookAt(target) + .scale.z = dist works cleanly!
  const coneGeo = new THREE.ConeGeometry(8.6, 1.0, 32, 1, true);
  coneGeo.translate(0, -0.5, 0);
  coneGeo.rotateX(-Math.PI / 2);

  const coneUniforms = {
    uColor: { value: new THREE.Color(0xdbeafe) },
    uOpacity: { value: 0.055 }
  };
  const coneMat = new THREE.ShaderMaterial({
    uniforms: coneUniforms,
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vAlongZ;
      void main() {
        vAlongZ = clamp(position.z, 0.0, 1.0);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vAlongZ;
      void main() {
        vec3 viewDir = normalize(-vViewPos);
        float ndv = clamp(abs(dot(normalize(vNormalView), viewDir)), 0.0, 1.0);
        float edgeFade = pow(ndv, 2.8);
        float topFade = smoothstep(0.0, 0.18, vAlongZ);
        float bottomFade = 1.0 - smoothstep(0.72, 1.0, vAlongZ);
        float camDistFade = smoothstep(5.5, 18.0, length(vViewPos));
        float alpha = uOpacity * edgeFade * topFade * bottomFade * camDistFade;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    depthWrite: false
  });
  coneMat.userData.noAO = true;

  const spotlightPivot = new THREE.Group();
  spotlightPivot.visible = false;
  spotlightPivot.userData.noAO = true;
  ctx.scene.add(spotlightPivot);

  const coneMesh = new THREE.Mesh(coneGeo, coneMat);
  coneMesh.userData.noAO = true;
  spotlightPivot.add(coneMesh);

  // Feathered Ground Light Circle Pool + Real Ground PointLight Illumination
  const groundMat = new THREE.MeshBasicMaterial({
    map: getSpotlightDiscTexture(),
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  groundMat.userData.noAO = true;
  const groundDisc = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), groundMat);
  groundDisc.rotation.x = -Math.PI / 2;
  groundDisc.position.y = 0.06;
  groundDisc.visible = false;
  groundDisc.userData.noAO = true;
  ctx.scene.add(groundDisc);

  const spotGroundLight = new THREE.PointLight(0xe0f2fe, 0, 26, 1.6);
  spotGroundLight.castShadow = false;
  ctx.scene.add(spotGroundLight);

  ctx.heli = {
    active: false,
    dead: false,
    root,
    mesh: root,
    mainRotor,
    tailRotor,
    strobeMat,
    spotlightPivot,
    coneMesh,
    coneMat,
    coneUniforms,
    groundDisc,
    groundMat,
    spotGroundLight,
    x: 0,
    y: 44,
    z: 0,
    vx: 0,
    vz: 0,
    yaw: 0,
    radius: 4.2,
    minX: 0,
    maxX: 0,
    minY: 42,
    maxY: 46,
    minZ: 0,
    maxZ: 0,
    hp: 240,
    maxHp: 240,
    hasLOS: false,
    respawnCooldown: 0,
    orbitAngle: 0,
    spotX: 0,
    spotZ: 0,
    burstTimer: 2.0
  };
}

// ============================================================================
// REQUIRED EXPORT 1: buildAllInteriors(ctx)
// ============================================================================
export function buildAllInteriors(ctx) {
  ctx.robStores = ctx.robStores || [];
  ctx.caseStores = ctx.caseStores || [];
  ctx.gunShops = ctx.gunShops || [];
  ctx.repairShops = ctx.repairShops || [];
  ctx.fuelPumps = ctx.fuelPumps || [];
  ctx.cashDrops = ctx.cashDrops || [];
  ctx.policeCars = ctx.policeCars || [];
  ctx.interiorLights = [];
  ctx.interiorBounds = [];
  ctx.rotatableLoot = [];
  ctx.danceTiles = [];

  // 1. 24/7 Supermarket at (3,3), (1,3), (4,2)
  const marketPads = [[3, 3], [1, 3], [4, 2]];
  for (let i = 0; i < marketPads.length; i++) {
    buildSupermarket(ctx, marketPads[i][0], marketPads[i][1], i);
  }

  // 2. RON Gas Station & Mart at (3,1), (0,4)
  const gasPads = [[3, 1], [0, 4]];
  for (let i = 0; i < gasPads.length; i++) {
    buildGasStation(ctx, gasPads[i][0], gasPads[i][1], i);
  }

  // 3. 24H Retro Diner at (1,1), (4,3)
  const dinerPads = [[1, 1], [4, 3]];
  for (let i = 0; i < dinerPads.length; i++) {
    buildRetroDiner(ctx, dinerPads[i][0], dinerPads[i][1], i);
  }

  // 4. Luxury Pawn & Watch at (2,1), (4,1)
  const pawnPads = [[2, 1], [4, 1]];
  for (let i = 0; i < pawnPads.length; i++) {
    buildPawnShop(ctx, pawnPads[i][0], pawnPads[i][1], i);
  }

  // 5. Vangelico Fine Jewelry at (2,3), (3,2)
  const jewelryPads = [[2, 3], [3, 2]];
  for (let i = 0; i < jewelryPads.length; i++) {
    buildVangelicoJewelry(ctx, jewelryPads[i][0], jewelryPads[i][1], i);
  }

  // 6. Ammu-Nation Gun Store at (1,4), (5,1)
  const gunPads = [[1, 4], [5, 1]];
  for (let i = 0; i < gunPads.length; i++) {
    buildAmmuNation(ctx, gunPads[i][0], gunPads[i][1], i);
  }

  // 7. Pacific Standard Central Bank at (2,2)
  buildPacificStandardBank(ctx);

  // 8. Tequi-La-La Neon Nightclub at (0,2)
  buildTequiLaLaClub(ctx);

  // 9. Safehouse Garage (-180,-180) + 3 LS Customs Garages
  buildSafehouseAndRepairShops(ctx);

  // 10. LSPD Police Maverick Helicopter
  buildPoliceHelicopter(ctx);
}

// ============================================================================
// REQUIRED EXPORT 2: beginCounterRobbery(ctx, store)
// ============================================================================
export function beginCounterRobbery(ctx, store) {
  if (!store || store.robbing) return false;
  if ((store.cooldown || 0) > 0) {
    ctx.callbacks?.addToast?.(`${store.jaName} は現在防犯ロック中だ（残り ${Math.ceil(store.cooldown)}秒）`, 'warn');
    return false;
  }

  store.robbing = true;
  store.prog = 0;
  store.robProg = 0;
  store.intimidation = 0;

  alertStoreGuards(store);
  playSFX(ctx, ['playAlarm', 'storeAlarm', 'alarm', 'playClick', 'click']);
  ctx.callbacks?.triggerWanted?.(store.stars || 2, `${store.jaName} 強盗`);
  ctx.callbacks?.addToast?.(
    `${store.jaName} レジ強盗開始！ カウンター付近に留まれ（発砲で店員を威嚇すると高速化！）`,
    'heist'
  );
  return true;
}

// ============================================================================
// REQUIRED EXPORT 3: smashDisplayCase(ctx, c, store)
// ============================================================================
export function smashDisplayCase(ctx, c, store) {
  if (!c || c.smashed) return false;
  const st = store || c.store;

  c.smashed = true;
  c.broken = true;
  c.cooldown = 110;
  if (c.glassMesh) c.glassMesh.visible = false;
  if (c.itemMesh) c.itemMesh.visible = false;
  if (c.shardsGroup) c.shardsGroup.visible = true;

  const val = c.loot || c.val || 18000;
  const P = ctx.player;
  if (P) {
    P.loot = (P.loot || 0) + val;
  }

  ctx.callbacks?.spawnParticles?.(c.x, c.y || 1.38, c.z, 0xbae6fd, 24, 5.8);
  ctx.callbacks?.popDmg?.(c.x, (c.y || 1.38) + 0.35, c.z, `+$${val.toLocaleString()}`, '#4ade80');
  ctx.callbacks?.triggerHitmarker?.(false);
  ctx.callbacks?.addToast?.(`${st?.jaName || 'ショーケース'} から +$${val.toLocaleString()} を強奪！`, 'loot');
  ctx.callbacks?.triggerWanted?.(c.stars || st?.stars || 3, st?.jaName || '高級品強奪');

  alertStoreGuards(st);
  playSFX(ctx, ['playGlassShatter', 'glassShatter', 'shatter']);
  playSFX(ctx, ['playAlarm', 'storeAlarm', 'alarm']);
  return true;
}

// ============================================================================
// REQUIRED EXPORT 4: detonateFuelPump(ctx, fp)
// ============================================================================
export function detonateFuelPump(ctx, fp) {
  if (!fp || fp.exploded) return false;

  fp.exploded = true;
  fp.dead = true;
  fp.cooldown = 75;
  fp.chainDelay = 0;
  if (fp.intactGroup) fp.intactGroup.visible = false;
  if (fp.wreckGroup) fp.wreckGroup.visible = true;

  ctx.screenShake = Math.max(ctx.screenShake || 0, 0.9);
  ctx.callbacks?.spawnParticles?.(fp.x, 1.3, fp.z, 0xf97316, 40, 12.0);

  if (typeof ctx.callbacks?.triggerExplosion === 'function') {
    ctx.callbacks.triggerExplosion(fp.x, 1.0, fp.z, 11.5, 150);
  } else {
    // Standalone blast fallback damaging nearby foot enemies & player
    const enemies = ctx.enemiesFoot || [];
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e || e.dead) continue;
      const d = Math.hypot(e.x - fp.x, e.z - fp.z);
      if (d < 11.0) {
        _v1.set(e.x - fp.x, 0.4, e.z - fp.z).normalize();
        _v2.set(e.x, 1.0, e.z);
        damageFootEnemy(ctx, e, Math.round(160 * (1 - d / 11.5)), false, _v2, _v1);
      }
    }
  }

  ctx.callbacks?.triggerWanted?.(2, 'RON ガソリンスタンド爆破');

  // Queue cinematic chain-reaction detonation on adjacent pumps within 8.5m
  const pumps = ctx.fuelPumps || [];
  for (let i = 0; i < pumps.length; i++) {
    const other = pumps[i];
    if (!other || other === fp || other.exploded || other.chainDelay > 0) continue;
    const dist = Math.hypot(other.x - fp.x, other.z - fp.z);
    if (dist < 8.5) {
      other.chainDelay = 0.24 + Math.random() * 0.14;
    }
  }

  return true;
}

// ============================================================================
// REQUIRED EXPORT 5: spillArmoredVanCash(ctx, van)
// ============================================================================
export function spillArmoredVanCash(ctx, van) {
  if (!van || van.cashSpilled) return false;
  van.cashSpilled = true;

  const yaw = van.yaw || 0;
  const backX = -Math.sin(yaw) * _carFwdSign;
  const backZ = -Math.cos(yaw) * _carFwdSign;

  const bagMat = new THREE.MeshStandardMaterial({
    color: 0x14532d,
    roughness: 0.65,
    metalness: 0.15
  });
  const strapMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0x22c55e,
    emissiveIntensity: 0.85,
    roughness: 0.3
  });

  const bagCount = 5;
  const perBag = 9000;
  for (let i = 0; i < bagCount; i++) {
    const spreadAng = (i - 2) * 0.48;
    const dist = 3.2 + (i % 2) * 0.85;
    const dirX = backX * Math.cos(spreadAng) - backZ * Math.sin(spreadAng);
    const dirZ = backX * Math.sin(spreadAng) + backZ * Math.cos(spreadAng);

    const dropPos = { x: van.x + dirX * dist, z: van.z + dirZ * dist };
    resolveCircleWalls(ctx, dropPos, 0.5, false);

    const bagGroup = new THREE.Group();
    bagGroup.position.set(dropPos.x, 0.28, dropPos.z);

    const duffle = new THREE.Mesh(UNIT_BOX, bagMat);
    duffle.scale.set(0.58, 0.34, 0.38);
    duffle.castShadow = true;
    bagGroup.add(duffle);

    const strap = new THREE.Mesh(UNIT_BOX, strapMat);
    strap.scale.set(0.14, 0.37, 0.41);
    bagGroup.add(strap);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.56, 18),
      new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.22;
    bagGroup.add(ring);

    ctx.scene.add(bagGroup);
    ctx.cashDrops.push({
      mesh: bagGroup,
      x: dropPos.x,
      y: 0.28,
      z: dropPos.z,
      val: perBag,
      bobPhase: i * 1.1,
      ttl: 140
    });
  }

  ctx.callbacks?.spawnParticles?.(van.x + backX * 2.6, 1.1, van.z + backZ * 2.6, 0x4ade80, 28, 6.5);
  ctx.callbacks?.addToast?.('現金輸送車の後部扉を突破！ 散乱した現金バッグを回収せよ ($45,000)', 'loot');
  ctx.callbacks?.triggerWanted?.(3, 'GRUPPE SECHS 現金輸送車襲撃');
  playSFX(ctx, ['playCash', 'cash', 'playAlarm', 'alarm']);
  return true;
}

// ----------------------------------------------------------------------------
// Shared Nearest-Action Resolver for [E] & [F] HUD Prompts and Handlers
// ----------------------------------------------------------------------------
function findNearestEnterableCar(ctx, px, pz, maxDist = 4.35) {
  let best = null;
  let bestD2 = maxDist * maxDist;

  const checkList = (arr, isPoliceArr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!v || v.dead || v.exploded || (v.hp !== undefined && v.hp <= 0)) continue;
      const d2 = (v.x - px) * (v.x - px) + (v.z - pz) * (v.z - pz);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = { car: v, fromPolice: isPoliceArr };
      }
    }
  };

  checkList(ctx.vehicles, false);
  checkList(ctx.policeCars, true);
  return best;
}

function findBestFootAction(ctx) {
  const P = ctx.player;
  if (!P || P.dead || P.wasted || P.busted) return null;

  const px = P.x;
  const pz = P.z;

  // 1. Pacific Standard Bank Gold Bullion Pickup
  const bank = ctx.bank;
  if (bank && bank.vaultOpen) {
    for (let i = 0; i < bank.goldStacks.length; i++) {
      const g = bank.goldStacks[i];
      if (g.taken) continue;
      const d = Math.hypot(px - g.x, pz - g.z);
      if (d < 3.2) {
        return {
          type: 'gold',
          target: g,
          prompt: `[E] 金塊を回収 (+$${g.val.toLocaleString()})`
        };
      }
    }
  }

  // 2. Pacific Standard Bank Thermal Drill Placement
  if (bank && !bank.vaultOpen) {
    const dDoor = Math.hypot(px - bank.doorX, pz - bank.doorZ);
    if (dDoor < 3.8) {
      if (bank.drilling) {
        return {
          type: 'drilling_status',
          prompt: `サーマルドリル掘削中... (${Math.floor(bank.drillProg * 100)}%)`
        };
      }
      if ((bank.cooldown || 0) <= 0) {
        return {
          type: 'place_drill',
          target: bank,
          prompt: '[E] サーマルドリルを設置 ($280,000)'
        };
      }
    }
  }

  // 3. Ammu-Nation Gun & Vehicle Shop
  const gunShops = ctx.gunShops || [];
  for (let i = 0; i < gunShops.length; i++) {
    const gs = gunShops[i];
    const d = Math.min(Math.hypot(px - gs.x, pz - gs.z), Math.hypot(px - gs.clerkX, pz - gs.clerkZ));
    if (d < 4.5) {
      return {
        type: 'gun_shop',
        target: gs,
        prompt: '[E] AMMU-NATION ショップを開く'
      };
    }
  }

  // 4. Counter Robbery Stores
  const robStores = ctx.robStores || [];
  for (let i = 0; i < robStores.length; i++) {
    const st = robStores[i];
    const d = Math.min(Math.hypot(px - st.x, pz - st.z), Math.hypot(px - st.clerkX, pz - st.clerkZ));
    if (d < 4.2) {
      if (st.robbing) {
        return {
          type: 'robbing_status',
          prompt: `レジ強盗進行中... (${Math.floor((st.prog || 0) * 100)}%) — 発砲で威嚇加速！`
        };
      }
      if ((st.cooldown || 0) <= 0) {
        return {
          type: 'rob_counter',
          target: st,
          prompt: `[E] レジ強盗を開始 ($${st.loot.toLocaleString()})`
        };
      }
      return {
        type: 'cooldown_status',
        prompt: `${st.jaName} // 防犯ロック中 (${Math.ceil(st.cooldown)}s)`
      };
    }
  }

  // 5. Quick Display Case Smash with [E] when standing right beside case
  const caseStores = ctx.caseStores || [];
  let bestCase = null;
  let bestCaseStore = null;
  let bestCaseDist = 2.55;
  for (let i = 0; i < caseStores.length; i++) {
    const cs = caseStores[i];
    for (let j = 0; j < cs.cases.length; j++) {
      const c = cs.cases[j];
      if (c.smashed) continue;
      const dc = Math.hypot(px - c.x, pz - c.z);
      if (dc < bestCaseDist) {
        bestCaseDist = dc;
        bestCase = c;
        bestCaseStore = cs;
      }
    }
  }
  if (bestCase) {
    return {
      type: 'smash_case',
      target: bestCase,
      store: bestCaseStore,
      prompt: `[E] ショーケースを破壊して強奪 (+$${bestCase.loot.toLocaleString()})`
    };
  }

  return null;
}

// ============================================================================
// REQUIRED EXPORT 6: handleInteractE(ctx)
// ============================================================================
export function handleInteractE(ctx) {
  const P = ctx.player;
  if (!P || P.dead || P.wasted || P.busted || getPlayerCar(P)) return false;

  const act = findBestFootAction(ctx);
  if (!act) return false;

  if (act.type === 'gun_shop') {
    playSFX(ctx, ['playClick', 'uiClick', 'click']);
    ctx.callbacks?.openShop?.(act.target);
    return true;
  }

  if (act.type === 'place_drill') {
    const bank = act.target;
    bank.drilling = true;
    bank.drillProg = 0;
    if (bank.drillGroup) bank.drillGroup.visible = true;
    alertStoreGuards(bank);
    playSFX(ctx, ['playDrill', 'thermalDrill', 'drill', 'playAlarm', 'alarm']);
    ctx.callbacks?.triggerWanted?.(4, 'パシフィック銀行 大金庫襲撃');
    ctx.callbacks?.showBanner?.(
      'PACIFIC STANDARD HEIST',
      'サーマルドリル稼働開始！ 大金庫扉が貫通するまでロビーを死守せよ！',
      'heist'
    );
    return true;
  }

  if (act.type === 'gold') {
    const g = act.target;
    const bank = ctx.bank;
    g.taken = true;
    if (g.mesh) g.mesh.visible = false;
    P.loot = (P.loot || 0) + g.val;

    ctx.callbacks?.spawnParticles?.(g.x, 1.15, g.z, 0xfacc15, 18, 4.2);
    ctx.callbacks?.popDmg?.(g.x, 1.5, g.z, `+$${g.val.toLocaleString()}`, '#facc15');
    ctx.callbacks?.addToast?.(`金塊インゴットを回収！ +$${g.val.toLocaleString()} (未洗浄ルート)`, 'loot');
    ctx.callbacks?.triggerWanted?.(5, 'パシフィック銀行 金塊強奪');
    playSFX(ctx, ['playCash', 'cash', 'pickup', 'playClick', 'click']);

    if (bank && bank.goldStacks.every((s) => s.taken)) {
      bank.cooldown = 150;
      ctx.callbacks?.showBanner?.(
        'VAULT CLEARED // $280,000 強奪完了！',
        '裏路地で警察の視界(LOS)を切り、セーフハウスへ逃走して資金洗浄せよ！',
        'loot'
      );
    }
    return true;
  }

  if (act.type === 'rob_counter') {
    return beginCounterRobbery(ctx, act.target);
  }

  if (act.type === 'smash_case') {
    return smashDisplayCase(ctx, act.target, act.store);
  }

  return false;
}

// ============================================================================
// REQUIRED EXPORT 7: handleEnterExitVehicle(ctx)
// ============================================================================
export function handleEnterExitVehicle(ctx) {
  const P = ctx.player;
  if (!P || P.dead || P.wasted || P.busted) return false;
  if (P.ragdoll || P.knockdown || (P.ragdollTimer && P.ragdollTimer > 0)) return false;

  const pMesh = P.mesh || getRigRoot(P.rig) || P.group || null;
  const curCar = getPlayerCar(P);

  // 1. Exit Current Vehicle Safely Beside Door
  if (curCar) {
    const yaw = curCar.yaw || 0;
    const fx = Math.sin(yaw) * _carFwdSign;
    const fz = Math.cos(yaw) * _carFwdSign;
    const rx = fz;
    const rz = -fx;

    const candidates = [
      { x: curCar.x - rx * 2.15, z: curCar.z - rz * 2.15 },
      { x: curCar.x + rx * 2.15, z: curCar.z + rz * 2.15 },
      { x: curCar.x - fx * 3.3, z: curCar.z - fz * 3.3 },
      { x: curCar.x + fx * 3.3, z: curCar.z + fz * 3.3 }
    ];

    let chosen = candidates[0];
    for (let i = 0; i < candidates.length; i++) {
      const c = { x: candidates[i].x, z: candidates[i].z };
      const preX = c.x;
      const preZ = c.z;
      resolveCircleWalls(ctx, c, 0.56, false);
      if (Math.hypot(c.x - preX, c.z - preZ) < 0.08) {
        chosen = c;
        break;
      }
      if (i === 0) chosen = c;
    }

    P.x = chosen.x;
    P.z = chosen.z;
    P.y = 0;
    P.vx = (curCar.vx || 0) * 0.22;
    P.vz = (curCar.vz || 0) * 0.22;

    curCar.isPlayer = false;
    curCar.driver = null;
    curCar.vx = (curCar.vx || 0) * 0.65;
    curCar.vz = (curCar.vz || 0) * 0.65;
    if (typeof curCar.speed === 'number') curCar.speed *= 0.65;

    setPlayerCar(P, null);
    if (pMesh) {
      pMesh.visible = true;
      pMesh.position.set(P.x, P.y || 0, P.z);
    }

    playSFX(ctx, ['playDoor', 'carDoor', 'door', 'playClick', 'click']);
    return true;
  }

  // 2. Enter Nearest Parked / Slow Traffic / Commandeered Police Vehicle
  const found = findNearestEnterableCar(ctx, P.x, P.z, 4.35);
  if (!found) return false;

  const v = found.car;
  const spd = Math.max(Math.hypot(v.vx || 0, v.vz || 0), Math.abs(v.speed || 0));
  if (spd > 13.5) {
    ctx.callbacks?.addToast?.('車両の速度が速すぎて乗り込めない！', 'warn');
    return false;
  }

  if (found.fromPolice) {
    const idx = ctx.policeCars.indexOf(v);
    if (idx !== -1) ctx.policeCars.splice(idx, 1);
    if (!ctx.vehicles.includes(v)) ctx.vehicles.push(v);
    v.isPolicePlayer = true;
    ctx.callbacks?.triggerWanted?.(Math.max(P.wanted || 0, 2), 'LSPD パトカー強奪');
    ctx.callbacks?.addToast?.(`${v.name || 'LSPD パトカー'} を強奪した！`, 'heist');
  } else if (v.isTraffic || v.npc || v.driver === 'npc') {
    v.isTraffic = false;
    v.npc = false;
    ctx.callbacks?.addToast?.(`${v.name || v.spec?.name || '車両'} をカージャックした！`, 'info');
    // Witnessed carjacking near police triggers ★1
    const nearCop = (ctx.policeCars || []).some((c) => !c.dead && Math.hypot(c.x - v.x, c.z - v.z) < 42);
    if (nearCop && (P.wanted || 0) < 1) {
      ctx.callbacks?.triggerWanted?.(1, '車両強奪 (GTA)');
    }
  }

  v.isPlayer = true;
  v.driver = 'player';
  P.x = v.x;
  P.z = v.z;
  P.yaw = v.yaw || 0;
  P.vx = 0;
  P.vz = 0;
  setPlayerCar(P, v);

  if (pMesh) pMesh.visible = false;
  playSFX(ctx, ['playDoor', 'carDoor', 'door', 'playClick', 'click']);
  return true;
}

// ============================================================================
// REQUIRED EXPORT 8: getActiveInteractionPrompt(ctx)
// ============================================================================
export function getActiveInteractionPrompt(ctx) {
  const P = ctx.player;
  if (!P || P.dead || P.wasted || P.busted) return null;

  const curCar = getPlayerCar(P);
  if (curCar) {
    // Check LS Customs bay prompt
    const shops = ctx.repairShops || [];
    for (let i = 0; i < shops.length; i++) {
      const sh = shops[i];
      if (Math.hypot(P.x - sh.x, P.z - sh.z) < sh.radius) {
        if (getPlayerMoney(ctx) < sh.price) {
          return `LS CUSTOMS // 資金不足 ($${sh.price.toLocaleString()} 必要)`;
        }
        return sh.cooldown > 0 ? 'LS CUSTOMS // 整備完了！ 安全運転でどうぞ' : 'LS CUSTOMS // 車体修理・メタリック塗装 ($2,000)';
      }
    }
    if (ctx.safehouse && (P.loot || 0) > 0 && Math.hypot(P.x - ctx.safehouse.x, P.z - ctx.safehouse.z) < ctx.safehouse.radius) {
      if (P.spotted) return 'SAFEHOUSE // 警察の視界(LOS)を切ってから再進入せよ！';
    }
    return null;
  }

  const footAct = findBestFootAction(ctx);
  if (footAct) return footAct.prompt;

  const nearCar = findNearestEnterableCar(ctx, P.x, P.z, 4.35);
  if (nearCar) {
    const carSpd = Math.max(Math.hypot(nearCar.car.vx || 0, nearCar.car.vz || 0), Math.abs(nearCar.car.speed || 0));
    if (carSpd <= 13.5) {
      const label = nearCar.car.name || nearCar.car.spec?.name || 'VEHICLE';
      return `[F] ${label} に乗車`;
    }
  }

  return null;
}

// ============================================================================
// REQUIRED EXPORT 9: spawnPoliceCar(ctx, kind)
// ============================================================================
function attachFallbackLightbarIfNeeded(vis, mesh, kind) {
  let sirenRed = vis?.lightL?.material || vis?.sirenRed || null;
  let sirenBlue = vis?.lightR?.material || vis?.sirenBlue || null;

  if (!sirenRed && !sirenBlue && !vis?.lightbar && !mesh.getObjectByName?.('lspd_lightbar')) {
    const bar = new THREE.Group();
    bar.name = 'lspd_lightbar';
    bar.position.set(0, kind === 'swat' ? 2.18 : kind === 'interceptor' ? 1.22 : 1.52, -0.08);

    const center = stdBox(0.28, 0.10, 0.22, 0xf8fafc, {
      roughness: 0.15,
      metalness: 0.75,
      emissive: 0xffffff,
      emissiveIntensity: 1.4,
      noShadow: true
    });
    bar.add(center);

    sirenRed = new THREE.MeshStandardMaterial({
      color: 0xff1630,
      emissive: 0xff0a24,
      emissiveIntensity: 3.6,
      roughness: 0.12
    });
    sirenBlue = new THREE.MeshStandardMaterial({
      color: 0x1d8cf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.3,
      roughness: 0.12
    });
    const redDome = new THREE.Mesh(UNIT_BOX, sirenRed);
    redDome.scale.set(0.48, 0.11, 0.22);
    redDome.position.x = -0.38;
    bar.add(redDome);

    const blueDome = new THREE.Mesh(UNIT_BOX, sirenBlue);
    blueDome.scale.set(0.48, 0.11, 0.22);
    blueDome.position.x = 0.38;
    bar.add(blueDome);

    mesh.add(bar);
  }

  // Crisp Additive Roof Strobe Bloom Boxes (vivid red/blue emergency flash visible from afar)
  const roofY = vis?.lightL?.parent?.position?.y || (kind === 'swat' ? 2.20 : kind === 'interceptor' ? 1.24 : 1.54);
  const roofZ = vis?.lightL?.parent?.position?.z ?? -0.06;
  const glowTex = getSirenGlowTexture();

  const roofRedHaloMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: 0xff1430,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  roofRedHaloMat.userData.noAO = true;

  const roofBlueHaloMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: 0x1878ff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  roofBlueHaloMat.userData.noAO = true;

  const haloGroup = new THREE.Group();
  haloGroup.position.set(0, roofY + 0.06, roofZ);
  haloGroup.userData.noAO = true;

  const redHaloBox = new THREE.Mesh(UNIT_BOX, roofRedHaloMat);
  redHaloBox.scale.set(0.72, 0.26, 0.44);
  redHaloBox.position.x = -0.38;
  redHaloBox.userData.noAO = true;
  haloGroup.add(redHaloBox);

  const blueHaloBox = new THREE.Mesh(UNIT_BOX, roofBlueHaloMat);
  blueHaloBox.scale.set(0.72, 0.26, 0.44);
  blueHaloBox.position.x = 0.38;
  blueHaloBox.userData.noAO = true;
  haloGroup.add(blueHaloBox);

  mesh.add(haloGroup);
  return { sirenRed, sirenBlue, roofRedHaloMat, roofBlueHaloMat };
}

function attachPoliceTireSystem(ctx, cop, vis, mesh, kind) {
  const trackX = kind === 'swat' ? 1.04 : 0.94;
  const wheelR = kind === 'swat' ? 0.46 : 0.38;
  const wbF = kind === 'swat' ? 1.62 : 1.40;
  const wbR = kind === 'swat' ? 1.58 : 1.36;
  // Local vehicle space: -Z is front nose (_carFwdSign = -1), +Z is rear
  const localOffsets = [
    { x: -trackX, y: wheelR, z: -wbF }, // 0: FL
    { x: trackX, y: wheelR, z: -wbF },  // 1: FR
    { x: -trackX, y: wheelR, z: wbR },  // 2: RL
    { x: trackX, y: wheelR, z: wbR }    // 3: RR
  ];

  const wheelNodes = [null, null, null, null];
  const candNodes = vis?.wheels || vis?.wheelNodes || vis?.allWheels || [];
  if (Array.isArray(candNodes) && candNodes.length >= 4) {
    for (let i = 0; i < 4; i++) wheelNodes[i] = candNodes[i] || null;
  } else if (mesh?.traverse) {
    const names = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
    for (let i = 0; i < 4; i++) {
      wheelNodes[i] = mesh.getObjectByName?.(names[i]) || null;
    }
  }

  const existingTires = Array.isArray(vis?.tires) && vis.tires.length === 4 ? vis.tires : null;
  const tires = existingTires || [0, 1, 2, 3].map((idx) => ({
    idx,
    burst: false,
    radius: kind === 'swat' ? 0.48 : 0.42
  }));
  for (let i = 0; i < 4; i++) {
    tires[i].idx = i;
    if (tires[i].burst === undefined) tires[i].burst = false;
    if (!tires[i].radius) tires[i].radius = kind === 'swat' ? 0.48 : 0.42;
    tires[i].localX = localOffsets[i].x;
    tires[i].localY = localOffsets[i].y;
    tires[i].localZ = localOffsets[i].z;
    if (!tires[i].wheelNode && wheelNodes[i]) tires[i].wheelNode = wheelNodes[i];
  }

  cop.tires = tires;
  if (vis && !vis.isObject3D) vis.tires = tires;

  const nativeGetPos = typeof vis?.getTireWorldPos === 'function' ? vis.getTireWorldPos.bind(vis) : null;
  cop.getTireWorldPos = function getTireWorldPos(idx, outVec = new THREE.Vector3()) {
    const t = tires[idx];
    if (!t) return outVec.set(cop.x, 0.38, cop.z);
    if (nativeGetPos) {
      const r = nativeGetPos(idx, outVec);
      if (r && Number.isFinite(r.x)) return r;
    }
    const wNode = t.wheelNode;
    if (wNode && wNode.getWorldPosition) {
      mesh?.updateMatrixWorld?.(true);
      return wNode.getWorldPosition(outVec);
    }
    const cy = Math.cos(cop.yaw || 0);
    const sy = Math.sin(cop.yaw || 0);
    const lx = t.localX;
    const lz = t.localZ * (-_carFwdSign);
    outVec.set(
      cop.x + lx * cy + lz * sy,
      (cop.y || 0) + t.localY,
      cop.z - lx * sy + lz * cy
    );
    return outVec;
  };

  cop.punctureTire = function punctureTire(tireIdx, hitPos = null) {
    const t = tires[tireIdx];
    if (!t || t.burst) return false;

    if (typeof VehiclesMod.punctureVehicleTire === 'function') {
      try {
        VehiclesMod.punctureVehicleTire(cop, tireIdx, hitPos);
      } catch (_) {}
    }
    t.burst = true;

    const wNode = t.wheelNode;
    if (wNode && !t._deflatedVis) {
      t._deflatedVis = true;
      t._origScale = wNode.scale.clone();
      wNode.scale.set(t._origScale.x * 1.08, t._origScale.y * 0.64, t._origScale.z * 0.84);
    }

    const wp = hitPos || cop.getTireWorldPos(tireIdx, _v2);
    ctx.callbacks?.spawnParticles?.(wp.x, wp.y, wp.z, 0xe2e8f0, 14, 5.4);
    ctx.callbacks?.spawnParticles?.(wp.x, wp.y, wp.z, 0xfbbf24, 9, 6.2);
    ctx.callbacks?.popDmg?.(wp.x, wp.y + 0.32, wp.z, 'TIRE BURST!', '#fb923c');
    playSFX(ctx, ['tireBurst', 'glassShatter', 'shatter', 'explosion'], 0.45);

    // Immediate yaw twitch when a tire blows at speed
    if ((cop.speed || 0) > 6) {
      cop.yaw += (tireIdx % 2 === 0 ? 1 : -1) * 0.11;
    }
    return true;
  };

  cop.repairTires = function repairTires() {
    if (typeof VehiclesMod.repairVehicleTires === 'function') {
      try {
        VehiclesMod.repairVehicleTires(cop);
      } catch (_) {}
    }
    for (let i = 0; i < 4; i++) {
      const t = tires[i];
      t.burst = false;
      if (t._deflatedVis && t.wheelNode && t._origScale) {
        t.wheelNode.scale.copy(t._origScale);
        t._deflatedVis = false;
      }
    }
    if (cop.vis?.chassis) cop.vis.chassis.rotation.set(0, 0, 0);
  };
}

export function spawnPoliceCar(ctx, kind = 'cruiser') {
  const P = ctx.player || { x: 0, z: 0, vx: 0, vz: 0 };
  const spec = POLICE_SPECS[kind] || POLICE_SPECS.cruiser;

  // Choose a valid road spawn point 100m..200m from player
  let spawnX = 0;
  let spawnZ = 120;
  let spawnYaw = 0;
  let foundSpot = false;

  for (let attempt = 0; attempt < 22; attempt++) {
    const alongX = Math.random() < 0.5;
    const roadCoord = ROAD_COORDS[Math.floor(Math.random() * ROAD_COORDS.length)];
    const otherCoord = (Math.random() * 2 - 1) * (CITY_HALF - 24);
    const laneOffset = (Math.random() < 0.5 ? -1 : 1) * 4.8;

    const tx = alongX ? otherCoord : roadCoord + laneOffset;
    const tz = alongX ? roadCoord + laneOffset : otherCoord;
    const dist = Math.hypot(tx - P.x, tz - P.z);

    if (dist >= 100 && dist <= 200) {
      const testEnt = { x: tx, z: tz };
      const preX = tx;
      const preZ = tz;
      resolveCircleWalls(ctx, testEnt, 2.2, false);
      if (Math.hypot(testEnt.x - preX, testEnt.z - preZ) < 0.15) {
        spawnX = tx;
        spawnZ = tz;
        const dirToP = Math.atan2((P.x - tx) * _carFwdSign, (P.z - tz) * _carFwdSign);
        spawnYaw = dirToP;
        foundSpot = true;
        break;
      }
    }
  }

  if (!foundSpot) {
    const roadCoord = ROAD_COORDS[3];
    spawnX = roadCoord + 4.8;
    spawnZ = Math.max(-CITY_HALF + 30, Math.min(CITY_HALF - 30, P.z + (P.z > 0 ? -145 : 145)));
    spawnYaw = Math.atan2((P.x - spawnX) * _carFwdSign, (P.z - spawnZ) * _carFwdSign);
  }

  const vis = createCarVisual(spec, ctx.assets, {
    isPolice: true,
    police: true,
    isSwat: kind === 'swat',
    lightbar: true,
    policeKind: kind,
    livery: kind === 'interceptor' ? 'interceptor' : 'lspd',
    col: spec.col,
    accentCol: spec.trim
  });

  const mesh = vis?.root || vis?.group || vis?.mesh || (vis?.isObject3D ? vis : new THREE.Group());
  mesh.position.set(spawnX, 0, spawnZ);
  mesh.rotation.y = spawnYaw;
  ctx.scene.add(mesh);

  const fallbackSiren = attachFallbackLightbarIfNeeded(vis, mesh, kind);

  // Soft Red/Blue Police Siren Asphalt Ground Reflection Pools (Shared SIREN_POOL_GEO, AdditiveBlending)
  const sirenGroundGroup = new THREE.Group();
  sirenGroundGroup.position.y = 0.045;
  sirenGroundGroup.userData.noAO = true;

  const glowTex = getSirenGlowTexture();
  const sirenGlowRedMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: 0xff1430,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  sirenGlowRedMat.userData.noAO = true;

  const sirenGlowBlueMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: 0x1878ff,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  sirenGlowBlueMat.userData.noAO = true;

  const redPool = new THREE.Mesh(SIREN_POOL_GEO, sirenGlowRedMat);
  redPool.rotation.x = -Math.PI / 2;
  redPool.position.set(-2.15, 0, 0);
  redPool.userData.noAO = true;
  sirenGroundGroup.add(redPool);

  const bluePool = new THREE.Mesh(SIREN_POOL_GEO, sirenGlowBlueMat);
  bluePool.rotation.x = -Math.PI / 2;
  bluePool.position.set(2.15, 0, 0);
  bluePool.userData.noAO = true;
  sirenGroundGroup.add(bluePool);
  mesh.add(sirenGroundGroup);

  const cop = {
    ...(vis && !vis.isObject3D ? vis : {}),
    id: `lspd_${_policeIdSeq++}`,
    spec,
    name: spec.name,
    kind,
    policeKind: kind,
    isPolice: true,
    vis,
    mesh,
    root: mesh,
    x: spawnX,
    y: 0,
    z: spawnZ,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spawnYaw,
    speed: 0,
    steer: 0,
    gear: 1,
    rpm: 1200,
    pitchVis: 0,
    rollVis: 0,
    nitro: 1.0,
    col: spec.col,
    hp: spec.hp,
    maxHp: spec.hp,
    dead: false,
    exploded: false,
    radius: kind === 'swat' ? 2.3 : 2.0,
    w: 2.1,
    l: 4.7,
    h: kind === 'swat' ? 2.3 : 1.55,
    hasLOS: false,
    fwdX: Math.sin(spawnYaw) * _carFwdSign,
    fwdZ: Math.cos(spawnYaw) * _carFwdSign,
    visionRange: 95,
    visionHalfAngle: (55 * Math.PI) / 180,
    sirenPhase: Math.random() * 6.28,
    sirenRedMat: fallbackSiren.sirenRed,
    sirenBlueMat: fallbackSiren.sirenBlue,
    roofRedHaloMat: fallbackSiren.roofRedHaloMat,
    roofBlueHaloMat: fallbackSiren.roofBlueHaloMat,
    sirenGlowRedMat,
    sirenGlowBlueMat,
    swatDeployed: false,
    parkedTactical: false,
    parkTimer: 0,
    crewDeployed: false,
    blockAngleSign: Math.random() < 0.5 ? -1 : 1,
    driveByTimer: 0.7 + Math.random() * 0.7,
    _playerHitCd: 0,
    _rimSparkAcc: 0,
    stuckTimer: 0,
    reverseTimer: 0,
    searchX: P.x,
    searchZ: P.z,
    searchTimer: 0
  };

  attachPoliceTireSystem(ctx, cop, vis, mesh, kind);
  ctx.policeCars.push(cop);
  return cop;
}

// ----------------------------------------------------------------------------
// Internal Sub-Updaters Called by updateHeistsAndPolice
// ----------------------------------------------------------------------------
function calibrateVehicleForwardSign(ctx) {
  if (_carFwdCalibrated) return;
  const cars = ctx.vehicles;
  if (!Array.isArray(cars)) return;
  for (let i = 0; i < cars.length; i++) {
    const v = cars[i];
    if (!v || v.yaw === undefined) continue;
    const spd2 = (v.vx || 0) * (v.vx || 0) + (v.vz || 0) * (v.vz || 0);
    if (spd2 > 9.0) {
      const dot = (v.vx || 0) * Math.sin(v.yaw) + (v.vz || 0) * Math.cos(v.yaw);
      if (Math.abs(dot) > 1.2) {
        _carFwdSign = dot >= 0 ? 1 : -1;
        _carFwdCalibrated = true;
        return;
      }
    }
  }
}

function isPointInsideRoofedInterior(ctx, x, z) {
  const bounds = ctx.interiorBounds;
  if (!bounds) return false;
  for (let i = 0; i < bounds.length; i++) {
    const b = bounds[i];
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) return true;
  }
  return false;
}

function nearestRoadWaypoint(fromX, fromZ, goalX, goalZ) {
  // Snap onto nearest NS or EW avenue intersection leading cleanly toward goal
  let bestRoadX = ROAD_COORDS[0];
  let bestDX = Infinity;
  for (let i = 0; i < ROAD_COORDS.length; i++) {
    const d = Math.abs(fromX - ROAD_COORDS[i]);
    if (d < bestDX) {
      bestDX = d;
      bestRoadX = ROAD_COORDS[i];
    }
  }
  let bestRoadZ = ROAD_COORDS[0];
  let bestDZ = Infinity;
  for (let i = 0; i < ROAD_COORDS.length; i++) {
    const d = Math.abs(fromZ - ROAD_COORDS[i]);
    if (d < bestDZ) {
      bestDZ = d;
      bestRoadZ = ROAD_COORDS[i];
    }
  }

  if (bestDX < bestDZ) {
    // Currently near North-South avenue bestRoadX: drive toward goalZ intersection
    let targetZ = bestRoadZ;
    let minGoalDZ = Infinity;
    for (let i = 0; i < ROAD_COORDS.length; i++) {
      const d = Math.abs(goalZ - ROAD_COORDS[i]);
      if (d < minGoalDZ) {
        minGoalDZ = d;
        targetZ = ROAD_COORDS[i];
      }
    }
    if (Math.abs(fromZ - targetZ) > 16) {
      const lane = targetZ > fromZ ? 4.5 : -4.5;
      return { x: bestRoadX + lane, z: targetZ };
    }
    return { x: goalX, z: targetZ };
  } else {
    let targetX = bestRoadX;
    let minGoalDX = Infinity;
    for (let i = 0; i < ROAD_COORDS.length; i++) {
      const d = Math.abs(goalX - ROAD_COORDS[i]);
      if (d < minGoalDX) {
        minGoalDX = d;
        targetX = ROAD_COORDS[i];
      }
    }
    if (Math.abs(fromX - targetX) > 16) {
      const lane = targetX > fromX ? -4.5 : 4.5;
      return { x: targetX, z: bestRoadZ + lane };
    }
    return { x: targetX, z: goalZ };
  }
}

function trimExcessOutdoorFootCops(ctx, px, pz, maxActive = 12) {
  const list = ctx.enemiesFoot;
  if (!Array.isArray(list)) return;
  let outdoorCount = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e && !e.dead && !e.isIndoorGuard && e.kind !== 'guard') outdoorCount++;
  }
  while (outdoorCount > maxActive) {
    let worstIdx = -1;
    let worstDist2 = -1;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || e.dead || e.isIndoorGuard || e.kind === 'guard') continue;
      const d2 = (e.x - px) * (e.x - px) + (e.z - pz) * (e.z - pz);
      if (d2 > worstDist2) {
        worstDist2 = d2;
        worstIdx = i;
      }
    }
    if (worstIdx === -1) break;
    const rem = list[worstIdx];
    const node = rem.rig?.root || rem.mesh;
    if (node) ctx.scene?.remove(node);
    list.splice(worstIdx, 1);
    outdoorCount--;
  }
}

function resolvePlayerVsVehicleOBB(ctx, P, veh, dt, allowKnockdown = true) {
  if (!P || !veh || veh.dead || veh.exploded || P.dead || P.wasted || P.busted) return;
  const vehH = veh.h || veh.vis?.height || 1.48;
  if ((P.y || 0) > (veh.y || 0) + vehH - 0.22) return;

  const dx = P.x - veh.x;
  const dz = P.z - veh.z;
  const broadR = 4.2;
  if (dx * dx + dz * dz > broadR * broadR) return;

  const yaw = veh.yaw || 0;
  const fx = Math.sin(yaw) * _carFwdSign;
  const fz = Math.cos(yaw) * _carFwdSign;
  const rx = fz;
  const rz = -fx;

  const halfW = (veh.vis?.halfW ?? (veh.w ? veh.w * 0.5 : 0.98)) + 0.04;
  const halfL = (veh.vis?.halfL ?? (veh.l ? veh.l * 0.5 : 2.28)) + 0.04;
  const pRad = 0.46;

  const localX = dx * rx + dz * rz;
  const localZ = dx * fx + dz * fz;

  const clampedX = THREE.MathUtils.clamp(localX, -halfW, halfW);
  const clampedZ = THREE.MathUtils.clamp(localZ, -halfL, halfL);
  const errX = localX - clampedX;
  const errZ = localZ - clampedZ;
  const dist2 = errX * errX + errZ * errZ;

  if (dist2 >= pRad * pRad) return;

  const vehSpd = Math.hypot(veh.vx || 0, veh.vz || 0);
  if (veh._playerHitCd > 0) veh._playerHitCd = Math.max(0, veh._playerHitCd - dt);

  if (allowKnockdown && vehSpd >= 6.5 && (veh._playerHitCd || 0) <= 0 && (P.ragdollTimer || 0) <= 0) {
    veh._playerHitCd = 1.25;
    ctx.callbacks?.triggerPlayerKnockdown?.(veh.vx || 0, veh.vz || 0, vehSpd);
    const impactDmg = Math.min(30, Math.max(8, Math.round(vehSpd * 1.1)));
    ctx.callbacks?.damagePlayer?.(impactDmg);
    ctx.callbacks?.spawnParticles?.(P.x, (P.y || 0) + 0.9, P.z, 0xe2e8f0, 8, 4.5);
    playSFX(ctx, ['bodyThud', 'thud'], 0.85);
    return;
  }

  // Solid OBB push-apart when vehicle is parked or moving slowly so player never clips through cars!
  let nLocalX = 0;
  let nLocalZ = 0;
  let pen = 0;
  if (dist2 > 1e-6) {
    const dist = Math.sqrt(dist2);
    nLocalX = errX / dist;
    nLocalZ = errZ / dist;
    pen = pRad - dist;
  } else {
    const penW = halfW - Math.abs(localX);
    const penL = halfL - Math.abs(localZ);
    if (penW <= penL) {
      nLocalX = localX >= 0 ? 1 : -1;
      pen = penW + pRad;
    } else {
      nLocalZ = localZ >= 0 ? 1 : -1;
      pen = penL + pRad;
    }
  }

  const pushWorldX = nLocalX * rx + nLocalZ * fx;
  const pushWorldZ = nLocalX * rz + nLocalZ * fz;
  P.x += pushWorldX * pen;
  P.z += pushWorldZ * pen;
  resolveCircleWalls(ctx, P, 0.46, false);

  const pRoot = ctx.playerRig?.root || ctx.playerMesh?.root || P.mesh;
  if (pRoot && pRoot.position) {
    pRoot.position.x = P.x;
    pRoot.position.z = P.z;
  }
}

// ============================================================================
// REQUIRED EXPORT 10: updateHeistsAndPolice(ctx, dt, now)
// ============================================================================
export function updateHeistsAndPolice(ctx, dt, now) {
  const P = ctx.player;
  if (!P) return;

  calibrateVehicleForwardSign(ctx);
  const curCar = getPlayerCar(P);

  if (ctx._lastQaPresetSeen !== ctx.qaPreset) {
    ctx._lastQaPresetSeen = ctx.qaPreset;
    ctx._qaGraceTimer = 0.75;
  } else if (ctx._qaGraceTimer > 0) {
    ctx._qaGraceTimer = Math.max(0, ctx._qaGraceTimer - dt);
  }

  // --------------------------------------------------------------------------
  // 1. Distance-Culled Interiors (<=75m Camera OR Player) + Lights + Dancefloor
  // --------------------------------------------------------------------------
  updateCullableInteriors(ctx);

  const rotLoot = ctx.rotatableLoot || [];
  for (let i = 0; i < rotLoot.length; i++) {
    const item = rotLoot[i];
    if (item.visible) {
      item.rotation.y = now * 1.35 + i * 0.7;
      item.position.y = 1.32 + Math.sin(now * 2.4 + i) * 0.035;
    }
  }

  const dTiles = ctx.danceTiles || [];
  const clubHex = [0xd946ef, 0x06b6d4, 0x8b5cf6, 0xf43f5e, 0x38bdf8, 0xfacc15];
  if (dTiles.length > 0 && (!dTiles[0].parentGroup || dTiles[0].parentGroup.visible)) {
    const beat = Math.floor(now * 2.4);
    for (let i = 0; i < dTiles.length; i++) {
      const t = dTiles[i];
      const cHex = clubHex[(t.paletteIdx + beat + (i % 3)) % clubHex.length];
      t.mat.color.setHex(cHex);
      t.mat.emissive.setHex(cHex);
      t.mat.emissiveIntensity = 0.95 + 0.65 * Math.abs(Math.sin(now * 4.8 + t.phase));
    }
  }

  // --------------------------------------------------------------------------
  // 2. Active Heist Progress Tracking (Store Counter Robberies & Display Cases)
  // --------------------------------------------------------------------------
  let activeHeistHUD = null;

  const robStores = ctx.robStores || [];
  for (let i = 0; i < robStores.length; i++) {
    const st = robStores[i];
    if (st.cooldown > 0) st.cooldown = Math.max(0, st.cooldown - dt);

    const clerk = st.clerk;
    if (st.robbing) {
      // Sync external clerk intimidation boost from firePlayerWeapon if applied
      if ((st.robProg || 0) > st.prog) st.prog = st.robProg;

      const distToClerk = Math.hypot(P.x - st.clerkX, P.z - st.clerkZ);
      if (distToClerk > 13.5 || P.dead || P.busted) {
        st.robbing = false;
        st.prog = 0;
        st.robProg = 0;
        st.cooldown = 35;
        ctx.callbacks?.addToast?.(`${st.jaName} から離れたためレジ強盗が中断された！`, 'warn');
      } else {
        const intimBoost = 1 + Math.min(1.2, (st.intimidation || 0) * 0.55);
        st.intimidation = Math.max(0, (st.intimidation || 0) - dt * 0.25);
        st.prog = Math.min(1, st.prog + (dt / 7.5) * intimBoost);
        st.robProg = st.prog;

        // Clerk raises hands & trembles
        if (clerk) {
          if (clerk.lArm) clerk.lArm.rotation.x = THREE.MathUtils.lerp(clerk.lArm.rotation.x, -2.75, dt * 8);
          if (clerk.rArm) clerk.rArm.rotation.x = THREE.MathUtils.lerp(clerk.rArm.rotation.x, -2.75, dt * 8);
          if (clerk.root) {
            clerk.root.position.y = clerk.baseY + Math.abs(Math.sin(now * 22)) * 0.015;
          }
        }

        activeHeistHUD = {
          active: true,
          title: st.jaName,
          label: `${st.jaName} // レジ強盗中`,
          prog: st.prog,
          sub: `$${st.loot.toLocaleString()}`
        };

        if (st.prog >= 1.0) {
          st.robbing = false;
          st.prog = 0;
          st.robProg = 0;
          st.cooldown = 90;
          P.loot = (P.loot || 0) + st.loot;

          ctx.callbacks?.spawnParticles?.(st.clerkX, 1.35, st.clerkZ + 0.6, 0x4ade80, 22, 4.8);
          ctx.callbacks?.popDmg?.(st.clerkX, 1.85, st.clerkZ, `+$${st.loot.toLocaleString()}`, '#4ade80');
          ctx.callbacks?.addToast?.(
            `${st.jaName} 強盗成功！ +$${st.loot.toLocaleString()} — 裏路地で逃走しセーフハウスへ急げ！`,
            'loot'
          );
          playSFX(ctx, ['playCash', 'cash', 'pickup']);
        }
      }
    } else if (clerk) {
      if (clerk.lArm) clerk.lArm.rotation.x = THREE.MathUtils.lerp(clerk.lArm.rotation.x, 0, dt * 5);
      if (clerk.rArm) clerk.rArm.rotation.x = THREE.MathUtils.lerp(clerk.rArm.rotation.x, 0, dt * 5);
    }
  }

  // Respawn smashed display cases after cooldown when player is far away
  const caseStores = ctx.caseStores || [];
  for (let i = 0; i < caseStores.length; i++) {
    const cs = caseStores[i];
    const farFromStore = Math.hypot(P.x - cs.x, P.z - cs.z) > 65;
    for (let j = 0; j < cs.cases.length; j++) {
      const c = cs.cases[j];
      if (c.smashed && c.cooldown > 0) {
        c.cooldown -= dt;
        if (c.cooldown <= 0 && farFromStore) {
          c.smashed = false;
          c.broken = false;
          if (c.glassMesh) c.glassMesh.visible = true;
          if (c.itemMesh) c.itemMesh.visible = true;
          if (c.shardsGroup) c.shardsGroup.visible = false;
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. Pacific Standard Bank Thermal Drill + Vault Door Swing + Reset
  // --------------------------------------------------------------------------
  const bank = ctx.bank;
  if (bank) {
    if (bank.cooldown > 0 && Math.hypot(P.x - bank.x, P.z - bank.z) > 85) {
      bank.cooldown -= dt;
      if (bank.cooldown <= 0) {
        bank.vaultOpen = false;
        bank.drilling = false;
        bank.drillProg = 0;
        bank.doorOpenAngle = 0;
        bank.doorPivot.rotation.y = 0;
        bank.doorCol.active = true;
        for (let i = 0; i < bank.goldStacks.length; i++) {
          bank.goldStacks[i].taken = false;
          if (bank.goldStacks[i].mesh) bank.goldStacks[i].mesh.visible = true;
        }
      }
    }

    if (bank.drilling && !bank.vaultOpen) {
      bank.drillProg = Math.min(1, bank.drillProg + dt / bank.drillDuration);
      if (bank.drillBit) bank.drillBit.rotation.z += dt * 42;
      if (bank.alarmBeaconMat) {
        bank.alarmBeaconMat.emissiveIntensity = 1.2 + Math.sin(now * 14) * 1.1;
      }

      // Continuous sparks shower & flickering plasma light
      const distDrill = Math.hypot(P.x - bank.doorX, P.z - bank.doorZ);
      if (bank.drillLight) {
        bank.drillLight.intensity = distDrill < 55 ? (2.2 + Math.random() * 2.4) : 0;
      }
      if (distDrill < 55 && Math.random() < 0.65) {
        ctx.callbacks?.spawnParticles?.(bank.doorX + 0.35, 2.05, bank.doorZ - 0.55, 0xfbbf24, 4, 5.2);
      }
      if (distDrill < 42 && Math.random() < dt * 4.5) {
        playSFX(ctx, ['updateDrill', 'playDrill', 'thermalDrill', 'drill'], Math.max(0.1, 1 - distDrill / 42));
      }

      activeHeistHUD = {
        active: true,
        title: 'PACIFIC STANDARD BANK',
        label: 'サーマルドリルで大金庫を掘削中',
        prog: bank.drillProg,
        sub: '$280,000'
      };

      if (bank.drillProg >= 1.0) {
        bank.drilling = false;
        bank.vaultOpen = true;
        bank.doorCol.active = false; // Unlocks doorway so player walks straight into vault!
        if (bank.drillGroup) bank.drillGroup.visible = false;
        if (bank.drillLight) bank.drillLight.intensity = 0;

        ctx.screenShake = Math.max(ctx.screenShake || 0, 0.45);
        ctx.callbacks?.spawnParticles?.(bank.doorX, 2.1, bank.doorZ - 0.6, 0xfde047, 36, 7.5);
        ctx.callbacks?.addToast?.('大金庫の鋼鉄扉を突破！ 内部の金塊 ($280,000) を回収せよ！', 'heist');
        playSFX(ctx, ['playDoor', 'door', 'playCash', 'cash']);
      }
    }

    if (bank.vaultOpen) {
      bank.doorOpenAngle = THREE.MathUtils.lerp(bank.doorOpenAngle, -1.92, dt * 2.4);
      bank.doorPivot.rotation.y = bank.doorOpenAngle;
      if (bank.alarmBeaconMat) {
        bank.alarmBeaconMat.emissiveIntensity = 1.0 + Math.sin(now * 10) * 0.9;
      }
    }
  }

  ctx.activeHeist = activeHeistHUD;
  P.heistProg = activeHeistHUD ? activeHeistHUD.prog : 0;
  P.heistLabel = activeHeistHUD ? activeHeistHUD.label : '';

  // --------------------------------------------------------------------------
  // 4. Explosive Fuel Pumps (Chain Reactions, Vehicle Ramming & Respawn)
  // --------------------------------------------------------------------------
  const pumps = ctx.fuelPumps || [];
  for (let i = 0; i < pumps.length; i++) {
    const fp = pumps[i];
    if (!fp.exploded && fp.chainDelay > 0) {
      fp.chainDelay -= dt;
      if (fp.chainDelay <= 0) {
        detonateFuelPump(ctx, fp);
        continue;
      }
    }
    if (fp.exploded) {
      fp.cooldown -= dt;
      if (fp.cooldown <= 0 && Math.hypot(P.x - fp.x, P.z - fp.z) > 75) {
        fp.exploded = false;
        fp.dead = false;
        fp.hp = 35;
        if (fp.intactGroup) fp.intactGroup.visible = true;
        if (fp.wreckGroup) fp.wreckGroup.visible = false;
      }
      continue;
    }

    // Ramming check for player car or fast police cars
    if (curCar) {
      const carSpd = Math.max(Math.hypot(curCar.vx || 0, curCar.vz || 0), Math.abs(curCar.speed || 0));
      if (carSpd > 9.5 && Math.hypot(curCar.x - fp.x, curCar.z - fp.z) < 2.65) {
        detonateFuelPump(ctx, fp);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 5. Cash Bag Pickups, Safehouse Banking & LS Customs Repair/Respray
  // --------------------------------------------------------------------------
  const drops = ctx.cashDrops || [];
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i];
    d.ttl = (d.ttl ?? 120) - dt;
    if (d.mesh) {
      d.mesh.rotation.y = now * 1.8 + (d.bobPhase || 0);
      d.mesh.position.y = 0.28 + Math.sin(now * 3.5 + (d.bobPhase || 0)) * 0.06;
    }

    const dist = Math.hypot(P.x - d.x, P.z - d.z);
    if (dist < (curCar ? 3.2 : 2.35)) {
      const val = d.val || 1000;
      if (val >= 1000) {
        P.loot = (P.loot || 0) + val;
        ctx.callbacks?.addToast?.(`現金バッグ回収！ +$${val.toLocaleString()} (未洗浄ルート)`, 'loot');
      } else {
        P.cash = (P.cash || 0) + val;
        if (ctx.saveData) ctx.saveData.bankCash = (ctx.saveData.bankCash || 0) + val;
      }
      ctx.callbacks?.popDmg?.(d.x, 1.1, d.z, `+$${val.toLocaleString()}`, '#4ade80');
      playSFX(ctx, ['playCash', 'cash', 'pickup', 'playClick', 'click']);
      if (d.mesh) ctx.scene.remove(d.mesh);
      drops.splice(i, 1);
      continue;
    }

    if (d.ttl <= 0) {
      if (d.mesh) ctx.scene.remove(d.mesh);
      drops.splice(i, 1);
    }
  }

  // Safehouse Automatic Loot Banking
  const sh = ctx.safehouse;
  if (sh) {
    sh.warnTimer = Math.max(0, (sh.warnTimer || 0) - dt);
    sh.healCooldown = Math.max(0, (sh.healCooldown || 0) - dt);
    if (sh.ringMat) {
      sh.ringMat.emissiveIntensity = (P.loot || 0) > 0
        ? (1.4 + Math.sin(now * 5.0) * 0.65)
        : 0.85;
    }
    const dSafe = Math.hypot(P.x - sh.x, P.z - sh.z);
    if (dSafe < sh.radius) {
      if ((P.loot || 0) > 0) {
        if (!P.spotted) {
          const banked = bankDirtyLoot(ctx, 'SAFEHOUSE // 未洗浄ルートを口座へ入金完了！');
          if ((P.wanted || 0) > 0) {
            P.wanted = Math.max(0, P.wanted - 2);
            if (P.wanted === 0) {
              P.evading = false;
              P.evadeProg = 0;
              P.bustedProg = 0;
            }
          }
          if (P.hp !== undefined && P.maxHp) P.hp = P.maxHp;
          ctx.callbacks?.spawnParticles?.(sh.x, 1.2, sh.z, 0x34d399, 26, 5.5);
          if (banked > 0) {
            ctx.callbacks?.showBanner?.(
              'LOOT BANKED // 資金洗浄完了',
              `+$${banked.toLocaleString()} をクリーン資金として口座に保管！`,
              'cash'
            );
          }
        } else if (sh.warnTimer <= 0) {
          sh.warnTimer = 3.5;
          ctx.callbacks?.addToast?.('警察の視界(LOS)に入っている！ 裏路地で撒いてからセーフハウスに入れ！', 'warn');
        }
      } else if (sh.healCooldown <= 0 && P.maxHp && P.hp < P.maxHp) {
        P.hp = P.maxHp;
        sh.healCooldown = 10;
        ctx.callbacks?.addToast?.('SAFEHOUSE // 体力を全回復した', 'info');
      }
    }
  }

  // LS Customs $2,000 Instant Repair + Metallic Respray + -2★ Wanted Clear
  const rShops = ctx.repairShops || [];
  for (let i = 0; i < rShops.length; i++) {
    const shop = rShops[i];
    shop.cooldown = Math.max(0, (shop.cooldown || 0) - dt);
    if (shop.ringMat) {
      shop.ringMat.emissiveIntensity = 1.15 + Math.sin(now * 4.0 + i) * 0.4;
    }

    const dShop = Math.hypot(P.x - shop.x, P.z - shop.z);
    if (dShop > shop.radius + 3.2) {
      shop.playerInside = false;
      continue;
    }

    if (curCar && dShop < shop.radius && !shop.playerInside && shop.cooldown <= 0) {
      const carSpd = Math.max(Math.hypot(curCar.vx || 0, curCar.vz || 0), Math.abs(curCar.speed || 0));
      if (carSpd < 22) {
        shop.playerInside = true;
        if (spendPlayerMoney(ctx, shop.price)) {
          curCar.hp = curCar.maxHp || curCar.spec?.hp || 160;
          curCar.dead = false;
          curCar.smoking = false;
          curCar.repairTires?.();
          curCar.vis?.repairTires?.();
          if (typeof VehiclesMod.repairVehicleTires === 'function') {
            try { VehiclesMod.repairVehicleTires(curCar); } catch (_) {}
          }
          const carTires = curCar.tires || curCar.vis?.tires;
          if (Array.isArray(carTires)) {
            for (let ti = 0; ti < carTires.length; ti++) {
              if (carTires[ti]) carTires[ti].burst = false;
            }
          }

          // Pick fresh metallic paint distinct from current color
          let newCol = LS_CUSTOMS_PALETTE[Math.floor(Math.random() * LS_CUSTOMS_PALETTE.length)];
          if (newCol === curCar.col) {
            newCol = LS_CUSTOMS_PALETTE[(LS_CUSTOMS_PALETTE.indexOf(newCol) + 3) % LS_CUSTOMS_PALETTE.length];
          }
          curCar.col = newCol;
          try {
            repaintVehicle?.(curCar, newCol);
          } catch (_) {
            // Fallback tint if vehicle holds custom bodyMats
          }
          const mats = curCar.bodyMats || curCar.vis?.bodyMats;
          if (Array.isArray(mats)) {
            for (let m = 0; m < mats.length; m++) {
              mats[m]?.color?.setHex?.(newCol);
            }
          }

          if ((P.wanted || 0) > 0) {
            P.wanted = Math.max(0, P.wanted - 2);
            if (P.wanted === 0) {
              P.spotted = false;
              P.evading = false;
              P.evadeProg = 0;
              P.bustedProg = 0;
            }
          }

          shop.cooldown = 7.5;
          ctx.callbacks?.spawnParticles?.(curCar.x, 1.3, curCar.z, newCol, 30, 6.2);
          ctx.callbacks?.addToast?.(
            'LS CUSTOMS // 車体完全修理 ＆ メタリック再塗装完了！ (-$2,000 / 手配度 -2★)',
            'cash'
          );
          playSFX(ctx, ['playRepair', 'repair', 'playCash', 'cash', 'playClick', 'click']);
        } else {
          shop.cooldown = 3.0;
          ctx.callbacks?.addToast?.('LS CUSTOMS // 修理・再塗装には $2,000 が必要だ！', 'warn');
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 6. GTA5 LOS Police Cruisers, Tactical Stops, Dismounts, Tire Punctures & Heli
  // --------------------------------------------------------------------------
  const wanted = P.wanted || 0;
  const policeCars = ctx.policeCars || [];

  // Solid OBB collision between on-foot player and parked/traffic civilian vehicles
  if (!curCar && Array.isArray(ctx.vehicles)) {
    for (let i = 0; i < ctx.vehicles.length; i++) {
      const cv = ctx.vehicles[i];
      if (!cv || cv.dead || cv.exploded || cv.wrecked) continue;
      // Fast traffic knockdown is already checked in vehicles.js; OBB resolves parked & slow cars cleanly
      resolvePlayerVsVehicleOBB(ctx, P, cv, dt, !cv.isTraffic);
    }
  }

  // Track whether player is on foot or stopped/slow in a car (< 6.5 m/s for >= 0.8s)
  const curCarSpd = curCar
    ? Math.max(Math.hypot(curCar.vx || 0, curCar.vz || 0), Math.abs(curCar.speed || 0))
    : 0;
  if (!curCar) {
    ctx._playerStoppedTimer = 1.5;
  } else if (curCarSpd < 6.5) {
    ctx._playerStoppedTimer = (ctx._playerStoppedTimer || 0) + dt;
  } else {
    ctx._playerStoppedTimer = 0;
  }
  const playerStoppedOrFoot = !curCar || (ctx._playerStoppedTimer || 0) >= 0.8;
  const inQaGrace = (ctx._qaGraceTimer || 0) > 0;

  // Count active manned pursuit units (excluding empty dismounted roadblock cars)
  let mannedPoliceCount = 0;
  for (let i = 0; i < policeCars.length; i++) {
    const c = policeCars[i];
    if (c && !c.dead && !c.exploded && !c.crewDeployed) mannedPoliceCount++;
  }

  const desiredPoliceCount = wanted <= 0 ? 0 : Math.min(6, wanted + 1);
  if (wanted > 0 && !P.dead && !P.busted && mannedPoliceCount < desiredPoliceCount && policeCars.length < desiredPoliceCount + 2) {
    ctx._copSpawnTimer = (ctx._copSpawnTimer || 0) - dt;
    if (ctx._copSpawnTimer <= 0) {
      ctx._copSpawnTimer = Math.max(1.5, 4.0 - wanted * 0.45);
      let kind = 'cruiser';
      if (wanted >= 4 && Math.random() < 0.38) kind = 'swat';
      else if (wanted >= 3 && Math.random() < 0.55) kind = 'interceptor';
      spawnPoliceCar(ctx, kind);
    }
  }

  let anySpotted = false;
  let minCopCarDist = Infinity;
  const playerRoofed = isPointInsideRoofedInterior(ctx, P.x, P.z);

  const camRefX = ctx.camOverride?.px ?? ctx.camera?.position?.x ?? P.x;
  const camRefZ = ctx.camOverride?.pz ?? ctx.camera?.position?.z ?? P.z;
  let bestLightCop0 = null, bestLightCop1 = null, bestLightCop2 = null;
  let bestD0 = 115 * 115, bestD1 = 115 * 115, bestD2 = 115 * 115;

  // Update Police Vehicles: LOS Cones, Tire Punctures, Tactical Stop & Dismount, Drive-By Fire
  for (let i = policeCars.length - 1; i >= 0; i--) {
    const cop = policeCars[i];
    if (!cop) {
      policeCars.splice(i, 1);
      continue;
    }

    // Handle destroyed police vehicle
    if ((cop.hp !== undefined && cop.hp <= 0) && !cop.exploded) {
      cop.dead = true;
      cop.exploded = true;
      cop.hasLOS = false;
      ctx.callbacks?.triggerExplosion?.(cop.x, 0.9, cop.z, 8.5, 120);
      ctx.callbacks?.spawnParticles?.(cop.x, 1.2, cop.z, 0xf97316, 28, 9.0);
      cop.despawnTimer = 10.0;
    }

    if (cop.dead || cop.exploded) {
      cop.hasLOS = false;
      if (cop.sirenGlowRedMat) cop.sirenGlowRedMat.opacity = 0;
      if (cop.sirenGlowBlueMat) cop.sirenGlowBlueMat.opacity = 0;
      if (cop.roofRedHaloMat) cop.roofRedHaloMat.opacity = 0;
      if (cop.roofBlueHaloMat) cop.roofBlueHaloMat.opacity = 0;
      cop.despawnTimer = (cop.despawnTimer ?? 8.0) - dt;
      if (cop.despawnTimer <= 0) {
        if (cop.mesh) ctx.scene.remove(cop.mesh);
        policeCars.splice(i, 1);
      }
      continue;
    }

    const dxP = P.x - cop.x;
    const dzP = P.z - cop.z;
    const distP = Math.hypot(dxP, dzP);
    if (!cop.crewDeployed && distP < minCopCarDist) minCopCarDist = distP;

    // Recycle empty dismounted police cars once player escapes >= 65m away, or very far units
    if (
      distP > 255 ||
      (wanted === 0 && distP > 135) ||
      (cop.crewDeployed && cop.parkedTactical && distP > 65)
    ) {
      if (cop.mesh) ctx.scene.remove(cop.mesh);
      policeCars.splice(i, 1);
      continue;
    }

    // Forward & Right unit vectors aligned with visual nose
    const fx = Math.sin(cop.yaw) * _carFwdSign;
    const fz = Math.cos(cop.yaw) * _carFwdSign;
    const rx = fz;
    const rz = -fx;
    cop.fwdX = fx;
    cop.fwdZ = fz;

    // 110° forward vision cone (+/-55°, cos(55°)=0.5736) within 95m OR 32m 360° proximity
    let hasLOS = false;
    if (wanted > 0 && !cop.crewDeployed && distP <= 95) {
      const cosAng = (dxP * fx + dzP * fz) / (distP || 1);
      const inVisionZone = distP <= 32 || cosAng >= 0.5736;
      if (inVisionZone && hasCityLOS(ctx, cop.x, cop.z, P.x, P.z, 95)) {
        hasLOS = true;
      }
    }
    cop.hasLOS = hasLOS;
    if (hasLOS) {
      anySpotted = true;
      cop.searchX = P.x + (P.vx || 0) * 0.45;
      cop.searchZ = P.z + (P.vz || 0) * 0.45;
    }

    // Crisp Double-Pulse LSPD Red/Blue Strobe Pattern + Ground Reflection Pools
    const cyc = ((now * 2.75 + cop.sirenPhase) % 1 + 1) % 1;
    const isRedTurn = cyc < 0.5;
    const sub = isRedTurn ? cyc * 2.0 : (cyc - 0.5) * 2.0;
    const strobeOn = sub < 0.34 || (sub > 0.48 && sub < 0.84);
    const redAmt = wanted > 0 && isRedTurn ? (strobeOn ? 1.0 : 0.25) : 0.0;
    const blueAmt = wanted > 0 && !isRedTurn ? (strobeOn ? 1.0 : 0.25) : 0.0;
    cop._sirenIsRed = isRedTurn;
    cop._sirenPulse = strobeOn ? 1.0 : 0.28;

    const sRed = cop.sirenRed || cop.sirenRedMat;
    const sBlue = cop.sirenBlue || cop.sirenBlueMat;
    if (sRed?.emissiveIntensity !== undefined) sRed.emissiveIntensity = wanted > 0 ? (0.2 + redAmt * 4.8) : 0.05;
    if (sBlue?.emissiveIntensity !== undefined) sBlue.emissiveIntensity = wanted > 0 ? (0.2 + blueAmt * 4.8) : 0.05;

    if (cop.roofRedHaloMat) cop.roofRedHaloMat.opacity = redAmt * 0.88;
    if (cop.roofBlueHaloMat) cop.roofBlueHaloMat.opacity = blueAmt * 0.88;

    const poolStrength = ctx.timePreset === 'night' ? 0.68 : ctx.timePreset === 'dusk' ? 0.46 : 0.22;
    if (cop.sirenGlowRedMat) cop.sirenGlowRedMat.opacity = redAmt * poolStrength;
    if (cop.sirenGlowBlueMat) cop.sirenGlowBlueMat.opacity = blueAmt * poolStrength;

    // Track 3 closest active police cars to camera for dynamic Red/Blue PointLight pool
    if (wanted > 0) {
      const dc2 = (cop.x - camRefX) * (cop.x - camRefX) + (cop.z - camRefZ) * (cop.z - camRefZ);
      if (dc2 < bestD0) {
        bestD2 = bestD1; bestLightCop2 = bestLightCop1;
        bestD1 = bestD0; bestLightCop1 = bestLightCop0;
        bestD0 = dc2; bestLightCop0 = cop;
      } else if (dc2 < bestD1) {
        bestD2 = bestD1; bestLightCop2 = bestLightCop1;
        bestD1 = dc2; bestLightCop1 = cop;
      } else if (dc2 < bestD2) {
        bestD2 = dc2; bestLightCop2 = cop;
      }
    }

    // Evaluate 4-Wheel Individual Tire Punctures (cop.tires)
    const tires = cop.tires;
    const flBurst = !!(tires && tires[0]?.burst);
    const frBurst = !!(tires && tires[1]?.burst);
    const rlBurst = !!(tires && tires[2]?.burst);
    const rrBurst = !!(tires && tires[3]?.burst);
    const burstCount = (flBurst ? 1 : 0) + (frBurst ? 1 : 0) + (rlBurst ? 1 : 0) + (rrBurst ? 1 : 0);

    // Tactical Police Block Stop & Officer Dismount when Player is On-Foot or Stopped!
    if (wanted > 0 && !inQaGrace && !P.dead && !P.busted) {
      if (!cop.parkedTactical) {
        const shouldStopAndSurround =
          (playerStoppedOrFoot && hasLOS && distP >= 9.5 && distP <= 22.5) ||
          (playerRoofed && hasLOS && distP <= 22.0);
        if (shouldStopAndSurround) {
          cop.parkedTactical = true;
          cop.parkTimer = 0;
          cop.blockAngleSign = (i % 2 === 0 ? 1 : -1);
        }
      } else if (!cop.crewDeployed && !playerStoppedOrFoot && !playerRoofed && distP > 26) {
        // Player floored the throttle before officers stepped out -> resume hot pursuit!
        cop.parkedTactical = false;
        cop.parkTimer = 0;
      }
    } else if (wanted === 0) {
      cop.parkedTactical = false;
    }

    // Deploy Armed Officers / SWAT from Tactically Parked Police Vehicle!
    if (cop.parkedTactical && !cop.crewDeployed && cop.speed < 3.2 && wanted > 0 && !inQaGrace) {
      cop.parkTimer = (cop.parkTimer || 0) + dt;
      if (cop.parkTimer >= 0.48) {
        cop.crewDeployed = true;
        cop.swatDeployed = true;
        trimExcessOutdoorFootCops(ctx, P.x, P.z, 12);

        const unitKind = cop.kind === 'swat' ? 'swat' : 'cop';
        const deploySides = (cop.kind === 'swat' || wanted >= 2 || Math.random() < 0.65) ? [-1, 1] : [-1];
        const aimToPlayerYaw = Math.atan2(-(P.x - cop.x), -(P.z - cop.z));

        for (let sIdx = 0; sIdx < deploySides.length; sIdx++) {
          const side = deploySides[sIdx];
          const doorPos = {
            x: cop.x + rx * side * 1.72 + fx * (sIdx === 0 ? 0.25 : -0.35),
            z: cop.z + rz * side * 1.72 + fz * (sIdx === 0 ? 0.25 : -0.35)
          };
          resolveCircleWalls(ctx, doorPos, 0.52, false);
          const officer = spawnFootEnemy(ctx, unitKind, doorPos.x, doorPos.z);
          if (officer) {
            officer.aggro = true;
            officer.hostile = true;
            officer.yaw = aimToPlayerYaw;
            officer.shootTimer = 0.32 + Math.random() * 0.35;
            if (officer.rig?.root) officer.rig.root.rotation.y = aimToPlayerYaw;
          }
        }
        playSFX(ctx, ['playDoor', 'carDoor', 'door', 'playClick']);
      }
    } else if (wanted >= 4 && cop.kind === 'swat' && !cop.swatDeployed && !cop.crewDeployed && distP < 32 && distP > 10 && hasLOS && !inQaGrace) {
      // High-heat SWAT rapid deployment even while rolling slow
      cop.swatDeployed = true;
      trimExcessOutdoorFootCops(ctx, P.x, P.z, 12);
      for (const side of [-1, 1]) {
        const sxPos = { x: cop.x + rx * side * 2.35, z: cop.z + rz * side * 2.35 };
        resolveCircleWalls(ctx, sxPos, 0.55, false);
        const sw = spawnFootEnemy(ctx, 'swat', sxPos.x, sxPos.z);
        if (sw) {
          sw.aggro = true;
          sw.hostile = true;
        }
      }
      ctx.callbacks?.addToast?.('NOOSE SWAT 装甲部隊が展開！', 'warn');
    }

    // Police Cruiser Drive-By Gunfire (when crew is aboard & within 32m LOS)
    if (
      wanted >= 1 &&
      !cop.crewDeployed &&
      !inQaGrace &&
      !P.dead &&
      !P.busted &&
      hasLOS &&
      distP <= 32 &&
      distP > 3.2 &&
      (playerStoppedOrFoot || wanted >= 2)
    ) {
      cop.driveByTimer = (cop.driveByTimer ?? 0.85) - dt;
      if (cop.driveByTimer <= 0) {
        cop.driveByTimer = Math.max(0.52, 1.32 - wanted * 0.14) + Math.random() * 0.42;
        const sideSign = (dxP * rx + dzP * rz) >= 0 ? 1 : -1;
        const muzX = cop.x + rx * sideSign * 0.96 + fx * 0.28;
        const muzY = cop.kind === 'swat' ? 1.55 : 1.16;
        const muzZ = cop.z + rz * sideSign * 0.96 + fz * 0.28;

        const spread = playerStoppedOrFoot ? 0.65 : 1.55;
        const tgtX = P.x + (Math.random() - 0.5) * spread;
        const tgtY = curCar ? 0.92 : (P.y || 0) + (P.ragdollTimer > 0 ? 0.38 : 1.12);
        const tgtZ = P.z + (Math.random() - 0.5) * spread;

        playSFX(ctx, ['enemyShot', 'gunshot', 'shoot'], cop.kind === 'swat' ? 'ar' : 'pistol', 0);
        ctx.callbacks?.spawnParticles?.(muzX, muzY, muzZ, 0xfef08a, 3, 2.8);
        ctx.callbacks?.spawnTracer?.(muzX, muzY, muzZ, tgtX, tgtY, tgtZ, cop.kind === 'swat' ? 0xfbbf24 : 0xfca5a5);

        const hitChance = playerStoppedOrFoot ? 0.58 : 0.32;
        if (Math.random() < hitChance) {
          if (curCar) {
            const cDmg = cop.kind === 'swat' ? 6.5 : 4.2;
            if (curCar.hp !== undefined) curCar.hp = Math.max(0, curCar.hp - cDmg);
            ctx.callbacks?.spawnParticles?.(tgtX, tgtY, tgtZ, 0xfbbf24, 5, 4.4);
          } else {
            ctx.callbacks?.damagePlayer?.(cop.kind === 'swat' ? 7 : 5);
            ctx.callbacks?.spawnParticles?.(P.x, tgtY, P.z, 0xef4444, 5, 3.6);
          }
        }
      }
    }

    // Steering, Tactical Braking & Tire-Puncture Degraded Pursuit Physics
    if (cop.crewDeployed) {
      // Unmanned roadblock cruiser holds brakes firmly in angled barricade stance
      const damp = Math.exp(-7.5 * dt);
      cop.vx *= damp;
      cop.vz *= damp;
    } else if (cop.parkedTactical) {
      // Swing nose into angled police block stance (+/- 30 deg) while hard-braking to a halt!
      const baseAimYaw = Math.atan2((P.x - cop.x) * _carFwdSign, (P.z - cop.z) * _carFwdSign);
      const blockYaw = baseAimYaw + (cop.blockAngleSign || 1) * 0.52;
      let diffB = blockYaw - cop.yaw;
      while (diffB > Math.PI) diffB -= Math.PI * 2;
      while (diffB < -Math.PI) diffB += Math.PI * 2;
      if (cop.speed > 1.2) {
        cop.yaw += THREE.MathUtils.clamp(diffB * 3.2, -cop.spec.turn * 1.3 * dt, cop.spec.turn * 1.3 * dt);
      }
      if (cop.speed > 7.5 && Math.random() < 0.45) {
        ctx.callbacks?.spawnSkidMark?.(cop.x - fx * 1.2 + rx * 0.85, cop.z - fz * 1.2 + rz * 0.85, cop.yaw);
        ctx.callbacks?.spawnSkidMark?.(cop.x - fx * 1.2 - rx * 0.85, cop.z - fz * 1.2 - rz * 0.85, cop.yaw);
      }
      const brakeDrag = Math.exp(-6.8 * dt);
      cop.vx *= brakeDrag;
      cop.vz *= brakeDrag;
      if (Math.hypot(cop.vx, cop.vz) < 0.35) {
        cop.vx = 0;
        cop.vz = 0;
      }
    } else if (!inQaGrace) {
      let goalX = cop.x + fx * 40;
      let goalZ = cop.z + fz * 40;
      let desiredSpd = 18;

      if (wanted > 0) {
        if (hasLOS) {
          goalX = P.x + (P.vx || 0) * 0.36;
          goalZ = P.z + (P.vz || 0) * 0.36;
          desiredSpd = playerRoofed && distP < 20 ? 0 : Math.min(cop.spec.maxSpd, 26 + wanted * 6.5);
        } else {
          if (P.spotted) {
            cop.searchX = P.x;
            cop.searchZ = P.z;
          } else if (Math.hypot(cop.x - cop.searchX, cop.z - cop.searchZ) < 18) {
            cop.searchTimer -= dt;
            if (cop.searchTimer <= 0) {
              cop.searchTimer = 4.5;
              cop.searchX = ROAD_COORDS[Math.floor(Math.random() * ROAD_COORDS.length)];
              cop.searchZ = ROAD_COORDS[Math.floor(Math.random() * ROAD_COORDS.length)];
            }
          }
          const wp = nearestRoadWaypoint(cop.x, cop.z, cop.searchX, cop.searchZ);
          goalX = wp.x;
          goalZ = wp.z;
          desiredSpd = 28 + wanted * 2.5;
        }
      }

      // Apply 4-wheel tire puncture speed & handling penalties!
      const punctureSpdMult = burstCount === 0 ? 1.0 : burstCount === 1 ? 0.55 : burstCount === 2 ? 0.32 : 0.16;
      desiredSpd *= punctureSpdMult;

      if (cop.reverseTimer > 0) {
        cop.reverseTimer -= dt;
        cop.yaw += dt * 1.45;
        const revFx = Math.sin(cop.yaw) * _carFwdSign;
        const revFz = Math.cos(cop.yaw) * _carFwdSign;
        cop.vx = THREE.MathUtils.lerp(cop.vx, -revFx * 10 * punctureSpdMult, dt * 4);
        cop.vz = THREE.MathUtils.lerp(cop.vz, -revFz * 10 * punctureSpdMult, dt * 4);
      } else {
        const targetYaw = Math.atan2((goalX - cop.x) * _carFwdSign, (goalZ - cop.z) * _carFwdSign);
        let diffYaw = targetYaw - cop.yaw;
        while (diffYaw > Math.PI) diffYaw -= Math.PI * 2;
        while (diffYaw < -Math.PI) diffYaw += Math.PI * 2;

        const turnCap = cop.spec.turn * (burstCount === 0 ? 1.0 : Math.max(0.42, 0.78 - burstCount * 0.12)) * dt;
        let yawStep = Math.max(-turnCap, Math.min(turnCap, diffYaw * 2.4));

        // Front tire blowout pulls steering toward punctured side + wobble!
        if (flBurst !== frBurst && cop.speed > 3.5) {
          const pullDir = flBurst ? 1 : -1;
          yawStep += (pullDir * 0.58 + Math.sin(now * 9.5 + cop.sirenPhase) * 0.38) * dt;
        }
        // Rear tire blowout triggers tail fishtail & oversteer spin tendency!
        if ((rlBurst || rrBurst) && cop.speed > 5.5) {
          const rearWobble = Math.sin(now * 7.2 + cop.sirenPhase * 2.0) * (rlBurst && rrBurst ? 1.35 : 0.85);
          yawStep += (diffYaw * 0.85 + rearWobble) * dt;
        }
        cop.yaw += yawStep;

        const nFx = Math.sin(cop.yaw) * _carFwdSign;
        const nFz = Math.cos(cop.yaw) * _carFwdSign;
        const cornerSlow = Math.abs(diffYaw) > 0.65 ? 0.62 : 1.0;
        const tgtSpd = desiredSpd * cornerSlow;
        const gripRate = burstCount === 0 ? 2.8 : (rlBurst || rrBurst ? 0.95 : 1.55);

        cop.vx = THREE.MathUtils.lerp(cop.vx, nFx * tgtSpd, Math.min(1, dt * gripRate));
        cop.vz = THREE.MathUtils.lerp(cop.vz, nFz * tgtSpd, Math.min(1, dt * gripRate));
      }
    }

    cop.x += cop.vx * dt;
    cop.z += cop.vz * dt;
    cop.speed = Math.hypot(cop.vx, cop.vz);

    const wallImpact = resolveCircleWalls(ctx, cop, cop.radius, true);
    if (wanted > 0 && !cop.parkedTactical && !cop.crewDeployed && !inQaGrace && (cop.speed < 2.0 || wallImpact > 4.0)) {
      cop.stuckTimer += dt;
      if (cop.stuckTimer > 1.15) {
        cop.stuckTimer = 0;
        cop.reverseTimer = 0.85;
      }
    } else {
      cop.stuckTimer = Math.max(0, cop.stuckTimer - dt * 0.5);
    }

    // Separate overlapping police cruisers so tactical stops form a clean fan instead of stacking
    for (let j = i - 1; j >= 0; j--) {
      const other = policeCars[j];
      if (!other || other.dead || other.exploded) continue;
      const odx = cop.x - other.x;
      const odz = cop.z - other.z;
      const minSep = (cop.radius || 2.0) + (other.radius || 2.0);
      const od2 = odx * odx + odz * odz;
      if (od2 > 1e-4 && od2 < minSep * minSep) {
        const od = Math.sqrt(od2);
        const push = (minSep - od) * 0.5;
        cop.x += (odx / od) * push;
        cop.z += (odz / od) * push;
        other.x -= (odx / od) * push;
        other.z -= (odz / od) * push;
      }
    }

    // Police car vs Player car physical ramming OR vs On-Foot Player OBB Knockdown/Separation!
    if (curCar) {
      if (distP < (cop.radius + (curCar.radius || 2.0))) {
        const nx = (curCar.x - cop.x) / (distP || 1);
        const nz = (curCar.z - cop.z) / (distP || 1);
        const overlap = cop.radius + (curCar.radius || 2.0) - distP;
        cop.x -= nx * overlap * 0.55;
        cop.z -= nz * overlap * 0.55;
        curCar.x += nx * overlap * 0.45;
        curCar.z += nz * overlap * 0.45;

        const relVn = (cop.vx - (curCar.vx || 0)) * nx + (cop.vz - (curCar.vz || 0)) * nz;
        if (relVn > 2.5) {
          curCar.vx = (curCar.vx || 0) + nx * relVn * 0.55;
          curCar.vz = (curCar.vz || 0) + nz * relVn * 0.55;
          cop.vx -= nx * relVn * 0.55;
          cop.vz -= nz * relVn * 0.55;
          if (relVn > 11 && curCar.hp !== undefined) {
            curCar.hp = Math.max(0, curCar.hp - relVn * 0.35);
            ctx.screenShake = Math.max(ctx.screenShake || 0, 0.25);
          }
        }
      }
    } else {
      resolvePlayerVsVehicleOBB(ctx, P, cop, dt, !inQaGrace);
    }

    // Rim Sparks, Skid Marks & Chassis Tilt Vibration when Driving on Punctured Tires!
    let tiltRoll = 0;
    let tiltPitch = 0;
    if (burstCount > 0) {
      const leftDrop = (flBurst ? 1 : 0) + (rlBurst ? 1 : 0);
      const rightDrop = (frBurst ? 1 : 0) + (rrBurst ? 1 : 0);
      const frontDrop = (flBurst ? 1 : 0) + (frBurst ? 1 : 0);
      const rearDrop = (rlBurst ? 1 : 0) + (rrBurst ? 1 : 0);
      const vib = cop.speed > 2.5 ? Math.sin(now * 38 + cop.sirenPhase) * 0.016 : 0;
      tiltRoll = (leftDrop - rightDrop) * 0.052 + vib;
      tiltPitch = (rearDrop - frontDrop) * 0.036 + vib * 0.6;

      if (cop.speed > 4.0) {
        cop._rimSparkAcc = (cop._rimSparkAcc || 0) + dt;
        if (cop._rimSparkAcc >= 0.055) {
          cop._rimSparkAcc = 0;
          for (let ti = 0; ti < 4; ti++) {
            if (tires[ti]?.burst) {
              cop.getTireWorldPos(ti, _v2);
              ctx.callbacks?.spawnParticles?.(_v2.x, 0.14, _v2.z, 0xf97316, 3, 5.4);
              ctx.callbacks?.spawnSkidMark?.(_v2.x, _v2.z, cop.yaw);
            }
          }
        }
      }
    }

    if (cop.mesh) {
      cop.mesh.position.set(cop.x, 0, cop.z);
      cop.mesh.rotation.y = cop.yaw;
      if (cop.vis?.chassis) {
        cop.vis.chassis.rotation.set(tiltPitch, 0, tiltRoll);
      } else {
        cop.mesh.rotation.x = tiltPitch;
        cop.mesh.rotation.z = tiltRoll;
      }
      if (cop.vis?.allWheels && cop.speed > 0.1) {
        const spin = (cop.speed * dt) / (cop.vis.wheelRadius || 0.36);
        for (let wIdx = 0; wIdx < cop.vis.allWheels.length; wIdx++) {
          cop.vis.allWheels[wIdx].rotation.x -= spin;
        }
      }
    }
  }

  // Update Pooled Red/Blue Dynamic Siren PointLights on the 3 Closest Active Police Cruisers
  const sLights = ctx.sirenPointLights;
  if (Array.isArray(sLights)) {
    const topCops = [bestLightCop0, bestLightCop1, bestLightCop2];
    const basePeak = ctx.timePreset === 'night' ? 9.6 : (ctx.timePreset === 'dusk' || ctx.timePreset === 'golden') ? 6.8 : 3.8;
    for (let li = 0; li < sLights.length; li++) {
      const sl = sLights[li];
      const targetCop = wanted > 0 ? topCops[li] : null;
      if (targetCop && !targetCop.dead) {
        const isRed = !!targetCop._sirenIsRed;
        const pulse = targetCop._sirenPulse ?? 1.0;
        const cRx = targetCop.fwdZ || 0;
        const cRz = -(targetCop.fwdX || 0);
        const sideShift = isRed ? -0.58 : 0.58;

        sl.visible = true;
        sl.color.setHex(isRed ? 0xff1430 : 0x1878ff);
        sl.intensity = basePeak * pulse;
        sl.position.set(
          targetCop.x + cRx * sideShift,
          (targetCop.h || 1.55) + 0.72,
          targetCop.z + cRz * sideShift
        );
      } else {
        sl.intensity = 0;
        sl.visible = false;
      }
    }
  }

  // Foot Cops / SWAT LOS & Close-Pin Check
  let minFootCopDist = Infinity;
  const footEnemies = ctx.enemiesFoot || [];
  for (let i = 0; i < footEnemies.length; i++) {
    const e = footEnemies[i];
    if (!e || e.dead) continue;
    const isLaw = e.kind === 'cop' || e.kind === 'swat' || (!e.isIndoorGuard && wanted > 0);
    if (!isLaw) continue;
    const d = Math.hypot(P.x - e.x, P.z - e.z);
    if (d < minFootCopDist) minFootCopDist = d;
    if (wanted > 0 && d <= 52 && hasCityLOS(ctx, e.x, e.z, P.x, P.z, 52)) {
      e.hasLOS = true;
      anySpotted = true;
    } else {
      e.hasLOS = false;
    }
  }

  // Update Siren Audio Intensity based on closest pursuing unit
  if (wanted > 0 && minCopCarDist < 125) {
    playSFX(ctx, ['updateSiren', 'setSiren'], Math.max(0.08, 1 - minCopCarDist / 125), wanted);
  } else {
    playSFX(ctx, ['updateSiren', 'setSiren'], 0, 0);
  }

  // --------------------------------------------------------------------------
  // 7. Police Helicopter (★4–★5) Low-Altitude Pursuit & Cinematic Searchlight
  // --------------------------------------------------------------------------
  const heli = ctx.heli;
  if (heli) {
    // Sync external shootdown cooldowns if set by characters.js weapon/grenade hits
    if ((heli.cooldown || 0) > 0 || (heli.respawnTimer || 0) > 0) {
      heli.respawnCooldown = Math.max(heli.respawnCooldown || 0, heli.cooldown || 0, heli.respawnTimer || 0);
      heli.cooldown = 0;
      heli.respawnTimer = 0;
      heli.spotlightPivot.visible = false;
      heli.groundDisc.visible = false;
      if (heli.spotGroundLight) heli.spotGroundLight.intensity = 0;
    }
    if (heli.respawnCooldown > 0) {
      heli.respawnCooldown = Math.max(0, heli.respawnCooldown - dt);
    }

    // Check if player shot down the helicopter
    if (heli.active && (heli.dead || (heli.hp !== undefined && heli.hp <= 0))) {
      heli.active = false;
      heli.dead = false;
      heli.hasLOS = false;
      heli.hp = heli.maxHp;
      heli.respawnCooldown = 38.0;
      heli.root.visible = false;
      heli.spotlightPivot.visible = false;
      heli.groundDisc.visible = false;
      if (heli.spotGroundLight) heli.spotGroundLight.intensity = 0;

      ctx.screenShake = Math.max(ctx.screenShake || 0, 0.95);
      ctx.callbacks?.triggerExplosion?.(heli.x, heli.y, heli.z, 12.5, 180, true);
      ctx.callbacks?.spawnParticles?.(heli.x, heli.y, heli.z, 0xf97316, 48, 15.0);
      ctx.callbacks?.addToast?.('LSPD 警察ヘリを撃墜した！ (航空追跡 38秒間停止)', 'heist');
      playSFX(ctx, ['updateHeli', 'setHeli'], 0);
    }

    const shouldDeployHeli = wanted >= 4 && heli.respawnCooldown <= 0 && !P.dead && !P.busted;
    if (shouldDeployHeli && !heli.active) {
      heli.active = true;
      heli.hp = heli.maxHp;
      heli.x = P.x - 85;
      heli.y = 22.0;
      heli.z = P.z - 85;
      heli.spotX = P.x;
      heli.spotZ = P.z;
      heli.root.visible = true;
      ctx.callbacks?.addToast?.('LSPD 警察ヘリコプターが低空展開！ サーチライトを警戒せよ！', 'warn');
    } else if (!shouldDeployHeli && heli.active) {
      heli.active = false;
      heli.hasLOS = false;
      heli.root.visible = false;
      heli.spotlightPivot.visible = false;
      heli.groundDisc.visible = false;
      if (heli.spotGroundLight) heli.spotGroundLight.intensity = 0;
      playSFX(ctx, ['updateHeli', 'setHeli'], 0);
    }

    if (heli.active) {
      heli.mainRotor.rotation.y += dt * 32;
      heli.tailRotor.rotation.x += dt * 38;

      // Alternating Red/Blue Belly Strobe
      const stBlue = Math.sin(now * 15) > 0;
      heli.strobeMat.color.setHex(stBlue ? 0x2563eb : 0xff1430);
      heli.strobeMat.emissive.setHex(stBlue ? 0x1d4ed8 : 0xdc2626);

      // Dramatic Low-Altitude Orbit (20.5m..23.5m) keeping clear of tall skyscraper cores
      if (!inQaGrace) {
        heli.orbitAngle += dt * 0.44;
        const anchorX = (P.spotted || heli.hasLOS) ? P.x : (P.lastSeenX ?? P.x);
        const anchorZ = (P.spotted || heli.hasLOS) ? P.z : (P.lastSeenZ ?? P.z);
        let desiredX = anchorX + Math.cos(heli.orbitAngle) * 22;
        let desiredZ = anchorZ + Math.sin(heli.orbitAngle) * 22;

        // Nudge low-flying helicopter toward nearest avenue corridor so it swoops down street canyons cleanly!
        let nearRx = ROAD_COORDS[0], minDx = Infinity;
        let nearRz = ROAD_COORDS[0], minDz = Infinity;
        for (let r = 0; r < ROAD_COORDS.length; r++) {
          const dxR = Math.abs(desiredX - ROAD_COORDS[r]);
          const dzR = Math.abs(desiredZ - ROAD_COORDS[r]);
          if (dxR < minDx) { minDx = dxR; nearRx = ROAD_COORDS[r]; }
          if (dzR < minDz) { minDz = dzR; nearRz = ROAD_COORDS[r]; }
        }
        if (minDx > 13 && minDz > 13) {
          if (minDx < minDz) desiredX = THREE.MathUtils.lerp(desiredX, nearRx, 0.72);
          else desiredZ = THREE.MathUtils.lerp(desiredZ, nearRz, 0.72);
        }

        heli.vx = THREE.MathUtils.lerp(heli.vx, (desiredX - heli.x) * 1.45, dt * 2.4);
        heli.vz = THREE.MathUtils.lerp(heli.vz, (desiredZ - heli.z) * 1.45, dt * 2.4);
        heli.x += heli.vx * dt;
        heli.z += heli.vz * dt;
      }
      const targetAlt = 22.0 + Math.sin(now * 1.85) * 1.4;
      heli.y = THREE.MathUtils.lerp(heli.y || 22.0, targetAlt, Math.min(1, dt * 4.5));

      // Update AABB so player gunfire / grenade launcher can hit ctx.heli!
      heli.minX = heli.x - 3.8;
      heli.maxX = heli.x + 3.8;
      heli.minY = heli.y - 2.1;
      heli.maxY = heli.y + 2.1;
      heli.minZ = heli.z - 4.5;
      heli.maxZ = heli.z + 4.5;

      const lookDX = P.x - heli.x;
      const lookDZ = P.z - heli.z;
      heli.yaw = Math.atan2(lookDX, lookDZ);
      heli.root.position.set(heli.x, heli.y, heli.z);
      const fwdPitch = 0.11 + Math.min(0.08, Math.hypot(heli.vx, heli.vz) * 0.004);
      const bankRoll = -0.11 * Math.cos(heli.orbitAngle);
      heli.root.rotation.set(fwdPitch, heli.yaw, bankRoll);

      // Check Helicopter Spotlight LOS
      const hDist2D = Math.hypot(lookDX, lookDZ);
      const inOpenRoad = ROAD_COORDS.some((rc) => Math.abs(P.x - rc) < 13.5 || Math.abs(P.z - rc) < 13.5);
      const heliCanSee = !playerRoofed && (inOpenRoad ? hDist2D < 78 : hDist2D < 26);
      heli.hasLOS = heliCanSee;
      if (heliCanSee) anySpotted = true;

      if (!inQaGrace) {
        const anchorX = (P.spotted || heliCanSee) ? P.x : (P.lastSeenX ?? P.x);
        const anchorZ = (P.spotted || heliCanSee) ? P.z : (P.lastSeenZ ?? P.z);
        const tgtSpotX = heliCanSee ? P.x : anchorX + Math.sin(now * 1.3) * 14;
        const tgtSpotZ = heliCanSee ? P.z : anchorZ + Math.cos(now * 1.1) * 14;
        heli.spotX = THREE.MathUtils.lerp(heli.spotX, tgtSpotX, dt * 4.2);
        heli.spotZ = THREE.MathUtils.lerp(heli.spotZ, tgtSpotZ, dt * 4.2);
      }

      // Orient Volumetric Spotlight Cone from Helicopter Belly to Ground Circle
      heli.spotlightPivot.visible = true;
      heli.spotlightPivot.position.set(heli.x, heli.y - 1.05, heli.z);
      _v1.set(heli.spotX, 0.08, heli.spotZ);
      heli.spotlightPivot.lookAt(_v1);
      const beamLen = heli.spotlightPivot.position.distanceTo(_v1);
      heli.coneMesh.scale.set(1, 1, beamLen);

      const isNightLike = ctx.timePreset === 'night' || ctx.timePreset === 'dusk';
      if (heli.coneUniforms?.uOpacity) {
        heli.coneUniforms.uOpacity.value = ctx.timePreset === 'night' ? 0.095 : isNightLike ? 0.062 : 0.026;
      } else if (heli.coneMat) {
        heli.coneMat.opacity = isNightLike ? 0.08 : 0.025;
      }
      heli.groundDisc.visible = true;
      heli.groundDisc.position.set(heli.spotX, 0.06, heli.spotZ);
      heli.groundMat.opacity = ctx.timePreset === 'night' ? 0.58 : isNightLike ? 0.38 : 0.18;
      if (heli.spotGroundLight) {
        heli.spotGroundLight.position.set(heli.spotX, 3.6, heli.spotZ);
        heli.spotGroundLight.intensity = ctx.timePreset === 'night' ? 6.2 : isNightLike ? 3.5 : 1.1;
      }

      // Occasional ★5 Helicopter Sharpshooter Burst when Spotlighting Player
      if (wanted >= 5 && heliCanSee && !inQaGrace) {
        heli.burstTimer -= dt;
        if (heli.burstTimer <= 0) {
          heli.burstTimer = 2.1 + Math.random() * 0.9;
          const spreadX = P.x + (Math.random() - 0.5) * 2.8;
          const spreadZ = P.z + (Math.random() - 0.5) * 2.8;
          ctx.callbacks?.spawnTracer?.(heli.x, heli.y - 1.15, heli.z, spreadX, 1.0, spreadZ, 0xfef08a);
          if (Math.hypot(spreadX - P.x, spreadZ - P.z) < 1.35) {
            ctx.callbacks?.damagePlayer?.(8, 'LSPD ヘリ狙撃');
          }
        }
      }

      playSFX(ctx, ['updateHeli', 'setHeli'], Math.max(0.18, 1 - hDist2D / 120));
    }
  }

  // --------------------------------------------------------------------------
  // 8. Wanted EVADING Timer & Close-Range BUSTED Arrest Progression
  // --------------------------------------------------------------------------
  if (wanted > 0 && !P.dead && !P.wasted && !P.busted) {
    P.spotted = anySpotted;
    P.evading = !anySpotted;

    if (anySpotted) {
      P.lastSeenX = P.x;
      P.lastSeenZ = P.z;
      P.evadeProg = Math.max(0, (P.evadeProg || 0) - dt * 0.5);
    } else {
      const evadeDuration = 9.0 + wanted * 3.0;
      P.evadeProg = Math.min(1.0, (P.evadeProg || 0) + dt / evadeDuration);
      if (P.evadeProg >= 1.0) {
        P.wanted = 0;
        P.spotted = false;
        P.evading = false;
        P.evadeProg = 0;
        P.bustedProg = 0;
        ctx.callbacks?.showBanner?.(
          'WANTED CLEARED // 逃走成功',
          '警察の捜索網を完全に振り切った！',
          'clear'
        );
        if ((P.loot || 0) > 0) {
          bankDirtyLoot(ctx, '逃走成功・未洗浄ルートを口座へ洗浄完了！');
        }
      }
    }

    // Close-range Police Pin -> BUSTED!
    const playerSpd = curCar
      ? Math.max(Math.hypot(curCar.vx || 0, curCar.vz || 0), Math.abs(curCar.speed || 0))
      : Math.hypot(P.vx || 0, P.vz || 0);
    const isRagdolled = !!(P.ragdoll || P.knockdown || P.ragdollStage || (P.ragdollTimer && P.ragdollTimer > 0));
    const pinnedByPolice = (minCopCarDist < 6.8 || minFootCopDist < 4.2) && (playerSpd < 2.6 || isRagdolled);

    if (pinnedByPolice) {
      P.bustedProg = Math.min(1.0, (P.bustedProg || 0) + dt * (isRagdolled ? 0.58 : 0.36));
      if (P.bustedProg >= 1.0) {
        P.busted = true;
        P.bustedProg = 1.0;
        P.loot = 0;
        P.vx = 0;
        P.vz = 0;
        if (typeof ctx.callbacks?.triggerBusted === 'function') {
          ctx.callbacks.triggerBusted();
        } else {
          ctx.callbacks?.showBanner?.(
            'BUSTED // 逮捕された',
            '警察に包囲・拘束され、未洗浄ルートは没収された',
            'busted'
          );
        }
      }
    } else {
      P.bustedProg = Math.max(0, (P.bustedProg || 0) - dt * 0.55);
    }
  } else {
    P.spotted = false;
    P.evading = false;
    P.evadeProg = 0;
    if (!P.busted) P.bustedProg = 0;
  }
}
