// ============================================================================
// LOS METRO // V — Photorealistic Clearcoat Vehicles, Weight-Transfer Physics & Traffic AI
// ============================================================================
import * as THREE from 'three';
import { CITY_HALF, ROAD_COORDS, ROAD_W, CAR_SPECS } from './config.js';
import { resolveCircleWalls } from './collision.js';

// ----------------------------------------------------------------------------
// Module-level Caches & Scratch Vectors (Zero Hot-Loop Allocations)
// ----------------------------------------------------------------------------
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _box3 = new THREE.Box3();

let _nextVehicleUid = 1;
const _geoCache = new Map();
const _texCache = new Map();
const _sharedMats = {};
const _activeHydrantGeysers = [];

const GEAR_NAMES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
const GEAR_RATIOS = [0.19, 0.34, 0.51, 0.69, 0.86, 1.08];
const LANE_OFFSET = 5.2;

const FALLBACK_SPECS = {
  police: {
    id: 'police',
    name: 'VAPID STANIER LSPD',
    price: 0,
    col: 0x0c1017,
    trim: 0xf8fafc,
    maxSpd: 58,
    accel: 33,
    brakeDecel: 45,
    grip: 9.2,
    highSpdUndersteer: 0.58,
    brakeTurnBoost: 0.44,
    driftGrip: 2.55,
    turn: 2.42,
    hp: 165,
    mass: 1.35,
    kind: 'cruiser'
  },
  cruiser: {
    id: 'cruiser',
    name: 'VAPID STANIER LSPD',
    price: 0,
    col: 0x0c1017,
    trim: 0xf8fafc,
    maxSpd: 58,
    accel: 33,
    brakeDecel: 45,
    grip: 9.2,
    highSpdUndersteer: 0.58,
    brakeTurnBoost: 0.44,
    driftGrip: 2.55,
    turn: 2.42,
    hp: 165,
    mass: 1.35,
    kind: 'cruiser'
  },
  interceptor: {
    id: 'interceptor',
    name: 'LSPD INTERCEPTOR GT',
    price: 0,
    col: 0x0c1017,
    trim: 0xf8fafc,
    maxSpd: 68,
    accel: 39,
    brakeDecel: 49,
    grip: 9.9,
    highSpdUndersteer: 0.58,
    brakeTurnBoost: 0.48,
    driftGrip: 2.40,
    turn: 2.58,
    hp: 185,
    mass: 1.25,
    kind: 'interceptor'
  },
  swat: {
    id: 'swat',
    name: 'NOOSE ENFORCER BEARCAT',
    price: 0,
    col: 0x18202c,
    trim: 0x0b0f16,
    maxSpd: 48,
    accel: 26,
    brakeDecel: 40,
    grip: 8.6,
    highSpdUndersteer: 0.66,
    brakeTurnBoost: 0.38,
    driftGrip: 2.95,
    turn: 2.02,
    hp: 340,
    mass: 2.45,
    kind: 'swat'
  }
};

// Curated Metallic & Showroom Clearcoat Automotive Paint Palettes for Street Traffic
const TRAFFIC_PALETTES = {
  ferrari: [0xd9141e, 0xd9141e, 0xd9141e, 0xfacc15, 0xf8fafc, 0x1d4ed8, 0xd9141e, 0xfacc15],
  comet: [0xfacc15, 0xdc2626, 0x0284c7, 0xf1f5f9, 0x16a34a, 0xcbd5e1, 0x7c3aed, 0xf97316],
  tuner: [0x0284c7, 0xf8fafc, 0xdc2626, 0x4338ca, 0x475569, 0xeab308, 0x0f766e],
  sedan: [0xcbd5e1, 0xf1f5f9, 0x334155, 0x172554, 0x7f1d1d, 0x111620, 0x94a3b8, 0x64748b],
  suv: [0x111620, 0xf1f5f9, 0x334155, 0x1e3a5f, 0x7f1d1d, 0x14532d, 0x94a3b8]
};

// ----------------------------------------------------------------------------
// Geometry Welding & Buffer Merge Helpers (Cached Once per Archetype, Zero NaN)
// ----------------------------------------------------------------------------
function mergeBufferGeometries(geos) {
  const nonIndexed = [];
  let totalVerts = 0;
  let hasAnyUv = false;
  for (let i = 0; i < geos.length; i++) {
    if (!geos[i]) continue;
    const g = geos[i].index ? geos[i].toNonIndexed() : geos[i];
    const pos = g.getAttribute('position');
    if (!pos || pos.count === 0) continue;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (g.getAttribute('uv')) hasAnyUv = true;
    nonIndexed.push(g);
    totalVerts += pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = hasAnyUv ? new Float32Array(totalVerts * 2) : null;
  let offset3 = 0;
  let offset2 = 0;

  for (let i = 0; i < nonIndexed.length; i++) {
    const pos = nonIndexed[i].getAttribute('position');
    const nrm = nonIndexed[i].getAttribute('normal');
    const uv = nonIndexed[i].getAttribute('uv');
    positions.set(pos.array, offset3);
    if (nrm && nrm.array.length === pos.array.length) {
      normals.set(nrm.array, offset3);
    }
    if (uvs && uv && uv.array.length === pos.count * 2) {
      uvs.set(uv.array, offset2);
    }
    offset3 += pos.count * 3;
    offset2 += pos.count * 2;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) {
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  return merged;
}

const _bakeMat4 = new THREE.Matrix4();
const _bakePos = new THREE.Vector3();
const _bakeQuat = new THREE.Quaternion();
const _bakeScale = new THREE.Vector3(1, 1, 1);
const _bakeEuler = new THREE.Euler();

function bakeGeo(srcGeo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  _bakeEuler.set(rx, ry, rz, 'XYZ');
  _bakeQuat.setFromEuler(_bakeEuler);
  _bakePos.set(x, y, z);
  _bakeScale.set(sx, sy, sz);
  _bakeMat4.compose(_bakePos, _bakeQuat, _bakeScale);
  g.applyMatrix4(_bakeMat4);
  return g;
}

function weldAndSmoothNormals(srcGeo, creaseDeg = 58) {
  const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
  const pos = geo.getAttribute('position');
  if (!pos || pos.count < 3) return geo;

  const count = pos.count;
  const arr = pos.array;
  const faceCount = Math.floor(count / 3);
  const faceNormals = new Float32Array(faceCount * 3);

  for (let f = 0; f < faceCount; f++) {
    const i0 = f * 9;
    const ax = arr[i0], ay = arr[i0 + 1], az = arr[i0 + 2];
    const bx = arr[i0 + 3], by = arr[i0 + 4], bz = arr[i0 + 5];
    const cx = arr[i0 + 6], cy = arr[i0 + 7], cz = arr[i0 + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      nx /= len; ny /= len; nz /= len;
    } else {
      nx = 0; ny = 1; nz = 0;
    }
    faceNormals[f * 3] = nx;
    faceNormals[f * 3 + 1] = ny;
    faceNormals[f * 3 + 2] = nz;
  }

  const buckets = new Map();
  for (let v = 0; v < count; v++) {
    const x = arr[v * 3];
    const y = arr[v * 3 + 1];
    const z = arr[v * 3 + 2];
    const key = `${Math.round(x * 400)}_${Math.round(y * 400)}_${Math.round(z * 400)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(v);
  }

  const cosThresh = Math.cos((creaseDeg * Math.PI) / 180);
  const outNormals = new Float32Array(count * 3);

  for (const list of buckets.values()) {
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const fA = Math.floor(v / 3) * 3;
      const nAx = faceNormals[fA], nAy = faceNormals[fA + 1], nAz = faceNormals[fA + 2];
      let sx = 0, sy = 0, sz = 0;
      for (let j = 0; j < list.length; j++) {
        const fB = Math.floor(list[j] / 3) * 3;
        const nBx = faceNormals[fB], nBy = faceNormals[fB + 1], nBz = faceNormals[fB + 2];
        if (nAx * nBx + nAy * nBy + nAz * nBz >= cosThresh) {
          sx += nBx; sy += nBy; sz += nBz;
        }
      }
      const len = Math.hypot(sx, sy, sz);
      if (len > 1e-6) {
        outNormals[v * 3] = sx / len;
        outNormals[v * 3 + 1] = sy / len;
        outNormals[v * 3 + 2] = sz / len;
      } else {
        outNormals[v * 3] = nAx;
        outNormals[v * 3 + 1] = nAy;
        outNormals[v * 3 + 2] = nAz;
      }
    }
  }

  geo.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  return geo;
}

// ----------------------------------------------------------------------------
// Procedural PBR Detail & Decal Textures (Cached)
// ----------------------------------------------------------------------------
function getDropShadowTexture() {
  if (_texCache.has('dropShadow')) return _texCache.get('dropShadow');
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, 128, 256);

  g.save();
  g.translate(64, 128);
  g.scale(1.0, 2.0);
  const grad = g.createRadialGradient(0, 0, 10, 0, 0, 60);
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.86)');
  grad.addColorStop(0.54, 'rgba(0, 0, 0, 0.68)');
  grad.addColorStop(0.80, 'rgba(0, 0, 0, 0.24)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(0, 0, 62, 0, Math.PI * 2);
  g.fill();
  g.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('dropShadow', tex);
  return tex;
}

function getHeadlightPoolTexture() {
  if (_texCache.has('headlightPool')) return _texCache.get('headlightPool');
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, 128, 256);

  for (const cx of [42, 86]) {
    g.save();
    g.translate(cx, 232);
    g.scale(0.55, 2.15);
    const grad = g.createRadialGradient(0, -10, 4, 0, -48, 86);
    grad.addColorStop(0.0, 'rgba(224, 242, 254, 0.42)');
    grad.addColorStop(0.35, 'rgba(186, 230, 253, 0.18)');
    grad.addColorStop(0.72, 'rgba(125, 211, 252, 0.04)');
    grad.addColorStop(1.0, 'rgba(125, 211, 252, 0.0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, -44, 86, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('headlightPool', tex);
  return tex;
}

function getHeadlightConeTexture() {
  if (_texCache.has('headlightCone')) return _texCache.get('headlightCone');
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, 128, 256);

  // Smooth axial + radial alpha falloff so cone edges and far base fade 100% invisibly
  const img = g.createImageData(128, 256);
  const data = img.data;
  for (let y = 0; y < 256; y++) {
    // ConeGeometry UV v=1 at apex (near headlight lens), v=0 at wide far base
    const v = 1.0 - y / 255;
    const axial = Math.pow(v, 2.35) * Math.sin(Math.min(1, (1.0 - v) * 9.0) * Math.PI * 0.5);
    for (let x = 0; x < 128; x++) {
      const idx = (y * 128 + x) * 4;
      const a = Math.min(1, Math.max(0, axial));
      data[idx] = 232;
      data[idx + 1] = 246;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('headlightCone', tex);
  return tex;
}

function getGrilleTexture() {
  if (_texCache.has('grille')) return _texCache.get('grille');
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const g = canvas.getContext('2d');
  g.fillStyle = '#04060a';
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = '#475569';
  g.lineWidth = 2.4;
  for (let y = 0; y < 64; y += 8) {
    for (let x = (y % 16 === 0 ? 0 : 8); x < 64; x += 16) {
      g.strokeRect(x + 1, y + 1, 12, 6);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2);
  _texCache.set('grille', tex);
  return tex;
}

function getIntercoolerTexture() {
  if (_texCache.has('intercooler')) return _texCache.get('intercooler');
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const g = canvas.getContext('2d');
  g.fillStyle = '#94a3b8';
  g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#1e293b';
  for (let y = 5; y < 59; y += 6) {
    g.fillRect(8, y, 112, 2.6);
  }
  g.strokeStyle = '#e2e8f0';
  g.lineWidth = 5;
  g.strokeRect(3, 3, 122, 58);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set('intercooler', tex);
  return tex;
}

function getLicensePlateTexture(variant = 'sa') {
  const key = `plate_${variant}`;
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const g = canvas.getContext('2d');

  if (variant === 'exempt') {
    g.fillStyle = '#f8fafc';
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, 256, 34);
    g.strokeStyle = '#1e293b';
    g.lineWidth = 6;
    g.strokeRect(4, 4, 248, 120);
    g.fillStyle = '#facc15';
    g.font = '900 18px sans-serif';
    g.textAlign = 'center';
    g.fillText('SAN ANDREAS // EXEMPT', 128, 24);
    g.fillStyle = '#0f172a';
    g.font = '900 48px monospace';
    g.fillText('1492801', 128, 96);
  } else {
    g.fillStyle = '#f8fafc';
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#172554';
    g.fillRect(0, 0, 256, 36);
    g.fillStyle = '#dc2626';
    g.fillRect(18, 8, 26, 18);
    g.fillRect(212, 8, 26, 18);
    g.strokeStyle = '#1e293b';
    g.lineWidth = 6;
    g.strokeRect(4, 4, 248, 120);
    g.fillStyle = '#facc15';
    g.font = '900 20px sans-serif';
    g.textAlign = 'center';
    g.fillText('SAN ANDREAS', 128, 25);
    g.fillStyle = '#0f172a';
    g.font = '900 46px monospace';
    g.fillText(variant === 'ferrari' ? '458ROSSO' : '6LMV904', 128, 96);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set(key, tex);
  return tex;
}

function getLiveryDecalTexture(kind) {
  const key = `livery_${kind}`;
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const g = canvas.getContext('2d');

  if (kind === 'police') {
    // Authentic Vapid Stanier LSPD Polar White Pursuit Door Livery + Gold Shield + OBEY & SURVIVE
    g.fillStyle = '#f8fafc';
    g.fillRect(0, 0, 512, 256);
    // Lower black rocker border & crisp gold-navy accent pinstripe
    g.fillStyle = '#080b11';
    g.fillRect(0, 212, 512, 44);
    g.fillStyle = '#eab308';
    g.fillRect(0, 206, 512, 6);

    // Gold & Navy 7-Point LSPD Star Shield Crest
    g.save();
    g.translate(80, 102);
    g.fillStyle = '#0f172a';
    g.beginPath();
    g.arc(0, 0, 48, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1e3a8a';
    g.beginPath();
    g.arc(0, 0, 42, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#eab308';
    g.lineWidth = 6;
    g.stroke();
    g.fillStyle = '#facc15';
    for (let s = 0; s < 7; s++) {
      const a = (s * Math.PI * 2) / 7 - Math.PI / 2;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a - 0.19) * 16, Math.sin(a - 0.19) * 16);
      g.lineTo(Math.cos(a) * 34, Math.sin(a) * 34);
      g.lineTo(Math.cos(a + 0.19) * 16, Math.sin(a + 0.19) * 16);
      g.closePath();
      g.fill();
    }
    g.fillStyle = '#1e3a8a';
    g.beginPath();
    g.arc(0, 0, 11, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fef08a';
    g.font = '900 10px sans-serif';
    g.textAlign = 'center';
    g.fillText('LSPD', 0, 4);
    g.restore();

    g.fillStyle = '#090d14';
    g.font = '900 68px sans-serif';
    g.fillText('POLICE', 144, 102);
    g.fillStyle = '#1e293b';
    g.font = '900 22px sans-serif';
    g.fillText('LSPD // CITY OF LOS METRO', 146, 138);
    // Iconic GTA V LSPD Motto Ribbon
    g.fillStyle = '#0f172a';
    g.fillRect(146, 150, 266, 28);
    g.strokeStyle = '#eab308';
    g.lineWidth = 2.5;
    g.strokeRect(146, 150, 266, 28);
    g.fillStyle = '#facc15';
    g.font = 'italic 900 18px sans-serif';
    g.fillText('"OBEY & SURVIVE"', 158, 170);

    g.fillStyle = '#dc2626';
    g.font = '900 34px sans-serif';
    g.fillText('911', 428, 56);
    g.fillStyle = '#1e3a8a';
    g.font = 'bold 14px sans-serif';
    g.fillText('EMERGENCY', 416, 74);
    g.fillStyle = '#f8fafc';
    g.font = 'bold 20px monospace';
    g.fillText('UNIT 32 // LSPD PATROL', 146, 239);
  } else if (kind === 'police_roof') {
    g.fillStyle = '#f8fafc';
    g.fillRect(0, 0, 512, 256);
    g.strokeStyle = '#cbd5e1';
    g.lineWidth = 8;
    g.strokeRect(8, 8, 496, 240);
    g.fillStyle = '#090d14';
    g.font = '900 168px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('32', 256, 134);
  } else if (kind === 'swat') {
    g.fillStyle = '#141b26';
    g.fillRect(0, 0, 512, 256);
    // Tactical rivets
    g.fillStyle = '#334155';
    for (let x = 16; x < 500; x += 28) {
      g.fillRect(x, 10, 5, 5);
      g.fillRect(x, 240, 5, 5);
    }
    g.strokeStyle = '#475569';
    g.lineWidth = 5;
    g.strokeRect(10, 10, 492, 236);
    g.fillStyle = '#f8fafc';
    g.font = '900 78px sans-serif';
    g.textAlign = 'center';
    g.fillText('N.O.O.S.E.', 256, 118);
    g.fillStyle = '#38bdf8';
    g.font = 'bold 26px sans-serif';
    g.fillText('LSPD SWAT // TACTICAL UNIT', 256, 164);
    g.fillStyle = '#94a3b8';
    g.font = 'bold 18px monospace';
    g.fillText('ARMORED RESCUE BEARCAT // 04', 256, 204);
  } else {
    // Gruppe Sechs Armored Bullion Transport
    g.fillStyle = '#f4f7fb';
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = '#065f46';
    g.fillRect(0, 0, 512, 62);
    g.fillRect(0, 192, 512, 64);
    g.fillStyle = '#eab308';
    g.fillRect(0, 62, 512, 12);
    g.fillRect(0, 182, 512, 10);
    // Green hex shield icon
    g.fillStyle = '#047857';
    g.beginPath();
    g.arc(76, 128, 34, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    g.font = '900 36px sans-serif';
    g.textAlign = 'center';
    g.fillText('G6', 76, 141);

    g.fillStyle = '#0f172a';
    g.font = '900 46px sans-serif';
    g.textAlign = 'left';
    g.fillText('GRUPPE SECHS', 128, 126);
    g.font = 'bold 22px sans-serif';
    g.fillStyle = '#065f46';
    g.fillText('ARMORED TRANSPORT // 808', 130, 160);
    g.fillStyle = '#f8fafc';
    g.font = 'bold 20px monospace';
    g.fillText('HIGH SECURITY BULLION VAULT', 130, 230);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set(key, tex);
  return tex;
}

function getSharedMaterials() {
  if (_sharedMats.initialized) return _sharedMats;
  _sharedMats.initialized = true;

  _sharedMats.tire = new THREE.MeshStandardMaterial({
    color: 0x14161b,
    roughness: 0.85,
    metalness: 0.06
  });
  _sharedMats.ferrariTire = new THREE.MeshStandardMaterial({
    color: 0x15171c,
    roughness: 0.84,
    metalness: 0.06
  });
  _sharedMats.alloySilver = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.18,
    metalness: 0.88,
    envMapIntensity: 1.65
  });
  _sharedMats.alloyGunmetal = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.20,
    metalness: 0.88,
    envMapIntensity: 1.55
  });
  _sharedMats.alloyGold = new THREE.MeshStandardMaterial({
    color: 0xd4af37,
    roughness: 0.20,
    metalness: 0.88,
    envMapIntensity: 1.6
  });
  _sharedMats.alloyDark = new THREE.MeshStandardMaterial({
    color: 0x1e2430,
    roughness: 0.22,
    metalness: 0.86,
    envMapIntensity: 1.4
  });
  _sharedMats.rotor = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.30,
    metalness: 0.86
  });
  _sharedMats.caliperRed = new THREE.MeshPhysicalMaterial({
    color: 0xdc2626,
    roughness: 0.20,
    metalness: 0.50,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06
  });
  _sharedMats.caliperYellow = new THREE.MeshPhysicalMaterial({
    color: 0xfacc15,
    roughness: 0.20,
    metalness: 0.45,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06
  });
  _sharedMats.ferrariBadge = new THREE.MeshPhysicalMaterial({
    color: 0xfacc15,
    roughness: 0.16,
    metalness: 0.35,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04
  });
  _sharedMats.ferrariGlass = new THREE.MeshPhysicalMaterial({
    color: 0x0b121c,
    metalness: 0.10,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    transparent: true,
    opacity: 0.62,
    envMapIntensity: 1.9
  });
  _sharedMats.glass = new THREE.MeshPhysicalMaterial({
    color: 0x08101c,
    roughness: 0.03,
    metalness: 0.14,
    transparent: true,
    opacity: 0.70,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.52,
    reflectivity: 1.0,
    envMapIntensity: 2.30
  });
  _sharedMats.lspdWhite = new THREE.MeshPhysicalMaterial({
    color: 0xf8fafc,
    emissive: 0xf8fafc,
    emissiveIntensity: 0.04,
    metalness: 0.18,
    roughness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.52,
    reflectivity: 1.0,
    envMapIntensity: 2.35
  });
  _sharedMats.liveryPoliceDoor = new THREE.MeshPhysicalMaterial({
    map: getLiveryDecalTexture('police'),
    roughness: 0.14,
    metalness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    envMapIntensity: 1.95
  });
  _sharedMats.liveryPoliceRoof = new THREE.MeshPhysicalMaterial({
    map: getLiveryDecalTexture('police_roof'),
    roughness: 0.16,
    metalness: 0.14,
    clearcoat: 0.9,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.75
  });
  _sharedMats.liverySwat = new THREE.MeshStandardMaterial({
    map: getLiveryDecalTexture('swat'),
    roughness: 0.28,
    metalness: 0.20
  });
  _sharedMats.liveryArmored = new THREE.MeshStandardMaterial({
    map: getLiveryDecalTexture('armored'),
    roughness: 0.26,
    metalness: 0.18
  });
  _sharedMats.interiorDark = new THREE.MeshStandardMaterial({
    color: 0x0f131a,
    roughness: 0.78,
    metalness: 0.08
  });
  _sharedMats.pillarBlack = new THREE.MeshPhysicalMaterial({
    color: 0x090c12,
    roughness: 0.12,
    metalness: 0.35,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.4
  });
  _sharedMats.carbon = new THREE.MeshPhysicalMaterial({
    color: 0x12161f,
    roughness: 0.26,
    metalness: 0.42,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.25
  });
  _sharedMats.steelArmor = new THREE.MeshStandardMaterial({
    color: 0x1b222e,
    roughness: 0.46,
    metalness: 0.68,
    envMapIntensity: 1.15
  });
  _sharedMats.wheelWell = new THREE.MeshStandardMaterial({
    color: 0x06080c,
    roughness: 0.96,
    metalness: 0.04
  });
  _sharedMats.chrome = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.08,
    metalness: 0.96,
    envMapIntensity: 1.75
  });
  _sharedMats.grille = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: getGrilleTexture(),
    roughness: 0.50,
    metalness: 0.58
  });
  _sharedMats.intercooler = new THREE.MeshStandardMaterial({
    map: getIntercoolerTexture(),
    roughness: 0.34,
    metalness: 0.78
  });
  _sharedMats.plate = new THREE.MeshStandardMaterial({
    map: getLicensePlateTexture('sa'),
    roughness: 0.34,
    metalness: 0.18
  });
  _sharedMats.plateFerrari = new THREE.MeshStandardMaterial({
    map: getLicensePlateTexture('ferrari'),
    roughness: 0.32,
    metalness: 0.20
  });
  _sharedMats.platePolice = new THREE.MeshStandardMaterial({
    map: getLicensePlateTexture('exempt'),
    roughness: 0.32,
    metalness: 0.20
  });
  _sharedMats.headlight = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xe0f2fe,
    emissiveIntensity: 2.35,
    roughness: 0.05,
    metalness: 0.10
  });
  _sharedMats.drlWhite = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe0f2fe,
    emissiveIntensity: 2.65,
    roughness: 0.06,
    metalness: 0.08
  });
  _sharedMats.amber = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.65,
    roughness: 0.14
  });
  _sharedMats.tailRubyLens = new THREE.MeshPhysicalMaterial({
    color: 0x6b0712,
    emissive: 0xb90e1e,
    emissiveIntensity: 0.68,
    roughness: 0.12,
    metalness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04
  });
  _sharedMats.shutlineBlack = new THREE.MeshStandardMaterial({
    color: 0x05070b,
    roughness: 0.55,
    metalness: 0.12
  });
  _sharedMats.mirrorFace = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.03,
    metalness: 0.98,
    envMapIntensity: 1.85
  });
  _sharedMats.lightbarGlass = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    roughness: 0.05,
    metalness: 0.1,
    transparent: true,
    opacity: 0.34,
    clearcoat: 1.0
  });
  _sharedMats.nitroOuter = new THREE.MeshBasicMaterial({
    color: 0x06b6d4,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  _sharedMats.nitroCore = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  _sharedMats.dropShadow = new THREE.MeshBasicMaterial({
    map: getDropShadowTexture(),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  });
  _sharedMats.headlightPoolPlayer = new THREE.MeshBasicMaterial({
    map: getHeadlightPoolTexture(),
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  _sharedMats.headlightPoolTraffic = new THREE.MeshBasicMaterial({
    map: getHeadlightPoolTexture(),
    transparent: true,
    opacity: 0.15,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  _sharedMats.headlightConeXenon = new THREE.MeshBasicMaterial({
    map: getHeadlightConeTexture(),
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.09,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  _sharedMats.headlightConeHalogen = new THREE.MeshBasicMaterial({
    map: getHeadlightConeTexture(),
    color: 0xfffbeb,
    transparent: true,
    opacity: 0.085,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  _sharedMats.cashBundle = new THREE.MeshStandardMaterial({
    color: 0x15803d,
    emissive: 0x052e16,
    emissiveIntensity: 0.55,
    roughness: 0.52,
    metalness: 0.12
  });
  _sharedMats.cashStrap = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xca8a04,
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.25
  });
  _sharedMats.waterJet = new THREE.MeshStandardMaterial({
    color: 0xbae6fd,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.55,
    transparent: true,
    opacity: 0.72,
    roughness: 0.12,
    metalness: 0.1,
    depthWrite: false
  });

  return _sharedMats;
}

function createPaintMaterial(hexColor, opts = {}) {
  const col = new THREE.Color(hexColor);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  const isMatte = !!opts.matte;
  const isVivid = hsl.s > 0.42;
  const isDark = hsl.l < 0.14;
  // Automotive clearcoat over vivid/metallic basecoat: crisp HDRI horizon reflections + rich deep pigment
  const baseGlow = isMatte ? 0.02 : isVivid ? 0.16 : hsl.s > 0.25 ? 0.09 : hsl.l > 0.7 ? 0.04 : 0.015;

  const mat = new THREE.MeshPhysicalMaterial({
    color: col,
    emissive: col.clone(),
    emissiveIntensity: baseGlow,
    metalness: isMatte ? 0.24 : isVivid ? 0.16 : isDark ? 0.34 : 0.44,
    roughness: isMatte ? 0.44 : isDark ? 0.11 : 0.13,
    clearcoat: isMatte ? 0.20 : 1.0,
    clearcoatRoughness: isMatte ? 0.32 : 0.02,
    ior: 1.54,
    reflectivity: 1.0,
    sheen: 0.0,
    envMapIntensity: isMatte ? 1.25 : 2.45,
    vertexColors: false
  });
  mat.map = null;
  return mat;
}

function createBrakeMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 0xb90e1e,
    emissive: 0xff1128,
    emissiveIntensity: 1.45,
    roughness: 0.12,
    metalness: 0.16
  });
}

// ----------------------------------------------------------------------------
// Volumetric Night Headlight Cones (Merged Single Draw Call per Vehicle!)
// ----------------------------------------------------------------------------
function createVolumetricHeadlightCones(xOffset, yPos, zPos, warmHalogen = false) {
  const mats = getSharedMaterials();
  const pairKey = `volConePair_${xOffset.toFixed(2)}_${yPos.toFixed(2)}_${zPos.toFixed(2)}`;
  if (!_geoCache.has(pairKey)) {
    if (!_geoCache.has('volHeadlightCone')) {
      const cone = new THREE.ConeGeometry(0.68, 4.9, 16, 1, true);
      cone.translate(0, -2.45, 0);
      cone.rotateX(Math.PI / 2 - 0.075);
      _geoCache.set('volHeadlightCone', cone);
    }
    const baseCone = _geoCache.get('volHeadlightCone');
    const cL = bakeGeo(baseCone, -xOffset, yPos, zPos, 0, 0.03, 0);
    const cR = bakeGeo(baseCone, xOffset, yPos, zPos, 0, -0.03, 0);
    _geoCache.set(pairKey, mergeBufferGeometries([cL, cR]));
  }
  const coneMat = warmHalogen ? mats.headlightConeHalogen : mats.headlightConeXenon;
  const mesh = new THREE.Mesh(_geoCache.get(pairKey), coneMat);
  mesh.userData.noAO = true;
  mesh.visible = false; // Enabled only at dusk/night!
  return mesh;
}

// ----------------------------------------------------------------------------
// AAA 3D Recessed Concave Alloy Wheel Assembly (Hollow Lathe Tire + Twin-Spoke Star)
// ----------------------------------------------------------------------------
function getWheelGeometries(radius = 0.35, width = 0.27) {
  const key = `wheel_v2_${radius.toFixed(3)}_${width.toFixed(3)}`;
  if (_geoCache.has(key)) return _geoCache.get(key);

  const hw = width * 0.5;
  const rimR = radius * 0.69;

  // 1. Hollow Molded Rubber Tire (LatheGeometry around Y -> rotateZ(-PI/2) so +Y becomes +X outboard)
  const tirePts = [
    new THREE.Vector2(rimR * 0.98, -hw * 0.88),
    new THREE.Vector2(radius * 0.84, -hw * 0.99),
    new THREE.Vector2(radius * 0.96, -hw * 0.95),
    new THREE.Vector2(radius, -hw * 0.76),
    new THREE.Vector2(radius, hw * 0.76),
    new THREE.Vector2(radius * 0.96, hw * 0.95),
    new THREE.Vector2(radius * 0.84, hw * 0.99),
    new THREE.Vector2(rimR * 0.98, hw * 0.88),
    new THREE.Vector2(rimR * 0.95, hw * 0.72),
    new THREE.Vector2(rimR * 0.95, -hw * 0.72),
    new THREE.Vector2(rimR * 0.98, -hw * 0.88)
  ];
  const tireGeo = new THREE.LatheGeometry(tirePts, 28);
  tireGeo.rotateZ(-Math.PI / 2);
  tireGeo.computeVertexNormals();

  // 2. Recessed Concave Metallic Rim Barrel + Machined Outer Lip + 5-Twin-Spoke Star (Merged!)
  const rimParts = [];
  const barrelPts = [
    new THREE.Vector2(rimR * 0.86, -hw * 0.76),
    new THREE.Vector2(rimR * 0.86, hw * 0.52),
    new THREE.Vector2(rimR * 0.96, hw * 0.74),
    new THREE.Vector2(rimR * 1.01, hw * 0.88),
    new THREE.Vector2(rimR * 0.93, hw * 0.90),
    new THREE.Vector2(rimR * 0.82, hw * 0.58),
    new THREE.Vector2(rimR * 0.80, -hw * 0.76),
    new THREE.Vector2(rimR * 0.86, -hw * 0.76)
  ];
  const barrelGeo = new THREE.LatheGeometry(barrelPts, 24);
  barrelGeo.rotateZ(-Math.PI / 2);
  rimParts.push(barrelGeo);

  // Recessed central pentagon lug hub
  const hubDish = new THREE.CylinderGeometry(radius * 0.21, radius * 0.24, width * 0.26, 15);
  hubDish.rotateZ(-Math.PI / 2);
  hubDish.translate(hw * 0.30, 0, 0);
  rimParts.push(hubDish);

  // 5-Twin-Spoke (10 sculpted angled blades sweeping from recessed center hub out to outer rim lip!)
  const spokeLen = rimR * 0.76;
  for (let i = 0; i < 5; i++) {
    const baseAngle = (i * Math.PI * 2) / 5;
    for (const splitSign of [-1, 1]) {
      const a = baseAngle + splitSign * 0.145;
      const blade = new THREE.BoxGeometry(width * 0.13, spokeLen, radius * 0.052);
      // Slight concave dish angle from center hub outward to rim lip
      blade.rotateZ(-0.18);
      blade.rotateX(a);
      const midR = radius * 0.16 + spokeLen * 0.46;
      blade.translate(
        hw * 0.48,
        Math.cos(a) * midR,
        Math.sin(a) * midR
      );
      rimParts.push(blade);
    }
  }
  const alloyWheelGeo = mergeBufferGeometries(rimParts);

  // 3. Chrome Center Cap + 5 Lug Bolts
  const capParts = [];
  const centerCap = new THREE.CylinderGeometry(radius * 0.105, radius * 0.115, width * 0.08, 14);
  centerCap.rotateZ(-Math.PI / 2);
  centerCap.translate(hw * 0.45, 0, 0);
  capParts.push(centerCap);
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5 + 0.31;
    const lug = new THREE.CylinderGeometry(radius * 0.024, radius * 0.024, width * 0.07, 6);
    lug.rotateZ(-Math.PI / 2);
    lug.translate(hw * 0.44, Math.cos(a) * radius * 0.155, Math.sin(a) * radius * 0.155);
    capParts.push(lug);
  }
  const capGeo = mergeBufferGeometries(capParts);

  // Merge chrome center cap + 5 lug bolts directly into alloy wheel (or keep ultra-clean 2-mesh spinGroup: tire + alloy!)
  // Merging capGeo into alloyWheelGeo saves 4 draw calls per vehicle (100+ draw calls across traffic) while keeping bright alloy sheen!
  const fullAlloyGeo = mergeBufferGeometries([alloyWheelGeo, capGeo]);

  // 4. Inner Drilled Steel Brake Rotor & Brembo Caliper
  const rotorGeo = new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width * 0.14, 20);
  rotorGeo.rotateZ(-Math.PI / 2);

  const caliperGeo = new THREE.BoxGeometry(width * 0.36, radius * 0.42, radius * 0.24);

  const pack = { tireGeo, alloyWheelGeo: fullAlloyGeo, rotorGeo, caliperGeo, radius, width };
  _geoCache.set(key, pack);
  return pack;
}

function buildDetailedWheelAssembly(sideSign, radius, width, rimStyle = 'silver', yellowCaliper = false) {
  const mats = getSharedMaterials();
  const geos = getWheelGeometries(radius, width);

  const carrier = new THREE.Group();

  const rotor = new THREE.Mesh(geos.rotorGeo, mats.rotor);
  rotor.position.x = sideSign * width * 0.04;
  carrier.add(rotor);

  const caliper = new THREE.Mesh(
    geos.caliperGeo,
    yellowCaliper ? mats.caliperYellow : mats.caliperRed
  );
  caliper.position.set(sideSign * width * 0.10, radius * 0.13, radius * 0.28);
  carrier.add(caliper);

  // Spin group rotates around local X axis; child faceGroup orients outboard dish to -X or +X cleanly!
  const spinGroup = new THREE.Group();
  const faceGroup = new THREE.Group();
  if (sideSign < 0) {
    faceGroup.rotation.y = Math.PI;
  }

  const rimMat =
    rimStyle === 'dark'
      ? mats.alloyDark
      : rimStyle === 'gunmetal'
        ? mats.alloyGunmetal
        : rimStyle === 'gold'
          ? mats.alloyGold
          : mats.alloySilver;

  const tire = new THREE.Mesh(geos.tireGeo, mats.tire);
  tire.castShadow = true;
  tire.receiveShadow = true;
  faceGroup.add(tire);

  const alloy = new THREE.Mesh(geos.alloyWheelGeo, rimMat);
  alloy.castShadow = true;
  faceGroup.add(alloy);

  spinGroup.add(faceGroup);
  carrier.add(spinGroup);
  return { carrier, spinGroup, tireMesh: tire, alloyMesh: alloy };
}

function createNitroFlamePair(xOffset, yPos, zPos, includeTips = true, quadTips = false) {
  const mats = getSharedMaterials();
  if (!_geoCache.has('nitroOuter')) {
    const outer = new THREE.ConeGeometry(0.105, 0.78, 10, 1, true);
    outer.rotateX(Math.PI / 2);
    outer.translate(0, 0, 0.39);
    const inner = new THREE.ConeGeometry(0.058, 0.52, 8, 1, true);
    inner.rotateX(Math.PI / 2);
    inner.translate(0, 0, 0.25);
    const tipOuter = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.042, -0.09),
        new THREE.Vector2(0.056, -0.09),
        new THREE.Vector2(0.054, 0.08),
        new THREE.Vector2(0.044, 0.09),
        new THREE.Vector2(0.040, -0.09)
      ],
      14
    );
    tipOuter.rotateX(Math.PI / 2);
    _geoCache.set('nitroOuter', outer);
    _geoCache.set('nitroCore', inner);
    _geoCache.set('exhaustTipHollow', tipOuter);
    _geoCache.set('exhaustTipBore', new THREE.CircleGeometry(0.041, 14));
  }

  const tipGroup = new THREE.Group();
  const addHollowTip = (tx, ty, tz) => {
    const tip = new THREE.Mesh(_geoCache.get('exhaustTipHollow'), mats.chrome);
    tip.position.set(tx, ty, tz);
    const bore = new THREE.Mesh(_geoCache.get('exhaustTipBore'), mats.wheelWell);
    bore.position.set(tx, ty, tz + 0.055);
    tipGroup.add(tip, bore);
  };

  const makeSide = (sx) => {
    const flame = new THREE.Mesh(_geoCache.get('nitroOuter'), mats.nitroOuter);
    flame.position.set(sx * xOffset, yPos, zPos + 0.06);
    const core = new THREE.Mesh(_geoCache.get('nitroCore'), mats.nitroCore);
    flame.add(core);
    flame.visible = false;

    if (includeTips) {
      addHollowTip(sx * xOffset, yPos, zPos - 0.03);
      if (quadTips) {
        addHollowTip(sx * (xOffset - 0.118), yPos, zPos - 0.035);
      }
    }
    return flame;
  };

  const flameL = makeSide(-1);
  const flameR = makeSide(1);
  return { flameL, flameR, tipGroup };
}

function createPoliceLightbar(yPos, zPos, width = 1.16) {
  const mats = getSharedMaterials();
  const group = new THREE.Group();
  group.position.set(0, yPos, zPos);

  const lbKey = `police_lb_v2_${width.toFixed(2)}`;
  if (!_geoCache.has(lbKey)) {
    const trimParts = [
      bakeGeo(new THREE.BoxGeometry(0.09, 0.055, 0.22), -(width * 0.36), -0.015, 0),
      bakeGeo(new THREE.BoxGeometry(0.09, 0.055, 0.22), width * 0.36, -0.015, 0),
      bakeGeo(new THREE.BoxGeometry(width * 0.98, 0.030, 0.245), 0, 0.015, 0),
      bakeGeo(new THREE.BoxGeometry(0.03, 0.062, 0.235), 0, 0.048, 0)
    ];
    const takedownParts = [
      bakeGeo(new THREE.BoxGeometry(0.15, 0.054, 0.225), 0, 0.048, 0),
      bakeGeo(new THREE.BoxGeometry(0.045, 0.044, 0.16), -(width * 0.48), 0.046, 0),
      bakeGeo(new THREE.BoxGeometry(0.045, 0.044, 0.16), width * 0.48, 0.046, 0)
    ];
    const halfBarW = (width - 0.21) * 0.5;
    _geoCache.set(lbKey, {
      trimGeo: mergeBufferGeometries(trimParts),
      takedownGeo: mergeBufferGeometries(takedownParts),
      lightGeo: new THREE.BoxGeometry(halfBarW, 0.056, 0.205),
      domeGeo: new THREE.BoxGeometry(width + 0.02, 0.076, 0.265),
      halfBarW
    });
  }
  const lbGeos = _geoCache.get(lbKey);

  group.add(new THREE.Mesh(lbGeos.trimGeo, mats.pillarBlack));
  group.add(new THREE.Mesh(lbGeos.takedownGeo, mats.drlWhite));

  const matRed = new THREE.MeshStandardMaterial({
    color: 0xff1630,
    emissive: 0xff0a24,
    emissiveIntensity: 3.1,
    roughness: 0.08,
    metalness: 0.15
  });
  const matBlue = new THREE.MeshStandardMaterial({
    color: 0x1d8cf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 3.1,
    roughness: 0.08,
    metalness: 0.15
  });

  const lightL = new THREE.Mesh(lbGeos.lightGeo, matRed);
  lightL.position.set(-(lbGeos.halfBarW * 0.5 + 0.085), 0.048, 0);
  group.add(lightL);

  const lightR = new THREE.Mesh(lbGeos.lightGeo, matBlue);
  lightR.position.set(lbGeos.halfBarW * 0.5 + 0.085, 0.048, 0);
  group.add(lightR);

  // Crystal-clear polycarbonate outer aero lens housing
  const dome = new THREE.Mesh(lbGeos.domeGeo, mats.lightbarGlass);
  dome.position.y = 0.048;
  group.add(dome);

  return { group, lightL, lightR };
}

// ----------------------------------------------------------------------------
// Sculpted Smooth-Normal Automotive Hull & Greenhouse Geometry Builders
// ----------------------------------------------------------------------------
function getSculptedHullGeometry(arch) {
  const cacheKey = `sculpt_hull_v4_${arch.key}`;
  if (_geoCache.has(cacheKey)) return _geoCache.get(cacheKey);

  const shape = new THREE.Shape();
  const botY = arch.botY ?? 0.18;
  const archCY = arch.wheelR + 0.01;
  const archR = arch.wheelR * (arch.archScale ?? 1.11);

  const elev = THREE.MathUtils.clamp(botY - archCY, -archR * 0.82, archR * 0.45);
  const alpha = Math.asin(elev / archR);
  const dx = Math.cos(alpha) * archR;
  const thStart = Math.PI - alpha;
  const thEnd = alpha;

  const frontBotZ = arch.frontBotZ ?? (-arch.halfL + 0.15);
  const rearBotZ = arch.rearBotZ ?? (arch.halfL - 0.15);

  // Trace bottom sill from front bumper -> front wheel arch -> rocker -> rear wheel arch -> rear diffuser
  shape.moveTo(frontBotZ, botY + 0.025);
  shape.lineTo(arch.wbFront - dx, botY);
  for (let s = 1; s <= 14; s++) {
    const th = thStart + (thEnd - thStart) * (s / 14);
    shape.lineTo(arch.wbFront + Math.cos(th) * archR, archCY + Math.sin(th) * archR);
  }
  shape.lineTo(arch.wbRear - dx, botY);
  for (let s = 1; s <= 14; s++) {
    const th = thStart + (thEnd - thStart) * (s / 14);
    shape.lineTo(arch.wbRear + Math.cos(th) * archR, archCY + Math.sin(th) * archR);
  }
  shape.lineTo(rearBotZ, botY + 0.03);

  // Trace sculpted rear fascia -> rear deck -> beltline -> hood -> curved front nose (CCW)
  for (let i = 0; i < arch.upperPts.length; i++) {
    const p = arch.upperPts[i];
    if (p.length === 4) {
      shape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    } else {
      shape.lineTo(p[0], p[1]);
    }
  }
  shape.closePath();

  const bevelSize = arch.bevelSize ?? 0.135;
  const bevelThick = arch.bevelThick ?? 0.155;
  const innerDepth = Math.max(0.24, arch.hullW - bevelSize * 2);

  const geo = new THREE.ExtrudeGeometry(shape, {
    steps: 10,
    depth: innerDepth,
    bevelEnabled: true,
    bevelThickness: bevelThick,
    bevelSize,
    bevelSegments: 6,
    curveSegments: 18
  });

  geo.translate(0, 0, -innerDepth * 0.5);
  geo.rotateY(-Math.PI / 2);

  // 3D Automotive Lattice Deformation: Plan-view nose/tail taper, tornado shoulder crease, wide fender haunches, hood contour!
  const pos = geo.getAttribute('position');
  const arr = pos.array;
  const halfW = arch.hullW * 0.5;
  const frontFlare = arch.frontFlare ?? 0.055;
  const rearFlare = arch.rearFlare ?? 0.075;
  const noseTaper = arch.noseTaper ?? 0.17;
  const tailTaper = arch.tailTaper ?? 0.12;
  const hoodDip = arch.hoodDip ?? 0.0;
  const beltRefY = arch.isArmoredTruck ? 1.08 : arch.key === 'baller_suv' ? 0.96 : 0.78;

  for (let i = 0; i < pos.count; i++) {
    let vx = arr[i * 3];
    let vy = arr[i * 3 + 1];
    let vz = arr[i * 3 + 2];

    const absX = Math.abs(vx);
    const nx = THREE.MathUtils.clamp(absX / Math.max(0.1, halfW), 0, 1.2);
    const signX = vx >= 0 ? 1 : -1;

    // 1. Bodyside vertical barrel curve + crisp automotive tornado shoulder highlight line
    const yNorm = THREE.MathUtils.clamp((vy - 0.16) / Math.max(0.55, beltRefY - 0.12), 0, 1.3);
    const sideBarrel = Math.sin(Math.min(1, yNorm) * Math.PI) * 0.044 - (yNorm < 0.20 ? (0.20 - yNorm) * 0.16 : 0);
    const shoulderDist = (vy - (beltRefY - 0.11)) / 0.09;
    const shoulderCrease = Math.exp(-0.5 * shoulderDist * shoulderDist) * 0.022 * Math.pow(Math.min(1, nx), 2.0);
    // Lower door sculptural coke-bottle scallop between axles
    const betweenAxles =
      vz > arch.wbFront + arch.wheelR * 0.8 && vz < arch.wbRear - arch.wheelR * 0.8
        ? Math.sin(((vz - (arch.wbFront + arch.wheelR * 0.8)) / Math.max(0.4, (arch.wbRear - arch.wbFront) - arch.wheelR * 1.6)) * Math.PI)
        : 0;
    const doorScallop =
      !arch.isArmoredTruck && vy > botY + 0.08 && vy < beltRefY - 0.18
        ? -0.020 * betweenAxles * Math.pow(Math.min(1, nx), 2.0)
        : 0;
    vx += signX * (sideBarrel + shoulderCrease + doorScallop) * Math.min(1, nx * 1.4);

    // 2. Muscular 3D front & rear wheel-arch fender flares over axles
    const dFront = (vz - arch.wbFront) / 0.46;
    const dRear = (vz - arch.wbRear) / 0.52;
    const flare =
      (frontFlare * Math.exp(-0.5 * dFront * dFront) +
        rearFlare * Math.exp(-0.5 * dRear * dRear)) *
      Math.pow(Math.min(1, nx), 1.45) *
      THREE.MathUtils.clamp((vy - 0.22) / 0.34, 0.25, 1.0);
    vx += signX * flare;

    // 3. Plan-view aerodynamic nose & tail corner rounding + sculpted bumper prow & rear boat-tail tuck
    if (vz < arch.wbFront - 0.12) {
      const tNose = THREE.MathUtils.clamp((arch.wbFront - 0.12 - vz) / Math.max(0.25, arch.halfL + arch.wbFront - 0.12), 0, 1);
      vx *= 1.0 - noseTaper * Math.pow(tNose, 1.75);
      vz -= (arch.noseProw ?? 0.095) * Math.pow(tNose, 1.45) * Math.max(0, 1.0 - nx * nx * 0.95);
    } else if (vz > arch.wbRear + 0.12) {
      const tTail = THREE.MathUtils.clamp((vz - (arch.wbRear + 0.12)) / Math.max(0.25, arch.halfL - arch.wbRear - 0.12), 0, 1);
      vx *= 1.0 - tailTaper * Math.pow(tTail, 1.75);
      vz += 0.055 * Math.pow(tTail, 1.35) * Math.max(0, 1.0 - nx * nx);
    }

    // 4. Sculpted hood power-dome / center valley contour
    if (hoodDip !== 0 && vz < -0.82 && vy > 0.45 && nx < 0.68) {
      const hLong = Math.sin(THREE.MathUtils.clamp((-0.82 - vz) / 1.25, 0, 1) * Math.PI);
      const hLat = Math.cos((nx / 0.68) * Math.PI * 0.5);
      vy += hoodDip * hLong * hLat;
    }

    arr[i * 3] = vx;
    arr[i * 3 + 1] = vy;
    arr[i * 3 + 2] = vz;
  }

  weldAndSmoothNormals(geo, 58);
  geo.computeBoundingBox();
  _geoCache.set(cacheKey, geo);
  return geo;
}

// Scan sculpted hull geometry for the true outermost front (minZ) or rear (maxZ) surface at (xTarget, yTarget)
function sampleHullEndZ(hullGeo, xTarget, yTarget, isRear = false) {
  if (!hullGeo.boundingBox) hullGeo.computeBoundingBox();
  const pos = hullGeo.getAttribute('position');
  if (!pos) {
    return isRear ? hullGeo.boundingBox.max.z : hullGeo.boundingBox.min.z;
  }
  const arr = pos.array;
  const count = pos.count;

  let bestZ = isRear ? -Infinity : Infinity;
  let found = false;

  // 1. Exact Z-ray triangle surface hit over tight mounting pad around (xTarget, yTarget)
  const padOffsets = [
    [0, 0],
    [-0.09, 0],
    [0.09, 0],
    [0, -0.03],
    [0, 0.03]
  ];
  for (let i = 0; i + 2 < count; i += 3) {
    const ax = arr[i * 3], ay = arr[i * 3 + 1], az = arr[i * 3 + 2];
    const bx = arr[(i + 1) * 3], by = arr[(i + 1) * 3 + 1], bz = arr[(i + 1) * 3 + 2];
    const cx = arr[(i + 2) * 3], cy = arr[(i + 2) * 3 + 1], cz = arr[(i + 2) * 3 + 2];

    if (isRear ? (az < 0.3 && bz < 0.3 && cz < 0.3) : (az > -0.3 && bz > -0.3 && cz > -0.3)) continue;

    const minX = Math.min(ax, bx, cx) - 0.095;
    const maxX = Math.max(ax, bx, cx) + 0.095;
    if (xTarget < minX || xTarget > maxX) continue;
    const minY = Math.min(ay, by, cy) - 0.035;
    const maxY = Math.max(ay, by, cy) + 0.035;
    if (yTarget < minY || yTarget > maxY) continue;

    const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(denom) < 1e-7) continue;

    for (let p = 0; p < padOffsets.length; p++) {
      const qx = xTarget + padOffsets[p][0];
      const qy = yTarget + padOffsets[p][1];
      const u = ((by - cy) * (qx - cx) + (cx - bx) * (qy - cy)) / denom;
      const v = ((cy - ay) * (qx - cx) + (ax - cx) * (qy - cy)) / denom;
      const w = 1.0 - u - v;
      if (u >= -1e-3 && v >= -1e-3 && w >= -1e-3) {
        const zHit = u * az + v * bz + w * cz;
        if (isRear ? (zHit > 0.3 && zHit > bestZ) : (zHit < -0.3 && zHit < bestZ)) {
          bestZ = zHit;
          found = true;
        }
      }
    }
  }

  // 2. Scan nearby hull vertices (|vx - xTarget| < 0.24 && |vy - yTarget| < 0.085, or full < 0.24 window if needed)
  const yTol = found ? 0.085 : 0.24;
  for (let i = 0; i < count; i++) {
    const vx = arr[i * 3];
    const vy = arr[i * 3 + 1];
    if (Math.abs(vx - xTarget) < 0.24 && Math.abs(vy - yTarget) < yTol) {
      const vz = arr[i * 3 + 2];
      if (isRear ? (vz > 0.3 && vz > bestZ) : (vz < -0.3 && vz < bestZ)) {
        bestZ = vz;
        found = true;
      }
    }
  }

  if (!found) {
    for (let i = 0; i < count; i++) {
      const vx = arr[i * 3];
      const vy = arr[i * 3 + 1];
      if (Math.abs(vx - xTarget) < 0.24 && Math.abs(vy - yTarget) < 0.24) {
        const vz = arr[i * 3 + 2];
        if (isRear ? (vz > 0.3 && vz > bestZ) : (vz < -0.3 && vz < bestZ)) {
          bestZ = vz;
          found = true;
        }
      }
    }
  }

  if (!found || !Number.isFinite(bestZ)) {
    return isRear ? hullGeo.boundingBox.max.z : hullGeo.boundingBox.min.z;
  }
  return bestZ;
}

// Scan sculpted hull geometry for the true outboard +X bodyside surface at (yTarget, zTarget)
function sampleHullSideX(hullGeo, yTarget, zTarget) {
  if (!hullGeo.boundingBox) hullGeo.computeBoundingBox();
  const pos = hullGeo.getAttribute('position');
  if (!pos) return hullGeo.boundingBox.max.x;
  const arr = pos.array;
  const count = pos.count;

  let bestX = -Infinity;
  let found = false;

  for (let i = 0; i + 2 < count; i += 3) {
    const ax = arr[i * 3], ay = arr[i * 3 + 1], az = arr[i * 3 + 2];
    const bx = arr[(i + 1) * 3], by = arr[(i + 1) * 3 + 1], bz = arr[(i + 1) * 3 + 2];
    const cx = arr[(i + 2) * 3], cy = arr[(i + 2) * 3 + 1], cz = arr[(i + 2) * 3 + 2];
    if (ax < 0.2 && bx < 0.2 && cx < 0.2) continue;

    const minY = Math.min(ay, by, cy) - 1e-4;
    const maxY = Math.max(ay, by, cy) + 1e-4;
    if (yTarget < minY || yTarget > maxY) continue;
    const minZ = Math.min(az, bz, cz) - 1e-4;
    const maxZ = Math.max(az, bz, cz) + 1e-4;
    if (zTarget < minZ || zTarget > maxZ) continue;

    const denom = (bz - cz) * (ay - cy) + (cy - by) * (az - cz);
    if (Math.abs(denom) < 1e-7) continue;
    const u = ((bz - cz) * (yTarget - cy) + (cy - by) * (zTarget - cz)) / denom;
    const v = ((cz - az) * (yTarget - cy) + (ay - cy) * (zTarget - cz)) / denom;
    const w = 1.0 - u - v;
    if (u >= -1e-3 && v >= -1e-3 && w >= -1e-3) {
      const xHit = u * ax + v * bx + w * cx;
      if (xHit > bestX) {
        bestX = xHit;
        found = true;
      }
    }
  }

  if (!found) {
    for (let i = 0; i < count; i++) {
      const vx = arr[i * 3];
      const vy = arr[i * 3 + 1];
      const vz = arr[i * 3 + 2];
      if (vx > 0.2 && Math.abs(vy - yTarget) < 0.18 && Math.abs(vz - zTarget) < 0.26) {
        if (vx > bestX) {
          bestX = vx;
          found = true;
        }
      }
    }
  }

  return found && Number.isFinite(bestX) ? bestX : hullGeo.boundingBox.max.x;
}

function createFramedLicensePlate(plateMat, isFront = false) {
  const mats = getSharedMaterials();
  if (!_geoCache.has('plateFrameOuter')) {
    _geoCache.set('plateFrameOuter', new THREE.BoxGeometry(0.39, 0.195, 0.024));
    _geoCache.set('plateFrameLip', new THREE.BoxGeometry(0.37, 0.175, 0.028));
    _geoCache.set('plateFaceGeo', new THREE.PlaneGeometry(0.35, 0.16));
    _geoCache.set('plateLampHood', new THREE.BoxGeometry(0.22, 0.016, 0.034));
  }
  const grp = new THREE.Group();
  const outer = new THREE.Mesh(_geoCache.get('plateFrameOuter'), mats.pillarBlack);
  const lip = new THREE.Mesh(_geoCache.get('plateFrameLip'), mats.carbon);
  lip.position.z = 0.002;
  const face = new THREE.Mesh(_geoCache.get('plateFaceGeo'), plateMat);
  face.position.z = 0.017;
  const hood = new THREE.Mesh(_geoCache.get('plateLampHood'), mats.pillarBlack);
  hood.position.set(0, 0.092, 0.008);
  grp.add(outer, lip, face, hood);
  if (isFront) {
    grp.rotation.y = Math.PI;
  }
  return grp;
}

function getSculptedGreenhouseGeometries(arch) {
  const cacheKey = `sculpt_cabin_v2_${arch.key}`;
  if (_geoCache.has(cacheKey)) return _geoCache.get(cacheKey);

  // 1. Flush Smoked Glass Greenhouse with realistic inward Tumblehome & Curved Windshield
  const glassShape = new THREE.Shape();
  glassShape.moveTo(arch.cabinPts[0][0], arch.cabinPts[0][1]);
  for (let i = 1; i < arch.cabinPts.length; i++) {
    const p = arch.cabinPts[i];
    if (p.length === 4) glassShape.quadraticCurveTo(p[0], p[1], p[2], p[3]);
    else glassShape.lineTo(p[0], p[1]);
  }
  glassShape.closePath();

  const cBevel = 0.065;
  const innerCW = Math.max(0.24, arch.cabinW - cBevel * 2);
  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: innerCW,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: cBevel,
    bevelSegments: 4,
    curveSegments: 14
  });
  glassGeo.translate(0, 0, -innerCW * 0.5);
  glassGeo.rotateY(-Math.PI / 2);

  glassGeo.computeBoundingBox();
  const minY = glassGeo.boundingBox.min.y;
  const maxY = glassGeo.boundingBox.max.y;
  const spanY = Math.max(0.2, maxY - minY);
  const tumblehome = arch.tumblehome ?? 0.175;

  const gPos = glassGeo.getAttribute('position');
  const gArr = gPos.array;
  for (let i = 0; i < gPos.count; i++) {
    let vx = gArr[i * 3];
    const vy = gArr[i * 3 + 1];
    let vz = gArr[i * 3 + 2];
    const tY = THREE.MathUtils.clamp((vy - minY) / spanY, 0, 1);
    const nx = Math.min(1, Math.abs(vx) / Math.max(0.1, arch.cabinW * 0.5));
    // Inward tumblehome from beltline to roof
    vx *= 1.0 - tumblehome * Math.pow(tY, 0.88);
    // Subtle curved windshield & backlight wraparound
    if (vz < arch.roofFrontZ + 0.15) {
      vz -= 0.065 * (1.0 - nx * nx);
    } else if (vz > arch.roofRearZ - 0.15) {
      vz += 0.05 * (1.0 - nx * nx);
    }
    gArr[i * 3] = vx;
    gArr[i * 3 + 2] = vz;
  }
  weldAndSmoothNormals(glassGeo, 58);

  if (arch.isArmoredTruck) {
    const res = { glassGeo, roofGeo: null, pillarGeo: null, minY, maxY };
    _geoCache.set(cacheKey, res);
    return res;
  }

  // 2. Sculpted Curved Painted Roof Shell (replaces flat floating plank!)
  const rfZ = arch.roofFrontZ;
  const rrZ = arch.roofRearZ;
  const rmZ = (rfZ + rrZ) * 0.5;
  const rfY = arch.roofFrontY;
  const rrY = arch.roofRearY;
  const crownY = Math.max(rfY, rrY) + (arch.roofCrown ?? 0.045);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(rfZ - 0.04, rfY - 0.022);
  roofShape.quadraticCurveTo(rmZ, crownY - 0.022, rrZ + 0.05, rrY - 0.024);
  roofShape.lineTo(rrZ + 0.02, rrY + 0.026);
  roofShape.quadraticCurveTo(rmZ, crownY + 0.032, rfZ - 0.01, rfY + 0.024);
  roofShape.closePath();

  const topRoofW = arch.cabinW * (1.0 - tumblehome) * 0.98;
  const roofInner = Math.max(0.2, topRoofW - 0.07);
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
    depth: roofInner,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 3,
    curveSegments: 14
  });
  roofGeo.translate(0, 0, -roofInner * 0.5);
  roofGeo.rotateY(-Math.PI / 2);
  weldAndSmoothNormals(roofGeo, 60);

  // 3. Continuous Sculpted Side A-Pillar -> Cantrail -> C-Pillar Sail-Panel Arch
  const baseFrontZ = arch.cabinPts[0][0];
  const baseFrontY = arch.cabinPts[0][1];
  const lastPt = arch.cabinPts[arch.cabinPts.length - 1];
  const baseRearZ = lastPt[lastPt.length - 2];
  const baseRearY = lastPt[lastPt.length - 1];
  const cPillarThick = arch.cPillarW ?? 0.22;

  const pShape = new THREE.Shape();
  pShape.moveTo(baseFrontZ - 0.03, baseFrontY - 0.02);
  pShape.quadraticCurveTo(
    (baseFrontZ + rfZ) * 0.5 - 0.04,
    (baseFrontY + rfY) * 0.5 + 0.05,
    rfZ,
    rfY + 0.02
  );
  pShape.quadraticCurveTo(rmZ, crownY + 0.026, rrZ + 0.03, rrY + 0.02);
  pShape.quadraticCurveTo(
    (rrZ + baseRearZ) * 0.5 + 0.08,
    (rrY + baseRearY) * 0.5 + 0.05,
    baseRearZ + 0.04,
    baseRearY - 0.02
  );
  pShape.lineTo(baseRearZ - cPillarThick, baseRearY - 0.02);
  pShape.quadraticCurveTo(
    (rrZ + baseRearZ) * 0.5 - cPillarThick * 0.45,
    (rrY + baseRearY) * 0.5 + 0.01,
    rrZ - 0.04,
    rrY - 0.035
  );
  pShape.quadraticCurveTo(rmZ, crownY - 0.032, rfZ + 0.05, rfY - 0.035);
  pShape.lineTo(baseFrontZ + 0.11, baseFrontY - 0.02);
  pShape.closePath();

  const pillarGeo = new THREE.ExtrudeGeometry(pShape, {
    depth: 0.042,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.016,
    bevelSegments: 2,
    curveSegments: 12
  });
  pillarGeo.translate(0, 0, -0.021);
  pillarGeo.rotateY(-Math.PI / 2);
  weldAndSmoothNormals(pillarGeo, 58);

  const res = { glassGeo, roofGeo, pillarGeo, minY, maxY, spanY, tumblehome };
  _geoCache.set(cacheKey, res);
  return res;
}

// ----------------------------------------------------------------------------
// Distinct GTA V Automotive Archetypes (Zero Boxy Cars!)
// ----------------------------------------------------------------------------
function getProceduralArchetype(kind, specId, opts) {
  if (opts.isSwat || specId === 'swat' || kind === 'swat') {
    // NOOSE Enforcer / Lenco BearCat Tactical Ballistic Truck
    return {
      key: 'swat_bearcat',
      halfL: 2.76,
      halfW: 1.12,
      radius: 1.62,
      wheelR: 0.44,
      wheelW: 0.34,
      wbFront: -1.72,
      wbRear: 1.64,
      trackX: 0.99,
      hullW: 2.04,
      cabinW: 1.92,
      botY: 0.24,
      frontBotZ: -2.56,
      rearBotZ: 2.54,
      noseTaper: 0.12,
      tailTaper: 0.05,
      frontFlare: 0.06,
      rearFlare: 0.06,
      upperPts: [
        [2.68, 0.58],
        [2.64, 1.18],
        [-1.34, 1.20],
        [-2.48, 1.06, -2.66, 0.82],
        [-2.70, 0.48]
      ],
      cabinPts: [
        [-1.42, 1.14],
        [-0.96, 1.98],
        [2.54, 1.98],
        [2.60, 1.14]
      ],
      roofFrontZ: -0.96,
      roofRearZ: 2.52,
      roofFrontY: 1.98,
      roofRearY: 1.98,
      tumblehome: 0.08,
      isArmoredTruck: true,
      rimStyle: 'dark'
    };
  }

  if (kind === 'van' || opts.isArmoredVan || specId === 'armored') {
    // Gruppe Sechs Stockade Armored Bullion Transport
    return {
      key: 'armored_stockade',
      halfL: 2.74,
      halfW: 1.10,
      radius: 1.60,
      wheelR: 0.42,
      wheelW: 0.31,
      wbFront: -1.70,
      wbRear: 1.62,
      trackX: 0.97,
      hullW: 2.00,
      cabinW: 1.92,
      botY: 0.22,
      frontBotZ: -2.54,
      rearBotZ: 2.54,
      noseTaper: 0.11,
      tailTaper: 0.04,
      frontFlare: 0.05,
      rearFlare: 0.05,
      upperPts: [
        [2.64, 0.54],
        [2.62, 1.14],
        [-1.42, 1.14],
        [-2.46, 1.02, -2.64, 0.78],
        [-2.68, 0.44]
      ],
      cabinPts: [
        [-1.48, 1.08],
        [-1.08, 1.96, -0.78, 2.08],
        [2.54, 2.08],
        [2.58, 1.08]
      ],
      roofFrontZ: -0.82,
      roofRearZ: 2.52,
      roofFrontY: 2.08,
      roofRearY: 2.08,
      tumblehome: 0.06,
      isArmoredTruck: true,
      rimStyle: 'dark'
    };
  }

  if (opts.isInterceptor || specId === 'interceptor' || kind === 'interceptor') {
    // LSPD High-Speed Pursuit Interceptor GT (Buffalo STX / Dominator Pursuit Fastback)
    return {
      key: 'lspd_interceptor',
      halfL: 2.38,
      halfW: 0.99,
      radius: 1.40,
      wheelR: 0.36,
      wheelW: 0.29,
      wbFront: -1.42,
      wbRear: 1.36,
      trackX: 0.89,
      hullW: 1.82,
      cabinW: 1.52,
      botY: 0.18,
      noseTaper: 0.15,
      tailTaper: 0.11,
      frontFlare: 0.055,
      rearFlare: 0.075,
      hoodDip: 0.035,
      upperPts: [
        [2.28, 0.48],
        [2.32, 0.84, 2.16, 0.96],
        [1.28, 0.95],
        [-0.96, 0.89],
        [-2.05, 0.78, -2.30, 0.52]
      ],
      cabinPts: [
        [-1.02, 0.84],
        [-0.52, 1.24, -0.26, 1.35],
        [0.68, 1.34],
        [1.35, 1.14, 1.84, 0.92]
      ],
      roofFrontZ: -0.26,
      roofRearZ: 0.72,
      roofFrontY: 1.35,
      roofRearY: 1.33,
      cPillarW: 0.30,
      tumblehome: 0.18,
      hasDucktail: true,
      hasHoodScoop: true,
      rimStyle: 'gunmetal'
    };
  }

  if (opts.isPolice || specId === 'police' || specId === 'cruiser' || kind === 'cruiser') {
    // Vapid Stanier LSPD Pursuit Cruiser
    return {
      key: 'lspd_cruiser',
      halfL: 2.42,
      halfW: 0.97,
      radius: 1.40,
      wheelR: 0.355,
      wheelW: 0.27,
      wbFront: -1.44,
      wbRear: 1.40,
      trackX: 0.87,
      hullW: 1.78,
      cabinW: 1.52,
      botY: 0.19,
      noseTaper: 0.14,
      tailTaper: 0.10,
      frontFlare: 0.04,
      rearFlare: 0.045,
      hoodDip: 0.025,
      upperPts: [
        [2.32, 0.48],
        [2.34, 0.82, 2.18, 0.91],
        [1.42, 0.92],
        [-1.00, 0.88],
        [-2.08, 0.76, -2.34, 0.50]
      ],
      cabinPts: [
        [-1.04, 0.83],
        [-0.56, 1.26, -0.30, 1.39],
        [0.82, 1.38],
        [1.26, 1.14, 1.58, 0.89]
      ],
      roofFrontZ: -0.30,
      roofRearZ: 0.84,
      roofFrontY: 1.39,
      roofRearY: 1.37,
      cPillarW: 0.24,
      tumblehome: 0.165,
      rimStyle: 'dark'
    };
  }

  if (kind === 'suv' || specId === 'suv') {
    // Gallivanter Baller / Range Rover Autobiography Luxury SUV
    return {
      key: 'baller_suv',
      halfL: 2.44,
      halfW: 1.03,
      radius: 1.46,
      wheelR: 0.40,
      wheelW: 0.30,
      wbFront: -1.48,
      wbRear: 1.42,
      trackX: 0.92,
      hullW: 1.88,
      cabinW: 1.66,
      botY: 0.23,
      noseTaper: 0.13,
      tailTaper: 0.08,
      frontFlare: 0.05,
      rearFlare: 0.055,
      hoodDip: 0.025,
      upperPts: [
        [2.32, 0.54],
        [2.36, 0.92, 2.24, 1.08],
        [-1.06, 1.04],
        [-2.14, 0.94, -2.36, 0.62]
      ],
      cabinPts: [
        [-1.08, 0.99],
        [-0.62, 1.48, -0.34, 1.64],
        [1.82, 1.60],
        [2.22, 1.04]
      ],
      roofFrontZ: -0.34,
      roofRearZ: 1.86,
      roofFrontY: 1.64,
      roofRearY: 1.60,
      cPillarW: 0.22,
      tumblehome: 0.145,
      hasRoofRails: true,
      rimStyle: 'silver'
    };
  }

  if (specId === 'tuner' || specId === 'kuruma' || kind === 'muscle') {
    // Karin Sultan RS / Elegy RH8 / Armored Kuruma JDM Aggressive Wedge
    const isKuruma = specId === 'kuruma';
    return {
      key: isKuruma ? 'kuruma_armored' : 'jdm_tuner',
      halfL: 2.28,
      halfW: 0.98,
      radius: 1.37,
      wheelR: 0.345,
      wheelW: 0.285,
      wbFront: -1.36,
      wbRear: 1.32,
      trackX: 0.88,
      hullW: 1.80,
      cabinW: 1.48,
      botY: 0.17,
      noseTaper: 0.16,
      tailTaper: 0.10,
      frontFlare: 0.065,
      rearFlare: 0.075,
      hoodDip: -0.02,
      upperPts: [
        [2.18, 0.46],
        [2.22, 0.84, 2.08, 0.94],
        [1.20, 0.93],
        [-0.98, 0.84],
        [-1.98, 0.68, -2.22, 0.42]
      ],
      cabinPts: [
        [-1.02, 0.79],
        [-0.50, 1.18, -0.22, 1.29],
        [0.64, 1.28],
        [1.18, 1.10, 1.66, 0.90]
      ],
      roofFrontZ: -0.22,
      roofRearZ: 0.66,
      roofFrontY: 1.29,
      roofRearY: 1.27,
      cPillarW: 0.25,
      tumblehome: 0.18,
      hasWing: true,
      hasJdmIntercooler: true,
      hasHoodVents: true,
      hasArmoredSlits: isKuruma,
      rimStyle: isKuruma ? 'dark' : 'gold'
    };
  }

  if (kind === 'sedan' || specId === 'sedan') {
    // Ubermacht Oracle / Obey Tailgater Executive Fastback Saloon
    return {
      key: 'oracle_sedan',
      halfL: 2.38,
      halfW: 0.96,
      radius: 1.38,
      wheelR: 0.35,
      wheelW: 0.265,
      wbFront: -1.42,
      wbRear: 1.38,
      trackX: 0.86,
      hullW: 1.76,
      cabinW: 1.48,
      botY: 0.18,
      noseTaper: 0.15,
      tailTaper: 0.11,
      frontFlare: 0.04,
      rearFlare: 0.05,
      hoodDip: 0.02,
      upperPts: [
        [2.28, 0.48],
        [2.30, 0.80, 2.16, 0.91],
        [1.40, 0.91],
        [-1.00, 0.85],
        [-2.04, 0.72, -2.30, 0.46]
      ],
      cabinPts: [
        [-1.02, 0.80],
        [-0.50, 1.22, -0.20, 1.34],
        [0.74, 1.33],
        [1.30, 1.14, 1.76, 0.89]
      ],
      roofFrontZ: -0.20,
      roofRearZ: 0.76,
      roofFrontY: 1.34,
      roofRearY: 1.32,
      cPillarW: 0.26,
      tumblehome: 0.175,
      hasDucktail: true,
      rimStyle: 'silver'
    };
  }

  if (kind === 'ferrari') {
    // Mid-Engine Italian Exotic Supercar Fallback
    return {
      key: 'ferrari_fb',
      halfL: 2.275,
      halfW: 0.98,
      radius: 1.36,
      wheelR: 0.345,
      wheelW: 0.29,
      wbFront: -1.32,
      wbRear: 1.34,
      trackX: 0.88,
      hullW: 1.82,
      cabinW: 1.42,
      botY: 0.15,
      archScale: 1.07,
      noseTaper: 0.20,
      tailTaper: 0.12,
      frontFlare: 0.06,
      rearFlare: 0.085,
      hoodDip: -0.045,
      upperPts: [
        [2.18, 0.44],
        [2.22, 0.78, 2.04, 0.85],
        [1.15, 0.86],
        [-0.92, 0.78],
        [-1.92, 0.56, -2.22, 0.32]
      ],
      cabinPts: [
        [-1.06, 0.72],
        [-0.48, 1.08, -0.12, 1.16],
        [0.52, 1.15],
        [1.18, 0.98, 1.82, 0.82]
      ],
      roofFrontZ: -0.12,
      roofRearZ: 0.54,
      roofFrontY: 1.16,
      roofRearY: 1.14,
      cPillarW: 0.30,
      tumblehome: 0.20,
      hasWing: specId === 'hyper',
      rimStyle: specId === 'hyper' ? 'gunmetal' : 'silver'
    };
  }

  // Default: 'comet' / 'sports' — Pfister Comet S2 (Porsche 911 GT3 Teardrop Fastback!)
  return {
    key: 'comet_911',
    halfL: 2.24,
    halfW: 0.97,
    radius: 1.35,
    wheelR: 0.34,
    wheelW: 0.285,
    wbFront: -1.32,
    wbRear: 1.28,
    trackX: 0.87,
    hullW: 1.80,
    cabinW: 1.44,
    botY: 0.16,
    archScale: 1.08,
    noseTaper: 0.21,
    noseProw: 0.11,
    tailTaper: 0.13,
    frontFlare: 0.055,
    rearFlare: 0.095, // Wide muscular Porsche 911 rear hips!
    hoodDip: -0.055,  // Sunken center frunk between frog-eye fenders!
    upperPts: [
      [2.14, 0.42],
      [2.20, 0.72, 1.98, 0.84],
      [1.24, 0.89],
      [-0.92, 0.81],
      [-1.88, 0.62, -2.18, 0.34]
    ],
    cabinPts: [
      [-0.94, 0.76],
      [-0.46, 1.14, -0.14, 1.22],
      [0.42, 1.21],
      [1.12, 1.06, 1.86, 0.82]
    ],
    roofFrontZ: -0.14,
    roofRearZ: 0.44,
    roofFrontY: 1.22,
    roofRearY: 1.20,
    cPillarW: 0.28,
    tumblehome: 0.195,
    hasWing: true,
    hasDucktail: true,
    isComet911: true,
    rimStyle: 'silver'
  };
}

// ----------------------------------------------------------------------------
// 4-Wheel Individual Tire State, World-Coordinate Lookup & Puncture Helpers
// ----------------------------------------------------------------------------
function computeCanonicalObbSize(spec, opts = {}) {
  const id = spec?.id || '';
  const kind = spec?.kind || '';
  if (opts.isSwat || opts.isArmoredVan || id === 'swat' || id === 'armored' || kind === 'swat' || kind === 'van') {
    return { halfW: 1.28, halfL: 2.95 };
  }
  if (id === 'suv' || kind === 'suv') {
    return { halfW: 1.14, halfL: 2.48 };
  }
  if (
    opts.isPolice ||
    opts.isInterceptor ||
    id === 'sedan' ||
    id === 'police' ||
    id === 'cruiser' ||
    id === 'interceptor' ||
    kind === 'sedan' ||
    kind === 'cruiser' ||
    kind === 'interceptor'
  ) {
    return { halfW: 1.06, halfL: 2.42 };
  }
  return { halfW: 1.06, halfL: 2.32 };
}

function createInitialTiresArray(wheelSpecs, isHeavyArmored = false) {
  const baseHp = isHeavyArmored ? 45 : 1;
  const labels = ['FL', 'FR', 'RL', 'RR'];
  const tires = [];
  for (let i = 0; i < 4; i++) {
    const ws = wheelSpecs[i] || {
      side: i % 2 === 0 ? -1 : 1,
      axle: i < 2 ? 'front' : 'rear',
      localX: i % 2 === 0 ? -0.88 : 0.88,
      localY: 0.35,
      localZ: i < 2 ? -1.38 : 1.36,
      radius: 0.35,
      wheelObj: null,
      carrierObj: null,
      tireMeshes: []
    };
    tires.push({
      idx: i,
      name: labels[i],
      side: ws.side ?? (i % 2 === 0 ? -1 : 1),
      axle: ws.axle ?? (i < 2 ? 'front' : 'rear'),
      burst: false,
      hp: baseHp,
      maxHp: baseHp,
      radius: ws.radius ?? 0.35,
      hitRadius: Math.max(0.42, (ws.radius ?? 0.35) * 1.18),
      localX: ws.localX ?? (i % 2 === 0 ? -0.88 : 0.88),
      localY: ws.localY ?? (ws.radius ?? 0.35),
      localZ: ws.localZ ?? (i < 2 ? -1.38 : 1.36),
      wheelObj: ws.wheelObj || null,
      carrierObj: ws.carrierObj || null,
      tireMeshes: Array.isArray(ws.tireMeshes) ? ws.tireMeshes : []
    });
  }
  return tires;
}

function ensureVehicleTires(car) {
  if (!car) return [];
  if (Array.isArray(car.tires) && car.tires.length === 4) return car.tires;
  if (car.vis && Array.isArray(car.vis.tires) && car.vis.tires.length === 4) {
    car.tires = car.vis.tires;
    return car.tires;
  }
  const vis = car.vis || car;
  const wheels = vis.allWheels || vis.wheels || [];
  const wr = vis.wheelRadius || 0.35;
  const hw = (car.halfW || vis.halfW || 1.06) * 0.84;
  const hl = (car.halfL || vis.halfL || 2.38) * 0.58;
  const isHeavy = !!(
    car.isSwat ||
    car.isArmoredVan ||
    car.kind === 'swat' ||
    car.spec?.id === 'swat' ||
    car.spec?.id === 'armored' ||
    car.spec?.id === 'kuruma'
  );
  const specs = [
    { side: -1, axle: 'front', localX: -hw, localY: wr, localZ: -hl, radius: wr, wheelObj: wheels[0] || null },
    { side: 1, axle: 'front', localX: hw, localY: wr, localZ: -hl, radius: wr, wheelObj: wheels[1] || null },
    { side: -1, axle: 'rear', localX: -hw, localY: wr, localZ: hl, radius: wr, wheelObj: wheels[2] || null },
    { side: 1, axle: 'rear', localX: hw, localY: wr, localZ: hl, radius: wr, wheelObj: wheels[3] || null }
  ];
  const tires = createInitialTiresArray(specs, isHeavy);
  car.tires = tires;
  if (car.vis) car.vis.tires = tires;
  return tires;
}

export function getVehicleTireWorldPos(car, idx, outVec = null) {
  const out = outVec || new THREE.Vector3();
  if (!car) return out.set(0, 0, 0);
  const tires = ensureVehicleTires(car);
  const t = tires[idx] || tires[0];
  if (!t) return out.set(car.x || 0, (car.y || 0) + 0.35, car.z || 0);

  const rootObj = car.vis?.root || car.root || car.mesh || null;
  const cx = typeof car.x === 'number' ? car.x : (rootObj?.position?.x ?? 0);
  const cy = typeof car.y === 'number' ? car.y : (rootObj?.position?.y ?? 0);
  const cz = typeof car.z === 'number' ? car.z : (rootObj?.position?.z ?? 0);
  const yaw = typeof car.yaw === 'number' ? car.yaw : (rootObj?.rotation?.y ?? 0);

  const lx = t.localX;
  const ly = t.localY - (t.burst ? 0.065 : 0);
  const lz = t.localZ;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  // Three.js Y-rotation: worldX = lx * cos(yaw) + lz * sin(yaw), worldZ = -lx * sin(yaw) + lz * cos(yaw)
  out.set(
    cx + lx * cosY + lz * sinY,
    cy + ly,
    cz - lx * sinY + lz * cosY
  );
  return out;
}

function recomputeVehiclePuncturePosture(car) {
  if (!car) return;
  const tires = ensureVehicleTires(car);
  let rollOff = 0;
  let pitchOff = 0;
  let sinkY = 0;
  let burstCount = 0;
  for (let i = 0; i < 4; i++) {
    const t = tires[i];
    if (!t) continue;
    if (t.burst) {
      burstCount++;
      // Left side (-1) down => +rotation.z; Right side (+1) down => -rotation.z
      rollOff += (-t.side) * 0.044;
      // Front axle down => -rotation.x; Rear axle down => +rotation.x
      pitchOff += (t.axle === 'front' ? -0.028 : 0.028);
      sinkY -= 0.021;
      if (t.carrierObj) {
        t.carrierObj.position.y = t.localY - 0.068;
      }
      if (Array.isArray(t.tireMeshes)) {
        for (let m = 0; m < t.tireMeshes.length; m++) {
          const tm = t.tireMeshes[m];
          if (tm) tm.scale.set(1.08, 0.72, 0.72);
        }
      }
    } else {
      if (t.carrierObj) {
        t.carrierObj.position.y = t.localY;
      }
      if (Array.isArray(t.tireMeshes)) {
        for (let m = 0; m < t.tireMeshes.length; m++) {
          const tm = t.tireMeshes[m];
          if (tm) tm.scale.set(1, 1, 1);
        }
      }
    }
  }
  car.punctureRollOffset = rollOff;
  car.puncturePitchOffset = pitchOff;
  car.punctureSinkY = sinkY;
  car.burstTireCount = burstCount;
  car._hadBurstTire = burstCount > 0;
  if (car.vis && car.vis !== car) {
    car.vis.punctureRollOffset = rollOff;
    car.vis.puncturePitchOffset = pitchOff;
    car.vis.punctureSinkY = sinkY;
    car.vis.burstTireCount = burstCount;
  }
  if (car.vis?.chassis) {
    car.vis.chassis.position.y = sinkY;
    car.vis.chassis.rotation.set(
      (car.pitchVis || 0) + pitchOff,
      0,
      (car.rollVis || 0) + rollOff
    );
  }
}

export function repairVehicleTires(car) {
  if (!car) return;
  const tires = ensureVehicleTires(car);
  for (let i = 0; i < tires.length; i++) {
    const t = tires[i];
    if (!t) continue;
    t.burst = false;
    t.hp = t.maxHp || 1;
  }
  recomputeVehiclePuncturePosture(car);
}

const _tireBurstTmp = new THREE.Vector3();

export function punctureVehicleTire(ctx, car, tireIdx, hitPos = null) {
  if (!car || tireIdx < 0 || tireIdx > 3) return false;
  const tires = ensureVehicleTires(car);
  const t = tires[tireIdx];
  if (!t) return false;

  const wp = (hitPos && typeof hitPos.x === 'number')
    ? hitPos
    : getVehicleTireWorldPos(car, tireIdx, _tireBurstTmp);

  // Already blown -> metallic rim sparks only
  if (t.burst) {
    ctx?.callbacks?.spawnParticles?.(wp.x, wp.y, wp.z, 0xf97316, 7, 6.5, 0.11, 0.30);
    return false;
  }

  t.hp = 0;
  t.burst = true;
  recomputeVehiclePuncturePosture(car);

  // Pressurized white air/smoke pop + shredded black rubber debris burst
  ctx?.callbacks?.spawnParticles?.(wp.x, wp.y + 0.08, wp.z, 0xe2e8f0, 14, 5.8, 0.22, 0.52);
  ctx?.callbacks?.spawnParticles?.(wp.x, wp.y + 0.05, wp.z, 0x18181b, 12, 7.2, 0.14, 0.62);
  ctx?.callbacks?.onTireBurst?.(car, tireIdx, wp);

  // Stun / startle NPC traffic driver slightly when a tire blows
  if (car.isTraffic) {
    car.curTrafficSpd = Math.max(4.5, (car.curTrafficSpd || 12) * 0.78);
  }

  // Camera jolt & HUD toast if player is currently driving this vehicle
  const pCar = getPlayerVehicle(ctx?.player);
  if (pCar && (pCar === car || pCar.vis === car)) {
    if (ctx) ctx.screenShake = Math.max(ctx.screenShake || 0, 0.28);
    const labels = ['左前輪 (FL)', '右前輪 (FR)', '左後輪 (RL)', '右後輪 (RR)'];
    ctx?.callbacks?.addToast?.(`タイヤバースト！ ${labels[tireIdx] || ''} がパンクした！`, 'danger');
  }

  return true;
}

function attachTireMethodsToVisual(vis, spec, opts) {
  const obb = computeCanonicalObbSize(spec, opts);
  vis.halfW = obb.halfW;
  vis.halfL = obb.halfL;
  vis.w = obb.halfW * 2;
  vis.l = obb.halfL * 2;
  vis.punctureRollOffset = 0;
  vis.puncturePitchOffset = 0;
  vis.punctureSinkY = 0;
  vis.burstTireCount = 0;
  vis.getTireWorldPos = (idx, outVec) => getVehicleTireWorldPos(vis, idx, outVec);
  vis.punctureTire = (tireIdx, hitPos) => punctureVehicleTire(vis._boundCtx || null, vis._boundCar || vis, tireIdx, hitPos);
  vis.repairTires = () => repairVehicleTires(vis._boundCar || vis);
  return vis;
}
function createFerrari458TaillightPod(sideSign, brakeMat) {
  const mats = getSharedMaterials();
  if (!_geoCache.has('ferrariTailBezel')) {
    _geoCache.set('ferrariTailBezel', new THREE.TorusGeometry(0.068, 0.015, 12, 28));
    _geoCache.set('ferrariTailBacking', new THREE.CircleGeometry(0.066, 24));
    _geoCache.set('ferrariTailHalo', new THREE.TorusGeometry(0.052, 0.015, 12, 28));
    _geoCache.set('ferrariTailCore', new THREE.CircleGeometry(0.036, 20));
    _geoCache.set('ferrariTailDot', new THREE.CircleGeometry(0.015, 14));
  }
  const pod = new THREE.Group();
  const backing = new THREE.Mesh(_geoCache.get('ferrariTailBacking'), mats.pillarBlack);
  backing.position.z = 0.002;
  const bezel = new THREE.Mesh(_geoCache.get('ferrariTailBezel'), mats.carbon);
  bezel.position.z = 0.004;
  const halo = new THREE.Mesh(_geoCache.get('ferrariTailHalo'), brakeMat);
  halo.position.z = 0.012;
  const core = new THREE.Mesh(_geoCache.get('ferrariTailCore'), mats.tailRubyLens || brakeMat);
  core.position.z = 0.007;
  const revDot = new THREE.Mesh(_geoCache.get('ferrariTailDot'), mats.drlWhite);
  revDot.position.z = 0.016;
  pod.add(backing, bezel, halo, core, revDot);
  pod.rotation.y = sideSign * 0.18;
  pod.rotation.x = -0.08;
  return pod;
}

// ----------------------------------------------------------------------------
// Ferrari GLB Visual Builder (Rosso Corsa Clearcoat PBR, 458 Ring Taillights & AO)
// ----------------------------------------------------------------------------
function buildFerrariGlbVisual(rawTemplate, spec, assets, opts) {
  const mats = getSharedMaterials();
  const defaultHex = spec.id === 'hyper' ? 0xf97316 : 0xd9141e;
  const paintHex = opts.customColor ?? defaultHex;

  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const model = rawTemplate.clone(true);
  model.position.set(0, 0, 0);
  model.rotation.set(0, 0, 0);
  model.scale.set(1, 1, 1);
  model.updateMatrixWorld(true);

  // Normalize length to 4.55m, centered on X/Z, flush at y = 0
  _box3.setFromObject(model);
  const rawSize = _box3.getSize(new THREE.Vector3());
  const rawLen = Math.max(rawSize.z, rawSize.x, 0.1);
  const scaleFactor = 4.55 / rawLen;
  model.scale.setScalar(scaleFactor);

  const testFl = model.getObjectByName('wheel_fl');
  const testRl = model.getObjectByName('wheel_rl');
  model.updateMatrixWorld(true);
  if (testFl && testRl) {
    const pFl = testFl.getWorldPosition(new THREE.Vector3());
    const pRl = testRl.getWorldPosition(new THREE.Vector3());
    if (pFl.z > pRl.z) {
      model.rotation.y = Math.PI;
      model.updateMatrixWorld(true);
    }
  }

  _box3.setFromObject(model);
  const center = _box3.getCenter(new THREE.Vector3());
  model.position.x -= center.x;
  model.position.z -= center.z;
  model.position.y -= _box3.min.y;
  model.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(model);
  const finalSize = finalBox.getSize(new THREE.Vector3());
  const halfW = Math.max(0.92, finalSize.x * 0.5);
  const halfL = Math.max(2.15, finalSize.z * 0.5);

  const bodyMat = createPaintMaterial(paintHex);
  bodyMat.map = null;
  bodyMat.vertexColors = false;
  const bodyMats = [bodyMat];
  const brakeMat = createBrakeMaterial();

  const interiorLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x171a24,
    roughness: 0.58,
    metalness: 0.08
  });
  const rimMat = spec.id === 'hyper' ? mats.alloyGunmetal : mats.alloySilver;

  // Measure native taillight housing position if present in ferrari.glb
  const nativeTailBox = new THREE.Box3();
  let foundNativeTail = false;
  const explicitPartMeshes = new Set();

  model.traverse((child) => {
    if (!child.isMesh) return;
    const n = (child.name || '').toLowerCase();
    const matNameRaw = Array.isArray(child.material)
      ? child.material.map((m) => m?.name || '').join(' ')
      : child.material?.name || '';
    const mn = matNameRaw.toLowerCase();
    const pn = (child.parent?.name || '').toLowerCase();

    let inWheel = false;
    for (let p = child.parent; p && p !== model; p = p.parent) {
      if ((p.name || '').toLowerCase().startsWith('wheel_')) {
        inWheel = true;
        break;
      }
    }

    child.castShadow = true;
    child.receiveShadow = true;

    // Check exterior painted body AT THE VERY TOP (before trim/carbon/black/plastic)!
    if (
      !inWheel &&
      !n.includes('glass') &&
      !mn.includes('glass') &&
      (mn === 'body' ||
        mn.includes('body') ||
        n === 'body' ||
        mn.includes('paint') ||
        mn.includes('carpaint') ||
        mn.includes('rosso'))
    ) {
      if (child.geometry && !child.geometry.attributes.normal) {
        child.geometry.computeVertexNormals();
      }
      child.material = bodyMat;
    } else if (n.includes('glass') || mn.includes('glass') || n.includes('windshield') || n.includes('window')) {
      child.material = mats.ferrariGlass;
      child.castShadow = false;
      explicitPartMeshes.add(child);
    } else if (n === 'lights_red' || n === 'brakes' || mn.includes('taillight') || mn.includes('lights_red') || mn.includes('red_light')) {
      child.material = brakeMat;
      nativeTailBox.expandByObject(child);
      foundNativeTail = true;
      explicitPartMeshes.add(child);
    } else if (n === 'lights' || n === 'leds' || mn.includes('projector') || mn.includes('headlight') || mn === 'lights') {
      child.material = mats.headlight;
      explicitPartMeshes.add(child);
    } else if (mn.includes('turn_signal') || n.includes('orange')) {
      child.material = mats.amber;
      explicitPartMeshes.add(child);
    } else if (mn.includes('yellow') || n === 'yellow_trim' || n === 'centre') {
      child.material = mats.ferrariBadge;
      explicitPartMeshes.add(child);
    } else if (n === 'brake' || n.includes('caliper') || mn.includes('caliper')) {
      child.material = spec.id === 'hyper' ? mats.caliperYellow : mats.caliperRed;
      explicitPartMeshes.add(child);
    } else if (inWheel || n.includes('tire') || mn.includes('tire') || mn.includes('rubber')) {
      if (n.startsWith('rim') || n === 'wheel' || n === 'nuts' || mn.includes('rim')) {
        child.material = rimMat;
      } else {
        child.material = mats.ferrariTire;
      }
      explicitPartMeshes.add(child);
    } else if (n.startsWith('rim') || n === 'wheel' || n === 'nuts' || mn.includes('rim')) {
      child.material = rimMat;
      explicitPartMeshes.add(child);
    } else if (n.includes('chrome') || mn.includes('chrome') || n.includes('exhaust') || mn.includes('exhaust') || n.includes('horse') || n.includes('emblem')) {
      child.material = mats.chrome;
      explicitPartMeshes.add(child);
    } else if (n.includes('leather') || mn.includes('leather') || n.includes('interior') || n.includes('carpet') || mn.includes('carpet') || n.startsWith('steering') || n.includes('seat')) {
      child.material = interiorLeatherMat;
      explicitPartMeshes.add(child);
    } else if (n.includes('carbon') || mn.includes('carbon') || n === 'trim' || mn === 'trim' || n.includes('grill') || mn.includes('grill') || n.includes('wiper') || n.includes('plastic') || mn.includes('plastic') || mn === 'black') {
      child.material = mats.carbon;
      explicitPartMeshes.add(child);
    } else if (n.startsWith('body') || pn === 'body') {
      child.material = bodyMat;
    }
  });

  // Ensure the largest exterior mesh ALWAYS receives bodyMat and is registered in bodyMats!
  let largestExteriorMesh = null;
  let largestScore = 0;
  let hasSubstantialBody = false;
  const meshBox = new THREE.Box3();

  model.traverse((c) => {
    if (!c.isMesh || !c.geometry) return;
    const verts = c.geometry.getAttribute('position')?.count || 0;
    if (c.material === bodyMat && verts > 400) {
      hasSubstantialBody = true;
    }
    if (explicitPartMeshes.has(c)) return;
    meshBox.setFromObject(c);
    const s = meshBox.getSize(_v1);
    const score = s.x * s.y * s.z * Math.max(1, Math.sqrt(verts));
    if (score > largestScore) {
      largestScore = score;
      largestExteriorMesh = c;
    }
  });

  if (!largestExteriorMesh || !hasSubstantialBody) {
    model.traverse((c) => {
      if (
        c.isMesh &&
        c.geometry &&
        c.material !== mats.ferrariGlass &&
        c.material !== mats.ferrariTire &&
        c.material !== rimMat &&
        c.material !== interiorLeatherMat
      ) {
        const cn = (c.name || '').toLowerCase();
        const cmn = (c.material?.name || '').toLowerCase();
        if (cn === 'trim' || cmn === 'trim') return;
        const verts = c.geometry.getAttribute('position')?.count || 0;
        meshBox.setFromObject(c);
        const s = meshBox.getSize(_v1);
        const score = s.x * s.y * s.z * Math.max(1, Math.sqrt(verts));
        if (score > largestScore) {
          largestScore = score;
          largestExteriorMesh = c;
        }
      }
    });
  }

  if (largestExteriorMesh) {
    largestExteriorMesh.material = bodyMat;
  }
  if (!bodyMats.includes(bodyMat)) {
    bodyMats.push(bodyMat);
  }

  // Extract 4 wheels into gimbal-free steerPivots & spinPivots on root + 4-wheel tire hit state
  const frontPivots = [];
  const allWheels = [];
  const wheelSpecs = [];
  const wheelNames = [
    { name: 'wheel_fl', front: true, side: -1, axle: 'front' },
    { name: 'wheel_fr', front: true, side: 1, axle: 'front' },
    { name: 'wheel_rl', front: false, side: -1, axle: 'rear' },
    { name: 'wheel_rr', front: false, side: 1, axle: 'rear' }
  ];

  for (const specW of wheelNames) {
    const wNode = model.getObjectByName(specW.name);
    if (!wNode) continue;

    const worldPos = wNode.getWorldPosition(new THREE.Vector3());
    const worldQuat = wNode.getWorldQuaternion(new THREE.Quaternion());
    const worldScale = wNode.getWorldScale(new THREE.Vector3());

    const carrier = new THREE.Group();
    carrier.position.copy(worldPos);
    root.add(carrier);

    const brakeCaliper = wNode.getObjectByName('brake');
    if (brakeCaliper) {
      const calQuat = brakeCaliper.getWorldQuaternion(new THREE.Quaternion());
      const calPos = brakeCaliper.getWorldPosition(new THREE.Vector3());
      const calScale = brakeCaliper.getWorldScale(new THREE.Vector3());
      wNode.remove(brakeCaliper);
      brakeCaliper.position.copy(calPos).sub(worldPos);
      brakeCaliper.quaternion.copy(calQuat);
      brakeCaliper.scale.copy(calScale);
      carrier.add(brakeCaliper);
    }

    const tireMeshes = [];
    wNode.traverse((wc) => {
      if (wc.isMesh && wc.material === mats.ferrariTire) {
        tireMeshes.push(wc);
      }
    });

    const spinPivot = new THREE.Group();
    carrier.add(spinPivot);

    if (wNode.parent) wNode.parent.remove(wNode);
    wNode.position.set(0, 0, 0);
    wNode.quaternion.copy(worldQuat);
    wNode.scale.copy(worldScale);
    spinPivot.add(wNode);

    if (specW.front) frontPivots.push(carrier);
    allWheels.push(spinPivot);
    wheelSpecs.push({
      side: specW.side,
      axle: specW.axle,
      localX: worldPos.x,
      localY: worldPos.y,
      localZ: worldPos.z,
      radius: 0.355,
      wheelObj: spinPivot,
      carrierObj: carrier,
      tireMeshes
    });
  }

  const tires = createInitialTiresArray(wheelSpecs, false);

  const steerWheelNode = model.getObjectByName('steering_wheel') || null;
  chassis.add(model);

  // Baked Ferrari AO Shadow Plane or soft drop shadow
  const aoTex =
    assets?.ferrariAoTex ||
    assets?.textures?.ferrariAo ||
    assets?.textures?.ferrari_ao ||
    assets?.ferrariAo ||
    null;

  if (aoTex) {
    const aoMat = new THREE.MeshBasicMaterial({
      map: aoTex,
      blending: THREE.MultiplyBlending,
      premultipliedAlpha: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    const aoPlane = new THREE.Mesh(new THREE.PlaneGeometry(halfW * 2.28, halfL * 2.18), aoMat);
    aoPlane.rotation.x = -Math.PI / 2;
    aoPlane.position.set(0, 0.022, 0);
    root.add(aoPlane);
  } else {
    const drop = new THREE.Mesh(new THREE.PlaneGeometry(halfW * 2.35, halfL * 2.25), mats.dropShadow);
    drop.rotation.x = -Math.PI / 2;
    drop.position.set(0, 0.025, 0);
    root.add(drop);
  }

  // Soft Night Headlight Ground Pool + Volumetric Xenon Cones (hidden in daytime!)
  const isPlayerMat = !opts.isTraffic;
  const beamPool = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 6.8),
    isPlayerMat ? mats.headlightPoolPlayer : mats.headlightPoolTraffic
  );
  beamPool.rotation.x = -Math.PI / 2;
  beamPool.position.set(0, 0.032, -halfL - 3.1);
  beamPool.visible = false;
  root.add(beamPool);

  const headlightCones = createVolumetricHeadlightCones(0.68, 0.56, -halfL + 0.22, false);
  chassis.add(headlightCones);

  // Twin Sleek Circular Ferrari 458 Ruby LED Ring Tail/Brake Lights (positioned from actual rear bounds!)
  let tlX = 0.705;
  let tlY = 0.845;
  let tlZ = finalBox.max.z - 0.085;
  if (foundNativeTail && !nativeTailBox.isEmpty()) {
    const spanX = (nativeTailBox.max.x - nativeTailBox.min.x) * 0.5;
    if (spanX > 0.45 && spanX < 0.92) tlX = spanX - 0.052;
    const midY = (nativeTailBox.min.y + nativeTailBox.max.y) * 0.5;
    if (midY > 0.66 && midY < 1.04) tlY = midY;
    if (nativeTailBox.max.z > 1.4 && nativeTailBox.max.z <= finalBox.max.z + 0.06) {
      tlZ = nativeTailBox.max.z + 0.015;
    }
  }

  const brakeL = createFerrari458TaillightPod(-1, brakeMat);
  brakeL.position.set(-tlX, tlY, tlZ);
  const brakeR = createFerrari458TaillightPod(1, brakeMat);
  brakeR.position.set(tlX, tlY, tlZ);
  chassis.add(brakeL, brakeR);

  // Crisp framed 'SAN ANDREAS // 458ROSSO' rear license plate mounted cleanly outside rear bumper
  const rearPlate = createFramedLicensePlate(mats.plateFerrari, false);
  rearPlate.position.set(0, 0.53, finalBox.max.z + 0.016);
  rearPlate.rotation.x = 0.02;
  chassis.add(rearPlate);

  // Zentorno X ('hyper') carbon-fiber GT aero wing on sculpted swan-neck pylons
  if (spec.id === 'hyper') {
    const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.04, 0.26), mats.carbon);
    wingBlade.position.set(0, 1.08, halfL - 0.24);
    wingBlade.rotation.x = 0.10;
    const pylonGeo = new THREE.BoxGeometry(0.045, 0.23, 0.17);
    const pyL = new THREE.Mesh(pylonGeo, mats.carbon);
    pyL.position.set(-0.50, 0.96, halfL - 0.22);
    const pyR = new THREE.Mesh(pylonGeo, mats.carbon);
    pyR.position.set(0.50, 0.96, halfL - 0.22);
    chassis.add(wingBlade, pyL, pyR);
  }

  // Nitro flames aligned cleanly with Ferrari 458's real triple central exhausts (no extra cylinders!)
  const nitro = createNitroFlamePair(0.11, 0.34, halfL - 0.04, false, false);
  chassis.add(nitro.flameL, nitro.flameR);

  const smokeAnchor = new THREE.Object3D();
  smokeAnchor.position.set(0, 0.76, halfL * 0.42);
  chassis.add(smokeAnchor);

  return attachTireMethodsToVisual(
    {
      root,
      chassis,
      bodyMats,
      brakeMat,
      brakeL,
      brakeR,
      frontPivots,
      allWheels,
      wheels: allWheels,
      tires,
      flameL: nitro.flameL,
      flameR: nitro.flameR,
      lightL: null,
      lightR: null,
      smokeAnchor,
      steerWheelNode,
      beamPool,
      headlightCones,
      wheelRadius: 0.355,
      radius: 1.36,
      halfW,
      halfL
    },
    spec,
    opts
  );
}

// ----------------------------------------------------------------------------
// Cached Static Chassis Geometry Bundle Builder (AAA Detail + ~80% Fewer Draw Calls!)
// ----------------------------------------------------------------------------
function getProceduralStaticChassisBundle(arch, variantFlags) {
  const { isSwat, isArmoredVan, isInterceptor, isPolice, isLspdTwoTone, isArmoredWhiteVault } = variantFlags;
  const cacheKey = `proc_bundle_v4_${arch.key}_${isLspdTwoTone ? 'lspd2t' : isPolice ? 'pol' : isSwat ? 'swat' : isArmoredWhiteVault ? 'g6' : 'civ'}`;
  if (_geoCache.has(cacheKey)) return _geoCache.get(cacheKey);

  const { halfL, halfW, wheelR, wheelW } = arch;
  const botY = arch.botY ?? 0.18;
  const hullGeo = getSculptedHullGeometry(arch);
  const gh = getSculptedGreenhouseGeometries(arch);

  const bPaint = [hullGeo];
  const bWhitePaint = [];
  const bVaultPaint = [];
  const bGlass = [];
  const bBlackTrim = [];
  const bCarbon = [];
  const bChrome = [];
  const bAlloyTrim = [];
  const bSteelArmor = [];
  const bInterior = [];
  const bWheelWell = [];
  const bHeadlight = [];
  const bDrl = [];
  const bAmber = [];
  const bRubyLens = [];
  const bMirror = [];
  const bGrille = [];
  const bIntercooler = [];
  const bPlate = [];
  const bLiveryDoor = [];
  const bLiveryRoof = [];
  const bLiveryTruck = [];
  const bBrakeL = [];
  const bBrakeR = [];

  const hlY = arch.isArmoredTruck
    ? 0.76
    : arch.key === 'baller_suv'
      ? 0.76
      : arch.isComet911
        ? 0.52
        : arch.key === 'ferrari_fb'
          ? 0.44
          : arch.hasJdmIntercooler
            ? 0.49
            : 0.53;
  const hlX = halfW * 0.70;
  const hlConeSurfaceZ = sampleHullEndZ(hullGeo, hlX, hlY, false);

  // 1. Wheel-well liners + 3D sculpted over-fender wheel-arch lips
  const baseLiner = new THREE.CylinderGeometry(wheelR * 1.08, wheelR * 1.08, wheelW * 1.18, 16, 1, false, 0, Math.PI);
  baseLiner.rotateZ(Math.PI / 2);
  const archLipTorus = new THREE.TorusGeometry(wheelR * (arch.archScale ?? 1.10), 0.024, 8, 18, Math.PI * 1.04);
  archLipTorus.rotateY(Math.PI / 2);

  for (const [wx, wz] of [
    [-arch.trackX, arch.wbFront],
    [arch.trackX, arch.wbFront],
    [-arch.trackX, arch.wbRear],
    [arch.trackX, arch.wbRear]
  ]) {
    const sx = Math.sign(wx);
    bWheelWell.push(bakeGeo(baseLiner, wx - sx * 0.05, wheelR + 0.01, wz));
    const lipX = sx * (Math.abs(wx) + wheelW * 0.44);
    const lipGeo = bakeGeo(archLipTorus, lipX, wheelR + 0.015, wz, 0, 0, -0.02);
    if (arch.key === 'baller_suv' || arch.isArmoredTruck) {
      bBlackTrim.push(lipGeo);
    } else {
      bPaint.push(lipGeo);
    }
  }

  // Helper to bake a framed license plate into buckets
  const addBakedPlate = (px, py, pz, ry = 0, rx = 0) => {
    const cY = Math.cos(ry);
    const sY = Math.sin(ry);
    const fwdOff = (dz, dy = 0) => [px + dz * sY, py + dy, pz + dz * cY];
    bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.40, 0.20, 0.024), px, py, pz, rx, ry, 0));
    const [lx, ly, lz] = fwdOff(0.003);
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.376, 0.178, 0.026), lx, ly, lz, rx, ry, 0));
    const [fx, fy, fz] = fwdOff(0.017);
    bPlate.push(bakeGeo(new THREE.PlaneGeometry(0.352, 0.162), fx, fy, fz, rx, ry, 0));
    const [hx, hy, hz] = fwdOff(0.010, 0.094);
    bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.24, 0.018, 0.036), hx, hy, hz, rx, ry, 0));
  };

  // 2. Greenhouse / Armored Vault + Interior Cockpit + LSPD Two-Tone Coachwork
  let vaultRearZ = halfL;
  if (arch.isArmoredTruck) {
    if (isArmoredWhiteVault) bVaultPaint.push(gh.glassGeo);
    else bPaint.push(gh.glassGeo);

    const wsW = arch.cabinW * 0.37;
    for (const sx of [-1, 1]) {
      bGlass.push(bakeGeo(new THREE.BoxGeometry(wsW, 0.44, 0.06), sx * (wsW * 0.56), 1.56, -1.25, -0.46, 0, 0));
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(wsW + 0.05, 0.49, 0.045), sx * (wsW * 0.56), 1.56, -1.24, -0.46, 0, 0));
      bGlass.push(bakeGeo(new THREE.BoxGeometry(0.05, 0.36, 0.62), sx * (arch.cabinW * 0.48), 1.54, -0.68, 0, 0, sx * 0.06));
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.04, 0.41, 0.67), sx * (arch.cabinW * 0.476), 1.54, -0.68, 0, 0, sx * 0.06));
      // Heavy tactical side grab rails & steps
      bSteelArmor.push(bakeGeo(new THREE.BoxGeometry(0.08, 0.035, 1.85), sx * (halfW + 0.02), botY + 0.04, 0.25));
    }
    bSteelArmor.push(bakeGeo(new THREE.BoxGeometry(arch.cabinW * 0.90, 0.11, 0.24), 0, 1.85, -1.36));

    if (isSwat) {
      bSteelArmor.push(bakeGeo(new THREE.CylinderGeometry(0.42, 0.45, 0.09, 18), 0, 2.04, -0.15));
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.68, 0.05, 0.68), 0, 2.10, 0.12, -0.35, 0, 0));
    }

    const sideWallX = arch.cabinW * 0.494;
    for (const sx of [-1, 1]) {
      bLiveryTruck.push(bakeGeo(new THREE.PlaneGeometry(2.58, 0.88), sx * sideWallX, 1.50, 0.78, 0, sx * (Math.PI / 2), -sx * 0.05));
    }
    if (!gh.glassGeo.boundingBox) gh.glassGeo.computeBoundingBox();
    vaultRearZ = Math.max(sampleHullEndZ(hullGeo, 0, 0.95, true), gh.glassGeo.boundingBox.max.z);
  } else {
    bGlass.push(gh.glassGeo);

    // Rich 3D cockpit silhouette (dashboard cowl, center infotainment console, steering wheel, sport seats)
    bInterior.push(bakeGeo(new THREE.BoxGeometry(arch.cabinW * 0.74, 0.22, 0.44), 0, gh.minY + 0.10, arch.roofFrontZ - 0.34));
    bInterior.push(bakeGeo(new THREE.BoxGeometry(0.22, 0.20, 0.68), 0, gh.minY + 0.06, arch.roofFrontZ + 0.06));
    bInterior.push(bakeGeo(new THREE.TorusGeometry(0.145, 0.022, 8, 16), -0.32, gh.minY + 0.20, arch.roofFrontZ - 0.14, -0.38, 0, 0));
    for (const sx of [-1, 1]) {
      bInterior.push(bakeGeo(new THREE.BoxGeometry(0.32, 0.36, 0.18), sx * 0.33, gh.minY + 0.18, arch.roofFrontZ + 0.28, -0.12, 0, 0));
      bInterior.push(bakeGeo(new THREE.BoxGeometry(0.19, 0.16, 0.12), sx * 0.33, gh.minY + 0.40, arch.roofFrontZ + 0.31));
    }

    // Sculpted Curved Roof Crown (Polar White on LSPD Cruiser/Interceptor!)
    if (gh.roofGeo) {
      if (isLspdTwoTone) bWhitePaint.push(gh.roofGeo);
      else bPaint.push(gh.roofGeo);
    }

    // Roof shark-fin GPS aerodynamic antenna on modern sedans, SUVs & tuners
    if (!isPolice && (arch.key === 'oracle_sedan' || arch.key === 'baller_suv' || arch.hasJdmIntercooler)) {
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.038, 0.075, 0.17), 0, gh.maxY + 0.032, arch.roofRearZ - 0.16, 0.24, 0, 0));
    }

    // High-Mounted 3rd Brake Light (CHMSL) glowing ruby strip at top of backlight
    const chmslZ = arch.roofRearZ + 0.05;
    const chmslY = arch.roofRearY - 0.012;
    bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.46, 0.024, 0.04), 0, chmslY, chmslZ));
    bBrakeL.push(bakeGeo(new THREE.BoxGeometry(0.21, 0.016, 0.044), -0.105, chmslY, chmslZ + 0.004));
    bBrakeR.push(bakeGeo(new THREE.BoxGeometry(0.21, 0.016, 0.044), 0.105, chmslY, chmslZ + 0.004));

    // A/B/C Pillars, Window Moldings, Flush Handles & Door Shutlines
    if (gh.pillarGeo) {
      const tiltAngle = Math.atan2((arch.cabinW * 0.5) * gh.tumblehome, gh.spanY);
      const pillarOffsetX = arch.cabinW * 0.5 * (1.0 - gh.tumblehome * 0.48);
      const isLuxuryTrim = arch.key === 'oracle_sedan' || arch.key === 'baller_suv';

      for (const sx of [-1, 1]) {
        const pGeo = bakeGeo(gh.pillarGeo, sx * pillarOffsetX, gh.minY * 0.02, 0, 0, 0, sx * tiltAngle);
        if (arch.key === 'baller_suv') bBlackTrim.push(pGeo);
        else bPaint.push(pGeo);

        const bPillarH = gh.spanY * 0.88;
        const bpGeo = bakeGeo(
          new THREE.BoxGeometry(0.038, bPillarH, 0.105),
          sx * (arch.cabinW * 0.5 * (1.0 - gh.tumblehome * 0.46)),
          gh.minY + bPillarH * 0.48,
          (arch.roofFrontZ + arch.roofRearZ) * 0.42,
          0,
          0,
          sx * tiltAngle
        );
        if (isLspdTwoTone) bWhitePaint.push(bpGeo);
        else bBlackTrim.push(bpGeo);

        const isFourDoor = isLuxuryTrim || isLspdTwoTone || isPolice;
        const handleY = gh.minY - 0.095;
        const handleZs = isFourDoor ? [-0.16, 0.64] : [0.16];
        for (const hz of handleZs) {
          const hSideX = sampleHullSideX(hullGeo, handleY, hz);
          const hGeo = bakeGeo(new THREE.BoxGeometry(0.030, 0.028, 0.16), sx * (hSideX + (isLspdTwoTone ? 0.024 : 0.013)), handleY, hz);
          if (isLuxuryTrim) bChrome.push(hGeo);
          else bBlackTrim.push(hGeo);
        }

        const beltY = gh.minY - 0.014;
        const beltZ0 = arch.wbFront + wheelR * 0.90;
        const beltZ1 = arch.wbRear - wheelR * 0.66;
        const beltLen = Math.max(0.8, beltZ1 - beltZ0);
        const beltMidZ = (beltZ0 + beltZ1) * 0.5;
        const beltSideX = sampleHullSideX(hullGeo, beltY, beltMidZ);
        const beltGeo = bakeGeo(new THREE.BoxGeometry(0.022, 0.024, beltLen), sx * (beltSideX + 0.008), beltY, beltMidZ);
        if (isLuxuryTrim) bChrome.push(beltGeo);
        else bBlackTrim.push(beltGeo);

        if (!isLspdTwoTone) {
          const rubY = botY + 0.14;
          const rubZ0 = arch.wbFront + wheelR * 1.22;
          const rubZ1 = arch.wbRear - wheelR * 1.22;
          const rubLen = Math.max(0.6, rubZ1 - rubZ0);
          const rubMidZ = (rubZ0 + rubZ1) * 0.5;
          const rubSideX = sampleHullSideX(hullGeo, rubY, rubMidZ);
          const rubGeo = bakeGeo(new THREE.BoxGeometry(0.018, 0.026, rubLen), sx * (rubSideX + 0.007), rubY, rubMidZ);
          if (arch.key === 'baller_suv') bAlloyTrim.push(rubGeo);
          else bBlackTrim.push(rubGeo);
        }

        const shutTopY = gh.minY - 0.032;
        const shutBotY = botY + 0.072;
        const shutH = Math.max(0.26, shutTopY - shutBotY);
        const shutMidY = shutBotY + shutH * 0.5;
        const seamZs = isFourDoor
          ? [arch.wbFront + wheelR * 1.18, (arch.wbFront + arch.wbRear) * 0.44, arch.wbRear - wheelR * 1.16]
          : [arch.wbFront + wheelR * 1.18, arch.wbRear - wheelR * 1.20];
        for (const sz of seamZs) {
          const seamX = sampleHullSideX(hullGeo, shutMidY, sz);
          bBlackTrim.push(
            bakeGeo(
              new THREE.BoxGeometry(0.014, shutH, 0.012),
              sx * (seamX + (isLspdTwoTone ? 0.022 : 0.005)),
              shutMidY,
              sz,
              0,
              0,
              sx * 0.045
            )
          );
        }
      }
    }

    // Authentic Vapid Stanier LSPD Black-and-White Two-Tone Contoured Doors + OBEY & SURVIVE Crest + Roof Unit 32
    if (isLspdTwoTone) {
      const doorLen = (arch.wbRear - arch.wbFront) - wheelR * 2.08;
      const doorMidZ = (arch.wbFront + arch.wbRear) * 0.5;
      const doorBotY = 0.23;
      const doorTopY = gh.minY - 0.02;
      const doorH = Math.max(0.38, doorTopY - doorBotY);

      // 3-band vertically contoured Polar White door skin following bodyside barrel curve
      const bandCount = 3;
      const bandH = doorH / bandCount;
      for (const sx of [-1, 1]) {
        for (let b = 0; b < bandCount; b++) {
          const by = doorBotY + (b + 0.5) * bandH;
          const bx = sampleHullSideX(hullGeo, by, doorMidZ);
          const tiltZ = b === 0 ? -0.05 : b === 2 ? 0.07 : 0.02;
          bWhitePaint.push(
            bakeGeo(new THREE.BoxGeometry(0.026, bandH + 0.012, doorLen), sx * (bx + 0.008), by, doorMidZ, 0, 0, sx * tiltZ)
          );
        }
        const midX = sampleHullSideX(hullGeo, doorBotY + doorH * 0.52, doorMidZ);
        bLiveryDoor.push(
          bakeGeo(
            new THREE.PlaneGeometry(doorLen * 0.96, doorH * 0.90),
            sx * (midX + 0.025),
            doorBotY + doorH * 0.50,
            doorMidZ,
            0,
            sx * (Math.PI / 2),
            0
          )
        );
      }

      // Roof aviation unit number "32"
      bLiveryRoof.push(
        bakeGeo(new THREE.PlaneGeometry(0.66, 0.44), 0, gh.maxY + 0.036, arch.roofRearZ - 0.26, -Math.PI / 2, 0, 0)
      );

      // Driver A-pillar swivel chrome/black searchlight + dual trunk whip antennas
      const spotX = -(arch.cabinW * 0.48);
      const spotY = gh.minY + 0.12;
      const spotZ = arch.roofFrontZ - 0.34;
      bBlackTrim.push(bakeGeo(new THREE.CylinderGeometry(0.055, 0.045, 0.12, 12), spotX, spotY, spotZ, Math.PI / 2, 0.22, 0));
      bChrome.push(bakeGeo(new THREE.TorusGeometry(0.052, 0.008, 6, 12), spotX - 0.013, spotY, spotZ - 0.058, 0, 0.22, 0));
      bDrl.push(bakeGeo(new THREE.CircleGeometry(0.048, 12), spotX - 0.014, spotY, spotZ - 0.062, 0, Math.PI + 0.22, 0));

      for (const ax of [-0.28, 0.28]) {
        bBlackTrim.push(bakeGeo(new THREE.CylinderGeometry(0.006, 0.012, 0.54, 6), ax, gh.minY + 0.30, halfL - 0.56, -0.15, 0, 0));
      }
    }

    if (arch.hasArmoredSlits) {
      bSteelArmor.push(bakeGeo(new THREE.BoxGeometry(arch.cabinW * 0.84, 0.30, 0.05), 0, gh.minY + 0.22, arch.roofFrontZ - 0.34, -0.68, 0, 0));
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(arch.cabinW * 0.72, 0.07, 0.06), 0, gh.minY + 0.22, arch.roofFrontZ - 0.34, -0.68, 0, 0));
      for (const sx of [-1, 1]) {
        bSteelArmor.push(bakeGeo(new THREE.BoxGeometry(0.045, 0.28, 1.24), sx * (arch.cabinW * 0.46), gh.minY + 0.20, 0.18, 0, 0, sx * 0.16));
        bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.055, 0.065, 1.06), sx * (arch.cabinW * 0.46), gh.minY + 0.20, 0.18, 0, 0, sx * 0.16));
      }
    }
  }

  // 3. Front Splitter, Corner Aero Air Intakes, Multi-Slat 3D Grille, Intercooler, Front Plate & Side Skirts
  const splitSurfaceZ = Math.min(
    sampleHullEndZ(hullGeo, 0, botY + 0.04, false),
    sampleHullEndZ(hullGeo, halfW * 0.52, botY + 0.04, false)
  );
  if (arch.key === 'baller_suv') {
    bAlloyTrim.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.42, 0.065, 0.22), 0, botY + 0.01, splitSurfaceZ + 0.04, -0.12, 0, 0));
  } else {
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.88, 0.044, 0.25), 0, botY - 0.004, splitSurfaceZ + 0.062));
  }

  if (!arch.isArmoredTruck) {
    for (const sx of [-1, 1]) {
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.028, 0.076, 0.175), sx * (halfW * 0.92), botY + 0.028, splitSurfaceZ + 0.052));
      // Sculpted lower bumper corner air-intake ducts + twin aero strake blades!
      const ductX = sx * (halfW * 0.68);
      const ductY = botY + 0.135;
      const ductZ = sampleHullEndZ(hullGeo, ductX, ductY, false);
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.28, 0.135, 0.040), ductX, ductY, ductZ - 0.014, 0, -sx * 0.16, 0));
      bGrille.push(bakeGeo(new THREE.BoxGeometry(0.25, 0.108, 0.044), ductX, ductY, ductZ - 0.018, 0, -sx * 0.16, 0));
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.26, 0.016, 0.050), ductX, ductY + 0.016, ductZ - 0.022, 0, -sx * 0.16, 0));
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.26, 0.016, 0.050), ductX, ductY - 0.022, ductZ - 0.022, 0, -sx * 0.16, 0));
    }
  }

  const skirtLen = (arch.wbRear - arch.wbFront) - wheelR * 2.18;
  const skirtMidZ = (arch.wbFront + arch.wbRear) * 0.5;
  const skirtSideX = sampleHullSideX(hullGeo, botY + 0.06, skirtMidZ);
  for (const sx of [-1, 1]) {
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.068, 0.062, skirtLen), sx * (skirtSideX + 0.012), botY + 0.022, skirtMidZ));
  }

  if (!arch.isComet911) {
    const grilleW = halfW * (arch.isArmoredTruck ? 1.06 : arch.key === 'baller_suv' ? 0.90 : 0.84);
    const grilleH = arch.isArmoredTruck
      ? 0.38
      : arch.key === 'baller_suv'
        ? 0.27
        : arch.hasJdmIntercooler
          ? 0.15
          : 0.205;
    const grilleY = arch.isArmoredTruck
      ? 0.72
      : arch.key === 'baller_suv'
        ? 0.76
        : arch.key === 'ferrari_fb'
          ? 0.32
          : arch.hasJdmIntercooler
            ? 0.48
            : 0.49;
    const grilleSurfaceZ = Math.min(
      sampleHullEndZ(hullGeo, 0, grilleY, false),
      sampleHullEndZ(hullGeo, grilleW * 0.46, grilleY, false)
    );

    const frameGeo = bakeGeo(new THREE.BoxGeometry(grilleW + 0.058, grilleH + 0.048, 0.044), 0, grilleY, grilleSurfaceZ - 0.018);
    if (isPolice || arch.hasJdmIntercooler) bCarbon.push(frameGeo);
    else bChrome.push(frameGeo);

    bGrille.push(bakeGeo(new THREE.BoxGeometry(grilleW, grilleH, 0.048), 0, grilleY, grilleSurfaceZ - 0.021));

    // 3D Multi-Slat Radiator Grille Bars (vertical kidney slats on sedan, twin-bar mesh on SUV, pursuit bar on police)
    if (arch.key === 'oracle_sedan') {
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.042, grilleH + 0.04, 0.054), 0, grilleY, grilleSurfaceZ - 0.025));
      for (let s = -4; s <= 4; s++) {
        if (s === 0) continue;
        bChrome.push(bakeGeo(new THREE.BoxGeometry(0.014, grilleH * 0.88, 0.052), s * (grilleW * 0.10), grilleY, grilleSurfaceZ - 0.024));
      }
    } else if (arch.key === 'baller_suv') {
      for (const oy of [-0.055, 0.0, 0.055]) {
        bAlloyTrim.push(bakeGeo(new THREE.BoxGeometry(grilleW * 0.96, 0.024, 0.054), 0, grilleY + oy, grilleSurfaceZ - 0.025));
      }
    } else {
      const barGeo = bakeGeo(new THREE.BoxGeometry(grilleW * 0.96, 0.024, 0.052), 0, grilleY, grilleSurfaceZ - 0.025);
      if (isPolice) bAlloyTrim.push(barGeo);
      else bChrome.push(barGeo);
    }

    bChrome.push(bakeGeo(new THREE.CylinderGeometry(0.046, 0.046, 0.024, 16), 0, grilleY, grilleSurfaceZ - 0.041, Math.PI / 2, 0, 0));

    if (arch.hasJdmIntercooler) {
      const icY = 0.28;
      const icSurfaceZ = Math.min(
        sampleHullEndZ(hullGeo, 0, icY, false),
        sampleHullEndZ(hullGeo, halfW * 0.42, icY, false)
      );
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.02, 0.19, 0.038), 0, icY, icSurfaceZ - 0.016));
      bIntercooler.push(bakeGeo(new THREE.BoxGeometry(halfW * 0.94, 0.16, 0.045), 0, icY, icSurfaceZ - 0.022));

      const fpX = -halfW * 0.58;
      const fpZ = sampleHullEndZ(hullGeo, fpX, 0.30, false);
      addBakedPlate(fpX, 0.30, fpZ - 0.022, Math.PI + 0.18, 0);
    } else {
      if (!arch.isArmoredTruck) {
        const damY = botY + 0.095;
        const damZ = sampleHullEndZ(hullGeo, 0, damY, false);
        bGrille.push(bakeGeo(new THREE.BoxGeometry(halfW * 0.88, 0.095, 0.038), 0, damY, damZ - 0.018));
      }
      const fpY = arch.isArmoredTruck ? 0.40 : arch.key === 'baller_suv' ? 0.46 : 0.31;
      const fpZ = sampleHullEndZ(hullGeo, 0, fpY, false);
      addBakedPlate(0, fpY, fpZ - 0.022, Math.PI, 0);
    }
  } else {
    const gt3Z = Math.min(
      sampleHullEndZ(hullGeo, 0, 0.29, false),
      sampleHullEndZ(hullGeo, halfW * 0.55, 0.29, false)
    );
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.44, 0.17, 0.042), 0, 0.29, gt3Z - 0.016));
    bGrille.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.36, 0.14, 0.046), 0, 0.29, gt3Z - 0.021));
    // Porsche 992 GT3 nostrils vent slot at front hood leading edge
    const hoodVentZ = sampleHullEndZ(hullGeo, 0, 0.42, false);
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.58, 0.024, 0.065), 0, 0.42, hoodVentZ - 0.012, 0.26, 0, 0));

    const crestZ = sampleHullEndZ(hullGeo, 0, 0.47, false);
    bChrome.push(bakeGeo(new THREE.BoxGeometry(0.052, 0.018, 0.064), 0, 0.47, crestZ - 0.016, 0.28, 0, 0));
    addBakedPlate(0, 0.26, gt3Z - 0.044, Math.PI, 0);

    const ventZ = arch.wbRear - 0.55;
    const ventSideX = sampleHullSideX(hullGeo, 0.56, ventZ);
    for (const sx of [-1, 1]) {
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.046, 0.17, 0.30), sx * (ventSideX + 0.008), 0.56, ventZ));
    }
  }

  // 4. Heavy-Duty LSPD / SWAT PIT Push-Bumper (Ram Bar) + Brush-Guard Hoops
  if (isPolice || isArmoredVan) {
    const postH = arch.isArmoredTruck ? 0.64 : 0.50;
    const postY = arch.isArmoredTruck ? 0.58 : 0.48;
    const postZ = sampleHullEndZ(hullGeo, 0, postY, false) - 0.072;
    const ramBucket = isArmoredVan ? bChrome : bSteelArmor;

    for (const sx of [-1, 1]) {
      ramBucket.push(bakeGeo(new THREE.BoxGeometry(0.072, postH, 0.115), sx * 0.40, postY, postZ));
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.082, postH * 0.82, 0.032), sx * 0.40, postY, postZ - 0.058));
      // Wrap-around headlight brush-guard wing hoops
      ramBucket.push(bakeGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.44, 8), sx * 0.63, postY + 0.07, postZ + 0.04, 0, -sx * 0.24, Math.PI / 2));
    }
    ramBucket.push(bakeGeo(new THREE.CylinderGeometry(0.034, 0.034, 0.98, 10), 0, postY + postH * 0.34, postZ - 0.024, 0, 0, Math.PI / 2));
    ramBucket.push(bakeGeo(new THREE.CylinderGeometry(0.038, 0.038, 1.06, 10), 0, postY - postH * 0.28, postZ - 0.024, 0, 0, Math.PI / 2));
  }

  // 5. Aerodynamic Sculpted Wing Mirrors with LED Turn-Signal Repeaters
  const mirrorY = arch.isArmoredTruck ? 1.42 : arch.key === 'baller_suv' ? 1.08 : 0.88;
  const mirrorZ = arch.isArmoredTruck ? -1.10 : -0.68;
  for (const sx of [-1, 1]) {
    bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.10, 0.034, 0.065), sx * (halfW - 0.07), mirrorY - 0.032, mirrorZ, 0, 0, sx * 0.15));
    const mx = sx * (halfW - 0.005);
    const my = mirrorY;
    const mz = mirrorZ + 0.02;
    const mRotY = sx * 0.22;
    const hGeo = bakeGeo(new THREE.BoxGeometry(0.175, 0.090, 0.12), mx, my, mz, 0, mRotY, 0);
    if (isPolice) bBlackTrim.push(hGeo);
    else bPaint.push(hGeo);

    // Reflective mirror glass face (+Z) & slim amber LED repeater on front shell (-Z)
    const cM = Math.cos(mRotY);
    const sM = Math.sin(mRotY);
    bMirror.push(bakeGeo(new THREE.PlaneGeometry(0.14, 0.070), mx + 0.062 * sM, my, mz + 0.062 * cM, 0, mRotY, 0));
    bAmber.push(bakeGeo(new THREE.BoxGeometry(0.11, 0.014, 0.016), mx - 0.056 * sM + sx * 0.02, my + 0.006, mz - 0.056 * cM, 0, mRotY, 0));
  }

  // 6. Aero Scoops, Hood Vents, Roof Rails, Ducktail & Carbon Swan-Neck GT Wing
  if (arch.hasHoodScoop) {
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.56, 0.085, 0.66), 0, 0.89, -1.42, 0.07, 0, 0));
  }
  if (arch.hasHoodVents) {
    for (const sx of [-1, 1]) {
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.23, 0.032, 0.46), sx * 0.34, 0.80, -1.42, 0.10, 0, 0));
    }
  }
  if (arch.hasRoofRails) {
    for (const sx of [-1, 1]) {
      bAlloyTrim.push(bakeGeo(new THREE.BoxGeometry(0.044, 0.046, 1.92), sx * 0.60, 1.66, 0.74));
    }
  }
  if (arch.hasDucktail) {
    const duckY = arch.isComet911 ? 0.86 : 0.94;
    const duckZ = sampleHullEndZ(hullGeo, 0, duckY - 0.04, true);
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.44, 0.055, 0.145), 0, duckY, duckZ - 0.01, -0.22, 0, 0));
  }
  if (arch.isComet911) {
    // Rear engine decklid cooling louvers
    for (let lv = 0; lv < 4; lv++) {
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.76, 0.018, 0.045), 0, 0.88 - lv * 0.015, 1.48 + lv * 0.09, -0.18, 0, 0));
    }
  }
  if (arch.hasWing) {
    const wingY = arch.isComet911 ? 1.07 : 1.14;
    bCarbon.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.68, 0.038, 0.25), 0, wingY, halfL - 0.22, 0.09, 0, 0));
    for (const sx of [-1, 1]) {
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.04, 0.21, 0.16), sx * 0.46, wingY - 0.10, halfL - 0.20, -0.08, 0, 0));
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.026, 0.13, 0.29), sx * (halfW * 0.84), wingY + 0.01, halfL - 0.22));
    }
  }

  // 7. Jewel-Like 3D Projector Headlight Clusters + L-Blade LED DRLs
  for (const sx of [-1, 1]) {
    if (arch.isComet911) {
      const frogX = sx * (halfW * 0.64);
      const frogZ = sampleHullEndZ(hullGeo, frogX, 0.52, false) - 0.020;
      const ry = -sx * 0.18;
      bBlackTrim.push(bakeGeo(new THREE.CylinderGeometry(0.135, 0.148, 0.055, 20), frogX, 0.52, frogZ, Math.PI / 2 - 0.50, ry, 0));
      bHeadlight.push(bakeGeo(new THREE.CircleGeometry(0.112, 20), frogX, 0.546, frogZ - 0.028, Math.PI + 0.50, ry, 0));
      bDrl.push(bakeGeo(new THREE.TorusGeometry(0.098, 0.011, 8, 20), frogX, 0.548, frogZ - 0.031, Math.PI + 0.50, ry, 0));

      const drlX = sx * (halfW * 0.60);
      const drlZ = sampleHullEndZ(hullGeo, drlX, 0.36, false) - 0.020;
      const dry = -sx * 0.20;
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.26, 0.046, 0.032), drlX, 0.36, drlZ, 0, dry, 0));
      bDrl.push(bakeGeo(new THREE.BoxGeometry(0.185, 0.024, 0.040), drlX - sx * 0.028, 0.365, drlZ - 0.006, 0, dry, 0));
      bAmber.push(bakeGeo(new THREE.BoxGeometry(0.058, 0.024, 0.040), drlX + sx * 0.098, 0.365, drlZ - 0.006, 0, dry, 0));
    } else {
      const px = sx * hlX;
      const podFrontZ = Math.min(
        sampleHullEndZ(hullGeo, px, hlY, false),
        sampleHullEndZ(hullGeo, sx * (hlX - 0.12), hlY, false)
      ) - 0.022;
      const ry = -sx * 0.18;
      const cR = Math.cos(ry);
      const sR = Math.sin(ry);
      const hlLocal = (lx, ly, lz) => [px + lx * cR + lz * sR, hlY + ly, podFrontZ - lx * sR + lz * cR];

      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.31, 0.122, 0.064), px, hlY, podFrontZ, 0, ry, 0));
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.288, 0.102, 0.068), px, hlY, podFrontZ, 0, ry, 0));

      const [p1x, p1y, p1z] = hlLocal(sx * 0.032, 0.012, -0.028);
      bHeadlight.push(bakeGeo(new THREE.CylinderGeometry(0.037, 0.037, 0.038, 14), p1x, p1y, p1z, Math.PI / 2, ry, 0));
      const [p2x, p2y, p2z] = hlLocal(-sx * 0.058, 0.010, -0.027);
      bHeadlight.push(bakeGeo(new THREE.CylinderGeometry(0.029, 0.029, 0.036, 12), p2x, p2y, p2z, Math.PI / 2, ry, 0));

      // Sharp L-shaped LED Daytime Running Light signature + vertical outer L-wing
      const [dx1, dy1, dz1] = hlLocal(0, -0.038, -0.032);
      bDrl.push(bakeGeo(new THREE.BoxGeometry(0.275, 0.022, 0.028), dx1, dy1, dz1, 0, ry, 0));
      const [dx2, dy2, dz2] = hlLocal(sx * 0.128, 0.0, -0.032);
      bDrl.push(bakeGeo(new THREE.BoxGeometry(0.022, 0.088, 0.028), dx2, dy2, dz2, 0, ry, 0));

      const [ax, ay, az] = hlLocal(sx * 0.102, 0.036, -0.031);
      bAmber.push(bakeGeo(new THREE.BoxGeometry(0.065, 0.020, 0.028), ax, ay, az, 0, ry, 0));
    }
  }

  // 8. Signature 3D Rear Combination Tail Lamps + Recessed Plate Cove + Diffuser + Exhausts
  const tlY = arch.isArmoredTruck ? 0.70 : arch.key === 'baller_suv' ? 0.88 : arch.isComet911 ? 0.68 : 0.72;

  if (arch.hasJdmIntercooler) {
    // JDM Quad-Ring Ruby LED Taillights
    for (const side of [-1, 1]) {
      const brakeBucket = side < 0 ? bBrakeL : bBrakeR;
      const outerX = side * (halfW * 0.66);
      const innerX = side * (halfW * 0.46);
      const zOuter = sampleHullEndZ(hullGeo, outerX, tlY, true);
      const zInner = sampleHullEndZ(hullGeo, innerX, tlY, true);
      const zPanel = Math.max(zOuter, zInner);

      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.45, 0.155, 0.042), side * (halfW * 0.56), tlY, zPanel + 0.016, 0, side * 0.14, 0));
      bDrl.push(bakeGeo(new THREE.BoxGeometry(0.14, 0.022, 0.048), side * (halfW * 0.47), tlY - 0.054, zInner + 0.022, 0, side * 0.12, 0));
      bAmber.push(bakeGeo(new THREE.BoxGeometry(0.08, 0.022, 0.048), side * (halfW * 0.69), tlY - 0.052, zOuter + 0.024, 0, side * 0.16, 0));

      for (const [rx, rz, sc] of [[outerX, zOuter + 0.028, 0.96], [innerX, zInner + 0.026, 0.82]]) {
        bCarbon.push(bakeGeo(new THREE.TorusGeometry(0.066 * sc, 0.014 * sc, 10, 22), rx, tlY + 0.004, rz, -0.08, side * 0.16, 0));
        bRubyLens.push(bakeGeo(new THREE.CircleGeometry(0.048 * sc, 18), rx, tlY + 0.004, rz + 0.004, -0.08, side * 0.16, 0));
        brakeBucket.push(bakeGeo(new THREE.TorusGeometry(0.050 * sc, 0.015 * sc, 10, 22), rx, tlY + 0.004, rz + 0.010, -0.08, side * 0.16, 0));
      }
    }
  } else {
    const podW = arch.key === 'baller_suv' ? 0.22 : arch.isArmoredTruck ? 0.28 : 0.38;
    const podH = arch.key === 'baller_suv' ? 0.35 : arch.isArmoredTruck ? 0.135 : 0.118;
    const tlX = halfW * (arch.key === 'baller_suv' ? 0.72 : 0.64);

    for (const sx of [-1, 1]) {
      const brakeBucket = sx < 0 ? bBrakeL : bBrakeR;
      const rearSurfaceZ = Math.max(
        sampleHullEndZ(hullGeo, sx * tlX, tlY, true),
        sampleHullEndZ(hullGeo, sx * (tlX - podW * 0.45), tlY, true)
      ) + 0.022;
      const ry = sx * 0.16;
      const cR = Math.cos(ry);
      const sR = Math.sin(ry);
      const tlLocal = (lx, ly, lz) => [sx * tlX + lx * cR + lz * sR, tlY + ly, rearSurfaceZ - lx * sR + lz * cR];

      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(podW + 0.040, podH + 0.032, 0.046), sx * tlX, tlY, rearSurfaceZ, 0, ry, 0));
      const [rlx, rly, rlz] = tlLocal(0, 0, 0.004);
      bRubyLens.push(bakeGeo(new THREE.BoxGeometry(podW + 0.008, podH + 0.006, 0.050), rlx, rly, rlz, 0, ry, 0));

      const [t1x, t1y, t1z] = tlLocal(0, podH * 0.29, 0.009);
      brakeBucket.push(bakeGeo(new THREE.BoxGeometry(podW * 0.92, Math.max(0.026, podH * 0.26), 0.056), t1x, t1y, t1z, 0, ry, 0));
      const [t2x, t2y, t2z] = tlLocal(0, -podH * 0.29, 0.009);
      brakeBucket.push(bakeGeo(new THREE.BoxGeometry(podW * 0.92, Math.max(0.024, podH * 0.24), 0.056), t2x, t2y, t2z, 0, ry, 0));
      const [t3x, t3y, t3z] = tlLocal(sx * (podW * 0.40), 0, 0.009);
      brakeBucket.push(bakeGeo(new THREE.BoxGeometry(0.036, podH * 0.84, 0.057), t3x, t3y, t3z, 0, ry, 0));

      const [rvx, rvy, rvz] = tlLocal(-sx * podW * 0.12, 0.002, 0.012);
      bDrl.push(bakeGeo(new THREE.BoxGeometry(podW * 0.54, 0.024, 0.060), rvx, rvy, rvz, 0, ry, 0));
      const [amx, amy, amz] = tlLocal(sx * podW * 0.27, 0.002, 0.012);
      bAmber.push(bakeGeo(new THREE.BoxGeometry(podW * 0.25, 0.022, 0.059), amx, amy, amz, 0, ry, 0));
    }

    // Range Rover SUV full-width gloss-black tailgate garnish + chrome accent strip
    if (arch.key === 'baller_suv') {
      const barZ = sampleHullEndZ(hullGeo, 0, tlY, true);
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.24, 0.078, 0.038), 0, tlY, barZ + 0.018));
      bChrome.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.20, 0.018, 0.044), 0, tlY + 0.022, barZ + 0.022));
    } else if (arch.key === 'oracle_sedan' || isLspdTwoTone) {
      // Executive Sedan / LSPD Stanier chrome rear trunk garnish bar connecting tail clusters
      const barZ = sampleHullEndZ(hullGeo, 0, tlY + 0.02, true);
      bChrome.push(bakeGeo(new THREE.BoxGeometry(halfW * 0.96, 0.026, 0.036), 0, tlY + 0.02, barZ + 0.018));
    }

    // Porsche 911 (Comet) & LSPD Interceptor full-width glowing ruby LED lightblade
    if (arch.isComet911 || isInterceptor) {
      const bladeY = tlY + 0.012;
      const bladeCenterZ = sampleHullEndZ(hullGeo, 0, bladeY, true);
      const bladeSideZ = sampleHullEndZ(hullGeo, halfW * 0.36, bladeY, true);
      bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(halfW * 0.82, 0.048, 0.034), 0, bladeY, bladeCenterZ + 0.016));
      bBrakeL.push(bakeGeo(new THREE.BoxGeometry(halfW * 0.39, 0.030, 0.040), -halfW * 0.195, bladeY, bladeCenterZ + 0.022));
      bBrakeR.push(bakeGeo(new THREE.BoxGeometry(halfW * 0.39, 0.030, 0.040), halfW * 0.195, bladeY, bladeCenterZ + 0.022));
      for (const sx of [-1, 1]) {
        const wb = bakeGeo(
          new THREE.BoxGeometry(halfW * 0.34, 0.030, 0.040),
          sx * (halfW * 0.48),
          bladeY,
          (bladeCenterZ + bladeSideZ) * 0.5 + 0.022,
          0,
          sx * 0.10,
          0
        );
        if (sx < 0) bBrakeL.push(wb);
        else bBrakeR.push(wb);
      }
    }
  }

  // Recessed Rear License Plate Cove + Micro-LED Plate Lamps + Diffuser Valence & Hollow Exhaust Tips
  const rearPlateY = arch.isArmoredTruck ? 0.46 : arch.key === 'baller_suv' ? 0.62 : arch.isComet911 ? 0.43 : 0.48;
  const rearPlateSurfaceZ = sampleHullEndZ(hullGeo, 0, rearPlateY, true);
  bBlackTrim.push(bakeGeo(new THREE.BoxGeometry(0.56, 0.24, 0.022), 0, rearPlateY, rearPlateSurfaceZ + 0.008));
  bDrl.push(bakeGeo(new THREE.BoxGeometry(0.18, 0.012, 0.032), 0, rearPlateY + 0.105, rearPlateSurfaceZ + 0.024));
  addBakedPlate(0, rearPlateY, rearPlateSurfaceZ + 0.020, 0, 0);

  if (!arch.isArmoredTruck) {
    const diffY = botY + 0.06;
    const diffSurfaceZ = Math.max(
      sampleHullEndZ(hullGeo, 0, diffY, true),
      sampleHullEndZ(hullGeo, halfW * 0.45, diffY, true)
    );
    if (arch.key === 'baller_suv') {
      bAlloyTrim.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.44, 0.12, 0.058), 0, diffY, diffSurfaceZ + 0.018));
    } else {
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(halfW * 1.48, 0.115, 0.058), 0, diffY, diffSurfaceZ + 0.018));
    }
    const finOffsets = arch.isComet911 ? [-0.52, -0.14, 0, 0.14, 0.52] : [-0.36, -0.18, 0, 0.18, 0.36];
    for (const fx of finOffsets) {
      bCarbon.push(bakeGeo(new THREE.BoxGeometry(0.024, 0.118, 0.085), fx, diffY - 0.004, diffSurfaceZ + 0.034, 0.10, 0, 0));
    }
  }

  // Hollow Chrome Exhaust Tips baked directly into Chrome & WheelWell buckets (zero extra meshes!)
  const quadTips = !!(arch.isComet911 || isInterceptor);
  const exhaustX = arch.isComet911 ? 0.30 : halfW * 0.56;
  const exhaustY = botY + 0.055;
  const exhaustSurfaceZ = sampleHullEndZ(hullGeo, exhaustX, exhaustY, true);
  const tipLathe = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.042, -0.09),
      new THREE.Vector2(0.056, -0.09),
      new THREE.Vector2(0.054, 0.08),
      new THREE.Vector2(0.044, 0.09),
      new THREE.Vector2(0.040, -0.09)
    ],
    14
  );
  tipLathe.rotateX(Math.PI / 2);
  const tipBore = new THREE.CircleGeometry(0.041, 14);

  for (const sx of [-1, 1]) {
    const tz = exhaustSurfaceZ + 0.026;
    bChrome.push(bakeGeo(tipLathe, sx * exhaustX, exhaustY, tz));
    bWheelWell.push(bakeGeo(tipBore, sx * exhaustX, exhaustY, tz + 0.055));
    if (quadTips) {
      const qx = sx * (exhaustX - 0.118);
      bChrome.push(bakeGeo(tipLathe, qx, exhaustY, tz - 0.005));
      bWheelWell.push(bakeGeo(tipBore, qx, exhaustY, tz + 0.050));
    }
  }

  const mergeOpt = (arr) => (arr.length > 0 ? mergeBufferGeometries(arr) : null);

  const bundle = {
    paintGeo: mergeOpt(bPaint),
    whitePaintGeo: mergeOpt(bWhitePaint),
    vaultPaintGeo: mergeOpt(bVaultPaint),
    glassGeo: mergeOpt(bGlass),
    blackTrimGeo: mergeOpt(bBlackTrim),
    carbonGeo: mergeOpt(bCarbon),
    chromeGeo: mergeOpt(bChrome),
    alloyTrimGeo: mergeOpt(bAlloyTrim),
    steelArmorGeo: mergeOpt(bSteelArmor),
    interiorGeo: mergeOpt(bInterior),
    wheelWellGeo: mergeOpt(bWheelWell),
    headlightGeo: mergeOpt(bHeadlight),
    drlGeo: mergeOpt(bDrl),
    amberGeo: mergeOpt(bAmber),
    rubyLensGeo: mergeOpt(bRubyLens),
    mirrorGeo: mergeOpt(bMirror),
    grilleGeo: mergeOpt(bGrille),
    intercoolerGeo: mergeOpt(bIntercooler),
    plateGeo: mergeOpt(bPlate),
    liveryDoorGeo: mergeOpt(bLiveryDoor),
    liveryRoofGeo: mergeOpt(bLiveryRoof),
    liveryTruckGeo: mergeOpt(bLiveryTruck),
    brakeGeoL: mergeOpt(bBrakeL),
    brakeGeoR: mergeOpt(bBrakeR),
    hlX,
    hlY,
    hlConeSurfaceZ,
    exhaustX,
    exhaustY,
    exhaustSurfaceZ,
    vaultRearZ
  };
  _geoCache.set(cacheKey, bundle);
  return bundle;
}

// ----------------------------------------------------------------------------
// Sculpted Procedural Clearcoat Vehicle Builder
// (Comet 911, Tuner/Kuruma, Sedan, SUV, LSPD Cruiser & Interceptor, SWAT BearCat, Gruppe Sechs)
// ----------------------------------------------------------------------------
function buildSculptedProceduralVisual(spec, opts) {
  const mats = getSharedMaterials();
  const isSwat = !!(opts.isSwat || spec.id === 'swat');
  const isArmoredVan = !!(opts.isArmoredVan || spec.id === 'armored' || spec.kind === 'van');
  const isInterceptor = !!(opts.isInterceptor || spec.id === 'interceptor');
  const isPolice = !!(opts.isPolice || isInterceptor || isSwat || spec.id === 'police' || spec.id === 'cruiser');
  const isLspdPursuit = isPolice && !isSwat;
  const isLspdTwoTone = isLspdPursuit && !opts.customColor;
  const isArmoredWhiteVault = isArmoredVan && !opts.customColor;

  const arch = getProceduralArchetype(spec.kind || 'sports', spec.id, {
    ...opts,
    isSwat,
    isArmoredVan,
    isInterceptor,
    isPolice
  });
  const { halfL, halfW, radius, wheelR, wheelW } = arch;

  let baseHex = opts.customColor ?? spec.col ?? 0xd9141e;
  if (!opts.customColor) {
    if (isSwat) baseHex = 0x161d29;
    else if (isLspdPursuit) baseHex = 0x080b10; // Authentic LSPD Jet Black clearcoat fenders/hood/trunk
    else if (isArmoredVan) baseHex = 0x065f46;  // Authentic Gruppe Sechs security dark green lower chassis
  }

  const root = new THREE.Group();
  const chassis = new THREE.Group();
  root.add(chassis);

  const mainPaintMat = createPaintMaterial(baseHex, { matte: isSwat || spec.id === 'kuruma' });
  const bodyMats = [mainPaintMat];
  const brakeMat = createBrakeMaterial();

  // 1. Grounded Soft Radial Drop-Shadow + Night Headlight Ground Pool
  if (!_geoCache.has(`dropPlane_${arch.key}`)) {
    _geoCache.set(`dropPlane_${arch.key}`, new THREE.PlaneGeometry(halfW * 2.40, halfL * 2.26));
  }
  const shadowPlane = new THREE.Mesh(_geoCache.get(`dropPlane_${arch.key}`), mats.dropShadow);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.set(0, 0.025, 0);
  root.add(shadowPlane);

  if (!_geoCache.has('beamPoolGeo')) {
    _geoCache.set('beamPoolGeo', new THREE.PlaneGeometry(2.6, 6.8));
  }
  const beamPool = new THREE.Mesh(
    _geoCache.get('beamPoolGeo'),
    opts.isTraffic ? mats.headlightPoolTraffic : mats.headlightPoolPlayer
  );
  beamPool.rotation.x = -Math.PI / 2;
  beamPool.position.set(0, 0.032, -halfL - 3.1);
  beamPool.visible = false;
  root.add(beamPool);

  // 2. Emit Cached Merged Static Material Meshes (~80% Draw Call Reduction!)
  const bundle = getProceduralStaticChassisBundle(arch, {
    isSwat,
    isArmoredVan,
    isInterceptor,
    isPolice,
    isLspdTwoTone,
    isArmoredWhiteVault
  });

  const addStaticLayer = (geo, mat, castShadow = false, receiveShadow = false) => {
    if (!geo) return null;
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    chassis.add(m);
    return m;
  };

  addStaticLayer(bundle.paintGeo, mainPaintMat, true, true);

  if (bundle.whitePaintGeo) {
    const lspdWhiteMat = createPaintMaterial(0xf8fafc);
    bodyMats.push(lspdWhiteMat);
    addStaticLayer(bundle.whitePaintGeo, lspdWhiteMat, true, true);
  }
  if (bundle.vaultPaintGeo) {
    const vaultWhiteMat = createPaintMaterial(0xf4f7fb);
    bodyMats.push(vaultWhiteMat);
    addStaticLayer(bundle.vaultPaintGeo, vaultWhiteMat, true, true);
  }

  addStaticLayer(bundle.glassGeo, mats.glass, false, true);
  addStaticLayer(bundle.blackTrimGeo, mats.pillarBlack, true, false);
  addStaticLayer(bundle.carbonGeo, mats.carbon, false, false);
  addStaticLayer(bundle.chromeGeo, mats.chrome, false, false);
  addStaticLayer(bundle.alloyTrimGeo, mats.alloySilver, false, false);
  addStaticLayer(bundle.steelArmorGeo, mats.steelArmor, true, false);
  addStaticLayer(bundle.interiorGeo, mats.interiorDark, false, false);
  addStaticLayer(bundle.wheelWellGeo, mats.wheelWell, false, false);
  addStaticLayer(bundle.headlightGeo, mats.headlight, false, false);
  addStaticLayer(bundle.drlGeo, mats.drlWhite, false, false);
  addStaticLayer(bundle.amberGeo, mats.amber, false, false);
  addStaticLayer(bundle.rubyLensGeo, mats.tailRubyLens, false, false);
  addStaticLayer(bundle.mirrorGeo, mats.mirrorFace, false, false);
  addStaticLayer(bundle.grilleGeo, mats.grille, false, false);
  addStaticLayer(bundle.intercoolerGeo, mats.intercooler, false, false);
  addStaticLayer(bundle.plateGeo, isPolice ? mats.platePolice : mats.plate, false, false);
  addStaticLayer(bundle.liveryDoorGeo, mats.liveryPoliceDoor, false, true);
  addStaticLayer(bundle.liveryRoofGeo, mats.liveryPoliceRoof, false, true);
  addStaticLayer(bundle.liveryTruckGeo, isSwat ? mats.liverySwat : mats.liveryArmored, false, true);

  const brakeL = addStaticLayer(bundle.brakeGeoL, brakeMat, false, false) || new THREE.Object3D();
  const brakeR = addStaticLayer(bundle.brakeGeoR, brakeMat, false, false) || new THREE.Object3D();

  const headlightCones = createVolumetricHeadlightCones(
    bundle.hlX,
    bundle.hlY,
    bundle.hlConeSurfaceZ - 0.05,
    isArmoredVan
  );
  chassis.add(headlightCones);

  // 3. Armored Van / SWAT Animated Double Vault Rear Doors
  let vanDoorL = null;
  let vanDoorR = null;
  if (arch.isArmoredTruck) {
    const doorW = arch.cabinW * 0.44;
    const doorCacheKey = `vanDoor_${doorW.toFixed(2)}`;
    if (!_geoCache.has(doorCacheKey)) {
      _geoCache.set(doorCacheKey, {
        panelL: bakeGeo(new THREE.BoxGeometry(doorW, 1.24, 0.055), doorW * 0.5, 0, 0),
        barL: bakeGeo(new THREE.CylinderGeometry(0.02, 0.02, 1.16, 8), doorW * 0.85, 0, 0.038),
        panelR: bakeGeo(new THREE.BoxGeometry(doorW, 1.24, 0.055), -doorW * 0.5, 0, 0),
        barR: bakeGeo(new THREE.CylinderGeometry(0.02, 0.02, 1.16, 8), -doorW * 0.85, 0, 0.038)
      });
    }
    const dg = _geoCache.get(doorCacheKey);
    const doorMat = isArmoredWhiteVault ? createPaintMaterial(0x065f46) : mainPaintMat;

    vanDoorL = new THREE.Group();
    vanDoorL.position.set(-doorW, 1.42, bundle.vaultRearZ + 0.022);
    vanDoorL.add(new THREE.Mesh(dg.panelL, doorMat), new THREE.Mesh(dg.barL, mats.chrome));

    vanDoorR = new THREE.Group();
    vanDoorR.position.set(doorW, 1.42, bundle.vaultRearZ + 0.022);
    vanDoorR.add(new THREE.Mesh(dg.panelR, doorMat), new THREE.Mesh(dg.barR, mats.chrome));

    chassis.add(vanDoorL, vanDoorR);
  }

  // 4. Police / SWAT Clear-Lens Red/Blue LED Lightbar
  let lightL = null;
  let lightR = null;
  if (isPolice) {
    const lbY = arch.isArmoredTruck ? 2.04 : arch.roofFrontY + 0.045;
    const lbZ = arch.isArmoredTruck ? -0.92 : (arch.roofFrontZ + arch.roofRearZ) * 0.42;
    const lb = createPoliceLightbar(lbY, lbZ, arch.isArmoredTruck ? 1.32 : 1.14);
    chassis.add(lb.group);
    lightL = lb.lightL;
    lightR = lb.lightR;
  }

  // 5. AAA 3D Recessed Concave 5-Twin-Spoke Alloy Wheels + 4-Wheel Individual Tire State
  const frontPivots = [];
  const allWheels = [];
  const wheelSpecs = [];
  const yellowCal = arch.isComet911 || spec.id === 'tuner';

  const wheelDefs = [
    { x: -arch.trackX, z: arch.wbFront, side: -1, front: true, axle: 'front' },
    { x: arch.trackX, z: arch.wbFront, side: 1, front: true, axle: 'front' },
    { x: -arch.trackX, z: arch.wbRear, side: -1, front: false, axle: 'rear' },
    { x: arch.trackX, z: arch.wbRear, side: 1, front: false, axle: 'rear' }
  ];

  for (const wd of wheelDefs) {
    const { carrier, spinGroup, tireMesh } = buildDetailedWheelAssembly(
      wd.side,
      wheelR,
      wheelW,
      arch.rimStyle || 'silver',
      yellowCal
    );
    carrier.position.set(wd.x, wheelR, wd.z);
    root.add(carrier);
    if (wd.front) frontPivots.push(carrier);
    allWheels.push(spinGroup);
    wheelSpecs.push({
      side: wd.side,
      axle: wd.axle,
      localX: wd.x,
      localY: wheelR,
      localZ: wd.z,
      radius: wheelR,
      wheelObj: spinGroup,
      carrierObj: carrier,
      tireMeshes: tireMesh ? [tireMesh] : []
    });
  }

  const isHeavyArmored = !!(isSwat || isArmoredVan || spec.id === 'kuruma');
  const tires = createInitialTiresArray(wheelSpecs, isHeavyArmored);

  // 6. Cyan Nitro Exhaust Flames (Exhaust tips already baked into Chrome bucket!) + Smoke Anchor
  const nitro = createNitroFlamePair(bundle.exhaustX, bundle.exhaustY, bundle.exhaustSurfaceZ + 0.056, false, false);
  chassis.add(nitro.flameL, nitro.flameR);

  const smokeAnchor = new THREE.Object3D();
  smokeAnchor.position.set(0, arch.isArmoredTruck ? 1.12 : 0.78, arch.isComet911 ? halfL * 0.55 : -halfL * 0.64);
  chassis.add(smokeAnchor);

  return attachTireMethodsToVisual(
    {
      root,
      chassis,
      bodyMats,
      brakeMat,
      brakeL,
      brakeR,
      frontPivots,
      allWheels,
      wheels: allWheels,
      tires,
      flameL: nitro.flameL,
      flameR: nitro.flameR,
      lightL,
      lightR,
      smokeAnchor,
      vanDoorL,
      vanDoorR,
      beamPool,
      headlightCones,
      wheelRadius: wheelR,
      radius,
      halfW,
      halfL
    },
    spec,
    opts
  );
}

// ============================================================================
// EXPORT 1: createCarVisual(spec, assets, opts = {})
// ============================================================================
export function createCarVisual(spec, assets, opts = {}) {
  const safeSpec = spec || CAR_SPECS.turismo;
  const normalizedOpts = {
    isPolice: !!opts.isPolice,
    isSwat: !!opts.isSwat,
    isArmoredVan: !!opts.isArmoredVan,
    isInterceptor: !!opts.isInterceptor,
    isTraffic: !!opts.isTraffic,
    customColor: opts.customColor ?? null
  };

  const rawFerrari =
    assets?.ferrariGltf?.scene ||
    (assets?.ferrariGltf?.isObject3D ? assets.ferrariGltf : null) ||
    assets?.ferrariTemplate?.scene ||
    (assets?.ferrariTemplate?.isObject3D ? assets.ferrariTemplate : null);

  if (
    rawFerrari &&
    !normalizedOpts.isPolice &&
    !normalizedOpts.isInterceptor &&
    !normalizedOpts.isSwat &&
    !normalizedOpts.isArmoredVan &&
    safeSpec.kind === 'ferrari'
  ) {
    return buildFerrariGlbVisual(rawFerrari, safeSpec, assets, normalizedOpts);
  }

  return buildSculptedProceduralVisual(safeSpec, normalizedOpts);
}

// ============================================================================
// EXPORT 2: repaintVehicle(vehicle, hexColor)
// ============================================================================
export function repaintVehicle(vehicle, hexColor) {
  if (!vehicle || !vehicle.vis || !Array.isArray(vehicle.vis.bodyMats)) return;
  if (!vehicle.wrecked && vehicle._hadBurstTire && vehicle.hp >= (vehicle.maxHp || 140) - 1) {
    repairVehicleTires(vehicle);
  }
  const col = new THREE.Color(hexColor);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  const isVivid = hsl.s > 0.42;
  const isDark = hsl.l < 0.14;
  vehicle.customColor = col.getHex();
  // Only repaint primary body coat (index 0) on two-tone LSPD unless custom respraying all panels
  const matsToPaint = vehicle.vis.bodyMats;
  for (let i = 0; i < matsToPaint.length; i++) {
    const m = matsToPaint[i];
    if (!m) continue;
    m.color.copy(col);
    m.map = null;
    m.vertexColors = false;
    if (!vehicle.wrecked) {
      if (m.emissive) {
        m.emissive.copy(col);
        m.emissiveIntensity = isVivid ? 0.16 : hsl.s > 0.25 ? 0.09 : hsl.l > 0.7 ? 0.04 : 0.015;
      }
      if ('sheen' in m) {
        m.sheen = 0.0;
      }
      if ('clearcoat' in m) {
        m.clearcoat = 1.0;
        m.clearcoatRoughness = 0.02;
      }
      m.metalness = isVivid ? 0.16 : isDark ? 0.34 : 0.44;
      m.roughness = isDark ? 0.11 : 0.13;
      if ('envMapIntensity' in m) {
        m.envMapIntensity = 2.45;
      }
    }
    m.needsUpdate = true;
  }
}

// ----------------------------------------------------------------------------
// Internal Helper: Snap / Assign Road Lane for Traffic Vehicles
// ----------------------------------------------------------------------------
function nearestRoadCoord(val) {
  let best = ROAD_COORDS[0];
  let bestD = Math.abs(val - best);
  for (let i = 1; i < ROAD_COORDS.length; i++) {
    const d = Math.abs(val - ROAD_COORDS[i]);
    if (d < bestD) {
      bestD = d;
      best = ROAD_COORDS[i];
    }
  }
  return best;
}

function getYawForAxisDir(axis, dir) {
  if (axis === 'x') return dir > 0 ? -Math.PI / 2 : Math.PI / 2;
  return dir > 0 ? Math.PI : 0;
}

function inferTrafficLaneState(x, z, yaw, opts = {}) {
  let axis = opts.axis;
  let dir = opts.dir;

  if (!axis) {
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (Math.abs(fx) > Math.abs(fz)) {
      axis = 'x';
      dir = fx >= 0 ? 1 : -1;
    } else {
      axis = 'z';
      dir = fz >= 0 ? 1 : -1;
    }
  }
  if (!dir) dir = 1;

  const roadCoord =
    opts.roadCoord !== undefined
      ? opts.roadCoord
      : axis === 'x'
        ? nearestRoadCoord(z)
        : nearestRoadCoord(x);

  return { axis, dir, roadCoord };
}

function pickTrafficAutomotiveColor(spec, explicitColor) {
  if (explicitColor !== undefined && explicitColor !== null) {
    // Ensure street Ferraris stay in authentic Italian exotic colors rather than muddy browns
    if (spec.kind === 'ferrari') {
      const c = new THREE.Color(explicitColor);
      const hsl = { h: 0, s: 0, l: 0 };
      c.getHSL(hsl);
      if (hsl.s < 0.25 && hsl.l > 0.12 && hsl.l < 0.78) {
        const pal = TRAFFIC_PALETTES.ferrari;
        return pal[Math.floor(Math.random() * pal.length)];
      }
    }
    return explicitColor;
  }
  const pal =
    spec.kind === 'ferrari'
      ? TRAFFIC_PALETTES.ferrari
      : spec.id === 'comet'
        ? TRAFFIC_PALETTES.comet
        : spec.id === 'tuner'
          ? TRAFFIC_PALETTES.tuner
          : spec.kind === 'suv'
            ? TRAFFIC_PALETTES.suv
            : TRAFFIC_PALETTES.sedan;
  return pal[Math.floor(Math.random() * pal.length)];
}

// ============================================================================
// EXPORT 3: spawnVehicle(ctx, specId, x, z, yaw = 0, opts = {})
// ============================================================================
export function spawnVehicle(ctx, specId, x, z, yaw = 0, opts = {}) {
  const spec =
    typeof specId === 'object' && specId !== null
      ? specId
      : CAR_SPECS[specId] || FALLBACK_SPECS[specId] || CAR_SPECS.turismo;

  const isPolice = !!(opts.isPolice || opts.isSwat || opts.isInterceptor || spec.id === 'police' || spec.id === 'cruiser' || spec.id === 'interceptor' || spec.id === 'swat');
  const isArmoredVan = !!(opts.isArmoredVan || spec.id === 'armored');
  const isTraffic = !!(opts.isTraffic || (isArmoredVan && opts.isTraffic !== false));

  let resolvedColor = opts.customColor ?? null;
  if (isTraffic && !isPolice && !isArmoredVan) {
    resolvedColor = pickTrafficAutomotiveColor(spec, opts.customColor);
  } else if (!resolvedColor && spec.id === 'turismo') {
    resolvedColor = 0xd9141e; // Vibrant Rosso Corsa for player / hero Turismo R!
  }

  const vis = createCarVisual(spec, ctx?.assets, {
    isPolice: !!(opts.isPolice || spec.id === 'police' || spec.id === 'cruiser'),
    isSwat: !!(opts.isSwat || spec.id === 'swat'),
    isInterceptor: !!(opts.isInterceptor || spec.id === 'interceptor'),
    isArmoredVan,
    isTraffic,
    customColor: resolvedColor
  });

  const lane = inferTrafficLaneState(x, z, yaw, opts);
  const finalYaw = opts.snapYaw && isTraffic ? getYawForAxisDir(lane.axis, lane.dir) : yaw;

  vis.root.position.set(x, opts.y ?? 0, z);
  vis.root.rotation.set(0, finalYaw, 0);

  if (ctx?.scene) {
    ctx.scene.add(vis.root);
  }

  const maxHp = opts.maxHp ?? spec.hp ?? 140;
  const baseTrafficSpd = isArmoredVan ? 14.5 : 15.5 + Math.random() * 5.5;

  const vehicle = {
    uid: _nextVehicleUid++,
    spec,
    vis,
    x,
    y: opts.y ?? 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: finalYaw,
    yawVel: 0,
    steer: 0,
    gear: 'N',
    rpm: 0.18,
    hp: opts.hp ?? maxHp,
    maxHp,
    halfW: vis.halfW ?? 1.06,
    halfL: vis.halfL ?? 2.38,
    w: (vis.halfW ?? 1.06) * 2,
    l: (vis.halfL ?? 2.38) * 2,
    radius: vis.radius ?? 1.38,
    tires: vis.tires,
    punctureRollOffset: 0,
    puncturePitchOffset: 0,
    punctureSinkY: 0,
    burstTireCount: 0,
    rimSparkTimer: 0,
    nitro: 1.0,
    onGround: true,
    pitchVis: 0,
    rollVis: 0,
    isTraffic,
    isPolice: !!(opts.isPolice || opts.isSwat || opts.isInterceptor),
    isSwat: !!opts.isSwat,
    isArmoredVan,
    vanRobbed: false,
    wrecked: false,
    axis: lane.axis,
    dir: lane.dir,
    roadCoord: lane.roadCoord,
    trafficSpd: opts.trafficSpd ?? baseTrafficSpd,
    curTrafficSpd: isTraffic ? (opts.trafficSpd ?? baseTrafficSpd) * 0.7 : 0,
    stunTimer: 0,
    smokeTimer: 0,
    skidTimer: 0,
    knockCooldown: 0
  };

  vis._boundCtx = ctx || null;
  vis._boundCar = vehicle;
  vehicle.getTireWorldPos = (idx, outVec) => getVehicleTireWorldPos(vehicle, idx, outVec);
  vehicle.punctureTire = (tireIdx, hitPos) => punctureVehicleTire(ctx, vehicle, tireIdx, hitPos);
  vehicle.repairTires = () => repairVehicleTires(vehicle);

  if (ctx?.vehicles && !opts.skipVehiclesArray) {
    ctx.vehicles.push(vehicle);
  }

  return vehicle;
}

// ----------------------------------------------------------------------------
// Gruppe Sechs Armored Van Cash Spill
// ----------------------------------------------------------------------------
export function spillArmoredVanCash(ctx, vehicle, byPlayer = false) {
  if (!vehicle || vehicle.vanRobbed) return;
  vehicle.vanRobbed = true;

  // Swing rear armored doors open visibly
  if (vehicle.vis?.vanDoorL) vehicle.vis.vanDoorL.rotation.y = -1.95;
  if (vehicle.vis?.vanDoorR) vehicle.vis.vanDoorR.rotation.y = 1.95;

  if (typeof ctx?.callbacks?.spillArmoredVanCash === 'function') {
    ctx.callbacks.spillArmoredVanCash(vehicle);
  } else if (ctx?.scene && Array.isArray(ctx.cashDrops)) {
    const mats = getSharedMaterials();
    const rearDirX = Math.sin(vehicle.yaw);
    const rearDirZ = Math.cos(vehicle.yaw);
    const rightX = Math.cos(vehicle.yaw);
    const rightZ = -Math.sin(vehicle.yaw);
    const baseDist = (vehicle.vis?.halfL ?? 2.7) + 0.85;

    for (let i = 0; i < 6; i++) {
      const spreadSide = (i - 2.5) * 0.58 + (Math.random() - 0.5) * 0.35;
      const spreadBack = baseDist + i * 0.42 + Math.random() * 0.45;
      const bx = vehicle.x + rearDirX * spreadBack + rightX * spreadSide;
      const bz = vehicle.z + rearDirZ * spreadBack + rightZ * spreadSide;

      const bagGroup = new THREE.Group();
      const brick = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.30), mats.cashBundle);
      brick.castShadow = true;
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.255, 0.315), mats.cashStrap);
      bagGroup.add(brick, strap);
      bagGroup.position.set(bx, 0.16, bz);
      bagGroup.rotation.y = Math.random() * Math.PI * 2;
      ctx.scene.add(bagGroup);

      ctx.cashDrops.push({
        mesh: bagGroup,
        x: bx,
        y: 0.16,
        z: bz,
        val: 4200 + Math.floor(Math.random() * 2400)
      });
    }

    ctx.callbacks?.spawnParticles?.(
      vehicle.x + rearDirX * baseDist,
      1.1,
      vehicle.z + rearDirZ * baseDist,
      0x22c55e,
      22,
      7.5
    );
    ctx.callbacks?.addToast?.('現金輸送車の後部扉を破壊！散乱した現金バッグを回収しろ！', 'loot');
  }

  if (byPlayer) {
    ctx.callbacks?.triggerWanted?.(2);
  }
}

// ============================================================================
// EXPORT 4: damageVehicle(ctx, vehicle, dmg, byPlayer = false)
// ============================================================================
export function damageVehicle(ctx, vehicle, dmg, byPlayer = false) {
  if (!vehicle || vehicle.wrecked || !(dmg > 0)) return;

  if (!vehicle.maxHp || !Number.isFinite(vehicle.maxHp)) {
    vehicle.maxHp = vehicle.spec?.hp || 150;
  }
  if (typeof vehicle.hp !== 'number' || !Number.isFinite(vehicle.hp)) {
    vehicle.hp = vehicle.maxHp;
  }

  vehicle.hp = Math.max(0, vehicle.hp - dmg);

  // Metallic impact sparks
  ctx?.callbacks?.spawnParticles?.(
    vehicle.x + (Math.random() - 0.5) * 0.9,
    (vehicle.y || 0) + 0.72,
    vehicle.z + (Math.random() - 0.5) * 0.9,
    0xfbbf24,
    Math.min(16, Math.max(4, Math.round(dmg * 0.35))),
    6.8
  );

  // Gruppe Sechs Armored Van loot drop at < 50% HP
  if (vehicle.isArmoredVan && !vehicle.vanRobbed && vehicle.hp < vehicle.maxHp * 0.5) {
    spillArmoredVanCash(ctx, vehicle, byPlayer);
  }

  // Dark hood smoke burst when < 45% HP
  if (vehicle.hp > 0 && vehicle.hp < vehicle.maxHp * 0.45) {
    const sx = vehicle.vis?.smokeAnchor
      ? vehicle.vis.smokeAnchor.getWorldPosition(_v1).x
      : vehicle.x;
    const sy = vehicle.vis?.smokeAnchor ? _v1.y : (vehicle.y || 0) + 0.85;
    const sz = vehicle.vis?.smokeAnchor ? _v1.z : vehicle.z;
    ctx?.callbacks?.spawnParticles?.(sx, sy, sz, 0x27272a, 6, 2.4);
  }

  // Fiery explosion at 0 HP
  if (vehicle.hp <= 0) {
    vehicle.hp = 0;
    vehicle.wrecked = true;
    vehicle.vy = Math.max(vehicle.vy || 0, 5.8);
    vehicle.onGround = false;
    vehicle.pitchVis = (Math.random() - 0.5) * 0.16;
    vehicle.rollVis = (Math.random() - 0.5) * 0.20;

    // Char & scorch bodywork, disable active lights/flames
    if (vehicle.vis) {
      for (const m of vehicle.vis.bodyMats || []) {
        if (!m) continue;
        m.color.setHex(0x18181b);
        if (m.emissive) m.emissiveIntensity = 0;
        m.roughness = 0.92;
        m.metalness = 0.18;
        if ('clearcoat' in m) m.clearcoat = 0;
        m.needsUpdate = true;
      }
      if (vehicle.vis.brakeMat) {
        vehicle.vis.brakeMat.emissiveIntensity = 0;
      }
      if (vehicle.vis.flameL) vehicle.vis.flameL.visible = false;
      if (vehicle.vis.flameR) vehicle.vis.flameR.visible = false;
      if (vehicle.vis.lightL) vehicle.vis.lightL.visible = false;
      if (vehicle.vis.lightR) vehicle.vis.lightR.visible = false;
      if (vehicle.vis.beamPool) vehicle.vis.beamPool.visible = false;
      if (vehicle.vis.headlightCones) vehicle.vis.headlightCones.visible = false;
    }

    ctx?.callbacks?.triggerExplosion?.(
      vehicle.x,
      (vehicle.y || 0) + 0.65,
      vehicle.z,
      9.2,
      180,
      byPlayer
    );

    if (byPlayer && vehicle.isPolice) {
      ctx?.callbacks?.triggerWanted?.(2);
    }

    // If player was inside the exploding vehicle, eject & damage
    const P = ctx?.player;
    const pCar = getPlayerVehicle(P);
    if (P && pCar === vehicle) {
      const sideX = Math.cos(vehicle.yaw);
      const sideZ = -Math.sin(vehicle.yaw);
      if (typeof P.inCar === 'boolean') P.inCar = false;
      else P.inCar = null;
      if ('car' in P) P.car = null;
      if ('vehicle' in P) P.vehicle = null;
      P.x = vehicle.x + sideX * 2.5;
      P.z = vehicle.z + sideZ * 2.5;
      P.y = 0;
      if (P.rig?.root) P.rig.root.visible = true;
      ctx?.callbacks?.damagePlayer?.(65, '車両爆発');
      ctx?.callbacks?.triggerPlayerKnockdown?.(sideX * 7.5, sideZ * 7.5, 9.0);
    }
  }
}

// ----------------------------------------------------------------------------
// Internal Helpers: Player Vehicle Lookup, Hydrant Water Geysers, Prop Smashing
// ----------------------------------------------------------------------------
function getPlayerVehicle(P) {
  if (!P || !P.inCar) return null;
  if (typeof P.inCar === 'object' && P.inCar.vis) return P.inCar;
  return P.car || P.vehicle || null;
}

let _playerHeadlightSpot = null;
let _playerHeadlightTarget = null;

function syncVehicleNightBeams(vis, timePreset, isPlayer = false, wrecked = false) {
  if (!vis) return;
  const isNight = timePreset === 'night';
  const isDusk = timePreset === 'dusk';
  const active = (isNight || isDusk) && !wrecked;

  if (vis.beamPool) {
    vis.beamPool.visible = active;
    if (active && vis.beamPool.material) {
      vis.beamPool.material.opacity = isPlayer
        ? isNight ? 0.22 : 0.12
        : isNight ? 0.15 : 0.08;
    }
  }
  if (vis.headlightCones) {
    vis.headlightCones.visible = active;
  }
}

function syncPlayerNightHeadlight(ctx, car) {
  const mats = getSharedMaterials();
  const timePreset = ctx?.timePreset || 'golden';
  const isNight = timePreset === 'night';
  const isDusk = timePreset === 'dusk';
  const isDark = isNight || isDusk;

  mats.headlightConeXenon.opacity = isNight ? 0.09 : isDusk ? 0.042 : 0.0;
  mats.headlightConeHalogen.opacity = isNight ? 0.085 : isDusk ? 0.04 : 0.0;

  if (car?.vis) {
    syncVehicleNightBeams(car.vis, timePreset, true, !!car.wrecked);
  }
  if (!ctx?.scene) return;

  if (!isDark || !car || car.wrecked) {
    if (_playerHeadlightSpot) _playerHeadlightSpot.visible = false;
    return;
  }

  if (!_playerHeadlightSpot) {
    _playerHeadlightSpot = new THREE.SpotLight(0xe0f2fe, 16, 46, 0.60, 0.95, 1.75);
    _playerHeadlightSpot.castShadow = false;
    _playerHeadlightTarget = new THREE.Object3D();
    ctx.scene.add(_playerHeadlightSpot, _playerHeadlightTarget);
    _playerHeadlightSpot.target = _playerHeadlightTarget;
  }

  const fx = -Math.sin(car.yaw);
  const fz = -Math.cos(car.yaw);
  const frontDist = (car.vis?.halfL ?? 2.25) - 0.1;
  _playerHeadlightSpot.visible = true;
  _playerHeadlightSpot.intensity = isNight ? 18 : 9;
  _playerHeadlightSpot.position.set(
    car.x + fx * frontDist,
    (car.y || 0) + 0.66,
    car.z + fz * frontDist
  );
  _playerHeadlightTarget.position.set(
    car.x + fx * 24,
    0.05,
    car.z + fz * 24
  );
}

function spawnHydrantGeyser(ctx, x, z) {
  if (!ctx?.scene) return;
  const mats = getSharedMaterials();
  const group = new THREE.Group();
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.10, 6.2, 10, 1, true), mats.waterJet);
  column.position.y = 3.1;
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.5, 10, 1, true), mats.waterJet);
  crown.position.y = 5.8;
  crown.rotation.x = Math.PI;
  group.add(column, crown);
  group.position.set(x, 0, z);
  ctx.scene.add(group);

  _activeHydrantGeysers.push({
    mesh: group,
    x,
    z,
    age: 0,
    duration: 6.5,
    sprayAcc: 0
  });
}

function updateHydrantGeysers(ctx, dt) {
  for (let i = _activeHydrantGeysers.length - 1; i >= 0; i--) {
    const g = _activeHydrantGeysers[i];
    g.age += dt;
    if (g.age >= g.duration) {
      if (g.mesh.parent) g.mesh.parent.remove(g.mesh);
      _activeHydrantGeysers.splice(i, 1);
      continue;
    }
    const fade = g.age < 0.35 ? g.age / 0.35 : Math.max(0, 1 - (g.age - 4.8) / 1.7);
    const pulse = 0.88 + 0.22 * Math.sin(g.age * 22);
    g.mesh.scale.set(pulse, Math.max(0.05, fade * pulse), pulse);
    g.mesh.rotation.y += dt * 5.5;

    g.sprayAcc += dt;
    if (g.sprayAcc > 0.085) {
      g.sprayAcc = 0;
      ctx?.callbacks?.spawnParticles?.(g.x, 4.4 * fade + 0.6, g.z, 0xbae6fd, 5, 5.2);
    }
  }
}

function emitVehicleDamageSmoke(ctx, v, dt) {
  if (!v || v.hp >= v.maxHp * 0.45) return;
  v.smokeTimer = (v.smokeTimer || 0) + dt;
  const interval = v.wrecked ? 0.14 : v.hp < v.maxHp * 0.22 ? 0.08 : 0.15;
  if (v.smokeTimer >= interval) {
    v.smokeTimer = 0;
    let sx = v.x;
    let sy = (v.y || 0) + 0.8;
    let sz = v.z;
    if (v.vis?.smokeAnchor) {
      v.vis.smokeAnchor.getWorldPosition(_v1);
      sx = _v1.x;
      sy = _v1.y;
      sz = _v1.z;
    }
    const col = v.hp < v.maxHp * 0.20 && !v.wrecked && Math.random() < 0.4 ? 0xf97316 : 0x27272a;
    ctx?.callbacks?.spawnParticles?.(sx, sy, sz, col, 2, 1.9);
  }
}

function handleVehiclePropAndPumpHits(ctx, car, speed, isPlayer) {
  const props = ctx?.props;
  const rSumBase = (car.vis?.radius ?? 1.38) + 0.48;
  if (Array.isArray(props) && speed > 2.2) {
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      if (!p || p.hit) continue;
      const dx = p.x - car.x;
      const dz = p.z - car.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < rSumBase * rSumBase) {
        const d = Math.max(0.1, Math.sqrt(d2));
        const nx = dx / d;
        const nz = dz / d;
        const ox = p.x;
        const oz = p.z;

        p.hit = true;
        p.vx = car.vx * 1.15 + nx * 4.8;
        p.vy = 3.6 + Math.min(6.5, speed * 0.20);
        p.vz = car.vz * 1.15 + nz * 4.8;
        p.rotX = (Math.random() - 0.5) * 7.5;
        p.rotZ = (Math.random() - 0.5) * 7.5;

        const kind = (p.kind || '').toLowerCase();
        if (kind.includes('hydrant')) {
          spawnHydrantGeyser(ctx, ox, oz);
          ctx?.callbacks?.spawnParticles?.(ox, 0.8, oz, 0x7dd3fc, 18, 7.5);
        } else if (kind.includes('lamp') || kind.includes('light') || kind.includes('pole') || kind.includes('signal')) {
          ctx?.callbacks?.spawnParticles?.(ox, 1.1, oz, 0xfef08a, 16, 8.2);
          ctx?.callbacks?.spawnParticles?.(ox, 1.1, oz, 0x38bdf8, 8, 6.0);
        } else {
          ctx?.callbacks?.spawnParticles?.(ox, 0.65, oz, 0x94a3b8, 8, 5.0);
        }

        car.vx *= 0.965;
        car.vz *= 0.965;
        if (isPlayer) {
          ctx.screenShake = Math.max(ctx.screenShake || 0, 0.10);
        }
      }
    }
  }

  // Explosive RON Fuel Pumps
  const pumps = ctx?.fuelPumps;
  if (Array.isArray(pumps) && speed > 7.0) {
    const pr = (car.vis?.radius ?? 1.38) + 0.85;
    for (let i = 0; i < pumps.length; i++) {
      const fp = pumps[i];
      if (!fp || fp.exploded) continue;
      const dx = fp.x - car.x;
      const dz = fp.z - car.z;
      if (dx * dx + dz * dz < pr * pr) {
        if (typeof ctx?.callbacks?.detonateFuelPump === 'function') {
          ctx.callbacks.detonateFuelPump(fp);
        } else {
          fp.exploded = true;
          ctx?.callbacks?.triggerExplosion?.(fp.x, 1.0, fp.z, 11.0, 210, isPlayer);
        }
      }
    }
  }
}

function handleVehicleVsVehicleCollisions(ctx, car, isPlayer) {
  const candidates = [];
  if (Array.isArray(ctx?.vehicles)) {
    for (let i = 0; i < ctx.vehicles.length; i++) candidates.push(ctx.vehicles[i]);
  }
  if (Array.isArray(ctx?.policeCars)) {
    for (let i = 0; i < ctx.policeCars.length; i++) {
      const pc = ctx.policeCars[i];
      const pv = pc?.vis ? pc : pc?.car;
      if (pv && !candidates.includes(pv)) candidates.push(pv);
    }
  }

  const rA = car.vis?.radius ?? 1.38;
  const mA = car.spec?.mass ?? 1.2;

  for (let i = 0; i < candidates.length; i++) {
    const other = candidates[i];
    if (!other || other === car) continue;
    if (Math.abs((other.y || 0) - (car.y || 0)) > 1.9) continue;

    const rB = other.vis?.radius ?? 1.38;
    const minDist = (rA + rB) * 0.88;
    const dx = other.x - car.x;
    const dz = other.z - car.z;
    const d2 = dx * dx + dz * dz;

    if (d2 < minDist * minDist) {
      const d = Math.max(0.05, Math.sqrt(d2));
      const nx = dx / d;
      const nz = dz / d;
      const overlap = minDist - d;

      const mB = other.spec?.mass ?? 1.2;
      const invSum = 1 / (mA + mB);
      const shareA = mB * invSum;
      const shareB = mA * invSum;

      car.x -= nx * overlap * shareA;
      car.z -= nz * overlap * shareA;
      other.x += nx * overlap * shareB;
      other.z += nz * overlap * shareB;
      if (other.vis?.root) {
        other.vis.root.position.x = other.x;
        other.vis.root.position.z = other.z;
      }

      const rvx = (other.vx || 0) - car.vx;
      const rvz = (other.vz || 0) - car.vz;
      const relNormal = rvx * nx + rvz * nz;

      if (relNormal < 0) {
        const restitution = 0.36;
        const j = (-(1 + restitution) * relNormal) * invSum;
        car.vx -= j * mB * nx;
        car.vz -= j * mB * nz;
        other.vx = (other.vx || 0) + j * mA * nx;
        other.vz = (other.vz || 0) + j * mA * nz;
        other.stunTimer = Math.max(other.stunTimer || 0, 1.4);

        const impactSpd = -relNormal;
        if (impactSpd > 5.5) {
          const mx = (car.x + other.x) * 0.5;
          const mz = (car.z + other.z) * 0.5;
          ctx?.callbacks?.spawnParticles?.(mx, 0.7, mz, 0xfde047, 10, 6.5);

          if (isPlayer) {
            ctx.screenShake = Math.max(ctx.screenShake || 0, Math.min(0.55, impactSpd * 0.022));
            damageVehicle(ctx, car, (impactSpd - 5.0) * 0.65 * (mB / mA), false);
            damageVehicle(ctx, other, (impactSpd - 4.5) * 1.15 * (mA / mB), true);
          }
        }
      }
    }
  }
}

function handleVehicleVsPedsAndEnemies(ctx, car, speed, byPlayer) {
  if (speed < 4.5) return;
  const rHit = (car.vis?.radius ?? 1.38) + 0.46;
  const rHit2 = rHit * rHit;

  const peds = ctx?.peds;
  if (Array.isArray(peds)) {
    for (let i = 0; i < peds.length; i++) {
      const ped = peds[i];
      if (!ped || ped.dead || ped.ragdoll || (ped.ragdollTimer && ped.ragdollTimer > 0)) continue;
      const dx = ped.x - car.x;
      const dz = ped.z - car.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < rHit2) {
        const d = Math.max(0.1, Math.sqrt(d2));
        const nx = dx / d;
        const nz = dz / d;
        ped.vx = car.vx * 1.15 + nx * 3.8;
        ped.vy = Math.min(8.5, 3.8 + speed * 0.18);
        ped.vz = car.vz * 1.15 + nz * 3.8;
        ped.ragdoll = true;
        ped.ragdollTimer = 2.4;
        ped.state = 'ragdoll';
        if (speed > 13.5 && 'hp' in ped) {
          ped.hp = Math.max(0, ped.hp - speed * 4.5);
        }
        ctx?.callbacks?.spawnParticles?.(ped.x, 0.95, ped.z, 0xef4444, 10, 5.2);
        if (byPlayer && speed > 8.0) {
          const now = performance.now() * 0.001;
          if (!car._lastPedWantedAt || now - car._lastPedWantedAt > 3.5) {
            car._lastPedWantedAt = now;
            ctx?.callbacks?.triggerWanted?.(1);
          }
        }
      }
    }
  }

  const enemies = ctx?.enemiesFoot;
  if (Array.isArray(enemies)) {
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e || e.dead) continue;
      const dx = e.x - car.x;
      const dz = e.z - car.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < rHit2 && (!e._carHitCd || e._carHitCd <= 0)) {
        const d = Math.max(0.1, Math.sqrt(d2));
        const nx = dx / d;
        const nz = dz / d;
        e._carHitCd = 0.65;
        e.vx = car.vx * 1.12 + nx * 3.5;
        e.vy = Math.min(7.5, 3.2 + speed * 0.15);
        e.vz = car.vz * 1.12 + nz * 3.5;
        e.ragdoll = true;
        e.ragdollTimer = 1.6;
        if ('hp' in e) {
          e.hp -= speed * 4.2;
          if (e.hp <= 0) {
            e.hp = 0;
            e.dead = true;
          }
        }
        ctx?.callbacks?.spawnParticles?.(e.x, 0.95, e.z, 0xef4444, 12, 5.8);
        if (byPlayer) ctx?.callbacks?.triggerHitmarker?.(e.dead);
      }
    }
  }
}

// ----------------------------------------------------------------------------
// Internal Helpers: Rim Sparks & Exact On-Foot Player vs Vehicle OBB Resolution
// ----------------------------------------------------------------------------
function emitBurstTireRimFX(ctx, car, spd, step) {
  if (!car || car.wrecked || spd <= 4.0 || car.onGround === false) return;
  const tires = ensureVehicleTires(car);
  let hasBurst = false;
  for (let i = 0; i < 4; i++) {
    if (tires[i]?.burst) {
      hasBurst = true;
      break;
    }
  }
  if (!hasBurst) return;

  car.rimSparkTimer = (car.rimSparkTimer || 0) + step;
  if (car.rimSparkTimer < 0.044) return;
  car.rimSparkTimer = 0;

  for (let i = 0; i < 4; i++) {
    const t = tires[i];
    if (!t || !t.burst) continue;
    getVehicleTireWorldPos(car, i, _v2);
    const sparkCol = (i + Math.floor(performance.now() * 0.03)) % 2 === 0 ? 0xf97316 : 0xfbbf24;
    ctx?.callbacks?.spawnParticles?.(_v2.x, (car.y || 0) + 0.06, _v2.z, sparkCol, 2, 4.8, 0.09, 0.25);
    ctx?.callbacks?.spawnSkidMark?.(_v2.x, _v2.z, car.yaw || 0);
  }
}

function resolvePlayerVsVehicleOBB(ctx, P, v, spd, allowKnockdown = true) {
  if (!P || P.inCar || P.dead || !v) return;
  const py = P.y || 0;
  const vy = v.y || 0;
  if (Math.abs(py - vy) > 1.85) return;

  const halfW = v.halfW || v.vis?.halfW || 1.06;
  const halfL = v.halfL || v.vis?.halfL || 2.38;
  const pRad = 0.42;

  const dx = P.x - v.x;
  const dz = P.z - v.z;
  const maxBound = halfL + pRad + 0.6;
  if (dx * dx + dz * dz > maxBound * maxBound) return;

  const yaw = v.yaw || 0;
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  const fwdX = -Math.sin(yaw);
  const fwdZ = -Math.cos(yaw);

  const localX = dx * rightX + dz * rightZ;
  const localZ = dx * fwdX + dz * fwdZ;

  const clX = THREE.MathUtils.clamp(localX, -halfW, halfW);
  const clZ = THREE.MathUtils.clamp(localZ, -halfL, halfL);
  const remX = localX - clX;
  const remZ = localZ - clZ;
  const d2 = remX * remX + remZ * remZ;

  if (d2 >= pRad * pRad) return;

  // High-speed impact -> Ragdoll Knockdown + Damage!
  if (allowKnockdown && (v.knockCooldown || 0) <= 0 && spd > 5.0) {
    const relVx = (v.vx || 0) - (P.vx || 0);
    const relVz = (v.vz || 0) - (P.vz || 0);
    const relSpd = Math.hypot(relVx, relVz);
    if (relSpd > 4.6) {
      v.knockCooldown = 1.25;
      const hitSpd = Math.max(spd, relSpd);
      ctx?.callbacks?.triggerPlayerKnockdown?.(v.vx || 0, v.vz || 0, hitSpd);
      ctx?.callbacks?.damagePlayer?.(Math.round(Math.min(42, 10 + hitSpd * 1.15)));
      if (v.isTraffic) {
        v.curTrafficSpd = (v.curTrafficSpd || 0) * 0.35;
        v.vx *= 0.35;
        v.vz *= 0.35;
        v.stunTimer = Math.max(v.stunTimer || 0, 1.15);
      }
    }
  }

  // Exact OBB push-out so player and vehicle chassis NEVER overlap!
  let pushLocalX = 0;
  let pushLocalZ = 0;
  if (d2 > 1e-6) {
    const d = Math.sqrt(d2);
    const pen = pRad - d + 0.004;
    pushLocalX = (remX / d) * pen;
    pushLocalZ = (remZ / d) * pen;
  } else {
    const penSide = halfW + pRad - Math.abs(localX);
    const penEnd = halfL + pRad - Math.abs(localZ);
    if (penSide <= penEnd) {
      pushLocalX = (localX >= 0 ? 1 : -1) * (penSide + 0.01);
    } else {
      pushLocalZ = (localZ >= 0 ? 1 : -1) * (penEnd + 0.01);
    }
  }

  const worldPushX = pushLocalX * rightX + pushLocalZ * fwdX;
  const worldPushZ = pushLocalX * rightZ + pushLocalZ * fwdZ;
  P.x += worldPushX;
  P.z += worldPushZ;

  const pLen = Math.hypot(worldPushX, worldPushZ);
  if (pLen > 1e-5) {
    const pnx = worldPushX / pLen;
    const pnz = worldPushZ / pLen;
    const vn = (P.vx || 0) * pnx + (P.vz || 0) * pnz;
    if (vn < 0) {
      P.vx -= pnx * vn;
      P.vz -= pnz * vn;
    }
  }

  const pRoot = ctx?.playerRig?.root || ctx?.playerMesh?.root || ctx?.playerMesh;
  if (pRoot && pRoot.position && !P.inCar) {
    pRoot.position.x = P.x;
    pRoot.position.z = P.z;
  }
}

// ============================================================================
// EXPORT 5: updatePlayerDriving(ctx, dt, input)
// ============================================================================
export function updatePlayerDriving(ctx, dt, input = {}) {
  const step = Math.min(Math.max(dt || 0.016, 0.0005), 0.05);
  updateHydrantGeysers(ctx, step);

  const P = ctx?.player;
  const car = getPlayerVehicle(P);
  if (!car || car.wrecked) {
    syncPlayerNightHeadlight(ctx, null);
    return {
      spdKmh: 0,
      gear: 'N',
      rpm: 0.18,
      squealAmt: 0,
      nitroActive: false,
      showBrakeCue: false,
      gearShifted: false
    };
  }

  const spec = car.spec || CAR_SPECS.turismo;
  const tires = ensureVehicleTires(car);
  if (car._hadBurstTire && car.hp >= (car.maxHp || spec.hp || 140) - 0.5) {
    repairVehicleTires(car);
  }

  const flBurst = tires[0]?.burst ? 1 : 0;
  const frBurst = tires[1]?.burst ? 1 : 0;
  const rlBurst = tires[2]?.burst ? 1 : 0;
  const rrBurst = tires[3]?.burst ? 1 : 0;
  const frontBurstCount = flBurst + frBurst;
  const rearBurstCount = rlBurst + rrBurst;
  const totalBurst = frontBurstCount + rearBurstCount;

  const puncSpdMult = [1.0, 0.82, 0.65, 0.52, 0.42][totalBurst] ?? 1.0;
  const puncAccelMult = [1.0, 0.80, 0.62, 0.48, 0.36][totalBurst] ?? 1.0;
  // Asymmetric front pull: FL burst (+1) pulls left (+yaw), FR burst (-1) pulls right (-yaw)
  const frontPullSign = flBurst - frBurst;
  const rearPullSign = rlBurst - rrBurst;

  const throttleIn = input.throttle ? 1 : 0;
  const brakeIn = input.brake ? 1 : 0;
  const steerIn = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  const handbrake = !!input.handbrake;
  const nitroReq = !!input.nitro;

  // Forward (-Z at yaw=0) & Right (+X at yaw=0) unit vectors
  let fwdX = -Math.sin(car.yaw);
  let fwdZ = -Math.cos(car.yaw);
  let rightX = Math.cos(car.yaw);
  let rightZ = -Math.sin(car.yaw);

  let fwdSpd = car.vx * fwdX + car.vz * fwdZ;
  let latSpd = car.vx * rightX + car.vz * rightZ;
  const prevFwdSpd = fwdSpd;

  // 1. Nitro Boost Tank Management
  let nitroActive = false;
  if (nitroReq && throttleIn > 0 && fwdSpd > 2.0 && car.nitro > 0.02 && car.onGround) {
    nitroActive = true;
    car.nitro = Math.max(0, car.nitro - 0.28 * step);
  } else if (!nitroReq) {
    car.nitro = Math.min(1.0, car.nitro + 0.11 * step);
  }

  // 2. Longitudinal Throttle, Hydraulic Trail-Braking & Reverse Logic (scaled by burst-tire drag)
  const maxSpd = spec.maxSpd * puncSpdMult * (nitroActive ? 1.24 : 1.0);
  const maxRevSpd = spec.maxSpd * 0.34 * puncSpdMult;
  let isHydraulicBraking = false;
  let longAccel = 0;

  if (car.onGround) {
    if (throttleIn > 0) {
      if (fwdSpd < -1.2) {
        isHydraulicBraking = true;
        longAccel = spec.brakeDecel * 1.1;
      } else {
        const spdRatio = Math.max(0, fwdSpd) / Math.max(1, maxSpd);
        const torqueCurve = Math.max(0.18, 1.0 - Math.pow(spdRatio, 1.65) * 0.84);
        longAccel = spec.accel * puncAccelMult * torqueCurve * (nitroActive ? 1.56 : 1.0);
      }
    } else if (brakeIn > 0) {
      if (fwdSpd > 1.15) {
        isHydraulicBraking = true;
        longAccel = -spec.brakeDecel * (1.0 - frontBurstCount * 0.14);
      } else {
        // Reverse engagement once slowed down
        const revRatio = Math.abs(Math.min(0, fwdSpd)) / Math.max(1, maxRevSpd);
        longAccel = -spec.accel * puncAccelMult * 0.56 * Math.max(0.15, 1.0 - revRatio);
      }
    }

    if (handbrake) {
      longAccel -= Math.sign(fwdSpd) * Math.min(Math.abs(fwdSpd) * 6.0, 18.0);
    }

    // Aerodynamic drag & rolling resistance (+ bare rim scraping drag when punctured)
    const rimDrag = totalBurst > 0 ? fwdSpd * totalBurst * 0.32 : 0;
    const drag = fwdSpd * Math.abs(fwdSpd) * 0.0042 + fwdSpd * (throttleIn > 0 ? 0.12 : 0.62) + rimDrag;
    fwdSpd += (longAccel - drag) * step;
    fwdSpd = THREE.MathUtils.clamp(fwdSpd, -maxRevSpd, maxSpd * 1.06);
  } else {
    fwdSpd *= 1 - 0.08 * step;
  }

  // 3. Authentic Brake Weight-Transfer, High-Speed Understeer, Drift & Punctured-Tire Dynamics
  const absSpd = Math.abs(fwdSpd);
  const brakeLoadTransfer = isHydraulicBraking && fwdSpd > 3.5 ? 1.0 : 0.0;
  const nowMs = performance.now();

  // Smooth steering wheel response + asymmetric front flat-tire pull!
  const maxSteerVis = 0.54;
  const steerSpeedFactor = THREE.MathUtils.clamp(1.0 - (absSpd / 85) * 0.32, 0.62, 1.0);
  const pullBiasVis =
    frontPullSign * THREE.MathUtils.clamp(absSpd / 18.0, 0, 1) * (isHydraulicBraking ? 0.16 : 0.10);
  const steerTarget = steerIn * maxSteerVis * steerSpeedFactor + pullBiasVis;
  car.steer += (steerTarget - car.steer) * Math.min(1, step * 11.5);
  const normSteer = THREE.MathUtils.clamp(car.steer / maxSteerVis, -1.2, 1.2);

  // High-speed understeer above 26 m/s + front-puncture understeer loss!
  const over26 = THREE.MathUtils.clamp((fwdSpd - 26.0) / 28.0, 0, 1);
  const highSpdLoss =
    over26 * (spec.highSpdUndersteer ?? 0.60) * (1.0 - brakeLoadTransfer * 0.88) +
    frontBurstCount * 0.22;
  const brakeBiteBoost =
    brakeLoadTransfer *
    (spec.brakeTurnBoost ?? 0.46) *
    (1.0 - frontBurstCount * 0.45) *
    THREE.MathUtils.clamp(fwdSpd / 16.0, 0.25, 1.25);

  let showBrakeCue = false;
  if (fwdSpd > 26.0 && Math.abs(steerIn) > 0.4 && !isHydraulicBraking && !handbrake && car.onGround) {
    showBrakeCue = true;
  }

  if (car.onGround) {
    const lowSpdAuthority = THREE.MathUtils.clamp(absSpd / 5.2, 0, 1);
    const dirSign = fwdSpd >= -0.25 ? 1 : -1;

    let turnEff = Math.max(0.24, (1.0 - highSpdLoss + brakeBiteBoost) * (1.0 - frontBurstCount * 0.18));
    if (handbrake && absSpd > 4.5) {
      turnEff = Math.max(turnEff, 1.24);
    }

    let targetYawVel = normSteer * spec.turn * lowSpdAuthority * turnEff * dirSign;

    // Front tire burst: constant pull toward punctured side + instability shudder under braking!
    if (frontBurstCount > 0 && absSpd > 1.8) {
      const pullMag = THREE.MathUtils.clamp(absSpd / 20.0, 0.15, 1.15) * (isHydraulicBraking ? 0.68 : 0.36);
      targetYawVel += frontPullSign * pullMag * dirSign;
      if (isHydraulicBraking) {
        targetYawVel += Math.sin(nowMs * 0.036) * 0.28 * frontBurstCount;
      }
    }

    const yawResp = handbrake || rearBurstCount >= 2 ? 7.2 : 13.5;
    car.yawVel += (targetYawVel - car.yawVel) * Math.min(1, step * yawResp);

    // Handbrake oversteer kick & rear-tire-burst throttle oversteer/spin!
    if (handbrake && absSpd > 6.5 && Math.abs(steerIn) > 0.1) {
      car.yawVel += steerIn * 1.15 * step;
    }
    if (rearBurstCount > 0 && absSpd > 3.2) {
      const throtKick = throttleIn > 0 ? 1.55 : 0.55;
      if (rearPullSign !== 0) {
        // Single blown rear tire kicks tail out asymmetrically under throttle!
        car.yawVel += rearPullSign * throtKick * THREE.MathUtils.clamp(absSpd / 18.0, 0.25, 1.2) * step * 1.65;
      } else {
        // Both rear tires blown -> lively fishtail oversteer amplification!
        const spinKick = Math.abs(steerIn) > 0.08 ? steerIn : Math.sin(nowMs * 0.008);
        car.yawVel += spinKick * throtKick * THREE.MathUtils.clamp(absSpd / 16.0, 0.3, 1.3) * step * 1.85;
      }
    }

    car.yaw += car.yawVel * step;

    // Recompute basis after yaw rotation so velocity rotates with front-tire bite
    const newFwdX = -Math.sin(car.yaw);
    const newFwdZ = -Math.cos(car.yaw);
    const newRightX = Math.cos(car.yaw);
    const newRightZ = -Math.sin(car.yaw);

    // Project previous world lateral slip + rear-puncture grip loss (4-burst = ice-like rim slide!)
    const rearGripScale = totalBurst === 4 ? 0.16 : rearBurstCount === 2 ? 0.24 : rearBurstCount === 1 ? 0.44 : 1.0;
    let curGrip = spec.grip * rearGripScale * (1.0 - highSpdLoss * 0.52 + brakeBiteBoost * 0.52);
    if (handbrake) {
      curGrip = (spec.driftGrip ?? 2.4) * (rearBurstCount > 0 ? 0.65 : 1.0);
      latSpd += -car.yawVel * Math.min(absSpd * 0.20, 4.8) * step * 3.2;
    } else if (rearBurstCount > 0 && absSpd > 4.0) {
      latSpd += -car.yawVel * Math.min(absSpd * 0.24, 5.6) * step * (2.2 + rearBurstCount * 1.1);
    } else if (over26 > 0.15 && Math.abs(normSteer) > 0.35 && !isHydraulicBraking) {
      latSpd += -normSteer * over26 * absSpd * 0.24 * step * 4.0;
    }

    latSpd *= Math.exp(-Math.max(0.85, curGrip) * step);

    fwdX = newFwdX;
    fwdZ = newFwdZ;
    rightX = newRightX;
    rightZ = newRightZ;

    car.vx = fwdX * fwdSpd + rightX * latSpd;
    car.vz = fwdZ * fwdSpd + rightZ * latSpd;
  } else {
    car.yaw += car.yawVel * 0.35 * step;
  }

  // 4. Integrate Position & Stunt Ramp Launches (ctx.ramps)
  car.x += car.vx * step;
  car.z += car.vz * step;

  let rampFloorY = 0;
  let onRamp = false;
  const ramps = ctx?.ramps;
  if (Array.isArray(ramps)) {
    for (let i = 0; i < ramps.length; i++) {
      const r = ramps[i];
      if (!r) continue;
      const dLen = Math.hypot(r.dirX || 0, r.dirZ || -1) || 1;
      const rdx = (r.dirX || 0) / dLen;
      const rdz = (r.dirZ ?? -1) / dLen;
      const rrx = -rdz;
      const rrz = rdx;

      const relX = car.x - r.x;
      const relZ = car.z - r.z;
      const along = relX * rdx + relZ * rdz;
      const across = relX * rrx + relZ * rrz;

      const halfRW = (r.w || 6) * 0.5 + 0.4;
      const halfRL = (r.l || 10) * 0.5;
      if (Math.abs(across) <= halfRW && along >= -halfRL - 0.3 && along <= halfRL + 0.35) {
        const t = THREE.MathUtils.clamp((along + halfRL) / Math.max(0.5, r.l), 0, 1);
        const ry = t * (r.h || 2.8);
        if (car.y <= ry + 0.45) {
          rampFloorY = Math.max(rampFloorY, ry);
          onRamp = true;
          const vUpRamp = car.vx * rdx + car.vz * rdz;
          const slope = (r.h || 2.8) / Math.max(1.0, r.l || 10);
          if (vUpRamp > 2.5) {
            car.vy = Math.max(car.vy, vUpRamp * slope * 1.14);
            car.pitchVis = Math.max(car.pitchVis, Math.atan(slope) * 0.85);
            if (t > 0.82 && vUpRamp > 18) {
              const now = performance.now() * 0.001;
              if (!car._lastStuntAt || now - car._lastStuntAt > 4.0) {
                car._lastStuntAt = now;
                ctx?.callbacks?.addToast?.('スタントジャンプ成功！エアタイム！', 'info');
              }
            }
          }
        }
      }
    }
  }

  // Gravity & Vertical Landing
  if (car.y > rampFloorY + 0.002 || car.vy > 0.05) {
    car.onGround = onRamp && Math.abs(car.y - rampFloorY) < 0.12;
    car.vy -= 22.5 * step;
    car.y += car.vy * step;
    if (car.y <= rampFloorY) {
      const impactVy = -car.vy;
      car.y = rampFloorY;
      car.vy = 0;
      car.onGround = true;
      if (impactVy > 6.5) {
        car.pitchVis -= Math.min(0.10, impactVy * 0.007);
        ctx.screenShake = Math.max(ctx.screenShake || 0, Math.min(0.38, impactVy * 0.02));
        ctx?.callbacks?.spawnParticles?.(car.x, car.y + 0.2, car.z, 0xfbbf24, 8, 5.5);
      }
    }
  } else {
    car.y = rampFloorY;
    car.vy = 0;
    car.onGround = true;
  }

  // 5. World Wall Collisions, Perimeter Bounds, Props, Vehicles & Peds
  const hitWallSpd = resolveCircleWalls(ctx, car, car.vis?.radius ?? 1.36, true);

  // Keep inside coastal/hill perimeter (prevent driving deep into Pacific Ocean x < -384)
  const minWorldX = -CITY_HALF - 22;
  const maxWorldX = CITY_HALF + 28;
  const maxWorldZ = CITY_HALF + 28;
  const minWorldZ = -CITY_HALF - 28;
  if (car.x < minWorldX) { car.x = minWorldX; if (car.vx < 0) car.vx *= -0.25; }
  if (car.x > maxWorldX) { car.x = maxWorldX; if (car.vx > 0) car.vx *= -0.25; }
  if (car.z < minWorldZ) { car.z = minWorldZ; if (car.vz < 0) car.vz *= -0.25; }
  if (car.z > maxWorldZ) { car.z = maxWorldZ; if (car.vz > 0) car.vz *= -0.25; }

  if (hitWallSpd > 6.2) {
    car.yawVel *= 0.35;
    ctx.screenShake = Math.max(ctx.screenShake || 0, Math.min(0.62, hitWallSpd * 0.024));
    ctx?.callbacks?.spawnParticles?.(car.x, (car.y || 0) + 0.65, car.z, 0xfbbf24, 12, 7.2);
    damageVehicle(ctx, car, (hitWallSpd - 5.5) * (1.05 / Math.max(0.8, spec.mass || 1.1)), false);
    if (car.wrecked) {
      return {
        spdKmh: 0,
        gear: 'N',
        rpm: 0.18,
        squealAmt: 0,
        nitroActive: false,
        showBrakeCue: false,
        gearShifted: false
      };
    }
  }

  const worldSpd = Math.hypot(car.vx, car.vz);
  handleVehiclePropAndPumpHits(ctx, car, worldSpd, true);
  handleVehicleVsVehicleCollisions(ctx, car, true);
  handleVehicleVsPedsAndEnemies(ctx, car, worldSpd, true);

  // Sync player entity coordinates with car
  if (P) {
    P.x = car.x;
    P.y = car.y;
    P.z = car.z;
    P.yaw = car.yaw;
  }

  // 6. 6-Speed Automatic Gearbox & Realistic RPM Curve
  const prevGear = car.gear || 'N';
  let gear = 'N';
  let rpm = 0.18;
  let gearShifted = false;

  const burnout = handbrake && throttleIn > 0 && absSpd < 6.0;
  if (burnout) {
    gear = 'G1';
    rpm = 0.88 + 0.09 * Math.sin(performance.now() * 0.035);
  } else if (fwdSpd < -0.65) {
    gear = 'R';
    rpm = THREE.MathUtils.clamp(0.24 + (Math.abs(fwdSpd) / maxRevSpd) * 0.72, 0.20, 0.96);
  } else if (absSpd < 0.65 && throttleIn === 0) {
    gear = 'N';
    rpm = 0.18 + 0.015 * Math.sin(performance.now() * 0.012);
  } else {
    const spdNorm = Math.max(0, fwdSpd) / Math.max(1, spec.maxSpd);
    let gIdx = 0;
    for (let i = 0; i < GEAR_RATIOS.length - 1; i++) {
      // Slight hysteresis if already in higher gear
      const thresh = prevGear === GEAR_NAMES[i + 1] ? GEAR_RATIOS[i] - 0.028 : GEAR_RATIOS[i];
      if (spdNorm > thresh) gIdx = i + 1;
    }
    gear = GEAR_NAMES[gIdx];
    const lo = gIdx === 0 ? 0 : GEAR_RATIOS[gIdx - 1] * 0.72;
    const hi = GEAR_RATIOS[gIdx];
    const inGearT = THREE.MathUtils.clamp((spdNorm - lo) / Math.max(0.08, hi - lo), 0, 1);
    rpm = 0.30 + inGearT * 0.66 + (nitroActive ? 0.04 : 0);
    if (throttleIn === 0) rpm = Math.max(0.22, rpm - 0.08);
    rpm = THREE.MathUtils.clamp(rpm, 0.18, 1.0);
  }

  if (gear !== prevGear && gear.startsWith('G') && prevGear.startsWith('G')) {
    gearShifted = true;
    car._shiftBlipTimer = 0.09;
  }
  if (car._shiftBlipTimer > 0) {
    car._shiftBlipTimer = Math.max(0, car._shiftBlipTimer - step);
    rpm = Math.max(0.28, rpm - 0.14);
  }
  car.gear = gear;
  car.rpm = rpm;

  // 7. Tire Squeal, Twin Skid Marks & White Drift Tire Smoke
  const absLat = Math.abs(latSpd);
  let squealAmt = 0;
  if (car.onGround) {
    const driftSlip = THREE.MathUtils.clamp((absLat - 2.4) / 8.5, 0, 1);
    const hbSlip = handbrake && absSpd > 4.5 ? THREE.MathUtils.clamp(absSpd / 18.0, 0.35, 1.0) : 0;
    const hardBrakeSlip = isHydraulicBraking && absSpd > 20 ? 0.32 : 0;
    const burnoutSlip = burnout ? 0.85 : 0;
    squealAmt = Math.max(driftSlip, hbSlip, hardBrakeSlip, burnoutSlip);

    if (squealAmt > 0.24) {
      car.skidTimer = (car.skidTimer || 0) + step;
      if (car.skidTimer >= 0.038) {
        car.skidTimer = 0;
        const rearDist = (car.vis?.halfL ?? 2.25) * 0.60;
        const trackW = (car.vis?.halfW ?? 0.96) * 0.84;
        const rx = car.x - fwdX * rearDist;
        const rz = car.z - fwdZ * rearDist;
        const wlX = rx - rightX * trackW;
        const wlZ = rz - rightZ * trackW;
        const wrX = rx + rightX * trackW;
        const wrZ = rz + rightZ * trackW;

        ctx?.callbacks?.spawnSkidMark?.(wlX, wlZ, car.yaw, squealAmt);
        ctx?.callbacks?.spawnSkidMark?.(wrX, wrZ, car.yaw, squealAmt);

        if (squealAmt > 0.42) {
          ctx?.callbacks?.spawnParticles?.(wlX, (car.y || 0) + 0.14, wlZ, 0xe2e8f0, 1, 1.8);
          ctx?.callbacks?.spawnParticles?.(wrX, (car.y || 0) + 0.14, wrZ, 0xe2e8f0, 1, 1.8);
        }
      }
    }
  }

  // 8. Suspension Pitch (Dive/Squat) & Body Roll + Visual Transforms
  const actualLongG = THREE.MathUtils.clamp((fwdSpd - prevFwdSpd) / Math.max(0.008, step), -45, 45);
  // Positive rotation.x = nose up / rear squat; Negative rotation.x = nose dive under braking!
  let pitchTarget = THREE.MathUtils.clamp(actualLongG * 0.0017, -0.068, 0.052);
  if (isHydraulicBraking && fwdSpd > 2.5) {
    pitchTarget = Math.min(pitchTarget, -0.055);
  } else if (nitroActive) {
    pitchTarget = Math.max(pitchTarget, 0.042);
  }
  if (!car.onGround) {
    pitchTarget = THREE.MathUtils.clamp(car.vy * 0.022, -0.32, 0.34);
  }

  // Turning left (car.yawVel > 0) rolls chassis outward to the right (+X down => negative rotation.z)
  const latG = car.yawVel * fwdSpd;
  const rollTarget = car.onGround
    ? THREE.MathUtils.clamp(-latG * 0.0036, -0.095, 0.095)
    : car.rollVis * 0.96;

  car.pitchVis += (pitchTarget - car.pitchVis) * Math.min(1, step * 10.5);
  car.rollVis += (rollTarget - car.rollVis) * Math.min(1, step * 9.5);

  const rimRattleActive = totalBurst > 0 && worldSpd > 4.0 && car.onGround;
  const vibY = rimRattleActive ? Math.sin(nowMs * 0.058) * 0.011 * totalBurst : 0;
  const vibRoll = rimRattleActive ? Math.cos(nowMs * 0.049) * 0.009 * totalBurst : 0;
  if (rimRattleActive) {
    squealAmt = Math.max(squealAmt, Math.min(0.85, 0.32 + totalBurst * 0.14));
    ctx.screenShake = Math.max(ctx.screenShake || 0, Math.min(0.045, 0.014 * totalBurst));
    emitBurstTireRimFX(ctx, car, worldSpd, step);
  }

  if (car.vis) {
    car.vis.root.position.set(car.x, car.y, car.z);
    car.vis.root.rotation.set(0, car.yaw, 0);
    car.vis.chassis.position.y = (car.punctureSinkY || 0) + vibY;
    car.vis.chassis.rotation.set(
      car.pitchVis + (car.puncturePitchOffset || 0),
      0,
      car.rollVis + (car.punctureRollOffset || 0) + vibRoll
    );

    for (let i = 0; i < car.vis.frontPivots.length; i++) {
      car.vis.frontPivots[i].rotation.y = car.steer;
    }

    const wheelR = car.vis.wheelRadius || 0.35;
    const spinDelta = ((fwdSpd + (burnout ? 18 : 0)) * step) / wheelR;
    for (let i = 0; i < car.vis.allWheels.length; i++) {
      car.vis.allWheels[i].rotation.x -= spinDelta;
    }

    if (car.vis.steerWheelNode) {
      car.vis.steerWheelNode.rotation.z = -car.steer * 2.4;
    }

    if (car.vis.brakeMat) {
      const brakingGlow = isHydraulicBraking || (brakeIn > 0 && absSpd < 1.5) || handbrake;
      car.vis.brakeMat.emissiveIntensity = brakingGlow ? 3.8 : 1.45;
    }

    if (car.vis.flameL && car.vis.flameR) {
      car.vis.flameL.visible = nitroActive;
      car.vis.flameR.visible = nitroActive;
      if (nitroActive) {
        const fScale = 0.85 + Math.random() * 0.65;
        car.vis.flameL.scale.set(1.0, 1.0, fScale);
        car.vis.flameR.scale.set(1.0, 1.0, 0.85 + Math.random() * 0.65);
        ctx.screenShake = Math.max(ctx.screenShake || 0, 0.025);
      }
    }

    // Flash roof lightbar if player is driving an LSPD/SWAT vehicle
    if (car.vis.lightL && car.vis.lightR) {
      const phase = Math.floor(performance.now() * 0.012) % 4;
      car.vis.lightL.material.emissiveIntensity = phase < 2 ? 3.8 : 0.25;
      car.vis.lightR.material.emissiveIntensity = phase >= 2 ? 3.8 : 0.25;
    }
  }

  emitVehicleDamageSmoke(ctx, car, step);
  syncPlayerNightHeadlight(ctx, car);

  return {
    spdKmh: Math.round(worldSpd * 3.6),
    gear,
    rpm,
    squealAmt,
    nitroActive,
    showBrakeCue,
    gearShifted
  };
}

// ----------------------------------------------------------------------------
// Internal Helper: Respawn Distant Traffic Car Cleanly on Road Network
// ----------------------------------------------------------------------------
function relocateTrafficCarAroundPlayer(ctx, v, px, pz) {
  const vehicles = ctx?.vehicles || [];
  for (let attempt = 0; attempt < 10; attempt++) {
    const axis = Math.random() < 0.5 ? 'x' : 'z';
    const dir = Math.random() < 0.5 ? 1 : -1;
    const rc = ROAD_COORDS[Math.floor(Math.random() * ROAD_COORDS.length)];
    const alongOffset = (Math.random() < 0.5 ? -1 : 1) * (115 + Math.random() * 75);

    let nx = 0;
    let nz = 0;
    if (axis === 'x') {
      nx = THREE.MathUtils.clamp(px + alongOffset, -CITY_HALF + 20, CITY_HALF - 20);
      nz = rc + (dir > 0 ? LANE_OFFSET : -LANE_OFFSET);
    } else {
      nx = rc + (dir > 0 ? -LANE_OFFSET : LANE_OFFSET);
      nz = THREE.MathUtils.clamp(pz + alongOffset, -CITY_HALF + 20, CITY_HALF - 20);
    }

    const distPlayer2 = (nx - px) * (nx - px) + (nz - pz) * (nz - pz);
    if (distPlayer2 < 85 * 85) continue;

    let clear = true;
    for (let i = 0; i < vehicles.length; i++) {
      const o = vehicles[i];
      if (!o || o === v) continue;
      const dx = o.x - nx;
      const dz = o.z - nz;
      if (dx * dx + dz * dz < 14 * 14) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    v.axis = axis;
    v.dir = dir;
    v.roadCoord = rc;
    v.x = nx;
    v.y = 0;
    v.z = nz;
    v.yaw = getYawForAxisDir(axis, dir);
    v.vx = 0;
    v.vy = 0;
    v.vz = 0;
    v.yawVel = 0;
    v.steer = 0;
    v.pitchVis = 0;
    v.rollVis = 0;
    v.stunTimer = 0;
    v.curTrafficSpd = v.trafficSpd * 0.75;

    if (v.wrecked || v._hadBurstTire) {
      v.wrecked = false;
      v.hp = v.maxHp;
      v.vanRobbed = false;
      repairVehicleTires(v);
      if (v.vis?.vanDoorL) v.vis.vanDoorL.rotation.y = 0;
      if (v.vis?.vanDoorR) v.vis.vanDoorR.rotation.y = 0;
      if (v.vis?.brakeMat) v.vis.brakeMat.emissiveIntensity = 1.45;
      const freshHex = v.isArmoredVan
        ? 0x065f46
        : pickTrafficAutomotiveColor(v.spec || CAR_SPECS.sedan, null);
      repaintVehicle(v, freshHex);
    }

    if (v.vis?.root) {
      v.vis.root.position.set(v.x, 0, v.z);
      v.vis.root.rotation.set(0, v.yaw, 0);
    }
    return;
  }
}

// ============================================================================
// EXPORT 6: updateTrafficVehicles(ctx, dt)
// ============================================================================
export function updateTrafficVehicles(ctx, dt) {
  const step = Math.min(Math.max(dt || 0.016, 0.0005), 0.05);
  const P = ctx?.player;
  const playerCar = getPlayerVehicle(P);

  // Decay foot enemy vehicle-hit cooldowns
  if (Array.isArray(ctx?.enemiesFoot)) {
    for (let i = 0; i < ctx.enemiesFoot.length; i++) {
      const e = ctx.enemiesFoot[i];
      if (e && e._carHitCd > 0) e._carHitCd = Math.max(0, e._carHitCd - step);
    }
  }

  // If player is on foot, update hydrant geysers here too so they keep animating!
  if (!playerCar) {
    updateHydrantGeysers(ctx, step);
    syncPlayerNightHeadlight(ctx, null);
  }

  const vehicles = ctx?.vehicles;
  if (!Array.isArray(vehicles) || vehicles.length === 0) return;

  const px = P?.x ?? 0;
  const pz = P?.z ?? 0;
  const playerOnFoot = !!(P && !P.inCar);

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (!v || v === playerCar) continue;

    if (v.knockCooldown > 0) v.knockCooldown = Math.max(0, v.knockCooldown - step);
    emitVehicleDamageSmoke(ctx, v, step);

    const dxP = v.x - px;
    const dzP = v.z - pz;
    const distP2 = dxP * dxP + dzP * dzP;

    // Recycle distant traffic vehicles around player bubble
    if (v.isTraffic && distP2 > 245 * 245) {
      relocateTrafficCarAroundPlayer(ctx, v, px, pz);
      continue;
    }

    // Wrecked or unoccupied non-traffic vehicles: coast to rest with gravity, wall & player OBB collisions
    if (v.wrecked || !v.isTraffic) {
      if (v.y > 0.001 || v.vy !== 0) {
        v.vy -= 22.5 * step;
        v.y += v.vy * step;
        if (v.y <= 0) {
          v.y = 0;
          v.vy = 0;
          v.onGround = true;
        }
      }
      const sp2 = v.vx * v.vx + v.vz * v.vz;
      const coastSpd = Math.sqrt(sp2);
      if (sp2 > 0.01) {
        v.x += v.vx * step;
        v.z += v.vz * step;
        const damp = Math.exp(-3.2 * step);
        v.vx *= damp;
        v.vz *= damp;
        resolveCircleWalls(ctx, v, v.vis?.radius ?? 1.38, true);
      } else {
        v.vx = 0;
        v.vz = 0;
      }
      if (playerOnFoot && distP2 < 25) {
        resolvePlayerVsVehicleOBB(ctx, P, v, coastSpd, !v.wrecked);
      }
      if (coastSpd > 4.0 && v._hadBurstTire && distP2 < 95 * 95) {
        emitBurstTireRimFX(ctx, v, coastSpd, step);
      }
      v.pitchVis *= Math.exp(-6 * step);
      v.rollVis *= Math.exp(-6 * step);
      if (v.vis) {
        v.vis.root.position.set(v.x, v.y, v.z);
        v.vis.root.rotation.set(0, v.yaw, 0);
        v.vis.chassis.position.y = v.punctureSinkY || 0;
        v.vis.chassis.rotation.set(
          v.pitchVis + (v.puncturePitchOffset || 0),
          0,
          v.rollVis + (v.punctureRollOffset || 0)
        );
      }
      continue;
    }

    // Active NPC Traffic & Gruppe Sechs Armored Van AI
    const vTires = ensureVehicleTires(v);
    let vBurstCount = 0;
    let vPullBias = 0;
    for (let ti = 0; ti < 4; ti++) {
      if (vTires[ti]?.burst) {
        vBurstCount++;
        vPullBias += -vTires[ti].side * (vTires[ti].axle === 'front' ? 0.22 : 0.14);
      }
    }

    if (v.roadCoord === undefined) {
      const inf = inferTrafficLaneState(v.x, v.z, v.yaw);
      v.axis = inf.axis;
      v.dir = inf.dir;
      v.roadCoord = inf.roadCoord;
    }

    if (v.stunTimer > 0) {
      // Briefly knocked out of lane by collision -> coast & damp before resuming AI
      v.stunTimer = Math.max(0, v.stunTimer - step);
      v.x += v.vx * step;
      v.z += v.vz * step;
      v.vx *= Math.exp(-2.8 * step);
      v.vz *= Math.exp(-2.8 * step);
      resolveCircleWalls(ctx, v, v.vis?.radius ?? 1.38, true);
      v.curTrafficSpd = Math.hypot(v.vx, v.vz);
    } else {
      // Perimeter U-turn / corner turn onto intersecting avenue at city boundary
      const boundLimit = CITY_HALF - 4;
      if (v.axis === 'x' && ((v.dir > 0 && v.x > boundLimit) || (v.dir < 0 && v.x < -boundLimit))) {
        v.axis = 'z';
        v.roadCoord = v.dir > 0 ? CITY_HALF : -CITY_HALF;
        v.dir = v.z > 0 ? -1 : 1;
      } else if (v.axis === 'z' && ((v.dir > 0 && v.z > boundLimit) || (v.dir < 0 && v.z < -boundLimit))) {
        v.axis = 'x';
        v.roadCoord = v.dir > 0 ? CITY_HALF : -CITY_HALF;
        v.dir = v.x > 0 ? -1 : 1;
      }

      // Check for vehicles ahead in same lane to avoid blind pile-ups
      const fx = -Math.sin(v.yaw);
      const fz = -Math.cos(v.yaw);
      const rx = Math.cos(v.yaw);
      const rz = -Math.sin(v.yaw);

      const trafficBurstMult = vBurstCount === 0 ? 1.0 : Math.max(0.38, 1.0 - vBurstCount * 0.18);
      let targetSpd = (v.trafficSpd || 16.5) * trafficBurstMult;
      let brakingForTraffic = false;
      const lookDist = 18.5;

      // Low-speed / signal-stopped traffic yields cleanly before running over an on-foot player standing in lane;
      // High-speed oncoming traffic brakes late so reckless jaywalking still risks knockdown!
      if (playerOnFoot && distP2 < 16 * 16) {
        const aheadP = (P.x - v.x) * fx + (P.z - v.z) * fz;
        const sideP = Math.abs((P.x - v.x) * rx + (P.z - v.z) * rz);
        const stopClearance = (v.halfL || v.vis?.halfL || 2.38) + 1.35;
        if (aheadP > 0.3 && sideP < (v.halfW || v.vis?.halfW || 1.06) + 0.90) {
          if ((v.curTrafficSpd || 0) <= 9.5 || aheadP > 8.2) {
            const safeSpd = Math.max(0, (aheadP - stopClearance) * 1.65);
            if (safeSpd < targetSpd) {
              targetSpd = safeSpd;
              brakingForTraffic = true;
            }
          }
        }
      }

      for (let j = 0; j < vehicles.length; j++) {
        const o = vehicles[j];
        if (!o || o === v) continue;
        const ox = o.x - v.x;
        const oz = o.z - v.z;
        const ahead = ox * fx + oz * fz;
        if (ahead <= 0.5 || ahead > lookDist) continue;
        const side = Math.abs(ox * rx + oz * rz);
        if (side < 2.65) {
          const gap = Math.max(0, ahead - ((v.vis?.halfL ?? 2.3) + (o.vis?.halfL ?? 2.3) + 2.2));
          const allowed = THREE.MathUtils.clamp((gap / 10.5) * targetSpd, 0, targetSpd);
          if (allowed < targetSpd) {
            targetSpd = allowed;
            if (allowed < (v.curTrafficSpd || 0) - 1.2 || allowed < 2.0) {
              brakingForTraffic = true;
            }
          }
        }
      }

      // Also yield to police cruisers ahead
      if (Array.isArray(ctx?.policeCars)) {
        for (let j = 0; j < ctx.policeCars.length; j++) {
          const pc = ctx.policeCars[j];
          const po = pc?.vis ? pc : pc?.car;
          if (!po || po === v) continue;
          const ox = po.x - v.x;
          const oz = po.z - v.z;
          const ahead = ox * fx + oz * fz;
          const side = Math.abs(ox * rx + oz * rz);
          if (ahead > 0.5 && ahead < 15.0 && side < 2.8) {
            targetSpd = Math.min(targetSpd, Math.max(0, (ahead - 6.0) * 1.6));
            brakingForTraffic = true;
          }
        }
      }

      const accelRate = targetSpd < v.curTrafficSpd ? 22.0 : 9.5;
      v.curTrafficSpd +=
        Math.sign(targetSpd - v.curTrafficSpd) *
        Math.min(Math.abs(targetSpd - v.curTrafficSpd), accelRate * step);

      // Smooth steering back onto right-hand lane centerline (+ weave/pull if tires were shot out!)
      const baseYaw = getYawForAxisDir(v.axis, v.dir);
      let laneErr = 0;
      if (v.axis === 'x') {
        const desiredZ = v.roadCoord + (v.dir > 0 ? LANE_OFFSET : -LANE_OFFSET);
        laneErr = (desiredZ - v.z) * (v.dir > 0 ? -1 : 1);
      } else {
        const desiredX = v.roadCoord + (v.dir > 0 ? -LANE_OFFSET : LANE_OFFSET);
        laneErr = (desiredX - v.x) * (v.dir > 0 ? 1 : -1);
      }

      const burstWobble =
        vBurstCount > 0
          ? vPullBias + Math.sin(performance.now() * 0.0075 + v.uid * 1.7) * 0.16 * vBurstCount
          : 0;
      const yawCorrection = THREE.MathUtils.clamp(laneErr * 0.14 + burstWobble, -0.52, 0.52);
      const desiredYaw = baseYaw + yawCorrection;
      let yawDiff = desiredYaw - v.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;

      v.steer = THREE.MathUtils.clamp(yawDiff * 1.4, -0.48, 0.48);
      if (v.curTrafficSpd > 0.4) {
        v.yaw += yawDiff * Math.min(1, step * 5.2);
      }

      const nfx = -Math.sin(v.yaw);
      const nfz = -Math.cos(v.yaw);
      v.vx = nfx * v.curTrafficSpd;
      v.vz = nfz * v.curTrafficSpd;
      v.x += v.vx * step;
      v.z += v.vz * step;

      if (v.vis?.brakeMat) {
        v.vis.brakeMat.emissiveIntensity = brakingForTraffic || v.curTrafficSpd < 0.6 ? 3.8 : 1.45;
      }
    }

    const spd = Math.hypot(v.vx, v.vz);

    // Exact OBB Collision with On-Foot Player (!P.inCar): High-speed Knockdown+Damage & Zero-Overlap Push-Out!
    if (playerOnFoot && distP2 < 25) {
      resolvePlayerVsVehicleOBB(ctx, P, v, spd, true);
    }

    // Rim sparks & gouge marks on traffic vehicles with blown tires
    if (vBurstCount > 0 && spd > 4.0 && distP2 < 95 * 95) {
      emitBurstTireRimFX(ctx, v, spd, step);
    }

    // Check Collisions with Pedestrians & Foot Enemies
    handleVehicleVsPedsAndEnemies(ctx, v, spd, false);

    // Sync Visual Transforms, Punctured Posture & Wheel Spin
    if (v.vis) {
      const rattleY = vBurstCount > 0 && spd > 4.0 ? Math.sin(performance.now() * 0.055 + v.uid) * 0.010 * vBurstCount : 0;
      v.vis.root.position.set(v.x, v.y || 0, v.z);
      v.vis.root.rotation.set(0, v.yaw, 0);
      v.vis.chassis.position.y = (v.punctureSinkY || 0) + rattleY;
      v.vis.chassis.rotation.set(
        (v.pitchVis || 0) + (v.puncturePitchOffset || 0),
        0,
        (v.rollVis || 0) + (v.punctureRollOffset || 0)
      );

      for (let w = 0; w < v.vis.frontPivots.length; w++) {
        v.vis.frontPivots[w].rotation.y = v.steer || 0;
      }
      const wr = v.vis.wheelRadius || 0.35;
      const spin = (spd * step) / wr;
      for (let w = 0; w < v.vis.allWheels.length; w++) {
        v.vis.allWheels[w].rotation.x -= spin;
      }
      syncVehicleNightBeams(v.vis, ctx?.timePreset, false, !!v.wrecked);
    }
  }

  // Also keep active LSPD / SWAT police pursuit vehicles synced with night beams, OBB push-out & punctured-tire FX
  if (Array.isArray(ctx?.policeCars)) {
    for (let i = 0; i < ctx.policeCars.length; i++) {
      const pc = ctx.policeCars[i];
      const pv = pc?.vis ? pc : pc?.car;
      if (!pv || pv.dead || pv.exploded || pv === playerCar) continue;
      const copSpd = Math.hypot(pv.vx || 0, pv.vz || 0);
      if (playerOnFoot) {
        resolvePlayerVsVehicleOBB(ctx, P, pv, copSpd, true);
      }
      if (pv.vis) {
        syncVehicleNightBeams(pv.vis, ctx?.timePreset, false, !!pv.wrecked);
        const copTires = ensureVehicleTires(pv);
        let copBurst = 0;
        for (let ti = 0; ti < 4; ti++) {
          if (copTires[ti]?.burst) copBurst++;
        }
        if (copBurst > 0) {
          if (copSpd > 4.0) emitBurstTireRimFX(ctx, pv, copSpd, step);
          if (pv.vis.chassis) {
            const rY = copSpd > 4.0 ? Math.sin(performance.now() * 0.055 + i) * 0.010 * copBurst : 0;
            pv.vis.chassis.position.y = (pv.punctureSinkY || 0) + rY;
            pv.vis.chassis.rotation.set(
              (pv.pitchVis || 0) + (pv.puncturePitchOffset || 0),
              0,
              (pv.rollVis || 0) + (pv.punctureRollOffset || 0)
            );
          }
        }
        const wr = pv.vis.wheelRadius || 0.355;
        const spin = (copSpd * step) / wr;
        for (let w = 0; w < pv.vis.allWheels.length; w++) {
          pv.vis.allWheels[w].rotation.x -= spin;
        }
      }
    }
  }
}
