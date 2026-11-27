// ============================================================================
// LOS METRO // V — Photorealistic WebGL2 PBR Graphics, HDRI IBL, Sky & PostFX
// ============================================================================
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// ----------------------------------------------------------------------------
// Procedural Fallback PBR Texture Generator (Zero-Crash Guarantee)
// ----------------------------------------------------------------------------
function createProceduralTexture(kind, channel = 'diff') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');

  if (channel === 'nor') {
    g.fillStyle = 'rgb(128,128,255)';
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < 1800; i++) {
      const x = (i * 73) % size;
      const y = (i * 137) % size;
      const nx = 120 + ((i * 29) % 17);
      const ny = 120 + ((i * 53) % 17);
      g.fillStyle = `rgb(${nx},${ny},252)`;
      g.fillRect(x, y, 2, 2);
    }
  } else if (channel === 'rough') {
    const base = kind === 'marble' ? 95 : kind === 'asphalt' ? 198 : 212;
    g.fillStyle = `rgb(${base},${base},${base})`;
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < 1400; i++) {
      const v = Math.max(30, Math.min(245, base - 24 + ((i * 41) % 48)));
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect((i * 89) % size, (i * 149) % size, 3, 3);
    }
  } else {
    const baseHex =
      kind === 'asphalt' ? '#2c3038' :
      kind === 'concrete' ? '#9fa3a8' :
      kind === 'brick' ? '#7d3b2e' : '#dcd8d0';
    g.fillStyle = baseHex;
    g.fillRect(0, 0, size, size);

    if (kind === 'brick') {
      g.strokeStyle = '#b5aca2';
      g.lineWidth = 2;
      const rows = 8;
      const cols = 4;
      const rh = size / rows;
      const cw = size / cols;
      for (let r = 0; r < rows; r++) {
        const y = r * rh;
        g.beginPath();
        g.moveTo(0, y);
        g.lineTo(size, y);
        g.stroke();
        const off = (r % 2) * (cw * 0.5);
        for (let c = 0; c <= cols; c++) {
          const x = (c * cw + off) % size;
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x, y + rh);
          g.stroke();
        }
      }
    } else {
      for (let i = 0; i < 2200; i++) {
        const alpha = 0.04 + ((i % 7) * 0.01);
        g.fillStyle = (i % 2 === 0) ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
        g.fillRect((i * 67) % size, (i * 113) % size, 2, 2);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = channel === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function loadWithTimeout(promiseFactory, timeoutMs = 14000, fallbackValue = null) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallbackValue);
      }
    }, timeoutMs);

    Promise.resolve()
      .then(() => promiseFactory())
      .then((res) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(res);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallbackValue);
        }
      });
  });
}

// ----------------------------------------------------------------------------
// Core Asset Loader
// ----------------------------------------------------------------------------
export async function loadCoreAssets(onProgress = () => {}) {
  const report = (pct, label) => {
    try {
      onProgress(Math.max(0, Math.min(100, Math.round(pct))), label);
    } catch (_) {
      // Ignore UI callback exceptions
    }
  };

  report(5, 'グラフィックス・コアを初期化中...');

  const rgbeLoader = new RGBELoader();
  const texLoader = new THREE.TextureLoader();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('./assets/draco/');

  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  const loadHdr = (url) =>
    loadWithTimeout(
      () =>
        new Promise((resolve, reject) => {
          rgbeLoader.load(
            url,
            (tex) => {
              tex.mapping = THREE.EquirectangularReflectionMapping;
              resolve(tex);
            },
            undefined,
            reject
          );
        }),
      14000,
      null
    );

  const loadTex = (url, isSRGB, fallbackKind, fallbackChan) =>
    loadWithTimeout(
      () =>
        new Promise((resolve, reject) => {
          texLoader.load(
            url,
            (tex) => {
              tex.wrapS = THREE.RepeatWrapping;
              tex.wrapT = THREE.RepeatWrapping;
              tex.anisotropy = 8;
              tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              resolve(tex);
            },
            undefined,
            reject
          );
        }),
      12000,
      null
    ).then((tex) => tex || createProceduralTexture(fallbackKind, fallbackChan));

  const loadPbrSet = async (prefix, fallbackKind) => {
    const [diff, nor, rough] = await Promise.all([
      loadTex(`./assets/textures/${prefix}_diff.jpg`, true, fallbackKind, 'diff'),
      loadTex(`./assets/textures/${prefix}_nor.jpg`, false, fallbackKind, 'nor'),
      loadTex(`./assets/textures/${prefix}_rough.jpg`, false, fallbackKind, 'rough')
    ]);
    return {
      diff,
      nor,
      rough,
      map: diff,
      normalMap: nor,
      roughnessMap: rough
    };
  };

  const loadGltf = (url) =>
    loadWithTimeout(
      () =>
        new Promise((resolve, reject) => {
          gltfLoader.load(url, resolve, undefined, reject);
        }),
      16000,
      null
    );

  const loadSingleImageTex = (url, isSRGB = false) =>
    loadWithTimeout(
      () =>
        new Promise((resolve, reject) => {
          texLoader.load(
            url,
            (tex) => {
              tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              tex.anisotropy = 4;
              resolve(tex);
            },
            undefined,
            reject
          );
        }),
      10000,
      null
    );

  report(14, 'サンセット＆カリフォルニア空HDRI環境マップを読み込み中...');
  const [sunsetHdr, dayHdr] = await Promise.all([
    loadHdr('./assets/hdri/sunset_1k.hdr'),
    loadHdr('./assets/hdri/sky_1k.hdr')
  ]);

  report(34, '高精細PBR道路アスファルト＆歩道コンクリートを読み込み中...');
  const [asphalt, concrete] = await Promise.all([
    loadPbrSet('asphalt_02', 'asphalt'),
    loadPbrSet('concrete_pavement', 'concrete')
  ]);

  report(56, '建築レンガ＆トラバーチン大理石PBRマテリアルを構築中...');
  const [brick, marble] = await Promise.all([
    loadPbrSet('red_brick', 'brick'),
    loadPbrSet('marble_01', 'marble')
  ]);

  report(74, 'DRACO圧縮スーパーカー＆AOシャドウを展開中...');
  const [ferrariGltf, ferrariAoTex] = await Promise.all([
    loadGltf('./assets/models/ferrari.glb'),
    loadSingleImageTex('./assets/models/ferrari_ao.png', false)
  ]);

  report(90, 'スケルタルキャラクター＆アニメーションを読み込み中...');
  const soldierGltf = await loadGltf('./assets/models/Soldier.glb');

  try {
    dracoLoader.dispose();
  } catch (_) {
    // Ignore disposal errors
  }

  report(100, 'アセット読み込み完了 — LOS METRO へようこそ');

  return {
    hdri: {
      sunset: sunsetHdr,
      day: dayHdr
    },
    textures: {
      asphalt,
      concrete,
      brick,
      marble
    },
    ferrariGltf,
    ferrariTemplate: ferrariGltf ? ferrariGltf.scene : null,
    ferrariAoTex,
    soldierGltf
  };
}

// ----------------------------------------------------------------------------
// Celestial Helpers: Starfield, Solar Corona & Rockstar Atmospheric Cloud Dome
// ----------------------------------------------------------------------------
// Positioned in the North sky canyon above LOS METRO sign so NightChase & Downtown views frame it cleanly
const NIGHT_MOON_DIR = new THREE.Vector3(-0.055, 0.365, -0.929).normalize();

function createStarPointTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.22, 'rgba(245,250,255,0.85)');
  grad.addColorStop(0.55, 'rgba(200,225,255,0.22)');
  grad.addColorStop(1.0, 'rgba(180,210,255,0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSolarCoronaTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 253, 245, 0.96)');
  grad.addColorStop(0.10, 'rgba(255, 244, 218, 0.72)');
  grad.addColorStop(0.26, 'rgba(255, 206, 138, 0.26)');
  grad.addColorStop(0.52, 'rgba(255, 168, 92, 0.07)');
  grad.addColorStop(1.0, 'rgba(255, 130, 65, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Custom Rockstar-Calibrated Atmospheric Sky + 360° Volumetric Cloud + Crescent Moon Dome
// Outputs tone-calibrated sky/cloud luminance (<= 0.84 linear) so UnrealBloomPass ONLY triggers
// on the crisp solar disc/corona & city lights — zero Noon whiteout and rich 360° sunset colors!
function buildRockstarSkyDome() {
  const geo = new THREE.SphereGeometry(1540, 48, 32);

  const uniforms = {
    uZenith: { value: new THREE.Color(0x1e3a6e) },
    uMid: { value: new THREE.Color(0xd96b68) },
    uHorizon: { value: new THREE.Color(0xff9a3c) },
    uBelow: { value: new THREE.Color(0x523428) },
    uSunDir: { value: new THREE.Vector3(-0.9, 0.26, -0.2).normalize() },
    uSunGlowColor: { value: new THREE.Color(0xffb347) },
    uSunGlowStrength: { value: 0.34 },
    uSunDiscColor: { value: new THREE.Color(0xfff4dc) },
    uSunDiscStrength: { value: 1.0 },
    uCloudLit: { value: new THREE.Color(0xffc278) },
    uCloudShadow: { value: new THREE.Color(0x694b6e) },
    uCloudThreshold: { value: 0.45 },
    uCloudOpacity: { value: 0.86 },
    uCirrusStrength: { value: 0.90 },
    uUnderGlowMix: { value: 0.55 },
    uMoonDir: { value: NIGHT_MOON_DIR.clone() },
    uMoonStrength: { value: 0.0 },
    uTime: { value: 0.0 }
  };

  const vertexShader = /* glsl */ `
    varying vec3 vWorldPos;
    void main() {
      vWorldPos = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    precision highp float;

    varying vec3 vWorldPos;

    uniform vec3 uZenith;
    uniform vec3 uMid;
    uniform vec3 uHorizon;
    uniform vec3 uBelow;
    uniform vec3 uSunDir;
    uniform vec3 uSunGlowColor;
    uniform float uSunGlowStrength;
    uniform vec3 uSunDiscColor;
    uniform float uSunDiscStrength;
    uniform vec3 uCloudLit;
    uniform vec3 uCloudShadow;
    uniform float uCloudThreshold;
    uniform float uCloudOpacity;
    uniform float uCirrusStrength;
    uniform float uUnderGlowMix;
    uniform vec3 uMoonDir;
    uniform float uMoonStrength;
    uniform float uTime;

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.23);
      return fract(p.x * p.y);
    }

    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    const mat2 OCT_ROT = mat2(0.80, -0.60, 0.60, 0.80);

    float fbm5(vec2 p) {
      float v = 0.0;
      float a = 0.50;
      for (int i = 0; i < 5; i++) {
        v += a * vnoise(p);
        p = OCT_ROT * p * 2.03 + vec2(17.1, 31.7);
        a *= 0.50;
      }
      return v;
    }

    float fbm3(vec2 p) {
      float v = 0.0;
      float a = 0.52;
      for (int i = 0; i < 3; i++) {
        v += a * vnoise(p);
        p = OCT_ROT * p * 2.07 + vec2(9.3, 21.4);
        a *= 0.50;
      }
      return v;
    }

    void main() {
      vec3 dir = normalize(vWorldPos + vec3(0.0, 1e-4, 0.0));
      float y = clamp(dir.y, -1.0, 1.0);

      // 1. Multi-Band California Atmospheric Sky Gradient (visible across street-level FOV)
      vec3 skyCol;
      if (y < 0.0) {
        skyCol = mix(uHorizon, uBelow, clamp(-y * 3.2, 0.0, 1.0));
      } else if (y < 0.22) {
        float tLow = pow(clamp(y / 0.22, 0.0, 1.0), 0.78);
        skyCol = mix(uHorizon, uMid, tLow);
      } else {
        float tHigh = pow(clamp((y - 0.22) / 0.56, 0.0, 1.0), 0.82);
        skyCol = mix(uMid, uZenith, tHigh);
      }

      // Broad directional solar scattering glow toward sun azimuth
      vec3 sDir = normalize(uSunDir + vec3(0.0, 1e-4, 0.0));
      float sunCos = clamp(dot(dir, sDir), -1.0, 1.0);
      float horizonMask = smoothstep(-0.10, 0.06, y) * (1.0 - smoothstep(0.18, 0.85, y) * 0.55);
      float mieBroad = pow(max(sunCos, 0.0), 4.5) * horizonMask;
      skyCol += uSunGlowColor * (mieBroad * uSunGlowStrength);

      // 2. Seamless 360-Degree Volumetric Cumulus & Wispy California Cirrus Clouds
      float cumulusMask = 0.0;
      if (y > 0.008 && uCloudOpacity > 0.01) {
        float domeY = max(y, 0.02) + 0.16;
        vec2 cloudUv = dir.xz / domeY;
        vec2 wind = vec2(uTime * 0.0042, uTime * 0.0020);

        // Billowy cumulus layer
        vec2 pCum = cloudUv * 1.28 + wind;
        float baseN = fbm5(pCum);
        float detailN = fbm3(pCum * 2.65 - wind * 1.4);
        float n = baseN * 0.78 + detailN * 0.22;

        float cov = smoothstep(uCloudThreshold, uCloudThreshold + 0.34, n);
        float horizonFade = smoothstep(0.015, 0.135, y);
        cumulusMask = cov * horizonFade * uCloudOpacity;

        // Directional self-shadowing + 360-degree sunlit undersides (Golden & Dusk pink/coral/gold glow)
        vec2 sunHoriz = sDir.xz;
        float shLen = length(sunHoriz);
        vec2 sunStep = (shLen > 1e-3 ? (sunHoriz / shLen) : vec2(-1.0, 0.0)) * 0.15;
        float nTowardSun = fbm5(pCum + sunStep);
        float rimLit = clamp((n - nTowardSun) * 2.8 + 0.48, 0.0, 1.0);
        float underLit = clamp((1.0 - cov * 0.72) * uUnderGlowMix + rimLit * (1.0 - uUnderGlowMix * 0.35), 0.0, 1.0);
        float sunBoost = 0.78 + 0.22 * pow(max(sunCos, 0.0), 2.0);
        float litFactor = clamp(underLit * sunBoost, 0.0, 1.0);

        vec3 cloudCol = mix(uCloudShadow, uCloudLit, litFactor);
        // Blend distant low clouds softly toward horizon haze for natural aerial perspective
        cloudCol = mix(uHorizon, cloudCol, smoothstep(0.01, 0.19, y));
        skyCol = mix(skyCol, cloudCol, clamp(cumulusMask, 0.0, 0.94));

        // High-altitude wispy California cirrus streaks
        if (uCirrusStrength > 0.01) {
          vec2 pCir = vec2(cloudUv.x * 0.72 + cloudUv.y * 0.28, cloudUv.y * 2.25) + wind * 0.45;
          float cir = smoothstep(0.57, 0.86, fbm3(pCir)) * smoothstep(0.08, 0.30, y) * 0.34 * uCirrusStrength;
          vec3 cirCol = mix(skyCol, uCloudLit, 0.75);
          skyCol = mix(skyCol, cirCol, cir * (1.0 - cov * 0.75));
        }
      }

      // 3. Hue-Preserving Rockstar Tone Calibration (keeps sky & clouds <= 0.84 linear -> ZERO bloom whiteout!)
      skyCol = max(skyCol, vec3(0.0));
      float peak = max(skyCol.r, max(skyCol.g, skyCol.b));
      if (peak > 0.66) {
        float compressed = 0.66 + 0.18 * (1.0 - exp(-(peak - 0.66) * 3.2));
        skyCol *= (compressed / peak);
      }

      // 4. Crisp Solar Disc & Tight Atmospheric Aureole (only solar disc exceeds 0.90 bloom threshold!)
      if (uSunDiscStrength > 0.01 && y > -0.04) {
        float sunDisc = smoothstep(0.99915, 0.99972, sunCos);
        float sunAureole = pow(max(sunCos, 0.0), 220.0) * 0.42;
        float cloudOcclude = 1.0 - clamp(cumulusMask * 0.82, 0.0, 0.82);
        skyCol += uSunDiscColor * uSunDiscStrength * (sunDisc * 2.15 + sunAureole) * cloudOcclude;
      }

      // 5. Crisp Glowing Crescent Moon High in the Northern Skyscraper Canyon Sky
      if (uMoonStrength > 0.01 && y > 0.02) {
        vec3 mDir = normalize(uMoonDir);
        float mDot = dot(dir, mDir);
        if (mDot > 0.88) {
          vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), mDir));
          vec3 mUp = cross(mDir, mRight);
          // Angular radius ~0.033 rad (~1.9 deg heroic GTA crescent moon)
          vec2 mp = vec2(dot(dir, mRight), dot(dir, mUp)) / 0.033;
          float r = length(mp);
          float mainDisc = 1.0 - smoothstep(0.94, 1.0, r);
          vec2 shadowOff = mp - vec2(0.44, 0.19);
          float shadowR = length(shadowOff);
          float shadowDisc = 1.0 - smoothstep(0.76, 0.94, shadowR);
          float crescent = clamp(mainDisc - shadowDisc * 0.98, 0.0, 1.0);
          // Multi-scale lunar maria & micro-crater relief accentuated along the terminator
          float maria = fbm3(mp * 2.8 + vec2(3.7, 1.9));
          float craters = vnoise(mp * 9.2 + vec2(11.4, 6.3));
          float terminatorShade = smoothstep(0.72, 1.06, shadowR);
          float surfaceRelief = (0.76 + 0.18 * maria + 0.10 * craters) * (0.82 + 0.24 * terminatorShade);
          float earthshine = mainDisc * (1.0 - crescent) * (0.042 + 0.022 * maria);
          float haloInner = exp(-r * 1.35) * 0.22;
          float haloOuter = exp(-r * 0.50) * 0.068 * smoothstep(14.5, 4.0, r);
          float moonCloudOcc = 1.0 - clamp(cumulusMask * 0.42, 0.0, 0.42);
          vec3 litLunar = vec3(1.24, 1.30, 1.46) * (crescent * surfaceRelief);
          vec3 glowLunar = vec3(0.28, 0.40, 0.66) * (haloInner + haloOuter + earthshine);
          skyCol += (litLunar + glowLunar) * uMoonStrength * moonCloudOcc;
        }
      }

      gl_FragColor = vec4(skyCol, 1.0);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'RockstarSkyDome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -20;
  mesh.userData.noAO = true;
  return mesh;
}

function buildCelestialStarfield(starCount = 900) {
  let seed = 900210;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };

  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const radius = 1490;
  const palette = [
    new THREE.Color(0xffffff),
    new THREE.Color(0xcfe4ff),
    new THREE.Color(0xffe6bd),
    new THREE.Color(0xaecbff),
    new THREE.Color(0xffd2a6)
  ];
  const tmp = new THREE.Color();
  const dirTmp = new THREE.Vector3();

  for (let i = 0; i < starCount; i++) {
    // Bias slightly above immediate horizon so fog/buildings don't hide most stars
    const u = rand();
    const sinElev = 0.05 + 0.95 * Math.pow(u, 0.78);
    const cosElev = Math.sqrt(Math.max(0, 1 - sinElev * sinElev));
    let theta = rand() * Math.PI * 2;

    dirTmp.set(Math.cos(theta) * cosElev, sinElev, Math.sin(theta) * cosElev);
    // Keep stars clear of the lunar disc so no star shines through the dark side of the crescent moon
    if (dirTmp.dot(NIGHT_MOON_DIR) > 0.997) {
      theta += 0.16;
      dirTmp.set(Math.cos(theta) * cosElev, sinElev, Math.sin(theta) * cosElev);
    }

    positions[i * 3] = dirTmp.x * radius;
    positions[i * 3 + 1] = dirTmp.y * radius;
    positions[i * 3 + 2] = dirTmp.z * radius;

    const baseCol = palette[i % palette.length];
    const lum = 0.42 + Math.pow(rand(), 1.8) * 0.58;
    // Horizon fade so low stars blend naturally into night horizon
    const horizonFade = THREE.MathUtils.smoothstep(sinElev, 0.04, 0.18);
    tmp.copy(baseCol).multiplyScalar(lum * horizonFade);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 5.0,
    map: createStarPointTexture(),
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
    fog: false
  });

  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = -15;
  pts.userData.noAO = true;
  return pts;
}

// ----------------------------------------------------------------------------
// Time-of-Day Atmospheric Presets (Rockstar GTA V Los Santos Color Grading)
// ----------------------------------------------------------------------------
const TOD_CONFIGS = {
  golden: {
    skyZenith: 0x1b3668,
    skyMid: 0xd96864,
    skyHorizon: 0xff9838,
    skyBelow: 0x5c3728,
    sunGlowColor: 0xffb347,
    sunGlowStrength: 0.38,
    sunDiscColor: 0xfff0cc,
    sunDiscStrength: 1.0,
    cloudLit: 0xffc076,
    cloudShadow: 0x5e4266,
    cloudThreshold: 0.44,
    cloudOpacity: 0.88,
    cirrusStrength: 0.95,
    underGlowMix: 0.64,
    moonStrength: 0.0,
    sunElevation: 14.5,
    sunAzimuth: -102,
    lightElevation: 16.5,
    lightAzimuth: -102,
    sunColor: 0xffae52,
    sunIntensity: 3.68,
    hemiSky: 0xffca99,
    hemiGround: 0x383044,
    hemiIntensity: 0.82,
    fogColor: 0xd9925e,
    fogDensity: 0.00044,
    envKey: 'sunset',
    envIntensity: 1.02,
    exposure: 0.99,
    bloomStrength: 0.22,
    nightFactor: 0.22,
    starOpacity: 0.0,
    coronaColor: 0xffbe6b,
    coronaOpacity: 0.52,
    coronaScale: 125
  },
  noon: {
    skyZenith: 0x0b439c,
    skyMid: 0x287fdb,
    skyHorizon: 0x8cc4fc,
    skyBelow: 0x4b7fb2,
    sunGlowColor: 0xd6ecff,
    sunGlowStrength: 0.16,
    sunDiscColor: 0xfff9ed,
    sunDiscStrength: 0.92,
    cloudLit: 0xf6faff,
    cloudShadow: 0x679bd1,
    cloudThreshold: 0.48,
    cloudOpacity: 0.82,
    cirrusStrength: 0.90,
    underGlowMix: 0.18,
    moonStrength: 0.0,
    sunElevation: 58.0,
    sunAzimuth: -36,
    lightElevation: 58.0,
    lightAzimuth: -36,
    sunColor: 0xfff7e8,
    sunIntensity: 3.25,
    hemiSky: 0x80c2ff,
    hemiGround: 0x4a4742,
    hemiIntensity: 0.80,
    fogColor: 0x7fb8f0,
    fogDensity: 0.00021,
    envKey: 'day',
    envIntensity: 0.86,
    exposure: 0.96,
    bloomStrength: 0.15,
    nightFactor: 0.0,
    starOpacity: 0.0,
    coronaColor: 0xfff7e6,
    coronaOpacity: 0.42,
    coronaScale: 96
  },
  dusk: {
    skyZenith: 0x121b38,
    skyMid: 0x5c2b6b,
    skyHorizon: 0xe25874,
    skyBelow: 0x29152e,
    sunGlowColor: 0xff6e78,
    sunGlowStrength: 0.34,
    sunDiscColor: 0xff9a76,
    sunDiscStrength: 0.78,
    cloudLit: 0xff7d8e,
    cloudShadow: 0x361b4f,
    cloudThreshold: 0.40,
    cloudOpacity: 0.92,
    cirrusStrength: 0.86,
    underGlowMix: 0.78,
    moonStrength: 0.36,
    sunElevation: 4.0,
    sunAzimuth: -96,
    lightElevation: 14.5,
    lightAzimuth: -96,
    sunColor: 0xff7684,
    sunIntensity: 1.65,
    hemiSky: 0x805294,
    hemiGround: 0x1c172e,
    hemiIntensity: 0.72,
    fogColor: 0x4c2647,
    fogDensity: 0.00036,
    envKey: 'sunset',
    envIntensity: 0.70,
    exposure: 1.02,
    bloomStrength: 0.25,
    nightFactor: 0.72,
    starOpacity: 0.34,
    coronaColor: 0xff8566,
    coronaOpacity: 0.48,
    coronaScale: 132
  },
  night: {
    skyZenith: 0x030816,
    skyMid: 0x08142b,
    skyHorizon: 0x102244,
    skyBelow: 0x040811,
    sunGlowColor: 0x162d59,
    sunGlowStrength: 0.08,
    sunDiscColor: 0x4b6cb7,
    sunDiscStrength: 0.0,
    cloudLit: 0x1b3058,
    cloudShadow: 0x050b18,
    cloudThreshold: 0.58,
    cloudOpacity: 0.36,
    cirrusStrength: 0.22,
    underGlowMix: 0.28,
    moonStrength: 1.05,
    sunElevation: -14.0,
    sunAzimuth: -102,
    lightElevation: 36.0,
    lightAzimuth: 172,
    sunColor: 0x7ca2ec,
    sunIntensity: 0.64,
    hemiSky: 0x1d3562,
    hemiGround: 0x080c16,
    hemiIntensity: 0.48,
    fogColor: 0x071124,
    fogDensity: 0.00032,
    envKey: 'day',
    envIntensity: 0.34,
    exposure: 1.04,
    bloomStrength: 0.27,
    nightFactor: 1.0,
    starOpacity: 0.96,
    coronaColor: 0x4b6cb7,
    coronaOpacity: 0.0,
    coronaScale: 0
  }
};

// ----------------------------------------------------------------------------
// Renderer, Lighting, IBL, Dynamic Cascaded-Style Tight Sun Shadow & PostFX
// ----------------------------------------------------------------------------
export function initGraphics(canvas, assets = {}) {
  const targetCanvas = canvas || document.getElementById('game-canvas');
  const initW = Math.max(1, window.innerWidth || 1280);
  const initH = Math.max(1, window.innerHeight || 720);

  const renderer = new THREE.WebGLRenderer({
    canvas: targetCanvas,
    powerPreference: 'high-performance',
    antialias: false,
    stencil: false,
    depth: true
  });

  const maxDpr = 1.75;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  renderer.setSize(initW, initH);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdca482);
  scene.fog = new THREE.FogExp2(0xdca482, 0.00034);
  scene.userData.timePreset = 'golden';
  scene.userData.nightFactor = 0.22;
  scene.userData.sunDir = new THREE.Vector3(-0.9, 0.28, -0.2);
  scene.userData.todCallbacks = [];
  scene.userData.lastRenderCalls = 0;
  scene.userData.lastRenderTris = 0;

  const camera = new THREE.PerspectiveCamera(64, initW / initH, 0.25, 2600);
  camera.position.set(0, 8, 22);

  // PMREM Real Image-Based Lighting (with RoomEnvironment fallback)
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();

  let fallbackEnvTex = null;
  const getFallbackEnv = () => {
    if (!fallbackEnvTex) {
      const roomEnv = new RoomEnvironment();
      fallbackEnvTex = pmremGenerator.fromScene(roomEnv, 0.04).texture;
      roomEnv.dispose();
    }
    return fallbackEnvTex;
  };

  let sunsetEnv = null;
  let dayEnv = null;

  if (assets?.hdri?.sunset) {
    try {
      sunsetEnv = pmremGenerator.fromEquirectangular(assets.hdri.sunset).texture;
    } catch (_) {
      sunsetEnv = null;
    }
  }
  if (assets?.hdri?.day) {
    try {
      dayEnv = pmremGenerator.fromEquirectangular(assets.hdri.day).texture;
    } catch (_) {
      dayEnv = null;
    }
  }

  if (!sunsetEnv) sunsetEnv = getFallbackEnv();
  if (!dayEnv) dayEnv = getFallbackEnv();

  pmremGenerator.dispose();

  const envMaps = {
    sunset: sunsetEnv,
    day: dayEnv
  };

  scene.environment = envMaps.sunset;
  scene.environmentIntensity = 1.10;

  // Celestial Dome Group (Rockstar Atmospheric Cloud Sky Dome + 900-Star Field + Solar Corona)
  const celestialGroup = new THREE.Group();
  celestialGroup.name = 'CelestialDome';
  celestialGroup.userData.noAO = true;
  scene.add(celestialGroup);

  const sky = buildRockstarSkyDome();
  celestialGroup.add(sky);

  const starField = buildCelestialStarfield(900);
  starField.visible = false;
  celestialGroup.add(starField);

  const sunCoronaMat = new THREE.SpriteMaterial({
    map: createSolarCoronaTexture(),
    color: 0xffbe6b,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false
  });
  const sunCoronaSprite = new THREE.Sprite(sunCoronaMat);
  sunCoronaSprite.scale.set(125, 125, 1);
  sunCoronaSprite.frustumCulled = false;
  sunCoronaSprite.renderOrder = -10;
  sunCoronaSprite.userData.noAO = true;
  celestialGroup.add(sunCoronaSprite);

  // Hemisphere Ambient Fill Light
  const hemiLight = new THREE.HemisphereLight(0xffd2a6, 0x3b3346, 0.82);
  scene.add(hemiLight);

  // Primary Razor-Sharp Sun / Moon Directional Shadow Light
  const sunLight = new THREE.DirectionalLight(0xffb86c, 3.45);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.bias = -0.00028;
  sunLight.shadow.normalBias = 0.018;
  sunLight.shadow.camera.left = -62;
  sunLight.shadow.camera.right = 62;
  sunLight.shadow.camera.top = 62;
  sunLight.shadow.camera.bottom = -62;
  sunLight.shadow.camera.near = 4;
  sunLight.shadow.camera.far = 420;
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Post-Processing Composer: RenderPass -> GTAOPass -> UnrealBloomPass -> OutputPass -> SMAAPass
  const dpr = renderer.getPixelRatio();
  const pw = Math.max(1, Math.floor(initW * dpr));
  const ph = Math.max(1, Math.floor(initH * dpr));

  const composer = new EffectComposer(renderer);

  const renderPass = new RenderPass(scene, camera);
  const origRenderPassRender = renderPass.render.bind(renderPass);
  renderPass.render = function (r, writeBuffer, readBuffer, deltaTime, maskActive) {
    // Keep celestial dome & solar corona centered on camera so horizon/stars never parallax-clip
    celestialGroup.position.set(camera.position.x, 0, camera.position.z);
    origRenderPassRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
    scene.userData.lastRenderCalls = r.info.render.calls;
    scene.userData.lastRenderTris = r.info.render.triangles;
  };
  composer.addPass(renderPass);

  // Half-resolution GTAO cuts GPU ambient occlusion fragment cost by 75% while preserving contact shadows!
  const gtaoW = Math.max(1, Math.floor(pw * 0.5));
  const gtaoH = Math.max(1, Math.floor(ph * 0.5));
  const gtaoPass = new GTAOPass(scene, camera, gtaoW, gtaoH);
  gtaoPass.output = GTAOPass.OUTPUT.Default;
  gtaoPass.blendIntensity = 0.62;
  gtaoPass.setSceneClipBox(
    new THREE.Box3(new THREE.Vector3(-620, -4, -620), new THREE.Vector3(620, 220, 620))
  );
  gtaoPass.updateGtaoMaterial({
    radius: 0.38,
    distanceExponent: 1.75,
    thickness: 0.80,
    distanceFallOff: 1.0,
    scale: 0.98,
    samples: 8,
    screenSpaceRadius: true
  });
  gtaoPass.updatePdMaterial({
    lumaPhi: 10,
    depthPhi: 2,
    normalPhi: 3,
    radius: 4,
    radiusExponent: 1.5,
    rings: 2,
    samples: 6
  });

  // Harden GTAO + PoissonDenoise shaders against zero-length normalize() & acos(>1) NaN on ANGLE/D3D11
  // IMPORTANT: Use pure inline expressions in .replaceAll() so no duplicate GLSL local variables are declared!
  gtaoPass.gtaoMaterial.fragmentShader = gtaoPass.gtaoMaterial.fragmentShader
    .replace(
      'vec3 tangent = normalize(vec3(randomVec.xy, 0.));',
      'vec2 rv2 = length(randomVec.xy) > 1e-4 ? randomVec.xy : vec2(1.0, 0.0);\n\t\t\tvec3 tangent = normalize(vec3(rv2, 0.0));'
    )
    .replace(
      'vec3 sliceBitangent = normalize(cross(sampleDir.xyz, viewDir));',
      'vec3 rawBit = cross(sampleDir.xyz, viewDir);\n\t\t\t\tvec3 sliceBitangent = dot(rawBit, rawBit) > 1e-6 ? normalize(rawBit) : vec3(0.0, 1.0, 0.0);'
    )
    .replace(
      'vec3 normalInSlice = normalize(viewNormal - sliceBitangent * dot(viewNormal, sliceBitangent));',
      'vec3 rawSliceN = viewNormal - sliceBitangent * dot(viewNormal, sliceBitangent);\n\t\t\t\tvec3 normalInSlice = dot(rawSliceN, rawSliceN) > 1e-6 ? normalize(rawSliceN) : viewDir;'
    )
    .replaceAll(
      'if (abs(viewDelta.z) < thickness) {',
      'if (dot(viewDelta, viewDelta) > 1e-7 && abs(viewDelta.z) < thickness) {'
    )
    .replaceAll(
      'float sampleCosHorizon = dot(viewDir, normalize(viewDelta));',
      'float sampleCosHorizon = dot(viewDir, viewDelta * inversesqrt(max(dot(viewDelta, viewDelta), 1e-7)));'
    )
    .replace(
      'vec2 sinHorizons = sqrt(1. - cosHorizons * cosHorizons);',
      'cosHorizons = clamp(cosHorizons, -0.9999, 0.9999);\n\t\t\t\tvec2 sinHorizons = sqrt(max(vec2(0.0), 1.0 - cosHorizons * cosHorizons));'
    )
    .replace(
      'ao = pow(ao, scale);',
      'ao = pow(max(ao, 0.0), scale);\n\t\t\tif (!(ao >= 0.0 && ao <= 1.0)) ao = 1.0;'
    );
  gtaoPass.gtaoMaterial.needsUpdate = true;

  gtaoPass.pdMaterial.fragmentShader = gtaoPass.pdMaterial.fragmentShader
    .replace(
      'vec3 neighborColor = sampleTexel.rgb;',
      'vec3 neighborColor = (sampleTexel.r >= 0.0 && sampleTexel.r <= 4.0) ? sampleTexel.rgb : vec3(1.0);'
    )
    .replace(
      'vec3 center = texel.rgb;',
      'vec3 center = (texel.r >= 0.0 && texel.r <= 4.0) ? texel.rgb : vec3(1.0);'
    )
    .replace(
      'gl_FragColor = FRAGMENT_OUTPUT;',
      'denoised = (denoised.r >= 0.0 && denoised.r <= 2.0) ? clamp(denoised, 0.0, 1.0) : vec3(1.0);\n\t\t\tgl_FragColor = FRAGMENT_OUTPUT;'
    );
  gtaoPass.pdMaterial.needsUpdate = true;

  // Ensure Sky dome, Celestial dome, Sprites, Lines, Points, and additive non-depthWrite FX never pollute GTAO normal/depth pass
  gtaoPass.overrideVisibility = function () {
    const cache = this._visibilityCache;
    this.scene.traverse((obj) => {
      cache.set(obj, obj.visible);
      if (!obj.visible) return;
      if (
        obj === sky ||
        obj === celestialGroup ||
        obj.isPoints ||
        obj.isLine ||
        obj.isSprite ||
        obj.userData?.noAO
      ) {
        obj.visible = false;
        return;
      }
      if (obj.isMesh && obj.material) {
        const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        if (m && m.transparent && m.depthWrite === false) {
          obj.visible = false;
        }
      }
    });
  };
  composer.addPass(gtaoPass);

  const bloomPass = new UnrealBloomPass(new THREE.Vector2(pw, ph), 0.24, 0.48, 0.90);
  // Clamp non-finite / extreme specular HDR fireflies before the 5-mip bloom pyramid
  bloomPass.materialHighPassFilter.fragmentShader =
    bloomPass.materialHighPassFilter.fragmentShader.replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      'vec4 rawTex = texture2D( tDiffuse, vUv );\n\t\t\tvec3 safeRgb = (rawTex.r >= 0.0 && rawTex.g >= 0.0 && rawTex.b >= 0.0 && rawTex.r < 65000.0 && rawTex.g < 65000.0 && rawTex.b < 65000.0) ? min(rawTex.rgb, vec3(18.0)) : vec3(0.0);\n\t\t\tvec4 texel = vec4(safeRgb, 1.0);'
    );
  bloomPass.materialHighPassFilter.needsUpdate = true;
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const smaaPass = new SMAAPass(pw, ph);
  smaaPass.materialBlend.fragmentShader = smaaPass.materialBlend.fragmentShader
    .replace('C.xyz = pow(C.xyz, vec3(2.2));', 'C.xyz = pow(max(C.xyz, vec3(0.0)), vec3(2.2));')
    .replace('Cop.xyz = pow(Cop.xyz, vec3(2.2));', 'Cop.xyz = pow(max(Cop.xyz, vec3(0.0)), vec3(2.2));')
    .replace('mixed.xyz = pow(mixed.xyz, vec3(1.0 / 2.2));', 'mixed.xyz = pow(max(mixed.xyz, vec3(0.0)), vec3(1.0 / 2.2));');
  smaaPass.materialBlend.needsUpdate = true;
  composer.addPass(smaaPass);

  // Preserve 3D scene render stats on renderer.info.render after fullscreen PostFX quads complete
  const origComposerRender = composer.render.bind(composer);
  composer.render = function (deltaTime) {
    origComposerRender(deltaTime);
    renderer.info.render.calls = scene.userData.lastRenderCalls || 0;
    renderer.info.render.triangles = scene.userData.lastRenderTris || 0;
  };

  // Sun Shadow Tracking State (snapped to 0.5m world grid increments to eliminate shadow-edge swimming)
  const activeLightDir = new THREE.Vector3(-0.85, 0.30, -0.25).normalize();
  const skySunVec = new THREE.Vector3();
  let lastShadowPx = 0;
  let lastShadowPz = 0;
  let currentQuality = 'high';
  let currentPreset = 'golden';

  function updateSunShadow(px = 0, pz = 0) {
    lastShadowPx = px;
    lastShadowPz = pz;
    const sx = Math.round(px * 2) * 0.5;
    const sz = Math.round(pz * 2) * 0.5;
    const dist = 195;

    sunLight.target.position.set(sx, 0, sz);
    sunLight.position.set(
      sx + activeLightDir.x * dist,
      Math.max(42, activeLightDir.y * dist),
      sz + activeLightDir.z * dist
    );
    sunLight.target.updateMatrixWorld();
  }

  function setTimeOfDay(preset = 'golden') {
    const key = TOD_CONFIGS[preset] ? preset : 'golden';
    const cfg = TOD_CONFIGS[key];
    currentPreset = key;

    const phiSky = THREE.MathUtils.degToRad(90 - cfg.sunElevation);
    const thetaSky = THREE.MathUtils.degToRad(cfg.sunAzimuth);
    skySunVec.setFromSphericalCoords(1, phiSky, thetaSky).normalize();

    const su = sky.material.uniforms;
    su.uZenith.value.setHex(cfg.skyZenith);
    su.uMid.value.setHex(cfg.skyMid);
    su.uHorizon.value.setHex(cfg.skyHorizon);
    su.uBelow.value.setHex(cfg.skyBelow);
    su.uSunDir.value.copy(skySunVec);
    su.uSunGlowColor.value.setHex(cfg.sunGlowColor);
    su.uSunGlowStrength.value = cfg.sunGlowStrength;
    su.uSunDiscColor.value.setHex(cfg.sunDiscColor);
    su.uSunDiscStrength.value = cfg.sunDiscStrength;
    su.uCloudLit.value.setHex(cfg.cloudLit);
    su.uCloudShadow.value.setHex(cfg.cloudShadow);
    su.uCloudThreshold.value = cfg.cloudThreshold;
    su.uCloudOpacity.value = cfg.cloudOpacity;
    su.uCirrusStrength.value = cfg.cirrusStrength;
    su.uUnderGlowMix.value = cfg.underGlowMix;
    su.uMoonStrength.value = cfg.moonStrength;

    sky.visible = true;

    // 900-star celestial dome (visible at dusk & night)
    if (cfg.starOpacity > 0.01) {
      starField.visible = true;
      starField.material.opacity = cfg.starOpacity;
    } else {
      starField.visible = false;
    }

    // Crisp subtle solar corona sprite positioned along skySunVec (golden, noon, dusk)
    if (cfg.coronaOpacity > 0.01 && cfg.coronaScale > 0) {
      sunCoronaSprite.visible = true;
      sunCoronaMat.color.setHex(cfg.coronaColor);
      sunCoronaMat.opacity = cfg.coronaOpacity;
      sunCoronaSprite.scale.set(cfg.coronaScale, cfg.coronaScale, 1);
      sunCoronaSprite.position.copy(skySunVec).multiplyScalar(1420);
    } else {
      sunCoronaSprite.visible = false;
    }

    const phiLight = THREE.MathUtils.degToRad(90 - cfg.lightElevation);
    const thetaLight = THREE.MathUtils.degToRad(cfg.lightAzimuth);
    activeLightDir.setFromSphericalCoords(1, phiLight, thetaLight).normalize();

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;

    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    scene.fog.color.setHex(cfg.fogColor);
    scene.fog.density = cfg.fogDensity;
    scene.background.setHex(cfg.fogColor);

    scene.environment = envMaps[cfg.envKey] || envMaps.sunset;
    scene.environmentIntensity = cfg.envIntensity;

    renderer.toneMappingExposure = cfg.exposure;
    bloomPass.strength = cfg.bloomStrength;
    bloomPass.radius = 0.48;
    bloomPass.threshold = 0.90;

    scene.userData.timePreset = key;
    scene.userData.nightFactor = cfg.nightFactor;
    scene.userData.sunDir.copy(activeLightDir);

    updateSunShadow(lastShadowPx, lastShadowPz);

    const cbs = scene.userData.todCallbacks;
    if (Array.isArray(cbs)) {
      for (let i = 0; i < cbs.length; i++) {
        try {
          cbs[i](key, cfg);
        } catch (_) {
          // Ignore subscriber errors
        }
      }
    }
  }

  function resizeGraphics(w = window.innerWidth, h = window.innerHeight) {
    const safeW = Math.max(1, Math.floor(w));
    const safeH = Math.max(1, Math.floor(h));
    camera.aspect = safeW / safeH;
    camera.updateProjectionMatrix();

    renderer.setSize(safeW, safeH);
    composer.setSize(safeW, safeH);

    const pr = renderer.getPixelRatio();
    const rw = Math.max(1, Math.floor(safeW * pr));
    const rh = Math.max(1, Math.floor(safeH * pr));
    gtaoPass.setSize(Math.max(1, Math.floor(rw * 0.5)), Math.max(1, Math.floor(rh * 0.5)));
    bloomPass.setSize(rw, rh);
    smaaPass.setSize(rw, rh);
  }

  function setPostFXQuality(mode = 'high') {
    const m = String(mode || 'high').toLowerCase();
    // Map UI values ('high'=ULTRA, 'medium'=HIGH, 'low'=PERFORMANCE) & API aliases ('ultra', 'performance')
    const q =
      m === 'ultra' || m === 'high'
        ? 'ultra'
        : m === 'low' || m === 'performance'
          ? 'performance'
          : 'medium';
    currentQuality = q;

    if (q === 'ultra') {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      gtaoPass.enabled = true;
      gtaoPass.blendIntensity = 0.62;
      gtaoPass.updateGtaoMaterial({ samples: 8, radius: 0.38 });
      gtaoPass.updatePdMaterial({ rings: 2, radiusExponent: 1.5, samples: 6 });
      bloomPass.enabled = true;
      smaaPass.enabled = true;
    } else if (q === 'performance') {
      renderer.setPixelRatio(1.0);
      gtaoPass.enabled = false;
      bloomPass.enabled = true;
      smaaPass.enabled = false;
    } else {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      gtaoPass.enabled = false;
      bloomPass.enabled = true;
      smaaPass.enabled = true;
    }

    resizeGraphics(window.innerWidth, window.innerHeight);
    // Restore current TOD bloom strength after resize
    const cfg = TOD_CONFIGS[currentPreset] || TOD_CONFIGS.golden;
    bloomPass.strength = cfg.bloomStrength;
  }

  function updateEnvironmentAnim(dt = 0.016, _now = 0) {
    const safeDt = Math.min(Math.max(dt || 0.016, 0.001), 0.1);
    sky.material.uniforms.uTime.value = (sky.material.uniforms.uTime.value + safeDt) % 10000.0;
    if (starField.visible) {
      starField.rotation.y = (starField.rotation.y + safeDt * 0.0025) % (Math.PI * 2);
    }
  }

  setTimeOfDay('golden');
  updateSunShadow(0, 0);

  return {
    scene,
    camera,
    renderer,
    composer,
    sky,
    sunLight,
    hemiLight,
    envMaps,
    setTimeOfDay,
    updateSunShadow,
    updateEnvironmentAnim,
    setPostFXQuality,
    resizeGraphics
  };
}
