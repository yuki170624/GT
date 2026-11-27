// ============================================================================
// LOS METRO // V — Master Shared Configuration & Constants
// ============================================================================

export const CITY_HALF = 360;
export const ROAD_COORDS = [-360, -240, -120, 0, 120, 240, 360];
export const ROAD_W = 24;
export const BLOCK_SIZE = 96;
export const ALLEY_W = 8.8;

export const SAVE_KEY = 'los_metro_v_ultra_save_v2';

export const DISTRICTS = [
  { name: 'PILLBOX HILL // 金融中心街', en: 'PILLBOX HILL', minX: -130, maxX: 130, minZ: -130, maxZ: 130 },
  { name: 'VINEWOOD BLVD // ヴァインウッド大通り', en: 'VINEWOOD BLVD', minX: -380, maxX: 380, minZ: -380, maxZ: -130 },
  { name: 'VESPUCCI BEACH // ベスプッチ海岸通り', en: 'VESPUCCI BEACH', minX: -380, maxX: -130, minZ: -130, maxZ: 380 },
  { name: 'LITTLE SEOUL // リトル・ソウル裏路地街', en: 'LITTLE SEOUL', minX: -130, maxX: 130, minZ: 130, maxZ: 380 },
  { name: 'LA MESA // ラ・メサ工業・港湾地区', en: 'LA MESA', minX: 130, maxX: 380, minZ: -130, maxZ: 380 }
];

export function getDistrictAt(x, z) {
  for (const d of DISTRICTS) {
    if (x >= d.minX && x <= d.maxX && z >= d.minZ && z <= d.maxZ) return d;
  }
  return DISTRICTS[0];
}

export const WEAPONS = [
  {
    id: 'pistol',
    slot: 1,
    name: '9mm タクティカルピストル',
    shortName: 'PISTOL',
    dmg: 34,
    rpm: 420,
    mag: 15,
    maxRes: 180,
    reload: 1.05,
    spread: 0.010,
    adsSpread: 0.002,
    pellets: 1,
    auto: false,
    tracerCol: 0xfde047,
    recoil: 0.014,
    barrelLen: 0.42
  },
  {
    id: 'smg',
    slot: 2,
    name: 'MP9 タクティカルSMG',
    shortName: 'SMG',
    dmg: 22,
    rpm: 860,
    mag: 32,
    maxRes: 288,
    reload: 1.25,
    spread: 0.020,
    adsSpread: 0.006,
    pellets: 1,
    auto: true,
    tracerCol: 0x38bdf8,
    recoil: 0.011,
    barrelLen: 0.52
  },
  {
    id: 'shotgun',
    slot: 3,
    name: 'M870 コンバットショットガン',
    shortName: 'SHOTGUN',
    dmg: 24,
    rpm: 105,
    mag: 8,
    maxRes: 80,
    reload: 1.55,
    spread: 0.058,
    adsSpread: 0.034,
    pellets: 8,
    auto: false,
    tracerCol: 0xfb923c,
    recoil: 0.042,
    barrelLen: 0.74
  },
  {
    id: 'ar',
    slot: 4,
    name: 'M4A1 カービンライフル',
    shortName: 'CARBINE',
    dmg: 38,
    rpm: 680,
    mag: 30,
    maxRes: 270,
    reload: 1.45,
    spread: 0.012,
    adsSpread: 0.0025,
    pellets: 1,
    auto: true,
    tracerCol: 0xfbbf24,
    recoil: 0.016,
    barrelLen: 0.80
  },
  {
    id: 'heavy',
    slot: 5,
    name: 'XM25 グレネードランチャー',
    shortName: 'LAUNCHER',
    dmg: 185,
    rpm: 75,
    mag: 4,
    maxRes: 24,
    reload: 2.10,
    spread: 0.008,
    adsSpread: 0.003,
    pellets: 1,
    auto: false,
    explosive: true,
    blastRadius: 9.5,
    tracerCol: 0xef4444,
    recoil: 0.065,
    barrelLen: 0.86
  }
];

export const CAR_SPECS = {
  turismo: {
    id: 'turismo',
    name: 'GROTTI TURISMO R',
    price: 0,
    col: 0xc8102e,
    trim: 0x11141b,
    maxSpd: 68,
    accel: 38,
    brakeDecel: 48,
    grip: 9.8,
    highSpdUndersteer: 0.62,
    brakeTurnBoost: 0.48,
    driftGrip: 2.35,
    turn: 2.55,
    hp: 150,
    mass: 1.10,
    kind: 'ferrari'
  },
  comet: {
    id: 'comet',
    name: 'PFISTER COMET S2',
    price: 0,
    col: 0xeab308,
    trim: 0x11151c,
    maxSpd: 62,
    accel: 34,
    brakeDecel: 45,
    grip: 9.5,
    highSpdUndersteer: 0.60,
    brakeTurnBoost: 0.45,
    driftGrip: 2.40,
    turn: 2.50,
    hp: 135,
    mass: 1.05,
    kind: 'sports'
  },
  tuner: {
    id: 'tuner',
    name: 'ANNIS ELEGY RH8',
    price: 35000,
    col: 0x0284c7,
    trim: 0x0f131a,
    maxSpd: 65,
    accel: 37,
    brakeDecel: 47,
    grip: 10.2,
    highSpdUndersteer: 0.56,
    brakeTurnBoost: 0.50,
    driftGrip: 2.25,
    turn: 2.62,
    hp: 140,
    mass: 1.08,
    kind: 'sports'
  },
  kuruma: {
    id: 'kuruma',
    name: 'KARIN KURUMA (装甲)',
    price: 85000,
    col: 0x1e2430,
    trim: 0x090c10,
    maxSpd: 60,
    accel: 35,
    brakeDecel: 46,
    grip: 9.2,
    highSpdUndersteer: 0.58,
    brakeTurnBoost: 0.44,
    driftGrip: 2.50,
    turn: 2.40,
    hp: 340,
    mass: 1.75,
    kind: 'muscle'
  },
  hyper: {
    id: 'hyper',
    name: 'PEGASSI ZENTORNO X',
    price: 160000,
    col: 0xf97316,
    trim: 0x0b0d13,
    maxSpd: 76,
    accel: 44,
    brakeDecel: 52,
    grip: 10.6,
    highSpdUndersteer: 0.64,
    brakeTurnBoost: 0.52,
    driftGrip: 2.45,
    turn: 2.70,
    hp: 165,
    mass: 1.12,
    kind: 'ferrari'
  },
  suv: {
    id: 'suv',
    name: 'GALLIVANTER BALLER',
    price: 0,
    col: 0x1e293b,
    trim: 0x0f172a,
    maxSpd: 48,
    accel: 25,
    brakeDecel: 38,
    grip: 8.3,
    highSpdUndersteer: 0.68,
    brakeTurnBoost: 0.38,
    driftGrip: 2.75,
    turn: 2.12,
    hp: 175,
    mass: 1.55,
    kind: 'suv'
  },
  sedan: {
    id: 'sedan',
    name: 'UBERMACHT ORACLE',
    price: 0,
    col: 0xdbe2ea,
    trim: 0x1e293b,
    maxSpd: 47,
    accel: 24,
    brakeDecel: 40,
    grip: 8.7,
    highSpdUndersteer: 0.62,
    brakeTurnBoost: 0.42,
    driftGrip: 2.80,
    turn: 2.22,
    hp: 120,
    mass: 1.10,
    kind: 'sedan'
  },
  armored: {
    id: 'armored',
    name: 'GRUPPE SECHS 現金輸送車',
    price: 0,
    col: 0x1b365d,
    trim: 0x0f172a,
    maxSpd: 43,
    accel: 21,
    brakeDecel: 36,
    grip: 7.9,
    highSpdUndersteer: 0.70,
    brakeTurnBoost: 0.35,
    driftGrip: 3.10,
    turn: 1.92,
    hp: 260,
    mass: 2.25,
    kind: 'van'
  }
};

export const TIME_PRESETS = ['golden', 'noon', 'dusk', 'night'];
