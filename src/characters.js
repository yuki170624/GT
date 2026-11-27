// ============================================================================
// LOS METRO // V — Skinned 3D Characters, Ragdoll Physics, Ballistics & Crowd AI
// ============================================================================
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { CITY_HALF, ROAD_COORDS, ROAD_W, WEAPONS } from './config.js';
import {
  resolveCircleWalls,
  hasCityLOS,
  raySphereHit,
  rayAABBHit,
  findWorldWallDist
} from './collision.js';
import { AudioFX } from './ui_audio.js';

// ----------------------------------------------------------------------------
// Scratch Math Objects (Zero Hot-Loop Allocations)
// ----------------------------------------------------------------------------
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _ro = new THREE.Vector3();
const _rd = new THREE.Vector3();
const _muzzlePos = new THREE.Vector3();
const _breechPos = new THREE.Vector3();
const _hitPt = new THREE.Vector3();
const _camFwd = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _rightAxis = new THREE.Vector3(1, 0, 0);
const _qParent = new THREE.Quaternion();
const _qTmp = new THREE.Quaternion();
const _qDesired = new THREE.Quaternion();
const _eulerTmp = new THREE.Euler();
const _colTmp = new THREE.Color();
const _mat4Tmp = new THREE.Matrix4();
const _mat4Tmp2 = new THREE.Matrix4();

// Natural human skin tones & hair colors (Los Santos diversity)
const SKIN_PALETTE = [
  0xf6d8be, 0xeec4a0, 0xe2b088, 0xd1986d, 0xb87b50, 0x8f5832, 0x6b4023
];
const HAIR_PALETTE = [
  0x161412, 0x261e18, 0x3f2412, 0x5c3317, 0x8a5a2b, 0xb5894a, 0x2d2f34
];

// 14 Distinct Los Santos Pedestrian Wardrobe Archetypes
// openFront: 0 = closed, 1 = suit blazer V, 2 = open jacket over tee
// topPattern: 0 = solid, 1 = necktie, 2 = stripes, 3 = Hawaiian print, 4 = flannel plaid, 5 = LSPD, 6 = SWAT, 7 = hoodie
const PED_OUTFIT_ARCHETYPES = [
  // 0: Streetwear Hoodie + Indigo Denim + Crisp White High-Tops
  {
    tops: [0xb91c1c, 0x1d4ed8, 0x047857, 0xd97706, 0x4338ca, 0x374151, 0xbe185d],
    inners: [0xf8fafc],
    accents: [0xf8fafc, 0xfbbf24, 0x38bdf8],
    pants: [0x1e3a5f, 0x172554, 0x27272a],
    shoes: [0xf8fafc, 0xf1f5f9],
    openFront: 0, topPattern: 7, shortSleeve: 0, shorts: 0, sneakerSole: 1, hatChance: 0.42, hatKind: 1, shadesChance: 0.25
  },
  // 1: Venice Beach Tropical Hawaiian Shirt + Chinos/Shorts + Canvas Sneakers
  {
    tops: [0x0284c7, 0xe11d48, 0x0d9488, 0xf59e0b, 0x1e293b],
    inners: [0xfef08a, 0xf8fafc, 0xa7f3d0],
    accents: [0xf97316, 0xfb7185, 0x34d399],
    pants: [0xd6c7b2, 0xc2b280, 0x334155],
    shoes: [0xf8fafc, 0xe2e8f0],
    openFront: 0, topPattern: 3, shortSleeve: 1, shorts: 0.55, sneakerSole: 1, hatChance: 0.20, hatKind: 1, shadesChance: 0.58
  },
  // 2: Vinewood Open Bomber Jacket over Crisp White Tee + Slim Jeans + Retro Runners
  {
    tops: [0x1f2937, 0x365314, 0x7c2d12, 0x1e3a8a, 0x4c1d95],
    inners: [0xf8fafc, 0xe2e8f0],
    accents: [0xef4444, 0xf59e0b, 0x06b6d4],
    pants: [0x1e293b, 0x1d4ed8, 0x18181b],
    shoes: [0xf8fafc, 0x1e293b],
    openFront: 2, topPattern: 0, shortSleeve: 0, shorts: 0, sneakerSole: 1, hatChance: 0.30, hatKind: 1, shadesChance: 0.40
  },
  // 3: Pillbox Hill Financial Business Suit + Dress Shirt + Silk Tie + Oxfords
  {
    tops: [0x1e293b, 0x27272a, 0x1e3a5f, 0x44403c],
    inners: [0xf8fafc, 0xe0f2fe],
    accents: [0x991b1b, 0x1d4ed8, 0xb45309, 0x0f766e],
    pants: [0x1e293b, 0x27272a, 0x1e3a5f, 0x44403c],
    shoes: [0x141418, 0x451a03],
    matchSuit: true,
    openFront: 1, topPattern: 1, shortSleeve: 0, shorts: 0, sneakerSole: 0, hatChance: 0.0, hatKind: 0, shadesChance: 0.35
  },
  // 4: Rockford Hills Chic Blazer/Cardigan over Top + Cream Slacks + Loafers
  {
    tops: [0xe11d48, 0x0284c7, 0x7c3aed, 0x0f766e, 0xd97706],
    inners: [0xf8fafc, 0xfef3c7],
    accents: [0xfbbf24, 0xf43f5e],
    pants: [0xe7e5e4, 0xd6d3d1, 0x1e293b],
    shoes: [0x292524, 0xf8fafc],
    openFront: 2, topPattern: 0, shortSleeve: 0, shorts: 0, sneakerSole: 0, hatChance: 0.0, hatKind: 0, shadesChance: 0.55
  },
  // 5: Del Perro Athletic / Runner Tee + Sport Shorts + Vibrant Trainers
  {
    tops: [0xef4444, 0x06b6d4, 0x10b981, 0xf97316, 0x8b5cf6, 0xfacc15],
    inners: [0xf8fafc],
    accents: [0xf8fafc, 0x0f172a, 0x22d3ee],
    pants: [0x18181b, 0x1e293b, 0x334155],
    shoes: [0xf8fafc, 0x38bdf8, 0xf43f5e],
    openFront: 0, topPattern: 2, shortSleeve: 1, shorts: 1, sneakerSole: 1, hatChance: 0.45, hatKind: 1, shadesChance: 0.45
  },
  // 6: Vespucci Skate Striped Tee + Cargo Chinos + Skate Shoes + Knit Beanie
  {
    tops: [0xf8fafc, 0x1e293b, 0xfef3c7, 0xdbeafe],
    inners: [0xf8fafc],
    accents: [0xdc2626, 0x1d4ed8, 0x047857, 0x18181b],
    pants: [0x57534e, 0x3f3f46, 0x1e3a5f],
    shoes: [0x18181b, 0xf8fafc],
    openFront: 0, topPattern: 2, shortSleeve: 1, shorts: 0.35, sneakerSole: 1, hatChance: 0.48, hatKind: 3, shadesChance: 0.22
  },
  // 7: Smart-Casual Short-Sleeve Oxford Shirt + Khaki/Navy Chinos + Loafers
  {
    tops: [0xbae6fd, 0xf8fafc, 0xfbcfe8, 0xa7f3d0, 0xc7d2fe],
    inners: [0xf8fafc],
    accents: [0x1e3a8a, 0x475569],
    pants: [0xc8b598, 0x1e293b, 0x44403c],
    shoes: [0x451a03, 0xf8fafc],
    openFront: 0, topPattern: 0, shortSleeve: 1, shorts: 0, sneakerSole: 0, hatChance: 0.12, hatKind: 1, shadesChance: 0.35
  },
  // 8: West Coast Open Flannel Plaid Overshirt + White Tee + Blue Jeans + Boots
  {
    tops: [0x991b1b, 0x1e40af, 0x166534, 0xb45309],
    inners: [0xf8fafc],
    accents: [0x0f172a, 0xfef3c7],
    pants: [0x1d4ed8, 0x1e3a5f, 0x292524],
    shoes: [0x5c3317, 0xf8fafc],
    openFront: 2, topPattern: 4, shortSleeve: 0, shorts: 0, sneakerSole: 0, hatChance: 0.35, hatKind: 3, shadesChance: 0.25
  },
  // 9: Varsity Letterman Jacket (Cream Contrast Sleeves!) + Denim + Court Sneakers
  {
    tops: [0x1d4ed8, 0xb91c1c, 0x15803d, 0x6d28d9, 0x18181b],
    sleeveCol: 0xf5f5f4,
    inners: [0xf8fafc],
    accents: [0xf8fafc, 0xfbbf24],
    pants: [0x1e293b, 0x172554],
    shoes: [0xf8fafc],
    openFront: 0, topPattern: 0, shortSleeve: 0, shorts: 0, sneakerSole: 1, hatChance: 0.40, hatKind: 1, shadesChance: 0.30
  },
  // 10: Sunset Blvd Black Leather Jacket + Tee + Black Jeans + Aviators
  {
    tops: [0x16181d, 0x291d18],
    inners: [0xf8fafc, 0xdc2626],
    accents: [0xe2e8f0],
    pants: [0x111318, 0x1e293b],
    shoes: [0x111318],
    openFront: 2, topPattern: 0, shortSleeve: 0, shorts: 0, sneakerSole: 0, hatChance: 0.0, hatKind: 0, shadesChance: 0.72
  },
  // 11: Summer vibrant T-shirt + Denim/Chino Shorts + White Low-Tops
  {
    tops: [0xec4899, 0x3b82f6, 0x22c55e, 0xf59e0b, 0x14b8a6, 0x8b5cf6, 0xf43f5e],
    inners: [0xf8fafc],
    accents: [0x2563eb, 0xef4444, 0x10b981],
    pants: [0x2563eb, 0xd6c7b2, 0x334155],
    shoes: [0xf8fafc],
    openFront: 0, topPattern: 0, shortSleeve: 1, shorts: 0.65, sneakerSole: 1, hatChance: 0.32, hatKind: 1, shadesChance: 0.38
  }
];

// ----------------------------------------------------------------------------
// Shared Geometry, Procedural Textures & Material Cache
// ----------------------------------------------------------------------------
let _shared = null;
let _soldierTemplateMeta = null;

function createShadowDecalTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0.0, 'rgba(0, 0, 0, 0.52)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.24)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createClothWeaveTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#fafafa';
  g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 2) {
    for (let x = 0; x < 64; x += 2) {
      const v = 244 + ((x + y) % 4 === 0 ? 10 : 3);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMuzzleBurstTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 64, 64);
  // Radial core + tapered star fin so additive planes never show hard square edges
  const rad = g.createRadialGradient(32, 32, 1, 32, 32, 30);
  rad.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
  rad.addColorStop(0.25, 'rgba(255, 232, 140, 0.92)');
  rad.addColorStop(0.60, 'rgba(255, 128, 20, 0.42)');
  rad.addColorStop(1.0, 'rgba(255, 60, 0, 0.0)');
  g.fillStyle = rad;
  g.beginPath();
  g.ellipse(32, 32, 30, 11, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(32, 32, 11, 30, 0, 0, Math.PI * 2);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSwatPatchTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 48;
  const g = c.getContext('2d');
  g.fillStyle = '#0c0f14';
  g.fillRect(0, 0, 128, 48);
  g.strokeStyle = '#94a3b8';
  g.lineWidth = 3;
  g.strokeRect(3, 3, 122, 42);
  g.fillStyle = '#f8fafc';
  g.font = '900 28px Impact, Arial Black, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('SWAT', 64, 26);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getShared() {
  if (_shared) return _shared;

  const shadowTex = createShadowDecalTexture();
  const clothWeaveTex = createClothWeaveTexture();
  const muzzleBurstTex = createMuzzleBurstTexture();
  const swatPatchTex = createSwatPatchTexture();

  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });

  const muzzleFlashMat = new THREE.MeshBasicMaterial({
    map: muzzleBurstTex,
    color: 0xfff5c0,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const muzzleCoreMat = new THREE.MeshBasicMaterial({
    color: 0xff8c1a,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  const gunMetalDark = new THREE.MeshStandardMaterial({
    color: 0x1a1f28,
    roughness: 0.34,
    metalness: 0.82
  });
  const gunMetalSteel = new THREE.MeshStandardMaterial({
    color: 0x525b6e,
    roughness: 0.25,
    metalness: 0.90
  });
  const gunPolymer = new THREE.MeshStandardMaterial({
    color: 0x111318,
    roughness: 0.68,
    metalness: 0.16
  });
  const gunTanPolymer = new THREE.MeshStandardMaterial({
    color: 0x8c7355,
    roughness: 0.62,
    metalness: 0.14
  });
  const gunWood = new THREE.MeshStandardMaterial({
    color: 0x6e3f24,
    roughness: 0.54,
    metalness: 0.08
  });
  const gunBrass = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    roughness: 0.22,
    metalness: 0.92
  });
  const shotgunShellMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.42,
    metalness: 0.15
  });
  const opticLensMat = new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    emissive: 0xef4444,
    emissiveIntensity: 0.90,
    roughness: 0.10,
    metalness: 0.92
  });
  const tacLightLensMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe
  });
  const badgeGoldMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0x713f12,
    emissiveIntensity: 0.22,
    roughness: 0.20,
    metalness: 0.94
  });
  const silverFrameMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.20,
    metalness: 0.92
  });
  const shadesMat = new THREE.MeshStandardMaterial({
    color: 0x070a12,
    roughness: 0.08,
    metalness: 0.92
  });
  const heistLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x12151e,
    roughness: 0.36,
    metalness: 0.18
  });
  const heistStrapMat = new THREE.MeshStandardMaterial({
    color: 0x1c202b,
    roughness: 0.58,
    metalness: 0.12
  });
  const lspdCapMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.56,
    metalness: 0.14
  });
  const swatArmorMat = new THREE.MeshStandardMaterial({
    color: 0x141820,
    roughness: 0.48,
    metalness: 0.32
  });
  const swatGoggleMat = new THREE.MeshStandardMaterial({
    color: 0x0c2438,
    emissive: 0x0369a1,
    emissiveIntensity: 0.22,
    roughness: 0.10,
    metalness: 0.90
  });
  const swatPatchMat = new THREE.MeshStandardMaterial({
    map: swatPatchTex,
    roughness: 0.55,
    metalness: 0.10
  });
  const cashBagMat = new THREE.MeshStandardMaterial({
    color: 0x15803d,
    emissive: 0x052e16,
    emissiveIntensity: 0.35,
    roughness: 0.55,
    metalness: 0.12
  });
  const cashStrapMat = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xca8a04,
    emissiveIntensity: 0.4,
    roughness: 0.35,
    metalness: 0.45
  });
  const grenadeBodyMat = new THREE.MeshStandardMaterial({
    color: 0x27303f,
    roughness: 0.35,
    metalness: 0.8
  });
  const grenadeTipMat = new THREE.MeshBasicMaterial({
    color: 0xff5522
  });
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffe58f,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const bloodMistMat = new THREE.MeshBasicMaterial({
    color: 0xb91c1c,
    transparent: true,
    opacity: 0.82,
    depthWrite: false
  });

  const duffelBodyGeo = new THREE.CapsuleGeometry(0.102, 0.28, 8, 14);
  duffelBodyGeo.rotateZ(Math.PI / 2);

  const duffelRingGeo = new THREE.CylinderGeometry(0.106, 0.106, 0.026, 14);
  duffelRingGeo.rotateZ(Math.PI / 2);

  const aviatorLensGeo = new THREE.CylinderGeometry(0.025, 0.021, 0.008, 10);
  aviatorLensGeo.rotateX(Math.PI / 2);

  _shared = {
    shadowGeo: new THREE.CircleGeometry(0.46, 20),
    shadowMat,
    clothWeaveTex,
    muzzleFlashMat,
    muzzleCoreMat,
    flashFinGeo: new THREE.PlaneGeometry(0.32, 0.32),
    flashSpikeGeo: new THREE.ConeGeometry(0.055, 0.34, 8),

    // Procedural humanoid & bone-prop geometries (1 unit = 1 meter)
    pelvisGeo: new THREE.BoxGeometry(0.34, 0.18, 0.22),
    torsoGeo: new THREE.BoxGeometry(0.40, 0.50, 0.24),
    chestVestGeo: new THREE.BoxGeometry(0.34, 0.33, 0.24),
    swatPatchGeo: new THREE.PlaneGeometry(0.15, 0.056),
    swatPouchGeo: new THREE.BoxGeometry(0.068, 0.095, 0.038),
    neckGeo: new THREE.CylinderGeometry(0.065, 0.075, 0.10, 10),
    headGeo: new THREE.SphereGeometry(0.115, 14, 12),
    hairCapGeo: new THREE.SphereGeometry(1.0, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairWaveGeo: new THREE.BoxGeometry(0.135, 0.042, 0.095),
    hairBackGeo: new THREE.BoxGeometry(0.165, 0.11, 0.085),
    aviatorLensGeo,
    shadesGeo: new THREE.BoxGeometry(0.142, 0.036, 0.024),
    shadesBridgeGeo: new THREE.BoxGeometry(0.135, 0.006, 0.008),
    shadesTempleGeo: new THREE.BoxGeometry(0.006, 0.007, 0.105),
    capCrownGeo: new THREE.CylinderGeometry(0.104, 0.102, 0.068, 12),
    capPeakTopGeo: new THREE.CylinderGeometry(0.118, 0.102, 0.038, 8),
    capBrimGeo: new THREE.BoxGeometry(0.152, 0.012, 0.095),
    beanieCuffGeo: new THREE.CylinderGeometry(0.108, 0.106, 0.042, 14),
    helmetGeo: new THREE.SphereGeometry(1.0, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
    goggleVisorGeo: new THREE.BoxGeometry(0.156, 0.046, 0.045),
    badgeGeo: new THREE.BoxGeometry(0.042, 0.054, 0.014),
    tieGeo: new THREE.BoxGeometry(0.038, 0.24, 0.014),
    apronGeo: new THREE.BoxGeometry(0.32, 0.44, 0.23),

    // Heist duffel bag & straps
    duffelBodyGeo,
    duffelRingGeo,
    duffelZipGeo: new THREE.BoxGeometry(0.34, 0.012, 0.014),
    duffelStrapGeo: new THREE.BoxGeometry(0.036, 0.42, 0.016),
    duffelCashPeekGeo: new THREE.BoxGeometry(0.085, 0.026, 0.048),

    upperArmGeo: new THREE.CapsuleGeometry(0.058, 0.20, 6, 8),
    foreArmGeo: new THREE.CapsuleGeometry(0.050, 0.19, 6, 8),
    handGeo: new THREE.SphereGeometry(0.052, 8, 8),
    thighGeo: new THREE.CapsuleGeometry(0.078, 0.27, 6, 8),
    calfGeo: new THREE.CapsuleGeometry(0.064, 0.27, 6, 8),
    shoeGeo: new THREE.BoxGeometry(0.11, 0.085, 0.23),

    // Weapon primitives
    boxUnit: new THREE.BoxGeometry(1, 1, 1),
    cylUnit: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
    drumGeo: new THREE.CylinderGeometry(0.086, 0.086, 0.145, 14),
    grenadeGeo: new THREE.CapsuleGeometry(0.048, 0.11, 6, 10),
    shellGeo: new THREE.CylinderGeometry(0.007, 0.007, 0.030, 6),
    impactDotGeo: new THREE.SphereGeometry(0.036, 6, 6),
    sparkStreakGeo: new THREE.BoxGeometry(0.016, 0.016, 0.14),
    cashBagGeo: new THREE.BoxGeometry(0.46, 0.28, 0.32),
    cashStrapGeo: new THREE.BoxGeometry(0.48, 0.29, 0.07),

    // Shared materials
    gunMetalDark,
    gunMetalSteel,
    gunPolymer,
    gunTanPolymer,
    gunWood,
    gunBrass,
    shotgunShellMat,
    opticLensMat,
    tacLightLensMat,
    badgeGoldMat,
    silverFrameMat,
    shadesMat,
    heistLeatherMat,
    heistStrapMat,
    lspdCapMat,
    swatArmorMat,
    swatGoggleMat,
    swatPatchMat,
    cashBagMat,
    cashStrapMat,
    grenadeBodyMat,
    grenadeTipMat,
    sparkMat,
    bloodMistMat
  };

  // Rotate unit cylinder so local Z is barrel axis
  _shared.cylUnit.rotateX(Math.PI / 2);

  return _shared;
}

// ----------------------------------------------------------------------------
// Safe Audio Dispatcher
// ----------------------------------------------------------------------------
function callSFX(ctx, names, ...args) {
  const afx = ctx?.audio || AudioFX;
  if (!afx) return;
  for (let i = 0; i < names.length; i++) {
    const fn = afx[names[i]];
    if (typeof fn === 'function') {
      try {
        fn.apply(afx, args);
      } catch (_) { /* ignore audio context state errors */ }
      return;
    }
  }
}

// ----------------------------------------------------------------------------
// Math & Input Helpers
// ----------------------------------------------------------------------------
function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function easeOutCubic(t) {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
}

function wrapAngle(a) {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * clamp01(t);
}

function hasKey(input, ...keys) {
  if (!input) return false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (input[k]) return true;
    if (input.keys) {
      if (typeof input.keys.has === 'function' && input.keys.has(k)) return true;
      if (input.keys[k]) return true;
    }
  }
  return false;
}

function applyFallbackPlayerDamage(ctx, amount) {
  const P = ctx.player;
  if (!P || P.dead || P.busted) return;
  if (typeof ctx.callbacks?.damagePlayer === 'function') {
    ctx.callbacks.damagePlayer(amount);
    return;
  }
  let rem = amount;
  if ((P.armor || 0) > 0) {
    const absorbed = Math.min(P.armor, rem * 0.75);
    P.armor = Math.max(0, P.armor - absorbed);
    rem -= absorbed;
  }
  P.hp = Math.max(0, (P.hp ?? 100) - rem);
  ctx.screenShake = Math.max(ctx.screenShake || 0, 0.22);
  if (P.hp <= 0) P.dead = true;
}

function emitTracer(ctx, x1, y1, z1, x2, y2, z2, color) {
  const cb = ctx?.callbacks?.spawnTracer;
  if (typeof cb === 'function') {
    if (cb.length > 0 && cb.length <= 3) {
      cb(new THREE.Vector3(x1, y1, z1), new THREE.Vector3(x2, y2, z2), color);
    } else {
      cb(x1, y1, z1, x2, y2, z2, color);
    }
    return;
  }
  // Built-in HDR fallback tracer if main.js does not supply spawnTracer
  if (!ctx?.scene) return;
  ctx._fallbackTracers = ctx._fallbackTracers || [];
  const pts = [new THREE.Vector3(x1, y1, z1), new THREE.Vector3(x2, y2, z2)];
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const line = new THREE.Line(geo, mat);
  ctx.scene.add(line);
  ctx._fallbackTracers.push({ line, geo, mat, life: 0.075, maxLife: 0.075 });
}

function emitShellCasing(ctx, sx, sy, sz, vx, vy, vz, isShotgun = false) {
  const cb = ctx?.callbacks?.spawnShellCasing;
  if (typeof cb === 'function') {
    if (cb.length > 0 && cb.length <= 2) {
      cb(new THREE.Vector3(sx, sy, sz), new THREE.Vector3(vx, vy, vz));
    } else {
      cb(sx, sy, sz, vx, vy, vz);
    }
    if (!isShotgun) return;
  }
  if (!ctx?.scene) return;
  const S = getShared();
  ctx._fallbackShells = ctx._fallbackShells || [];
  if (ctx._fallbackShells.length > 42) {
    const old = ctx._fallbackShells.shift();
    ctx.scene.remove(old.mesh);
  }
  const mesh = new THREE.Mesh(S.shellGeo, isShotgun ? S.shotgunShellMat : S.gunBrass);
  if (isShotgun) mesh.scale.set(1.35, 1.35, 1.25);
  mesh.position.set(sx, sy, sz);
  ctx.scene.add(mesh);
  ctx._fallbackShells.push({
    mesh,
    vx,
    vy,
    vz,
    rx: (Math.random() - 0.5) * 26,
    rz: (Math.random() - 0.5) * 26,
    life: 1.15
  });
}

function emitImpactFX(ctx, x, y, z, dirX, dirY, dirZ, kind = 'spark') {
  if (!ctx?.scene) return;
  const S = getShared();
  ctx._impactBursts = ctx._impactBursts || [];
  const isBlood = kind === 'blood' || kind === 'headshot';
  const count = kind === 'headshot' ? 7 : isBlood ? 5 : 5;

  for (let i = 0; i < count; i++) {
    if (ctx._impactBursts.length >= 64) {
      const oldest = ctx._impactBursts.shift();
      ctx.scene.remove(oldest.mesh);
    }
    const isMistPuff = isBlood && i === 0;
    const geo = isBlood ? S.impactDotGeo : S.sparkStreakGeo;
    const mat = isBlood ? S.bloodMistMat : S.sparkMat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);

    let vx;
    let vy;
    let vz;
    if (isMistPuff) {
      mesh.scale.setScalar(kind === 'headshot' ? 2.6 : 1.9);
      vx = dirX * 0.6 + (Math.random() - 0.5) * 0.8;
      vy = 0.45 + Math.random() * 0.4;
      vz = dirZ * 0.6 + (Math.random() - 0.5) * 0.8;
    } else if (isBlood) {
      const sc = kind === 'headshot' ? 1.15 : 0.85;
      mesh.scale.setScalar(sc);
      vx = -dirX * (1.2 + Math.random() * 2.2) + (Math.random() - 0.5) * 3.2;
      vy = 1.2 + Math.random() * 2.4;
      vz = -dirZ * (1.2 + Math.random() * 2.2) + (Math.random() - 0.5) * 3.2;
    } else {
      vx = -dirX * (3.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 5.2;
      vy = Math.abs(dirY) * 2.0 + 1.4 + Math.random() * 3.2;
      vz = -dirZ * (3.5 + Math.random() * 4.5) + (Math.random() - 0.5) * 5.2;
      _v1.set(x + vx, y + vy, z + vz);
      mesh.lookAt(_v1);
    }

    ctx.scene.add(mesh);
    ctx._impactBursts.push({
      mesh,
      vx,
      vy,
      vz,
      gravity: isMistPuff ? 1.5 : isBlood ? 12.5 : 14.0,
      grow: isMistPuff ? 4.8 : 0,
      isSpark: !isBlood,
      life: isMistPuff ? 0.24 : isBlood ? 0.30 : 0.16,
      maxLife: isMistPuff ? 0.24 : isBlood ? 0.30 : 0.16
    });
  }
}

// ----------------------------------------------------------------------------
// Detailed Multi-Part 3D Weapon Builder (Slots 0..4)
// ----------------------------------------------------------------------------
function addPart(parent, geo, mat, sx, sy, sz, px, py, pz, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  if (rx || ry || rz) m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  parent.add(m);
  return m;
}

function buildWeaponVariants() {
  const S = getShared();
  const variants = [];

  // 0: 9mm Tactical Heist Pistol (Two-Tone Brushed Slide + Rail Tac-Light + Tritium Sights)
  {
    const g = new THREE.Group();
    // Polymer ergonomic grip + mag baseplate + trigger guard
    addPart(g, S.boxUnit, S.gunPolymer, 0.032, 0.115, 0.046, 0, -0.046, -0.008, 0.22, 0, 0);
    addPart(g, S.boxUnit, S.gunMetalDark, 0.035, 0.014, 0.052, 0, -0.104, 0.004, 0.22, 0, 0);
    addPart(g, S.boxUnit, S.gunPolymer, 0.012, 0.026, 0.052, 0, -0.016, -0.055);
    addPart(g, S.boxUnit, S.gunPolymer, 0.034, 0.028, 0.205, 0, 0.012, -0.085);
    // Two-tone machined stainless steel slide + dark ejection port recess
    addPart(g, S.boxUnit, S.gunMetalSteel, 0.037, 0.036, 0.218, 0, 0.036, -0.090);
    addPart(g, S.boxUnit, S.gunPolymer, 0.020, 0.016, 0.048, 0.010, 0.044, -0.082);
    // Threaded barrel & compensator + under-barrel tactical flashlight
    addPart(g, S.cylUnit, S.gunMetalDark, 0.018, 0.018, 0.068, 0, 0.036, -0.215);
    addPart(g, S.boxUnit, S.gunMetalDark, 0.026, 0.022, 0.068, 0, -0.004, -0.152);
    addPart(g, S.cylUnit, S.tacLightLensMat, 0.016, 0.016, 0.008, 0, -0.004, -0.188);
    // Front & rear glowing tritium sights
    addPart(g, S.boxUnit, S.gunMetalDark, 0.024, 0.010, 0.014, 0, 0.058, -0.005);
    addPart(g, S.boxUnit, S.opticLensMat, 0.008, 0.010, 0.012, 0, 0.058, -0.188);
    variants.push(g);
  }

  // 1: Tactical SMG (Collapsible Wire Stock + Holographic Sight + Suppressor + Foregrip)
  {
    const g = new THREE.Group();
    // Upper & lower receiver + top Picatinny rail
    addPart(g, S.boxUnit, S.gunMetalDark, 0.046, 0.068, 0.29, 0, 0.024, -0.115);
    addPart(g, S.boxUnit, S.gunPolymer, 0.032, 0.012, 0.24, 0, 0.062, -0.115);
    // Angled pistol grip + trigger guard + extended 32-round curved steel mag
    addPart(g, S.boxUnit, S.gunPolymer, 0.034, 0.112, 0.044, 0, -0.048, -0.025, 0.18, 0, 0);
    addPart(g, S.boxUnit, S.gunPolymer, 0.012, 0.024, 0.046, 0, -0.016, -0.068);
    addPart(g, S.boxUnit, S.gunMetalSteel, 0.026, 0.178, 0.038, 0, -0.082, -0.145, -0.12, 0, 0);
    // Vertical stubby foregrip
    addPart(g, S.boxUnit, S.gunPolymer, 0.028, 0.088, 0.032, 0, -0.040, -0.22);
    // Heavy suppressor with machined heat rings
    addPart(g, S.cylUnit, S.gunMetalDark, 0.038, 0.038, 0.195, 0, 0.028, -0.355);
    addPart(g, S.cylUnit, S.gunMetalSteel, 0.041, 0.041, 0.024, 0, 0.028, -0.295);
    // Dual-rail wire stock + polymer buttpad
    addPart(g, S.boxUnit, S.gunMetalSteel, 0.048, 0.010, 0.175, 0, 0.026, 0.105);
    addPart(g, S.boxUnit, S.gunPolymer, 0.034, 0.098, 0.024, 0, 0.004, 0.195);
    // Holographic EOTech-style sight hood & glowing reticle window
    addPart(g, S.boxUnit, S.gunMetalDark, 0.038, 0.038, 0.062, 0, 0.082, -0.105);
    addPart(g, S.boxUnit, S.opticLensMat, 0.028, 0.026, 0.008, 0, 0.084, -0.137);
    variants.push(g);
  }

  // 2: M870 Pump-Action Combat Shotgun (Walnut Stock & Pump + 12ga Shell Sidesaddle)
  {
    const g = new THREE.Group();
    // Blued steel receiver + chrome bolt ejection port
    addPart(g, S.boxUnit, S.gunMetalDark, 0.048, 0.072, 0.25, 0, 0.020, -0.10);
    addPart(g, S.boxUnit, S.gunMetalSteel, 0.012, 0.024, 0.068, 0.021, 0.028, -0.095);
    // 4-round crimson 12-gauge shell sidesaddle on left receiver wall
    for (let s = 0; s < 4; s++) {
      addPart(g, S.cylUnit, S.shotgunShellMat, 0.013, 0.013, 0.042, -0.028, 0.022, -0.055 - s * 0.022, Math.PI / 2, 0, 0);
    }
    // Walnut shoulder stock + rubber recoil pad
    addPart(g, S.boxUnit, S.gunWood, 0.042, 0.086, 0.265, 0, -0.014, 0.132, -0.15, 0, 0);
    addPart(g, S.boxUnit, S.gunPolymer, 0.044, 0.106, 0.024, 0, -0.032, 0.262);
    // Long 18.5" upper barrel + ventilated rib + full-length lower mag tube + clamp
    addPart(g, S.cylUnit, S.gunMetalSteel, 0.026, 0.026, 0.55, 0, 0.042, -0.48);
    addPart(g, S.boxUnit, S.gunMetalDark, 0.010, 0.008, 0.50, 0, 0.058, -0.46);
    addPart(g, S.cylUnit, S.gunMetalDark, 0.025, 0.025, 0.48, 0, 0.010, -0.445);
    addPart(g, S.boxUnit, S.gunMetalDark, 0.032, 0.052, 0.022, 0, 0.026, -0.64);
    // Ribbed walnut pump action forend
    addPart(g, S.cylUnit, S.gunWood, 0.048, 0.048, 0.205, 0, 0.010, -0.39);
    // Ghost-ring rear & fiber front sight
    addPart(g, S.boxUnit, S.gunMetalSteel, 0.022, 0.016, 0.018, 0, 0.062, -0.03);
    addPart(g, S.boxUnit, S.opticLensMat, 0.010, 0.016, 0.016, 0, 0.064, -0.73);
    variants.push(g);
  }

  // 3: Carbine Rifle (HK416 / M4A1 Tactical Heist Carbine + Holographic/ACOG + PEQ Laser)
  {
    const g = new THREE.Group();
    // Upper & magwell lower receiver + brass deflector
    addPart(g, S.boxUnit, S.gunMetalDark, 0.048, 0.076, 0.26, 0, 0.024, -0.10);
    addPart(g, S.boxUnit, S.gunMetalSteel, 0.012, 0.020, 0.058, 0.021, 0.034, -0.095);
    // Ergonomic pistol grip + trigger guard
    addPart(g, S.boxUnit, S.gunPolymer, 0.034, 0.112, 0.044, 0, -0.048, -0.01, 0.24, 0, 0);
    // Curved 30-rd tactical STANAG magazine
    addPart(g, S.boxUnit, S.gunTanPolymer, 0.029, 0.168, 0.058, 0, -0.078, -0.155, -0.18, 0, 0);
    // Buffer tube + SOPMOD collapsible stock
    addPart(g, S.cylUnit, S.gunMetalDark, 0.032, 0.032, 0.20, 0, 0.028, 0.12);
    addPart(g, S.boxUnit, S.gunPolymer, 0.048, 0.116, 0.128, 0, 0.006, 0.195);
    // M-LOK quad-rail handguard + vertical foregrip + PEQ-15 top laser module
    addPart(g, S.boxUnit, S.gunMetalDark, 0.052, 0.056, 0.29, 0, 0.028, -0.365);
    addPart(g, S.boxUnit, S.gunPolymer, 0.028, 0.092, 0.032, 0, -0.038, -0.355);
    addPart(g, S.boxUnit, S.gunTanPolymer, 0.040, 0.022, 0.075, 0, 0.064, -0.43);
    // Heavy barrel + front gas block sight + birdcage flash suppressor
    addPart(g, S.cylUnit, S.gunMetalSteel, 0.023, 0.023, 0.28, 0, 0.030, -0.62);
    addPart(g, S.boxUnit, S.gunMetalDark, 0.014, 0.046, 0.030, 0, 0.056, -0.56);
    addPart(g, S.cylUnit, S.gunMetalDark, 0.030, 0.030, 0.050, 0, 0.030, -0.77);
    // Illuminated tactical optic + ruby objective lens
    addPart(g, S.boxUnit, S.gunPolymer, 0.040, 0.042, 0.115, 0, 0.080, -0.105);
    addPart(g, S.cylUnit, S.opticLensMat, 0.032, 0.032, 0.012, 0, 0.080, -0.165);
    variants.push(g);
  }

  // 4: 6-Shot Revolving 40mm Grenade Launcher (Milkor MGL / XM25 Hybrid)
  {
    const g = new THREE.Group();
    // Top frame bridge & rear stock assembly
    addPart(g, S.boxUnit, S.gunMetalDark, 0.062, 0.048, 0.38, 0, 0.062, -0.13);
    addPart(g, S.boxUnit, S.gunPolymer, 0.054, 0.112, 0.18, 0, 0.010, 0.145, -0.10, 0, 0);
    // Pistol grip
    addPart(g, S.boxUnit, S.gunPolymer, 0.038, 0.115, 0.048, 0, -0.055, -0.015, 0.20, 0, 0);
    // Iconic 6-chamber revolving cylinder drum + brass 40mm rim accent
    const drum = new THREE.Mesh(S.drumGeo, S.gunMetalSteel);
    drum.rotation.x = Math.PI / 2;
    drum.position.set(0, -0.018, -0.165);
    drum.castShadow = true;
    g.add(drum);
    addPart(g, S.cylUnit, S.gunBrass, 0.145, 0.145, 0.010, 0, -0.018, -0.091);
    // Oversized 40mm bore barrel + ventilated quad shroud + vertical foregrip
    addPart(g, S.cylUnit, S.gunPolymer, 0.068, 0.068, 0.28, 0, 0.026, -0.43);
    addPart(g, S.cylUnit, S.gunMetalDark, 0.056, 0.056, 0.27, 0, 0.026, -0.66);
    addPart(g, S.boxUnit, S.gunPolymer, 0.034, 0.098, 0.038, 0, -0.048, -0.42);
    // Quadrant red-dot rangefinder optic
    addPart(g, S.boxUnit, S.gunMetalDark, 0.052, 0.048, 0.14, 0, 0.106, -0.15);
    addPart(g, S.boxUnit, S.opticLensMat, 0.040, 0.028, 0.010, 0, 0.108, -0.222);
    variants.push(g);
  }

  return variants;
}

// ----------------------------------------------------------------------------
// Soldier.glb Rest-Pose & Bone-Weight Baking + Custom GTA V Clothing Shaders
// ----------------------------------------------------------------------------
function smoothRange01(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0 || 1e-5));
  return t * t * (3 - 2 * t);
}

function prepareSoldierTemplate(soldierGltf) {
  if (_soldierTemplateMeta) return _soldierTemplateMeta;
  if (!soldierGltf || !soldierGltf.scene) return null;

  // Build an untouched rest-pose clone at exact game scale (0.982 => ~1.80m tall)
  const probe = cloneSkeleton(soldierGltf.scene);
  probe.scale.setScalar(0.982);
  probe.position.set(0, 0, 0);
  probe.rotation.set(0, 0, 0);
  probe.updateMatrixWorld(true);

  const probeMeshes = [];
  probe.traverse((c) => {
    if (c.isSkinnedMesh || c.isMesh) probeMeshes.push(c);
  });

  const srcMeshes = [];
  soldierGltf.scene.traverse((c) => {
    if (c.isSkinnedMesh || c.isMesh) srcMeshes.push(c);
  });

  const vPos = new THREE.Vector3();
  const vSkinned = new THREE.Vector3();
  const vTmp = new THREE.Vector3();

  let minY = Infinity;
  let maxY = -Infinity;
  let visorSumZ = 0;
  let visorCount = 0;

  const perMeshRestPos = [];

  // Pass 1: Evaluate exact skinned rest-pose coordinates in 1.0-meter upright space
  for (let m = 0; m < probeMeshes.length; m++) {
    const pm = probeMeshes[m];
    const geo = pm.geometry;
    const posAttr = geo?.attributes?.position;
    if (!posAttr) {
      perMeshRestPos.push(null);
      continue;
    }

    const count = posAttr.count;
    const coords = new Float32Array(count * 3);
    const matName = ((Array.isArray(pm.material) ? pm.material[0]?.name : pm.material?.name) || pm.name || '').toLowerCase();
    const isVisor = matName.includes('visor');

    let boneMats = null;
    const skinIdx = geo.attributes.skinIndex;
    const skinWgt = geo.attributes.skinWeight;
    if (pm.isSkinnedMesh && pm.skeleton && skinIdx && skinWgt) {
      const bones = pm.skeleton.bones;
      const invs = pm.skeleton.boneInverses;
      boneMats = new Array(bones.length);
      for (let b = 0; b < bones.length; b++) {
        boneMats[b] = new THREE.Matrix4().multiplyMatrices(bones[b].matrixWorld, invs[b]);
      }
    }

    for (let i = 0; i < count; i++) {
      vPos.fromBufferAttribute(posAttr, i);
      if (boneMats) {
        vPos.applyMatrix4(pm.bindMatrix);
        vSkinned.set(0, 0, 0);
        for (let k = 0; k < 4; k++) {
          const w = skinWgt.getComponent(i, k);
          if (w > 1e-5) {
            const bi = skinIdx.getComponent(i, k);
            const bm = boneMats[bi];
            if (bm) {
              vTmp.copy(vPos).applyMatrix4(bm);
              vSkinned.addScaledVector(vTmp, w);
            }
          }
        }
        vPos.copy(vSkinned).applyMatrix4(pm.bindMatrixInverse).applyMatrix4(pm.matrixWorld);
      } else {
        vPos.applyMatrix4(pm.matrixWorld);
      }

      coords[i * 3] = vPos.x;
      coords[i * 3 + 1] = vPos.y;
      coords[i * 3 + 2] = vPos.z;

      if (vPos.y < minY) minY = vPos.y;
      if (vPos.y > maxY) maxY = vPos.y;
      if (isVisor) {
        visorSumZ += vPos.z;
        visorCount++;
      }
    }

    perMeshRestPos.push({ coords, isVisor });
  }

  const spanY = Math.max(0.1, maxY - minY);

  // Measure torso centerline & anatomical bounds for head and chest
  let torsoSumX = 0;
  let torsoSumZ = 0;
  let torsoCnt = 0;
  let headMinX = Infinity, headMaxX = -Infinity;
  let headMinY = Infinity, headMaxY = -Infinity;
  let headMinZ = Infinity, headMaxZ = -Infinity;
  let chestMinX = Infinity, chestMaxX = -Infinity;
  let chestMinZ = Infinity, chestMaxZ = -Infinity;
  let chestSumY = 0, chestCnt = 0;

  for (let m = 0; m < probeMeshes.length; m++) {
    const info = perMeshRestPos[m];
    if (!info) continue;
    const coords = info.coords;
    const count = coords.length / 3;
    for (let i = 0; i < count; i++) {
      const wx = coords[i * 3];
      const wy = coords[i * 3 + 1];
      const wz = coords[i * 3 + 2];
      const h = (wy - minY) / spanY;
      if (h > 0.54 && h < 0.82 && Math.abs(wx) < 0.16) {
        torsoSumX += wx;
        torsoSumZ += wz;
        torsoCnt++;
      }
      if (h > 0.64 && h < 0.78 && Math.abs(wx) < 0.19) {
        if (wx < chestMinX) chestMinX = wx;
        if (wx > chestMaxX) chestMaxX = wx;
        if (wz < chestMinZ) chestMinZ = wz;
        if (wz > chestMaxZ) chestMaxZ = wz;
        chestSumY += wy;
        chestCnt++;
      }
      if (h > 0.855 && Math.abs(wx) < 0.16) {
        if (wx < headMinX) headMinX = wx;
        if (wx > headMaxX) headMaxX = wx;
        if (wy < headMinY) headMinY = wy;
        if (wy > headMaxY) headMaxY = wy;
        if (wz < headMinZ) headMinZ = wz;
        if (wz > headMaxZ) headMaxZ = wz;
      }
    }
  }

  const midX = torsoCnt > 0 ? torsoSumX / torsoCnt : 0;
  const midZ = torsoCnt > 0 ? torsoSumZ / torsoCnt : 0;
  const visorAvgZ = visorCount > 0 ? visorSumZ / visorCount : midZ - 0.1;
  // Soldier.glb faces -Z; frontSignZ makes fz POSITIVE on front face/chest and NEGATIVE on back!
  const frontSignZ = visorAvgZ <= midZ ? -1 : 1;

  // Pass 2: Bake aBindPos (bx, hNorm, frontZ, wHand) & aPartWeights (wShoe, wPants, wForeArm, wHead)
  for (let m = 0; m < srcMeshes.length; m++) {
    const sm = srcMeshes[m];
    const pm = probeMeshes[m];
    const info = perMeshRestPos[m];
    const geo = sm?.geometry;
    if (!geo || !info || geo.attributes.aBindPos) continue;

    const coords = info.coords;
    const count = coords.length / 3;
    const bindPosArr = new Float32Array(count * 4);
    const partWgtArr = new Float32Array(count * 4);

    const skinIdx = geo.attributes.skinIndex;
    const skinWgt = geo.attributes.skinWeight;
    const bones = pm?.skeleton?.bones || null;

    // Classify each bone index once
    let boneRole = null;
    if (bones) {
      boneRole = new Uint8Array(bones.length);
      for (let b = 0; b < bones.length; b++) {
        const bn = (bones[b].name || '').toLowerCase();
        if (bn.includes('foot') || bn.includes('toe')) boneRole[b] = 1; // shoe
        else if (bn.includes('upleg') || bn.includes('leg')) boneRole[b] = 2; // leg
        else if (bn.includes('hips') || bn.includes('pelvis')) boneRole[b] = 3; // hips
        else if (bn.includes('forearm')) boneRole[b] = 4; // forearm
        else if (
          bn.includes('hand') ||
          bn.includes('thumb') ||
          bn.includes('index') ||
          bn.includes('middle') ||
          bn.includes('ring') ||
          bn.includes('pinky')
        ) boneRole[b] = 5; // hand
        else if (bn.includes('head') || bn.includes('neck')) boneRole[b] = 6; // head/neck
      }
    }

    for (let i = 0; i < count; i++) {
      const wx = coords[i * 3];
      const wy = coords[i * 3 + 1];
      const wz = coords[i * 3 + 2];

      const bx = wx - midX;
      const hNorm = clamp01((wy - minY) / spanY);
      const frontZ = frontSignZ * (wz - midZ);

      let wFoot = 0;
      let wLeg = 0;
      let wHips = 0;
      let wForeArm = 0;
      let wHand = 0;
      let wHead = 0;

      if (boneRole && skinIdx && skinWgt) {
        for (let k = 0; k < 4; k++) {
          const w = skinWgt.getComponent(i, k);
          if (w <= 1e-5) continue;
          const role = boneRole[skinIdx.getComponent(i, k)];
          if (role === 1) wFoot += w;
          else if (role === 2) wLeg += w;
          else if (role === 3) wHips += w;
          else if (role === 4) wForeArm += w;
          else if (role === 5) wHand += w;
          else if (role === 6) wHead += w;
        }
      } else {
        // Non-skinned fallback by height
        if (hNorm < 0.09) wFoot = 1;
        else if (hNorm < 0.50) wLeg = 1;
        else if (hNorm > 0.84) wHead = 1;
      }

      const ankleBoot = (1 - smoothRange01(0.068, 0.098, hNorm)) * clamp01(wLeg + wFoot);
      const wShoe = clamp01(Math.max(wFoot, ankleBoot));
      const hipsBelowBelt = 1 - smoothRange01(0.478, 0.512, hNorm);
      const wPants = clamp01((wLeg + wHips * hipsBelowBelt) * (1 - wShoe));
      const wHeadFinal = info.isVisor ? 1.0 : clamp01(wHead * smoothRange01(0.805, 0.838, hNorm));

      bindPosArr[i * 4] = bx;
      bindPosArr[i * 4 + 1] = hNorm;
      bindPosArr[i * 4 + 2] = frontZ;
      bindPosArr[i * 4 + 3] = clamp01(wHand);

      partWgtArr[i * 4] = wShoe;
      partWgtArr[i * 4 + 1] = wPants;
      partWgtArr[i * 4 + 2] = clamp01(wForeArm);
      partWgtArr[i * 4 + 3] = wHeadFinal;
    }

    geo.setAttribute('aBindPos', new THREE.BufferAttribute(bindPosArr, 4));
    geo.setAttribute('aPartWeights', new THREE.BufferAttribute(partWgtArr, 4));
  }

  const headValid = Number.isFinite(headMinY) && Number.isFinite(headMaxY);
  const chestValid = Number.isFinite(chestMinZ) && Number.isFinite(chestMaxZ);

  _soldierTemplateMeta = {
    minY,
    maxY,
    spanY,
    frontSignZ,
    headCenter: new THREE.Vector3(
      headValid ? (headMinX + headMaxX) * 0.5 : 0,
      headValid ? (headMinY + headMaxY) * 0.5 : 1.66,
      headValid ? (headMinZ + headMaxZ) * 0.5 : 0
    ),
    headRadius: new THREE.Vector3(
      headValid ? Math.max(0.075, (headMaxX - headMinX) * 0.5) : 0.095,
      headValid ? Math.max(0.095, (headMaxY - headMinY) * 0.5) : 0.115,
      headValid ? Math.max(0.085, (headMaxZ - headMinZ) * 0.5) : 0.105
    ),
    headFrontZ: headValid ? (frontSignZ < 0 ? headMinZ : headMaxZ) : -0.115,
    headBackZ: headValid ? (frontSignZ < 0 ? headMaxZ : headMinZ) : 0.105,
    headTopY: headValid ? headMaxY : 1.80,
    chestCenter: new THREE.Vector3(
      0,
      chestCnt > 0 ? chestSumY / chestCnt : 1.30,
      chestValid ? (chestMinZ + chestMaxZ) * 0.5 : 0
    ),
    chestHalfW: chestValid ? Math.max(0.14, (chestMaxX - chestMinX) * 0.5) : 0.17,
    chestFrontZ: chestValid ? (frontSignZ < 0 ? chestMinZ : chestMaxZ) : -0.14,
    chestBackZ: chestValid ? (frontSignZ < 0 ? chestMaxZ : chestMinZ) : 0.13
  };

  return _soldierTemplateMeta;
}

function makeStyleUniforms(style) {
  return {
    uSkinColor: { value: new THREE.Color(style.skinCol) },
    uHairColor: { value: new THREE.Color(style.hairCol) },
    uTopColor: { value: new THREE.Color(style.shirtCol) },
    uSleeveColor: { value: new THREE.Color(style.sleeveCol ?? style.shirtCol) },
    uInnerColor: { value: new THREE.Color(style.innerCol) },
    uAccentColor: { value: new THREE.Color(style.accentCol) },
    uPantsColor: { value: new THREE.Color(style.pantsCol) },
    uShoeColor: { value: new THREE.Color(style.shoeCol) },
    uBeltColor: { value: new THREE.Color(style.beltCol) },
    uStyleA: {
      value: new THREE.Vector4(
        style.openFront || 0,
        style.topPattern || 0,
        style.shortSleeve ? 1 : 0,
        style.wearsShorts ? 1 : 0
      )
    },
    uStyleB: {
      value: new THREE.Vector4(
        style.sneakerSole ? 1 : 0,
        style.wearsGloves ? 1 : 0,
        style.headCover || 0,
        style.hasShades ? 1 : 0
      )
    },
    uCuffPeek: { value: style.cuffPeek ? 1.0 : 0.0 }
  };
}

function applyHumanBodyShader(mat, style) {
  const S = getShared();
  mat.map = S.clothWeaveTex;
  mat.metalnessMap = null;
  mat.roughnessMap = null;
  mat.aoMap = null;
  mat.emissiveMap = null;
  mat.emissive.setHex(0x000000);
  mat.emissiveIntensity = 0;
  mat.color.setHex(0xffffff);
  mat.roughness = 0.78;
  mat.metalness = 0.04;
  if (mat.normalMap && mat.normalScale) {
    mat.normalScale.set(0.16, 0.16);
  }

  const uniforms = makeStyleUniforms(style);
  mat.customProgramCacheKey = () => 'lmv_human_body_v2';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aBindPos;
attribute vec4 aPartWeights;
varying vec4 vBindPos;
varying vec4 vPartWeights;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBindPos = aBindPos;
vPartWeights = aPartWeights;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vBindPos;
varying vec4 vPartWeights;
uniform vec3 uSkinColor;
uniform vec3 uHairColor;
uniform vec3 uTopColor;
uniform vec3 uSleeveColor;
uniform vec3 uInnerColor;
uniform vec3 uAccentColor;
uniform vec3 uPantsColor;
uniform vec3 uShoeColor;
uniform vec3 uBeltColor;
uniform vec4 uStyleA;
uniform vec4 uStyleB;
uniform float uCuffPeek;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float bx = vBindPos.x;
float absX = abs(bx);
float h = vBindPos.y;
float fz = vBindPos.z;
float wHand = vBindPos.w;
float wShoe = vPartWeights.x;
float wPants = vPartWeights.y;
float wForeArm = vPartWeights.z;
float wHead = vPartWeights.w;

float weave = 0.968 + 0.032 * sin(bx * 240.0 + h * 190.0) * cos(h * 480.0 - fz * 200.0);

// 1. Upper Body: Jacket / Suit Blazer / Shirt / Hoodie / Uniform
float sleeveMix = clamp(wForeArm + smoothstep(0.19, 0.24, absX), 0.0, 1.0);
vec3 topCol = mix(uTopColor, uSleeveColor, sleeveMix) * weave;
float topRough = 0.76;
float topMetal = 0.04;

// Pattern variations on torso
if (uStyleA.y > 1.5 && uStyleA.y < 2.5) {
  // Horizontal sporty/skate stripes
  float st = step(0.52, fract(h * 32.0));
  if (h > 0.54 && h < 0.79 && absX < 0.22) {
    topCol = mix(topCol, uAccentColor * weave, st * 0.85);
  }
} else if (uStyleA.y > 2.5 && uStyleA.y < 3.5) {
  // Venice Beach Hawaiian tropical floral motif
  float p1 = sin(bx * 46.0 + sin(h * 58.0) * 1.5) * cos(h * 64.0 + fz * 38.0);
  float p2 = cos(bx * 74.0 - h * 82.0) * sin(fz * 52.0 + h * 44.0);
  topCol = mix(topCol, uInnerColor * weave, smoothstep(0.28, 0.62, p1) * 0.72);
  topCol = mix(topCol, uAccentColor * weave, smoothstep(0.36, 0.70, p2) * 0.65);
} else if (uStyleA.y > 3.5 && uStyleA.y < 4.5) {
  // West Coast flannel plaid check
  float gx = smoothstep(0.35, 0.65, abs(sin(bx * 68.0)));
  float gy = smoothstep(0.35, 0.65, abs(sin(h * 112.0)));
  topCol = mix(topCol * 0.72, uAccentColor * weave, gx * gy * 0.55);
} else if (uStyleA.y > 4.5 && uStyleA.y < 5.5) {
  // LSPD patrol uniform details & left-chest gold shield highlight
  topRough = 0.66;
  if (fz > 0.025 && h > 0.715 && h < 0.735 && absX > 0.04 && absX < 0.115) {
    topCol *= 0.78;
  }
  if (fz > 0.03 && bx < -0.052 && bx > -0.098 && h > 0.742 && h < 0.778) {
    topCol = uAccentColor;
    topRough = 0.22;
    topMetal = 0.90;
  }
} else if (uStyleA.y > 5.5 && uStyleA.y < 6.5) {
  // NOOSE SWAT matte armored BDU
  topRough = 0.58;
  topMetal = 0.14;
} else if (uStyleA.y > 6.5) {
  // Streetwear hoodie kangaroo pocket & drawstrings
  topRough = 0.84;
  if (fz > 0.025 && h > 0.525 && h < 0.615 && absX < 0.105) {
    topCol *= 0.90;
  }
  if (fz > 0.035 && h > 0.72 && h < 0.815 && abs(absX - 0.028) < 0.0045) {
    topCol = vec3(0.92, 0.93, 0.95);
  }
}

// Open-front Suit Blazer V-zone + Lapels + Crisp Dress Shirt + Silk Tie
if (uStyleA.x > 0.5 && uStyleA.x < 1.5) {
  topRough = 0.60;
  topMetal = 0.06;
  float vWidth = clamp((h - 0.595) * 0.34, 0.0, 0.076);
  if (fz > 0.020 && h > 0.595 && h < 0.835) {
    if (absX >= vWidth && absX < vWidth + 0.024) {
      // Tailored satin lapel edge
      topCol *= 0.72;
      topRough = 0.42;
    } else if (absX < vWidth) {
      // Crisp inner dress shirt
      topCol = uInnerColor * weave;
      topRough = 0.72;
      topMetal = 0.02;
      // Silk heist necktie down center
      if (uStyleA.y > 0.5 && uStyleA.y < 1.5) {
        float tieHalfW = mix(0.019, 0.011, clamp((0.81 - h) * 4.5, 0.0, 1.0));
        if (absX < tieHalfW && h > 0.605 && h < 0.822) {
          topCol = uAccentColor * (0.94 + 0.06 * sin(h * 340.0));
          topRough = 0.34;
          topMetal = 0.12;
        }
      }
    }
  }
} else if (uStyleA.x >= 1.5) {
  // Open Bomber / Leather / Flannel Jacket over Inner Tee
  if (uStyleA.y < 0.5 && uTopColor.r < 0.12 && uTopColor.b < 0.15) {
    topRough = 0.38;
    topMetal = 0.14;
  }
  if (fz > 0.020 && h > 0.505 && h < 0.825) {
    if (abs(absX - 0.056) < 0.005) {
      topCol = vec3(0.68, 0.70, 0.74);
      topRough = 0.28;
      topMetal = 0.75;
    } else if (absX < 0.056) {
      topCol = uInnerColor * weave;
      topRough = 0.78;
      topMetal = 0.02;
    }
  }
}

// Natural open collar throat V for non-helmeted humans
if (uStyleB.z < 1.5 && fz > 0.020 && h > 0.812 && h < 0.855 && absX < 0.044) {
  float neckV = smoothstep(0.812, 0.832, h) * (1.0 - smoothstep(0.026, 0.044, absX));
  topCol = mix(topCol, uSkinColor, neckV);
  topRough = mix(topRough, 0.55, neckV);
}

// Tailored white dress-shirt cuff peek at wrist
if (uCuffPeek > 0.5 && wForeArm > 0.20 && wHand > 0.06 && wHand < 0.52) {
  topCol = uInnerColor;
  topRough = 0.70;
}

vec3 finalCol = topCol;
float lmvZoneRough = topRough;
float lmvZoneMetal = topMetal;

// 2. Short-sleeve bare forearm skin
if (uStyleA.z > 0.5 && wForeArm > 0.01) {
  float armSkin = smoothstep(0.15, 0.55, wForeArm + wHand);
  finalCol = mix(finalCol, uSkinColor, armSkin);
  lmvZoneRough = mix(lmvZoneRough, 0.55, armSkin);
  lmvZoneMetal = mix(lmvZoneMetal, 0.02, armSkin);
}

// 3. Hands (human skin or tactical SWAT gloves)
if (wHand > 0.01) {
  vec3 handCol = uStyleB.y > 0.5 ? vec3(0.045, 0.050, 0.060) : uSkinColor;
  float handRough = uStyleB.y > 0.5 ? 0.62 : 0.55;
  float hm = smoothstep(0.18, 0.58, wHand);
  finalCol = mix(finalCol, handCol, hm);
  lmvZoneRough = mix(lmvZoneRough, handRough, hm);
  lmvZoneMetal = mix(lmvZoneMetal, 0.02, hm);
}

// 4. Trousers / Jeans / Chinos / Shorts + Leather Belt
if (wPants > 0.01) {
  float denimTex = 0.955 + 0.045 * sin(bx * 300.0) * cos(h * 450.0);
  vec3 pCol = uPantsColor * denimTex;
  float pRough = 0.80;
  float pMetal = 0.03;

  // Shorts expose bare calves below knee
  if (uStyleA.w > 0.5) {
    float bareLeg = 1.0 - smoothstep(0.255, 0.285, h);
    pCol = mix(pCol, uSkinColor, bareLeg);
    pRough = mix(pRough, 0.55, bareLeg);
  }
  // SWAT tactical molded knee pads
  if (uStyleA.y > 5.5 && uStyleA.y < 6.5 && fz > 0.015 && h > 0.235 && h < 0.305) {
    pCol = vec3(0.04, 0.045, 0.055);
    pRough = 0.40;
    pMetal = 0.24;
  }

  finalCol = mix(finalCol, pCol, wPants);
  lmvZoneRough = mix(lmvZoneRough, pRough, wPants);
  lmvZoneMetal = mix(lmvZoneMetal, pMetal, wPants);
}

// Waist leather belt & metallic center buckle (never affects arms/hands)
float armBlock = clamp(1.0 - (wForeArm + wHand) * 2.0, 0.0, 1.0);
if (h > 0.480 && h < 0.514 && absX < 0.21 && armBlock > 0.5) {
  float beltMask = smoothstep(0.480, 0.486, h) * (1.0 - smoothstep(0.508, 0.514, h)) * armBlock;
  vec3 bCol = uBeltColor;
  float bRough = 0.36;
  float bMetal = 0.16;
  if (fz > 0.03 && absX < 0.024 && h > 0.484 && h < 0.510) {
    bCol = vec3(0.76, 0.72, 0.58);
    bRough = 0.20;
    bMetal = 0.88;
  }
  finalCol = mix(finalCol, bCol, beltMask);
  lmvZoneRough = mix(lmvZoneRough, bRough, beltMask);
  lmvZoneMetal = mix(lmvZoneMetal, bMetal, beltMask);
}

// 5. Footwear: Sneakers / Polished Dress Oxfords / Tactical Boots
if (wShoe > 0.01) {
  vec3 sCol = uShoeColor;
  float sRough = uStyleB.x > 0.5 ? 0.56 : 0.25;
  float sMetal = uStyleB.x > 0.5 ? 0.04 : 0.16;
  if (uStyleB.x > 0.5) {
    if (h > 0.032 && h < 0.058 && absX > 0.042 && fz < 0.045) {
      sCol = uAccentColor;
    }
    if (h < 0.026) {
      sCol = vec3(0.92, 0.93, 0.95);
      sRough = 0.66;
      sMetal = 0.02;
    }
    if (h < 0.008) {
      sCol = vec3(0.10, 0.11, 0.13);
    }
  } else if (h < 0.018) {
    sCol *= 0.55;
    sRough = 0.52;
  }
  finalCol = mix(finalCol, sCol, wShoe);
  lmvZoneRough = mix(lmvZoneRough, sRough, wShoe);
  lmvZoneMetal = mix(lmvZoneMetal, sMetal, wShoe);
}

// 6. Head, Neck & Hairline
if (wHead > 0.01) {
  vec3 hdCol = uSkinColor;
  float hdRough = 0.54;
  float hdMetal = 0.02;
  if (uStyleB.z > 1.5) {
    // SWAT tactical balaclava & helmet shell
    hdCol = vec3(0.045, 0.050, 0.062);
    hdRough = 0.56;
    hdMetal = 0.16;
  } else {
    float backDrop = 1.0 - smoothstep(-0.04, 0.02, fz);
    float sideBurn = smoothstep(0.046, 0.082, absX);
    float hairLine = 0.936 - 0.056 * backDrop - 0.024 * sideBurn;
    float hairMask = smoothstep(hairLine - 0.008, hairLine + 0.008, h);
    vec3 hairTone = uHairColor * (0.92 + 0.08 * sin(bx * 180.0 + h * 240.0));
    hdCol = mix(uSkinColor, hairTone, hairMask);
    hdRough = mix(0.54, 0.76, hairMask);
  }
  finalCol = mix(finalCol, hdCol, wHead);
  lmvZoneRough = mix(lmvZoneRough, hdRough, wHead);
  lmvZoneMetal = mix(lmvZoneMetal, hdMetal, wHead);
}

diffuseColor.rgb *= finalCol;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = lmvZoneRough;`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = lmvZoneMetal;`
      );
  };
}

function applyHumanVisorShader(mat, style) {
  mat.map = null;
  mat.metalnessMap = null;
  mat.roughnessMap = null;
  mat.aoMap = null;
  mat.emissiveMap = null;
  mat.emissive.setHex(0x000000);
  mat.emissiveIntensity = 0;
  mat.color.setHex(0xffffff);
  mat.roughness = 0.54;
  mat.metalness = 0.03;
  if (mat.normalMap && mat.normalScale) {
    mat.normalScale.set(0.06, 0.06);
  }

  const uniforms = makeStyleUniforms(style);
  mat.customProgramCacheKey = () => 'lmv_human_visor_v2';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aBindPos;
varying vec4 vBindPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBindPos = aBindPos;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vBindPos;
uniform vec3 uSkinColor;
uniform vec3 uHairColor;
uniform vec4 uStyleB;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float bx = vBindPos.x;
float absX = abs(bx);
float h = vBindPos.y;

vec3 faceCol = uSkinColor;
float lmvVisorRough = 0.54;
float lmvVisorMetal = 0.02;

if (uStyleB.z > 1.5) {
  // SWAT tactical mask + dark cyan-tinted ballistic goggles
  faceCol = vec3(0.04, 0.045, 0.055);
  lmvVisorRough = 0.62;
  if (h > 0.896 && h < 0.932 && absX < 0.068) {
    faceCol = vec3(0.025, 0.10, 0.17);
    lmvVisorRough = 0.10;
    lmvVisorMetal = 0.90;
  }
} else {
  // Subtle natural human cheek/nose warmth & lip tone
  if (h > 0.888 && h < 0.912 && absX < 0.052) {
    faceCol *= vec3(1.03, 0.96, 0.94);
  }
  if (h > 0.873 && h < 0.883 && absX < 0.020) {
    faceCol *= vec3(0.85, 0.66, 0.64);
    lmvVisorRough = 0.44;
  }

  // Eyebrows
  if (h > 0.921 && h < 0.928 && absX > 0.013 && absX < 0.048) {
    faceCol = uHairColor * 0.85;
    lmvVisorRough = 0.75;
  }

  // Sunglasses lens backing OR expressive human eyes
  if (uStyleB.w > 0.5) {
    if (h > 0.899 && h < 0.922 && absX > 0.006 && absX < 0.056) {
      faceCol = vec3(0.02, 0.025, 0.04);
      lmvVisorRough = 0.08;
      lmvVisorMetal = 0.90;
    }
  } else if (h > 0.907 && h < 0.917 && absX > 0.016 && absX < 0.043) {
    faceCol = vec3(0.93, 0.92, 0.91);
    lmvVisorRough = 0.22;
    float eyeDist = length(vec2((absX - 0.029) * 1.15, (h - 0.9122) * 2.2));
    if (eyeDist < 0.0105) {
      faceCol = eyeDist < 0.0055 ? vec3(0.02, 0.02, 0.025) : vec3(0.14, 0.09, 0.05);
      lmvVisorRough = 0.14;
    }
  }

  // Forehead hairline & sideburns seamless blend
  float sideHair = smoothstep(0.054, 0.072, absX) * smoothstep(0.898, 0.912, h);
  float topHair = smoothstep(0.932, 0.942, h + 0.005 * cos(bx * 32.0));
  float hMix = clamp(max(sideHair, topHair), 0.0, 1.0);
  faceCol = mix(faceCol, uHairColor, hMix);
  lmvVisorRough = mix(lmvVisorRough, 0.76, hMix);
}

diffuseColor.rgb *= faceCol;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = lmvVisorRough;`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = lmvVisorMetal;`
      );
  };
}

// ----------------------------------------------------------------------------
// Mixamo Bone Post-Pose & 1:1 Meter-Space Bone Prop Mount Helpers
// ----------------------------------------------------------------------------
const _boneChain = [];

function getBodySpaceQuatToNode(node, bodyPivot, outQuat) {
  outQuat.identity();
  _boneChain.length = 0;
  let cur = node;
  while (cur && cur !== bodyPivot) {
    _boneChain.push(cur);
    cur = cur.parent;
  }
  for (let i = _boneChain.length - 1; i >= 0; i--) {
    outQuat.multiply(_boneChain[i].quaternion);
  }
  return outQuat;
}

function orientBoneInBodySpace(bone, bodyPivot, dx, dy, dz) {
  if (!bone || !bone.parent) return;
  _v1.set(dx, dy, dz).normalize();
  getBodySpaceQuatToNode(bone.parent, bodyPivot, _qParent);
  _qTmp.copy(_qParent).invert();
  _v1.applyQuaternion(_qTmp).normalize();
  bone.quaternion.setFromUnitVectors(_upAxis, _v1);
}

function rotateBoneDeltaInBodySpace(bone, bodyPivot, axisVec, angleRad) {
  if (!bone || !bone.parent || Math.abs(angleRad) < 1e-4) return;
  getBodySpaceQuatToNode(bone.parent, bodyPivot, _qParent);
  _qTmp.copy(_qParent).invert();
  _v1.copy(axisVec).applyQuaternion(_qTmp).normalize();
  _qDesired.setFromAxisAngle(_v1, angleRad);
  bone.quaternion.premultiply(_qDesired);
}

// Creates a child Group on `bone` whose rest-pose transform is 1.0-meter upright
// (+X right, +Y up, -Z forward) centered at (tx, ty, tz) in model space!
function createBoneAlignedMount(bone, tx, ty, tz) {
  const mount = new THREE.Group();
  _mat4Tmp.makeTranslation(tx, ty, tz);
  _mat4Tmp2.copy(bone.matrixWorld).invert().multiply(_mat4Tmp);
  _mat4Tmp2.decompose(mount.position, mount.quaternion, mount.scale);
  bone.add(mount);
  return mount;
}

function attachRoleBoneProps(headMount, spineMount, meta, style, S) {
  const hRx = meta ? meta.headRadius.x : 0.095;
  const hRy = meta ? meta.headRadius.y : 0.115;
  const hRz = meta ? meta.headRadius.z : 0.105;
  const faceRelZ = meta ? (meta.headFrontZ - meta.headCenter.z) : -0.105;
  const crownRelY = meta ? (meta.headTopY - meta.headCenter.y) : 0.11;

  const chestFrontRelZ = meta ? (meta.chestFrontZ - meta.chestCenter.z) : -0.14;
  const chestBackRelZ = meta ? (meta.chestBackZ - meta.chestCenter.z) : 0.13;
  const chestHalfW = meta ? meta.chestHalfW : 0.17;

  // 1. Headwear, Sculpted Hair & Eyewear on mixamorigHead
  if (headMount) {
    if (style.role === 'swat') {
      // Matte black ballistic ACH helmet + tactical brow goggles
      const helm = new THREE.Mesh(S.helmetGeo, S.swatArmorMat);
      helm.scale.set(hRx * 1.18, hRy * 1.12, hRz * 1.18);
      helm.position.set(0, 0.012, 0.005);
      helm.castShadow = true;
      const goggleFrame = new THREE.Mesh(S.goggleVisorGeo, S.gunPolymer);
      goggleFrame.position.set(0, 0.008, faceRelZ - 0.004);
      const goggleLens = new THREE.Mesh(S.shadesGeo, S.swatGoggleMat);
      goggleLens.scale.set(1.02, 1.05, 1.1);
      goggleLens.position.set(0, 0.008, faceRelZ - 0.016);
      headMount.add(helm, goggleFrame, goggleLens);
    } else if (style.role === 'cop' || style.role === 'lspd' || style.role === 'police' || style.role === 'guard' || style.role === 'security') {
      // Authentic LSPD / Security peaked officer cap + gold hat shield + patrol shades
      const crown = new THREE.Mesh(S.capCrownGeo, S.lspdCapMat);
      crown.position.set(0, crownRelY - 0.022, 0.004);
      const peak = new THREE.Mesh(S.capPeakTopGeo, S.lspdCapMat);
      peak.position.set(0, crownRelY + 0.018, -0.008);
      peak.rotation.x = 0.14;
      const brim = new THREE.Mesh(S.capBrimGeo, S.shadesMat);
      brim.position.set(0, crownRelY - 0.042, faceRelZ - 0.026);
      brim.rotation.x = 0.12;
      const capBadge = new THREE.Mesh(S.badgeGeo, S.badgeGoldMat);
      capBadge.scale.setScalar(0.55);
      capBadge.position.set(0, crownRelY + 0.006, faceRelZ + 0.012);
      headMount.add(crown, peak, brim, capBadge);

      if (style.hasShades) {
        const shades = new THREE.Mesh(S.shadesGeo, S.shadesMat);
        shades.position.set(0, 0.008, faceRelZ - 0.008);
        headMount.add(shades);
      }
    } else {
      // Player & Civilians: Hair styles, Baseball Caps, Beanies & Aviator Sunglasses
      if (style.hatKind === 1) {
        // Fitted LA Baseball Cap (forward or backward)
        const capMat = new THREE.MeshStandardMaterial({ color: style.hatCol, roughness: 0.68, metalness: 0.05 });
        const dome = new THREE.Mesh(S.hairCapGeo, capMat);
        dome.scale.set(hRx * 1.10, hRy * 0.96, hRz * 1.10);
        dome.position.set(0, 0.016, 0);
        const brim = new THREE.Mesh(S.capBrimGeo, capMat);
        if (style.capBackward) {
          brim.position.set(0, 0.022, -faceRelZ + 0.026);
          brim.rotation.x = -0.10;
        } else {
          brim.position.set(0, 0.024, faceRelZ - 0.028);
          brim.rotation.x = 0.08;
        }
        headMount.add(dome, brim);
      } else if (style.hatKind === 3) {
        // Streetwear Knit Beanie
        const beanieMat = new THREE.MeshStandardMaterial({ color: style.hatCol, roughness: 0.88, metalness: 0.02 });
        const dome = new THREE.Mesh(S.hairCapGeo, beanieMat);
        dome.scale.set(hRx * 1.12, hRy * 1.05, hRz * 1.12);
        dome.position.set(0, 0.022, 0.006);
        const cuff = new THREE.Mesh(S.beanieCuffGeo, beanieMat);
        cuff.position.set(0, crownRelY - 0.048, 0.004);
        headMount.add(dome, cuff);
      } else {
        // Sculpted 3D Hair Volume (3 natural silhouettes)
        const hairMat = new THREE.MeshStandardMaterial({ color: style.hairCol, roughness: 0.74, metalness: 0.05 });
        const cap = new THREE.Mesh(S.hairCapGeo, hairMat);
        cap.scale.set(hRx * 1.07, hRy * 1.02, hRz * 1.08);
        cap.position.set(0, 0.010, 0.006);
        headMount.add(cap);

        if (style.role === 'player' || style.hairStyle === 0) {
          // Executive swept-back wave (Michael heist leader style)
          const wave = new THREE.Mesh(S.hairWaveGeo, hairMat);
          wave.position.set(0.006, crownRelY - 0.012, faceRelZ * 0.52);
          wave.rotation.set(-0.18, 0, -0.08);
          headMount.add(wave);
        } else if (style.hairStyle === 2) {
          // Fuller shoulder/nape hair volume
          const backVol = new THREE.Mesh(S.hairBackGeo, hairMat);
          backVol.position.set(0, -0.025, -faceRelZ * 0.75);
          headMount.add(backVol);
        }
      }

      if (style.hasShades) {
        if (style.role === 'player' || style.aviators) {
          // Sleek Gold/Silver-Rimmed Teardrop Aviator Sunglasses
          const frameMat = style.role === 'player' ? S.badgeGoldMat : S.silverFrameMat;
          const lensL = new THREE.Mesh(S.aviatorLensGeo, S.shadesMat);
          lensL.scale.set(1.22, 1.0, 1.0);
          lensL.position.set(-0.033, 0.008, faceRelZ - 0.008);
          const lensR = new THREE.Mesh(S.aviatorLensGeo, S.shadesMat);
          lensR.scale.set(1.22, 1.0, 1.0);
          lensR.position.set(0.033, 0.008, faceRelZ - 0.008);
          const bridge = new THREE.Mesh(S.shadesBridgeGeo, frameMat);
          bridge.position.set(0, 0.024, faceRelZ - 0.009);
          const templeL = new THREE.Mesh(S.shadesTempleGeo, frameMat);
          templeL.position.set(-0.068, 0.018, faceRelZ + 0.045);
          const templeR = new THREE.Mesh(S.shadesTempleGeo, frameMat);
          templeR.position.set(0.068, 0.018, faceRelZ + 0.045);
          headMount.add(lensL, lensR, bridge, templeL, templeR);
        } else {
          // Classic LA Wayfarer Sunglasses
          const shades = new THREE.Mesh(S.shadesGeo, S.shadesMat);
          shades.position.set(0, 0.008, faceRelZ - 0.008);
          headMount.add(shades);
        }
      }
    }
  }

  // 2. Torso Gear: Heist Duffel Bag, LSPD Gold Badge, SWAT Plate Carrier, Clerk Apron on mixamorigSpine2
  if (spineMount) {
    if (style.role === 'player') {
      // Iconic GTA V Black Leather Heist Duffel Bag with Gold Zippers & Cross-Body Strap!
      const duffel = new THREE.Group();
      duffel.position.set(0, 0.015, chestBackRelZ + 0.098);
      duffel.rotation.set(0.08, 0, 0.24);

      const bagBody = new THREE.Mesh(S.duffelBodyGeo, S.heistLeatherMat);
      bagBody.castShadow = true;
      const ringL = new THREE.Mesh(S.duffelRingGeo, S.heistStrapMat);
      ringL.position.x = -0.105;
      const ringR = new THREE.Mesh(S.duffelRingGeo, S.heistStrapMat);
      ringR.position.x = 0.105;
      const goldZip = new THREE.Mesh(S.duffelZipGeo, S.badgeGoldMat);
      goldZip.position.set(0, 0.088, 0.048);
      const zipPull1 = new THREE.Mesh(S.badgeGeo, S.badgeGoldMat);
      zipPull1.scale.set(0.32, 0.36, 0.6);
      zipPull1.position.set(-0.03, 0.094, 0.056);
      const cashPeek = new THREE.Mesh(S.duffelCashPeekGeo, S.cashBagMat);
      cashPeek.position.set(0.035, 0.086, 0.042);

      duffel.add(bagBody, ringL, ringR, goldZip, zipPull1, cashPeek);
      spineMount.add(duffel);

      // Diagonal cross-chest leather heist strap + gold shoulder buckle
      const frontStrap = new THREE.Mesh(S.duffelStrapGeo, S.heistStrapMat);
      frontStrap.position.set(0.01, 0.01, chestFrontRelZ - 0.007);
      frontStrap.rotation.z = 0.56;
      const strapBuckle = new THREE.Mesh(S.badgeGeo, S.badgeGoldMat);
      strapBuckle.scale.set(0.72, 0.42, 0.75);
      strapBuckle.position.set(0.055, 0.085, chestFrontRelZ - 0.012);
      strapBuckle.rotation.z = 0.56;
      spineMount.add(frontStrap, strapBuckle);
    } else if (style.role === 'cop' || style.role === 'lspd' || style.role === 'police' || style.role === 'guard' || style.role === 'security') {
      // Sculpted Gold LSPD / Security Shield Badge on left chest
      const badge = new THREE.Mesh(S.badgeGeo, S.badgeGoldMat);
      badge.position.set(-chestHalfW * 0.46, 0.055, chestFrontRelZ - 0.008);
      spineMount.add(badge);
    } else if (style.role === 'swat') {
      // Modular Heavy Tactical Plate Carrier Vest + Magazine Pouches + SWAT Patches
      const vest = new THREE.Mesh(S.chestVestGeo, S.swatArmorMat);
      vest.position.set(0, -0.01, (chestFrontRelZ + chestBackRelZ) * 0.5);
      vest.castShadow = true;
      spineMount.add(vest);

      const frontPatch = new THREE.Mesh(S.swatPatchGeo, S.swatPatchMat);
      frontPatch.position.set(0, 0.075, chestFrontRelZ - 0.022);
      frontPatch.rotation.y = Math.PI;
      const backPatch = new THREE.Mesh(S.swatPatchGeo, S.swatPatchMat);
      backPatch.position.set(0, 0.065, chestBackRelZ + 0.022);
      spineMount.add(frontPatch, backPatch);

      for (let p = -1; p <= 1; p++) {
        const pouch = new THREE.Mesh(S.swatPouchGeo, S.gunPolymer);
        pouch.position.set(p * 0.078, -0.085, chestFrontRelZ - 0.026);
        spineMount.add(pouch);
      }
    } else if (style.role === 'clerk') {
      const apronMat = new THREE.MeshStandardMaterial({ color: style.shirtCol, roughness: 0.72, metalness: 0.04 });
      const apron = new THREE.Mesh(S.apronGeo, apronMat);
      apron.position.set(0, -0.14, -0.012);
      spineMount.add(apron);
    }
  }
}

// ----------------------------------------------------------------------------
// Role Outfit Colors & Los Santos Wardrobe Resolver
// ----------------------------------------------------------------------------
function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function resolveRoleStyle(opts) {
  const role = (opts.role || 'civ').toLowerCase();
  const skinCol = opts.skinCol ?? pickRandom(SKIN_PALETTE);
  const hairCol = opts.hairCol ?? pickRandom(HAIR_PALETTE);

  if (role === 'player') {
    // Michael / Heist Crew Leader: Tailored dark charcoal-navy blazer (#181c26),
    // crisp white dress shirt, crimson silk tie, dark slacks & polished black Oxfords
    return {
      role: 'player',
      skinCol: opts.skinCol ?? 0xeab896,
      hairCol: 0x1b1613,
      shirtCol: opts.shirtCol ?? 0x181c26,
      sleeveCol: opts.shirtCol ?? 0x181c26,
      innerCol: 0xf8fafc,
      accentCol: 0xdc2626,
      pantsCol: opts.pantsCol ?? 0x121620,
      shoeCol: 0x0d0f14,
      beltCol: 0x0c0e12,
      openFront: 1,
      topPattern: 1,
      shortSleeve: false,
      wearsShorts: false,
      sneakerSole: false,
      wearsGloves: false,
      headCover: 0,
      hasShades: true,
      aviators: true,
      cuffPeek: true,
      hatKind: 0,
      hatCol: 0x181c26,
      hairStyle: 0
    };
  }

  if (role === 'cop' || role === 'lspd' || role === 'police') {
    return {
      role: 'cop',
      skinCol,
      hairCol,
      shirtCol: opts.shirtCol ?? 0x101c38,
      sleeveCol: opts.shirtCol ?? 0x101c38,
      innerCol: 0x0f172a,
      accentCol: 0xfacc15,
      pantsCol: opts.pantsCol ?? 0x0f172a,
      shoeCol: 0x0c0e12,
      beltCol: 0x090b0f,
      openFront: 0,
      topPattern: 5,
      shortSleeve: Math.random() < 0.55,
      wearsShorts: false,
      sneakerSole: false,
      wearsGloves: false,
      headCover: 1,
      hasShades: Math.random() < 0.72,
      aviators: true,
      cuffPeek: false,
      hatKind: 2,
      hatCol: 0x0f172a,
      hairStyle: 1
    };
  }

  if (role === 'swat') {
    return {
      role: 'swat',
      skinCol,
      hairCol: 0x111318,
      shirtCol: opts.shirtCol ?? 0x1e242e,
      sleeveCol: opts.shirtCol ?? 0x1e242e,
      innerCol: 0x111318,
      accentCol: 0x94a3b8,
      pantsCol: opts.pantsCol ?? 0x141820,
      shoeCol: 0x0b0d11,
      beltCol: 0x090b0f,
      openFront: 0,
      topPattern: 6,
      shortSleeve: false,
      wearsShorts: false,
      sneakerSole: false,
      wearsGloves: true,
      headCover: 2,
      hasShades: true,
      aviators: false,
      cuffPeek: false,
      hatKind: 4,
      hatCol: 0x141820,
      hairStyle: 1
    };
  }

  if (role === 'guard' || role === 'security') {
    return {
      role: 'guard',
      skinCol,
      hairCol,
      shirtCol: opts.shirtCol ?? 0x164e63,
      sleeveCol: opts.shirtCol ?? 0x164e63,
      innerCol: 0xf1f5f9,
      accentCol: 0xfacc15,
      pantsCol: opts.pantsCol ?? 0x0f172a,
      shoeCol: 0x0e1015,
      beltCol: 0x090b0f,
      openFront: 0,
      topPattern: 5,
      shortSleeve: false,
      wearsShorts: false,
      sneakerSole: false,
      wearsGloves: false,
      headCover: 1,
      hasShades: true,
      aviators: true,
      cuffPeek: false,
      hatKind: 2,
      hatCol: 0x0f172a,
      hairStyle: 1
    };
  }

  if (role === 'clerk') {
    return {
      role: 'clerk',
      skinCol,
      hairCol,
      shirtCol: opts.shirtCol ?? 0x16a34a,
      sleeveCol: 0xf8fafc,
      innerCol: 0xf8fafc,
      accentCol: 0xfbbf24,
      pantsCol: opts.pantsCol ?? 0x1e293b,
      shoeCol: 0xf8fafc,
      beltCol: 0x18181b,
      openFront: 0,
      topPattern: 0,
      shortSleeve: true,
      wearsShorts: false,
      sneakerSole: true,
      wearsGloves: false,
      headCover: 0,
      hasShades: false,
      aviators: false,
      cuffPeek: false,
      hatKind: 0,
      hatCol: 0x16a34a,
      hairStyle: 1
    };
  }

  // Diverse Los Santos Pedestrian Archetypes (12 California Outfits)
  const arch = PED_OUTFIT_ARCHETYPES[Math.floor(Math.random() * PED_OUTFIT_ARCHETYPES.length)];
  const topIdx = Math.floor(Math.random() * arch.tops.length);
  const chosenTop = opts.shirtCol ?? arch.tops[topIdx];
  const chosenPants = opts.pantsCol ?? (arch.matchSuit ? arch.pants[topIdx % arch.pants.length] : pickRandom(arch.pants));
  const wearsHat = Math.random() < (arch.hatChance || 0);
  const hatKind = wearsHat ? (arch.hatKind || 1) : 0;

  return {
    role: 'civ',
    skinCol,
    hairCol,
    shirtCol: chosenTop,
    sleeveCol: arch.sleeveCol ?? chosenTop,
    innerCol: pickRandom(arch.inners),
    accentCol: pickRandom(arch.accents),
    pantsCol: chosenPants,
    shoeCol: pickRandom(arch.shoes),
    beltCol: 0x18181b,
    openFront: arch.openFront || 0,
    topPattern: arch.topPattern || 0,
    shortSleeve: !!arch.shortSleeve,
    wearsShorts: arch.shorts ? Math.random() < arch.shorts : false,
    sneakerSole: !!arch.sneakerSole,
    wearsGloves: false,
    headCover: wearsHat ? 1 : 0,
    hasShades: Math.random() < (arch.shadesChance || 0.3),
    aviators: Math.random() < 0.45,
    cuffPeek: arch.openFront === 1,
    hatKind,
    hatCol: Math.random() < 0.5 ? chosenTop : pickRandom(arch.accents),
    capBackward: Math.random() < 0.28,
    hairStyle: Math.floor(Math.random() * 3)
  };
}

// ============================================================================
// 1. CHARACTER RIG BUILDER (Soldier.glb SkinnedMesh + Articulated Fallback)
// ============================================================================
export function createCharacterRig(ctx, optsOrRole = {}, shirtColArg, skinColArg = 0xf1d2b6, hasGunArg = false) {
  const opts = typeof optsOrRole === 'string'
    ? {
        role: optsOrRole,
        shirtCol: shirtColArg,
        skinCol: skinColArg,
        hasGun: !!hasGunArg,
        weaponIdx: 0
      }
    : (optsOrRole || {});

  const S = getShared();
  const style = resolveRoleStyle(opts);
  const hasGunInit = !!opts.hasGun;
  const initWepIdx = THREE.MathUtils.clamp(opts.weaponIdx ?? 0, 0, WEAPONS.length - 1);

  const root = new THREE.Group();
  root.name = `char_${style.role}`;

  // Grounded soft contact shadow decal
  const shadowDecal = new THREE.Mesh(S.shadowGeo, S.shadowMat);
  shadowDecal.rotation.x = -Math.PI / 2;
  shadowDecal.position.y = 0.016;
  shadowDecal.renderOrder = 1;
  root.add(shadowDecal);

  // bodyPivot handles ragdoll pitch/roll/bounce & procedural lean
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Weapon assembly (attached to mixamorigRightHand on Soldier.glb, or bodyPivot on fallback)
  const weaponHolder = new THREE.Group();
  weaponHolder.position.set(0.18, 1.33, -0.36);
  weaponHolder.visible = hasGunInit;

  const weaponVariants = buildWeaponVariants();
  for (let i = 0; i < weaponVariants.length; i++) {
    weaponVariants[i].visible = i === initWepIdx;
    weaponHolder.add(weaponVariants[i]);
  }

  // Breech ejection port marker aligned with weapon receiver slide/bolt
  const breechTip = new THREE.Object3D();
  breechTip.position.set(0.024, 0.042, initWepIdx >= 2 ? -0.12 : -0.085);
  weaponHolder.add(breechTip);

  // Muzzle tip, dynamic 3-fin starlight muzzle flash burst & transient PointLight
  const muzzleTip = new THREE.Object3D();
  muzzleTip.position.set(0, initWepIdx === 4 ? 0.028 : 0.034, -(WEAPONS[initWepIdx]?.barrelLen || 0.45));
  weaponHolder.add(muzzleTip);

  const muzzleFlash = new THREE.Group();
  muzzleFlash.visible = false;
  // 3 intersecting starlight burst fins (0°, 60°, 120°) + forward plasma jet cone
  for (let f = 0; f < 3; f++) {
    const fin = new THREE.Mesh(S.flashFinGeo, S.muzzleFlashMat);
    fin.rotation.y = (f * Math.PI) / 3;
    fin.rotation.x = Math.PI / 2;
    fin.position.z = -0.10;
    muzzleFlash.add(fin);
  }
  const crossDisk = new THREE.Mesh(S.flashFinGeo, S.muzzleFlashMat);
  crossDisk.scale.setScalar(0.75);
  crossDisk.position.z = -0.03;
  const jetCone = new THREE.Mesh(S.flashSpikeGeo, S.muzzleCoreMat);
  jetCone.rotation.x = -Math.PI / 2;
  jetCone.position.z = -0.15;
  muzzleFlash.add(crossDisk, jetCone);
  muzzleTip.add(muzzleFlash);

  // Keep dynamic PointLight active on player only so spawning/despawning 40+ NPCs
  // never bloats WebGL NUM_POINT_LIGHTS or triggers PBR shader recompilation hitches.
  const muzzleLight = new THREE.PointLight(0xffb347, 0, 9.5, 2);
  muzzleLight.visible = style.role === 'player';
  muzzleTip.add(muzzleLight);

  const rigState = {
    anim: 'idle',
    speedRatio: 1,
    hasGun: hasGunInit,
    weaponIdx: initWepIdx,
    handsUp: 0,
    handsUpTarget: 0,
    aimPitch: 0,
    smoothedPitch: 0,
    aimActive: style.role !== 'player',
    aimBlend: style.role === 'player' ? 0.25 : 0.85,
    isAds: false,
    recoilKick: 0,
    hitFlinch: 0,
    handMounted: false,
    flashTimer: 0,
    procPhase: Math.random() * Math.PI * 2
  };

  let mixer = null;
  const actions = {};
  let activeAction = null;
  let activeActionName = 'idle';

  const soldierGltf = ctx?.assets?.soldierGltf;

  if (soldierGltf && soldierGltf.scene) {
    // ------------------------------------------------------------------------
    // Skinned Animated Soldier.glb Path (AAA Clothed GTA V Human Upgrade)
    // ------------------------------------------------------------------------
    const meta = prepareSoldierTemplate(soldierGltf);
    const model = cloneSkeleton(soldierGltf.scene);
    // Soldier.glb is ~1.832m tall natively and faces -Z (visor at -Z, RightArm at +X).
    // Scale 0.982 normalizes height to ~1.80m; when root.rotation.y = yaw, forward is (-sin(yaw), 0, -cos(yaw)).
    model.scale.setScalar(0.982);
    model.position.set(0, 0, 0);
    model.rotation.set(0, 0, 0);
    model.updateMatrixWorld(true);

    const bones = {
      rightShoulder: null,
      rightArm: null,
      rightForeArm: null,
      rightHand: null,
      leftShoulder: null,
      leftArm: null,
      leftForeArm: null,
      leftHand: null,
      spine1: null,
      spine2: null,
      neck: null,
      head: null
    };

    model.traverse((child) => {
      if (child.isSkinnedMesh || child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        child.frustumCulled = false;

        const upgradeMat = (srcMat) => {
          if (!srcMat) return srcMat;
          const m = srcMat.clone();
          const mName = (m.name || child.name || '').toLowerCase();
          if (mName.includes('visor')) {
            applyHumanVisorShader(m, style);
          } else {
            applyHumanBodyShader(m, style);
          }
          return m;
        };

        if (Array.isArray(child.material)) {
          child.material = child.material.map(upgradeMat);
        } else if (child.material) {
          child.material = upgradeMat(child.material);
        }
      }

      if (child.isBone || child.type === 'Bone') {
        const bn = child.name || '';
        if (/RightShoulder$/i.test(bn)) bones.rightShoulder = child;
        else if (/RightArm$/i.test(bn)) bones.rightArm = child;
        else if (/RightForeArm$/i.test(bn)) bones.rightForeArm = child;
        else if (/RightHand$/i.test(bn)) bones.rightHand = child;
        else if (/LeftShoulder$/i.test(bn)) bones.leftShoulder = child;
        else if (/LeftArm$/i.test(bn)) bones.leftArm = child;
        else if (/LeftForeArm$/i.test(bn)) bones.leftForeArm = child;
        else if (/LeftHand$/i.test(bn)) bones.leftHand = child;
        else if (/Spine1$/i.test(bn)) bones.spine1 = child;
        else if (/Spine2$/i.test(bn)) bones.spine2 = child;
        else if (/Neck$/i.test(bn)) bones.neck = child;
        else if (/Head$/i.test(bn)) bones.head = child;
      }
    });

    // Attach 1:1 meter-compensated prop mounts to mixamorigHead & mixamorigSpine2
    const headMount = bones.head && meta
      ? createBoneAlignedMount(bones.head, meta.headCenter.x, meta.headCenter.y, meta.headCenter.z)
      : null;
    const spineMount = bones.spine2 && meta
      ? createBoneAlignedMount(bones.spine2, meta.chestCenter.x, meta.chestCenter.y, meta.chestCenter.z)
      : null;

    attachRoleBoneProps(headMount, spineMount, meta, style, S);

    // Attach weapon assembly directly to mixamorigRightHand with exact 1/boneWorldScale compensation!
    let weaponScaleGroup = null;
    if (bones.rightHand) {
      bones.rightHand.getWorldScale(_v1);
      const handWorldScale = Math.max(1e-4, Math.abs(_v1.x));
      const invHandScale = 1.0 / handWorldScale;

      weaponScaleGroup = new THREE.Group();
      // 6.2cm distally along local +Y places grip squarely inside the closed palm
      weaponScaleGroup.position.set(0, 0.062 * invHandScale, 0);
      weaponScaleGroup.scale.setScalar(invHandScale);
      weaponHolder.position.set(0, -0.012, 0);
      weaponHolder.rotation.set(0, 0, 0);
      weaponScaleGroup.add(weaponHolder);
      bones.rightHand.add(weaponScaleGroup);
      rigState.handMounted = true;
    } else {
      bodyPivot.add(weaponHolder);
    }

    bodyPivot.add(model);

    mixer = new THREE.AnimationMixer(model);
    const clips = soldierGltf.animations || [];
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const cn = (clip.name || '').toLowerCase();
      if (cn.includes('idle')) actions.idle = mixer.clipAction(clip);
      else if (cn.includes('walk')) actions.walk = mixer.clipAction(clip);
      else if (cn.includes('run')) actions.run = mixer.clipAction(clip);
    }
    const anyAction = actions.idle || actions.walk || actions.run;
    if (!actions.idle && anyAction) actions.idle = anyAction;
    if (!actions.walk && anyAction) actions.walk = anyAction;
    if (!actions.run && anyAction) actions.run = actions.walk || anyAction;

    if (actions.idle) {
      actions.idle.play();
      activeAction = actions.idle;
      activeActionName = 'idle';
    }

    // Post-animation procedural IK/aiming & weapon orientation without twisting mesh
    const rawUpdate = mixer.update.bind(mixer);
    mixer.update = (dt) => {
      rawUpdate(dt);

      rigState.handsUp += (rigState.handsUpTarget - rigState.handsUp) * Math.min(1, dt * 11);
      rigState.smoothedPitch = THREE.MathUtils.lerp(
        rigState.smoothedPitch,
        rigState.aimPitch,
        Math.min(1, dt * 18)
      );
      if (rigState.recoilKick > 0) {
        rigState.recoilKick = Math.max(0, rigState.recoilKick - dt * 7.5);
      }
      if (rigState.hitFlinch > 0) {
        rigState.hitFlinch = Math.max(0, rigState.hitFlinch - dt * 6.5);
        rotateBoneDeltaInBodySpace(bones.spine2, bodyPivot, _rightAxis, -rigState.hitFlinch * 0.28);
      }

      const targetAimBlend = (rigState.hasGun && weaponHolder.visible && rigState.aimActive && rigState.handsUp < 0.1)
        ? 1.0
        : 0.0;
      rigState.aimBlend += (targetAimBlend - rigState.aimBlend) * Math.min(1, dt * 13);

      if (rigState.handsUp > 0.05) {
        // Surrender / Cower pose (shielding head when cowering, hands high when surrendering)
        const hu = rigState.handsUp;
        orientBoneInBodySpace(bones.leftArm, bodyPivot, -0.30, 0.84 * hu, -0.28);
        orientBoneInBodySpace(bones.leftForeArm, bodyPivot, -0.08, 0.96, -0.18);
        orientBoneInBodySpace(bones.rightArm, bodyPivot, 0.30, 0.84 * hu, -0.28);
        orientBoneInBodySpace(bones.rightForeArm, bodyPivot, 0.08, 0.96, -0.18);
      } else if (rigState.hasGun && weaponHolder.visible) {
        const ab = rigState.aimBlend;
        const twoHand = rigState.weaponIdx >= 1;
        const pitch = rigState.smoothedPitch + rigState.recoilKick * 0.22;
        const pSin = Math.sin(pitch);

        // Twist-free upper-spine pitch tracking when aiming up/down
        if (ab > 0.02 && bones.spine2) {
          rotateBoneDeltaInBodySpace(
            bones.spine2,
            bodyPivot,
            _rightAxis,
            THREE.MathUtils.clamp(pitch * 0.30, -0.24, 0.24) * ab
          );
        }

        // Blend smoothly between natural tactical low-ready carry (ab=0) and shouldered sight-picture (ab=1)
        const rArmX = THREE.MathUtils.lerp(twoHand ? 0.16 : 0.18, twoHand ? 0.04 : 0.11, ab);
        const rArmY = THREE.MathUtils.lerp(twoHand ? -0.78 : -0.88, -0.52 + pSin * 0.30, ab);
        const rArmZ = THREE.MathUtils.lerp(twoHand ? -0.58 : -0.40, -0.84, ab);
        orientBoneInBodySpace(bones.rightArm, bodyPivot, rArmX, rArmY, rArmZ);

        const rForeX = THREE.MathUtils.lerp(twoHand ? -0.30 : -0.06, twoHand ? -0.34 : -0.10, ab);
        const rForeY = THREE.MathUtils.lerp(twoHand ? -0.08 : -0.24, 0.14 + pSin * 0.84, ab);
        const rForeZ = THREE.MathUtils.lerp(-0.95, -0.92, ab);
        orientBoneInBodySpace(bones.rightForeArm, bodyPivot, rForeX, rForeY, rForeZ);

        if (bones.rightHand) {
          bones.rightHand.quaternion.identity();
        }

        // Left hand cradles foregrip/pump on 2-handed weapons (or weaver pistol support during ADS!)
        if (twoHand || (rigState.isAds && ab > 0.35)) {
          const lBlend = twoHand ? 1.0 : clamp01((ab - 0.35) / 0.65);
          if (lBlend > 0.05) {
            const lArmX = THREE.MathUtils.lerp(0.18, twoHand ? 0.42 : 0.36, ab);
            const lArmY = THREE.MathUtils.lerp(-0.76, -0.54 + pSin * 0.30, ab);
            const lArmZ = THREE.MathUtils.lerp(-0.62, -0.73, ab);
            orientBoneInBodySpace(bones.leftArm, bodyPivot, lArmX, lArmY, lArmZ);

            const lForeX = THREE.MathUtils.lerp(0.48, twoHand ? 0.56 : 0.50, ab);
            const lForeY = THREE.MathUtils.lerp(-0.08, 0.18 + pSin * 0.82, ab);
            const lForeZ = THREE.MathUtils.lerp(-0.87, -0.81, ab);
            orientBoneInBodySpace(bones.leftForeArm, bodyPivot, lForeX, lForeY, lForeZ);
          }
        }

        // Lock weaponScaleGroup orientation cleanly in bodyPivot space so barrel never twists!
        if (weaponScaleGroup && bones.rightHand) {
          getBodySpaceQuatToNode(bones.rightHand, bodyPivot, _qParent);
          const gunPitch = THREE.MathUtils.lerp(twoHand ? -0.22 : -0.26, pitch, ab);
          const gunYaw = THREE.MathUtils.lerp(twoHand ? 0.28 : 0.04, 0.0, ab);
          _eulerTmp.set(gunPitch, gunYaw, 0, 'YXZ');
          _qDesired.setFromEuler(_eulerTmp);
          weaponScaleGroup.quaternion.copy(_qParent).invert().multiply(_qDesired);
          weaponHolder.position.set(0, -0.012, rigState.recoilKick * 0.032);
        }
      }

      if (rigState.flashTimer > 0) {
        rigState.flashTimer -= dt;
        if (rigState.flashTimer <= 0) {
          muzzleFlash.visible = false;
          muzzleLight.intensity = 0;
        } else {
          muzzleLight.intensity = 4.2 * (rigState.flashTimer / 0.055);
        }
      }
    };
  } else {
    // ------------------------------------------------------------------------
    // High-Detail Articulated Procedural PBR Humanoid Fallback
    // ------------------------------------------------------------------------
    bodyPivot.add(weaponHolder);

    const shirtMat = new THREE.MeshStandardMaterial({
      color: style.shirtCol,
      roughness: style.role === 'player' ? 0.55 : 0.72,
      metalness: style.role === 'swat' ? 0.22 : 0.06
    });
    const pantsMat = new THREE.MeshStandardMaterial({
      color: style.pantsCol,
      roughness: 0.76,
      metalness: 0.04
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: style.skinCol,
      roughness: 0.56,
      metalness: 0.03
    });
    const shoeMat = new THREE.MeshStandardMaterial({
      color: style.shoeCol,
      roughness: style.sneakerSole ? 0.58 : 0.28,
      metalness: style.sneakerSole ? 0.05 : 0.18
    });

    const hips = new THREE.Mesh(S.pelvisGeo, pantsMat);
    hips.position.set(0, 0.90, 0);
    hips.castShadow = true;
    hips.receiveShadow = true;
    bodyPivot.add(hips);

    const torso = new THREE.Mesh(S.torsoGeo, shirtMat);
    torso.position.set(0, 1.23, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    bodyPivot.add(torso);

    const spineMount = new THREE.Group();
    spineMount.position.set(0, 1.28, 0);
    bodyPivot.add(spineMount);

    const neck = new THREE.Mesh(S.neckGeo, skinMat);
    neck.position.set(0, 1.52, 0);
    bodyPivot.add(neck);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.65, 0);
    bodyPivot.add(headGroup);

    const headMesh = new THREE.Mesh(S.headGeo, skinMat);
    headMesh.castShadow = true;
    headGroup.add(headMesh);

    attachRoleBoneProps(headGroup, spineMount, null, style, S);
    if (style.role === 'player') {
      const tieMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.36, metalness: 0.12 });
      const tie = new THREE.Mesh(S.tieGeo, tieMat);
      tie.position.set(0, -0.02, -0.128);
      spineMount.add(tie);
    }

    const buildArm = (side) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.255, 1.43, 0);
      const upper = new THREE.Mesh(S.upperArmGeo, shirtMat);
      upper.position.y = -0.13;
      upper.castShadow = true;
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.y = -0.26;
      shoulder.add(elbow);

      const fore = new THREE.Mesh(S.foreArmGeo, style.shortSleeve ? skinMat : shirtMat);
      fore.position.y = -0.12;
      fore.castShadow = true;
      elbow.add(fore);

      const hand = new THREE.Mesh(S.handGeo, skinMat);
      hand.position.y = -0.24;
      elbow.add(hand);

      bodyPivot.add(shoulder);
      return { shoulder, elbow };
    };

    const buildLeg = (side) => {
      const hipJoint = new THREE.Group();
      hipJoint.position.set(side * 0.105, 0.86, 0);
      const thigh = new THREE.Mesh(S.thighGeo, pantsMat);
      thigh.position.y = -0.20;
      thigh.castShadow = true;
      hipJoint.add(thigh);

      const knee = new THREE.Group();
      knee.position.y = -0.41;
      hipJoint.add(knee);

      const calf = new THREE.Mesh(S.calfGeo, style.wearsShorts ? skinMat : pantsMat);
      calf.position.y = -0.19;
      calf.castShadow = true;
      knee.add(calf);

      const shoe = new THREE.Mesh(S.shoeGeo, shoeMat);
      shoe.position.set(0, -0.405, -0.045);
      shoe.castShadow = true;
      knee.add(shoe);

      bodyPivot.add(hipJoint);
      return { hipJoint, knee };
    };

    const leftArm = buildArm(-1);
    const rightArm = buildArm(1);
    const leftLeg = buildLeg(-1);
    const rightLeg = buildLeg(1);

    mixer = {
      update(dt) {
        const st = rigState.anim;
        const rate = st === 'run' ? 11.5 : st === 'walk' ? 6.8 : 2.1;
        rigState.procPhase += dt * rate * (rigState.speedRatio || 1);
        const p = rigState.procPhase;

        const legAmp = st === 'run' ? 0.72 : st === 'walk' ? 0.44 : 0.0;
        const lSin = Math.sin(p) * legAmp;
        const rSin = -lSin;

        leftLeg.hipJoint.rotation.x = lSin;
        rightLeg.hipJoint.rotation.x = rSin;
        leftLeg.knee.rotation.x = Math.max(0, -Math.cos(p)) * legAmp * 0.85;
        rightLeg.knee.rotation.x = Math.max(0, Math.cos(p)) * legAmp * 0.85;

        torso.position.y = 1.23 + (st === 'idle' ? Math.sin(p) * 0.008 : Math.abs(Math.cos(p)) * 0.025);

        rigState.handsUp += (rigState.handsUpTarget - rigState.handsUp) * Math.min(1, dt * 10);
        if (rigState.handsUp > 0.05) {
          const hu = rigState.handsUp;
          leftArm.shoulder.rotation.set(2.75 * hu, 0, -0.22 * hu);
          leftArm.elbow.rotation.set(0.35 * hu, 0, 0);
          rightArm.shoulder.rotation.set(2.75 * hu, 0, 0.22 * hu);
          rightArm.elbow.rotation.set(0.35 * hu, 0, 0);
        } else if (rigState.hasGun && weaponHolder.visible) {
          rightArm.shoulder.rotation.set(1.25 + rigState.aimPitch, -0.08, 0);
          rightArm.elbow.rotation.set(0.32, 0, 0);
          if (rigState.weaponIdx >= 1) {
            leftArm.shoulder.rotation.set(1.18 + rigState.aimPitch, 0.48, 0);
            leftArm.elbow.rotation.set(0.45, 0, 0);
          } else {
            leftArm.shoulder.rotation.set(rSin * 0.45, 0, 0);
            leftArm.elbow.rotation.set(0.18, 0, 0);
          }
        } else {
          leftArm.shoulder.rotation.set(rSin * 0.65, 0, 0);
          rightArm.shoulder.rotation.set(lSin * 0.65, 0, 0);
          leftArm.elbow.rotation.set(st === 'run' ? 0.65 : 0.16, 0, 0);
          rightArm.elbow.rotation.set(st === 'run' ? 0.65 : 0.16, 0, 0);
        }

        if (rigState.flashTimer > 0) {
          rigState.flashTimer -= dt;
          if (rigState.flashTimer <= 0) {
            muzzleFlash.visible = false;
            muzzleLight.intensity = 0;
          } else {
            muzzleLight.intensity = 4.2 * (rigState.flashTimer / 0.055);
          }
        }
      }
    };
  }

  function fadeToAction(name, dur = 0.2) {
    const key = (name || 'idle').toLowerCase();
    rigState.anim = key;
    if (!actions[key]) return;
    if (activeActionName === key && activeAction) return;
    const nextAction = actions[key];
    nextAction.reset();
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);
    if (activeAction && activeAction !== nextAction) {
      nextAction.crossFadeFrom(activeAction, dur, false);
    }
    nextAction.play();
    activeAction = nextAction;
    activeActionName = key;
  }

  function setAnimState(state, speedRatio = 1) {
    const key = (state || 'idle').toLowerCase();
    rigState.speedRatio = speedRatio;
    fadeToAction(key, 0.18);
    if (activeAction && typeof activeAction.setEffectiveTimeScale === 'function') {
      activeAction.setEffectiveTimeScale(THREE.MathUtils.clamp(speedRatio, 0.55, 1.65));
    }
  }

  function setWeaponVisual(weaponIdx) {
    if (weaponIdx === null || weaponIdx === undefined || weaponIdx < 0) {
      weaponHolder.visible = false;
      rigState.hasGun = false;
      return;
    }
    const idx = THREE.MathUtils.clamp(weaponIdx, 0, weaponVariants.length - 1);
    rigState.weaponIdx = idx;
    rigState.hasGun = true;
    weaponHolder.visible = true;
    for (let i = 0; i < weaponVariants.length; i++) {
      weaponVariants[i].visible = i === idx;
    }
    const w = WEAPONS[idx] || WEAPONS[0];
    muzzleTip.position.set(0, idx === 4 ? 0.028 : 0.034, -(w.barrelLen || 0.45));
    breechTip.position.set(0.024, 0.042, idx >= 2 ? -0.12 : -0.085);
  }

  function raiseHands(raised = true) {
    rigState.handsUpTarget = typeof raised === 'number' ? clamp01(raised) : (raised ? 1 : 0);
    if (rigState.handsUpTarget > 0.5) weaponHolder.visible = false;
    else if (rigState.hasGun) weaponHolder.visible = true;
  }

  function triggerMuzzleFlash() {
    rigState.flashTimer = 0.055;
    rigState.recoilKick = Math.min(1.0, (rigState.recoilKick || 0) + 0.65);
    muzzleFlash.visible = true;
    muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    const sc = 0.88 + Math.random() * 0.44;
    muzzleFlash.scale.setScalar(sc);
    muzzleLight.intensity = 4.2;
  }

  function triggerHitFlinch() {
    rigState.hitFlinch = 1.0;
  }

  return {
    root,
    group: root,
    mesh: root,
    bodyPivot,
    shadowDecal,
    mixer,
    actions,
    fadeToAction,
    setAnimState,
    setWeaponVisual,
    gunMesh: weaponHolder,
    weaponHolder,
    breechTip,
    muzzleTip,
    muzzleFlash,
    muzzleLight,
    raiseHands,
    triggerMuzzleFlash,
    triggerHitFlinch,
    rigState
  };
}

// ============================================================================
// 2. PLAYER INITIALIZATION, KNOCKDOWN RAGDOLL & TPS LOCOMOTION
// ============================================================================
export function initPlayerCharacter(ctx) {
  ctx.player = ctx.player || {};
  const P = ctx.player;

  if (P.x === undefined) P.x = -16;
  if (P.y === undefined) P.y = 0;
  if (P.z === undefined) P.z = 16;
  P.vx = P.vx ?? 0;
  P.vy = P.vy ?? 0;
  P.vz = P.vz ?? 0;
  P.yaw = P.yaw ?? 0;
  P.pitch = P.pitch ?? 0;

  P.hp = P.hp ?? 100;
  P.maxHp = P.maxHp ?? 100;
  P.armor = P.armor ?? 50;
  P.maxArmor = P.maxArmor ?? 100;
  P.stamina = P.stamina ?? 100;
  P.maxStamina = P.maxStamina ?? 100;
  P.dead = P.dead ?? false;
  P.busted = P.busted ?? false;

  P.wepIdx = P.wepIdx ?? P.weaponIdx ?? 0;
  P.weaponIdx = P.wepIdx;

  if (!Array.isArray(P.ammo) || P.ammo.length < WEAPONS.length) {
    P.ammo = WEAPONS.map((w) => w.mag);
  }
  if (!Array.isArray(P.reserve) || P.reserve.length < WEAPONS.length) {
    P.reserve = Array.isArray(P.resAmmo) && P.resAmmo.length >= WEAPONS.length
      ? P.resAmmo
      : WEAPONS.map((w) => w.maxRes);
  }
  P.resAmmo = P.reserve;

  P.reloading = false;
  P.reloadTimer = 0;
  P.reloadDuration = 1;
  P.fireCooldown = 0;
  P.recoil = 0;
  P.aimHoldTimer = 0;
  P.ragdollTimer = 0;
  P.ragdollTotal = 2.35;
  P.ragdollBounced = false;
  P.stepTimer = 0;
  P.sprintExhausted = false;

  ctx.projectiles = ctx.projectiles || [];
  ctx.enemiesFoot = ctx.enemiesFoot || [];
  ctx.peds = ctx.peds || [];

  if (ctx.playerMesh && ctx.scene) {
    ctx.scene.remove(ctx.playerMesh);
  }

  const rig = createCharacterRig(ctx, {
    role: 'player',
    shirtCol: 0x181c26,
    pantsCol: 0x121620,
    skinCol: 0xeab896,
    hasGun: true,
    weaponIdx: P.wepIdx
  });

  rig.root.position.set(P.x, P.y, P.z);
  rig.root.rotation.y = P.yaw;
  if (ctx.scene) ctx.scene.add(rig.root);

  ctx.playerRig = rig;
  ctx.playerMesh = rig.root;
  P.rig = rig;
  P.mesh = rig.root;

  return rig;
}

export function triggerPlayerKnockdown(ctx, hitVx = 0, hitVz = 0, impactSpd = 14) {
  const P = ctx?.player;
  if (!P || P.dead || P.busted || P.inCar || P.car) return;

  // Prevent spam re-launching on the exact same collision frame
  if (P.ragdollTimer > 2.0) return;

  let dx = hitVx;
  let dz = hitVz;
  let len = Math.hypot(dx, dz);
  if (len < 1e-4) {
    dx = Math.sin(P.yaw || 0);
    dz = Math.cos(P.yaw || 0);
    len = 1;
  }
  dx /= len;
  dz /= len;

  const launchSpd = THREE.MathUtils.clamp((impactSpd || 14) * 0.62, 7.5, 19.5);
  P.vx = dx * launchSpd;
  P.vz = dz * launchSpd;
  P.vy = 5.8;
  P.y = Math.max(P.y || 0, 0.20);

  P.ragdollTotal = 2.35;
  P.ragdollTimer = 2.35;
  P.ragdollBounced = false;
  P.ragdollRollSign = Math.random() < 0.5 ? 1 : -1;

  // Orient character facing the impacting vehicle so backward pitch (-X) lands supine on back
  P.yaw = Math.atan2(dx, dz);
  if (ctx.playerRig?.root) {
    ctx.playerRig.root.rotation.y = P.yaw;
  }

  P.reloading = false;
  P.reloadTimer = 0;

  callSFX(ctx, ['bodyThud', 'thud', 'hit'], 1.0);
  callSFX(ctx, ['crash', 'impact'], Math.min(1, (impactSpd || 14) / 28));

  const hpDmg = Math.round(THREE.MathUtils.clamp((impactSpd || 12) * 0.92, 8, 36));
  applyFallbackPlayerDamage(ctx, hpDmg);

  ctx.screenShake = Math.max(ctx.screenShake || 0, 0.45);
  ctx.callbacks?.spawnParticles?.(P.x, 0.9, P.z, 0xe2e8f0, 12, 4.5);
  ctx.callbacks?.addToast?.('💥 車にはね飛ばされた！ 受け身を取って体勢を立て直せ！', 'warn');
}

export function updatePlayerOnFoot(ctx, dt, input = {}, camYaw, camPitch) {
  const P = ctx?.player;
  const rig = ctx?.playerRig || P?.rig;
  if (!P || !rig) return { onStep: false, speed: 0, sprinting: false, grounded: true, ragdoll: false };

  const inVehicle = !!(P.inCar || P.car);
  if (inVehicle) {
    rig.root.visible = false;
    return { onStep: false, speed: 0, sprinting: false, grounded: true, ragdoll: false };
  }
  rig.root.visible = true;

  // Timers & weapon cooldowns
  if (P.fireCooldown > 0) P.fireCooldown = Math.max(0, P.fireCooldown - dt);
  if (P.aimHoldTimer > 0) P.aimHoldTimer = Math.max(0, P.aimHoldTimer - dt);
  if (P.recoil > 0) P.recoil = Math.max(0, P.recoil - dt * 4.2);

  if (P.reloading) {
    P.reloadTimer -= dt;
    if (P.reloadTimer <= 0) {
      P.reloading = false;
      P.reloadTimer = 0;
      const wIdx = P.wepIdx ?? 0;
      const w = WEAPONS[wIdx] || WEAPONS[0];
      const curMag = P.ammo[wIdx] ?? 0;
      const curRes = P.reserve[wIdx] ?? 0;
      const needed = Math.max(0, w.mag - curMag);
      const loaded = Math.min(needed, curRes);
      P.ammo[wIdx] = curMag + loaded;
      P.reserve[wIdx] = curRes - loaded;
      callSFX(ctx, ['uiClick', 'click', 'reloadDone']);
    }
  }

  if (P.dead || P.busted) {
    if (P.dead) {
      rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(rig.bodyPivot.rotation.x, -Math.PI / 2 + 0.08, Math.min(1, dt * 7));
      rig.bodyPivot.position.y = THREE.MathUtils.lerp(rig.bodyPivot.position.y, 0.14, Math.min(1, dt * 7));
      P.y = Math.max(0, (P.y || 0) - 9.8 * dt);
    } else {
      rig.raiseHands(true);
      rig.setAnimState('idle', 1);
    }
    rig.root.position.set(P.x, P.y || 0, P.z);
    rig.mixer.update(dt);
    return { onStep: false, speed: 0, sprinting: false, grounded: true, ragdoll: false };
  }

  rig.raiseHands(false);

  // --------------------------------------------------------------------------
  // 3-PHASE VEHICLE IMPACT RAGDOLL KNOCKDOWN & GET-UP ANIMATION
  // --------------------------------------------------------------------------
  if (P.ragdollTimer > 0) {
    P.ragdollTimer = Math.max(0, P.ragdollTimer - dt);
    const total = P.ragdollTotal || 2.35;
    const elapsed = total - P.ragdollTimer;
    const rollSign = P.ragdollRollSign || 1;
    const bp = rig.bodyPivot;

    if (elapsed <= 0.65) {
      // Phase 1 (0 .. 0.65s): Parabolic airborne tumble & ground bounce
      P.vy -= 18.2 * dt;
      P.y += P.vy * dt;
      P.x += P.vx * dt;
      P.z += P.vz * dt;
      resolveCircleWalls(ctx, P, 0.52, false);

      const u = clamp01(elapsed / 0.65);
      bp.position.set(0, Math.sin(u * Math.PI) * 0.42 + 0.12 * u, 0);
      bp.rotation.x = THREE.MathUtils.lerp(-0.22, -Math.PI / 2 + 0.1, easeOutCubic(u));
      bp.rotation.z = rollSign * Math.sin(u * Math.PI) * 0.68;
      bp.rotation.y = rollSign * u * 0.28;

      if (P.y <= 0.25 && P.vy < 0) {
        if (!P.ragdollBounced) {
          P.ragdollBounced = true;
          P.y = 0.25;
          P.vy = Math.max(1.85, -P.vy * 0.36);
          P.vx *= 0.68;
          P.vz *= 0.68;
          ctx.callbacks?.spawnParticles?.(P.x, 0.12, P.z, 0xcbd5e1, 14, 3.8);
          callSFX(ctx, ['bodyThud', 'thud'], 0.8);
        } else {
          P.y = 0.10;
          P.vy = 0;
        }
      }
    } else if (elapsed <= 1.55) {
      // Phase 2 (0.65 .. 1.55s): Asphalt friction slide & stunned supine on back
      const drag = Math.exp(-5.6 * dt);
      P.vx *= drag;
      P.vz *= drag;
      P.x += P.vx * dt;
      P.z += P.vz * dt;
      resolveCircleWalls(ctx, P, 0.52, false);

      P.vy = 0;
      P.y = THREE.MathUtils.lerp(P.y, 0.04, Math.min(1, dt * 12));

      bp.rotation.x = -Math.PI / 2 + 0.1;
      bp.rotation.z = THREE.MathUtils.lerp(bp.rotation.z, rollSign * 0.08, Math.min(1, dt * 8));
      bp.rotation.y = THREE.MathUtils.lerp(bp.rotation.y, 0, Math.min(1, dt * 8));
      bp.position.set(0, 0.15, 0);

      if (Math.hypot(P.vx, P.vz) > 2.6 && Math.random() < 0.35) {
        ctx.callbacks?.spawnParticles?.(P.x, 0.08, P.z, 0x94a3b8, 2, 1.4);
      }
    } else {
      // Phase 3 (1.55 .. 2.35s): Push-up onto knees then upright combat recovery
      const drag = Math.exp(-10 * dt);
      P.vx *= drag;
      P.vz *= drag;
      P.y = THREE.MathUtils.lerp(P.y, 0, Math.min(1, dt * 14));
      P.vy = 0;

      const u = clamp01((elapsed - 1.55) / 0.80);
      if (u < 0.5) {
        const k = smoothstep01(u / 0.5);
        bp.rotation.x = THREE.MathUtils.lerp(-Math.PI / 2 + 0.1, -0.52, k);
        bp.rotation.z = THREE.MathUtils.lerp(rollSign * 0.08, 0, k);
        bp.rotation.y = 0;
        bp.position.set(0, THREE.MathUtils.lerp(0.15, 0.06, k), 0);
      } else {
        const k = smoothstep01((u - 0.5) / 0.5);
        bp.rotation.x = THREE.MathUtils.lerp(-0.52, 0, k);
        bp.rotation.z = 0;
        bp.rotation.y = 0;
        bp.position.set(0, THREE.MathUtils.lerp(0.06, 0, k), 0);
      }
    }

    if (P.ragdollTimer <= 0) {
      bp.rotation.set(0, 0, 0);
      bp.position.set(0, 0, 0);
      P.y = 0;
      P.vy = 0;
    }

    P.x = THREE.MathUtils.clamp(P.x, -CITY_HALF - 28, CITY_HALF + 28);
    P.z = THREE.MathUtils.clamp(P.z, -CITY_HALF - 28, CITY_HALF + 28);

    rig.setAnimState('idle', 0.6);
    rig.shadowDecal.scale.setScalar(THREE.MathUtils.clamp(1.15 - P.y * 0.16, 0.45, 1.25));
    rig.root.position.set(P.x, P.y, P.z);
    rig.mixer.update(dt);

    return {
      onStep: false,
      speed: Math.hypot(P.vx, P.vz),
      sprinting: false,
      grounded: P.y <= 0.08,
      ragdoll: true
    };
  }

  // Ensure bodyPivot is clean upright during normal locomotion
  rig.bodyPivot.position.set(0, 0, 0);
  rig.bodyPivot.rotation.y = 0;

  // --------------------------------------------------------------------------
  // Normal TPS Camera-Relative Movement, Sprint, Jump & Aim Orientation
  // --------------------------------------------------------------------------
  const yawIn = camYaw ?? input.camYaw ?? ctx.camYaw ?? P.camYaw ?? 0;
  const pitchIn = camPitch ?? input.camPitch ?? ctx.camPitch ?? P.camPitch ?? 0;

  // Determine camera horizontal forward from yawIn, cross-checked with ctx.camera so both
  // orbit conventions (-sin/-cos vs +sin/+cos -> camYaw + Math.PI) work identically.
  let fx = -Math.sin(yawIn);
  let fz = -Math.cos(yawIn);
  let aimSnapYaw = yawIn;
  if (ctx.camera && typeof ctx.camera.getWorldDirection === 'function') {
    ctx.camera.getWorldDirection(_camFwd);
    const cLen = Math.hypot(_camFwd.x, _camFwd.z);
    if (cLen > 1e-3) {
      const cx = _camFwd.x / cLen;
      const cz = _camFwd.z / cLen;
      if (cx * (-fx) + cz * (-fz) > cx * fx + cz * fz + 0.05) {
        fx = Math.sin(yawIn);
        fz = Math.cos(yawIn);
        aimSnapYaw = yawIn + Math.PI;
      }
    }
  }
  // Right-handed cross(F, Up): (-fz, 0, fx)
  const rx = -fz;
  const rz = fx;

  let moveFwd = 0;
  let moveRight = 0;
  if (hasKey(input, 'forward', 'w', 'KeyW', 'ArrowUp')) moveFwd += 1;
  if (hasKey(input, 'backward', 'back', 's', 'KeyS', 'ArrowDown')) moveFwd -= 1;
  if (hasKey(input, 'right', 'd', 'KeyD', 'ArrowRight')) moveRight += 1;
  if (hasKey(input, 'left', 'a', 'KeyA', 'ArrowLeft')) moveRight -= 1;
  if (typeof input.moveZ === 'number' && moveFwd === 0) moveFwd = -input.moveZ;
  if (typeof input.moveX === 'number' && moveRight === 0) moveRight = input.moveX;

  let wishX = fx * moveFwd + rx * moveRight;
  let wishZ = fz * moveFwd + rz * moveRight;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1e-4) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const isAds = hasKey(input, 'ads', 'aim', 'rmb', 'mouseRight') || !!P.isAds;
  P.ads = isAds;

  const wantSprint = hasKey(input, 'sprint', 'shift', 'ShiftLeft', 'ShiftRight') && wishLen > 0.1 && !isAds;
  if (P.stamina <= 1) P.sprintExhausted = true;
  if (P.sprintExhausted && P.stamina >= 18) P.sprintExhausted = false;
  const sprinting = wantSprint && !P.sprintExhausted && P.stamina > 0;

  if (sprinting) {
    P.stamina = Math.max(0, P.stamina - 21 * dt);
  } else {
    P.stamina = Math.min(P.maxStamina || 100, (P.stamina ?? 100) + 17 * dt);
  }

  const maxSpeed = wishLen < 0.05
    ? 0
    : isAds
      ? 3.7
      : sprinting
        ? 9.4
        : 5.9;

  const accelRate = wishLen > 0.05 ? 14.0 : 12.0;
  P.vx = THREE.MathUtils.lerp(P.vx, wishX * maxSpeed, Math.min(1, accelRate * dt));
  P.vz = THREE.MathUtils.lerp(P.vz, wishZ * maxSpeed, Math.min(1, accelRate * dt));

  P.x += P.vx * dt;
  P.z += P.vz * dt;
  resolveCircleWalls(ctx, P, 0.48, false);
  P.x = THREE.MathUtils.clamp(P.x, -CITY_HALF - 24, CITY_HALF + 24);
  P.z = THREE.MathUtils.clamp(P.z, -CITY_HALF - 24, CITY_HALF + 24);

  // Ground height (supports stunt ramps if player walks onto one)
  let groundY = 0;
  if (Array.isArray(ctx.ramps)) {
    for (let i = 0; i < ctx.ramps.length; i++) {
      const r = ctx.ramps[i];
      const hw = (r.w || 6) * 0.5;
      const hl = (r.l || 12) * 0.5;
      if (Math.abs(P.x - r.x) <= hw && Math.abs(P.z - r.z) <= hl) {
        const along = (P.x - r.x) * (r.dirX || 0) + (P.z - r.z) * (r.dirZ || 0);
        const frac = clamp01((along + hl) / (hl * 2));
        groundY = Math.max(groundY, frac * (r.h || 2.5));
      }
    }
  }

  const groundedBefore = P.y <= groundY + 0.04 && P.vy <= 0.05;
  if (groundedBefore && hasKey(input, 'jump', 'space', 'Space')) {
    P.vy = 6.6;
  }

  P.vy -= 19.2 * dt;
  P.y += P.vy * dt;
  let grounded = false;
  if (P.y <= groundY) {
    P.y = groundY;
    P.vy = 0;
    grounded = true;
  }

  // Character yaw: snap to camera forward when ADS/shooting, else smooth turn into movement
  const horizSpd = Math.hypot(P.vx, P.vz);
  if (isAds || P.aimHoldTimer > 0) {
    P.yaw = lerpAngle(P.yaw, aimSnapYaw, Math.min(1, dt * 26));
  } else if (wishLen > 0.05) {
    const moveYaw = Math.atan2(-wishX, -wishZ);
    P.yaw = lerpAngle(P.yaw, moveYaw, Math.min(1, dt * 13));
  }

  // Subtle forward sprint lean & lateral turn bank
  const targetLeanX = sprinting ? 0.08 : 0;
  rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(rig.bodyPivot.rotation.x, targetLeanX, Math.min(1, dt * 10));
  rig.bodyPivot.rotation.z = THREE.MathUtils.lerp(rig.bodyPivot.rotation.z, 0, Math.min(1, dt * 10));

  // Weapon aim pitch, ADS state & recoil kick
  const aimActive = isAds || P.aimHoldTimer > 0;
  const aimPitch = THREE.MathUtils.clamp(pitchIn, -0.65, 0.65) + (P.recoil || 0);
  rig.rigState.isAds = isAds;
  rig.rigState.aimActive = aimActive;
  rig.rigState.aimPitch = aimActive ? aimPitch : 0;
  if (!rig.rigState.handMounted) {
    rig.weaponHolder.rotation.x = aimActive ? aimPitch : -0.10;
    rig.weaponHolder.position.set(isAds ? 0.14 : 0.18, isAds ? 1.38 : 1.33, -0.36);
  }

  // Responsive pedestrian ADS intimidation when aiming a firearm directly at nearby crowd
  if (isAds && Array.isArray(ctx.peds)) {
    const aimDirX = -Math.sin(P.yaw);
    const aimDirZ = -Math.cos(P.yaw);
    for (let i = 0; i < ctx.peds.length; i++) {
      const ped = ctx.peds[i];
      if (!ped || ped.dead || ped.panic || ped.ragdollTimer > 0) continue;
      const dxp = ped.x - P.x;
      const dzp = ped.z - P.z;
      const d2 = dxp * dxp + dzp * dzp;
      if (d2 > 0.5 && d2 < 15 * 15) {
        const invD = 1 / Math.sqrt(d2);
        if (dxp * invD * aimDirX + dzp * invD * aimDirZ > 0.84) {
          ped.panic = true;
          ped.panicTimer = 7 + Math.random() * 4;
          ped.cowerTimer = d2 < 8.5 * 8.5 && Math.random() < 0.45 ? (1.2 + Math.random() * 1.1) : 0;
        }
      }
    }
  }

  // Animation state & footstep cadence
  let onStep = false;
  if (!grounded) {
    rig.setAnimState('run', 0.65);
  } else if (horizSpd < 0.45) {
    rig.setAnimState('idle', 1.0);
    P.stepTimer = 0.18;
  } else if (horizSpd < 4.6) {
    rig.setAnimState('walk', horizSpd / 3.4);
    P.stepTimer += dt * 2.05;
    if (P.stepTimer >= 1) {
      P.stepTimer -= 1;
      onStep = true;
    }
  } else {
    rig.setAnimState('run', horizSpd / 6.4);
    P.stepTimer += dt * (sprinting ? 3.05 : 2.35);
    if (P.stepTimer >= 1) {
      P.stepTimer -= 1;
      onStep = true;
    }
  }

  rig.shadowDecal.position.y = 0.016 - (P.y - groundY);
  rig.shadowDecal.scale.setScalar(THREE.MathUtils.clamp(1.0 - (P.y - groundY) * 0.18, 0.4, 1.0));
  rig.root.position.set(P.x, P.y, P.z);
  rig.root.rotation.y = P.yaw;
  rig.mixer.update(dt);

  return {
    onStep,
    speed: horizSpd,
    sprinting,
    grounded,
    ragdoll: false
  };
}

// ============================================================================
// 3. WEAPON SWITCHING, RELOAD & ANALYTICAL / EXPLOSIVE BALLISTICS
// ============================================================================
export function startReload(ctx) {
  const P = ctx?.player;
  if (!P || P.dead || P.busted || P.inCar || P.car || P.ragdollTimer > 0) return false;
  if (P.reloading) return false;

  const idx = P.wepIdx ?? 0;
  const w = WEAPONS[idx] || WEAPONS[0];
  if ((P.ammo[idx] ?? 0) >= w.mag) return false;
  if ((P.reserve[idx] ?? 0) <= 0) {
    ctx.callbacks?.addToast?.('予備弾薬がない！ Ammu-Nationで弾薬を補充しよう', 'warn');
    callSFX(ctx, ['dryFire', 'uiClick', 'click']);
    return false;
  }

  P.reloading = true;
  P.reloadDuration = w.reload || 1.25;
  P.reloadTimer = P.reloadDuration;
  callSFX(ctx, ['reload', 'playReload', 'uiClick'], w.id);
  return true;
}

export function switchWeapon(ctx, idx) {
  const P = ctx?.player;
  if (!P || P.dead || P.busted) return false;
  if (idx < 0 || idx >= WEAPONS.length) return false;

  if (Array.isArray(P.unlockedWeapons) && P.unlockedWeapons[idx] === false) {
    ctx.callbacks?.addToast?.('その武器はまだ所持していない（Ammu-Nationで購入可能）', 'warn');
    return false;
  }
  if (Array.isArray(P.ownedWeapons) && P.ownedWeapons[idx] === false) {
    ctx.callbacks?.addToast?.('その武器はまだ所持していない（Ammu-Nationで購入可能）', 'warn');
    return false;
  }

  if (P.wepIdx === idx) return true;
  P.wepIdx = idx;
  P.weaponIdx = idx;
  P.reloading = false;
  P.reloadTimer = 0;
  P.fireCooldown = Math.min(P.fireCooldown || 0, 0.12);

  const rig = ctx.playerRig || P.rig;
  rig?.setWeaponVisual(idx);
  callSFX(ctx, ['weaponSwitch', 'uiClick', 'click']);
  return true;
}

// Local-space OBB raycast for vehicles & police cars
function rayVehicleOBB(ro, rd, v, maxT) {
  const vx = v.x ?? v.mesh?.position?.x ?? 0;
  const vy = v.y ?? v.mesh?.position?.y ?? 0;
  const vz = v.z ?? v.mesh?.position?.z ?? 0;
  const yaw = v.yaw ?? v.mesh?.rotation?.y ?? 0;

  // Quick bounding sphere pre-reject
  const dx = ro.x - vx;
  const dz = ro.z - vz;
  if (dx * dx + dz * dz > (maxT + 4) * (maxT + 4)) return -1;

  const c = Math.cos(-yaw);
  const s = Math.sin(-yaw);
  const lox = dx * c + dz * s;
  const loy = ro.y - vy;
  const loz = -dx * s + dz * c;

  const ldx = rd.x * c + rd.z * s;
  const ldy = rd.y;
  const ldz = -rd.x * s + rd.z * c;

  const kind = v.spec?.kind || v.kind || 'sedan';
  const hw = kind === 'van' ? 1.25 : 1.08;
  const hh = kind === 'van' ? 2.55 : kind === 'suv' ? 1.95 : 1.55;
  const hl = kind === 'van' ? 3.05 : 2.45;

  _v1.set(lox, loy, loz);
  _v2.set(ldx, ldy, ldz);
  return rayAABBHit(_v1, _v2, -hw, hw, 0.05, hh, -hl, hl, maxT);
}

function spawnArmoredVanCashDrop(ctx, v) {
  if (!ctx?.scene) return;
  const S = getShared();
  ctx.cashDrops = ctx.cashDrops || [];

  const yaw = v.yaw ?? 0;
  // Spawn right behind the rear doors of the van
  const bx = v.x + Math.sin(yaw) * 3.3 + (Math.random() - 0.5) * 1.1;
  const bz = v.z + Math.cos(yaw) * 3.3 + (Math.random() - 0.5) * 1.1;

  const bag = new THREE.Group();
  const body = new THREE.Mesh(S.cashBagGeo, S.cashBagMat);
  body.castShadow = true;
  const strap = new THREE.Mesh(S.cashStrapGeo, S.cashStrapMat);
  bag.add(body, strap);
  bag.position.set(bx, 0.22, bz);
  bag.rotation.y = Math.random() * Math.PI * 2;
  ctx.scene.add(bag);

  ctx.cashDrops.push({
    mesh: bag,
    x: bx,
    y: 0.22,
    z: bz,
    val: 50000
  });

  ctx.callbacks?.spawnParticles?.(bx, 0.5, bz, 0x22c55e, 14, 4.5);
  ctx.callbacks?.addToast?.('💰 現金輸送車から $50,000 の現金バッグが落下した！ 回収しろ！', 'loot');
  ctx.callbacks?.triggerWanted?.(2);
}

function panicNearbyPedsAndIntimidateClerks(ctx, x, z) {
  // Intimidate nearby store clerks (s.prog += 0.18)
  if (Array.isArray(ctx.robStores)) {
    for (let i = 0; i < ctx.robStores.length; i++) {
      const s = ctx.robStores[i];
      const sx = s.clerkX ?? s.x ?? s.cx ?? 0;
      const sz = s.clerkZ ?? s.z ?? s.cz ?? 0;
      const d2 = (x - sx) * (x - sx) + (z - sz) * (z - sz);
      if (d2 < 16 * 16 && !s.robbed && !(s.cooldown > 0)) {
        s.prog = Math.min(1, (s.prog || 0) + 0.18);
        s.clerk?.raiseHands?.(true);
        s.clerkRig?.raiseHands?.(true);
      }
    }
  }

  // Panic nearby civilians (mix of duck/cower shock and full-speed flee)
  if (Array.isArray(ctx.peds)) {
    for (let i = 0; i < ctx.peds.length; i++) {
      const p = ctx.peds[i];
      if (p.dead) continue;
      const d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
      if (d2 < 30 * 30) {
        const wasCalm = !p.panic;
        p.panic = true;
        p.panicTimer = 9 + Math.random() * 5;
        if (wasCalm && d2 < 12 * 12 && Math.random() < 0.28) {
          p.cowerTimer = 1.25 + Math.random() * 1.35;
        }
      }
    }
  }
}

export function firePlayerWeapon(ctx, camera = ctx?.camera, isAds = undefined) {
  const P = ctx?.player;
  const cam = camera || ctx?.camera;
  const rig = ctx?.playerRig || P?.rig;
  if (!P || !cam || !rig) return false;
  if (P.dead || P.busted || P.inCar || P.car || P.ragdollTimer > 0) return false;
  if (P.reloading || P.fireCooldown > 0) return false;

  const wIdx = P.wepIdx ?? 0;
  const w = WEAPONS[wIdx] || WEAPONS[0];

  if ((P.ammo[wIdx] ?? 0) <= 0) {
    startReload(ctx);
    return false;
  }

  const ads = isAds !== undefined ? !!isAds : !!(P.ads || P.isAds);

  // Consume ammo & apply recoil/cooldown
  P.ammo[wIdx]--;
  P.fireCooldown = 60 / (w.rpm || 400);
  P.aimHoldTimer = 0.65;
  P.recoil = Math.min(0.24, (P.recoil || 0) + (w.recoil || 0.015) * (ads ? 0.68 : 1.0));
  ctx.screenShake = Math.max(ctx.screenShake || 0, w.explosive ? 0.18 : w.pellets > 1 ? 0.09 : 0.045);

  const mk2 =
    ctx.saveData?.weaponMk2 === true ||
    !!(ctx.saveData?.weaponMk2?.[w.id] || ctx.saveData?.weaponMk2?.[wIdx]);
  const baseDmg = w.dmg * (mk2 ? 1.35 : 1.0);

  // Muzzle & breech world positions, 3-fin flash burst & sound
  rig.rigState.aimActive = true;
  rig.root.updateMatrixWorld(true);
  rig.muzzleTip.getWorldPosition(_muzzlePos);
  if (rig.breechTip) {
    rig.breechTip.getWorldPosition(_breechPos);
  } else {
    _breechPos.copy(_muzzlePos);
  }
  rig.triggerMuzzleFlash();

  callSFX(ctx, ['gunshot', 'shoot', 'playGunshot', 'shot'], w.id, wIdx);

  // Eject spinning brass casing / red 12ga hull directly from held gun breech!
  if (!w.explosive) {
    const rightX = Math.cos(P.yaw || 0);
    const rightZ = -Math.sin(P.yaw || 0);
    const backX = Math.sin(P.yaw || 0);
    const backZ = Math.cos(P.yaw || 0);
    emitShellCasing(
      ctx,
      _breechPos.x + rightX * 0.03,
      _breechPos.y + 0.01,
      _breechPos.z + rightZ * 0.03,
      (P.vx || 0) * 0.5 + rightX * (2.3 + Math.random() * 1.4) + backX * (0.4 + Math.random() * 0.5),
      1.85 + Math.random() * 1.15,
      (P.vz || 0) * 0.5 + rightZ * (2.3 + Math.random() * 1.4) + backZ * (0.4 + Math.random() * 0.5),
      wIdx === 2
    );
  }

  panicNearbyPedsAndIntimidateClerks(ctx, P.x, P.z);

  // Camera aim ray
  _ro.copy(cam.position);
  cam.getWorldDirection(_v3);

  // --------------------------------------------------------------------------
  // Explosive XM25 Grenade Launcher Projectile
  // --------------------------------------------------------------------------
  if (w.explosive) {
    const spread = ads ? w.adsSpread : w.spread;
    const aimDist = findWorldWallDist(ctx, _ro, _v3, 120);
    _hitPt.copy(_ro).addScaledVector(_v3, Math.max(12, aimDist));

    const launchDir = _hitPt.clone().sub(_muzzlePos).normalize();
    launchDir.x += (Math.random() - 0.5) * spread;
    launchDir.y += 0.045 + (Math.random() - 0.5) * spread;
    launchDir.z += (Math.random() - 0.5) * spread;
    launchDir.normalize();

    const S = getShared();
    const gGroup = new THREE.Group();
    const body = new THREE.Mesh(S.grenadeGeo, S.grenadeBodyMat);
    body.rotation.x = Math.PI / 2;
    const tip = new THREE.Mesh(S.handGeo, S.grenadeTipMat);
    tip.scale.setScalar(0.92);
    tip.position.z = -0.07;
    gGroup.add(body, tip);
    gGroup.position.copy(_muzzlePos);
    if (ctx.scene) ctx.scene.add(gGroup);

    const speed = 46;
    ctx.projectiles = ctx.projectiles || [];
    ctx.projectiles.push({
      mesh: gGroup,
      x: _muzzlePos.x,
      y: _muzzlePos.y,
      z: _muzzlePos.z,
      vx: launchDir.x * speed,
      vy: launchDir.y * speed,
      vz: launchDir.z * speed,
      gravity: 13.5,
      blastRadius: w.blastRadius || 9.5,
      dmg: baseDmg,
      trailAcc: 0,
      life: 4.0
    });

    if ((P.ammo[wIdx] ?? 0) === 0 && (P.reserve[wIdx] ?? 0) > 0) {
      startReload(ctx);
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // Analytical Multi-Pellet Hitscan Ballistics
  // --------------------------------------------------------------------------
  const pellets = w.pellets || 1;
  const spreadAmt = ads ? w.adsSpread : w.spread;

  for (let p = 0; p < pellets; p++) {
    // Uniform-ish circular spread perturbation
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.sqrt(Math.random()) * spreadAmt;
    _rd.set(
      _v3.x + Math.cos(ang) * rad,
      _v3.y + Math.sin(ang) * rad,
      _v3.z + (Math.random() - 0.5) * spreadAmt
    ).normalize();

    let bestT = findWorldWallDist(ctx, _ro, _rd, 165);
    let hitKind = 'wall';
    let hitObj = null;
    let hitSub = null;
    let isHeadshot = false;
    let isLegHit = false;

    // 1. Foot Enemies (Head r=0.33 -> 2.5x CRIT, Torso r=0.50, Legs r=0.45)
    if (Array.isArray(ctx.enemiesFoot)) {
      for (let i = 0; i < ctx.enemiesFoot.length; i++) {
        const e = ctx.enemiesFoot[i];
        if (!e || e.dead) continue;
        const ey = e.y || 0;

        _v1.set(e.x, ey + 1.62, e.z);
        const tHead = raySphereHit(_ro, _rd, _v1, 0.33, bestT);
        if (tHead > 0 && tHead < bestT) {
          bestT = tHead;
          hitKind = 'enemy';
          hitObj = e;
          isHeadshot = true;
          isLegHit = false;
          continue;
        }

        _v1.set(e.x, ey + 1.12, e.z);
        const tTorso = raySphereHit(_ro, _rd, _v1, 0.50, bestT);
        if (tTorso > 0 && tTorso < bestT) {
          bestT = tTorso;
          hitKind = 'enemy';
          hitObj = e;
          isHeadshot = false;
          isLegHit = false;
          continue;
        }

        _v1.set(e.x, ey + 0.52, e.z);
        const tLegs = raySphereHit(_ro, _rd, _v1, 0.45, bestT);
        if (tLegs > 0 && tLegs < bestT) {
          bestT = tLegs;
          hitKind = 'enemy';
          hitObj = e;
          isHeadshot = false;
          isLegHit = true;
        }
      }
    }

    // 2. Pedestrians
    if (Array.isArray(ctx.peds)) {
      for (let i = 0; i < ctx.peds.length; i++) {
        const ped = ctx.peds[i];
        if (!ped || ped.dead || ped.ragdollTimer > 0.5) continue;
        _v1.set(ped.x, (ped.y || 0) + 1.05, ped.z);
        const tPed = raySphereHit(_ro, _rd, _v1, 0.46, bestT);
        if (tPed > 0 && tPed < bestT) {
          bestT = tPed;
          hitKind = 'ped';
          hitObj = ped;
        }
      }
    }

    // 3. Police Cars
    if (Array.isArray(ctx.policeCars)) {
      for (let i = 0; i < ctx.policeCars.length; i++) {
        const pc = ctx.policeCars[i];
        if (!pc || pc.dead || pc.exploded || pc.destroyed) continue;
        const tv = rayVehicleOBB(_ro, _rd, pc, bestT);
        if (tv > 0 && tv < bestT) {
          bestT = tv;
          hitKind = 'policeCar';
          hitObj = pc;
        }
      }
    }

    // 4. Traffic & Player Vehicles (including Armored Cash Van)
    if (Array.isArray(ctx.vehicles)) {
      for (let i = 0; i < ctx.vehicles.length; i++) {
        const v = ctx.vehicles[i];
        if (!v || v === P.inCar || v === P.car || v.dead || v.exploded || v.destroyed) continue;
        const tv = rayVehicleOBB(_ro, _rd, v, bestT);
        if (tv > 0 && tv < bestT) {
          bestT = tv;
          hitKind = 'vehicle';
          hitObj = v;
        }
      }
    }

    // 5. Police Helicopter
    const heli = ctx.heli;
    if (heli && (heli.active || heli.mesh?.visible) && !heli.destroyed) {
      const hx = heli.x ?? heli.mesh?.position?.x ?? 0;
      const hy = heli.y ?? heli.mesh?.position?.y ?? 32;
      const hz = heli.z ?? heli.mesh?.position?.z ?? 0;
      _v1.set(hx, hy, hz);
      const th = raySphereHit(_ro, _rd, _v1, 3.5, bestT);
      if (th > 0 && th < bestT) {
        bestT = th;
        hitKind = 'heli';
        hitObj = heli;
      }
    }

    // 6. Smashable Display Cases (supports both store.cases[] and flat case objects)
    if (Array.isArray(ctx.caseStores)) {
      for (let i = 0; i < ctx.caseStores.length; i++) {
        const item = ctx.caseStores[i];
        if (!item) continue;
        if (Array.isArray(item.cases)) {
          for (let j = 0; j < item.cases.length; j++) {
            const c = item.cases[j];
            if (!c || c.smashed || c.broken) continue;
            const hw = (c.w || 1.6) * 0.5;
            const hd = (c.d || 0.9) * 0.5;
            const tc = rayAABBHit(_ro, _rd, c.x - hw, c.x + hw, c.minY ?? 0.35, c.maxY ?? 1.55, c.z - hd, c.z + hd, bestT);
            if (tc > 0 && tc < bestT) {
              bestT = tc;
              hitKind = 'case';
              hitObj = c;
              hitSub = item;
            }
          }
        } else if (!item.smashed && !item.broken && item.x !== undefined && item.z !== undefined) {
          const hw = (item.w || 1.6) * 0.5;
          const hd = (item.d || 0.9) * 0.5;
          const tc = rayAABBHit(_ro, _rd, item.x - hw, item.x + hw, item.minY ?? 0.35, item.maxY ?? 1.55, item.z - hd, item.z + hd, bestT);
          if (tc > 0 && tc < bestT) {
            bestT = tc;
            hitKind = 'case';
            hitObj = item;
            hitSub = null;
          }
        }
      }
    }

    // 7. Explosive Fuel Pumps
    if (Array.isArray(ctx.fuelPumps)) {
      for (let i = 0; i < ctx.fuelPumps.length; i++) {
        const fp = ctx.fuelPumps[i];
        if (!fp || fp.exploded || fp.destroyed || fp.dead) continue;
        const tf = rayAABBHit(_ro, _rd, fp.x - 0.65, fp.x + 0.65, 0, 2.35, fp.z - 0.65, fp.z + 0.65, bestT);
        if (tf > 0 && tf < bestT) {
          bestT = tf;
          hitKind = 'pump';
          hitObj = fp;
        }
      }
    }

    // Impact world point & HDR bullet tracer
    _hitPt.copy(_ro).addScaledVector(_rd, bestT);
    emitTracer(
      ctx,
      _muzzlePos.x,
      _muzzlePos.y,
      _muzzlePos.z,
      _hitPt.x,
      _hitPt.y,
      _hitPt.z,
      w.tracerCol || 0xfde047
    );

    // Resolve impact by target kind
    if (hitKind === 'enemy' && hitObj) {
      const mult = isHeadshot ? 2.5 : isLegHit ? 0.85 : 1.0;
      const finalDmg = Math.round(baseDmg * mult);
      damageFootEnemy(ctx, hitObj, finalDmg, isHeadshot, _hitPt.clone(), _rd.clone());
      ctx.callbacks?.triggerHitmarker?.(isHeadshot || hitObj.dead);
    } else if (hitKind === 'ped' && hitObj) {
      knockdownPedestrian(ctx, hitObj, _rd.x * 9, _rd.z * 9, 14, true);
      emitImpactFX(ctx, _hitPt.x, _hitPt.y, _hitPt.z, _rd.x, _rd.y, _rd.z, 'blood');
      ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xef4444, 7, 4.2);
      ctx.callbacks?.triggerHitmarker?.(false);
      ctx.callbacks?.triggerWanted?.(1);
    } else if ((hitKind === 'vehicle' || hitKind === 'policeCar') && hitObj) {
      emitImpactFX(ctx, _hitPt.x, _hitPt.y, _hitPt.z, _rd.x, _rd.y, _rd.z, 'spark');
      ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xfbbf24, 7, 5.5);
      ctx.callbacks?.triggerHitmarker?.(false);
      ctx.callbacks?.popDmg?.(_hitPt.x, _hitPt.y + 0.35, _hitPt.z, Math.round(baseDmg), false);

      if (hitObj.hp === undefined) hitObj.hp = hitObj.spec?.hp ?? 140;
      hitObj.hp -= baseDmg;

      const isArmoredVan =
        hitObj.spec?.id === 'armored' ||
        hitObj.id === 'armored' ||
        hitObj.specId === 'armored' ||
        hitObj.spec?.kind === 'van' ||
        hitObj.kind === 'van' ||
        hitObj.isArmoredVan;

      if (isArmoredVan) {
        hitObj.dmgSpillAcc = (hitObj.dmgSpillAcc || 0) + baseDmg;
        hitObj.bagsDropped = hitObj.bagsDropped || 0;
        if (hitObj.dmgSpillAcc >= 58 && hitObj.bagsDropped < 3) {
          hitObj.dmgSpillAcc = 0;
          hitObj.bagsDropped++;
          spawnArmoredVanCashDrop(ctx, hitObj);
        }
      }

      if (hitKind === 'policeCar') {
        ctx.callbacks?.triggerWanted?.(Math.max(2, P.wanted || 0));
      }

      if (hitObj.hp <= 0 && !hitObj.exploded && !hitObj.destroyed) {
        hitObj.hp = 0;
        hitObj.exploded = true;
        hitObj.destroyed = true;
        if (isArmoredVan && (hitObj.bagsDropped || 0) < 2) {
          spawnArmoredVanCashDrop(ctx, hitObj);
        }
        const vx = hitObj.x ?? hitObj.mesh?.position?.x ?? _hitPt.x;
        const vy = (hitObj.y ?? 0) + 0.9;
        const vz = hitObj.z ?? hitObj.mesh?.position?.z ?? _hitPt.z;
        ctx.callbacks?.triggerExplosion?.(vx, vy, vz, 8.5, 165, true);
      }
    } else if (hitKind === 'heli' && hitObj) {
      emitImpactFX(ctx, _hitPt.x, _hitPt.y, _hitPt.z, _rd.x, _rd.y, _rd.z, 'spark');
      ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xfbbf24, 10, 7.0);
      ctx.callbacks?.triggerHitmarker?.(true);
      ctx.callbacks?.popDmg?.(_hitPt.x, _hitPt.y, _hitPt.z, Math.round(baseDmg), false);

      if (hitObj.hp === undefined) hitObj.hp = hitObj.maxHp || 240;
      hitObj.hp -= baseDmg;

      if (hitObj.hp <= 0) {
        const hx = hitObj.x ?? hitObj.mesh?.position?.x ?? _hitPt.x;
        const hy = hitObj.y ?? hitObj.mesh?.position?.y ?? _hitPt.y;
        const hz = hitObj.z ?? hitObj.mesh?.position?.z ?? _hitPt.z;

        hitObj.active = false;
        hitObj.hp = hitObj.maxHp || 240;
        hitObj.cooldown = 35;
        hitObj.respawnTimer = 35;
        hitObj.downTimer = 35;
        if (hitObj.mesh) hitObj.mesh.visible = false;
        if (hitObj.spotlight) hitObj.spotlight.visible = false;

        P.cash = (P.cash || 0) + 15000;
        ctx.callbacks?.triggerExplosion?.(hx, hy, hz, 12.5, 220, true);
        ctx.callbacks?.spawnParticles?.(hx, hy, hz, 0xf97316, 28, 12);
        ctx.callbacks?.showBanner?.('HELICOPTER DOWN // +$15,000', '警察ヘリを撃墜した！ 撃墜ボーナス +$15,000 獲得');
        ctx.callbacks?.addToast?.('🚁 警察ヘリ撃墜ボーナス +$15,000 獲得！', 'loot');
      }
    } else if (hitKind === 'case' && hitObj) {
      ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xbae6fd, 10, 4.8);
      callSFX(ctx, ['glass', 'glassShatter', 'shatter']);
      if (typeof ctx.callbacks?.smashDisplayCase === 'function') {
        ctx.callbacks.smashDisplayCase(hitObj, hitSub);
      } else {
        hitObj.smashed = true;
        hitObj.broken = true;
        if (hitObj.glassMesh) hitObj.glassMesh.visible = false;
      }
    } else if (hitKind === 'pump' && hitObj) {
      emitImpactFX(ctx, _hitPt.x, _hitPt.y, _hitPt.z, _rd.x, _rd.y, _rd.z, 'spark');
      ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xf97316, 10, 6.0);
      hitObj.hp = (hitObj.hp ?? 28) - baseDmg;
      if (hitObj.hp <= 0) {
        if (typeof ctx.callbacks?.detonateFuelPump === 'function') {
          ctx.callbacks.detonateFuelPump(hitObj);
        } else {
          hitObj.exploded = true;
          ctx.callbacks?.triggerExplosion?.(hitObj.x, 1.1, hitObj.z, 11.0, 220, true);
        }
      }
    } else if (bestT < 164) {
      emitImpactFX(ctx, _hitPt.x, _hitPt.y, _hitPt.z, _rd.x, _rd.y, _rd.z, 'spark');
      ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xfef08a, 4, 3.6);
    }
  }

  if ((P.ammo[wIdx] ?? 0) === 0 && (P.reserve[wIdx] ?? 0) > 0) {
    startReload(ctx);
  }

  return true;
}

// ============================================================================
// 4. TACTICAL FOOT ENEMIES (LSPD, SWAT, SECURITY)
// ============================================================================
export function spawnFootEnemy(ctx, kind = 'cop', x = 0, z = 0) {
  ctx.enemiesFoot = ctx.enemiesFoot || [];
  const k = (kind || 'cop').toLowerCase();

  const isSwat = k === 'swat';
  const isGuard = k === 'guard' || k === 'security';

  const wepIdx = isSwat ? (Math.random() < 0.3 ? 2 : 3) : isGuard ? (Math.random() < 0.4 ? 1 : 0) : 0;
  const maxHp = isSwat ? 185 : isGuard ? 115 : 100;

  const rig = createCharacterRig(ctx, {
    role: isSwat ? 'swat' : isGuard ? 'guard' : 'cop',
    hasGun: true,
    weaponIdx: wepIdx
  });

  const ent = {
    kind: isSwat ? 'swat' : isGuard ? 'guard' : 'cop',
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.random() * Math.PI * 2,
    hp: maxHp,
    maxHp,
    dead: false,
    deathTimer: 0,
    fallSign: 1,
    hitStagger: 0,
    wepIdx,
    moveSpd: isSwat ? 5.4 : isGuard ? 4.5 : 4.9,
    bulletDmg: isSwat ? 10 : isGuard ? 8 : 7,
    fireRateMin: isSwat ? 0.36 : 0.78,
    fireRateMax: isSwat ? 0.68 : 1.25,
    shootTimer: 0.45 + Math.random() * 0.75,
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    strafeTimer: 1.4 + Math.random() * 1.8,
    hostile: !isGuard,
    rig,
    mesh: rig.root
  };

  resolveCircleWalls(ctx, ent, 0.48, false);
  rig.root.position.set(ent.x, 0, ent.z);
  rig.root.rotation.y = ent.yaw;
  if (ctx.scene) ctx.scene.add(rig.root);

  ctx.enemiesFoot.push(ent);
  return ent;
}

export function damageFootEnemy(ctx, enemy, dmg, isHeadshot = false, hitPoint = null, hitDir = null) {
  if (!enemy || enemy.dead) return;

  enemy.hp -= dmg;
  enemy.hostile = true;
  enemy.hitStagger = 0.18;

  const hx = hitPoint ? hitPoint.x : enemy.x;
  const hy = hitPoint ? hitPoint.y : (enemy.y || 0) + 1.35;
  const hz = hitPoint ? hitPoint.z : enemy.z;

  ctx.callbacks?.spawnParticles?.(
    hx,
    hy,
    hz,
    isHeadshot ? 0xfacc15 : 0xef4444,
    isHeadshot ? 13 : 8,
    isHeadshot ? 5.8 : 4.2
  );
  ctx.callbacks?.popDmg?.(hx, hy + 0.18, hz, Math.round(dmg), !!isHeadshot);

  if (hitDir) {
    enemy.vx += hitDir.x * 2.6;
    enemy.vz += hitDir.z * 2.6;
  }

  if (enemy.hp <= 0) {
    enemy.hp = 0;
    enemy.dead = true;
    enemy.deathTimer = 6.5;
    enemy.vy = 2.6;
    enemy.fallSign = -1;

    if (hitDir && (hitDir.x * hitDir.x + hitDir.z * hitDir.z) > 1e-4) {
      enemy.vx = hitDir.x * 5.8;
      enemy.vz = hitDir.z * 5.8;
      enemy.yaw = Math.atan2(hitDir.x, hitDir.z);
    }

    callSFX(ctx, ['bodyThud', 'thud'], 0.85);
    if (ctx.player) ctx.player.kills = (ctx.player.kills || 0) + 1;

    if (enemy.kind === 'cop' || enemy.kind === 'swat') {
      ctx.callbacks?.triggerWanted?.(enemy.kind === 'swat' ? 3 : 2);
    } else {
      ctx.callbacks?.triggerWanted?.(1);
    }

    // 35% chance to drop a tactical cash bundle
    if (Math.random() < 0.35 && ctx.scene) {
      const S = getShared();
      ctx.cashDrops = ctx.cashDrops || [];
      const bag = new THREE.Mesh(S.cashBagGeo, S.cashBagMat);
      bag.scale.setScalar(0.65);
      bag.position.set(enemy.x, 0.16, enemy.z);
      ctx.scene.add(bag);
      ctx.cashDrops.push({
        mesh: bag,
        x: enemy.x,
        y: 0.16,
        z: enemy.z,
        val: enemy.kind === 'swat' ? 850 : 400
      });
    }
  }
}

// ============================================================================
// 5. PEDESTRIAN CROWD SPAWNING & SIDEWALK PLACEMENT
// ============================================================================
function pickSidewalkSpawn(ctx, aroundX = 0, aroundZ = 0, minDist = 0, maxDist = 340) {
  const sidewalkOffset = ROAD_W * 0.5 + 2.2; // 14.2m from avenue center = squarely on raised sidewalk

  for (let attempt = 0; attempt < 24; attempt++) {
    const roadCoord = ROAD_COORDS[Math.floor(Math.random() * ROAD_COORDS.length)];
    const side = Math.random() < 0.5 ? -1 : 1;
    const along = (Math.random() * 2 - 1) * (CITY_HALF - 18);
    const axis = Math.random() < 0.5 ? 'x' : 'z';

    const sx = axis === 'x' ? along : roadCoord + side * sidewalkOffset;
    const sz = axis === 'z' ? along : roadCoord + side * sidewalkOffset;

    const d = Math.hypot(sx - aroundX, sz - aroundZ);
    if (d < minDist || d > maxDist) continue;

    // Ensure point isn't inside a building collider
    let blocked = false;
    const walls = ctx?.walls || [];
    for (let i = 0; i < walls.length; i++) {
      const b = walls[i];
      if (b.active === false) continue;
      if (sx > b.minX - 0.7 && sx < b.maxX + 0.7 && sz > b.minZ - 0.7 && sz < b.maxZ + 0.7) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      return { x: sx, z: sz, axis, dir: Math.random() < 0.5 ? 1 : -1 };
    }
  }

  return { x: ROAD_COORDS[3] + 14.2, z: 28, axis: 'z', dir: 1 };
}

function knockdownPedestrian(ctx, ped, hitVx, hitVz, impactSpd = 14, lethal = false) {
  if (!ped || ped.dead) return;
  let dx = hitVx;
  let dz = hitVz;
  let len = Math.hypot(dx, dz);
  if (len < 1e-4) {
    dx = Math.random() - 0.5;
    dz = Math.random() - 0.5;
    len = Math.hypot(dx, dz) || 1;
  }
  dx /= len;
  dz /= len;

  const spd = THREE.MathUtils.clamp((impactSpd || 13) * 0.65, 6.5, 20.0);
  ped.vx = dx * spd;
  ped.vz = dz * spd;
  ped.vy = THREE.MathUtils.clamp(4.4 + (impactSpd || 12) * 0.14, 4.5, 7.6);
  ped.y = Math.max(ped.y || 0, 0.22);
  ped.yaw = Math.atan2(dx, dz);

  ped.ragdollTotal = 2.4;
  ped.ragdollTimer = 2.4;
  ped.ragdollBounced = false;
  ped.rollSign = Math.random() < 0.5 ? 1 : -1;

  if (lethal || impactSpd > 24) {
    ped.dead = true;
    ped.deathTimer = 5.5;
  } else {
    ped.panic = true;
    ped.panicTimer = 10.0;
  }

  callSFX(ctx, ['bodyThud', 'thud'], 0.85);
  ctx.callbacks?.spawnParticles?.(ped.x, 0.85, ped.z, lethal ? 0xef4444 : 0xe2e8f0, 9, 4.0);
}

export function spawnPedestrians(ctx, count = 28) {
  ctx.peds = ctx.peds || [];
  const px = ctx.player?.x ?? 0;
  const pz = ctx.player?.z ?? 0;

  for (let i = 0; i < count; i++) {
    const sp = pickSidewalkSpawn(ctx, px, pz, 12, 220);
    const rig = createCharacterRig(ctx, {
      role: 'civ',
      hasGun: false
    });

    // Subtle natural height variation
    const hScale = 0.94 + Math.random() * 0.11;
    rig.bodyPivot.scale.setScalar(hScale);

    const yaw = sp.axis === 'x'
      ? (sp.dir > 0 ? -Math.PI / 2 : Math.PI / 2)
      : (sp.dir > 0 ? Math.PI : 0);

    const ped = {
      x: sp.x,
      y: 0,
      z: sp.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw,
      axis: sp.axis,
      dir: sp.dir,
      walkSpd: 1.45 + Math.random() * 0.68,
      turnCooldown: 2 + Math.random() * 6,
      panic: false,
      panicTimer: 0,
      ragdollTimer: 0,
      ragdollTotal: 2.4,
      ragdollBounced: false,
      rollSign: 1,
      dead: false,
      deathTimer: 0,
      hit: false,
      rig,
      mesh: rig.root,
      triggerRagdoll(hvx, hvz, spd) {
        knockdownPedestrian(ctx, ped, hvx, hvz, spd, spd > 24);
      }
    };

    rig.root.position.set(ped.x, 0, ped.z);
    rig.root.rotation.y = ped.yaw;
    if (ctx.scene) ctx.scene.add(rig.root);
    ctx.peds.push(ped);
  }

  return ctx.peds;
}

// ============================================================================
// 6. CROWD LIFE, RAGDOLL RECOVERY & TACTICAL ENEMY AI LOOP
// ============================================================================
function checkFastVehicleHitOnEnt(ctx, ent, radius = 1.45) {
  const checkCar = (car, isPlayerCar) => {
    if (!car || car.dead || car.exploded) return false;
    const cvx = car.vx ?? 0;
    const cvz = car.vz ?? 0;
    const spd = Math.hypot(cvx, cvz);
    if (spd < 5.5) return false;
    const cx = car.x ?? car.mesh?.position?.x ?? 0;
    const cz = car.z ?? car.mesh?.position?.z ?? 0;
    const dx = ent.x - cx;
    const dz = ent.z - cz;
    if (dx * dx + dz * dz < radius * radius) {
      return { cvx, cvz, spd, isPlayerCar };
    }
    return null;
  };

  const P = ctx.player;
  const pCar = P?.inCar || P?.car;
  if (pCar && typeof pCar === 'object') {
    const hit = checkCar(pCar, true);
    if (hit) return hit;
  }
  if (Array.isArray(ctx.policeCars)) {
    for (let i = 0; i < ctx.policeCars.length; i++) {
      const hit = checkCar(ctx.policeCars[i], false);
      if (hit) return hit;
    }
  }
  return null;
}

export function updateFootEnemiesAndPeds(ctx, dt, now = 0) {
  const P = ctx?.player;
  if (!P) return;

  const targetCar = (P.inCar && typeof P.inCar === 'object')
    ? P.inCar
    : (P.car && typeof P.car === 'object' ? P.car : null);
  const tx = targetCar ? (targetCar.x ?? P.x) : P.x;
  const tz = targetCar ? (targetCar.z ?? P.z) : P.z;

  // --------------------------------------------------------------------------
  // A. Update Tactical Armed Enemies
  // --------------------------------------------------------------------------
  if (Array.isArray(ctx.enemiesFoot)) {
    for (let i = ctx.enemiesFoot.length - 1; i >= 0; i--) {
      const e = ctx.enemiesFoot[i];
      if (!e || !e.rig) {
        ctx.enemiesFoot.splice(i, 1);
        continue;
      }

      // Dead enemy ragdoll fall & cleanup
      if (e.dead) {
        e.deathTimer -= dt;
        e.vy = (e.vy || 0) - 18.0 * dt;
        e.y = (e.y || 0) + e.vy * dt;
        e.x += (e.vx || 0) * dt;
        e.z += (e.vz || 0) * dt;
        resolveCircleWalls(ctx, e, 0.45, false);

        if (e.y <= 0) {
          e.y = 0;
          e.vy = 0;
          const drag = Math.exp(-6.5 * dt);
          e.vx *= drag;
          e.vz *= drag;
        }

        e.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(
          e.rig.bodyPivot.rotation.x,
          -Math.PI / 2 + 0.08,
          Math.min(1, dt * 8.5)
        );
        e.rig.bodyPivot.position.y = THREE.MathUtils.lerp(e.rig.bodyPivot.position.y, 0.14, Math.min(1, dt * 8));
        const sink = e.deathTimer < 0.8 ? (0.8 - e.deathTimer) * 0.45 : 0;
        e.rig.root.position.set(e.x, e.y - sink, e.z);
        e.rig.root.rotation.y = e.yaw;
        e.rig.setAnimState('idle', 0.4);
        e.rig.mixer.update(dt);

        if (e.deathTimer <= 0) {
          if (ctx.scene) ctx.scene.remove(e.rig.root);
          ctx.enemiesFoot.splice(i, 1);
        }
        continue;
      }

      // Fast car ramming check on foot enemies
      const ramHit = checkFastVehicleHitOnEnt(ctx, e, 1.55);
      if (ramHit) {
        damageFootEnemy(
          ctx,
          e,
          Math.round(ramHit.spd * 6.5),
          false,
          new THREE.Vector3(e.x, 1.0, e.z),
          new THREE.Vector3(ramHit.cvx / ramHit.spd, 0.15, ramHit.cvz / ramHit.spd)
        );
        continue;
      }

      const dx = tx - e.x;
      const dz = tz - e.z;
      const dist = Math.hypot(dx, dz) || 0.001;

      // Despawn far pursuit cops so city stays brisk
      if (dist > 195 && e.kind !== 'guard') {
        if (ctx.scene) ctx.scene.remove(e.rig.root);
        ctx.enemiesFoot.splice(i, 1);
        continue;
      }

      if (e.hitStagger > 0) e.hitStagger = Math.max(0, e.hitStagger - dt);

      const engaged = (P.wanted > 0 && (e.kind === 'cop' || e.kind === 'swat')) || (e.kind === 'guard' && (e.hostile || P.wanted > 0));
      const hasLOS = dist < 82 && hasCityLOS(ctx, e.x, e.z, tx, tz, 82);

      let wishVx = 0;
      let wishVz = 0;

      if (engaged && !P.dead && !P.busted) {
        const dirX = dx / dist;
        const dirZ = dz / dist;
        const perpX = -dirZ * e.strafeDir;
        const perpZ = dirX * e.strafeDir;

        e.strafeTimer -= dt;
        if (e.strafeTimer <= 0) {
          e.strafeTimer = 1.5 + Math.random() * 2.0;
          e.strafeDir *= -1;
        }

        if (!hasLOS || dist > 23) {
          // Close distance toward player, adding slight flank offset
          wishVx = (dirX * 0.92 + perpX * 0.28) * e.moveSpd;
          wishVz = (dirZ * 0.92 + perpZ * 0.28) * e.moveSpd;
        } else if (dist < 9.0) {
          // Backpedal & strafe
          wishVx = (-dirX * 0.55 + perpX * 0.75) * (e.moveSpd * 0.68);
          wishVz = (-dirZ * 0.55 + perpZ * 0.75) * (e.moveSpd * 0.68);
        } else {
          // Tactical strafing at combat range
          wishVx = perpX * (e.moveSpd * 0.62);
          wishVz = perpZ * (e.moveSpd * 0.62);
        }

        const aimYaw = Math.atan2(-dirX, -dirZ);
        e.yaw = lerpAngle(e.yaw, aimYaw, Math.min(1, dt * 11));

        // Enemy Tactical Shooting
        if (hasLOS && dist < 66 && e.hitStagger <= 0) {
          e.shootTimer -= dt;
          if (e.shootTimer <= 0) {
            e.shootTimer = e.fireRateMin + Math.random() * (e.fireRateMax - e.fireRateMin);

            e.rig.root.updateMatrixWorld(true);
            e.rig.muzzleTip.getWorldPosition(_muzzlePos);
            e.rig.triggerMuzzleFlash();
            callSFX(ctx, ['enemyShot', 'gunshot', 'shoot'], e.kind === 'swat' ? 'ar' : 'pistol', e.wepIdx);

            // Aim at player chest with fair dodgeable spread
            const playerMovingSpd = targetCar
              ? Math.hypot(targetCar.vx || 0, targetCar.vz || 0)
              : Math.hypot(P.vx || 0, P.vz || 0);
            const spread = 0.052 + Math.min(0.065, playerMovingSpd * 0.0025);

            const targetY = targetCar ? 0.95 : (P.y || 0) + (P.ragdollTimer > 0 ? 0.35 : 1.18);
            _rd.set(tx - _muzzlePos.x, targetY - _muzzlePos.y, tz - _muzzlePos.z).normalize();
            _rd.x += (Math.random() - 0.5) * spread * 2;
            _rd.y += (Math.random() - 0.5) * spread * 1.4;
            _rd.z += (Math.random() - 0.5) * spread * 2;
            _rd.normalize();

            let shotT = findWorldWallDist(ctx, _muzzlePos, _rd, 85);
            let hitPlayer = false;

            if (targetCar) {
              const tv = rayVehicleOBB(_muzzlePos, _rd, targetCar, shotT);
              if (tv > 0 && tv < shotT) {
                shotT = tv;
                hitPlayer = true;
              }
            } else {
              _v1.set(P.x, (P.y || 0) + 1.05, P.z);
              const tp = raySphereHit(_muzzlePos, _rd, _v1, 0.50, shotT);
              if (tp > 0 && tp < shotT) {
                shotT = tp;
                hitPlayer = true;
              }
            }

            _hitPt.copy(_muzzlePos).addScaledVector(_rd, shotT);
            emitTracer(
              ctx,
              _muzzlePos.x,
              _muzzlePos.y,
              _muzzlePos.z,
              _hitPt.x,
              _hitPt.y,
              _hitPt.z,
              e.kind === 'swat' ? 0xfbbf24 : 0xfca5a5
            );

            if (hitPlayer) {
              if (targetCar) {
                ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xfbbf24, 4, 4.0);
                if (targetCar.hp !== undefined) targetCar.hp = Math.max(0, targetCar.hp - e.bulletDmg * 0.7);
              } else {
                applyFallbackPlayerDamage(ctx, e.bulletDmg);
                ctx.callbacks?.spawnParticles?.(_hitPt.x, _hitPt.y, _hitPt.z, 0xef4444, 5, 3.5);
              }
            }
          }
        }
      }

      e.vx = THREE.MathUtils.lerp(e.vx, wishVx, Math.min(1, dt * 8));
      e.vz = THREE.MathUtils.lerp(e.vz, wishVz, Math.min(1, dt * 8));
      const prevX = e.x;
      const prevZ = e.z;
      e.x += e.vx * dt;
      e.z += e.vz * dt;
      resolveCircleWalls(ctx, e, 0.48, false);

      // Flip strafe if corner-blocked against wall
      if (Math.hypot(wishVx, wishVz) > 1.5 && Math.hypot(e.x - prevX, e.z - prevZ) < 0.2 * dt) {
        e.strafeDir *= -1;
      }

      const spd = Math.hypot(e.vx, e.vz);
      if (spd < 0.4) e.rig.setAnimState('idle', 1);
      else if (spd < 3.6) e.rig.setAnimState('walk', spd / 2.8);
      else e.rig.setAnimState('run', spd / 5.2);

      e.rig.root.position.set(e.x, e.y || 0, e.z);
      e.rig.root.rotation.y = e.yaw;
      e.rig.mixer.update(dt);
    }
  }

  // --------------------------------------------------------------------------
  // B. Update Pedestrian Crowd (Sidewalk Strolling, Panic & Vehicle Ragdoll)
  // --------------------------------------------------------------------------
  if (Array.isArray(ctx.peds)) {
    for (let i = 0; i < ctx.peds.length; i++) {
      const p = ctx.peds[i];
      if (!p || !p.rig) continue;

      // Support external vehicle hit flag (if vehicles.js sets p.hit = true without ragdollTimer)
      if (p.hit && p.ragdollTimer <= 0 && !p.dead) {
        p.hit = false;
        knockdownPedestrian(ctx, p, p.vx || 0, p.vz || 0, Math.hypot(p.vx || 0, p.vz || 0) || 14, false);
      }

      // Also check fast-vehicle impact defensively
      if (p.ragdollTimer <= 0 && !p.dead) {
        const carHit = checkFastVehicleHitOnEnt(ctx, p, 1.48);
        if (carHit) {
          knockdownPedestrian(ctx, p, carHit.cvx, carHit.cvz, carHit.spd, carHit.spd > 25);
          if (carHit.isPlayerCar) {
            ctx.callbacks?.triggerWanted?.(1);
            panicNearbyPedsAndIntimidateClerks(ctx, p.x, p.z);
          }
        }
      }

      // Dead pedestrian fade & respawn on distant sidewalk so city stays lively
      if (p.dead) {
        p.deathTimer -= dt;
        p.vy = (p.vy || 0) - 18.2 * dt;
        p.y = (p.y || 0) + p.vy * dt;
        p.x += (p.vx || 0) * dt;
        p.z += (p.vz || 0) * dt;
        resolveCircleWalls(ctx, p, 0.44, false);

        if (p.y <= 0) {
          p.y = 0;
          if (p.vy < -2.5) {
            p.vy = -p.vy * 0.28;
            p.vx *= 0.65;
            p.vz *= 0.65;
          } else {
            p.vy = 0;
            p.vx *= Math.exp(-6 * dt);
            p.vz *= Math.exp(-6 * dt);
          }
        }

        p.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(p.rig.bodyPivot.rotation.x, -Math.PI / 2 + 0.08, Math.min(1, dt * 8));
        p.rig.bodyPivot.rotation.z = THREE.MathUtils.lerp(p.rig.bodyPivot.rotation.z, (p.rollSign || 1) * 0.15, Math.min(1, dt * 6));
        p.rig.bodyPivot.position.y = 0.14;
        p.rig.root.position.set(p.x, p.y, p.z);
        p.rig.root.rotation.y = p.yaw;
        p.rig.setAnimState('idle', 0.4);
        p.rig.mixer.update(dt);

        if (p.deathTimer <= 0) {
          const sp = pickSidewalkSpawn(ctx, tx, tz, 75, 165);
          p.dead = false;
          p.ragdollTimer = 0;
          p.panic = false;
          p.x = sp.x;
          p.y = 0;
          p.z = sp.z;
          p.vx = 0;
          p.vy = 0;
          p.vz = 0;
          p.axis = sp.axis;
          p.dir = sp.dir;
          p.rig.bodyPivot.rotation.set(0, 0, 0);
          p.rig.bodyPivot.position.set(0, 0, 0);
          p.rig.raiseHands(false);
        }
        continue;
      }

      // Multi-stage Pedestrian Vehicle-Impact Ragdoll & Get-Up Recovery
      if (p.ragdollTimer > 0) {
        p.ragdollTimer = Math.max(0, p.ragdollTimer - dt);
        const elapsed = (p.ragdollTotal || 2.4) - p.ragdollTimer;
        const bp = p.rig.bodyPivot;

        if (elapsed <= 0.7) {
          p.vy -= 18.2 * dt;
          p.y += p.vy * dt;
          p.x += p.vx * dt;
          p.z += p.vz * dt;
          resolveCircleWalls(ctx, p, 0.45, false);

          const u = clamp01(elapsed / 0.7);
          bp.position.set(0, Math.sin(u * Math.PI) * 0.38 + 0.12 * u, 0);
          bp.rotation.x = THREE.MathUtils.lerp(-0.2, -Math.PI / 2 + 0.1, easeOutCubic(u));
          bp.rotation.z = (p.rollSign || 1) * Math.sin(u * Math.PI) * 0.75;

          if (p.y <= 0.22 && p.vy < 0) {
            if (!p.ragdollBounced) {
              p.ragdollBounced = true;
              p.y = 0.22;
              p.vy = Math.max(1.6, -p.vy * 0.34);
              p.vx *= 0.65;
              p.vz *= 0.65;
              ctx.callbacks?.spawnParticles?.(p.x, 0.1, p.z, 0xcbd5e1, 8, 3.0);
            } else {
              p.y = 0.06;
              p.vy = 0;
            }
          }
        } else if (elapsed <= 1.65) {
          p.vx *= Math.exp(-5.8 * dt);
          p.vz *= Math.exp(-5.8 * dt);
          p.x += p.vx * dt;
          p.z += p.vz * dt;
          resolveCircleWalls(ctx, p, 0.45, false);
          p.y = THREE.MathUtils.lerp(p.y, 0.04, Math.min(1, dt * 12));
          p.vy = 0;
          bp.rotation.x = -Math.PI / 2 + 0.1;
          bp.rotation.z = THREE.MathUtils.lerp(bp.rotation.z, 0, Math.min(1, dt * 6));
          bp.position.set(0, 0.14, 0);
        } else {
          p.vx *= Math.exp(-10 * dt);
          p.vz *= Math.exp(-10 * dt);
          p.y = THREE.MathUtils.lerp(p.y, 0, Math.min(1, dt * 12));
          const u = smoothstep01((elapsed - 1.65) / 0.75);
          bp.rotation.x = THREE.MathUtils.lerp(-Math.PI / 2 + 0.1, 0, u);
          bp.rotation.z = 0;
          bp.position.set(0, THREE.MathUtils.lerp(0.14, 0, u), 0);
        }

        if (p.ragdollTimer <= 0) {
          bp.rotation.set(0, 0, 0);
          bp.position.set(0, 0, 0);
          p.y = 0;
          p.vy = 0;
        }

        p.rig.setAnimState('idle', 0.6);
        p.rig.root.position.set(p.x, p.y, p.z);
        p.rig.root.rotation.y = p.yaw;
        p.rig.mixer.update(dt);
        continue;
      }

      // Reposition very far pedestrians into active streaming bubble around player
      const dPlayer = Math.hypot(p.x - tx, p.z - tz);
      if (dPlayer > 195) {
        const sp = pickSidewalkSpawn(ctx, tx, tz, 75, 165);
        p.x = sp.x;
        p.z = sp.z;
        p.axis = sp.axis;
        p.dir = sp.dir;
        p.panic = false;
      }

      // Panic fleeing vs calm sidewalk strolling
      let moveX = 0;
      let moveZ = 0;
      let spd = p.walkSpd;

      if (p.panic) {
        p.panicTimer -= dt;
        if (p.panicTimer <= 0) {
          p.panic = false;
          p.rig.raiseHands(false);
        } else {
          const awayX = p.x - tx;
          const awayZ = p.z - tz;
          const aLen = Math.hypot(awayX, awayZ) || 1;
          moveX = awayX / aLen;
          moveZ = awayZ / aLen;
          spd = 5.1;
          p.rig.raiseHands(dPlayer < 16 ? 0.85 : 0);
        }
      }

      if (!p.panic) {
        p.rig.raiseHands(false);
        moveX = p.axis === 'x' ? p.dir : 0;
        moveZ = p.axis === 'z' ? p.dir : 0;

        // Turn cleanly at city bounds or occasionally at intersections
        p.turnCooldown -= dt;
        if (Math.abs(p.x) > CITY_HALF + 8 || Math.abs(p.z) > CITY_HALF + 8) {
          p.dir *= -1;
          p.turnCooldown = 4.0;
        } else if (p.turnCooldown <= 0) {
          for (let r = 0; r < ROAD_COORDS.length; r++) {
            const rc = ROAD_COORDS[r];
            const coord = p.axis === 'x' ? p.x : p.z;
            if (Math.abs(Math.abs(coord - rc) - (ROAD_W * 0.5 + 2.2)) < 1.2 && Math.random() < 0.35) {
              p.axis = p.axis === 'x' ? 'z' : 'x';
              p.dir = Math.random() < 0.5 ? 1 : -1;
              p.turnCooldown = 6 + Math.random() * 6;
              break;
            }
          }
        }
      }

      p.vx = moveX * spd;
      p.vz = moveZ * spd;
      const oldX = p.x;
      const oldZ = p.z;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      resolveCircleWalls(ctx, p, 0.42, false);

      // Reverse direction if blocked by store/wall
      if (Math.hypot(p.x - oldX, p.z - oldZ) < spd * dt * 0.25) {
        p.dir *= -1;
        if (p.panic) {
          p.x += -moveZ * spd * dt;
          p.z += moveX * spd * dt;
          resolveCircleWalls(ctx, p, 0.42, false);
        }
      }

      const targetYaw = Math.atan2(-moveX, -moveZ);
      p.yaw = lerpAngle(p.yaw, targetYaw, Math.min(1, dt * 9));

      p.rig.setAnimState(p.panic ? 'run' : 'walk', p.panic ? 1.05 : p.walkSpd / 1.7);
      p.rig.root.position.set(p.x, 0, p.z);
      p.rig.root.rotation.y = p.yaw;
      p.rig.mixer.update(dt);
    }
  }
}

// ============================================================================
// 7. PARABOLIC GRENADE PROJECTILES & FALLBACK FX LOOP
// ============================================================================
function detonateGrenade(ctx, proj, ix, iy, iz) {
  if (proj.mesh && ctx.scene) ctx.scene.remove(proj.mesh);

  if (typeof ctx.callbacks?.triggerExplosion === 'function') {
    ctx.callbacks.triggerExplosion(ix, iy, iz, proj.blastRadius, proj.dmg, true);
    return;
  }

  // Defensive built-in blast fallback if triggerExplosion callback is not wired yet
  callSFX(ctx, ['explosion', 'explode', 'boom'], 1.0);
  ctx.screenShake = Math.max(ctx.screenShake || 0, 0.65);
  ctx.callbacks?.spawnParticles?.(ix, iy + 0.4, iz, 0xf97316, 28, 12);

  const r = proj.blastRadius || 9.5;
  if (Array.isArray(ctx.enemiesFoot)) {
    for (let i = 0; i < ctx.enemiesFoot.length; i++) {
      const e = ctx.enemiesFoot[i];
      if (!e || e.dead) continue;
      const d = Math.hypot(e.x - ix, e.z - iz);
      if (d < r) {
        const falloff = 1 - (d / r) * 0.65;
        _v1.set(e.x - ix, 0.4, e.z - iz).normalize();
        damageFootEnemy(ctx, e, Math.round(proj.dmg * falloff), false, new THREE.Vector3(e.x, 1.1, e.z), _v1);
      }
    }
  }
}

export function updateProjectiles(ctx, dt) {
  // Update XM25 parabolic grenades
  if (Array.isArray(ctx?.projectiles)) {
    for (let i = ctx.projectiles.length - 1; i >= 0; i--) {
      const proj = ctx.projectiles[i];
      if (!proj) {
        ctx.projectiles.splice(i, 1);
        continue;
      }

      proj.life -= dt;
      proj.vy -= (proj.gravity || 13.5) * dt;

      const ox = proj.x;
      const oy = proj.y;
      const oz = proj.z;
      const nx = ox + proj.vx * dt;
      const ny = oy + proj.vy * dt;
      const nz = oz + proj.vz * dt;

      _ro.set(ox, oy, oz);
      _rd.set(nx - ox, ny - oy, nz - oz);
      const segLen = _rd.length();
      if (segLen > 1e-5) _rd.divideScalar(segLen);

      let hitT = segLen + 1;
      let impacted = false;

      // Ground check
      if (ny <= 0.12) {
        impacted = true;
        hitT = segLen;
      }

      // World walls
      if (segLen > 1e-5) {
        const tw = findWorldWallDist(ctx, _ro, _rd, segLen + 0.15);
        if (tw <= segLen) {
          hitT = tw;
          impacted = true;
        }

        // Vehicles & police cars
        const allVehLists = [ctx.vehicles, ctx.policeCars];
        for (let l = 0; l < allVehLists.length; l++) {
          const list = allVehLists[l];
          if (!Array.isArray(list)) continue;
          for (let j = 0; j < list.length; j++) {
            const v = list[j];
            if (!v || v === ctx.player?.inCar || v === ctx.player?.car) continue;
            const tv = rayVehicleOBB(_ro, _rd, v, hitT);
            if (tv > 0 && tv <= segLen) {
              hitT = tv;
              impacted = true;
            }
          }
        }

        // Helicopter
        const heli = ctx.heli;
        if (heli && (heli.active || heli.mesh?.visible) && !heli.destroyed) {
          _v1.set(heli.x ?? heli.mesh?.position?.x ?? 0, heli.y ?? heli.mesh?.position?.y ?? 32, heli.z ?? heli.mesh?.position?.z ?? 0);
          const th = raySphereHit(_ro, _rd, _v1, 3.6, hitT);
          if (th > 0 && th <= segLen) {
            hitT = th;
            impacted = true;
            heli.hp = 0;
            heli.active = false;
            heli.cooldown = 35;
            heli.respawnTimer = 35;
            if (heli.mesh) heli.mesh.visible = false;
            if (heli.spotlight) heli.spotlight.visible = false;
            if (ctx.player) ctx.player.cash = (ctx.player.cash || 0) + 15000;
            ctx.callbacks?.showBanner?.('HELICOPTER DOWN // +$15,000', '警察ヘリを撃墜した！ 撃墜ボーナス +$15,000 獲得');
          }
        }

        // Foot enemies direct contact
        if (Array.isArray(ctx.enemiesFoot)) {
          for (let j = 0; j < ctx.enemiesFoot.length; j++) {
            const e = ctx.enemiesFoot[j];
            if (!e || e.dead) continue;
            _v1.set(e.x, (e.y || 0) + 1.0, e.z);
            const te = raySphereHit(_ro, _rd, _v1, 0.55, hitT);
            if (te > 0 && te <= segLen) {
              hitT = te;
              impacted = true;
            }
          }
        }
      }

      if (impacted || proj.life <= 0) {
        const ix = impacted && hitT <= segLen ? ox + _rd.x * hitT : nx;
        const iy = Math.max(0.15, impacted && hitT <= segLen ? oy + _rd.y * hitT : ny);
        const iz = impacted && hitT <= segLen ? oz + _rd.z * hitT : nz;
        detonateGrenade(ctx, proj, ix, iy, iz);
        ctx.projectiles.splice(i, 1);
        continue;
      }

      proj.x = nx;
      proj.y = ny;
      proj.z = nz;

      if (proj.mesh) {
        proj.mesh.position.set(nx, ny, nz);
        _v1.set(nx + proj.vx, ny + proj.vy, nz + proj.vz);
        proj.mesh.lookAt(_v1);
      }

      // Smoke & ember trail
      proj.trailAcc += dt;
      if (proj.trailAcc >= 0.025) {
        proj.trailAcc = 0;
        ctx.callbacks?.spawnParticles?.(nx, ny, nz, 0x94a3b8, 2, 1.1);
      }
    }
  }

  // Update built-in fallback tracers/shells if active
  if (Array.isArray(ctx?._fallbackTracers)) {
    for (let i = ctx._fallbackTracers.length - 1; i >= 0; i--) {
      const t = ctx._fallbackTracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        ctx.scene?.remove(t.line);
        t.geo.dispose();
        t.mat.dispose();
        ctx._fallbackTracers.splice(i, 1);
      } else {
        t.mat.opacity = t.life / t.maxLife;
      }
    }
  }

  if (Array.isArray(ctx?._fallbackShells)) {
    for (let i = ctx._fallbackShells.length - 1; i >= 0; i--) {
      const s = ctx._fallbackShells[i];
      s.life -= dt;
      s.vy -= 14.0 * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      s.mesh.rotation.x += s.rx * dt;
      s.mesh.rotation.z += s.rz * dt;
      if (s.mesh.position.y <= 0.02) {
        s.mesh.position.y = 0.02;
        s.vy = Math.abs(s.vy) * 0.42;
        s.vx *= 0.65;
        s.vz *= 0.65;
      }
      if (s.life <= 0) {
        ctx.scene?.remove(s.mesh);
        ctx._fallbackShells.splice(i, 1);
      }
    }
  }

  if (Array.isArray(ctx?._impactBursts)) {
    for (let i = ctx._impactBursts.length - 1; i >= 0; i--) {
      const b = ctx._impactBursts[i];
      b.life -= dt;
      if (b.life <= 0) {
        ctx.scene?.remove(b.mesh);
        ctx._impactBursts.splice(i, 1);
        continue;
      }
      b.vy -= (b.gravity || 12) * dt;
      b.mesh.position.x += b.vx * dt;
      b.mesh.position.y += b.vy * dt;
      b.mesh.position.z += b.vz * dt;
      if (b.grow > 0) {
        b.mesh.scale.addScalar(b.grow * dt);
      } else if (b.isSpark) {
        _v1.set(b.mesh.position.x + b.vx, b.mesh.position.y + b.vy, b.mesh.position.z + b.vz);
        b.mesh.lookAt(_v1);
      }
    }
  }
}
