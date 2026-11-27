// ============================================================================
// LOS METRO // V — 720m × 720m Photorealistic Los Santos Open World & Horizon
// AAA Draw-Call Chunked Architecture, True PBR Asphalt, Sightline-Framed
// Vinewood "LOS METRO" Sign & Lifeguard-Studded Vespucci Beachfront
// ============================================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY_HALF, ROAD_COORDS, ROAD_W, BLOCK_SIZE, ALLEY_W } from './config.js';
import { addWallCollider } from './collision.js';

// Designated Store Blocks: South zone x in [cx - 21, cx + 21], z in [cz + 4, cz + 48] MUST stay clear
const STORE_BLOCK_SET = new Set([
  '2,2', // Pacific Standard Central Bank
  '3,3', '1,3', '4,2', // 24/7 Supermarket
  '3,1', '0,4', // RON Gas Station
  '1,1', '4,3', // 24H Retro Diner
  '2,1', '4,1', // Luxury Pawn & Watch
  '2,3', '3,2', // Vangelico Fine Jewelry
  '1,4', '5,1', // Ammu-Nation Gun Store
  '0,2'  // Tequi-La-La Neon Nightclub & VIP Lounge
]);

const PARK_BLOCK_KEY = '1,2'; // Central Palm Plaza & Fountain Park

const AVENUE_NAMES_NS = [
  'VESPUCCI OCEAN HWY',
  'PALOMINO AVE',
  'SAN ANDREAS AVE',
  'PILLBOX CENTRAL BLVD',
  'ALTA ST',
  'ELGIN AVE',
  'LA MESA PKWY'
];

const AVENUE_NAMES_EW = [
  'ECLIPSE BLVD',
  'VINEWOOD BLVD',
  'DEL PERRO FWY',
  'OLYMPIC BLVD',
  'VESPUCCI BLVD',
  'STRAWBERRY AVE',
  'ELYSIAN HARBOR DR'
];

// Deterministic PRNG so city layout is 100% reproducible across sessions
function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ----------------------------------------------------------------------------
// Zero-NaN & Draw-Call Optimized Geometry Builders
// ----------------------------------------------------------------------------
function sanitizeGeometryAttributes(ng, keepColor = false) {
  for (const k of Object.keys(ng.attributes)) {
    if (k !== 'position' && k !== 'normal' && k !== 'uv' && (!keepColor || k !== 'color')) {
      ng.deleteAttribute(k);
    }
  }

  const pos = ng.attributes.position;
  if (!pos || pos.count === 0) return null;
  if (pos.itemSize !== 3) return null;

  const pArr = pos.array;
  for (let i = 0; i < pArr.length; i++) {
    if (!Number.isFinite(pArr[i])) pArr[i] = 0;
  }

  if (!ng.attributes.normal || ng.attributes.normal.count !== pos.count) {
    ng.computeVertexNormals();
  }
  const nor = ng.attributes.normal;
  const nArr = nor.array;
  for (let i = 0; i < nArr.length; i += 3) {
    let nx = nArr[i];
    let ny = nArr[i + 1];
    let nz = nArr[i + 2];
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
      nArr[i] = 0;
      nArr[i + 1] = 1;
      nArr[i + 2] = 0;
      continue;
    }
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (lenSq < 1e-8) {
      nArr[i] = 0;
      nArr[i + 1] = 1;
      nArr[i + 2] = 0;
    } else if (Math.abs(lenSq - 1.0) > 1e-3) {
      const inv = 1.0 / Math.sqrt(lenSq);
      nArr[i] = nx * inv;
      nArr[i + 1] = ny * inv;
      nArr[i + 2] = nz * inv;
    }
  }

  if (!ng.attributes.uv || ng.attributes.uv.count !== pos.count || ng.attributes.uv.itemSize !== 2) {
    ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  } else {
    const uArr = ng.attributes.uv.array;
    for (let i = 0; i < uArr.length; i++) {
      if (!Number.isFinite(uArr[i])) uArr[i] = 0;
    }
  }

  if (keepColor) {
    if (!ng.attributes.color || ng.attributes.color.count !== pos.count || ng.attributes.color.itemSize !== 3) {
      const cArr = new Float32Array(pos.count * 3);
      cArr.fill(1.0);
      ng.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
    } else {
      const cArr = ng.attributes.color.array;
      for (let i = 0; i < cArr.length; i++) {
        if (!Number.isFinite(cArr[i])) cArr[i] = 1.0;
      }
    }
  }

  return ng;
}

function mergePartGeos(geos, keepColor = false) {
  if (!geos || geos.length === 0) return null;
  const clean = [];
  for (let i = 0; i < geos.length; i++) {
    const g = geos[i];
    if (!g) continue;
    const ng = g.index ? g.toNonIndexed() : g.clone();
    g.dispose();
    const safe = sanitizeGeometryAttributes(ng, keepColor);
    if (safe) {
      clean.push(safe);
    } else {
      ng.dispose();
    }
  }
  if (clean.length === 0) return null;
  let merged = null;
  if (clean.length === 1) {
    merged = clean[0];
  } else {
    merged = mergeGeometries(clean, false);
    for (let i = 0; i < clean.length; i++) clean[i].dispose();
  }
  if (merged) {
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    if (merged.boundingSphere && Number.isNaN(merged.boundingSphere.radius)) {
      merged.boundingSphere.radius = 1.0;
      merged.boundingSphere.center.set(0, 0, 0);
    }
  }
  return merged;
}

function makeTransformedBox(w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
    g.applyMatrix4(m);
  }
  if (x || y || z) g.translate(x, y, z);
  return g;
}

function makeTransformedCyl(rt, rb, h, segs, x, y, z, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.CylinderGeometry(rt, rb, h, segs);
  if (rx || ry || rz) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
    g.applyMatrix4(m);
  }
  if (x || y || z) g.translate(x, y, z);
  return g;
}

function makeTransformedSphere(r, ws, hs, x, y, z, sx = 1, sy = 1, sz = 1) {
  const g = new THREE.SphereGeometry(r, ws, hs);
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  if (x || y || z) g.translate(x, y, z);
  return g;
}

// 4-sided open architectural wall prism (eliminates 6-material arrays & hidden bottom faces!)
function makeSideWallsGeo(w, h, d, cx, cy, cz, tileW = 16, tileH = 32, fixedV = false) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const x0 = cx - hw, x1 = cx + hw;
  const y0 = cy - hh, y1 = cy + hh;
  const z0 = cz - hd, z1 = cz + hd;

  const uW = w / tileW;
  const uD = d / tileW;
  const vH = fixedV ? 1.0 : h / tileH;

  // 4 faces * 2 tris * 3 verts = 24 vertices (CCW outward winding)
  const positions = new Float32Array([
    // +Z (South face)
    x0, y0, z1,  x1, y0, z1,  x1, y1, z1,
    x0, y0, z1,  x1, y1, z1,  x0, y1, z1,
    // -Z (North face)
    x1, y0, z0,  x0, y0, z0,  x0, y1, z0,
    x1, y0, z0,  x0, y1, z0,  x1, y1, z0,
    // +X (East face)
    x1, y0, z1,  x1, y0, z0,  x1, y1, z0,
    x1, y0, z1,  x1, y1, z0,  x1, y1, z1,
    // -X (West face)
    x0, y0, z0,  x0, y0, z1,  x0, y1, z1,
    x0, y0, z0,  x0, y1, z1,  x0, y1, z0
  ]);

  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1,
    1, 0, 0,  1, 0, 0,  1, 0, 0,  1, 0, 0,  1, 0, 0,  1, 0, 0,
    -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0
  ]);

  const uvs = new Float32Array([
    0, 0,  uW, 0,  uW, vH,   0, 0,  uW, vH,  0, vH,
    0, 0,  uW, 0,  uW, vH,   0, 0,  uW, vH,  0, vH,
    0, 0,  uD, 0,  uD, vH,   0, 0,  uD, vH,  0, vH,
    0, 0,  uD, 0,  uD, vH,   0, 0,  uD, vH,  0, vH
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

// Upward-facing horizontal quad (+Y normal) with exact world-meter tiling
function makeHorizontalQuadGeo(w, d, cx, y, cz, tileU = 8, tileV = 8, rotateUV90 = false) {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const x0 = cx - hw, x1 = cx + hw;
  const z0 = cz - hd, z1 = cz + hd;

  const su = w / tileU;
  const sv = d / tileV;

  const positions = new Float32Array([
    x0, y, z1,  x1, y, z1,  x1, y, z0,
    x0, y, z1,  x1, y, z0,  x0, y, z0
  ]);
  const normals = new Float32Array([
    0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, 1, 0,  0, 1, 0,  0, 1, 0
  ]);
  const uvs = rotateUV90
    ? new Float32Array([
        0, 0,   0, su,   sv, su,
        0, 0,   sv, su,  sv, 0
      ])
    : new Float32Array([
        0, 0,   su, 0,   su, sv,
        0, 0,   su, sv,  0, sv
      ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

// Dual-sided vertical billboard ad panel (+Z and -Z faces only)
function makeBillboardFacesGeo(w, h, cx, cy, cz, zHalfOffset = 0.25) {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const x0 = cx - hw, x1 = cx + hw;
  const y0 = cy - hh, y1 = cy + hh;
  const zF = cz + zHalfOffset;
  const zB = cz - zHalfOffset;

  const positions = new Float32Array([
    // +Z front
    x0, y0, zF,  x1, y0, zF,  x1, y1, zF,
    x0, y0, zF,  x1, y1, zF,  x0, y1, zF,
    // -Z back
    x1, y0, zB,  x0, y0, zB,  x0, y1, zB,
    x1, y0, zB,  x0, y1, zB,  x1, y1, zB
  ]);
  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

// Scale PlaneGeometry UVs to exact world meters
function makeTiledPlaneGeo(w, d, tileU = 8, tileV = 8, segW = 1, segD = 1) {
  const geo = new THREE.PlaneGeometry(w, d, segW, segD);
  geo.rotateX(-Math.PI / 2);
  const uv = geo.attributes.uv;
  const su = w / tileU;
  const sv = d / tileV;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  uv.needsUpdate = true;
  return geo;
}

// Scale BoxGeometry UVs so every face maps 1 repeat per (tileX, tileY) meters
function makeTiledBoxGeo(w, h, d, tileW = 12, tileH = 12, cx = 0, cy = 0, cz = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  for (let i = 0; i < 8; i++) {
    uv.setXY(i, uv.getX(i) * (d / tileW), uv.getY(i) * (h / tileH));
  }
  for (let i = 8; i < 16; i++) {
    uv.setXY(i, uv.getX(i) * (w / tileW), uv.getY(i) * (d / tileW));
  }
  for (let i = 16; i < 24; i++) {
    uv.setXY(i, uv.getX(i) * (w / tileW), uv.getY(i) * (h / tileH));
  }
  uv.needsUpdate = true;
  if (cx || cy || cz) geo.translate(cx, cy, cz);
  return geo;
}

// ----------------------------------------------------------------------------
// Procedural AAA Texture Generators (Skyscraper Facades, Storefronts, Roads, Hills)
// ----------------------------------------------------------------------------
function createFacadeMaterialSet(pbrTextures) {
  const specs = [
    {
      key: 'curtainBlue',
      bg: '#102030',
      mullion: '#384c63',
      spandrel: '#0a1520',
      cols: 8,
      rows: 16,
      glassTintA: '#1d4366',
      glassTintB: '#10283f',
      litWarm: '#ffd699',
      litCool: '#bfe6ff',
      litProb: 0.34,
      glassRough: 34,
      frameRough: 145,
      metalness: 0.80,
      envMapIntensity: 1.60,
      mechRow: 10,
      tileW: 16,
      tileH: 34,
      mapCol: '#1f334a'
    },
    {
      key: 'curtainTeal',
      bg: '#0f262a',
      mullion: '#4d6a70',
      spandrel: '#09191c',
      cols: 10,
      rows: 16,
      glassTintA: '#1b4d54',
      glassTintB: '#103138',
      litWarm: '#ffe0a6',
      litCool: '#b8f2ee',
      litProb: 0.32,
      glassRough: 36,
      frameRough: 148,
      metalness: 0.78,
      envMapIntensity: 1.55,
      mechRow: 8,
      tileW: 18,
      tileH: 34,
      mapCol: '#1b3d42'
    },
    {
      key: 'curtainSilver',
      bg: '#1c242e',
      mullion: '#7d8a99',
      spandrel: '#121820',
      cols: 10,
      rows: 16,
      glassTintA: '#2c3c4d',
      glassTintB: '#1d2733',
      litWarm: '#ffe2b0',
      litCool: '#d9f2ff',
      litProb: 0.30,
      glassRough: 38,
      frameRough: 155,
      metalness: 0.76,
      envMapIntensity: 1.50,
      mechRow: 11,
      tileW: 18,
      tileH: 32,
      mapCol: '#293545'
    },
    {
      key: 'mazeArtDeco',
      bg: '#d8cdba',
      mullion: '#5a4e41',
      spandrel: '#463d33',
      cols: 8,
      rows: 14,
      glassTintA: '#2b251e',
      glassTintB: '#1c1814',
      litWarm: '#ffd591',
      litCool: '#fff0d1',
      litProb: 0.32,
      glassRough: 42,
      frameRough: 208,
      metalness: 0.24,
      envMapIntensity: 1.25,
      useNormal: pbrTextures?.marble?.nor || null,
      tileW: 16,
      tileH: 30,
      mapCol: '#4a4339'
    },
    {
      key: 'travertine',
      bg: '#cbbba4',
      mullion: '#8c7c68',
      spandrel: '#b09f88',
      cols: 6,
      rows: 12,
      glassTintA: '#222830',
      glassTintB: '#171b21',
      litWarm: '#ffd28e',
      litCool: '#fff0d4',
      litProb: 0.30,
      glassRough: 44,
      frameRough: 212,
      metalness: 0.18,
      envMapIntensity: 1.15,
      useNormal: pbrTextures?.marble?.nor || null,
      tileW: 15,
      tileH: 28,
      mapCol: '#3c3731'
    },
    {
      key: 'vintageBrick',
      bg: '#7b392c',
      mullion: '#b5a898',
      spandrel: '#642c21',
      cols: 6,
      rows: 10,
      glassTintA: '#1a2026',
      glassTintB: '#12161b',
      litWarm: '#ffc878',
      litCool: '#ffe5b8',
      litProb: 0.36,
      glassRough: 48,
      frameRough: 222,
      metalness: 0.08,
      envMapIntensity: 0.95,
      useNormal: pbrTextures?.brick?.nor || null,
      tileW: 14,
      tileH: 24,
      mapCol: '#3a2624'
    },
    {
      key: 'luxuryMod',
      bg: '#ded9d0',
      mullion: '#333b45',
      spandrel: '#ece8e1',
      cols: 6,
      rows: 12,
      glassTintA: '#1b3647',
      glassTintB: '#122533',
      litWarm: '#ffe0a8',
      litCool: '#ccf0ff',
      litProb: 0.34,
      glassRough: 36,
      frameRough: 198,
      metalness: 0.28,
      envMapIntensity: 1.32,
      tileW: 16,
      tileH: 28,
      mapCol: '#343c47'
    },
    {
      key: 'darkSlate',
      bg: '#222730',
      mullion: '#434c5c',
      spandrel: '#171b22',
      cols: 8,
      rows: 14,
      glassTintA: '#1a2d3d',
      glassTintB: '#111e29',
      litWarm: '#ffcf87',
      litCool: '#9ee0ff',
      litProb: 0.32,
      glassRough: 40,
      frameRough: 192,
      metalness: 0.46,
      envMapIntensity: 1.35,
      tileW: 16,
      tileH: 30,
      mapCol: '#212836'
    }
  ];

  const out = {};
  const rng = mulberry32(90210);

  for (const s of specs) {
    const cw = 512;
    const ch = 1024;

    const diffC = document.createElement('canvas');
    diffC.width = cw;
    diffC.height = ch;
    const dg = diffC.getContext('2d');

    const roughC = document.createElement('canvas');
    roughC.width = cw;
    roughC.height = ch;
    const rg = roughC.getContext('2d');

    const emC = document.createElement('canvas');
    emC.width = cw;
    emC.height = ch;
    const eg = emC.getContext('2d');

    dg.fillStyle = s.bg;
    dg.fillRect(0, 0, cw, ch);

    rg.fillStyle = `rgb(${s.frameRough},${s.frameRough},${s.frameRough})`;
    rg.fillRect(0, 0, cw, ch);

    eg.fillStyle = '#000000';
    eg.fillRect(0, 0, cw, ch);

    const isCurtain = s.key === 'curtainBlue' || s.key === 'curtainTeal' || s.key === 'curtainSilver';
    const isStoneOrBrick = s.key === 'vintageBrick' || s.key === 'travertine' || s.key === 'mazeArtDeco';

    if (isStoneOrBrick) {
      for (let i = 0; i < 4200; i++) {
        const gx = Math.floor(rng() * cw);
        const gy = Math.floor(rng() * ch);
        dg.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.065)';
        dg.fillRect(gx, gy, s.key === 'vintageBrick' ? 6 : 10, 2);
      }
      if (s.key === 'vintageBrick') {
        dg.strokeStyle = 'rgba(210,198,184,0.22)';
        dg.lineWidth = 1;
        for (let by = 0; by < ch; by += 8) {
          dg.beginPath();
          dg.moveTo(0, by);
          dg.lineTo(cw, by);
          dg.stroke();
        }
      }
    }

    const cellW = cw / s.cols;
    const cellH = ch / s.rows;
    const padX = isCurtain ? 3.5 : s.key === 'mazeArtDeco' ? Math.floor(cellW * 0.22) : Math.floor(cellW * 0.17);
    const padY = isCurtain ? 8 : Math.floor(cellH * 0.23);

    for (let r = 0; r < s.rows; r++) {
      const y0 = r * cellH;

      if (s.mechRow === r) {
        dg.fillStyle = '#121820';
        dg.fillRect(0, y0, cw, cellH);
        rg.fillStyle = 'rgb(175,175,175)';
        rg.fillRect(0, y0, cw, cellH);
        dg.fillStyle = '#25303d';
        for (let ly = y0 + 5; ly < y0 + cellH - 4; ly += 5) {
          dg.fillRect(0, ly, cw, 2);
        }
        continue;
      }

      dg.fillStyle = s.spandrel;
      dg.fillRect(0, y0, cw, padY);
      if (s.key === 'travertine' && r % 3 === 0) {
        dg.fillStyle = '#dfd3be';
        dg.fillRect(0, y0, cw, 5);
      } else if (s.key === 'luxuryMod') {
        dg.fillStyle = '#f5f3ee';
        dg.fillRect(0, y0 + cellH - 6, cw, 4);
      }

      const floorLitBoost = rng() > 0.32 ? 1.0 : 0.28;

      for (let c = 0; c < s.cols; c++) {
        const x0 = c * cellW;
        const extraPier = (isCurtain || s.key === 'mazeArtDeco') && (c % 4 === 0) ? 2.5 : 0;
        const wx = x0 + padX + extraPier;
        const wy = y0 + padY;
        const ww = Math.max(8, cellW - (padX + extraPier) * 2);
        const wh = Math.max(10, cellH - padY * 1.55);

        const gRough = Math.max(22, Math.min(70, s.glassRough + Math.floor((rng() - 0.5) * 10)));
        rg.fillStyle = `rgb(${gRough},${gRough},${gRough})`;
        rg.fillRect(wx, wy, ww, wh);

        const grad = dg.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, s.glassTintA);
        grad.addColorStop(0.55, s.glassTintB);
        grad.addColorStop(1, '#0c131c');
        dg.fillStyle = grad;
        dg.fillRect(wx, wy, ww, wh);

        const isLit = rng() < s.litProb * floorLitBoost;
        if (isLit) {
          const warm = rng() < 0.72;
          const col = warm ? s.litWarm : s.litCool;
          const hasBlinds = rng() < 0.42;
          const blindRatio = hasBlinds ? 0.35 + rng() * 0.42 : 1.0;
          const litH = wh * blindRatio;

          dg.save();
          dg.globalAlpha = 0.56;
          dg.fillStyle = col;
          dg.fillRect(wx + 2, wy + 2, ww - 4, litH - 2);
          dg.restore();

          dg.fillStyle = 'rgba(255,252,240,0.55)';
          dg.fillRect(wx + 4, wy + 4, ww - 8, 3);

          if (hasBlinds) {
            dg.fillStyle = 'rgba(25,30,38,0.28)';
            for (let by = wy + 5; by < wy + litH; by += 4) {
              dg.fillRect(wx + 2, by, ww - 4, 1.5);
            }
          }

          dg.fillStyle = 'rgba(12,16,24,0.56)';
          dg.fillRect(wx + 2, wy + wh * 0.68, ww - 4, wh * 0.32);

          const emIntensity = 0.48 + rng() * 0.48;
          eg.save();
          eg.globalAlpha = emIntensity;
          eg.fillStyle = col;
          eg.fillRect(wx + 2, wy + 2, ww - 4, Math.max(4, litH - 3));
          eg.fillStyle = 'rgba(0,0,0,0.48)';
          eg.fillRect(wx + 2, wy + wh * 0.70, ww - 4, wh * 0.30);
          eg.restore();
        } else {
          dg.fillStyle = 'rgba(185,220,255,0.08)';
          dg.beginPath();
          dg.moveTo(wx + 2, wy + 2);
          dg.lineTo(wx + ww * 0.65, wy + 2);
          dg.lineTo(wx + ww * 0.25, wy + wh - 2);
          dg.lineTo(wx + 2, wy + wh - 2);
          dg.closePath();
          dg.fill();

          if (rng() < 0.28) {
            dg.fillStyle = 'rgba(180,190,202,0.14)';
            dg.fillRect(wx + 2, wy + 2, ww - 4, wh * (0.28 + rng() * 0.35));
          }
        }

        dg.strokeStyle = s.mullion;
        dg.lineWidth = isCurtain ? 2 : 3;
        dg.strokeRect(wx, wy, ww, wh);

        if (s.key === 'vintageBrick' || s.key === 'travertine') {
          dg.fillStyle = '#d6cab8';
          dg.fillRect(wx - 2, wy - 4, ww + 4, 3.5);
          dg.fillRect(wx - 2, wy + wh, ww + 4, 3);
          if (s.key === 'vintageBrick' && rng() < 0.18) {
            dg.fillStyle = '#8b939e';
            dg.fillRect(wx + ww * 0.22, wy + wh - 11, ww * 0.56, 10);
            rg.fillStyle = 'rgb(170,170,170)';
            rg.fillRect(wx + ww * 0.22, wy + wh - 11, ww * 0.56, 10);
          }
        }
      }

      if (isCurtain || s.key === 'mazeArtDeco') {
        for (let c = 0; c <= s.cols; c++) {
          const mx = c * cellW;
          dg.fillStyle = s.key === 'mazeArtDeco' ? '#e6dccb' : s.mullion;
          dg.fillRect(mx - 1.5, 0, c % 4 === 0 ? 5 : 2.5, ch);
        }
      }
    }

    const diffTex = new THREE.CanvasTexture(diffC);
    diffTex.wrapS = THREE.RepeatWrapping;
    diffTex.wrapT = THREE.RepeatWrapping;
    diffTex.anisotropy = 8;
    diffTex.colorSpace = THREE.SRGBColorSpace;

    const roughTex = new THREE.CanvasTexture(roughC);
    roughTex.wrapS = THREE.RepeatWrapping;
    roughTex.wrapT = THREE.RepeatWrapping;
    roughTex.anisotropy = 4;
    roughTex.colorSpace = THREE.NoColorSpace;

    const emTex = new THREE.CanvasTexture(emC);
    emTex.wrapS = THREE.RepeatWrapping;
    emTex.wrapT = THREE.RepeatWrapping;
    emTex.anisotropy = 4;
    emTex.colorSpace = THREE.SRGBColorSpace;

    const mat = new THREE.MeshStandardMaterial({
      map: diffTex,
      roughnessMap: roughTex,
      emissiveMap: emTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.38,
      normalMap: s.useNormal || null,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 1.0,
      metalness: s.metalness,
      envMapIntensity: s.envMapIntensity
    });

    out[s.key] = {
      mat,
      tileW: s.tileW,
      tileH: s.tileH,
      mapCol: s.mapCol
    };
  }

  return out;
}

// High-Res Ground-Floor Storefront & Corporate Lobby Podium Materials
function createStorefrontPodiumMaterials(pbrTextures) {
  const podiumSpecs = [
    {
      key: 'boutique',
      wallCol: '#cfc4b2',
      pilasterCol: '#b8ab96',
      mullionCol: '#302923',
      fasciaBg: '#181615',
      metalness: 0.24,
      bays: [
        { sign: 'PONSONBYS', signCol: '#f5d487', winGlow: '#ffe4b5', accent: '#29221c' },
        { sign: 'BEAN MACHINE', signCol: '#a3e635', winGlow: '#ffd494', accent: '#1e3a29' },
        { sign: 'LEOPOLD', signCol: '#f8fafc', winGlow: '#ffebcc', accent: '#27272a' }
      ]
    },
    {
      key: 'commercial',
      wallCol: '#5c2d24',
      pilasterCol: '#47221b',
      mullionCol: '#242930',
      fasciaBg: '#14181f',
      metalness: 0.20,
      bays: [
        { sign: 'BURGER SHOT', signCol: '#fb923c', winGlow: '#ffd28a', accent: '#7c1d1d' },
        { sign: 'CLUCKIN BELL', signCol: '#facc15', winGlow: '#ffe09e', accent: '#4c1d95' },
        { sign: 'UP-N-ATOM', signCol: '#ef4444', winGlow: '#fff0c2', accent: '#1e3a8a' }
      ]
    },
    {
      key: 'financial',
      wallCol: '#2b323c',
      pilasterCol: '#3d4654',
      mullionCol: '#647080',
      fasciaBg: '#0f141c',
      metalness: 0.58,
      bays: [
        { sign: 'MAZE BANK', signCol: '#f87171', winGlow: '#ffe6bd', accent: '#1e293b' },
        { sign: 'FLEECA', signCol: '#4ade80', winGlow: '#d9f99d', accent: '#143322' },
        { sign: 'LOMBANK', signCol: '#38bdf8', winGlow: '#e0f2fe', accent: '#0f2942' }
      ]
    },
    {
      key: 'tech',
      wallCol: '#222832',
      pilasterCol: '#333c4a',
      mullionCol: '#526075',
      fasciaBg: '#0d1117',
      metalness: 0.52,
      bays: [
        { sign: 'LIFEINVADER', signCol: '#f43f5e', winGlow: '#ffe4e6', accent: '#3b0a18' },
        { sign: 'IFRUIT STORE', signCol: '#e2e8f0', winGlow: '#e0f2fe', accent: '#1e293b' },
        { sign: 'ECLIPSE LOUNGE', signCol: '#c084fc', winGlow: '#fae8ff', accent: '#2e1065' }
      ]
    }
  ];

  const out = {};
  for (const ps of podiumSpecs) {
    const cw = 1024;
    const ch = 256;

    const dc = document.createElement('canvas');
    dc.width = cw;
    dc.height = ch;
    const dg = dc.getContext('2d');

    const rc = document.createElement('canvas');
    rc.width = cw;
    rc.height = ch;
    const rg = rc.getContext('2d');

    const ec = document.createElement('canvas');
    ec.width = cw;
    ec.height = ch;
    const eg = ec.getContext('2d');

    dg.fillStyle = ps.wallCol;
    dg.fillRect(0, 0, cw, ch);
    rg.fillStyle = 'rgb(208,208,208)';
    rg.fillRect(0, 0, cw, ch);
    eg.fillStyle = '#000000';
    eg.fillRect(0, 0, cw, ch);

    dg.fillStyle = '#1f2329';
    dg.fillRect(0, ch - 26, cw, 26);
    dg.fillStyle = ps.pilasterCol;
    dg.fillRect(0, 0, cw, 20);

    const nBays = ps.bays.length;
    const bayW = cw / nBays;

    for (let b = 0; b < nBays; b++) {
      const bay = ps.bays[b];
      const x0 = b * bayW;

      dg.fillStyle = ps.pilasterCol;
      dg.fillRect(x0, 0, 26, ch);
      dg.fillRect(x0 + bayW - 26, 0, 26, ch);
      dg.strokeStyle = 'rgba(0,0,0,0.28)';
      dg.lineWidth = 2;
      dg.strokeRect(x0 + 2, 2, 22, ch - 4);

      const fx = x0 + 28;
      const fy = 22;
      const fw = bayW - 56;
      const fh = 44;
      dg.fillStyle = ps.fasciaBg;
      dg.fillRect(fx, fy, fw, fh);
      dg.strokeStyle = ps.mullionCol;
      dg.lineWidth = 3;
      dg.strokeRect(fx, fy, fw, fh);

      dg.fillStyle = bay.signCol;
      dg.font = '900 24px sans-serif';
      dg.textAlign = 'center';
      dg.textBaseline = 'middle';
      dg.fillText(bay.sign, fx + fw / 2, fy + fh / 2 + 1);

      eg.fillStyle = bay.signCol;
      eg.font = '900 24px sans-serif';
      eg.textAlign = 'center';
      eg.textBaseline = 'middle';
      eg.fillText(bay.sign, fx + fw / 2, fy + fh / 2 + 1);

      const wx = fx;
      const wy = 74;
      const ww = fw;
      const wh = ch - 26 - wy;

      rg.fillStyle = 'rgb(34,34,34)';
      rg.fillRect(wx, wy, ww, wh);

      const igrad = dg.createLinearGradient(wx, wy, wx, wy + wh);
      igrad.addColorStop(0.0, '#16202c');
      igrad.addColorStop(0.28, bay.accent);
      igrad.addColorStop(0.68, bay.winGlow);
      igrad.addColorStop(1.0, '#231f1c');
      dg.fillStyle = igrad;
      dg.fillRect(wx, wy, ww, wh);

      dg.fillStyle = bay.winGlow;
      for (let lx = wx + 36; lx < wx + ww - 24; lx += 64) {
        dg.fillRect(lx - 12, wy + 12, 24, 6);
      }
      dg.fillStyle = 'rgba(15,18,24,0.68)';
      dg.fillRect(wx + 8, wy + wh * 0.64, ww * 0.34, wh * 0.36);
      dg.fillRect(wx + ww * 0.64, wy + wh * 0.60, ww * 0.32, wh * 0.40);

      const egrad = eg.createLinearGradient(wx, wy, wx, wy + wh);
      egrad.addColorStop(0.0, 'rgba(0,0,0,0.0)');
      egrad.addColorStop(0.30, bay.winGlow);
      egrad.addColorStop(0.75, bay.winGlow);
      egrad.addColorStop(1.0, 'rgba(0,0,0,0.75)');
      eg.save();
      eg.globalAlpha = 0.55;
      eg.fillStyle = egrad;
      eg.fillRect(wx + 4, wy + 8, ww - 8, wh - 12);
      eg.restore();

      dg.fillStyle = 'rgba(200,230,255,0.12)';
      dg.beginPath();
      dg.moveTo(wx + 12, wy);
      dg.lineTo(wx + 68, wy);
      dg.lineTo(wx + 24, wy + wh);
      dg.lineTo(wx, wy + wh);
      dg.closePath();
      dg.fill();

      dg.strokeStyle = ps.mullionCol;
      dg.lineWidth = 5;
      dg.strokeRect(wx, wy, ww, wh);
      const doorW = 66;
      const doorX = wx + (ww - doorW) / 2;
      dg.strokeRect(doorX, wy + 24, doorW, wh - 24);
      dg.beginPath();
      dg.moveTo(wx + ww / 2, wy + 24);
      dg.lineTo(wx + ww / 2, wy + wh);
      dg.moveTo(wx, wy + 28);
      dg.lineTo(wx + ww, wy + 28);
      dg.stroke();

      dg.fillStyle = '#e2c792';
      dg.fillRect(wx + ww / 2 - 7, wy + wh * 0.52, 3, 24);
      dg.fillRect(wx + ww / 2 + 4, wy + wh * 0.52, 3, 24);

      rg.strokeStyle = 'rgb(165,165,165)';
      rg.lineWidth = 5;
      rg.strokeRect(wx, wy, ww, wh);
    }

    const diffTex = new THREE.CanvasTexture(dc);
    diffTex.wrapS = THREE.RepeatWrapping;
    diffTex.wrapT = THREE.ClampToEdgeWrapping;
    diffTex.anisotropy = 8;
    diffTex.colorSpace = THREE.SRGBColorSpace;

    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.wrapS = THREE.RepeatWrapping;
    roughTex.wrapT = THREE.ClampToEdgeWrapping;
    roughTex.colorSpace = THREE.NoColorSpace;

    const emTex = new THREE.CanvasTexture(ec);
    emTex.wrapS = THREE.RepeatWrapping;
    emTex.wrapT = THREE.ClampToEdgeWrapping;
    emTex.colorSpace = THREE.SRGBColorSpace;

    out[ps.key] = new THREE.MeshStandardMaterial({
      map: diffTex,
      roughnessMap: roughTex,
      emissiveMap: emTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.35,
      normalMap: pbrTextures?.marble?.nor || null,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughness: 1.0,
      metalness: ps.metalness,
      envMapIntensity: 1.35
    });
  }

  return out;
}

function createAwningMaterials() {
  const palettes = [
    ['#7f1d1d', '#f5efe6'],
    ['#14532d', '#e7dec8'],
    ['#1e3a5f', '#f1f5f9'],
    ['#27272a', '#d4af37']
  ];
  return palettes.map(([c1, c2]) => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d');
    for (let x = 0; x < 128; x += 16) {
      g.fillStyle = (x / 16) % 2 === 0 ? c1 : c2;
      g.fillRect(x, 0, 16, 128);
    }
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(0, 108, 128, 20);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.84,
      metalness: 0.04
    });
  });
}

function createBillboardMaterials() {
  const ads = [
    { bg1: '#8b0a1a', bg2: '#1a0508', accent: '#fbbf24', title: 'GROTTI TURISMO R', sub: 'ピュア・イタリアンV12 // LOS METRO MOTORSPORT', tag: 'NEW SUPERCAR' },
    { bg1: '#065f46', bg2: '#022c22', accent: '#a3e635', title: 'SPRUNK EXTREME', sub: '爽快ライムチャージ — 眠らない街の一撃', tag: 'TASTE OF LS' },
    { bg1: '#18181b', bg2: '#09090b', accent: '#f5d08a', title: 'PONSONBYS', sub: 'HAUTE COUTURE & BESPOKE TAILORING // ROCKFORD', tag: 'LUXURY' },
    { bg1: '#4c1d95', bg2: '#1e1b4b', accent: '#f43f5e', title: 'TEQUI-LA-LA', sub: 'VINEWOOD WEST // VIP LOUNGE & LIVE NEON NIGHTS', tag: 'OPEN 24H' },
    { bg1: '#7f1d1d', bg2: '#1c0a0a', accent: '#f87171', title: 'MAZE BANK', sub: 'INVEST IN YOUR FUTURE // PILLBOX FINANCIAL TOWER', tag: 'WEALTH' },
    { bg1: '#881337', bg2: '#1f0812', accent: '#fda4af', title: 'LIFEINVADER', sub: "IT'S NOT TECHNOLOGY, IT'S YOUR LIFE // DOCK IN", tag: 'SOCIAL' },
    { bg1: '#7c2d12', bg2: '#1c1917', accent: '#fb923c', title: 'BURGER SHOT', sub: 'THE HEART-STOPPER 6lb MEGA MEAL // DRIVE-THRU', tag: 'FAST FOOD' },
    { bg1: '#14532d', bg2: '#071f12', accent: '#fde047', title: 'BEAN MACHINE', sub: 'TRIPLE-SHOT ORGANIC ESPRESSO // EVERY CORNER', tag: 'COFFEE' }
  ];

  return ads.map((ad) => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const g = c.getContext('2d');

    const grad = g.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, ad.bg1);
    grad.addColorStop(1, ad.bg2);
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 256);

    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.beginPath();
    g.moveTo(330, 0);
    g.lineTo(435, 0);
    g.lineTo(315, 256);
    g.lineTo(210, 256);
    g.closePath();
    g.fill();

    g.strokeStyle = ad.accent;
    g.lineWidth = 6;
    g.strokeRect(10, 10, 492, 236);

    g.fillStyle = ad.accent;
    g.fillRect(28, 28, 156, 34);
    g.fillStyle = '#090b10';
    g.font = 'bold 18px sans-serif';
    g.fillText(ad.tag, 38, 51);

    g.fillStyle = '#ffffff';
    g.font = '900 44px sans-serif';
    g.fillText(ad.title, 28, 132);

    g.fillStyle = ad.accent;
    g.font = 'bold 19px sans-serif';
    g.fillText(ad.sub, 28, 188);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;

    return new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.1
    });
  });
}

// ----------------------------------------------------------------------------
// Photorealistic LA Multi-Lane PBR Asphalt (ZERO Sine-Wave Crack Lines!)
// ----------------------------------------------------------------------------
function createUrbanAsphaltTextures(asphaltPbr) {
  const size = 1024;
  const dc = document.createElement('canvas');
  dc.width = size;
  dc.height = size;
  const dg = dc.getContext('2d');

  const rc = document.createElement('canvas');
  rc.width = size;
  rc.height = size;
  const rg = rc.getContext('2d');

  // Authentic sun-baked Los Angeles charcoal mineral asphalt base
  dg.fillStyle = '#2e3137';
  dg.fillRect(0, 0, size, size);
  rg.fillStyle = 'rgb(212,212,212)';
  rg.fillRect(0, 0, size, size);

  // Tile real Poly Haven asphalt_02 4x4 across the 24m avenue width (1 tile = 6m x 6m fine aggregate!)
  const srcDiff = asphaltPbr?.diff?.image;
  const tileSub = size / 4;
  if (srcDiff && (srcDiff.width || srcDiff.videoWidth)) {
    try {
      dg.globalAlpha = 0.76;
      for (let ty = 0; ty < 4; ty++) {
        for (let tx = 0; tx < 4; tx++) {
          dg.drawImage(srcDiff, tx * tileSub, ty * tileSub, tileSub, tileSub);
        }
      }
      dg.globalAlpha = 1.0;
      // Darken slightly to rich California arterial asphalt tone
      dg.fillStyle = 'rgba(24, 27, 33, 0.28)';
      dg.fillRect(0, 0, size, size);
    } catch (_) {
      dg.globalAlpha = 1.0;
    }
  }

  const srcRough = asphaltPbr?.rough?.image;
  if (srcRough && (srcRough.width || srcRough.videoWidth)) {
    try {
      rg.globalAlpha = 0.65;
      for (let ty = 0; ty < 4; ty++) {
        for (let tx = 0; tx < 4; tx++) {
          rg.drawImage(srcRough, tx * tileSub, ty * tileSub, tileSub, tileSub);
        }
      }
      rg.globalAlpha = 1.0;
    } catch (_) {
      rg.globalAlpha = 1.0;
    }
  }

  const rng = mulberry32(441122);
  // Micro-mineral quartz & basalt aggregate speckle
  for (let i = 0; i < 24000; i++) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const bright = rng() > 0.54;
    dg.fillStyle = bright ? 'rgba(218,222,230,0.05)' : 'rgba(10,12,16,0.075)';
    dg.fillRect(x, y, 2, 2);
  }

  // Subtle concrete curb-gutter dust aprons along outer road edges (u < 0.045, u > 0.955)
  for (const [gx0, gx1, dir] of [[0, 48, 1], [size - 48, size, -1]]) {
    const gGrad = dg.createLinearGradient(dir > 0 ? gx0 : gx1, 0, dir > 0 ? gx1 : gx0, 0);
    gGrad.addColorStop(0.0, 'rgba(148, 142, 132, 0.22)');
    gGrad.addColorStop(0.55, 'rgba(120, 116, 110, 0.08)');
    gGrad.addColorStop(1.0, 'rgba(120, 116, 110, 0.0)');
    dg.fillStyle = gGrad;
    dg.fillRect(gx0, 0, 48, size);
  }

  // 4 Traffic Lanes across 24m road -> Lane centers at u = 0.125, 0.375, 0.625, 0.875
  // Each lane has TWO realistic rubber-darkened wheel tracks (+/-0.95m -> +/-40px) + subtle center oil drip band!
  const laneCenters = [size * 0.125, size * 0.375, size * 0.625, size * 0.875];
  for (const lc of laneCenters) {
    // Subtle center-of-lane oil & exhaust darkening
    const oilGrad = dg.createLinearGradient(lc - 24, 0, lc + 24, 0);
    oilGrad.addColorStop(0.0, 'rgba(10,12,15,0.0)');
    oilGrad.addColorStop(0.5, 'rgba(10,12,15,0.11)');
    oilGrad.addColorStop(1.0, 'rgba(10,12,15,0.0)');
    dg.fillStyle = oilGrad;
    dg.fillRect(lc - 24, 0, 48, size);

    // Twin wheel-path tracks (left & right tires) with natural specular polish (roughness ~172, NEVER mirror-cyan!)
    for (const wheelOff of [-40, 40]) {
      const wx = lc + wheelOff;
      const wGrad = dg.createLinearGradient(wx - 36, 0, wx + 36, 0);
      wGrad.addColorStop(0.0, 'rgba(12,14,18,0.0)');
      wGrad.addColorStop(0.35, 'rgba(12,14,18,0.15)');
      wGrad.addColorStop(0.5, 'rgba(12,14,18,0.22)');
      wGrad.addColorStop(0.65, 'rgba(12,14,18,0.15)');
      wGrad.addColorStop(1.0, 'rgba(12,14,18,0.0)');
      dg.fillStyle = wGrad;
      dg.fillRect(wx - 36, 0, 72, size);

      const rGrad = rg.createLinearGradient(wx - 32, 0, wx + 32, 0);
      rGrad.addColorStop(0.0, 'rgba(176,176,176,0.0)');
      rGrad.addColorStop(0.5, 'rgba(170,170,170,0.52)');
      rGrad.addColorStop(1.0, 'rgba(176,176,176,0.0)');
      rg.fillStyle = rGrad;
      rg.fillRect(wx - 32, 0, 64, size);
    }
  }

  // Very subtle straight paving-machine longitudinal roller joint at lane dividers (straight, crisp, matte)
  for (const jx of [size * 0.25, size * 0.5, size * 0.75]) {
    dg.fillStyle = 'rgba(16, 18, 22, 0.16)';
    dg.fillRect(jx - 1, 0, 2, size);
  }

  // Isotropic Intersection Asphalt Texture (so 4-way intersections blend seamlessly without directional stripes!)
  const ic = document.createElement('canvas');
  ic.width = 512;
  ic.height = 512;
  const ig = ic.getContext('2d');
  ig.fillStyle = '#2c2f35';
  ig.fillRect(0, 0, 512, 512);
  if (srcDiff && (srcDiff.width || srcDiff.videoWidth)) {
    try {
      ig.globalAlpha = 0.76;
      for (let ty = 0; ty < 2; ty++) {
        for (let tx = 0; tx < 2; tx++) {
          ig.drawImage(srcDiff, tx * 256, ty * 256, 256, 256);
        }
      }
      ig.globalAlpha = 1.0;
      ig.fillStyle = 'rgba(20, 23, 28, 0.30)';
      ig.fillRect(0, 0, 512, 512);
    } catch (_) {
      ig.globalAlpha = 1.0;
    }
  }
  for (let i = 0; i < 8000; i++) {
    const x = Math.floor(rng() * 512);
    const y = Math.floor(rng() * 512);
    ig.fillStyle = rng() > 0.52 ? 'rgba(215,220,228,0.045)' : 'rgba(10,12,16,0.075)';
    ig.fillRect(x, y, 2, 2);
  }
  const boxWear = ig.createRadialGradient(256, 256, 24, 256, 256, 235);
  boxWear.addColorStop(0.0, 'rgba(12,14,18,0.22)');
  boxWear.addColorStop(0.65, 'rgba(12,14,18,0.12)');
  boxWear.addColorStop(1.0, 'rgba(12,14,18,0.0)');
  ig.fillStyle = boxWear;
  ig.fillRect(0, 0, 512, 512);

  const diff = new THREE.CanvasTexture(dc);
  diff.wrapS = THREE.RepeatWrapping;
  diff.wrapT = THREE.RepeatWrapping;
  diff.anisotropy = 8;
  diff.colorSpace = THREE.SRGBColorSpace;

  const rough = new THREE.CanvasTexture(rc);
  rough.wrapS = THREE.RepeatWrapping;
  rough.wrapT = THREE.RepeatWrapping;
  rough.anisotropy = 4;
  rough.colorSpace = THREE.NoColorSpace;

  const interDiff = new THREE.CanvasTexture(ic);
  interDiff.wrapS = THREE.RepeatWrapping;
  interDiff.wrapT = THREE.RepeatWrapping;
  interDiff.anisotropy = 8;
  interDiff.colorSpace = THREE.SRGBColorSpace;

  return { diff, rough, interDiff };
}

function createIntersectionSkidTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);

  g.lineCap = 'round';
  // Twin curved cornering & braking tire marks across intersection asphalt
  const drawTwinArc = (cx, cy, rad, a0, a1, alpha) => {
    for (const dr of [-13, 13]) {
      g.strokeStyle = `rgba(10, 12, 16, ${alpha})`;
      g.lineWidth = 5.5;
      g.beginPath();
      g.arc(cx, cy, rad + dr, a0, a1);
      g.stroke();
    }
  };
  drawTwinArc(26, 26, 152, 0.08, 1.48, 0.28);
  drawTwinArc(230, 230, 146, Math.PI + 0.10, Math.PI + 1.45, 0.24);

  // Straight heavy braking tire scuffs
  for (const bx of [86, 112]) {
    const lGrad = g.createLinearGradient(0, 24, 0, 225);
    lGrad.addColorStop(0.0, 'rgba(10,12,16,0.0)');
    lGrad.addColorStop(0.35, 'rgba(10,12,16,0.26)');
    lGrad.addColorStop(0.85, 'rgba(10,12,16,0.18)');
    lGrad.addColorStop(1.0, 'rgba(10,12,16,0.0)');
    g.fillStyle = lGrad;
    g.fillRect(bx, 24, 5, 200);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWornPaintTexture(baseHex = '#ebeef2') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = baseHex;
  g.fillRect(0, 0, 256, 256);
  const rng = mulberry32(77331);
  // Realistic thermoplastic road-marking wear & micro-asphalt grain peeking through
  for (let i = 0; i < 1800; i++) {
    const dark = rng() > 0.34;
    g.fillStyle = dark ? 'rgba(38,42,50,0.18)' : 'rgba(255,255,255,0.10)';
    g.fillRect(Math.floor(rng() * 256), Math.floor(rng() * 256), 2 + Math.floor(rng() * 3), 5 + Math.floor(rng() * 8));
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStormGrateTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#242830';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#4b5362';
  g.lineWidth = 8;
  g.strokeRect(4, 4, 120, 120);
  g.fillStyle = '#090b0f';
  for (let y = 18; y <= 102; y += 16) {
    g.fillRect(16, y, 42, 9);
    g.fillRect(70, y, 42, 9);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createManholeTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);

  const half = size / 2;
  // Dark bitumen collar ring around cast-iron rim
  const collar = g.createRadialGradient(half, half, 96, half, half, 126);
  collar.addColorStop(0.0, 'rgba(16,18,22,0.85)');
  collar.addColorStop(0.75, 'rgba(20,22,28,0.45)');
  collar.addColorStop(1.0, 'rgba(20,22,28,0.0)');
  g.fillStyle = collar;
  g.beginPath();
  g.arc(half, half, 126, 0, Math.PI * 2);
  g.fill();

  // Heavy cast-iron cover disc
  g.fillStyle = '#333840';
  g.beginPath();
  g.arc(half, half, 104, 0, Math.PI * 2);
  g.fill();

  // Polished steel outer rim bevel
  g.strokeStyle = '#68707d';
  g.lineWidth = 8;
  g.beginPath();
  g.arc(half, half, 98, 0, Math.PI * 2);
  g.stroke();

  g.strokeStyle = '#1d2026';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(half, half, 86, 0, Math.PI * 2);
  g.stroke();

  // Waffle tread pattern clipped inside inner circle
  g.save();
  g.beginPath();
  g.arc(half, half, 82, 0, Math.PI * 2);
  g.clip();
  g.strokeStyle = '#1b1e24';
  g.lineWidth = 5;
  for (let i = -84; i <= 84; i += 18) {
    g.beginPath();
    g.moveTo(half - 84, half + i);
    g.lineTo(half + 84, half + i);
    g.stroke();
    g.beginPath();
    g.moveTo(half + i, half - 84);
    g.lineTo(half + i, half + 84);
    g.stroke();
  }
  g.restore();

  // Center DWP badgeboss + pick holes
  g.fillStyle = '#454c59';
  g.beginPath();
  g.arc(half, half, 26, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#0d0f14';
  g.beginPath();
  g.arc(half - 76, half, 5, 0, Math.PI * 2);
  g.arc(half + 76, half, 5, 0, Math.PI * 2);
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ----------------------------------------------------------------------------
// AAA California Hollywood Hills Chaparral + Granite Strata & Normal Map
// ----------------------------------------------------------------------------
function createChaparralTerrainTextures() {
  const size = 512;
  const dc = document.createElement('canvas');
  dc.width = size;
  dc.height = size;
  const dg = dc.getContext('2d');

  const hField = new Float32Array(size * size);
  hField.fill(0.5);

  // Warm sun-baked California decomposed granite & dry chaparral substrate
  dg.fillStyle = '#a39780';
  dg.fillRect(0, 0, size, size);

  const rng = mulberry32(80551);

  const addHeightPatch = (x0, y0, w, h, delta) => {
    const ix0 = Math.floor(x0);
    const iy0 = Math.floor(y0);
    const iw = Math.max(1, Math.floor(w));
    const ih = Math.max(1, Math.floor(h));
    for (let dy = 0; dy < ih; dy++) {
      const yy = (iy0 + dy + size) % size;
      const row = yy * size;
      for (let dx = 0; dx < iw; dx++) {
        const xx = (ix0 + dx + size) % size;
        hField[row + xx] = THREE.MathUtils.clamp(hField[row + xx] + delta, 0, 1);
      }
    }
  };

  // Fractured granite ledges & decomposed sandstone fire-trail bands
  for (let i = 0; i < 520; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const w = 12 + rng() * 44;
    const h = 5 + rng() * 16;
    const isRock = rng() > 0.42;
    dg.fillStyle = isRock ? 'rgba(186,181,173,0.30)' : 'rgba(176,148,108,0.26)';
    dg.fillRect(x, y, w, h);
    addHeightPatch(x, y, w, h, isRock ? 0.12 : -0.06);
  }

  // California coastal sagebrush, chaparral scrub & dry golden wild oat clusters
  for (let i = 0; i < 3200; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rad = 2.2 + rng() * 7.8;
    const v = rng();
    dg.fillStyle =
      v < 0.44
        ? 'rgba(62, 82, 48, 0.36)'
        : v < 0.76
          ? 'rgba(88, 102, 58, 0.30)'
          : 'rgba(164, 144, 96, 0.30)';
    dg.beginPath();
    dg.arc(cx, cy, rad, 0, Math.PI * 2);
    dg.fill();
    addHeightPatch(cx - rad * 0.6, cy - rad * 0.6, rad * 1.2, rad * 1.2, v < 0.76 ? 0.08 : 0.02);
  }

  // Crisp granite fault striations & erosion gullies
  dg.strokeStyle = 'rgba(44,41,36,0.28)';
  dg.lineWidth = 1.6;
  for (let i = 0; i < 130; i++) {
    const sx = rng() * size;
    const sy = rng() * size;
    const ex = sx + (rng() - 0.35) * 54;
    const ey = sy + (rng() - 0.5) * 28;
    dg.beginPath();
    dg.moveTo(sx, sy);
    dg.lineTo(ex, ey);
    dg.stroke();
  }

  // Build crisp tangent-space normal map from hField
  const normData = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yp = ((y + 1) % size) * size;
    const yr = y * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (hField[yr + xp] - hField[yr + xm]) * 2.8;
      const dy = (hField[yp + x] - hField[ym + x]) * 2.8;
      const inv = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);
      const idx = (yr + x) * 4;
      normData[idx] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      normData[idx + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      normData[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normData[idx + 3] = 255;
    }
  }

  const diffTex = new THREE.CanvasTexture(dc);
  diffTex.wrapS = THREE.RepeatWrapping;
  diffTex.wrapT = THREE.RepeatWrapping;
  diffTex.anisotropy = 8;
  diffTex.colorSpace = THREE.SRGBColorSpace;

  const normalTex = new THREE.DataTexture(normData, size, size, THREE.RGBAFormat);
  normalTex.wrapS = THREE.RepeatWrapping;
  normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.anisotropy = 4;
  normalTex.colorSpace = THREE.NoColorSpace;
  normalTex.needsUpdate = true;

  return { diffTex, normalTex };
}

function createBeachSandTextures() {
  const size = 256;
  const dc = document.createElement('canvas');
  dc.width = size;
  dc.height = size;
  const dg = dc.getContext('2d');

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bg = bc.getContext('2d');

  dg.fillStyle = '#f2e6d0';
  dg.fillRect(0, 0, size, size);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, size, size);

  const rng = mulberry32(31055);
  // Subtle wind-blown beach sand ripples
  for (let y = 0; y < size; y += 6) {
    dg.fillStyle = 'rgba(180, 154, 118, 0.12)';
    dg.fillRect(0, y, size, 2);
    bg.fillStyle = '#9c9c9c';
    bg.fillRect(0, y, size, 2);
    bg.fillStyle = '#686868';
    bg.fillRect(0, y + 2, size, 2);
  }
  for (let i = 0; i < 4500; i++) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    dg.fillStyle = rng() > 0.5 ? 'rgba(255,252,245,0.16)' : 'rgba(145,118,82,0.14)';
    dg.fillRect(x, y, 2, 2);
  }

  const diffTex = new THREE.CanvasTexture(dc);
  diffTex.wrapS = THREE.RepeatWrapping;
  diffTex.wrapT = THREE.RepeatWrapping;
  diffTex.anisotropy = 4;
  diffTex.colorSpace = THREE.SRGBColorSpace;

  const bumpTex = new THREE.CanvasTexture(bc);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.colorSpace = THREE.NoColorSpace;

  return { diffTex, bumpTex };
}

function createSurfFoamTexture() {
  const cw = 256;
  const ch = 512;
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const g = c.getContext('2d');
  g.clearRect(0, 0, cw, ch);

  const rng = mulberry32(99012);
  // Leading breaking wave crest along right side (+X shoreward) with scalloped organic wave curve
  for (let y = 0; y < ch; y++) {
    const v = (y / ch) * Math.PI * 2;
    const scallop = Math.sin(v * 3.0) * 18 + Math.cos(v * 7.0 + 1.1) * 9;
    const crestX = 198 + scallop;

    const rowGrad = g.createLinearGradient(12, y, Math.min(cw, crestX + 26), y);
    rowGrad.addColorStop(0.0, 'rgba(225, 248, 255, 0.0)');
    rowGrad.addColorStop(0.28, 'rgba(225, 248, 255, 0.22)');
    rowGrad.addColorStop(0.68, 'rgba(242, 252, 255, 0.62)');
    rowGrad.addColorStop(0.88, 'rgba(255, 255, 255, 0.96)');
    rowGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    g.fillStyle = rowGrad;
    g.fillRect(12, y, Math.min(cw - 12, crestX + 26), 1.5);
  }

  // Cellular lacy seafoam bubbles in trailing surf wash
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 420; i++) {
    const bx = 18 + rng() * 155;
    const by = rng() * ch;
    const br = 3 + rng() * 11 * (1 - bx / 210);
    g.fillStyle = `rgba(0,0,0,${0.25 + rng() * 0.42})`;
    g.beginPath();
    g.arc(bx, by, br, 0, Math.PI * 2);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPierPlankTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#7d5a3e';
  g.fillRect(0, 0, 256, 256);
  const rng = mulberry32(51234);
  for (let y = 0; y < 256; y += 16) {
    const tone = Math.floor((rng() - 0.5) * 22);
    g.fillStyle = `rgb(${122 + tone}, ${88 + Math.floor(tone * 0.7)}, ${62 + Math.floor(tone * 0.5)})`;
    g.fillRect(0, y, 256, 14);
    g.fillStyle = 'rgba(28, 18, 12, 0.55)';
    g.fillRect(0, y + 14, 256, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPierNeonArchTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');

  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#190b2e');
  grad.addColorStop(1, '#090d1c');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 256);

  g.strokeStyle = '#38bdf8';
  g.lineWidth = 10;
  g.strokeRect(14, 14, 996, 228);

  g.strokeStyle = '#f43f5e';
  g.lineWidth = 5;
  g.strokeRect(28, 28, 968, 200);

  g.fillStyle = '#fde047';
  g.font = '900 72px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('DEL PERRO PLEASURE PIER', 512, 104);

  g.fillStyle = '#38bdf8';
  g.font = '800 30px sans-serif';
  g.fillText('VESPUCCI BEACHFRONT  ★  FERRIS WHEEL & AMUSEMENTS', 512, 178);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createLifeguardSidingTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  // Iconic Vespucci / LA County Lifeguard Tower coastal powder sky-blue clapboard siding
  g.fillStyle = '#7cc8eb';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(0, y, 256, 3);
    g.fillStyle = 'rgba(18,58,84,0.22)';
    g.fillRect(0, y + 13, 256, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createUmbrellaCanopyTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  // Alternating crisp white & full-tint stripes so instanceColor creates rich striped umbrellas!
  for (let x = 0; x < 256; x += 32) {
    g.fillStyle = (x / 32) % 2 === 0 ? '#ffffff' : '#d8dde6';
    g.fillRect(x, 0, 32, 256);
  }
  // White valance trim near bottom edge
  g.fillStyle = '#ffffff';
  g.fillRect(0, 224, 256, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRadialGlowTexture(rCol = '255,214,150', soft = true) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 2, half, half, half);
  if (soft) {
    grad.addColorStop(0.0, `rgba(${rCol}, 0.85)`);
    grad.addColorStop(0.35, `rgba(${rCol}, 0.35)`);
    grad.addColorStop(0.72, `rgba(${rCol}, 0.08)`);
    grad.addColorStop(1.0, `rgba(${rCol}, 0.0)`);
  } else {
    grad.addColorStop(0.0, `rgba(${rCol}, 0.95)`);
    grad.addColorStop(0.5, `rgba(${rCol}, 0.45)`);
    grad.addColorStop(1.0, `rgba(${rCol}, 0.0)`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createOceanNormalTexture() {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;

  const heightAt = (u, v) => {
    let h = 0;
    h += Math.sin(u * tau * 3.0 + v * tau * 1.0) * 0.36;
    h += Math.sin(u * tau * 6.0 - v * tau * 4.0 + 1.3) * 0.22;
    h += Math.cos(u * tau * 11.0 + v * tau * 8.0 + 2.1) * 0.13;
    h += Math.sin(u * tau * 19.0 - v * tau * 15.0 + 0.7) * 0.07;
    h += Math.cos(u * tau * 29.0 + v * tau * 23.0) * 0.035;
    return h;
  };

  const eps = 1 / size;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const dx = (heightAt(u + eps, v) - heightAt(u - eps, v)) * 2.1;
      const dy = (heightAt(u, v + eps) - heightAt(u, v - eps)) * 2.1;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);
      const nx = (-dx * invLen * 0.5 + 0.5) * 255;
      const ny = (-dy * invLen * 0.5 + 0.5) * 255;
      const nz = (invLen * 0.5 + 0.5) * 255;
      const idx = (y * size + x) * 4;
      data[idx] = nx;
      data[idx + 1] = ny;
      data[idx + 2] = nz;
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createRampDeckTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');

  g.fillStyle = '#262b33';
  g.fillRect(0, 0, 256, 512);

  g.fillStyle = '#363d49';
  for (let y = 0; y < 512; y += 16) {
    g.fillRect(20, y, 216, 6);
  }

  g.fillStyle = '#facc15';
  g.fillRect(0, 0, 22, 512);
  g.fillRect(234, 0, 22, 512);

  for (let y = 32; y < 490; y += 76) {
    g.strokeStyle = '#facc15';
    g.lineWidth = 14;
    g.beginPath();
    g.moveTo(46, y + 36);
    g.lineTo(128, y);
    g.lineTo(210, y + 36);
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createDampPuddleTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);

  const grad = g.createRadialGradient(128, 128, 12, 128, 128, 120);
  grad.addColorStop(0.0, 'rgba(18, 22, 30, 0.72)');
  grad.addColorStop(0.55, 'rgba(20, 25, 34, 0.42)');
  grad.addColorStop(1.0, 'rgba(20, 25, 34, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ----------------------------------------------------------------------------
// Realistic California Washingtonia Palm Textures & Instanced Geometry Builders
// ----------------------------------------------------------------------------
function createPalmBarkTextures() {
  const cw = 256;
  const ch = 512;

  const dc = document.createElement('canvas');
  dc.width = cw;
  dc.height = ch;
  const dg = dc.getContext('2d');

  const bc = document.createElement('canvas');
  bc.width = cw;
  bc.height = ch;
  const bg = bc.getContext('2d');

  dg.fillStyle = '#746557';
  dg.fillRect(0, 0, cw, ch);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, cw, ch);

  const rng = mulberry32(60619);

  for (let y = 0; y < ch; y += 11) {
    const wave = Math.sin(y * 0.17) * 2;
    dg.fillStyle = 'rgba(56, 46, 38, 0.55)';
    dg.fillRect(0, y + wave, cw, 3);
    dg.fillStyle = 'rgba(148, 134, 118, 0.36)';
    dg.fillRect(0, y + wave + 3, cw, 2.5);

    bg.fillStyle = '#383838';
    bg.fillRect(0, y + wave, cw, 3);
    bg.fillStyle = '#c8c8c8';
    bg.fillRect(0, y + wave + 3, cw, 4);
  }

  dg.lineWidth = 1.2;
  for (let i = 0; i < 1600; i++) {
    const x = rng() * cw;
    const y = rng() * ch;
    const len = 8 + rng() * 18;
    const dx = (rng() - 0.5) * 6;
    dg.strokeStyle = rng() > 0.48 ? 'rgba(162,148,132,0.22)' : 'rgba(48,39,32,0.26)';
    dg.beginPath();
    dg.moveTo(x, y);
    dg.lineTo(x + dx, y + len);
    dg.stroke();
  }

  const diffTex = new THREE.CanvasTexture(dc);
  diffTex.wrapS = THREE.RepeatWrapping;
  diffTex.wrapT = THREE.RepeatWrapping;
  diffTex.repeat.set(1, 3);
  diffTex.anisotropy = 4;
  diffTex.colorSpace = THREE.SRGBColorSpace;

  const bumpTex = new THREE.CanvasTexture(bc);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.repeat.set(1, 3);
  bumpTex.colorSpace = THREE.NoColorSpace;

  return { diffTex, bumpTex };
}

function createPalmFrondTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);

  const cx = size / 2;
  g.fillStyle = '#cbd5a8';
  g.beginPath();
  g.moveTo(cx - 9, size);
  g.lineTo(cx + 9, size);
  g.lineTo(cx + 2, 10);
  g.lineTo(cx - 2, 10);
  g.closePath();
  g.fill();

  const numPairs = 34;
  for (let i = 0; i < numPairs; i++) {
    const t = i / (numPairs - 1);
    const sy = size - 18 - t * (size - 34);
    const spanProfile = Math.sin(Math.min(1, t * 1.06 + 0.08) * Math.PI);
    const leafW = (44 + spanProfile * 188) * (1 - t * 0.18);
    const tipSweep = 22 + t * 28;
    const thick = Math.max(5.5, 13.5 * (1 - t * 0.42));

    for (const side of [-1, 1]) {
      const grad = g.createLinearGradient(cx, sy, cx + side * leafW, sy - tipSweep);
      grad.addColorStop(0.0, '#dce3be');
      grad.addColorStop(0.45, '#eef2dc');
      grad.addColorStop(1.0, '#cfd6aa');
      g.fillStyle = grad;

      g.beginPath();
      g.moveTo(cx + side * 2, sy + thick * 0.5);
      g.quadraticCurveTo(
        cx + side * leafW * 0.54,
        sy - tipSweep * 0.55 - thick * 0.45,
        cx + side * leafW,
        sy - tipSweep + (i % 2) * 5
      );
      g.quadraticCurveTo(
        cx + side * leafW * 0.52,
        sy - tipSweep * 0.35 + thick * 0.55,
        cx + side * 2,
        sy - thick * 0.45
      );
      g.closePath();
      g.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildCurvedPalmTrunkGeo() {
  const segsY = 11;
  const radSegs = 8;
  const height = 10.8;
  const geo = new THREE.CylinderGeometry(0.18, 0.43, height, radSegs, segsY, false);
  geo.translate(0, height / 2, 0);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp(y / height, 0, 1);
    const curveX = Math.sin(t * Math.PI * 0.86) * 0.68;
    const curveZ = Math.pow(Math.max(0, t), 1.6) * 0.35;
    const flare = t < 0.08 ? 1.0 + (0.08 - t) * 1.8 : 1.0;
    const ringScale = (1.0 + Math.sin(t * 46.0) * 0.045) * flare;
    pos.setX(i, pos.getX(i) * ringScale + curveX);
    pos.setZ(i, pos.getZ(i) * ringScale + curveZ);
  }
  geo.computeVertexNormals();
  return {
    geo,
    tipOffset: new THREE.Vector3(Math.sin(Math.PI * 0.86) * 0.68, height - 0.15, 0.35)
  };
}

function buildPalmCoconutClusterGeo() {
  const parts = [];
  for (let c = 0; c < 5; c++) {
    const a = (c / 5) * Math.PI * 2;
    parts.push(
      makeTransformedSphere(
        0.19,
        7,
        6,
        Math.cos(a) * 0.28,
        -0.16 - (c % 2) * 0.10,
        Math.sin(a) * 0.28,
        0.92,
        1.15,
        0.92
      )
    );
  }
  return mergePartGeos(parts);
}

function buildPalmCrownGeo() {
  const parts = [];
  const tmpCol = new THREE.Color();
  const cHubGreen = new THREE.Color(0x527a34);
  const cMidEmerald = new THREE.Color(0x3a6b29);
  const cSunOlive = new THREE.Color(0x6d7d34);
  const cYoungShoot = new THREE.Color(0x598a38);
  const cSkirtTop = new THREE.Color(0xa68b5b);
  const cSkirtTip = new THREE.Color(0x735b3a);

  const pushColoredPart = (nonIdx, colorFn) => {
    const p = nonIdx.attributes.position;
    const cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      colorFn(i, p, tmpCol);
      cols[i * 3] = tmpCol.r;
      cols[i * 3 + 1] = tmpCol.g;
      cols[i * 3 + 2] = tmpCol.b;
    }
    nonIdx.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    nonIdx.computeVertexNormals();
    parts.push(nonIdx);
  };

  const frondCount = 15;
  for (let f = 0; f < frondCount; f++) {
    const tier = f < 5 ? 0 : f < 10 ? 1 : 2;
    const yaw = (f / frondCount) * Math.PI * 2 + tier * 0.31;
    const len = tier === 0 ? 3.35 : tier === 1 ? 4.35 : 4.15;
    const width = tier === 0 ? 1.05 : 1.32;
    const blade = new THREE.PlaneGeometry(width, len, 4, 6);
    blade.translate(0, len / 2, 0);

    const pos = blade.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const s = THREE.MathUtils.clamp(y / len, 0, 1);
      const taper = Math.sin(Math.min(1, s * 1.08 + 0.05) * Math.PI) * 0.95 + 0.14 * (1 - s);
      const vx = x * taper;
      const reach = Math.max(0, y) * (tier === 0 ? 0.72 : tier === 1 ? 0.94 : 0.88);
      const archUp = tier === 0 ? 1.65 : tier === 1 ? 1.05 : 0.55;
      const droop = tier === 0 ? 0.75 : tier === 1 ? 1.65 : 2.25;
      const vFold = -Math.abs(x / (width * 0.5)) * 0.24 * Math.sin(s * Math.PI);
      const lift =
        archUp * Math.sin(s * Math.PI * 0.66) -
        Math.pow(Math.max(0, s), 2.05) * droop +
        vFold;
      pos.setXYZ(i, vx, lift, reach);
    }
    blade.rotateY(yaw);

    const nonIdx = blade.toNonIndexed();
    blade.dispose();
    const nUv = nonIdx.attributes.uv;
    pushColoredPart(nonIdx, (idx, _p, outCol) => {
      const s = THREE.MathUtils.clamp(nUv.getY(idx), 0, 1);
      if (tier === 0) {
        outCol.lerpColors(cHubGreen, cYoungShoot, s);
      } else if (s < 0.58) {
        outCol.lerpColors(cHubGreen, cMidEmerald, s / 0.58);
      } else {
        outCol.lerpColors(cMidEmerald, cSunOlive, (s - 0.58) / 0.42);
      }
      if (tier === 2) outCol.multiplyScalar(0.90);
    });
  }

  const skirtCount = 9;
  for (let k = 0; k < skirtCount; k++) {
    const yaw = (k / skirtCount) * Math.PI * 2 + 0.19;
    const sLen = 1.95 + (k % 3) * 0.28;
    const sWid = 0.92;
    const deadBlade = new THREE.PlaneGeometry(sWid, sLen, 2, 4);
    deadBlade.translate(0, sLen / 2, 0);
    const dPos = deadBlade.attributes.position;
    for (let i = 0; i < dPos.count; i++) {
      const x = dPos.getX(i);
      const y = dPos.getY(i);
      const s = THREE.MathUtils.clamp(y / sLen, 0, 1);
      const vx = x * (0.55 + 0.45 * Math.sin(s * Math.PI * 0.85));
      const reach = 0.34 + Math.sin(s * Math.PI * 0.72) * 0.52 * (1 - s * 0.35);
      const lift = -0.10 - s * sLen * 0.88;
      dPos.setXYZ(i, vx, lift, reach);
    }
    deadBlade.rotateY(yaw);
    const nonIdx = deadBlade.toNonIndexed();
    deadBlade.dispose();
    const nUv = nonIdx.attributes.uv;
    pushColoredPart(nonIdx, (idx, _p, outCol) => {
      const s = THREE.MathUtils.clamp(nUv.getY(idx), 0, 1);
      outCol.lerpColors(cSkirtTop, cSkirtTip, s);
    });
  }

  return mergePartGeos(parts, true);
}

// ----------------------------------------------------------------------------
// 3D Wedge Stunt Ramp Geometry Builder
// ----------------------------------------------------------------------------
function buildWedgeRampGeo(w, l, h) {
  const hw = w / 2;
  const hl = l / 2;
  const positions = new Float32Array([
    -hw, 0, -hl,   hw, 0, -hl,   hw, h,  hl,
    -hw, 0, -hl,   hw, h,  hl,  -hw, h,  hl,
     hw, 0,  hl,  -hw, 0,  hl,  -hw, h,  hl,
     hw, 0,  hl,  -hw, h,  hl,   hw, h,  hl,
    -hw, 0,  hl,  -hw, 0, -hl,  -hw, h,  hl,
     hw, 0, -hl,   hw, 0,  hl,   hw, h,  hl
  ]);

  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 0.3,
    0, 0,  1, 0.3, 0, 0.3,
    0, 0,  1, 0,  0, 0.3,
    0, 0,  1, 0,  1, 0.3
  ]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return sanitizeGeometryAttributes(geo);
}

// ----------------------------------------------------------------------------
// Giant 3D "LOS METRO" Vinewood Landmark Sign Builders (Merged Into 2 Draw Calls!)
// ----------------------------------------------------------------------------
function createSignMetalTextures() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');

  // Crisp painted white corrugated/paneled sheet metal
  const dGrad = g.createLinearGradient(0, 512, 0, 0);
  dGrad.addColorStop(0.0, '#ffffff');
  dGrad.addColorStop(0.65, '#f6f8fb');
  dGrad.addColorStop(1.0, '#e9eef5');
  g.fillStyle = dGrad;
  g.fillRect(0, 0, 256, 512);

  // Subtle horizontal sheet-metal seam lines
  g.fillStyle = 'rgba(95, 108, 126, 0.16)';
  for (let y = 32; y < 512; y += 48) {
    g.fillRect(0, y, 256, 2);
  }

  // Emissive map: warm halogen ground-uplight gradient (brightest from bottom -> natural top falloff)
  const ec = document.createElement('canvas');
  ec.width = 256;
  ec.height = 512;
  const eg = ec.getContext('2d');
  const eGrad = eg.createLinearGradient(0, 512, 0, 0);
  eGrad.addColorStop(0.0, '#fff7e2');
  eGrad.addColorStop(0.45, '#fff3d6');
  eGrad.addColorStop(0.85, '#e8dcc4');
  eGrad.addColorStop(1.0, '#cfc2aa');
  eg.fillStyle = eGrad;
  eg.fillRect(0, 0, 256, 512);

  const diffTex = new THREE.CanvasTexture(c);
  diffTex.colorSpace = THREE.SRGBColorSpace;
  const emTex = new THREE.CanvasTexture(ec);
  emTex.colorSpace = THREE.SRGBColorSpace;
  return { diffTex, emTex };
}

function createUplightConeTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 256);

  // Bright at bottom fixture (y=256), fanning softly upward & fading cleanly to 0 at top (y=0)
  for (let y = 0; y < 256; y++) {
    const v = y / 255; // 0 top -> 1 bottom
    const axial = Math.pow(v, 1.55) * Math.sin(Math.min(1, (1 - v) * 6.0) * Math.PI * 0.5);
    const halfW = 58 - v * 34;
    const rg = g.createLinearGradient(64 - halfW, y, 64 + halfW, y);
    rg.addColorStop(0.0, 'rgba(255, 236, 190, 0.0)');
    rg.addColorStop(0.5, `rgba(255, 238, 198, ${(axial * 0.48).toFixed(3)})`);
    rg.addColorStop(1.0, 'rgba(255, 236, 190, 0.0)');
    g.fillStyle = rg;
    g.fillRect(64 - halfW, y, halfW * 2, 1.5);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function appendBlockLetterGeos(ch, lx, ly, lz, letterBucket, strutBucket, coneBucket, bulbMatrices, dummy) {
  const t = 1.08;  // Bold crisp stroke readable from 600m away
  const d = 1.45;  // Deep 3D extruded architectural box thickness
  const H = 13.8;
  const W = 4.65;

  const bar = (bx, by, bw, bh, rz = 0) => {
    const g = makeTransformedBox(bw, bh, d, lx + bx, ly + by, lz, 0, 0, rz);
    // Map vertical UV 0..1 from base to top of letter so uplight gradient aligns cleanly!
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const vNorm = THREE.MathUtils.clamp((pos.getY(i) - ly) / H, 0, 1);
      const uNorm = THREE.MathUtils.clamp((pos.getX(i) - (lx - 3.2)) / 6.4, 0, 1);
      uv.setXY(i, uNorm, vNorm);
    }
    letterBucket.push(g);
  };

  switch (ch) {
    case 'L':
      bar(-W / 2 + t / 2, H / 2, t, H);
      bar(0, t / 2, W, t);
      break;
    case 'O':
      bar(-W / 2 + t / 2, H / 2, t, H);
      bar(W / 2 - t / 2, H / 2, t, H);
      bar(0, H - t / 2, W, t);
      bar(0, t / 2, W, t);
      break;
    case 'S':
      bar(0, H - t / 2, W, t);
      bar(-W / 2 + t / 2, H * 0.74, t, H * 0.52);
      bar(0, H * 0.50, W, t);
      bar(W / 2 - t / 2, H * 0.26, t, H * 0.52);
      bar(0, t / 2, W, t);
      break;
    case 'M': {
      const mw = 5.85;
      bar(-mw / 2 + t / 2, H / 2, t, H);
      bar(mw / 2 - t / 2, H / 2, t, H);
      bar(-mw * 0.21, H * 0.65, t * 0.88, H * 0.62, 0.34);
      bar(mw * 0.21, H * 0.65, t * 0.88, H * 0.62, -0.34);
      break;
    }
    case 'E':
      bar(-W / 2 + t / 2, H / 2, t, H);
      bar(0, H - t / 2, W, t);
      bar(-W * 0.06, H * 0.50, W * 0.88, t);
      bar(0, t / 2, W, t);
      break;
    case 'T':
      bar(0, H - t / 2, W + 0.7, t);
      bar(0, H / 2, t, H);
      break;
    case 'R':
      bar(-W / 2 + t / 2, H / 2, t, H);
      bar(-t * 0.12, H - t / 2, W * 0.92, t);
      bar(W / 2 - t * 0.58, H * 0.76, t, H * 0.48);
      bar(-t * 0.12, H * 0.52, W * 0.92, t);
      bar(W * 0.20, H * 0.26, t * 0.92, H * 0.56, 0.40);
      break;
    default:
      break;
  }

  // Rear Structural Lattice Truss Tower + Raking Anchors + Catwalk + Ground Uplight Pods
  for (const sx of [-1.55, 1.55]) {
    strutBucket.push(makeTransformedBox(0.28, H + 5.0, 0.28, lx + sx, ly + (H - 2.4) / 2, lz - 1.05));
    strutBucket.push(makeTransformedBox(0.24, H * 0.96, 0.24, lx + sx, ly + H * 0.32, lz - 3.9, 0.44, 0, 0));
    strutBucket.push(makeTransformedBox(0.20, 0.20, 2.8, lx + sx, ly + H * 0.70, lz - 2.1));
    strutBucket.push(makeTransformedBox(0.20, 0.20, 4.2, lx + sx, ly + H * 0.30, lz - 2.8));
  }
  strutBucket.push(makeTransformedBox(3.6, 0.22, 0.22, lx, ly + H * 0.80, lz - 1.05));
  strutBucket.push(makeTransformedBox(3.6, 0.22, 0.22, lx, ly + H * 0.42, lz - 1.05));
  strutBucket.push(makeTransformedBox(4.3, 0.16, 0.16, lx, ly + H * 0.61, lz - 1.08, 0, 0, 0.52));
  strutBucket.push(makeTransformedBox(4.3, 0.16, 0.16, lx, ly + H * 0.61, lz - 1.08, 0, 0, -0.52));
  // Front ground floodlight bar + twin reflector hoods
  strutBucket.push(makeTransformedBox(3.2, 0.30, 0.42, lx, ly - 0.15, lz + 3.1));
  strutBucket.push(makeTransformedBox(0.55, 0.42, 0.55, lx - 0.95, ly + 0.12, lz + 3.05, -0.52, 0, 0));
  strutBucket.push(makeTransformedBox(0.55, 0.42, 0.55, lx + 0.95, ly + 0.12, lz + 3.05, -0.52, 0, 0));

  for (const bx of [-0.95, 0.95]) {
    dummy.position.set(lx + bx, ly + 0.24, lz + 2.95);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1.25, 0.85, 1.25);
    dummy.updateMatrix();
    bulbMatrices.push(dummy.matrix.clone());
  }

  // Soft volumetric uplight beam fanning from ground floodlight bar onto letter face
  const beamPlane = new THREE.PlaneGeometry(5.6, 13.2);
  beamPlane.rotateX(-0.20);
  beamPlane.translate(lx, ly + 6.4, lz + 1.65);
  coneBucket.push(beamPlane);
}

// ============================================================================
// MAIN WORLD BUILDER
// ============================================================================
export function buildMetropolisWorld(ctx) {
  const scene = ctx.scene;
  ctx.walls = ctx.walls || [];
  ctx.ramps = ctx.ramps || [];
  ctx.props = ctx.props || [];
  ctx.trafficLights = ctx.trafficLights || [];
  ctx.palmFronds = ctx.palmFronds || [];

  const rng = mulberry32(20261126);
  const worldGroup = new THREE.Group();
  worldGroup.name = 'LosMetroWorld';
  scene.add(worldGroup);

  const texSets = ctx.assets?.textures || {};
  const asphaltPbr = texSets.asphalt || {};
  const concretePbr = texSets.concrete || {};
  const marblePbr = texSets.marble || {};

  // Shared PBR Materials Registry
  const urbanAsphalt = createUrbanAsphaltTextures(asphaltPbr);
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: urbanAsphalt.diff,
    normalMap: asphaltPbr.nor || null,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: urbanAsphalt.rough,
    roughness: 0.94,
    metalness: 0.06,
    envMapIntensity: 0.92
  });

  const intersectionRoadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: urbanAsphalt.interDiff,
    normalMap: asphaltPbr.nor || null,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: asphaltPbr.rough || null,
    roughness: 0.86,
    metalness: 0.06,
    envMapIntensity: 0.92
  });

  const alleyAsphaltMat = new THREE.MeshStandardMaterial({
    color: 0x282c34,
    map: asphaltPbr.diff || urbanAsphalt.interDiff,
    normalMap: asphaltPbr.nor || null,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: asphaltPbr.rough || null,
    roughness: 0.62,
    metalness: 0.10,
    envMapIntensity: 1.15
  });

  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0xbcb8b0,
    map: concretePbr.diff || null,
    normalMap: concretePbr.nor || null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: concretePbr.rough || null,
    roughness: 0.82,
    metalness: 0.05,
    envMapIntensity: 0.82
  });

  const curbTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd2cfc6,
    roughness: 0.68,
    metalness: 0.06
  });

  const marblePlazaMat = new THREE.MeshStandardMaterial({
    color: 0xe6e1d8,
    map: marblePbr.diff || null,
    normalMap: marblePbr.nor || null,
    roughnessMap: marblePbr.rough || null,
    roughness: 0.34,
    metalness: 0.12,
    envMapIntensity: 1.25
  });

  const puddleTex = createDampPuddleTexture();
  const dampStreakMat = new THREE.MeshStandardMaterial({
    color: 0x151a22,
    alphaMap: puddleTex,
    transparent: true,
    opacity: 0.72,
    roughness: 0.12,
    metalness: 0.20,
    envMapIntensity: 1.55,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1
  });

  const intersectionSkidMat = new THREE.MeshBasicMaterial({
    map: createIntersectionSkidTexture(),
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1
  });

  // Animated Materials & References stored in worldAnim for O(1) per-frame updates
  const worldAnim = {
    elapsed: 0,
    palmTimeUniform: { value: 0 },
    oceanTimeUniform: { value: 0 },
    facadeMats: [],
    podiumMats: [],
    billboardMats: [],
    lampBulbMat: null,
    lampPoolMat: null,
    lampPoolInst: null,
    lampProps: [],
    crownNeonMats: [],
    aviationBeaconMat: null,
    rampBeaconMat: null,
    oceanNormalTex: null,
    oceanMat: null,
    surfStrips: [],
    ferrisWheelRim: null,
    ferrisGondolas: [],
    ferrisNeonMat: null,
    ferrisGoldNeonMat: null,
    pierArchMat: null,
    stringLightMat: null,
    mansionWinMat: null,
    steamPuffs: [],
    fountainJets: [],
    signSpotMat: null,
    signBeamMat: null,
    signalMats: null
  };
  ctx.worldAnim = worldAnim;

  // --------------------------------------------------------------------------
  // 1. BASE URBAN SUBSTRATE & CHUNKED PBR MULTI-LANE ROAD NETWORK
  // --------------------------------------------------------------------------
  const basePlate = new THREE.Mesh(
    new THREE.PlaneGeometry(780, 780),
    new THREE.MeshStandardMaterial({ color: 0x252830, roughness: 0.9, metalness: 0.05 })
  );
  basePlate.rotation.x = -Math.PI / 2;
  basePlate.position.set(6, -0.04, 0);
  basePlate.receiveShadow = true;
  worldGroup.add(basePlate);

  const yellowPaintMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: createWornPaintTexture('#edb026'),
    roughness: 0.56,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });

  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: createWornPaintTexture('#eef1f5'),
    roughness: 0.54,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });

  // Collect road segments into 4 spatial quadrant chunks -> cuts 133 road meshes down to 8 draw calls!
  const roadSegChunks = [[], [], [], []];
  const interChunks = [[], [], [], []];
  const getWorldQuadIdx = (wx, wz) => (wx >= 0 ? 1 : 0) + (wz >= 0 ? 2 : 0);

  const yellowLineMatrices = [];
  const whitePaintMatrices = [];
  const manholeMatrices = [];
  const stormGrateMatrices = [];
  const puddleMatrices = [];
  const interSkidMatrices = [];

  const dummy = new THREE.Object3D();
  const pushMatrix = (arr, x, y, z, rx, ry, rz, sx = 1, sy = 1, sz = 1) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    arr.push(dummy.matrix.clone());
  };

  // 49 Intersections + Crosswalks + Stop Bars + Tire Skid Decals + Storm-Drain Grates
  for (let ix = 0; ix < ROAD_COORDS.length; ix++) {
    const rx = ROAD_COORDS[ix];
    for (let iz = 0; iz < ROAD_COORDS.length; iz++) {
      const rz = ROAD_COORDS[iz];
      const qIdx = getWorldQuadIdx(rx, rz);
      interChunks[qIdx].push(makeHorizontalQuadGeo(ROAD_W, ROAD_W, rx, 0.002, rz, 12, 12, false));

      // Intersection cornering & braking tire rubber decals
      pushMatrix(interSkidMatrices, rx, 0.008, rz, 0, ((ix * 3 + iz) % 4) * (Math.PI * 0.5), 0, 19.5, 1, 19.5);

      // Cast-iron manhole covers near intersection center
      if ((ix + iz) % 2 === 0) {
        pushMatrix(manholeMatrices, rx + 2.4, 0.014, rz - 2.1, 0, (ix * 0.7) % 3.14, 0, 1, 1, 1);
      } else {
        pushMatrix(manholeMatrices, rx - 2.6, 0.014, rz + 2.3, 0, (iz * 1.1) % 3.14, 0, 1, 1, 1);
      }

      // Curbside cast-iron storm-drain grates along intersection gutters
      pushMatrix(stormGrateMatrices, rx - 11.35, 0.014, rz - 18.2, 0, 0, 0, 0.72, 1, 1.15);
      pushMatrix(stormGrateMatrices, rx + 11.35, 0.014, rz + 18.2, 0, 0, 0, 0.72, 1, 1.15);

      if ((ix * 3 + iz) % 3 === 0) {
        pushMatrix(puddleMatrices, rx - 8.2, 0.009, rz + 8.2, 0, 0.4, 0, 7.2, 1, 5.0);
      }

      // North Crosswalk & Stop Bar
      if (iz > 0) {
        for (let s = -9.5; s <= 9.51; s += 2.375) {
          pushMatrix(whitePaintMatrices, rx + s, 0.012, rz - 14.2, 0, 0, 0, 0.62, 1, 3.1);
        }
        pushMatrix(whitePaintMatrices, rx - 5.8, 0.012, rz - 16.5, 0, 0, 0, 9.8, 1, 0.50);
      }
      // South Crosswalk & Stop Bar
      if (iz < ROAD_COORDS.length - 1) {
        for (let s = -9.5; s <= 9.51; s += 2.375) {
          pushMatrix(whitePaintMatrices, rx + s, 0.012, rz + 14.2, 0, 0, 0, 0.62, 1, 3.1);
        }
        pushMatrix(whitePaintMatrices, rx + 5.8, 0.012, rz + 16.5, 0, 0, 0, 9.8, 1, 0.50);
      }
      // West Crosswalk & Stop Bar
      if (ix > 0) {
        for (let s = -9.5; s <= 9.51; s += 2.375) {
          pushMatrix(whitePaintMatrices, rx - 14.2, 0.012, rz + s, 0, 0, 0, 3.1, 1, 0.62);
        }
        pushMatrix(whitePaintMatrices, rx - 16.5, 0.012, rz + 5.8, 0, 0, 0, 0.50, 1, 9.8);
      }
      // East Crosswalk & Stop Bar
      if (ix < ROAD_COORDS.length - 1) {
        for (let s = -9.5; s <= 9.51; s += 2.375) {
          pushMatrix(whitePaintMatrices, rx + 14.2, 0.012, rz + s, 0, 0, 0, 3.1, 1, 0.62);
        }
        pushMatrix(whitePaintMatrices, rx + 16.5, 0.012, rz - 5.8, 0, 0, 0, 0.50, 1, 9.8);
      }
    }
  }

  // 42 N-S Road Segments + Double Yellow Centerlines + White Lane Dashes
  for (let ix = 0; ix < ROAD_COORDS.length; ix++) {
    const rx = ROAD_COORDS[ix];
    for (let bz = 0; bz < 6; bz++) {
      const cz = -300 + bz * 120;
      const qIdx = getWorldQuadIdx(rx, cz);
      roadSegChunks[qIdx].push(makeHorizontalQuadGeo(ROAD_W, BLOCK_SIZE, rx, 0.002, cz, ROAD_W, 24, false));

      pushMatrix(yellowLineMatrices, rx - 0.19, 0.012, cz, 0, 0, 0, 0.15, 1, 84.0);
      pushMatrix(yellowLineMatrices, rx + 0.19, 0.012, cz, 0, 0, 0, 0.15, 1, 84.0);

      for (let dz = -36; dz <= 36; dz += 9) {
        pushMatrix(whitePaintMatrices, rx - 6.0, 0.012, cz + dz, 0, 0, 0, 0.15, 1, 3.6);
        pushMatrix(whitePaintMatrices, rx + 6.0, 0.012, cz + dz, 0, 0, 0, 0.15, 1, 3.6);
      }

      if ((ix + bz) % 2 === 1) {
        pushMatrix(manholeMatrices, rx - 3.1, 0.014, cz + 14, 0, 0.9, 0, 1, 1, 1);
        pushMatrix(stormGrateMatrices, rx + 11.35, 0.014, cz - 22, 0, 0, 0, 0.72, 1, 1.15);
        pushMatrix(puddleMatrices, rx + 9.4, 0.009, cz - 18, 0, 0, 0, 4.0, 1, 12.5);
      }
    }
  }

  // 42 E-W Road Segments + Double Yellow Centerlines + White Lane Dashes
  for (let iz = 0; iz < ROAD_COORDS.length; iz++) {
    const rz = ROAD_COORDS[iz];
    for (let bx = 0; bx < 6; bx++) {
      const cx = -300 + bx * 120;
      const qIdx = getWorldQuadIdx(cx, rz);
      // rotateUV90 = true aligns longitudinal wheel tracks cleanly East-West!
      roadSegChunks[qIdx].push(makeHorizontalQuadGeo(BLOCK_SIZE, ROAD_W, cx, 0.002, rz, ROAD_W, 24, true));

      pushMatrix(yellowLineMatrices, cx, 0.012, rz - 0.19, 0, 0, 0, 84.0, 1, 0.15);
      pushMatrix(yellowLineMatrices, cx, 0.012, rz + 0.19, 0, 0, 0, 84.0, 1, 0.15);

      for (let dx = -36; dx <= 36; dx += 9) {
        pushMatrix(whitePaintMatrices, cx + dx, 0.012, rz - 6.0, 0, 0, 0, 3.6, 1, 0.15);
        pushMatrix(whitePaintMatrices, cx + dx, 0.012, rz + 6.0, 0, 0, 0, 3.6, 1, 0.15);
      }

      if ((iz + bx) % 2 === 0) {
        pushMatrix(manholeMatrices, cx + 19, 0.014, rz + 3.0, 0, 0.4, 0, 1, 1, 1);
        pushMatrix(stormGrateMatrices, cx - 22, 0.014, rz - 11.35, 0, 0, 0, 1.15, 1, 0.72);
        pushMatrix(puddleMatrices, cx - 22, 0.009, rz - 9.4, 0, 0, 0, 12.5, 1, 4.0);
      }
    }
  }

  for (let q = 0; q < 4; q++) {
    const mRoad = mergePartGeos(roadSegChunks[q]);
    if (mRoad) {
      const mesh = new THREE.Mesh(mRoad, roadMat);
      mesh.receiveShadow = true;
      worldGroup.add(mesh);
    }
    const mInter = mergePartGeos(interChunks[q]);
    if (mInter) {
      const mesh = new THREE.Mesh(mInter, intersectionRoadMat);
      mesh.receiveShadow = true;
      worldGroup.add(mesh);
    }
  }

  const unitPlaneGeo = new THREE.PlaneGeometry(1, 1);
  unitPlaneGeo.rotateX(-Math.PI / 2);

  const buildInstancedLayer = (geo, mat, matrices, receiveShadow = true) => {
    if (!geo || !matrices.length) return null;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = receiveShadow;
    inst.userData.noAO = true;
    worldGroup.add(inst);
    return inst;
  };

  buildInstancedLayer(unitPlaneGeo, yellowPaintMat, yellowLineMatrices);
  buildInstancedLayer(unitPlaneGeo, whitePaintMat, whitePaintMatrices);
  buildInstancedLayer(unitPlaneGeo, intersectionSkidMat, interSkidMatrices, false);

  const stormGrateMat = new THREE.MeshStandardMaterial({
    map: createStormGrateTexture(),
    roughness: 0.52,
    metalness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });
  buildInstancedLayer(unitPlaneGeo, stormGrateMat, stormGrateMatrices);

  const manholeGeo = new THREE.CircleGeometry(0.76, 18);
  manholeGeo.rotateX(-Math.PI / 2);
  const manholeMat = new THREE.MeshStandardMaterial({
    map: createManholeTexture(),
    transparent: true,
    roughness: 0.42,
    metalness: 0.78,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });

  // --------------------------------------------------------------------------
  // 2. SPATIAL-CHUNKED AAA SKYSCRAPERS, PODIUMS, SIDEWALKS & BACK-ALLEYS
  //    (Eliminates ~3,200 Individual Building & Sidewalk Draw Calls -> ~55!)
  // --------------------------------------------------------------------------
  const facadeSet = createFacadeMaterialSet(texSets);
  const facadeKeys = Object.keys(facadeSet);
  for (const k of facadeKeys) {
    worldAnim.facadeMats.push(facadeSet[k].mat);
  }
  const podiumSet = createStorefrontPodiumMaterials(texSets);
  const podiumKeys = Object.keys(podiumSet);
  for (const k of podiumKeys) {
    worldAnim.podiumMats.push(podiumSet[k]);
  }
  const awningMats = createAwningMaterials();
  const billboardMats = createBillboardMaterials();
  worldAnim.billboardMats.push(...billboardMats);

  const roofConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x3b4048,
    map: concretePbr.diff || null,
    roughness: 0.85,
    metalness: 0.08
  });

  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x1e232b,
    roughness: 0.38,
    metalness: 0.78
  });

  const hvacMat = new THREE.MeshStandardMaterial({
    color: 0x868f9c,
    roughness: 0.54,
    metalness: 0.50
  });

  const stoneTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd6ccb9,
    map: marblePbr.diff || null,
    roughness: 0.72,
    metalness: 0.10
  });

  const woodTankMat = new THREE.MeshStandardMaterial({
    color: 0x6e4b35,
    roughness: 0.84,
    metalness: 0.05
  });

  const crownNeonColors = [0xffd27d, 0x38bdf8, 0xf43f5e, 0x34d399];
  const crownNeonMats = crownNeonColors.map((hex) => {
    const m = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: 1.15,
      roughness: 0.25,
      metalness: 0.2
    });
    worldAnim.crownNeonMats.push(m);
    return m;
  });

  const aviationBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xff2222,
    emissive: 0xff1e1e,
    emissiveIntensity: 2.2,
    roughness: 0.2
  });
  worldAnim.aviationBeaconMat = aviationBeaconMat;

  const dumpsterBodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e4d38,
    roughness: 0.65,
    metalness: 0.35
  });

  // Shared 4-phase steam sprite materials (avoids 72 individual material clones!)
  const steamGlowTex = createRadialGlowTexture('225,235,248', true);
  const steamPhaseMats = [0, 1, 2, 3].map(
    () =>
      new THREE.MeshBasicMaterial({
        map: steamGlowTex,
        transparent: true,
        opacity: 0.24,
        depthWrite: false
      })
  );

  // 4 Quadrant City Chunk Collectors (q = 0:NW, 1:NE, 2:SW, 3:SE)
  const createCityChunkBucket = () => {
    const facades = {};
    for (const k of facadeKeys) facades[k] = [];
    const podiums = {};
    for (const k of podiumKeys) podiums[k] = [];
    return {
      anchorGroup: new THREE.Group(),
      facades,
      podiums,
      roof: [],
      stone: [],
      steel: [],
      mech: [],
      woodTank: [],
      sidewalk: [],
      curb: [],
      alley: [],
      awnings: awningMats.map(() => []),
      billboards: billboardMats.map(() => []),
      crownNeons: crownNeonMats.map(() => [])
    };
  };
  const cityChunks = [
    createCityChunkBucket(),
    createCityChunkBucket(),
    createCityChunkBucket(),
    createCityChunkBucket()
  ];
  for (let q = 0; q < 4; q++) {
    cityChunks[q].anchorGroup.name = `CityChunk_${q}`;
    worldGroup.add(cityChunks[q].anchorGroup);
  }

  // Global static buckets across whole city (single draw call each!)
  const globalBeaconGeos = [];
  const globalDumpsterGeos = [];
  const globalHeliYellowGeos = [];
  const globalHeliWhiteGeos = [];

  const palmTrunkPositions = [];
  const addPalmAt = (x, z, baseY = 0.18, scale = 1.0, rotY = 0) => {
    palmTrunkPositions.push({ x, y: baseY, z, scale, rotY });
  };

  const getBlockChunk = (bx, bz) => cityChunks[(bx >= 3 ? 1 : 0) + (bz >= 3 ? 2 : 0)];

  // Raised Sidewalk Slab + Beveled Curb + Corner ADA Curb Ramps (Merged into chunk!)
  const addSidewalkSlab = (chunk, cx, cz, w, d) => {
    const h = 0.18;
    chunk.sidewalk.push(makeSideWallsGeo(w, h, d, cx, h / 2, cz, 6, 6, false));
    chunk.sidewalk.push(makeHorizontalQuadGeo(w, d, cx, h, cz, 6, 6, false));
    chunk.curb.push(makeSideWallsGeo(w + 0.14, 0.065, d + 0.14, cx, h - 0.032, cz, 6, 6, false));
    chunk.curb.push(makeHorizontalQuadGeo(w + 0.14, d + 0.14, cx, h + 0.001, cz, 6, 6, false));
  };

  let billboardCounter = 0;
  let awningCounter = 0;

  // Construct AAA Multi-Tier Los Santos Skyscraper directly into Chunk Geometry Buckets (0 Individual Tower Draw Calls!)
  const constructBuilding = (chunk, x, z, w, h, d, styleKey, opts = {}) => {
    const fKey = facadeSet[styleKey] ? styleKey : 'curtainBlue';
    const fSpec = facadeSet[fKey];
    const isStoneStyle = fKey === 'travertine' || fKey === 'mazeArtDeco' || fKey === 'vintageBrick' || fKey === 'luxuryMod';
    const isCurtain = fKey === 'curtainBlue' || fKey === 'curtainTeal' || fKey === 'curtainSilver';

    // Exact wall collider preserved 100% for physics, bullets, police LOS, camera & minimap!
    ctx.walls.push({
      minX: x - w / 2,
      maxX: x + w / 2,
      minZ: z - d / 2,
      maxZ: z + d / 2,
      h,
      mesh: chunk.anchorGroup,
      col: fSpec.mapCol,
      indoor: false
    });

    // Main Tower 4 Side Walls + Roof Cap (No 6-material array!)
    const lobbyH = Math.min(5.8, Math.max(4.4, h * 0.24));
    const upperShaftH = Math.max(2.0, h - lobbyH);
    chunk.facades[fKey].push(
      makeSideWallsGeo(w, upperShaftH, d, x, lobbyH + upperShaftH * 0.5, z, fSpec.tileW, fSpec.tileH, false)
    );
    chunk.roof.push(makeHorizontalQuadGeo(w, d, x, h, z, 12, 12, false));

    // 1. Ground-Floor Retail Storefront / Corporate Lobby Podium (Fixed V=0..1, 17m horizontal bays)
    const podiumKey =
      h >= 68 || fKey === 'mazeArtDeco'
        ? 'financial'
        : fKey === 'vintageBrick'
          ? 'commercial'
          : isCurtain
            ? 'tech'
            : 'boutique';
    chunk.podiums[podiumKey].push(
      makeSideWallsGeo(w + 0.28, lobbyH, d + 0.28, x, lobbyH * 0.5, z, 17.0, lobbyH, true)
    );
    chunk.roof.push(makeHorizontalQuadGeo(w + 0.28, d + 0.28, x, lobbyH, z, 8, 8, false));

    const trimBucket = isStoneStyle ? chunk.stone : chunk.steel;
    trimBucket.push(makeTransformedBox(w + 0.68, 0.52, d + 0.68, x, lobbyH + 0.16, z));

    // Striped Fabric Storefront Awnings
    if ((podiumKey === 'boutique' || podiumKey === 'commercial' || h < 58) && w >= 20) {
      const awBucket = chunk.awnings[awningCounter % awningMats.length];
      awningCounter++;
      const awY = lobbyH - 1.25;
      const nAw = w >= 28 ? 2 : 1;
      for (let a = 0; a < nAw; a++) {
        const ax = x + (nAw === 2 ? (a === 0 ? -w * 0.24 : w * 0.24) : 0);
        const awW = nAw === 2 ? w * 0.36 : w * 0.56;
        for (const sz of [-1, 1]) {
          awBucket.push(
            makeTransformedBox(awW, 0.16, 1.55, ax, awY, z + sz * (d / 2 + 0.72), sz * 0.32, 0, 0)
          );
        }
      }
    }

    // 2. Vertical Architectural Pilaster Fins & Belt Courses
    if (fKey === 'mazeArtDeco' || fKey === 'travertine' || h >= 64) {
      const finBucket = fKey === 'mazeArtDeco' || fKey === 'travertine' ? chunk.stone : chunk.steel;
      const finH = h - lobbyH - 0.6;
      const finY = lobbyH + finH / 2;
      const nFins = w >= 30 ? 5 : 3;
      for (let i = 0; i < nFins; i++) {
        const fx = x - w * 0.42 + (i / (nFins - 1)) * (w * 0.84);
        for (const sz of [-1, 1]) {
          finBucket.push(makeTransformedBox(0.55, finH, 0.48, fx, finY, z + sz * (d / 2 + 0.18)));
        }
      }
      for (let i = 0; i < nFins; i++) {
        const fz = z - d * 0.42 + (i / (nFins - 1)) * (d * 0.84);
        for (const sx of [-1, 1]) {
          finBucket.push(makeTransformedBox(0.48, finH, 0.55, x + sx * (w / 2 + 0.18), finY, fz));
        }
      }
    }

    if ((fKey === 'vintageBrick' || fKey === 'travertine' || fKey === 'luxuryMod') && h < 68) {
      const courses = Math.max(1, Math.floor((h - lobbyH) / 13));
      for (let c = 1; c <= courses; c++) {
        const by = lobbyH + c * ((h - lobbyH) / (courses + 1));
        chunk.stone.push(makeTransformedBox(w + 0.44, 0.36, d + 0.44, x, by, z));
      }
    }

    // Exterior wrought-iron fire escapes on Vintage Red Brick buildings
    if (fKey === 'vintageBrick' && h >= 18) {
      const levels = Math.min(6, Math.floor((h - 5) / 4.2));
      const sideSign = opts.alleySideX || 1;
      const feX = x + sideSign * (w / 2 + 0.48);
      for (let lv = 0; lv < levels; lv++) {
        const fy = 5.4 + lv * 4.0;
        chunk.steel.push(makeTransformedBox(0.95, 0.14, 4.6, feX, fy, z));
        chunk.steel.push(makeTransformedBox(0.08, 0.9, 4.6, feX + sideSign * 0.42, fy + 0.45, z));
        if (lv < levels - 1) {
          chunk.steel.push(
            makeTransformedBox(
              0.12,
              4.5,
              0.45,
              feX,
              fy + 2.0,
              z + (lv % 2 === 0 ? 1 : -1) * 0.8,
              (lv % 2 === 0 ? -1 : 1) * 0.38,
              0,
              0
            )
          );
        }
      }
    }

    // Main roof parapet cornice
    trimBucket.push(makeTransformedBox(w + 0.55, 0.92, d + 0.55, x, h + 0.36, z));

    let topY = h;
    let topW = w;
    let topD = d;

    // 3. Stepped Upper Architectural Setbacks (Single-material walls + roof caps!)
    if (h >= 46 && w >= 22 && d >= 22) {
      const tier1W = w * 0.74;
      const tier1D = d * 0.74;
      const tier1H = Math.min(24, h * 0.22);
      chunk.facades[fKey].push(
        makeSideWallsGeo(tier1W, tier1H, tier1D, x, topY + tier1H * 0.5, z, fSpec.tileW, fSpec.tileH, false)
      );
      topY += tier1H;
      topW = tier1W;
      topD = tier1D;
      chunk.roof.push(makeHorizontalQuadGeo(tier1W, tier1D, x, topY, z, 10, 10, false));
      trimBucket.push(makeTransformedBox(tier1W + 0.48, 0.65, tier1D + 0.48, x, topY, z));

      if (h >= 78) {
        const tier2W = w * 0.52;
        const tier2D = d * 0.52;
        const tier2H = Math.min(18, h * 0.15);
        chunk.facades[fKey].push(
          makeSideWallsGeo(tier2W, tier2H, tier2D, x, topY + tier2H * 0.5, z, fSpec.tileW, fSpec.tileH, false)
        );
        topY += tier2H;
        topW = tier2W;
        topD = tier2D;
        chunk.roof.push(makeHorizontalQuadGeo(tier2W, tier2D, x, topY, z, 10, 10, false));
        trimBucket.push(makeTransformedBox(tier2W + 0.55, 0.75, tier2D + 0.55, x, topY, z));
      }

      if (h >= 58 || fKey === 'luxuryMod' || fKey === 'mazeArtDeco') {
        const neonIdx = fKey === 'mazeArtDeco' ? 0 : Math.abs(Math.round(x + z)) % crownNeonMats.length;
        chunk.crownNeons[neonIdx].push(
          makeTransformedBox(topW + 0.42, 0.50, topD + 0.42, x, topY - 0.42, z)
        );
        if (h >= 88) {
          chunk.crownNeons[neonIdx].push(
            makeTransformedBox(tier1W + 0.42, 0.42, tier1D + 0.42, x, h + tier1H - 0.35, z)
          );
        }
      }

      // Helipad on Landmark Downtown Supertalls (h >= 96) -> Merged into global static buckets!
      if (h >= 96) {
        const padR = Math.min(6.8, topW * 0.42);
        chunk.mech.push(makeTransformedCyl(padR, padR + 0.35, 0.5, 20, x, topY + 0.25, z));

        const hRing = new THREE.RingGeometry(padR * 0.74, padR * 0.82, 24);
        hRing.rotateX(-Math.PI / 2);
        hRing.translate(x, topY + 0.52, z);
        globalHeliYellowGeos.push(hRing);

        globalHeliWhiteGeos.push(
          makeTransformedBox(0.50, 0.05, padR * 0.62, x - padR * 0.24, topY + 0.53, z),
          makeTransformedBox(0.50, 0.05, padR * 0.62, x + padR * 0.24, topY + 0.53, z),
          makeTransformedBox(padR * 0.48, 0.05, 0.50, x, topY + 0.53, z)
        );
      }
    }

    // 4. Rooftop Mechanical Penthouses, HVAC Chillers, Water Towers & Spires
    if (h < 96) {
      chunk.mech.push(
        makeTransformedBox(topW * 0.34, 2.8, topD * 0.28, x - topW * 0.14, topY + 1.4, z - topD * 0.12),
        makeTransformedBox(3.2, 1.8, 2.4, x + topW * 0.18, topY + 0.9, z + topD * 0.16),
        makeTransformedCyl(0.85, 0.85, 1.9, 10, x + topW * 0.18, topY + 1.0, z - topD * 0.18)
      );
    }

    if ((fKey === 'vintageBrick' || h < 42) && w >= 20 && rng() < 0.55) {
      const tx = x + topW * 0.22;
      const tz = z + topD * 0.20;
      for (const lx of [-0.85, 0.85]) {
        for (const lz of [-0.85, 0.85]) {
          chunk.steel.push(makeTransformedBox(0.18, 2.4, 0.18, tx + lx, topY + 1.2, tz + lz));
        }
      }
      chunk.woodTank.push(
        makeTransformedCyl(1.42, 1.42, 2.8, 12, tx, topY + 3.6, tz),
        makeTransformedCyl(0.05, 1.62, 1.05, 12, tx, topY + 5.5, tz)
      );
    }

    if (h >= 60) {
      const spireH = h >= 105 ? 20 : h >= 85 ? 15 : 10;
      const sx = x + (h >= 96 ? topW * 0.36 : topW * 0.16);
      chunk.mech.push(makeTransformedCyl(0.10, 0.42, spireH, 8, sx, topY + spireH / 2, z));
      globalBeaconGeos.push(makeTransformedSphere(0.45, 8, 8, sx, topY + spireH + 0.28, z));
    }

    // Rooftop Billboards (Frame into chunk.steel, Ad faces into chunk.billboards[idx] -> 0 material arrays!)
    if (opts.allowBillboard && h >= 20 && h <= 66 && w >= 22) {
      const bIdx = billboardCounter % billboardMats.length;
      billboardCounter++;
      const bw = Math.min(15.0, w * 0.66);
      const bh = bw * 0.5;
      const bzPos = z + (opts.billboardDirZ || 1) * (d * 0.30);
      const byPos = h + bh / 2 + 1.5;

      chunk.steel.push(
        makeTransformedBox(bw + 0.35, bh + 0.35, 0.44, x, byPos, bzPos),
        makeTransformedBox(0.28, 2.4, 0.28, x - bw * 0.34, h + 1.0, bzPos),
        makeTransformedBox(0.28, 2.4, 0.28, x + bw * 0.34, h + 1.0, bzPos)
      );
      chunk.billboards[bIdx].push(makeBillboardFacesGeo(bw, bh, x, byPos, bzPos, 0.24));
    }
  };

  // District-appropriate height & Sightline-engineered step-down along North Pillbox Central Blvd
  // so Downtown retains 80-144m skyscrapers while the North corridor frames "LOS METRO" 100% unobstructed!
  const pickArchetypeAndHeight = (wx, wz, isFlank = false) => {
    const distCenter = Math.hypot(wx, wz);
    let minH = 28;
    let maxH = 58;
    let pool = ['curtainBlue', 'curtainTeal', 'curtainSilver', 'travertine', 'luxuryMod', 'darkSlate'];

    // North Central Avenue Sightline Corridor (|wx| < 48 and wz < -135):
    // Realistic Hollywood/Vinewood low-to-mid-rise step-down framing the Mount Lee "LOS METRO" sign!
    if (Math.abs(wx) < 48 && wz < -135) {
      if (wz < -245) {
        minH = 18;
        maxH = 23;
      } else {
        minH = isFlank ? 16 : 22;
        maxH = isFlank ? 18 : 26;
      }
      pool = ['luxuryMod', 'travertine', 'vintageBrick', 'curtainTeal'];
      const h = Math.round(minH + rng() * (maxH - minH));
      const style = pool[Math.floor(rng() * pool.length)];
      return { h: Math.max(16, h), style };
    }

    if (Math.abs(wx) < 135 && Math.abs(wz) < 135) {
      minH = isFlank ? 44 : 76;
      maxH = isFlank ? 68 : 132;
      pool = ['curtainBlue', 'curtainTeal', 'curtainSilver', 'mazeArtDeco', 'travertine', 'darkSlate'];
    } else if (wz < -135) {
      minH = isFlank ? 22 : 32;
      maxH = isFlank ? 42 : 62;
      pool = ['luxuryMod', 'curtainTeal', 'travertine', 'darkSlate', 'vintageBrick'];
    } else if (wx < -135) {
      minH = isFlank ? 18 : 22;
      maxH = wx < -240 ? 36 : 52;
      pool = ['luxuryMod', 'curtainTeal', 'travertine'];
    } else if (wx > 135) {
      minH = 18;
      maxH = 44;
      pool = ['vintageBrick', 'darkSlate', 'travertine'];
    } else {
      minH = isFlank ? 26 : 36;
      maxH = isFlank ? 48 : 76;
      pool = ['darkSlate', 'vintageBrick', 'curtainSilver', 'curtainBlue', 'mazeArtDeco'];
    }

    const h = Math.round(minH + rng() * (maxH - minH) - Math.min(10, distCenter * 0.012));
    const style = pool[Math.floor(rng() * pool.length)];
    return { h: Math.max(16, h), style };
  };

  let steamIdx = 0;
  const addAlleyDetails = (chunk, cx, cz, isStoreBlock) => {
    for (const side of [-1, 1]) {
      const dx = cx + side * 5.65;
      const dz = cz - 17.5;
      globalDumpsterGeos.push(makeTransformedBox(1.45, 1.35, 2.4, dx, 0.68, dz));
      chunk.steel.push(makeTransformedBox(1.52, 0.14, 2.46, dx, 1.40, dz));
    }

    const ventX = cx + (rng() > 0.5 ? 2.2 : -2.2);
    const ventZ = isStoreBlock ? cz - 2.0 : cz + (rng() - 0.5) * 24;
    pushMatrix(manholeMatrices, ventX, 0.015, ventZ, 0, 0, 0, 0.85, 1, 0.85);
    pushMatrix(puddleMatrices, ventX, 0.009, ventZ, 0, 0, 0, 5.5, 1, 5.5);

    for (let p = 0; p < 2; p++) {
      const mat = steamPhaseMats[steamIdx % steamPhaseMats.length];
      steamIdx++;
      const sp = new THREE.Sprite(mat);
      sp.position.set(ventX, 0.5 + p * 1.8, ventZ);
      sp.scale.set(2.4, 2.4, 1);
      sp.userData.noAO = true;
      worldGroup.add(sp);
      worldAnim.steamPuffs.push({
        sprite: sp,
        mat,
        baseX: ventX,
        baseZ: ventZ,
        phase: rng() * 6.28 + p * 3.14,
        speed: 0.55 + rng() * 0.25
      });
    }
  };

  // --------------------------------------------------------------------------
  // Iterate Over All 36 City Blocks (bx = 0..5, bz = 0..5)
  // --------------------------------------------------------------------------
  for (let bx = 0; bx < 6; bx++) {
    const cx = -300 + bx * 120;
    for (let bz = 0; bz < 6; bz++) {
      const cz = -300 + bz * 120;
      const key = `${bx},${bz}`;
      const chunk = getBlockChunk(bx, bz);

      if (key === PARK_BLOCK_KEY) {
        buildCentralPalmPark(chunk, cx, cz);
        continue;
      }

      const isStore = STORE_BLOCK_SET.has(key);

      if (isStore) {
        // Store Block Layout: Keep South storefront pad x in [cx - 21, cx + 21], z in [cz + 4, cz + 48] 100% FREE!
        chunk.sidewalk.push(makeHorizontalQuadGeo(46, 44.4, cx, 0.005, cz + 25.8, 6, 6, false));
        chunk.alley.push(makeHorizontalQuadGeo(96, ALLEY_W, cx, 0.006, cz, 8, 8, false));
        chunk.alley.push(makeHorizontalQuadGeo(ALLEY_W, 44, cx, 0.006, cz - 26, 8, 8, false));

        addSidewalkSlab(chunk, cx - 26.2, cz - 26.2, 43.6, 43.6);
        addSidewalkSlab(chunk, cx + 26.2, cz - 26.2, 43.6, 43.6);
        addSidewalkSlab(chunk, cx - 35.8, cz + 26.2, 24.4, 43.6);
        addSidewalkSlab(chunk, cx + 35.8, cz + 26.2, 24.4, 43.6);

        const nwSpec = pickArchetypeAndHeight(cx - 24, cz - 25, false);
        const nwH = bx === 3 && bz === 2 ? 144 : nwSpec.h;
        const nwStyle = bx === 3 && bz === 2 ? 'mazeArtDeco' : nwSpec.style;
        constructBuilding(chunk, cx - 25.2, cz - 25.2, 34.0, nwH, 33.2, nwStyle, {
          alleySideX: 1,
          allowBillboard: (bx + bz) % 2 === 0 && nwH < 70 && !(bx === 3 && bz === 1),
          billboardDirZ: 1
        });

        const neSpec = pickArchetypeAndHeight(cx + 24, cz - 25, false);
        constructBuilding(chunk, cx + 25.2, cz - 25.2, 34.0, neSpec.h, 33.2, neSpec.style, {
          alleySideX: -1,
          allowBillboard: (bx + bz) % 2 === 1 && neSpec.h < 70 && !(bx === 2 && bz === 1),
          billboardDirZ: -1
        });

        const swSpec = pickArchetypeAndHeight(cx - 35, cz + 24, true);
        constructBuilding(chunk, cx - 34.8, cz + 24.5, 15.6, swSpec.h, 33.0, swSpec.style, {
          alleySideX: 1,
          allowBillboard: false
        });

        const seSpec = pickArchetypeAndHeight(cx + 35, cz + 24, true);
        constructBuilding(chunk, cx + 34.8, cz + 24.5, 15.6, seSpec.h, 33.0, seSpec.style, {
          alleySideX: -1,
          allowBillboard: false
        });

        addAlleyDetails(chunk, cx, cz, true);

        for (const px of [-36, -15, 15, 36]) {
          addPalmAt(cx + px, cz - 45.8, 0.18, 0.92 + rng() * 0.22, rng() * 6.28);
        }
        for (const pz of [-34, -14, 14, 34]) {
          addPalmAt(cx - 45.8, cz + pz, 0.18, 0.92 + rng() * 0.22, rng() * 6.28);
          addPalmAt(cx + 45.8, cz + pz, 0.18, 0.92 + rng() * 0.22, rng() * 6.28);
        }
        addPalmAt(cx - 41.0, cz + 45.8, 0.18, 0.96, rng() * 6.28);
        addPalmAt(cx + 41.0, cz + 45.8, 0.18, 0.96, rng() * 6.28);
      } else {
        chunk.alley.push(makeHorizontalQuadGeo(96, ALLEY_W, cx, 0.006, cz, 8, 8, false));
        chunk.alley.push(makeHorizontalQuadGeo(ALLEY_W, 96, cx, 0.006, cz, 8, 8, false));

        const quads = [
          { sx: -1, sz: -1 },
          { sx: 1, sz: -1 },
          { sx: -1, sz: 1 },
          { sx: 1, sz: 1 }
        ];

        for (let q = 0; q < quads.length; q++) {
          const { sx, sz } = quads[q];
          addSidewalkSlab(chunk, cx + sx * 26.2, cz + sz * 26.2, 43.6, 43.6);

          const qx = cx + sx * 25.0;
          const qz = cz + sz * 25.0;
          const bw = 34.4 - (q % 2) * 1.4;
          const bd = 34.4 - ((q + 1) % 2) * 1.4;
          const spec = pickArchetypeAndHeight(qx, qz, false);

          let finalH = spec.h;
          let finalStyle = spec.style;
          if (bx === 2 && bz === 4 && q === 0) {
            finalH = 128;
            finalStyle = 'curtainBlue';
          } else if (bx === 3 && bz === 4 && q === 0) {
            finalH = 116;
            finalStyle = 'curtainTeal';
          }

          const inNorthSignCorridor = Math.abs(qx) < 48 && qz < -135;
          constructBuilding(chunk, qx, qz, bw, finalH, bd, finalStyle, {
            alleySideX: -sx,
            allowBillboard: q === 0 && (bx + bz) % 2 === 0 && !inNorthSignCorridor,
            billboardDirZ: sz
          });
        }

        addAlleyDetails(chunk, cx, cz, false);

        for (const off of [-36, -16, 16, 36]) {
          addPalmAt(cx + off, cz - 45.8, 0.18, 0.90 + rng() * 0.25, rng() * 6.28);
          addPalmAt(cx + off, cz + 45.8, 0.18, 0.90 + rng() * 0.25, rng() * 6.28);
          addPalmAt(cx - 45.8, cz + off, 0.18, 0.90 + rng() * 0.25, rng() * 6.28);
          addPalmAt(cx + 45.8, cz + off, 0.18, 0.90 + rng() * 0.25, rng() * 6.28);
        }
      }
    }
  }

  // Flush manholes & damp puddles built after alley details were appended
  buildInstancedLayer(manholeGeo, manholeMat, manholeMatrices);
  buildInstancedLayer(unitPlaneGeo, dampStreakMat, puddleMatrices, false);

  // --------------------------------------------------------------------------
  // CENTRAL PALM PLAZA & FOUNTAIN PARK BUILDER (Block 1,2 -> cx=-180, cz=-60)
  // --------------------------------------------------------------------------
  function buildCentralPalmPark(chunk, cx, cz) {
    addSidewalkSlab(chunk, cx, cz, 96, 96);

    const innerPlaza = new THREE.Mesh(makeTiledPlaneGeo(86, 86, 8, 8), marblePlazaMat);
    innerPlaza.position.set(cx, 0.19, cz);
    innerPlaza.receiveShadow = true;
    worldGroup.add(innerPlaza);

    const grassMat = new THREE.MeshStandardMaterial({
      color: 0x2d6a36,
      roughness: 0.88,
      metalness: 0.02
    });
    const turfGeos = [];

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = cx + sx * 23.5;
        const lz = cz + sz * 23.5;
        chunk.stone.push(makeTransformedBox(31.4, 0.16, 31.4, lx, 0.26, lz));
        turfGeos.push(makeTransformedBox(30.2, 0.18, 30.2, lx, 0.28, lz));

        addPalmAt(lx - sx * 6, lz - sz * 6, 0.36, 1.08, sx * 1.1);
        addPalmAt(lx + sx * 7, lz - sz * 5, 0.36, 0.98, sz * 2.1);
        addPalmAt(lx - sx * 5, lz + sz * 7, 0.36, 1.14, sx + sz);
        addPalmAt(lx + sx * 8, lz + sz * 8, 0.36, 1.02, 0.5);
      }
    }
    const mergedTurf = mergePartGeos(turfGeos);
    if (mergedTurf) {
      const tm = new THREE.Mesh(mergedTurf, grassMat);
      tm.receiveShadow = true;
      worldGroup.add(tm);
    }

    // Park benches merged into 1 wood mesh + chunk.steel legs!
    const parkBenchWoodGeos = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const bx = cx + Math.cos(ang) * 13.5;
      const bz = cz + Math.sin(ang) * 13.5;
      const ry = -ang + Math.PI / 2;
      parkBenchWoodGeos.push(makeTransformedBox(2.6, 0.12, 0.65, bx, 0.67, bz, 0, ry, 0));
      parkBenchWoodGeos.push(
        makeTransformedBox(
          2.6,
          0.52,
          0.10,
          bx - Math.sin(ry) * 0.28,
          0.95,
          bz - Math.cos(ry) * 0.28,
          0,
          ry,
          0
        )
      );
      for (const lOff of [-1.05, 1.05]) {
        chunk.steel.push(
          makeTransformedBox(
            0.14,
            0.48,
            0.58,
            bx + Math.cos(ry) * lOff,
            0.43,
            bz - Math.sin(ry) * lOff,
            0,
            ry,
            0
          )
        );
      }
    }
    const mParkBench = mergePartGeos(parkBenchWoodGeos);
    if (mParkBench) {
      const bm = new THREE.Mesh(
        mParkBench,
        new THREE.MeshStandardMaterial({ color: 0x6b442a, roughness: 0.72 })
      );
      bm.castShadow = true;
      worldGroup.add(bm);
    }

    // Centerpiece 3-Tier Marble & Turquoise Water Fountain (solid low basin collider preserved)
    addWallCollider(
      ctx,
      cx,
      cz,
      7.6,
      1.05,
      7.6,
      0xd8cfc0,
      {
        map: marblePbr.diff || null,
        roughness: 0.38,
        metalness: 0.12
      },
      '#4c6b78'
    );

    const fountainMarbleGeos = [
      makeTransformedCyl(5.6, 5.9, 0.95, 24, cx, 0.66, cz),
      makeTransformedCyl(2.5, 2.8, 1.5, 20, cx, 1.85, cz),
      makeTransformedCyl(0.45, 0.95, 2.4, 16, cx, 3.3, cz)
    ];
    const mFountain = mergePartGeos(fountainMarbleGeos);
    if (mFountain) {
      const fm = new THREE.Mesh(mFountain, marblePlazaMat);
      fm.castShadow = true;
      fm.receiveShadow = true;
      worldGroup.add(fm);
    }

    const waterPoolMat = new THREE.MeshStandardMaterial({
      color: 0x14b8a6,
      emissive: 0x0d9488,
      emissiveIntensity: 0.35,
      roughness: 0.08,
      metalness: 0.25,
      envMapIntensity: 1.4
    });
    const poolDisc = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.1, 0.12, 24), waterPoolMat);
    poolDisc.position.set(cx, 1.12, cz);
    worldGroup.add(poolDisc);

    const jetMat = new THREE.MeshStandardMaterial({
      color: 0xe0f7ff,
      emissive: 0x7dd3fc,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.78,
      roughness: 0.1
    });

    const centerJet = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.42, 3.2, 10), jetMat);
    centerJet.position.set(cx, 5.1, cz);
    centerJet.userData.noAO = true;
    worldGroup.add(centerJet);
    worldAnim.fountainJets.push({ mesh: centerJet, baseY: 5.1, phase: 0 });

    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * Math.PI * 2;
      const jm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.24, 1.9, 8), jetMat);
      jm.position.set(cx + Math.cos(a) * 2.2, 2.5, cz + Math.sin(a) * 2.2);
      jm.rotation.z = -Math.cos(a) * 0.26;
      jm.rotation.x = Math.sin(a) * 0.26;
      jm.userData.noAO = true;
      worldGroup.add(jm);
      worldAnim.fountainJets.push({ mesh: jm, baseY: 2.5, phase: j * 1.05 });
    }
  }

  // --------------------------------------------------------------------------
  // 3. STREETSCAPE: MERGED TRAFFIC GANTRIES, INSTANCED BOLLARDS, BUS SHELTERS,
  //    SMASHABLE SINGLE-MESH PROPS & 5 STUNT RAMPS
  // --------------------------------------------------------------------------
  const isInStorePadZone = (x, z) => {
    for (let bx = 0; bx < 6; bx++) {
      const cx = -300 + bx * 120;
      if (Math.abs(x - cx) > 26) continue;
      for (let bz = 0; bz < 6; bz++) {
        if (!STORE_BLOCK_SET.has(`${bx},${bz}`)) continue;
        const cz = -300 + bz * 120;
        if (z >= cz + 2 && z <= cz + 50) return true;
      }
    }
    return false;
  };

  const isInGarageOrSafehouseZone = (x, z) => {
    if (Math.hypot(x - -180, z - -180) < 15) return true;
    if (Math.hypot(x - 0, z - 180) < 17) return true;
    if (Math.hypot(x - 240, z - -120) < 17) return true;
    if (Math.hypot(x - -240, z - 240) < 17) return true;
    return false;
  };

  // 3A. 4-Way Overhanging Traffic Light Gantries -> Merged by Material (2,516 meshes -> 15 draw calls!)
  const poleGalvMat = new THREE.MeshStandardMaterial({
    color: 0x2b313b,
    roughness: 0.42,
    metalness: 0.82
  });
  const signalBoxMat = new THREE.MeshStandardMaterial({
    color: 0x15181e,
    roughness: 0.55,
    metalness: 0.45
  });
  const streetBladeMat = new THREE.MeshStandardMaterial({
    color: 0x065f46,
    emissive: 0x064e3b,
    emissiveIntensity: 0.35,
    roughness: 0.45
  });

  const makeLensMat = (hex) =>
    new THREE.MeshStandardMaterial({
      color: 0x1b1e24,
      emissive: new THREE.Color(hex),
      emissiveIntensity: 0.05,
      roughness: 0.2
    });

  const signalMats = [0, 1].map(() => ({
    nsRed: makeLensMat(0xff2424),
    nsYel: makeLensMat(0xffb703),
    nsGrn: makeLensMat(0x10f56c),
    ewRed: makeLensMat(0xff2424),
    ewYel: makeLensMat(0xffb703),
    ewGrn: makeLensMat(0x10f56c)
  }));
  worldAnim.signalMats = signalMats;

  const gantryPoleGeos = [];
  const gantryBoxGeos = [];
  const gantryBladeGeos = [];
  const lensGeoBuckets = new Map();
  for (let p = 0; p < 2; p++) {
    for (const k of Object.keys(signalMats[p])) {
      lensGeoBuckets.set(signalMats[p][k], []);
    }
  }

  const rotMat4 = new THREE.Matrix4();
  const appendGantryCorner = (gx, gz, rotY, lensMats) => {
    const baseY = 0.18;
    rotMat4.makeRotationY(rotY);

    const addLocalPart = (bucket, rawGeo) => {
      rawGeo.applyMatrix4(rotMat4);
      rawGeo.translate(gx, baseY, gz);
      bucket.push(rawGeo);
    };

    addLocalPart(gantryPoleGeos, makeTransformedCyl(0.14, 0.20, 7.2, 8, 0, 3.6, 0));
    addLocalPart(gantryPoleGeos, makeTransformedCyl(0.09, 0.13, 9.4, 8, 4.6, 6.85, 0, 0, 0, Math.PI / 2));
    addLocalPart(gantryBladeGeos, makeTransformedBox(2.8, 0.42, 0.08, 2.6, 7.12, 0));

    const rBucket = lensGeoBuckets.get(lensMats.red);
    const yBucket = lensGeoBuckets.get(lensMats.yel);
    const gBucket = lensGeoBuckets.get(lensMats.grn);

    for (const hx of [4.8, 8.4]) {
      addLocalPart(gantryBoxGeos, makeTransformedBox(0.54, 1.48, 0.42, hx, 6.45, 0));
      for (const lz of [-0.21, 0.21]) {
        addLocalPart(rBucket, makeTransformedSphere(0.145, 7, 6, hx, 6.90, lz));
        addLocalPart(yBucket, makeTransformedSphere(0.145, 7, 6, hx, 6.45, lz));
        addLocalPart(gBucket, makeTransformedSphere(0.145, 7, 6, hx, 6.00, lz));
      }
    }
  };

  for (let ix = 0; ix < ROAD_COORDS.length; ix++) {
    const rx = ROAD_COORDS[ix];
    for (let iz = 0; iz < ROAD_COORDS.length; iz++) {
      const rz = ROAD_COORDS[iz];
      const isInterior = ix > 0 && ix < 6 && iz > 0 && iz < 6;
      if (!isInterior && (ix + iz) % 2 !== 0) continue;

      const phaseIdx = (ix + iz) % 2;
      const pm = signalMats[phaseIdx];
      const nsSet = { red: pm.nsRed, yel: pm.nsYel, grn: pm.nsGrn };
      const ewSet = { red: pm.ewRed, yel: pm.ewYel, grn: pm.ewGrn };

      appendGantryCorner(rx + 13.4, rz - 13.4, Math.PI, nsSet);
      appendGantryCorner(rx - 13.4, rz + 13.4, 0, nsSet);
      appendGantryCorner(rx + 13.4, rz + 13.4, Math.PI / 2, ewSet);
      appendGantryCorner(rx - 13.4, rz - 13.4, -Math.PI / 2, ewSet);

      ctx.trafficLights.push({
        x: rx,
        z: rz,
        nsStreet: AVENUE_NAMES_NS[ix],
        ewStreet: AVENUE_NAMES_EW[iz],
        phaseGroup: phaseIdx,
        nsState: 'green',
        ewState: 'red'
      });
    }
  }

  const mGantryPoles = mergePartGeos(gantryPoleGeos);
  if (mGantryPoles) {
    const mp = new THREE.Mesh(mGantryPoles, poleGalvMat);
    mp.castShadow = true;
    worldGroup.add(mp);
  }
  const mGantryBoxes = mergePartGeos(gantryBoxGeos);
  if (mGantryBoxes) worldGroup.add(new THREE.Mesh(mGantryBoxes, signalBoxMat));
  const mGantryBlades = mergePartGeos(gantryBladeGeos);
  if (mGantryBlades) worldGroup.add(new THREE.Mesh(mGantryBlades, streetBladeMat));

  for (const [lensMat, geos] of lensGeoBuckets.entries()) {
    const mLens = mergePartGeos(geos);
    if (mLens) {
      const lm = new THREE.Mesh(mLens, lensMat);
      lm.userData.noAO = true;
      worldGroup.add(lm);
    }
  }

  // 3B. Smashable Streetlamps (Merged Pole+Arm+Head + Instanced Ground Light Pools!),
  //     Single-Mesh Fire Hydrants, Mailboxes & Street Trashcans
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d6,
    emissive: new THREE.Color(0xffbe6b),
    emissiveIntensity: 0.75,
    roughness: 0.15
  });
  worldAnim.lampBulbMat = lampBulbMat;

  const lampPoolMat = new THREE.MeshBasicMaterial({
    map: createRadialGlowTexture('255,196,115', true),
    transparent: true,
    opacity: 0.25,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  worldAnim.lampPoolMat = lampPoolMat;

  // Pre-merge static metal parts of streetlamp into 1 geometry -> halves lamp draw calls!
  const lampStructMergedGeo = mergePartGeos([
    makeTransformedCyl(0.08, 0.15, 6.4, 7, 0, 3.2, 0),
    makeTransformedBox(1.75, 0.10, 0.14, 0.8, 6.32, 0),
    makeTransformedBox(0.65, 0.14, 0.34, 1.55, 6.28, 0)
  ]);
  const lampBulbGeo = new THREE.BoxGeometry(0.48, 0.08, 0.24);
  lampBulbGeo.translate(1.55, 6.20, 0);

  const lampPoolMatrices = [];
  const spawnStreetLamp = (lx, lz, rotY, baseY = 0.18) => {
    if (isInStorePadZone(lx, lz) || isInGarageOrSafehouseZone(lx, lz)) return;
    const grp = new THREE.Group();
    grp.position.set(lx, baseY, lz);
    grp.rotation.y = rotY;

    const pole = new THREE.Mesh(lampStructMergedGeo, poleGalvMat);
    pole.castShadow = true;
    grp.add(pole);

    const bulb = new THREE.Mesh(lampBulbGeo, lampBulbMat);
    bulb.userData.noAO = true;
    grp.add(bulb);

    worldGroup.add(grp);

    const poolX = lx + Math.cos(-rotY) * 2.2;
    const poolZ = lz + Math.sin(-rotY) * 2.2;
    dummy.position.set(poolX, 0.018, poolZ);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(11.5, 1, 11.5);
    dummy.updateMatrix();
    const basePoolMatrix = dummy.matrix.clone();
    const poolIdx = lampPoolMatrices.length;
    lampPoolMatrices.push(basePoolMatrix);

    // Lightweight proxy object preserves 100% compatibility with main.js pr.poolMesh.visible
    const poolProxy = { visible: true };
    const propEntry = {
      mesh: grp,
      kind: 'lamp',
      x: lx,
      y: baseY,
      z: lz,
      vx: 0,
      vy: 0,
      vz: 0,
      rotX: 0,
      rotZ: 0,
      hit: false,
      poolMesh: poolProxy,
      poolIdx,
      basePoolMatrix,
      _poolHidden: false
    };
    ctx.props.push(propEntry);
    worldAnim.lampProps.push(propEntry);
  };

  // Single-mesh merged Fire Hydrant, Mailbox & Street Trashcan geometries
  const hydrantMat = new THREE.MeshStandardMaterial({
    color: 0xd91e18,
    roughness: 0.36,
    metalness: 0.42
  });
  const hydrantMergedGeo = mergePartGeos([
    makeTransformedCyl(0.24, 0.26, 0.12, 10, 0, 0.06, 0),
    makeTransformedCyl(0.19, 0.22, 0.66, 10, 0, 0.42, 0),
    makeTransformedSphere(0.19, 10, 8, 0, 0.75, 0),
    makeTransformedCyl(0.08, 0.08, 0.52, 8, 0, 0.50, 0, 0, 0, Math.PI / 2),
    makeTransformedCyl(0.09, 0.09, 0.14, 8, 0, 0.50, 0.20, Math.PI / 2, 0, 0)
  ]);

  const spawnHydrant = (hx, hz) => {
    if (isInStorePadZone(hx, hz) || isInGarageOrSafehouseZone(hx, hz)) return;
    const mesh = new THREE.Mesh(hydrantMergedGeo, hydrantMat);
    mesh.position.set(hx, 0.18, hz);
    mesh.castShadow = true;
    worldGroup.add(mesh);
    ctx.props.push({
      mesh,
      kind: 'hydrant',
      x: hx,
      y: 0.18,
      z: hz,
      vx: 0,
      vy: 0,
      vz: 0,
      rotX: 0,
      rotZ: 0,
      hit: false
    });
  };

  const mailboxMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.38,
    metalness: 0.45
  });
  const mbArchRaw = new THREE.CylinderGeometry(0.27, 0.27, 0.58, 12, 1, false, 0, Math.PI);
  mbArchRaw.rotateZ(Math.PI / 2);
  mbArchRaw.rotateY(Math.PI / 2);
  mbArchRaw.translate(0, 0.96, 0);
  const mailboxMergedGeo = mergePartGeos([
    makeTransformedBox(0.58, 0.88, 0.54, 0, 0.52, 0),
    mbArchRaw,
    makeTransformedBox(0.42, 0.12, 0.14, 0, 0.84, 0.28)
  ]);

  const spawnMailbox = (mx, mz, rotY = 0) => {
    if (isInStorePadZone(mx, mz) || isInGarageOrSafehouseZone(mx, mz)) return;
    const mesh = new THREE.Mesh(mailboxMergedGeo, mailboxMat);
    mesh.position.set(mx, 0.18, mz);
    mesh.rotation.y = rotY;
    mesh.castShadow = true;
    worldGroup.add(mesh);
    ctx.props.push({
      mesh,
      kind: 'mailbox',
      x: mx,
      y: 0.18,
      z: mz,
      vx: 0,
      vy: 0,
      vz: 0,
      rotX: 0,
      rotZ: 0,
      hit: false
    });
  };

  const trashcanMat = new THREE.MeshStandardMaterial({
    color: 0x2f3e46,
    roughness: 0.48,
    metalness: 0.52
  });
  const trashcanMergedGeo = mergePartGeos([
    makeTransformedCyl(0.28, 0.24, 0.82, 10, 0, 0.41, 0),
    makeTransformedCyl(0.30, 0.30, 0.10, 10, 0, 0.85, 0)
  ]);
  const spawnTrashcan = (tx, tz) => {
    if (isInStorePadZone(tx, tz) || isInGarageOrSafehouseZone(tx, tz)) return;
    const mesh = new THREE.Mesh(trashcanMergedGeo, trashcanMat);
    mesh.position.set(tx, 0.18, tz);
    mesh.castShadow = true;
    worldGroup.add(mesh);
    ctx.props.push({
      mesh,
      kind: 'trashcan',
      x: tx,
      y: 0.18,
      z: tz,
      vx: 0,
      vy: 0,
      vz: 0,
      rotX: 0,
      rotZ: 0,
      hit: false
    });
  };

  // Bus Shelters -> Merged directly into Chunk Steel, Chunk Billboards & 1 Global Glass Mesh!
  const glassShelterMat = new THREE.MeshStandardMaterial({
    color: 0x93c5fd,
    transparent: true,
    opacity: 0.36,
    roughness: 0.08,
    metalness: 0.25
  });
  const globalShelterGlassGeos = [];

  const appendBusStopToChunk = (chunk, sx, sz, rotY = 0, adIdx = 0) => {
    if (isInStorePadZone(sx, sz) || isInGarageOrSafehouseZone(sx, sz)) return;
    const baseY = 0.18;
    rotMat4.makeRotationY(rotY);

    const addPart = (bucket, g) => {
      g.applyMatrix4(rotMat4);
      g.translate(sx, baseY, sz);
      bucket.push(g);
    };

    addPart(chunk.steel, makeTransformedBox(4.5, 0.16, 1.85, 0, 2.58, 0));
    addPart(chunk.steel, makeTransformedBox(0.10, 2.55, 0.10, -2.08, 1.28, -0.78));
    addPart(chunk.steel, makeTransformedBox(0.10, 2.55, 0.10, 2.08, 1.28, -0.78));
    addPart(chunk.steel, makeTransformedBox(0.10, 2.55, 0.10, -2.08, 1.28, 0.72));
    addPart(chunk.steel, makeTransformedBox(2.5, 0.10, 0.48, -0.45, 0.50, -0.42));
    addPart(chunk.steel, makeTransformedBox(0.12, 0.48, 0.42, -1.35, 0.24, -0.42));
    addPart(chunk.steel, makeTransformedBox(0.12, 0.48, 0.42, 0.45, 0.24, -0.42));
    addPart(chunk.steel, makeTransformedBox(0.14, 2.24, 1.52, 2.05, 1.30, 0));

    addPart(globalShelterGlassGeos, makeTransformedBox(4.05, 2.35, 0.06, 0, 1.32, -0.78));

    const adPanel = makeBillboardFacesGeo(1.42, 2.12, 0, 0, 0, 0.08);
    adPanel.rotateY(Math.PI / 2);
    adPanel.translate(2.05, 1.30, 0);
    addPart(chunk.billboards[adIdx % billboardMats.length], adPanel);
  };

  // Instanced Sidewalk Concrete Planters, Boulevard Benches & Corner Safety Bollards
  const planterBoxMatrices = [];
  const planterShrubMatrices = [];
  const streetBenchWoodMatrices = [];
  const streetBenchLegMatrices = [];
  const bollardBodyMatrices = [];
  const bollardBandMatrices = [];

  const pushSidewalkPlanter = (px, pz) => {
    if (isInStorePadZone(px, pz) || isInGarageOrSafehouseZone(px, pz)) return;
    pushMatrix(planterBoxMatrices, px, 0.46, pz, 0, 0, 0, 1, 1, 1);
    pushMatrix(planterShrubMatrices, px, 0.95, pz, 0, (px + pz) % 3.14, 0, 1, 1, 1);
  };

  const pushSidewalkBench = (bx, bz, rotY = 0) => {
    if (isInStorePadZone(bx, bz) || isInGarageOrSafehouseZone(bx, bz)) return;
    pushMatrix(streetBenchWoodMatrices, bx, 0.18, bz, 0, rotY, 0, 1, 1, 1);
    pushMatrix(streetBenchLegMatrices, bx, 0.18, bz, 0, rotY, 0, 1, 1, 1);
  };

  const pushStaticBollard = (bx, bz) => {
    if (isInStorePadZone(bx, bz) || isInGarageOrSafehouseZone(bx, bz)) return;
    pushMatrix(bollardBodyMatrices, bx, 0.18, bz, 0, 0, 0, 1, 1, 1);
    pushMatrix(bollardBandMatrices, bx, 0.18, bz, 0, 0, 0, 1, 1, 1);
  };

  for (let bx = 0; bx < 6; bx++) {
    const cx = -300 + bx * 120;
    for (let bz = 0; bz < 6; bz++) {
      const cz = -300 + bz * 120;
      const chunk = getBlockChunk(bx, bz);

      spawnStreetLamp(cx - 29, cz + 46.8, -Math.PI / 2);
      spawnStreetLamp(cx + 29, cz - 46.8, Math.PI / 2);
      spawnStreetLamp(cx - 46.8, cz - 29, Math.PI);
      spawnStreetLamp(cx + 46.8, cz + 29, 0);

      spawnHydrant(cx - 43.5, cz - 46.8);
      if ((bx + bz) % 2 === 0) {
        spawnHydrant(cx + 46.8, cz + 43.2);
      }

      if ((bx * 2 + bz) % 2 === 0) {
        spawnMailbox(cx + 39.5, cz - 46.6, 0);
        spawnTrashcan(cx - 38.5, cz - 46.5);
      } else {
        spawnMailbox(cx - 46.6, cz + 38.5, Math.PI / 2);
        spawnTrashcan(cx + 46.5, cz - 38.5);
      }

      if ((bx + bz) % 2 === 0) {
        appendBusStopToChunk(chunk, cx - 32.0, cz - 45.2, Math.PI, bx * 3 + bz);
      } else {
        appendBusStopToChunk(chunk, cx + 45.2, cz - 32.0, -Math.PI / 2, bx + bz * 2);
      }

      // Fixed architectural corner safety bollards flanking crosswalk corners (away from alleys & roads)
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          pushStaticBollard(cx + sx * 46.6, cz + sz * 44.2);
          pushStaticBollard(cx + sx * 44.2, cz + sz * 46.6);
        }
      }

      if (`${bx},${bz}` !== PARK_BLOCK_KEY) {
        pushSidewalkPlanter(cx + 24.0, cz - 44.6);
        pushSidewalkPlanter(cx - 24.0, cz - 44.6);
        pushSidewalkBench(cx + 32.5, cz - 44.2, 0);
        if (!STORE_BLOCK_SET.has(`${bx},${bz}`)) {
          pushSidewalkPlanter(cx - 24.0, cz + 44.6);
          pushSidewalkBench(cx + 24.0, cz + 44.2, Math.PI);
        }
      }
    }
  }

  // Emit single-draw-call Instanced Streetlamp Ground Light Pools
  if (lampPoolMatrices.length) {
    const lpInst = new THREE.InstancedMesh(unitPlaneGeo, lampPoolMat, lampPoolMatrices.length);
    for (let i = 0; i < lampPoolMatrices.length; i++) {
      lpInst.setMatrixAt(i, lampPoolMatrices[i]);
    }
    lpInst.instanceMatrix.needsUpdate = true;
    lpInst.userData.noAO = true;
    worldGroup.add(lpInst);
    worldAnim.lampPoolInst = lpInst;
  }

  // Emit single-draw-call Instanced Planters, Benches & Bollards
  {
    const planterGeo = new THREE.BoxGeometry(2.1, 0.56, 1.05);
    const shrubGeo = mergePartGeos([
      makeTransformedSphere(0.48, 7, 6, -0.48, 0.16, 0, 1.0, 0.82, 0.9),
      makeTransformedSphere(0.56, 7, 6, 0.04, 0.22, 0.05, 1.0, 0.88, 0.95),
      makeTransformedSphere(0.46, 7, 6, 0.50, 0.14, -0.04, 0.95, 0.80, 0.9)
    ]);
    const shrubMat = new THREE.MeshStandardMaterial({ color: 0x3f6f36, roughness: 0.78 });
    const benchWoodGeo = mergePartGeos([
      makeTransformedBox(2.2, 0.10, 0.52, 0, 0.46, 0),
      makeTransformedBox(2.2, 0.44, 0.09, 0, 0.72, -0.22)
    ]);
    const benchLegGeo = mergePartGeos([
      makeTransformedBox(0.12, 0.46, 0.48, -0.88, 0.23, 0),
      makeTransformedBox(0.12, 0.46, 0.48, 0.88, 0.23, 0)
    ]);
    const benchWoodMat = new THREE.MeshStandardMaterial({ color: 0x6e472b, roughness: 0.74 });

    const bollardGeo = mergePartGeos([
      makeTransformedCyl(0.10, 0.11, 0.88, 8, 0, 0.44, 0),
      makeTransformedSphere(0.10, 8, 6, 0, 0.88, 0)
    ]);
    const bollardBandGeo = makeTransformedCyl(0.105, 0.105, 0.11, 8, 0, 0.72, 0);

    const addShadowInstanced = (geo, mat, matrices, cast = true) => {
      if (!geo || !matrices.length) return;
      const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = cast;
      inst.receiveShadow = true;
      worldGroup.add(inst);
    };

    addShadowInstanced(planterGeo, stoneTrimMat, planterBoxMatrices);
    addShadowInstanced(shrubGeo, shrubMat, planterShrubMatrices);
    addShadowInstanced(benchWoodGeo, benchWoodMat, streetBenchWoodMatrices);
    addShadowInstanced(benchLegGeo, darkSteelMat, streetBenchLegMatrices);
    addShadowInstanced(bollardGeo, darkSteelMat, bollardBodyMatrices, false);
    addShadowInstanced(bollardBandGeo, yellowPaintMat, bollardBandMatrices, false);
  }

  // Flush All 4 City Quadrant Chunk Geometry Buckets Now!
  const emitMergedToGroup = (targetGrp, geos, mat, castShadow = true, receiveShadow = true) => {
    const merged = mergePartGeos(geos);
    if (!merged) return null;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    targetGrp.add(mesh);
    return mesh;
  };

  for (let q = 0; q < 4; q++) {
    const ch = cityChunks[q];
    const grp = ch.anchorGroup;
    for (const k of facadeKeys) {
      emitMergedToGroup(grp, ch.facades[k], facadeSet[k].mat, true, true);
    }
    for (const k of podiumKeys) {
      emitMergedToGroup(grp, ch.podiums[k], podiumSet[k], true, true);
    }
    emitMergedToGroup(grp, ch.roof, roofConcreteMat, false, true);
    emitMergedToGroup(grp, ch.stone, stoneTrimMat, true, true);
    emitMergedToGroup(grp, ch.steel, darkSteelMat, true, true);
    emitMergedToGroup(grp, ch.mech, hvacMat, true, true);
    emitMergedToGroup(grp, ch.woodTank, woodTankMat, true, true);
    emitMergedToGroup(grp, ch.sidewalk, sidewalkMat, false, true);
    emitMergedToGroup(grp, ch.curb, curbTrimMat, false, true);
    emitMergedToGroup(grp, ch.alley, alleyAsphaltMat, false, true);

    for (let i = 0; i < awningMats.length; i++) {
      emitMergedToGroup(grp, ch.awnings[i], awningMats[i], true, true);
    }
    for (let i = 0; i < billboardMats.length; i++) {
      emitMergedToGroup(grp, ch.billboards[i], billboardMats[i], false, false);
    }
    for (let i = 0; i < crownNeonMats.length; i++) {
      const nm = emitMergedToGroup(grp, ch.crownNeons[i], crownNeonMats[i], false, false);
      if (nm) nm.userData.noAO = true;
    }
  }

  emitMergedToGroup(worldGroup, globalDumpsterGeos, dumpsterBodyMat, true, true);
  emitMergedToGroup(worldGroup, globalShelterGlassGeos, glassShelterMat, false, false);
  emitMergedToGroup(worldGroup, globalHeliYellowGeos, yellowPaintMat, false, true);
  emitMergedToGroup(worldGroup, globalHeliWhiteGeos, whitePaintMat, false, true);

  // 3C. 5 Iconic Stunt Ramps (ctx.ramps contract 100% preserved!)
  const rampDeckMat = new THREE.MeshStandardMaterial({
    map: createRampDeckTexture(),
    roughness: 0.52,
    metalness: 0.35
  });
  const rampBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xff9500,
    emissiveIntensity: 1.8,
    roughness: 0.2
  });
  worldAnim.rampBeaconMat = rampBeaconMat;

  const rampSpecs = [
    { x: 9.0, z: -72.0, w: 5.2, l: 11.5, h: 2.85, dirX: 0, dirZ: -1 },
    { x: -368.8, z: 38.0, w: 5.2, l: 11.5, h: 2.95, dirX: 0, dirZ: -1 },
    { x: -158.0, z: -249.0, w: 5.2, l: 11.5, h: 2.80, dirX: 1, dirZ: 0 },
    { x: -111.0, z: 52.0, w: 5.2, l: 11.5, h: 2.85, dirX: 0, dirZ: -1 },
    { x: 249.0, z: 162.0, w: 5.2, l: 11.5, h: 2.90, dirX: 0, dirZ: 1 }
  ];

  const rampPostsAll = [];
  const rampStrobesAll = [];

  for (const rs of rampSpecs) {
    const grp = new THREE.Group();
    grp.position.set(rs.x, 0.01, rs.z);
    const yaw = Math.atan2(rs.dirX, rs.dirZ);
    grp.rotation.y = yaw;

    const wedge = new THREE.Mesh(buildWedgeRampGeo(rs.w, rs.l, rs.h), rampDeckMat);
    wedge.castShadow = true;
    wedge.receiveShadow = true;
    grp.add(wedge);
    worldGroup.add(grp);

    rotMat4.makeRotationY(yaw);
    for (const sx of [-rs.w / 2 + 0.22, rs.w / 2 - 0.22]) {
      const pGeo = makeTransformedCyl(0.06, 0.06, 0.55, 6, sx, rs.h + 0.25, rs.l / 2 - 0.2);
      pGeo.applyMatrix4(rotMat4);
      pGeo.translate(rs.x, 0.01, rs.z);
      rampPostsAll.push(pGeo);

      const sGeo = makeTransformedSphere(0.16, 8, 8, sx, rs.h + 0.56, rs.l / 2 - 0.2);
      sGeo.applyMatrix4(rotMat4);
      sGeo.translate(rs.x, 0.01, rs.z);
      rampStrobesAll.push(sGeo);
    }

    const spanX = Math.abs(rs.dirX) > 0.5 ? rs.l : rs.w;
    const spanZ = Math.abs(rs.dirZ) > 0.5 ? rs.l : rs.w;
    ctx.ramps.push({
      x: rs.x,
      z: rs.z,
      w: rs.w,
      l: rs.l,
      h: rs.h,
      dirX: rs.dirX,
      dirZ: rs.dirZ,
      minX: rs.x - spanX / 2,
      maxX: rs.x + spanX / 2,
      minZ: rs.z - spanZ / 2,
      maxZ: rs.z + spanZ / 2,
      mesh: grp
    });
  }
  emitMergedToGroup(worldGroup, rampPostsAll, darkSteelMat, false, false);
  const rampStrobeMesh = emitMergedToGroup(worldGroup, rampStrobesAll, rampBeaconMat, false, false);
  if (rampStrobeMesh) rampStrobeMesh.userData.noAO = true;

  // --------------------------------------------------------------------------
  // 4. 360° SEAMLESS GTA5 CALIFORNIA HORIZON
  // --------------------------------------------------------------------------

  // 4A. WEST (x < -372 out to -1680): AAA VESPUCCI BEACH, ICONIC LIFEGUARD TOWERS,
  //     SUN LOUNGERS, DEL PERRO PLEASURE PIER & DEPTH-GRADIENT PACIFIC OCEAN
  const boardwalkMat = new THREE.MeshStandardMaterial({
    color: 0xd8cab4,
    map: concretePbr.diff || null,
    normalMap: concretePbr.nor || null,
    roughness: 0.74,
    metalness: 0.04
  });
  const boardwalk = new THREE.Mesh(makeTiledBoxGeo(12, 0.22, 820, 6, 6), boardwalkMat);
  boardwalk.position.set(-378, 0.11, 0);
  boardwalk.receiveShadow = true;
  worldGroup.add(boardwalk);

  // Low decorative concrete beach seawall coping along West edge of boardwalk
  const seaWallGeos = [
    makeTransformedBox(0.55, 0.58, 295, -383.8, 0.42, -222),
    makeTransformedBox(0.55, 0.58, 435, -383.8, 0.42, 192)
  ];
  emitMergedToGroup(worldGroup, seaWallGeos, stoneTrimMat, true, true);

  const stringLightMat = new THREE.MeshStandardMaterial({
    color: 0xfff4d2,
    emissive: 0xffb84d,
    emissiveIntensity: 0.95,
    roughness: 0.2
  });
  worldAnim.stringLightMat = stringLightMat;
  const festoonBulbMatrices = [];
  const festoonPostMatrices = [];

  for (let bz = -350; bz <= 350; bz += 26) {
    addPalmAt(-381.5, bz, 0.22, 1.05 + (Math.abs(bz) % 3) * 0.08, (bz * 0.17) % 6.28);
    if (Math.abs(bz) % 52 === 0) {
      spawnStreetLamp(-373.5, bz, 0, 0.22);
    }
    if (bz >= -182 && bz <= 78) {
      pushMatrix(festoonPostMatrices, -383.2, 2.1, bz, 0, 0, 0, 0.12, 3.9, 0.12);
      if (bz < 78) {
        for (let b = 1; b <= 5; b++) {
          const f = b / 6;
          const sag = Math.sin(f * Math.PI) * 0.52;
          pushMatrix(festoonBulbMatrices, -383.2, 3.95 - sag, bz + f * 26, 0, 0, 0, 1, 1, 1);
        }
      }
    }
  }

  // Natural Undulating Golden Vespucci Sand Beach with Vertex-Color Moisture & Dune Variation
  const beachSandTex = createBeachSandTextures();
  const sandGeo = new THREE.PlaneGeometry(98, 1900, 32, 110);
  sandGeo.rotateX(-Math.PI / 2);
  const sUv = sandGeo.attributes.uv;
  for (let i = 0; i < sUv.count; i++) {
    sUv.setXY(i, sUv.getX(i) * 18, sUv.getY(i) * 240);
  }
  sUv.needsUpdate = true;

  const sPos = sandGeo.attributes.position;
  const sandColors = new Float32Array(sPos.count * 3);
  const cDryDune = new THREE.Color(0xf1dfc1);
  const cGoldSand = new THREE.Color(0xe3c596);
  const cWetSand = new THREE.Color(0x9a7d56);
  const cDuneScrub = new THREE.Color(0xb8b288);
  const tmpSandCol = new THREE.Color();

  const sampleSandY = (wx, wz) => {
    const lx = wx - -431; // -49 .. +49
    const t = THREE.MathUtils.clamp((49 - lx) / 98, 0, 1); // 0 at boardwalk (-382) -> 1 at surf (-480)
    const duneSwale =
      (Math.sin(wz * 0.024 + 0.5) * 0.34 +
        Math.cos(wz * 0.062 - lx * 0.08) * 0.18 +
        Math.sin(lx * 0.14 + wz * 0.04) * 0.12) *
      Math.sin(Math.min(1, t * 1.4) * Math.PI) *
      (1 - t * 0.55);
    return 0.18 * (1 - t) - Math.pow(Math.max(0, t), 1.62) * 3.15 + duneSwale;
  };

  for (let i = 0; i < sPos.count; i++) {
    const lx = sPos.getX(i);
    const lz = sPos.getZ(i);
    const wx = lx - 431;
    const t = THREE.MathUtils.clamp((49 - lx) / 98, 0, 1);
    const y = sampleSandY(wx, lz);
    sPos.setY(i, y);

    const mottling = Math.sin(lz * 0.045 + lx * 0.11) * 0.5 + 0.5;
    if (t < 0.22) {
      tmpSandCol.lerpColors(cDryDune, cDuneScrub, mottling * 0.28 * (1 - t / 0.22));
    } else if (t < 0.44) {
      tmpSandCol.lerpColors(cDryDune, cGoldSand, (t - 0.22) / 0.22);
    } else {
      const wetT = THREE.MathUtils.smoothstep(t, 0.44, 0.64);
      tmpSandCol.lerpColors(cGoldSand, cWetSand, wetT);
    }
    sandColors[i * 3] = tmpSandCol.r;
    sandColors[i * 3 + 1] = tmpSandCol.g;
    sandColors[i * 3 + 2] = tmpSandCol.b;
  }
  sandGeo.setAttribute('color', new THREE.BufferAttribute(sandColors, 3));
  sandGeo.computeVertexNormals();

  const sandMat = new THREE.MeshStandardMaterial({
    map: beachSandTex.diffTex,
    bumpMap: beachSandTex.bumpTex,
    bumpScale: 0.14,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.02
  });
  const beachMesh = new THREE.Mesh(sandGeo, sandMat);
  beachMesh.position.set(-431, 0, 0);
  beachMesh.receiveShadow = true;
  worldGroup.add(beachMesh);

  // Glossy Wet Shoreline Mirror Sand Band right where Pacific surf washes in & out
  const wetShoreBandMat = new THREE.MeshStandardMaterial({
    color: 0x7c6548,
    roughness: 0.14,
    metalness: 0.18,
    envMapIntensity: 0.85,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1
  });
  const wetShoreBand = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 1750), wetShoreBandMat);
  wetShoreBand.rotation.x = -Math.PI / 2;
  wetShoreBand.position.set(-422.5, -0.82, 0);
  wetShoreBand.userData.noAO = true;
  worldGroup.add(wetShoreBand);

  // ICONIC VESPUCCI BEACH POWDER-BLUE WOODEN LIFEGUARD TOWERS (Merged Across All 6 Towers!)
  const towerTimberMat = new THREE.MeshStandardMaterial({
    color: 0x8b6b4e,
    roughness: 0.82,
    metalness: 0.04
  });
  const towerPowderBlueMat = new THREE.MeshStandardMaterial({
    map: createLifeguardSidingTexture(),
    roughness: 0.62,
    metalness: 0.05
  });
  const towerWhiteTrimMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fb,
    roughness: 0.52,
    metalness: 0.08
  });
  const towerGlassMat = new THREE.MeshStandardMaterial({
    color: 0x102a3d,
    roughness: 0.10,
    metalness: 0.72,
    envMapIntensity: 1.35
  });
  const rescueRedMat = new THREE.MeshStandardMaterial({
    color: 0xef2323,
    emissive: 0x7f1d1d,
    emissiveIntensity: 0.18,
    roughness: 0.34,
    metalness: 0.12
  });

  const lgTimberGeos = [];
  const lgBlueGeos = [];
  const lgWhiteGeos = [];
  const lgGlassGeos = [];
  const lgRescueGeos = [];

  // Placed so beach_noon camera (-355, 4.8, 24 -> -405, 4.2, -55) frames multiple towers prominently!
  const lifeguardTowerCoords = [
    { x: -396.5, z: -228, yaw: 0.04 },
    { x: -397.5, z: -126, yaw: -0.05 },
    { x: -395.5, z: -14, yaw: 0.08 },
    { x: -398.0, z: 36, yaw: -0.06 },
    { x: -396.5, z: 118, yaw: 0.05 },
    { x: -397.5, z: 218, yaw: -0.04 }
  ];

  for (const lt of lifeguardTowerCoords) {
    const gy = sampleSandY(lt.x, lt.z);
    rotMat4.makeRotationY(lt.yaw);
    const pushLG = (bucket, raw) => {
      raw.applyMatrix4(rotMat4);
      raw.translate(lt.x, gy, lt.z);
      bucket.push(raw);
    };

    const deckY = 1.95;
    // 1. Elevated Stilt Substructure + Cross-Bracing + Wrap-Around Catwalk Deck
    for (const sx of [-1.45, 1.45]) {
      for (const sz of [-1.55, 1.55]) {
        pushLG(lgTimberGeos, makeTransformedBox(0.24, deckY + 0.7, 0.24, sx, (deckY - 0.5) * 0.5, sz));
      }
      // Diagonal X-bracing on North & South sides
      pushLG(lgTimberGeos, makeTransformedBox(0.14, 2.55, 0.14, sx, deckY * 0.48, 0, 0.78, 0, 0));
      pushLG(lgTimberGeos, makeTransformedBox(0.14, 2.55, 0.14, sx, deckY * 0.48, 0, -0.78, 0, 0));
    }
    for (const sz of [-1.55, 1.55]) {
      pushLG(lgTimberGeos, makeTransformedBox(0.14, 2.45, 0.14, 0, deckY * 0.48, sz, 0, 0, 0.75));
      pushLG(lgTimberGeos, makeTransformedBox(0.14, 2.45, 0.14, 0, deckY * 0.48, sz, 0, 0, -0.75));
    }
    // Wide wrap-around wooden observation deck (4.7m x 4.9m)
    pushLG(lgTimberGeos, makeTransformedBox(4.75, 0.22, 4.95, -0.15, deckY, 0));

    // Perimeter wooden deck railings + corner posts
    const railH = 0.96;
    for (const rx of [-2.42, 2.02]) {
      for (const rz of [-2.35, 0, 2.35]) {
        pushLG(lgWhiteGeos, makeTransformedBox(0.11, railH, 0.11, rx, deckY + railH * 0.5, rz));
      }
    }
    // Seaward (-X), North (-Z), South (+Z) top & mid guardrails (leaving +X rear ramp entry open)
    pushLG(lgWhiteGeos, makeTransformedBox(0.10, 0.10, 4.85, -2.42, deckY + railH, 0));
    pushLG(lgWhiteGeos, makeTransformedBox(0.10, 0.08, 4.85, -2.42, deckY + railH * 0.52, 0));
    pushLG(lgWhiteGeos, makeTransformedBox(4.55, 0.10, 0.10, -0.20, deckY + railH, -2.35));
    pushLG(lgWhiteGeos, makeTransformedBox(4.55, 0.08, 0.10, -0.20, deckY + railH * 0.52, -2.35));
    pushLG(lgWhiteGeos, makeTransformedBox(4.55, 0.10, 0.10, -0.20, deckY + railH, 2.35));
    pushLG(lgWhiteGeos, makeTransformedBox(4.55, 0.08, 0.10, -0.20, deckY + railH * 0.52, 2.35));

    // 2. Sloped Wooden Access Ramp + Twin Handrails descending +X toward boardwalk sand!
    const rampLen = 4.65;
    const rampAngle = 0.42; // ~24 deg slope
    pushLG(lgTimberGeos, makeTransformedBox(rampLen, 0.16, 1.35, 4.05, deckY * 0.50, 0, 0, 0, -rampAngle));
    for (const rz of [-0.62, 0.62]) {
      pushLG(lgWhiteGeos, makeTransformedBox(rampLen, 0.09, 0.09, 4.05, deckY * 0.50 + 0.88, rz, 0, 0, -rampAngle));
      pushLG(lgTimberGeos, makeTransformedBox(0.11, 0.95, 0.11, 6.12, 0.48, rz));
    }

    // 3. Powder-Blue Clapboard Lifeguard Cabin + Panoramic Observation Windows + White Corner Trim
    const cabW = 3.05;
    const cabD = 3.25;
    const lowerWallH = 1.25;
    const winBandH = 1.05;
    pushLG(lgBlueGeos, makeTransformedBox(cabW, lowerWallH, cabD, 0.10, deckY + 0.11 + lowerWallH * 0.5, 0));
    pushLG(lgBlueGeos, makeTransformedBox(cabW * 0.96, 0.38, cabD * 0.96, 0.10, deckY + 0.11 + lowerWallH + winBandH + 0.18, 0));

    // Rear powder-blue door & corner structural mullions
    pushLG(lgBlueGeos, makeTransformedBox(0.16, winBandH, 1.15, 0.10 + cabW * 0.48, deckY + 0.11 + lowerWallH + winBandH * 0.5, 0));
    for (const cxOff of [-cabW * 0.49, cabW * 0.49]) {
      for (const czOff of [-cabD * 0.49, cabD * 0.49]) {
        pushLG(lgWhiteGeos, makeTransformedBox(0.16, lowerWallH + winBandH + 0.35, 0.16, 0.10 + cxOff, deckY + 1.32, czOff));
      }
    }
    // White window sill & header trim
    pushLG(lgWhiteGeos, makeTransformedBox(cabW + 0.14, 0.10, cabD + 0.14, 0.10, deckY + 0.11 + lowerWallH, 0));

    // Tinted panoramic lookout glass (slightly canted outward on seaward -X front!)
    pushLG(lgGlassGeos, makeTransformedBox(cabW - 0.22, winBandH, cabD - 0.22, 0.08, deckY + 0.11 + lowerWallH + winBandH * 0.5, 0));
    pushLG(lgGlassGeos, makeTransformedBox(0.12, winBandH, cabD - 0.26, 0.10 - cabW * 0.51, deckY + 0.11 + lowerWallH + winBandH * 0.5, 0, 0, 0, 0.10));

    // 4. Overhanging Sloped Coastal Roof (Higher on seaward -X front for glare shield & ocean sightline!)
    const roofY = deckY + 2.86;
    pushLG(lgPowderRoofHelper(lgBlueGeos, lgWhiteGeos, roofY));

    // 5. Iconic Bright Red Torpedo Rescue Tubes ("Baywatch" cans) & Lifebuoy Ring!
    // Rescue tube #1 mounted on seaward front railing
    pushLG(lgRescueGeos, makeTransformedCyl(0.11, 0.11, 1.05, 8, -2.50, deckY + 0.62, 0.85, Math.PI / 2, 0, 0));
    pushLG(lgRescueGeos, makeTransformedSphere(0.11, 8, 6, -2.50, deckY + 0.62, 1.37));
    pushLG(lgRescueGeos, makeTransformedSphere(0.11, 8, 6, -2.50, deckY + 0.62, 0.33));
    // Rescue tube #2 mounted angled on side cabin wall
    pushLG(lgRescueGeos, makeTransformedCyl(0.10, 0.10, 1.02, 8, 0.15, deckY + 0.82, cabD * 0.54, 0, 0, 0.35));
    // Red rescue ring buoy on North cabin wall
    const buoy = new THREE.TorusGeometry(0.32, 0.085, 8, 16);
    buoy.translate(-0.45, deckY + 0.78, -cabD * 0.54);
    pushLG(lgRescueGeos, buoy);
  }

  function lgPowderRoofHelper(blueArr, whiteArr, ry) {
    // White fascia overhang slab + powder-blue weather-shield top cap tilted at 0.11 rad
    whiteArr.push(
      (() => {
        const g = makeTransformedBox(4.35, 0.16, 4.45, -0.02, ry, 0, 0, 0, -0.11);
        g.applyMatrix4(rotMat4);
        return g;
      })()
    );
    // Note: pushLG applies rotMat4 + translate, so return top cap un-rotated for pushLG!
    // Undo the extra rotMat4 on whiteArr last item by building both cleanly via pushLG pattern:
    whiteArr.pop();
    const slab = makeTransformedBox(4.35, 0.16, 4.45, -0.02, ry, 0, 0, 0, -0.11);
    // Add thin blue roof top skin directly onto blueArr via same local transform
    const topCap = makeTransformedBox(4.25, 0.10, 4.35, -0.02, ry + 0.11, 0, 0, 0, -0.11);
    topCap.applyMatrix4(rotMat4);
    // Wait — keep coordinates clean: add white fascia via pushLG return, and push topCap with exact lt offset!
    topCap.dispose();
    return slab;
  }

  // Add blue roof caps cleanly for each lifeguard tower
  for (const lt of lifeguardTowerCoords) {
    const gy = sampleSandY(lt.x, lt.z);
    rotMat4.makeRotationY(lt.yaw);
    const cap = makeTransformedBox(4.25, 0.11, 4.35, -0.02, 1.95 + 2.97, 0, 0, 0, -0.11);
    cap.applyMatrix4(rotMat4);
    cap.translate(lt.x, gy, lt.z);
    lgBlueGeos.push(cap);
  }

  emitMergedToGroup(worldGroup, lgTimberGeos, towerTimberMat, true, true);
  emitMergedToGroup(worldGroup, lgBlueGeos, towerPowderBlueMat, true, true);
  emitMergedToGroup(worldGroup, lgWhiteGeos, towerWhiteTrimMat, true, true);
  emitMergedToGroup(worldGroup, lgGlassGeos, towerGlassMat, false, false);
  emitMergedToGroup(worldGroup, lgRescueGeos, rescueRedMat, true, false);

  // COLORFUL STRIPED BEACH UMBRELLAS, RECLINING SUN LOUNGERS & BEACH TOWELS (3 InstancedMeshes!)
  const umbrellaPalette = [0xef4444, 0x0ea5e9, 0xfacc15, 0xf97316, 0x14b8a6, 0xec4899, 0x3b82f6];
  const umbrellaCanopyGeo = new THREE.ConeGeometry(1.95, 0.68, 10);
  umbrellaCanopyGeo.translate(0, 2.32, 0);
  const umbrellaCanopyMat = new THREE.MeshStandardMaterial({
    map: createUmbrellaCanopyTexture(),
    roughness: 0.62,
    metalness: 0.02,
    side: THREE.DoubleSide
  });

  // Pole + Pair of White Reclining Sun Loungers (Flat bed + angled headrest + legs) in 1 instanced geometry!
  const loungerFrameGeo = mergePartGeos([
    // Center umbrella pole
    makeTransformedCyl(0.045, 0.05, 2.38, 6, 0, 1.19, 0),
    // Left Sun Lounger (z = -1.25)
    makeTransformedBox(1.35, 0.08, 0.72, -0.25, 0.34, -1.25),
    makeTransformedBox(0.68, 0.08, 0.72, 0.68, 0.54, -1.25, 0, 0, 0.48),
    makeTransformedBox(0.08, 0.34, 0.66, -0.80, 0.17, -1.25),
    makeTransformedBox(0.08, 0.34, 0.66, 0.38, 0.17, -1.25),
    // Right Sun Lounger (z = +1.25)
    makeTransformedBox(1.35, 0.08, 0.72, -0.25, 0.34, 1.25),
    makeTransformedBox(0.68, 0.08, 0.72, 0.68, 0.54, 1.25, 0, 0, 0.48),
    makeTransformedBox(0.08, 0.34, 0.66, -0.80, 0.17, 1.25),
    makeTransformedBox(0.08, 0.34, 0.66, 0.38, 0.17, 1.25)
  ]);

  // Cushions & Beach Towel next to lounger (colored per instance!)
  const towelCushionGeo = mergePartGeos([
    makeTransformedBox(1.26, 0.05, 0.64, -0.24, 0.40, -1.25),
    makeTransformedBox(1.26, 0.05, 0.64, -0.24, 0.40, 1.25),
    makeTransformedBox(1.75, 0.03, 0.92, -0.35, 0.04, 2.45)
  ]);
  const towelMat = new THREE.MeshStandardMaterial({ roughness: 0.80, metalness: 0.02 });

  const beachSetSpecs = [];
  for (let bz = -265; bz <= 265; bz += 19) {
    if (Math.abs(bz - -60) < 20) continue; // Keep Pier underpass clear
    // Skip immediate footprints of lifeguard towers
    if (lifeguardTowerCoords.some((lt) => Math.abs(bz - lt.z) < 8.5)) continue;
    const row = Math.abs(Math.round(bz / 19)) % 2;
    const ux = -403.5 - row * 5.8 - (rng() * 2.5);
    const uz = bz + (rng() - 0.5) * 4.0;
    const uy = sampleSandY(ux, uz);
    beachSetSpecs.push({
      x: ux,
      y: uy,
      z: uz,
      yaw: (rng() - 0.5) * 0.36,
      colA: umbrellaPalette[beachSetSpecs.length % umbrellaPalette.length],
      colB: umbrellaPalette[(beachSetSpecs.length * 3 + 2) % umbrellaPalette.length]
    });
  }

  if (beachSetSpecs.length) {
    const canInst = new THREE.InstancedMesh(umbrellaCanopyGeo, umbrellaCanopyMat, beachSetSpecs.length);
    const frmInst = new THREE.InstancedMesh(loungerFrameGeo, towerWhiteTrimMat, beachSetSpecs.length);
    const twlInst = new THREE.InstancedMesh(towelCushionGeo, towelMat, beachSetSpecs.length);
    const tmpC = new THREE.Color();

    for (let i = 0; i < beachSetSpecs.length; i++) {
      const bs = beachSetSpecs[i];
      dummy.position.set(bs.x, bs.y, bs.z);
      dummy.rotation.set(0, bs.yaw, 0.06);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      canInst.setMatrixAt(i, dummy.matrix);
      canInst.setColorAt(i, tmpC.setHex(bs.colA));

      dummy.rotation.set(0, bs.yaw, 0);
      dummy.updateMatrix();
      frmInst.setMatrixAt(i, dummy.matrix);
      twlInst.setMatrixAt(i, dummy.matrix);
      twlInst.setColorAt(i, tmpC.setHex(bs.colB));
    }
    canInst.instanceMatrix.needsUpdate = true;
    if (canInst.instanceColor) canInst.instanceColor.needsUpdate = true;
    canInst.castShadow = true;
    frmInst.instanceMatrix.needsUpdate = true;
    frmInst.castShadow = true;
    frmInst.receiveShadow = true;
    twlInst.instanceMatrix.needsUpdate = true;
    if (twlInst.instanceColor) twlInst.instanceColor.needsUpdate = true;
    twlInst.receiveShadow = true;

    worldGroup.add(canInst, frmInst, twlInst);
  }

  // VESPUCCI / DEL PERRO PLEASURE PIER, NEON ARCHWAY, PAVILIONS & FERRIS WHEEL
  buildVespucciPierAndFerrisWheel(-382, -60);

  function buildVespucciPierAndFerrisWheel(startX, pierZ) {
    const pierLen = 156;
    const pierW = 24;
    const centerPierX = startX - pierLen / 2;

    const pierDeckMat = new THREE.MeshStandardMaterial({
      map: createPierPlankTexture(),
      roughness: 0.78,
      metalness: 0.04
    });
    const deckGeo = makeTiledBoxGeo(pierLen, 1.15, pierW, 6, 6);
    const deck = new THREE.Mesh(deckGeo, pierDeckMat);
    deck.position.set(centerPierX, 2.25, pierZ);
    deck.castShadow = true;
    deck.receiveShadow = true;
    worldGroup.add(deck);

    // Timber trestle pilings + cross-braces + white seaside railings (2 merged meshes!)
    const pilingMat = new THREE.MeshStandardMaterial({ color: 0x463222, roughness: 0.90 });
    const pilingGeos = [];
    const pierRailGeos = [];

    for (let px = startX - 6; px >= startX - pierLen + 4; px -= 13) {
      for (const pz of [pierZ - 9.8, pierZ - 3.2, pierZ + 3.2, pierZ + 9.8]) {
        pilingGeos.push(makeTransformedCyl(0.36, 0.42, 7.8, 8, px, -0.8, pz));
      }
      // Timber cross-bracing between pilings
      pilingGeos.push(makeTransformedBox(0.24, 0.28, pierW - 2.2, px, 0.95, pierZ));
      pilingGeos.push(makeTransformedBox(0.18, 6.2, 0.18, px, 0.2, pierZ - 6.5, 0.65, 0, 0));
      pilingGeos.push(makeTransformedBox(0.18, 6.2, 0.18, px, 0.2, pierZ + 6.5, -0.65, 0, 0));

      for (const sz of [-11.5, 11.5]) {
        pierRailGeos.push(makeTransformedBox(0.18, 1.25, 0.18, px, 3.42, pierZ + sz));
        pushMatrix(festoonPostMatrices, px, 4.55, pierZ + sz, 0, 0, 0, 0.12, 3.6, 0.12);
        if (px - 13 >= startX - pierLen + 4) {
          for (let b = 1; b <= 3; b++) {
            const f = b / 4;
            const sag = Math.sin(f * Math.PI) * 0.42;
            pushMatrix(festoonBulbMatrices, px - f * 13, 6.22 - sag, pierZ + sz, 0, 0, 0, 1, 1, 1);
          }
        }
      }
    }
    for (const sz of [-11.5, 11.5]) {
      pierRailGeos.push(makeTransformedBox(pierLen - 2, 0.16, 0.18, centerPierX, 4.02, pierZ + sz));
      pierRailGeos.push(makeTransformedBox(pierLen - 2, 0.12, 0.14, centerPierX, 3.45, pierZ + sz));
    }
    pierRailGeos.push(makeTransformedBox(0.18, 0.16, pierW - 1, startX - pierLen + 1.2, 4.02, pierZ));
    emitMergedToGroup(worldGroup, pilingGeos, pilingMat, true, true);
    emitMergedToGroup(worldGroup, pierRailGeos, towerWhiteTrimMat, true, true);

    // Iconic Del Perro Pier Illuminated Neon Archway Portal + Steel Lattice Columns
    const pierArchTex = createPierNeonArchTexture();
    const pierArchSignMat = new THREE.MeshStandardMaterial({
      map: pierArchTex,
      emissiveMap: pierArchTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.85,
      roughness: 0.28,
      metalness: 0.15
    });
    worldAnim.pierArchMat = pierArchSignMat;

    const pierSteelGeos = [];
    for (const sz of [-10.4, 10.4]) {
      pierSteelGeos.push(makeTransformedBox(0.95, 9.2, 0.95, startX - 2.5, 4.8, pierZ + sz));
      pierSteelGeos.push(makeTransformedBox(0.45, 9.2, 0.45, startX - 4.0, 4.8, pierZ + sz));
      for (let ty = 1.5; ty <= 8.5; ty += 1.8) {
        pierSteelGeos.push(makeTransformedBox(1.8, 0.22, 0.22, startX - 3.25, ty, pierZ + sz));
      }
    }
    pierSteelGeos.push(makeTransformedBox(1.3, 3.2, 22.8, startX - 3.2, 9.5, pierZ));

    // Dual-sided neon signboard facing East (city/boardwalk) and West (ocean)
    const archSignGeo = makeBillboardFacesGeo(21.4, 2.85, 0, 0, 0, 0.72);
    archSignGeo.rotateY(Math.PI / 2);
    archSignGeo.translate(startX - 3.2, 9.5, pierZ);
    const archSignMesh = new THREE.Mesh(archSignGeo, pierArchSignMat);
    archSignMesh.userData.noAO = true;
    worldGroup.add(archSignMesh);

    // Pier Amusement Pavilions (Arcade Diner + Souvenir Kiosk + Coaster Silhouette Track)
    const pierPavilionGeos = [
      makeSideWallsGeo(14.5, 4.4, 8.2, startX - 44, 5.02, pierZ - 5.2, 14.5, 4.4, true),
      makeSideWallsGeo(11.0, 4.0, 7.2, startX - 68, 4.82, pierZ + 5.6, 11.0, 4.0, true),
      makeSideWallsGeo(9.5, 3.8, 8.5, startX - 138, 4.72, pierZ, 9.5, 3.8, true)
    ];
    emitMergedToGroup(worldGroup, pierPavilionGeos, podiumSet.commercial, true, true);

    const pavilionRoofGeos = [
      makeTransformedBox(15.6, 0.45, 9.2, startX - 44, 7.35, pierZ - 5.2),
      makeTransformedBox(12.0, 0.45, 8.2, startX - 68, 6.95, pierZ + 5.6),
      makeTransformedBox(10.6, 0.45, 9.6, startX - 138, 6.75, pierZ)
    ];
    emitMergedToGroup(worldGroup, pavilionRoofGeos, rescueRedMat, true, true);

    // West Coaster scenic wave track silhouette along North side of Pier
    const coasterGeos = [];
    for (let i = 0; i < 14; i++) {
      const x0 = startX - 28 - i * 8.2;
      const x1 = x0 - 8.2;
      const h0 = 7.2 + Math.sin(i * 0.72) * 3.8;
      const h1 = 7.2 + Math.sin((i + 1) * 0.72) * 3.8;
      const midX = (x0 + x1) * 0.5;
      const midY = (h0 + h1) * 0.5;
      const slope = Math.atan2(h1 - h0, 8.2);
      const segLen = Math.hypot(8.2, h1 - h0);
      coasterGeos.push(makeTransformedBox(segLen + 0.2, 0.32, 1.4, midX, midY, pierZ - 9.8, 0, 0, -slope));
      coasterGeos.push(makeTransformedCyl(0.18, 0.22, h0 - 2.6, 6, x0, 2.6 + (h0 - 2.6) * 0.5, pierZ - 9.8));
    }
    emitMergedToGroup(worldGroup, coasterGeos, rescueRedMat, true, false);
    emitMergedToGroup(worldGroup, pierSteelGeos, darkSteelMat, true, true);

    // Giant Illuminated Del Perro / Vespucci Neon Ferris Wheel
    const wheelX = startX - 106;
    const hubY = 33.0;
    const radius = 24.8;

    const legGeos = [];
    for (const sz of [-3.5, 3.5]) {
      for (const dir of [-1, 1]) {
        legGeos.push(
          makeTransformedCyl(0.45, 0.68, 34.0, 8, wheelX + dir * 7.8, 17.8, pierZ + sz, 0, 0, dir * 0.24)
        );
      }
    }
    emitMergedToGroup(worldGroup, legGeos, towerWhiteTrimMat, true, true);

    const ferrisNeonMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0xe879f9,
      emissiveIntensity: 1.55,
      roughness: 0.2
    });
    const ferrisGoldNeonMat = new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.45,
      roughness: 0.2
    });
    worldAnim.ferrisNeonMat = ferrisNeonMat;
    worldAnim.ferrisGoldNeonMat = ferrisGoldNeonMat;

    const wheelPivot = new THREE.Group();
    wheelPivot.position.set(wheelX, hubY, pierZ);
    worldGroup.add(wheelPivot);
    worldAnim.ferrisWheelRim = wheelPivot;

    const rimNeonGeos = [];
    const rimGoldGeos = [];
    for (const rz of [-2.2, 2.2]) {
      const outerT = new THREE.TorusGeometry(radius, 0.42, 10, 44);
      outerT.translate(0, 0, rz);
      rimNeonGeos.push(outerT);

      const midT = new THREE.TorusGeometry(radius * 0.66, 0.28, 8, 36);
      midT.translate(0, 0, rz);
      rimGoldGeos.push(midT);

      const innerT = new THREE.TorusGeometry(radius * 0.34, 0.22, 8, 28);
      innerT.translate(0, 0, rz);
      rimNeonGeos.push(innerT);
    }
    rimGoldGeos.push(makeTransformedCyl(1.45, 1.45, 6.2, 12, 0, 0, 0, Math.PI / 2, 0, 0));

    const numSpokes = 16;
    const gondolaSharedMats = [0xef4444, 0x0ea5e9, 0xfacc15, 0xec4899].map(
      (hex) =>
        new THREE.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.46,
          roughness: 0.28
        })
    );
    const sharedGondolaGeo = mergePartGeos([
      makeTransformedCyl(0.08, 0.08, 1.5, 6, 0, -0.75, 0),
      makeTransformedBox(2.5, 0.24, 3.2, 0, -1.45, 0),
      makeTransformedBox(2.3, 1.65, 3.0, 0, -2.55, 0)
    ]);

    for (let i = 0; i < numSpokes; i++) {
      const ang = (i / numSpokes) * Math.PI * 2;
      if (i < numSpokes / 2) {
        const bucket = i % 2 === 0 ? rimNeonGeos : rimGoldGeos;
        for (const rz of [-2.1, 2.1]) {
          bucket.push(makeTransformedCyl(0.13, 0.13, radius * 2, 6, 0, 0, rz, 0, 0, ang));
        }
      }

      const gondolaPivot = new THREE.Group();
      gondolaPivot.position.set(Math.cos(ang) * radius, Math.sin(ang) * radius, 0);
      const cab = new THREE.Mesh(sharedGondolaGeo, gondolaSharedMats[i % gondolaSharedMats.length]);
      gondolaPivot.add(cab);
      wheelPivot.add(gondolaPivot);
      worldAnim.ferrisGondolas.push(gondolaPivot);
    }

    const mRimA = emitMergedToGroup(wheelPivot, rimNeonGeos, ferrisNeonMat, false, false);
    if (mRimA) mRimA.userData.noAO = true;
    const mRimB = emitMergedToGroup(wheelPivot, rimGoldGeos, ferrisGoldNeonMat, false, false);
    if (mRimB) mRimB.userData.noAO = true;
  }

  // Emit Instanced Boardwalk & Pier Festoon String Light Posts & Bulbs
  if (festoonPostMatrices.length) {
    const postInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      darkSteelMat,
      festoonPostMatrices.length
    );
    for (let i = 0; i < festoonPostMatrices.length; i++) postInst.setMatrixAt(i, festoonPostMatrices[i]);
    postInst.instanceMatrix.needsUpdate = true;
    worldGroup.add(postInst);
  }
  if (festoonBulbMatrices.length) {
    const bulbInst = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.16, 6, 6),
      stringLightMat,
      festoonBulbMatrices.length
    );
    for (let i = 0; i < festoonBulbMatrices.length; i++) bulbInst.setMatrixAt(i, festoonBulbMatrices[i]);
    bulbInst.instanceMatrix.needsUpdate = true;
    bulbInst.userData.noAO = true;
    worldGroup.add(bulbInst);
  }

  // AAA DEPTH-GRADIENT CALIFORNIA PACIFIC OCEAN (Zero Noon Silver Washout!)
  // Deep Pacific Navy offshore -> Vibrant Marine Cobalt -> Crystal Vespucci Turquoise shallows!
  const oceanNormalTex = createOceanNormalTexture();
  oceanNormalTex.repeat.set(52, 92);
  worldAnim.oceanNormalTex = oceanNormalTex;

  const oceanMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    normalMap: oceanNormalTex,
    normalScale: new THREE.Vector2(0.58, 0.58),
    roughness: 0.24,
    metalness: 0.05,
    envMapIntensity: 0.55
  });
  // Dual counter-scrolling normal ripples in shader for realistic sparkling sun glitter without sliding-plate artifact!
  oceanMat.onBeforeCompile = (shader) => {
    shader.uniforms.uOceanTime = worldAnim.oceanTimeUniform;
    shader.fragmentShader =
      'uniform float uOceanTime;\n' +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 uvWaveA = vNormalMapUv + vec2(uOceanTime * 0.018, uOceanTime * 0.011);
          vec2 uvWaveB = vNormalMapUv * 2.35 + vec2(-uOceanTime * 0.024, uOceanTime * 0.019);
          vec3 mapN1 = texture2D( normalMap, uvWaveA ).xyz * 2.0 - 1.0;
          vec3 mapN2 = texture2D( normalMap, uvWaveB ).xyz * 2.0 - 1.0;
          vec3 mapN = normalize(vec3((mapN1.xy + mapN2.xy * 0.65) * normalScale, mapN1.z));
          normal = normalize( tbn * mapN );
        #else
          #include <normal_fragment_maps>
        #endif`
      );
  };
  oceanMat.customProgramCacheKey = () => 'los_metro_pacific_ocean_v2';
  worldAnim.oceanMat = oceanMat;

  const oceanGeo = new THREE.PlaneGeometry(1320, 3500, 64, 32);
  oceanGeo.rotateX(-Math.PI / 2);
  const oPos = oceanGeo.attributes.position;
  const oCols = new Float32Array(oPos.count * 3);
  const cDeepPacific = new THREE.Color(0x052847);   // Deep offshore California Pacific blue
  const cMidCobalt = new THREE.Color(0x095280);     // Mid-coastal Malibu marine blue
  const cShallowTurq = new THREE.Color(0x0d8da3);   // Near-shore emerald-turquoise
  const cSurfAqua = new THREE.Color(0x28b8bd);      // Shallow surf-break turquoise
  const tmpOceanCol = new THREE.Color();

  for (let i = 0; i < oPos.count; i++) {
    const wx = oPos.getX(i) - 1078; // Spans -1738 .. -418
    const wz = oPos.getZ(i);
    // Distance offshore from shoreline (x = -418)
    const distOffshore = Math.max(0, -418 - wx + Math.sin(wz * 0.012) * 6.0);
    if (distOffshore < 26) {
      tmpOceanCol.lerpColors(cSurfAqua, cShallowTurq, distOffshore / 26);
    } else if (distOffshore < 95) {
      tmpOceanCol.lerpColors(cShallowTurq, cMidCobalt, (distOffshore - 26) / 69);
    } else {
      const deepT = THREE.MathUtils.clamp((distOffshore - 95) / 290, 0, 1);
      tmpOceanCol.lerpColors(cMidCobalt, cDeepPacific, deepT);
    }
    oCols[i * 3] = tmpOceanCol.r;
    oCols[i * 3 + 1] = tmpOceanCol.g;
    oCols[i * 3 + 2] = tmpOceanCol.b;
  }
  oceanGeo.setAttribute('color', new THREE.BufferAttribute(oCols, 3));

  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.set(-1078, -0.95, 0);
  oceanMesh.userData.noAO = true;
  worldGroup.add(oceanMesh);

  // Animated Scalloped Lacy Whitewater Surf Foam Breakers washing onto Vespucci Sand
  const surfFoamTex = createSurfFoamTexture();
  const surfMatBase = new THREE.MeshBasicMaterial({
    map: surfFoamTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.82,
    depthWrite: false
  });
  for (let s = 0; s < 4; s++) {
    const sm = surfMatBase.clone();
    const width = s === 3 ? 8.5 : 10.5;
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(width, 1700), sm);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(-422 - s * 7.5, -0.86 + s * 0.008, s * 11);
    strip.userData.noAO = true;
    worldGroup.add(strip);
    worldAnim.surfStrips.push({
      mesh: strip,
      mat: sm,
      phase: s * 1.57,
      isOuterBreaker: s === 3
    });
  }

  // Shared California Chaparral + Granite Rock Terrain Textures for North & East Mountains
  const chaparralTextures = createChaparralTerrainTextures();

  // 4B. NORTH (z < -372 out to -1430): AAA VINEWOOD HILLS, GRANITE OUTCROPS,
  //     CHAPARRAL SCRUB & PERFECTLY CENTERED "LOS METRO" LANDMARK SIGN!
  buildVinewoodHillsAndSign();

  function buildVinewoodHillsAndSign() {
    const hillW = 2480;
    const hillD = 1060;
    const segX = 144;
    const segZ = 64;
    const hillGeo = new THREE.PlaneGeometry(hillW, hillD, segX, segZ);
    hillGeo.rotateX(-Math.PI / 2);

    const hUv = hillGeo.attributes.uv;
    for (let i = 0; i < hUv.count; i++) {
      hUv.setXY(i, hUv.getX(i) * 42, hUv.getY(i) * 20);
    }
    hUv.needsUpdate = true;

    const pos = hillGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cLushScrub = new THREE.Color(0x556e40);
    const cDrySlope = new THREE.Color(0x9a855a);
    const cGranite = new THREE.Color(0x8e8980);
    const cCoastal = new THREE.Color(0xa19272);
    const tmpCol = new THREE.Color();

    const hillElevation = (wx, wz) => {
      if (wx <= -408) {
        if (wz < -1120 && wx > -760) {
          const farNorth = THREE.MathUtils.smoothstep(-wz, 1120, 1360);
          const cape = THREE.MathUtils.smoothstep(wx, -760, -430);
          return -3.6 + farNorth * cape * 18.0;
        }
        return -3.8;
      }

      const westCoastTaper = THREE.MathUtils.smoothstep(wx, -408, -235);
      const distNorth = Math.max(0, -378 - wz);
      const ramp = Math.min(1, distNorth / 178);
      const rampCurve = Math.pow(Math.max(0, ramp), 1.18);

      const primaryRidge =
        Math.sin(wx * 0.0055 + 0.4) * 28 +
        Math.cos(wx * 0.0125 - wz * 0.008) * 18 +
        Math.sin(distNorth * 0.009 - 0.7) * 38 +
        Math.cos(wx * 0.0032) * 22;

      // Smooth shelf around Mount Lee crest centered strictly at x = 0, z = -542!
      const signShelfMask = Math.exp(-(wx * wx) / 2800 - ((wz + 542) * (wz + 542)) / 650);
      const detailMask = 1.0 - 0.85 * signShelfMask;
      const canyons = -Math.abs(Math.sin(wx * 0.017 + wz * 0.009 + 0.4)) * 15.0 * detailMask;
      const rockyCrags =
        (Math.sin(wx * 0.036 - wz * 0.029) * 5.8 +
          Math.cos(wx * 0.064 + wz * 0.052) * 2.9) *
        detailMask;

      // Iconic Mount Lee Peak centered dead-on x = 0!
      // Gives ~66.5m elevation at sign shelf (z = -542) and rises to ~106m ridge crest behind it (z = -620)!
      const mountLeePeak =
        Math.exp(-(wx * wx) / 36000 - ((wz + 585) * (wz + 585)) / 24000) * 56;

      let rawH =
        Math.max(0, (42 + primaryRidge + canyons + rockyCrags) * rampCurve + mountLeePeak * ramp) *
        westCoastTaper;

      // Blend flat-ish sculpted sign terrace shelf at y = 66.8m right at (x in [-28..+28], z = -542)
      // so all 9 letters sit evenly along a majestic hillside bench without jagged dips!
      if (signShelfMask > 0.01) {
        rawH = THREE.MathUtils.lerp(rawH, 66.8, signShelfMask * 0.78);
      }

      if (wx < -372) {
        const submerge = 1.0 - THREE.MathUtils.smoothstep(wx, -408, -372);
        return rawH - submerge * 3.8;
      }
      return rawH;
    };

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i) + 260;
      const wz = pos.getZ(i) - 906;
      const h = hillElevation(wx, wz);
      pos.setXYZ(i, wx, h - 0.45, wz);

      const hDx = hillElevation(wx + 8, wz) - h;
      const hDz = hillElevation(wx, wz - 8) - h;
      const slope = Math.min(1, Math.hypot(hDx, hDz) / 7.2);
      const ht = THREE.MathUtils.clamp(h / 135, 0, 1);

      if (wx < -300) {
        tmpCol.lerpColors(cCoastal, cDrySlope, ht);
      } else if (slope > 0.48 || ht > 0.72) {
        const rockBlend = THREE.MathUtils.clamp(Math.max((slope - 0.38) * 1.65, (ht - 0.64) * 2.2), 0, 1);
        tmpCol.lerpColors(cDrySlope, cGranite, rockBlend);
      } else if (ht < 0.34) {
        tmpCol.lerpColors(cLushScrub, cDrySlope, ht / 0.34);
      } else {
        tmpCol.lerpColors(cDrySlope, cGranite, (ht - 0.34) * 0.62);
      }
      colors[i * 3] = tmpCol.r;
      colors[i * 3 + 1] = tmpCol.g;
      colors[i * 3 + 2] = tmpCol.b;
    }

    hillGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    hillGeo.computeVertexNormals();

    const hillMat = new THREE.MeshStandardMaterial({
      map: chaparralTextures.diffTex,
      normalMap: chaparralTextures.normalTex,
      normalScale: new THREE.Vector2(0.95, 0.95),
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02
    });
    const hillMesh = new THREE.Mesh(hillGeo, hillMat);
    hillMesh.receiveShadow = true;
    worldGroup.add(hillMesh);

    // 3D Sculpted Granite Rock Outcrops & Crags + Organic Chaparral Scrub Bushes (3 InstancedMeshes!)
    const buildRockOutcropGeo = () => {
      const ico = new THREE.IcosahedronGeometry(1.0, 1);
      const g = ico.index ? ico.toNonIndexed() : ico;
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let vx = p.getX(i);
        let vy = p.getY(i);
        let vz = p.getZ(i);
        const facet = 1.0 + Math.sin(vx * 3.7 + vz * 2.9) * 0.22 + Math.cos(vy * 4.1) * 0.14;
        p.setXYZ(i, vx * 1.45 * facet, Math.max(-0.35, vy * 0.85 * facet), vz * 1.15 * facet);
      }
      g.computeVertexNormals();
      return sanitizeGeometryAttributes(g);
    };

    const buildChaparralBushGeo = () => {
      // Multi-lobe organic rounded California sagebrush/chaparral cluster (NO tiny cones!)
      const lobes = [
        makeTransformedSphere(1.05, 7, 6, 0, 0.58, 0, 1.35, 0.78, 1.25),
        makeTransformedSphere(0.82, 7, 6, 0.95, 0.46, 0.35, 1.20, 0.72, 1.10),
        makeTransformedSphere(0.78, 7, 6, -0.88, 0.44, -0.32, 1.15, 0.70, 1.15),
        makeTransformedSphere(0.68, 6, 5, 0.18, 0.78, -0.55, 1.10, 0.75, 1.05)
      ];
      return mergePartGeos(lobes);
    };

    const buildCaliforniaOakTreeGeo = () => {
      return mergePartGeos([
        makeTransformedCyl(0.22, 0.36, 2.2, 6, 0, 1.1, 0),
        makeTransformedSphere(1.85, 8, 7, 0, 3.3, 0, 1.35, 0.95, 1.25),
        makeTransformedSphere(1.35, 7, 6, 1.15, 2.85, 0.45, 1.15, 0.85, 1.10),
        makeTransformedSphere(1.25, 7, 6, -1.05, 2.95, -0.40, 1.10, 0.85, 1.10)
      ]);
    };

    const rockOutcropGeo = buildRockOutcropGeo();
    const chaparralBushGeo = buildChaparralBushGeo();
    const oakTreeGeo = buildCaliforniaOakTreeGeo();

    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x9b9489,
      normalMap: chaparralTextures.normalTex,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.90,
      metalness: 0.04
    });
    const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    const oakMat = new THREE.MeshStandardMaterial({ color: 0x3b5732, roughness: 0.85 });

    const rockMatrices = [];
    const bushMatrices = [];
    const bushColors = [];
    const oakMatrices = [];
    const bushPalette = [0x4a6337, 0x5c6e3e, 0x3f5732, 0x737a47, 0x676b42];

    // Craggy granite rock ledges flanking & below the Mount Lee "LOS METRO" ridge
    for (let r = 0; r < 165; r++) {
      const rx = -340 + rng() * 760;
      const rz = -396 - rng() * 380;
      const ry = hillElevation(rx, rz);
      if (ry < 8.0) continue;
      // Frame below/around sign without blocking letter faces (sign at x in [-26..+26], z = -542)
      if (Math.abs(rx) < 30 && rz > -546 && rz < -518) continue;
      const sc = 1.6 + rng() * 3.8;
      pushMatrix(rockMatrices, rx, ry - 0.65, rz, (rng() - 0.5) * 0.4, rng() * 6.28, (rng() - 0.5) * 0.4, sc * 1.3, sc * 0.85, sc);
    }
    // Dedicated dramatic granite cliff boulders right beneath the LOS METRO sign terrace (z = -526..-535)
    for (let cx = -34; cx <= 34; cx += 6.8) {
      const rz = -527 - (Math.abs(cx) % 3) * 2.2;
      const ry = hillElevation(cx, rz);
      const sc = 2.1 + (Math.abs(cx) % 4) * 0.55;
      pushMatrix(rockMatrices, cx, ry - 0.8, rz, 0.15, cx * 0.4, 0.08, sc * 1.4, sc * 0.78, sc);
    }

    for (let s = 0; s < 380; s++) {
      const bx = -350 + rng() * 820;
      const bz = -388 - rng() * 390;
      // Keep direct foreground sightline of LOS METRO sign clear of tall foliage
      if (Math.abs(bx) < 34 && bz < -500 && bz > -552) continue;
      const by = hillElevation(bx, bz);
      if (by < 2.2) continue;
      const sc = 1.05 + rng() * 1.85;
      pushMatrix(bushMatrices, bx, by - 0.52, bz, 0, rng() * 6.28, 0, sc, sc * 0.88, sc);
      bushColors.push(bushPalette[s % bushPalette.length]);

      if (s % 5 === 0 && bz > -640 && !(Math.abs(bx) < 42 && bz < -460)) {
        const osc = 0.85 + rng() * 0.65;
        pushMatrix(oakMatrices, bx + 2.8, by - 0.6, bz + 1.6, 0, rng() * 6.28, 0, osc, osc, osc);
      }
    }

    if (rockOutcropGeo && rockMatrices.length) {
      const rInst = new THREE.InstancedMesh(rockOutcropGeo, rockMat, rockMatrices.length);
      for (let i = 0; i < rockMatrices.length; i++) rInst.setMatrixAt(i, rockMatrices[i]);
      rInst.instanceMatrix.needsUpdate = true;
      rInst.castShadow = true;
      rInst.receiveShadow = true;
      worldGroup.add(rInst);
    }
    if (chaparralBushGeo && bushMatrices.length) {
      const bInst = new THREE.InstancedMesh(chaparralBushGeo, bushMat, bushMatrices.length);
      const cTmp = new THREE.Color();
      for (let i = 0; i < bushMatrices.length; i++) {
        bInst.setMatrixAt(i, bushMatrices[i]);
        bInst.setColorAt(i, cTmp.setHex(bushColors[i]));
      }
      bInst.instanceMatrix.needsUpdate = true;
      if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
      bInst.castShadow = true;
      bInst.receiveShadow = true;
      worldGroup.add(bInst);
    }
    if (oakTreeGeo && oakMatrices.length) {
      const oInst = new THREE.InstancedMesh(oakTreeGeo, oakMat, oakMatrices.length);
      for (let i = 0; i < oakMatrices.length; i++) oInst.setMatrixAt(i, oakMatrices[i]);
      oInst.instanceMatrix.needsUpdate = true;
      oInst.castShadow = true;
      oInst.receiveShadow = true;
      worldGroup.add(oInst);
    }

    // 6 Iconic Vinewood Hills Modern Cantilevered Stilt Mansions (Flanking East & West of x=0 Sign Corridor!)
    const mansionStuccoMat = new THREE.MeshStandardMaterial({
      color: 0xedeae4,
      roughness: 0.68,
      metalness: 0.06
    });
    const mansionWinMat = new THREE.MeshStandardMaterial({
      color: 0x1e3346,
      emissive: new THREE.Color(0xffcf87),
      emissiveIntensity: 0.42,
      roughness: 0.12,
      metalness: 0.65,
      envMapIntensity: 1.5
    });
    worldAnim.mansionWinMat = mansionWinMat;
    const mansionPoolMat = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      emissive: new THREE.Color(0x0891b2),
      emissiveIntensity: 0.75,
      roughness: 0.08,
      metalness: 0.2
    });

    const mansionSites = [
      { x: -292, z: -452, yaw: 0.14 },
      { x: -206, z: -478, yaw: 0.08 },
      { x: -112, z: -454, yaw: 0.05 },
      { x: 96, z: -458, yaw: -0.08 },
      { x: 168, z: -486, yaw: -0.14 },
      { x: 248, z: -456, yaw: -0.08 }
    ];

    const allMansionStucco = [];
    const allMansionSteel = [];
    const allMansionGlass = [];
    const allMansionPools = [];

    for (const ms of mansionSites) {
      const my = hillElevation(ms.x, ms.z) + 1.5;
      for (const sx of [-7.2, 0, 7.2]) {
        for (const sz of [2.5, 8.2]) {
          allMansionSteel.push(makeTransformedCyl(0.28, 0.32, 18.0, 6, ms.x + sx, my - 9.0, ms.z + sz));
        }
      }
      allMansionStucco.push(makeTransformedBox(18.5, 0.9, 14.5, ms.x, my, ms.z, 0, ms.yaw, 0));
      allMansionStucco.push(makeTransformedBox(16.0, 4.2, 8.2, ms.x, my + 2.5, ms.z - 2.4, 0, ms.yaw, 0));
      allMansionStucco.push(makeTransformedBox(10.5, 3.6, 6.8, ms.x - 2.2, my + 6.3, ms.z - 2.8, 0, ms.yaw, 0));
      allMansionStucco.push(makeTransformedBox(12.2, 0.45, 8.2, ms.x - 2.2, my + 8.2, ms.z - 2.6, 0, ms.yaw, 0));

      allMansionGlass.push(makeTransformedBox(14.2, 3.3, 0.35, ms.x, my + 2.4, ms.z + 1.65, 0, ms.yaw, 0));
      allMansionGlass.push(makeTransformedBox(9.2, 2.8, 0.35, ms.x - 2.2, my + 6.2, ms.z + 0.55, 0, ms.yaw, 0));

      allMansionPools.push(makeTransformedBox(11.2, 0.25, 3.8, ms.x + 1.5, my + 0.42, ms.z + 4.4, 0, ms.yaw, 0));

      addPalmAt(ms.x - 10.5, ms.z + 1.5, my - 1.2, 0.95, 0.6);
      addPalmAt(ms.x + 10.5, ms.z + 1.0, my - 1.2, 1.02, 2.4);
    }

    emitMergedToGroup(worldGroup, allMansionStucco, mansionStuccoMat, true, true);
    emitMergedToGroup(worldGroup, allMansionSteel, darkSteelMat, false, false);
    emitMergedToGroup(worldGroup, allMansionGlass, mansionWinMat, false, false);
    emitMergedToGroup(worldGroup, allMansionPools, mansionPoolMat, false, false);

    // ========================================================================
    // GIANT WHITE 3D "LOS METRO" LANDMARK SIGN — DEAD-CENTER AT X = 0.0!
    // Exact Span: x in [-23.9m, +23.9m] (Total width = 47.8m), Base Y ~ 66.5m, Z = -542m.
    // Mathematically guaranteed 100% unobstructed through Pillbox Central Blvd
    // from Title, Downtown, Drive, Vinewood, and NightChase cameras!
    // ========================================================================
    const signTexPack = createSignMetalTextures();
    const signLetterMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: signTexPack.diffTex,
      emissiveMap: signTexPack.emTex,
      emissive: new THREE.Color(0xfff3d6),
      emissiveIntensity: 0.06,
      roughness: 0.46,
      metalness: 0.12
    });
    worldAnim.signSpotMat = signLetterMat;

    const signStrutMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.64,
      metalness: 0.68
    });

    const signBeamMat = new THREE.MeshBasicMaterial({
      map: createUplightConeTexture(),
      color: 0xffe9b8,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    worldAnim.signBeamMat = signBeamMat;

    const text = 'LOS METRO';
    const charStep = (ch) => (ch === ' ' ? 3.8 : ch === 'M' ? 6.5 : 5.45);
    let totalSignSpan = 0;
    for (let i = 0; i < text.length; i++) totalSignSpan += charStep(text[i]);

    const signZ = -542;
    let cursorX = -totalSignSpan * 0.5; // Strictly centered at x = 0.0!

    const allSignLetterGeos = [];
    const allSignStrutGeos = [];
    const allSignConeGeos = [];
    const signFloodBulbMatrices = [];

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const step = charStep(ch);
      if (ch === ' ') {
        cursorX += step;
        continue;
      }
      const lx = cursorX + step * 0.5;
      const groundY = hillElevation(lx, signZ);
      // Authentic subtle Hollywood-style contour wave across the 8 physical letters
      const waveY = Math.sin(i * 0.85) * 0.65;
      const ly = groundY - 0.6 + waveY;

      appendBlockLetterGeos(
        ch,
        lx,
        ly,
        signZ,
        allSignLetterGeos,
        allSignStrutGeos,
        allSignConeGeos,
        signFloodBulbMatrices,
        dummy
      );
      cursorX += step;
    }

    emitMergedToGroup(worldGroup, allSignLetterGeos, signLetterMat, true, true);
    emitMergedToGroup(worldGroup, allSignStrutGeos, signStrutMat, true, false);
    const mergedCones = mergePartGeos(allSignConeGeos);
    if (mergedCones) {
      const coneMesh = new THREE.Mesh(mergedCones, signBeamMat);
      coneMesh.userData.noAO = true;
      worldGroup.add(coneMesh);
    }
    if (signFloodBulbMatrices.length) {
      const floodBulbInst = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.22, 6, 6),
        lampBulbMat,
        signFloodBulbMatrices.length
      );
      for (let i = 0; i < signFloodBulbMatrices.length; i++) {
        floodBulbInst.setMatrixAt(i, signFloodBulbMatrices[i]);
      }
      floodBulbInst.instanceMatrix.needsUpdate = true;
      floodBulbInst.userData.noAO = true;
      worldGroup.add(floodBulbInst);
    }

    // Vinewood Ridge Radio Broadcast Lattice Tower + Blinking Aviation Beacons (East of Sign Crest)
    const towerX = 76;
    const towerZ = -588;
    const towerBaseY = hillElevation(towerX, towerZ);
    const radioTower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.6, 4.8, 54, 6, 4, true),
      new THREE.MeshStandardMaterial({ color: 0xdc2626, wireframe: true, roughness: 0.5 })
    );
    radioTower.position.set(towerX, towerBaseY + 26, towerZ);
    radioTower.userData.noAO = true;
    worldGroup.add(radioTower);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.45, 22, 8), towerWhiteTrimMat);
    mast.position.set(towerX, towerBaseY + 62, towerZ);
    worldGroup.add(mast);

    globalBeaconGeos.push(makeTransformedSphere(0.95, 8, 8, towerX, towerBaseY + 73.5, towerZ));
    globalBeaconGeos.push(makeTransformedSphere(0.55, 8, 8, towerX, towerBaseY + 46.0, towerZ));
  }

  // 4C. EAST (x > 372 out to +1480): SAN GABRIEL / TATAVIAM MOUNTAIN RANGES
  buildEastMountainRange();

  function buildEastMountainRange() {
    const eastGeo = new THREE.PlaneGeometry(1100, 2900, 56, 96);
    eastGeo.rotateX(-Math.PI / 2);
    const eUv = eastGeo.attributes.uv;
    for (let i = 0; i < eUv.count; i++) {
      eUv.setXY(i, eUv.getX(i) * 18, eUv.getY(i) * 44);
    }
    eUv.needsUpdate = true;

    const pos = eastGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const cBase = new THREE.Color(0x555d49);
    const cMid = new THREE.Color(0x847658);
    const cHigh = new THREE.Color(0x88827a);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i) + 926;
      const wz = pos.getZ(i);
      const distEast = Math.max(0, wx - 380);
      const ramp = Math.min(1, distEast / 210);
      const canyon = -Math.abs(Math.sin(wz * 0.014 + wx * 0.008)) * 16;
      const mtn =
        Math.max(
          0,
          64 +
            Math.sin(wz * 0.0048 + 1.1) * 44 +
            Math.cos(wx * 0.007 + wz * 0.006) * 32 +
            Math.sin(distEast * 0.011) * 28 +
            canyon
        ) * Math.pow(Math.max(0, ramp), 1.32);
      pos.setXYZ(i, wx, mtn - 0.5, wz);
      const ht = THREE.MathUtils.clamp(mtn / 150, 0, 1);
      if (ht < 0.45) {
        tmp.lerpColors(cBase, cMid, ht / 0.45);
      } else {
        tmp.lerpColors(cMid, cHigh, (ht - 0.45) / 0.55);
      }
      cols[i * 3] = tmp.r;
      cols[i * 3 + 1] = tmp.g;
      cols[i * 3 + 2] = tmp.b;
    }
    eastGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    eastGeo.computeVertexNormals();

    const eastMesh = new THREE.Mesh(
      eastGeo,
      new THREE.MeshStandardMaterial({
        map: chaparralTextures.diffTex,
        normalMap: chaparralTextures.normalTex,
        normalScale: new THREE.Vector2(0.8, 0.8),
        vertexColors: true,
        roughness: 0.94,
        metalness: 0.02
      })
    );
    worldGroup.add(eastMesh);
  }

  // 4D. SOUTH (z > 372 out to +1500): ELYSIAN HARBOR CONTAINER PORT, GANTRY CRANES & CHANNEL
  buildSouthHarborAndCranes();

  function buildSouthHarborAndCranes() {
    const dockApron = new THREE.Mesh(
      makeTiledBoxGeo(940, 1.8, 96, 12, 12),
      new THREE.MeshStandardMaterial({
        color: 0x6e737b,
        map: concretePbr.diff || null,
        roughness: 0.86
      })
    );
    dockApron.position.set(50, -0.88, 420);
    dockApron.receiveShadow = true;
    worldGroup.add(dockApron);

    const southSeaGeo = new THREE.PlaneGeometry(2000, 1120, 4, 4);
    southSeaGeo.rotateX(-Math.PI / 2);
    const ssCount = southSeaGeo.attributes.position.count;
    const ssCols = new Float32Array(ssCount * 3);
    for (let i = 0; i < ssCount; i++) {
      ssCols[i * 3] = 0.035;
      ssCols[i * 3 + 1] = 0.24;
      ssCols[i * 3 + 2] = 0.39;
    }
    southSeaGeo.setAttribute('color', new THREE.BufferAttribute(ssCols, 3));
    const southSea = new THREE.Mesh(southSeaGeo, oceanMat);
    southSea.position.set(580, -0.95, 1025);
    southSea.userData.noAO = true;
    worldGroup.add(southSea);

    const contGeo = new THREE.BoxGeometry(12.2, 2.9, 2.6);
    const contColors = [0xb91c1c, 0x1d4ed8, 0x047857, 0xd97706, 0x334155];
    const contInst = new THREE.InstancedMesh(
      contGeo,
      new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.38 }),
      90
    );
    let ci = 0;
    const cColor = new THREE.Color();
    for (let stack = 0; stack < 18; stack++) {
      const sx = -310 + stack * 42;
      const sz = 402 + (stack % 2) * 14;
      const levels = 2 + (stack % 4);
      for (let lv = 0; lv < levels && ci < 90; lv++) {
        dummy.position.set(sx, 0.02 + 1.45 + lv * 2.92, sz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        contInst.setMatrixAt(ci, dummy.matrix);
        contInst.setColorAt(ci, cColor.setHex(contColors[(stack + lv) % contColors.length]));
        ci++;
      }
    }
    contInst.count = ci;
    contInst.instanceMatrix.needsUpdate = true;
    if (contInst.instanceColor) contInst.instanceColor.needsUpdate = true;
    contInst.castShadow = true;
    contInst.receiveShadow = true;
    worldGroup.add(contInst);

    const craneRedMat = new THREE.MeshStandardMaterial({
      color: 0xc81e1e,
      roughness: 0.48,
      metalness: 0.45
    });

    const craneRedGeos = [];
    const craneWhiteGeos = [];
    for (let c = 0; c < 6; c++) {
      const gx = -260 + c * 112;
      const gz = 448;
      for (const lx of [-6.5, 6.5]) {
        for (const lz of [-7.5, 7.5]) {
          craneRedGeos.push(makeTransformedBox(1.3, 44, 1.3, gx + lx, 22, gz + lz));
        }
        craneWhiteGeos.push(makeTransformedBox(1.1, 1.4, 16.5, gx + lx, 26, gz));
      }
      craneRedGeos.push(makeTransformedBox(4.2, 2.4, 68, gx, 44, gz + 16));
      craneWhiteGeos.push(makeTransformedBox(3.2, 14, 2.4, gx, 51, gz - 2));
      globalBeaconGeos.push(makeTransformedSphere(0.65, 8, 8, gx, 58.6, gz - 2));
    }
    emitMergedToGroup(worldGroup, craneRedGeos, craneRedMat, false, false);
    emitMergedToGroup(worldGroup, craneWhiteGeos, towerWhiteTrimMat, false, false);

    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.55, metalness: 0.5 });
    const bridgeGeos = [];
    for (const tx of [-160, 140]) {
      for (const side of [-8, 8]) {
        bridgeGeos.push(makeTransformedBox(3.2, 78, 3.2, tx, 38, 690 + side));
      }
      bridgeGeos.push(makeTransformedBox(3.0, 3.2, 19, tx, 64, 690));
    }
    emitMergedToGroup(worldGroup, bridgeGeos, bridgeMat, false, false);

    const deckSpan = new THREE.Mesh(new THREE.BoxGeometry(760, 2.6, 18), darkSteelMat);
    deckSpan.position.set(-10, 34, 690);
    worldGroup.add(deckSpan);
  }

  // Emit ALL Aviation Beacons (Skyscrapers + Radio Tower + Harbor Cranes) as ONE Single Draw Call!
  const allBeaconsMesh = emitMergedToGroup(worldGroup, globalBeaconGeos, aviationBeaconMat, false, false);
  if (allBeaconsMesh) allBeaconsMesh.userData.noAO = true;

  // 4E. Perimeter Highway Guardrails & Surf Boundary Colliders
  const barrierMat = new THREE.MeshStandardMaterial({
    color: 0x9ca3af,
    map: concretePbr.diff || null,
    roughness: 0.78
  });
  addWallCollider(ctx, 0, -376.5, 764, 1.15, 1.2, 0x9ca3af, { mat: barrierMat }, '#475569');
  addWallCollider(ctx, 376.5, 0, 1.2, 1.15, 754, 0x9ca3af, { mat: barrierMat }, '#475569');
  addWallCollider(ctx, 0, 376.5, 764, 1.15, 1.2, 0x9ca3af, { mat: barrierMat }, '#475569');
  const westSeaBoundary = addWallCollider(
    ctx,
    -420,
    0,
    1.5,
    1.2,
    760,
    0x000000,
    {
      transparent: true,
      opacity: 0.0,
      noShadow: true
    },
    'transparent'
  );
  westSeaBoundary.mesh.visible = false;
  const beachNorthB = addWallCollider(ctx, -398, -376.5, 46, 1.15, 1.2, 0x9ca3af, { mat: barrierMat }, '#475569');
  const beachSouthB = addWallCollider(ctx, -398, 376.5, 46, 1.15, 1.2, 0x9ca3af, { mat: barrierMat }, '#475569');
  beachNorthB.mesh.receiveShadow = true;
  beachSouthB.mesh.receiveShadow = true;

  // --------------------------------------------------------------------------
  // 5. FULLY INSTANCED CALIFORNIA PALM TREES (TRUNKS + COCONUTS + GPU-SWAY CROWNS)
  //    Cuts ~580 individual crown meshes down to 3 InstancedMeshes total!
  // --------------------------------------------------------------------------
  const { geo: palmTrunkGeo, tipOffset: palmTipOffset } = buildCurvedPalmTrunkGeo();
  const palmCoconutGeo = buildPalmCoconutClusterGeo();
  const palmCrownGeo = buildPalmCrownGeo();
  const palmBarkTex = createPalmBarkTextures();
  const palmFrondTex = createPalmFrondTexture();

  const palmTrunkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: palmBarkTex.diffTex,
    bumpMap: palmBarkTex.bumpTex,
    bumpScale: 0.065,
    roughness: 0.88,
    metalness: 0.02
  });

  const palmCoconutMat = new THREE.MeshStandardMaterial({
    color: 0x5c3d24,
    roughness: 0.72,
    metalness: 0.04
  });

  const palmFrondMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: palmFrondTex,
    vertexColors: true,
    alphaTest: 0.28,
    roughness: 0.58,
    metalness: 0.03,
    side: THREE.DoubleSide
  });

  // GPU Vertex Wind Sway on InstancedMesh Crowns (works for both main render & shadow map!)
  const attachPalmWindShader = (mat) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uPalmTime = worldAnim.palmTimeUniform;
      shader.vertexShader =
        'uniform float uPalmTime;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float palmPhase = 0.0;
          #ifdef USE_INSTANCING
            palmPhase = instanceMatrix[3][0] * 0.17 + instanceMatrix[3][2] * 0.23;
          #endif
          float frondSpan = length(transformed.xz);
          float breeze = sin(uPalmTime * 1.55 + palmPhase + frondSpan * 0.42);
          float gust = cos(uPalmTime * 1.18 + palmPhase * 1.3);
          transformed.y += breeze * 0.048 * frondSpan;
          transformed.x += gust * 0.028 * frondSpan;
          transformed.z += breeze * 0.022 * frondSpan;`
        );
    };
    mat.customProgramCacheKey = () => 'los_metro_palm_wind_v2';
  };
  attachPalmWindShader(palmFrondMat);

  const palmCount = palmTrunkPositions.length;
  if (palmCount > 0) {
    const trunkInst = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palmCount);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;

    const crownInst = new THREE.InstancedMesh(palmCrownGeo, palmFrondMat, palmCount);
    crownInst.castShadow = true;
    crownInst.receiveShadow = true;
    // Custom depth material so alpha-tested palm fronds cast realistic feathered leaf shadows!
    const crownDepthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: palmFrondTex,
      alphaTest: 0.28
    });
    attachPalmWindShader(crownDepthMat);
    crownInst.customDepthMaterial = crownDepthMat;

    const coconutInst = palmCoconutGeo
      ? new THREE.InstancedMesh(palmCoconutGeo, palmCoconutMat, palmCount)
      : null;

    const tipVec = new THREE.Vector3();
    for (let i = 0; i < palmCount; i++) {
      const p = palmTrunkPositions[i];
      const leanX = ((i % 5) - 2) * 0.016;
      const leanZ = (((i * 3) % 5) - 2) * 0.016;
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(leanX, p.rotY, leanZ);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      tipVec.copy(palmTipOffset).multiplyScalar(p.scale);
      tipVec.applyEuler(dummy.rotation);

      dummy.position.set(p.x + tipVec.x, p.y + tipVec.y, p.z + tipVec.z);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);
      if (coconutInst) coconutInst.setMatrixAt(i, dummy.matrix);
    }

    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    worldGroup.add(trunkInst, crownInst);
    if (coconutInst) {
      coconutInst.instanceMatrix.needsUpdate = true;
      worldGroup.add(coconutInst);
    }
  }

  // Sync initial emissive & ocean lighting state with current timePreset
  applyWorldLightingForPreset(ctx, scene.userData.nightFactor ?? 0.22);
  if (Array.isArray(scene.userData.todCallbacks)) {
    scene.userData.todCallbacks.push((_preset, cfg) => {
      applyWorldLightingForPreset(ctx, cfg?.nightFactor ?? 0.22);
    });
  }
}

function applyWorldLightingForPreset(ctx, nightFactor) {
  const anim = ctx.worldAnim;
  if (!anim) return;

  const winGlow = 0.04 + nightFactor * 0.92;
  for (let i = 0; i < anim.facadeMats.length; i++) {
    anim.facadeMats[i].emissiveIntensity = winGlow;
  }

  const shopGlow = 0.16 + nightFactor * 0.88;
  if (anim.podiumMats) {
    for (let i = 0; i < anim.podiumMats.length; i++) {
      anim.podiumMats[i].emissiveIntensity = shopGlow;
    }
  }

  for (let i = 0; i < anim.billboardMats.length; i++) {
    anim.billboardMats[i].emissiveIntensity = 0.22 + nightFactor * 0.85;
  }

  for (let i = 0; i < anim.crownNeonMats.length; i++) {
    anim.crownNeonMats[i].emissiveIntensity = 0.25 + nightFactor * 1.45;
  }

  if (anim.lampBulbMat) {
    anim.lampBulbMat.emissiveIntensity = nightFactor > 0.08 ? 0.55 + nightFactor * 2.0 : 0.04;
  }
  if (anim.lampPoolMat) {
    anim.lampPoolMat.opacity = nightFactor > 0.08 ? nightFactor * 0.38 : 0.0;
    anim.lampPoolMat.visible = nightFactor > 0.05;
  }
  if (anim.lampPoolInst) {
    anim.lampPoolInst.visible = nightFactor > 0.05;
  }
  if (anim.ferrisNeonMat) {
    anim.ferrisNeonMat.emissiveIntensity = 0.42 + nightFactor * 1.55;
  }
  if (anim.ferrisGoldNeonMat) {
    anim.ferrisGoldNeonMat.emissiveIntensity = 0.38 + nightFactor * 1.45;
  }
  if (anim.pierArchMat) {
    anim.pierArchMat.emissiveIntensity = 0.35 + nightFactor * 1.35;
  }
  if (anim.stringLightMat) {
    anim.stringLightMat.emissiveIntensity = 0.18 + nightFactor * 1.65;
  }
  if (anim.mansionWinMat) {
    anim.mansionWinMat.emissiveIntensity = 0.12 + nightFactor * 1.15;
  }

  // "LOS METRO" Vinewood Sign: Crisp white sheet-metal in sun, brightly spot-uplits at dusk & night!
  if (anim.signSpotMat) {
    anim.signSpotMat.emissiveIntensity =
      nightFactor < 0.08 ? 0.04 : nightFactor < 0.35 ? 0.14 : 0.58 + nightFactor * 0.48;
  }
  if (anim.signBeamMat) {
    anim.signBeamMat.opacity = nightFactor > 0.18 ? Math.min(0.65, (nightFactor - 0.12) * 0.72) : 0.0;
    anim.signBeamMat.visible = nightFactor > 0.18;
  }

  // Pacific Ocean: Preserve deep blue -> turquoise depth vertex colors in noon sun without silver washout!
  if (anim.oceanMat) {
    if (nightFactor > 0.8) {
      anim.oceanMat.color.setHex(0x284366);
      anim.oceanMat.envMapIntensity = 0.55;
      anim.oceanMat.roughness = 0.20;
    } else if (nightFactor > 0.5) {
      anim.oceanMat.color.setHex(0x7aa2cc);
      anim.oceanMat.envMapIntensity = 0.78;
      anim.oceanMat.roughness = 0.21;
    } else if (nightFactor > 0.12) {
      // Golden hour sunset shimmer
      anim.oceanMat.color.setHex(0xdff2ff);
      anim.oceanMat.envMapIntensity = 0.88;
      anim.oceanMat.roughness = 0.22;
    } else {
      // Bright noon: pure vertex-color Pacific blue & turquoise + delicate specular sun sparkle!
      anim.oceanMat.color.setHex(0xf2fbff);
      anim.oceanMat.envMapIntensity = 0.46;
      anim.oceanMat.roughness = 0.26;
    }
  }
}

// Reusable zero-scale matrix for hiding toppled lamp light pools
const _zeroPoolMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

// ============================================================================
// REAL-TIME WORLD ANIMATIONS (60 FPS ZERO-ALLOCATION HOT LOOP)
// ============================================================================
export function updateWorldAnimations(ctx, dt = 0.016, _now = 0) {
  const anim = ctx.worldAnim;
  if (!anim) return;

  const safeDt = Math.min(Math.max(dt || 0.016, 0.001), 0.1);
  anim.elapsed += safeDt;
  const t = anim.elapsed;

  const nf = ctx.scene?.userData?.nightFactor ?? 0.26;
  if (anim._lastNightFactor !== nf) {
    anim._lastNightFactor = nf;
    applyWorldLightingForPreset(ctx, nf);
  }

  // 1. GPU Instanced California Palm Tree Wind Sway (+ safe fallback if external code pushes to ctx.palmFronds)
  anim.palmTimeUniform.value = t;
  const fronds = ctx.palmFronds;
  if (fronds && fronds.length > 0) {
    for (let i = 0; i < fronds.length; i++) {
      const f = fronds[i];
      if (f && f.mesh && f.mesh.rotation) {
        const ph = t * (f.speed || 1.2) + (f.phase || 0);
        const amp = f.amp || 0.03;
        f.mesh.rotation.z = Math.sin(ph) * amp;
        f.mesh.rotation.x = Math.cos(ph * 0.78) * (amp * 0.75);
      }
    }
  }

  // 2. 4-Way Intersection Traffic Light Signal Cycle (O(1) across 12 shared lens materials!)
  if (anim.signalMats) {
    for (let g = 0; g < 2; g++) {
      const m = anim.signalMats[g];
      const cyc = (t + g * 13.0) % 26.0;
      const nsGrn = cyc < 10.0;
      const nsYel = cyc >= 10.0 && cyc < 12.2;
      const nsRed = !nsGrn && !nsYel;

      const ewGrn = cyc >= 13.0 && cyc < 23.0;
      const ewYel = cyc >= 23.0 && cyc < 25.2;
      const ewRed = !ewGrn && !ewYel;

      m.nsGrn.emissiveIntensity = nsGrn ? 2.2 : 0.05;
      m.nsYel.emissiveIntensity = nsYel ? 2.2 : 0.05;
      m.nsRed.emissiveIntensity = nsRed ? 2.2 : 0.05;

      m.ewGrn.emissiveIntensity = ewGrn ? 2.2 : 0.05;
      m.ewYel.emissiveIntensity = ewYel ? 2.2 : 0.05;
      m.ewRed.emissiveIntensity = ewRed ? 2.2 : 0.05;
    }

    const tls = ctx.trafficLights;
    if (tls) {
      for (let i = 0; i < tls.length; i++) {
        const tl = tls[i];
        const cyc = (t + tl.phaseGroup * 13.0) % 26.0;
        tl.nsState = cyc < 10.0 ? 'green' : cyc < 12.2 ? 'yellow' : 'red';
        tl.ewState = cyc >= 13.0 && cyc < 23.0 ? 'green' : cyc >= 23.0 && cyc < 25.2 ? 'yellow' : 'red';
      }
    }
  }

  // 3. Sync Instanced Ground Light Pools for Smashed / Respawned Streetlamps
  const lamps = anim.lampProps;
  const poolInst = anim.lampPoolInst;
  if (poolInst && lamps.length > 0) {
    let dirtyPools = false;
    for (let i = 0; i < lamps.length; i++) {
      const lp = lamps[i];
      if (lp.hit && !lp._poolHidden) {
        lp._poolHidden = true;
        if (lp.poolMesh) lp.poolMesh.visible = false;
        poolInst.setMatrixAt(lp.poolIdx, _zeroPoolMatrix);
        dirtyPools = true;
      } else if (!lp.hit && lp._poolHidden) {
        lp._poolHidden = false;
        if (lp.poolMesh) lp.poolMesh.visible = true;
        poolInst.setMatrixAt(lp.poolIdx, lp.basePoolMatrix);
        dirtyPools = true;
      }
    }
    if (dirtyPools) {
      poolInst.instanceMatrix.needsUpdate = true;
    }
  }

  // 4. Blinking Red Skyscraper FAA Beacons & Amber Stunt Ramp Beacons
  if (anim.aviationBeaconMat) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.6);
    anim.aviationBeaconMat.emissiveIntensity = 0.35 + Math.pow(pulse, 3.0) * 2.8;
  }
  if (anim.rampBeaconMat) {
    const strobe = Math.sin(t * 7.5) > 0 ? 2.4 : 0.25;
    anim.rampBeaconMat.emissiveIntensity = strobe;
  }

  // 5. Shimmering Dual-Ripple Pacific Ocean & Lacy Vespucci Surf Foam Breakers
  anim.oceanTimeUniform.value = t;
  if (anim.oceanNormalTex) {
    anim.oceanNormalTex.offset.x = (t * 0.018) % 1;
    anim.oceanNormalTex.offset.y = (t * 0.011) % 1;
  }
  for (let i = 0; i < anim.surfStrips.length; i++) {
    const s = anim.surfStrips[i];
    if (s.isOuterBreaker) {
      const w = (t * 0.20 + 0.45) % 1;
      s.mesh.position.x = -454 + w * 16.0;
      s.mat.opacity = Math.sin(w * Math.PI) * 0.58;
    } else {
      const w = (t * 0.26 + s.phase / (Math.PI * 2)) % 1;
      // Surge smoothly shoreward up the wet sand slope & recede
      const surge = Math.sin(w * Math.PI * 0.88);
      s.mesh.position.x = -436 + surge * 17.5;
      s.mat.opacity = Math.sin(w * Math.PI) * 0.78;
    }
  }

  // 6. Vespucci Pier Illuminated Ferris Wheel & Upright Gondolas
  if (anim.ferrisWheelRim) {
    const wheelAng = t * 0.18;
    anim.ferrisWheelRim.rotation.z = wheelAng;
    for (let i = 0; i < anim.ferrisGondolas.length; i++) {
      anim.ferrisGondolas[i].rotation.z = -wheelAng;
    }
  }

  // 7. Rising Back-Alley Steam Vents & Central Plaza Fountain Jets
  for (let i = 0; i < anim.steamPuffs.length; i++) {
    const sp = anim.steamPuffs[i];
    const prog = (t * sp.speed + sp.phase) % 1;
    sp.sprite.position.y = 0.35 + prog * 4.6;
    sp.sprite.position.x = sp.baseX + Math.sin(t * 1.4 + sp.phase) * 0.35;
    const sc = 1.4 + prog * 2.8;
    sp.sprite.scale.set(sc, sc, 1);
  }
  for (let p = 0; p < 4; p++) {
    // Subtle breathing opacity on shared steam phase materials
    const osc = 0.16 + 0.10 * Math.sin(t * 1.8 + p * 1.57);
    if (anim.steamPuffs[p]?.mat) anim.steamPuffs[p].mat.opacity = osc;
  }

  for (let i = 0; i < anim.fountainJets.length; i++) {
    const fj = anim.fountainJets[i];
    const osc = 1.0 + Math.sin(t * 4.8 + fj.phase) * 0.12;
    fj.mesh.scale.y = osc;
  }
}
