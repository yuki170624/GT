// ============================================================================
// LOS METRO // V — Shared Spatial Collision, Analytical Raycast & Builder Utils
// ============================================================================
import * as THREE from 'three';

export function stdBox(w, h, d, color, opts = {}) {
  const mat = opts.mat || new THREE.MeshStandardMaterial({
    color,
    map: opts.map || null,
    normalMap: opts.normalMap || null,
    roughnessMap: opts.roughnessMap || null,
    bumpMap: opts.bump || null,
    bumpScale: opts.bumpScale ?? 0.05,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.14,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 0.65,
    envMapIntensity: opts.envMapIntensity ?? 1.0,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1.0
  });
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.castShadow = !opts.noShadow;
  m.receiveShadow = opts.receiveShadow !== false;
  return m;
}

export function addWallCollider(ctx, x, z, w, h, d, color, opts = {}, mapCol = '#1e2533') {
  const m = stdBox(w, h, d, color, opts);
  m.position.set(x, (opts.baseY ?? 0) + h / 2, z);
  ctx.scene.add(m);
  const c = {
    minX: x - w / 2,
    maxX: x + w / 2,
    minZ: z - d / 2,
    maxZ: z + d / 2,
    h: (opts.baseY ?? 0) + h,
    mesh: m,
    col: mapCol,
    indoor: !!opts.indoor
  };
  ctx.walls.push(c);
  return c;
}

export function segmentHitsAABB(x1, z1, x2, z2, b) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  let t0 = 0;
  let t1 = 1;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-8) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return (
    clip(-dx, x1 - b.minX) &&
    clip(dx, b.maxX - x1) &&
    clip(-dz, z1 - b.minZ) &&
    clip(dz, b.maxZ - z1)
  );
}

export function hasCityLOS(ctx, x1, z1, x2, z2, maxRange = 135) {
  const d2 = (x2 - x1) * (x2 - x1) + (z2 - z1) * (z2 - z1);
  if (d2 > maxRange * maxRange) return false;
  const walls = ctx.walls;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (!w.active && w.active !== undefined) continue;
    if (w.h < 2.1) continue;
    if (segmentHitsAABB(x1, z1, x2, z2, w)) return false;
  }
  return true;
}

export function resolveCircleWalls(ctx, ent, radius = 0.52, isVehicle = false) {
  let hitHard = 0;
  const walls = ctx.walls;
  for (let i = 0; i < walls.length; i++) {
    const b = walls[i];
    if (b.active === false) continue;
    const cx = Math.max(b.minX, Math.min(ent.x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(ent.z, b.maxZ));
    const dx = ent.x - cx;
    const dz = ent.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < radius * radius) {
      let nx = 0;
      let nz = 0;
      let pen = 0;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        nx = dx / d;
        nz = dz / d;
        pen = radius - d;
      } else {
        const dL = ent.x - b.minX;
        const dR = b.maxX - ent.x;
        const dT = ent.z - b.minZ;
        const dB = b.maxZ - ent.z;
        const m = Math.min(dL, dR, dT, dB);
        if (m === dL) { nx = -1; pen = dL + radius; }
        else if (m === dR) { nx = 1; pen = dR + radius; }
        else if (m === dT) { nz = -1; pen = dT + radius; }
        else { nz = 1; pen = dB + radius; }
      }
      ent.x += nx * pen;
      ent.z += nz * pen;
      if (isVehicle) {
        const vn = ent.vx * nx + ent.vz * nz;
        if (vn < 0) {
          hitHard = Math.max(hitHard, -vn);
          ent.vx -= nx * vn * 1.22;
          ent.vz -= nz * vn * 1.22;
          ent.vx *= 0.88;
          ent.vz *= 0.88;
        }
      }
    }
  }
  return hitHard;
}

export function raySphereHit(ro, rd, center, radius, maxT) {
  const ocX = ro.x - center.x;
  const ocY = ro.y - center.y;
  const ocZ = ro.z - center.z;
  const b = ocX * rd.x + ocY * rd.y + ocZ * rd.z;
  const c = ocX * ocX + ocY * ocY + ocZ * ocZ - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  return t > 0.2 && t < maxT ? t : -1;
}

export function rayAABBHit(ro, rd, minX, maxX, minY, maxY, minZ, maxZ, maxT) {
  let tmin = 0.05;
  let tmax = maxT;
  const slab = (o, d, mn, mx) => {
    if (Math.abs(d) < 1e-8) return o >= mn && o <= mx;
    let t1 = (mn - o) / d;
    let t2 = (mx - o) / d;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    return tmin <= tmax;
  };
  if (
    slab(ro.x, rd.x, minX, maxX) &&
    slab(ro.y, rd.y, minY, maxY) &&
    slab(ro.z, rd.z, minZ, maxZ)
  ) {
    return tmin;
  }
  return -1;
}

export function findWorldWallDist(ctx, ro, rd, maxRange = 165) {
  let best = maxRange;
  if (rd.y < -1e-4) {
    const tg = -ro.y / rd.y;
    if (tg > 0.2 && tg < best) best = tg;
  }
  const walls = ctx.walls;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    if (w.active === false) continue;
    const t = rayAABBHit(ro, rd, w.minX, w.maxX, 0, w.h, w.minZ, w.maxZ, best);
    if (t > 0 && t < best) best = t;
  }
  return best;
}
