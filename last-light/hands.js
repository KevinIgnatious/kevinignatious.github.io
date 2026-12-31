// First-person hands for Last Light: a gloved hand and sleeve sculpted in code, a small finger rig,
// and a solver that closes the fingers around whatever they hold.
//
// Hand space (right hand): wrist at the origin, fingers point to -Z, back of the hand is +Y, thumb on the -X side.
// The left hand is the same thing mirrored in X. Units are metres.
import * as THREE from './lib/three.min.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------------------
// Skeleton: index, middle, ring, little, thumb; three joints each
// ---------------------------------------------------------------------------
const FINGERS = [
  { base: V(-0.0295, 0.000, -0.0900), len: [0.0430, 0.0265, 0.0165], r: [0.0112, 0.0101, 0.0093, 0.0084], spread: 0.05, roll: -0.10 },
  { base: V(-0.0085, 0.003, -0.0945), len: [0.0470, 0.0305, 0.0170], r: [0.0114, 0.0103, 0.0095, 0.0086], spread: 0.01, roll: -0.03 },
  { base: V(0.0125, 0.001, -0.0905), len: [0.0435, 0.0285, 0.0168], r: [0.0110, 0.0099, 0.0092, 0.0083], spread: -0.03, roll: 0.05 },
  { base: V(0.0318, -0.004, -0.0820), len: [0.0340, 0.0210, 0.0155], r: [0.0101, 0.0090, 0.0083, 0.0076], spread: -0.08, roll: 0.13 },
  { base: V(-0.0190, -0.010, -0.0190), len: [0.0440, 0.0330, 0.0190], r: [0.0165, 0.0124, 0.0112, 0.0098], thumb: true },
];
// the thumb's own frame: -Z along the bone, -Y the way it bends (across the palm)
const THUMB_Q = (() => {
  const f = V(-0.62, -0.30, -0.72).normalize(), d = V(0.78, -0.55, -0.45); d.addScaledVector(f, -d.dot(f)).normalize();
  const z = f.clone().negate(), y = d.clone().negate(), x = y.clone().cross(z); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
})();
// pose = five fingers x [spread, bend 1, bend 2, bend 3, roll], plus nothing else: 25 numbers
const REST = [[0.03, 0.26, 0.34, 0.2, 0], [0, 0.26, 0.36, 0.2, 0], [-0.02, 0.26, 0.36, 0.2, 0], [-0.05, 0.26, 0.34, 0.2, 0], [0, 0.05, 0.12, 0.16, 0]];
const restPose = () => REST.flat();
const _e = new THREE.Euler(0, 0, 0, 'ZYX'), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = V(0, 0, 0);
function rootQuat(out, k, pose) {
  const F = FINGERS[k], o = k * 5; _e.set(-pose[o + 1], (F.spread || 0) + pose[o], (F.roll || 0) + pose[o + 4], 'ZYX'); out.setFromEuler(_e);
  return F.thumb ? out.premultiply(THUMB_Q) : out;
}
// joint positions of one finger for a pose: [base, joint 2, joint 3, tip]
function chain(k, pose, out) {
  const F = FINGERS[k], q = rootQuat(_q, k, pose); out[0].copy(F.base);
  for (let j = 0; j < 3; j++) {
    if (j) q.multiply(_q2.setFromAxisAngle(_v.set(1, 0, 0), -pose[k * 5 + 1 + j]));
    out[j + 1].set(0, 0, -F.len[j]).applyQuaternion(q).add(out[j]);
  }
  return out;
}
const newChain = () => [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];

// ---------------------------------------------------------------------------
// The sculpture: a distance field of the gloved hand in its resting pose, turned into a mesh
// ---------------------------------------------------------------------------
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
function cone(px, py, pz, a, b, ra, rb) { // rounded cone from a to b
  const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z, x = px - a.x, y = py - a.y, z = pz - a.z, t = clamp((x * bx + y * by + z * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return Math.hypot(x - bx * t, y - by * t, z - bz * t) - (ra + (rb - ra) * t);
}
function ell(px, py, pz, cx, cy, cz, rx, ry, rz) { const x = (px - cx) / rx, y = (py - cy) / ry, z = (pz - cz) / rz, k = Math.sqrt(x * x + y * y + z * z); return (k - 1) * Math.min(rx, ry, rz) * (k > 1 ? 1 : 1); }
const restChains = FINGERS.map((F, k) => chain(k, restPose(), newChain()));
const META = [0, 1, 2, 3].map(k => V(FINGERS[k].base.x * 0.62, 0.001, -0.006)); // where each knuckle's hand bone starts
const CUFF_END = 0.058;
const cuffR = z => 0.0322 + 0.0098 * smooth(0.0, CUFF_END, z);
function palmField(x, y, z) {
  let d = 1;
  for (let k = 0; k < 4; k++) d = smin(d, cone(x, y, z, META[k], FINGERS[k].base, 0.0142, 0.0128 - (k === 3 ? 0.0012 : 0)), 0.013);
  d = smin(d, ell(x, y, z, 0.0245, -0.0125, -0.040, 0.0150, 0.0135, 0.036), 0.010);     // heel pad under the little finger
  d = smin(d, ell(x, y, z, -0.004, -0.0135, -0.078, 0.034, 0.0095, 0.014), 0.010);      // pads at the finger roots
  for (let k = 0; k < 4; k++) { const b = FINGERS[k].base; d = smin(d, Math.hypot(x - b.x, y - b.y - 0.0045, z - b.z) - 0.0096, 0.006); } // knuckles
  // wrist and flared cuff
  const w = Math.hypot(x, (y + 0.001) * 1.24), cd = Math.max((w - cuffR(z)) * 0.93, z - CUFF_END, -0.004 - z);
  d = smin(d, cd, 0.014);
  const hem = Math.hypot(Math.max(0, Math.abs(z - CUFF_END + 0.005) - 0.003), w - cuffR(z) - 0.0002) - 0.0024; // rolled hem
  const belt = Math.hypot(Math.max(0, Math.abs(z - 0.011) - 0.0055), w - cuffR(z) + 0.0006) - 0.0026;           // wrist strap
  return Math.min(d, hem, belt);
}
function thumbField(x, y, z) {
  const c = restChains[4], r = FINGERS[4].r;
  let d = smin(cone(x, y, z, c[0], c[1], r[0], r[1] + 0.0008), cone(x, y, z, c[1], c[2], r[1], r[2]), 0.006);
  return smin(d, cone(x, y, z, c[2], c[3], r[2] + 0.0006, r[3]), 0.003);
}
function fingerField(k, x, y, z) {
  const c = restChains[k], r = FINGERS[k].r;
  let d = smin(cone(x, y, z, c[0], c[1], r[0], r[1]), cone(x, y, z, c[1], c[2], r[1] + 0.0006, r[2]), 0.003);
  return smin(d, cone(x, y, z, c[2], c[3], r[2] + 0.0005, r[3]), 0.0025);
}
function field(x, y, z) {
  let p = palmField(x, y, z), f = 1;
  if (z < -0.055) for (let k = 0; k < 4; k++) f = smin(f, fingerField(k, x, y, z), 0.0022);
  p = smin(p, f, 0.0075);
  if (z < 0.02 && x < 0.03) p = smin(p, thumbField(x, y, z), 0.0145); // the web between thumb and hand
  return p;
}
// surface nets: one vertex per crossed cell, pulled onto the true surface, so the mesh is even and smooth
function sculpt(cell, cz) { // cz: longer cells along the fingers, where the shape changes slowly
  const lo = [-0.108, -0.080, -0.196], hi = [0.056, 0.044, 0.076], n = lo.map((l, i) => Math.ceil((hi[i] - l) / (i === 2 ? cz : cell)) + 1), [nx, ny, nz] = n;
  const F = new Float32Array(nx * ny * nz), id = (i, j, k) => i + nx * (j + ny * k), B = 4, reach = Math.hypot(cell, cell, cz) * 2.6 + 0.003;
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) for (let i = 0; i < nx; i += B) {
    const c = field(lo[0] + (i + 1.5) * cell, lo[1] + (j + 1.5) * cell, lo[2] + (k + 1.5) * cz), far = Math.abs(c) > reach;
    for (let c2 = k; c2 < Math.min(nz, k + B); c2++) for (let b = j; b < Math.min(ny, j + B); b++) for (let a = i; a < Math.min(nx, i + B); a++) F[id(a, b, c2)] = far ? c : field(lo[0] + a * cell, lo[1] + b * cell, lo[2] + c2 * cz);
  }
  const pos = [], nor = [], idx = [], at = new Int32Array(nx * ny * nz).fill(-1), g = [0, 0, 0], h = 0.0007;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    const s0 = F[id(i, j, k)] < 0; let same = true;
    for (let q = 1; q < 8 && same; q++) same = (F[id(i + (q & 1), j + (q >> 1 & 1), k + (q >> 2))] < 0) === s0;
    if (same) continue;
    for (let e = 0; e < 12; e++) {
      const ax = e >> 2, u = e & 1, w = e >> 1 & 1, a = ax === 0 ? [0, u, w] : ax === 1 ? [u, 0, w] : [u, w, 0], b = a.slice(); b[ax] = 1;
      const fa = F[id(i + a[0], j + a[1], k + a[2])], fb = F[id(i + b[0], j + b[1], k + b[2])]; if (fa < 0 === fb < 0) continue;
      const t = fa / (fa - fb); sx += a[0] + (b[0] - a[0]) * t; sy += a[1] + (b[1] - a[1]) * t; sz += a[2] + (b[2] - a[2]) * t; c++;
    }
    let x = lo[0] + (i + sx / c) * cell, y = lo[1] + (j + sy / c) * cell, z = lo[2] + (k + sz / c) * cz;
    for (let it = 0; it < 2; it++) {
      const d = field(x, y, z); g[0] = field(x + h, y, z) - d; g[1] = field(x, y + h, z) - d; g[2] = field(x, y, z + h) - d; const L = Math.hypot(...g) || 1;
      const m = clamp(d, -cell * 0.6, cell * 0.6); if (it === 0) { x -= g[0] / L * m; y -= g[1] / L * m; z -= g[2] / L * m; }
    }
    const L = Math.hypot(...g) || 1; at[id(i, j, k)] = pos.length / 3; pos.push(x, y, z); nor.push(g[0] / L, g[1] / L, g[2] / L);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = F[id(i, j, k)] < 0;
    const quad = (a, b, c, d) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (s) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c); };
    if (s !== F[id(i + 1, j, k)] < 0) quad(at[id(i, j - 1, k - 1)], at[id(i, j, k - 1)], at[id(i, j, k)], at[id(i, j - 1, k)]);
    if (s !== F[id(i, j + 1, k)] < 0) quad(at[id(i - 1, j, k - 1)], at[id(i - 1, j, k)], at[id(i, j, k)], at[id(i, j, k - 1)]);
    if (s !== F[id(i, j, k + 1)] < 0) quad(at[id(i - 1, j - 1, k)], at[id(i, j - 1, k)], at[id(i, j, k)], at[id(i - 1, j, k)]);
  }
  return { pos, nor, idx };
}
// how far along a finger a point is, and its angle around the finger (0 on the back)
const restDorsal = FINGERS.map((F, k) => { const q = rootQuat(new THREE.Quaternion(), k, restPose()), out = []; for (let j = 0; j < 3; j++) { if (j) q.multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -REST[k][1 + j])); out.push({ up: V(0, 1, 0).applyQuaternion(q), side: V(1, 0, 0).applyQuaternion(q), dir: V(0, 0, -1).applyQuaternion(q) }); } return out; });
function along(k, x, y, z, out) {
  const c = restChains[k], F = FINGERS[k]; let bd = 1e9, s0 = 0;
  for (let j = 0; j < 3; j++) {
    const a = c[j], f = restDorsal[k][j], dx = x - a.x, dy = y - a.y, dz = z - a.z, t = dx * f.dir.x + dy * f.dir.y + dz * f.dir.z, tc = clamp(t, j ? 0 : -0.03, j === 2 ? F.len[2] + 0.02 : F.len[j]), tk = j === 2 ? Math.min(tc, F.len[2]) : tc;
    const d = Math.hypot(dx - f.dir.x * tk, dy - f.dir.y * tk, dz - f.dir.z * tk) - F.r[j];
    if (d < bd) { bd = d; const u = dx * f.up.x + dy * f.up.y + dz * f.up.z, w = dx * f.side.x + dy * f.side.y + dz * f.side.z, over = Math.max(0, t - F.len[2]); out.j = j; out.s = s0 + (j === 2 && over > 0 ? F.len[2] + F.r[3] * Math.asin(clamp(over / F.r[3], 0, 1)) : tc); out.r = Math.hypot(u, w); out.th = Math.atan2(w, u); }
    s0 += F.len[j];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Texture: painted straight onto the sculpture, then unwrapped (dorsal and palm side of every part)
// ---------------------------------------------------------------------------
const NT = new Float32Array(32768); { let s = 7919; for (let i = 0; i < 32768; i++) { s = Math.imul(s ^ s >>> 15, 2246822519) + 3266489917 | 0; NT[i] = (s >>> 8 & 0xffff) / 65535; } }
function noise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let a = x - i, b = y - j, c = z - k; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
  const A = i & 31, A1 = i + 1 & 31, B = (j & 31) << 5, B1 = (j + 1 & 31) << 5, C = (k & 31) << 10, C1 = (k + 1 & 31) << 10;
  const p = NT[A + B + C] * (1 - a) + NT[A1 + B + C] * a, q = NT[A + B1 + C] * (1 - a) + NT[A1 + B1 + C] * a, r = NT[A + B + C1] * (1 - a) + NT[A1 + B + C1] * a, t = NT[A + B1 + C1] * (1 - a) + NT[A1 + B1 + C1] * a;
  return (p * (1 - b) + q * b) * (1 - c) + (r * (1 - b) + t * b) * c;
}
const _al = {};
// a line of stitching: a pressed groove with a dashed thread beside it. d = distance to the line, s = distance along it
function stitch(o, d, s, w = 1) {
  const a = Math.abs(d); if (a > 0.0045) return;
  o.h -= 0.9 * w * (1 - smooth(0.0002, 0.0011, a)); o.t *= 1 - 0.55 * w * (1 - smooth(0.0002, 0.0013, a));
  const e = Math.abs(a - 0.0021), on = smooth(0.18, 0.3, Math.abs((s / 0.0034 % 1 + 1) % 1 - 0.5) * 2 > 0.36 ? 1 : 0);
  if (d > 0) { const k = (1 - smooth(0.0003, 0.0008, e)) * on * w; o.h += k * 0.55; o.thread = Math.max(o.thread, k); }
}
function paintGlove(o, x, y, z, nx, ny, nz, part, dorsal) {
  const big = noise(x * 42 + 9, y * 42 + 3, z * 42), mid = noise(x * 120, y * 120 + 7, z * 120), fine = noise(x * 620, y * 620, z * 620 + 3), pore = noise(x * 1500, y * 1500, z * 1500);
  o.h = fine * 0.42 + pore * 0.22 + mid * 0.5; o.t = 0.80 + big * 0.24 + (mid - 0.5) * 0.20 + (pore - 0.5) * 0.10; o.thread = 0; o.dark = 0; o.metal = 0;
  let wear = 0;
  if (part > 0) {
    const k = part - 1, A = along(k, x, y, z, _al), L = FINGERS[k].len, back = Math.cos(A.th);
    // skin folds where each joint bends
    for (let j = k === 4 ? 1 : 0; j < 3; j++) {
      const sj = (j > 0 ? L[0] : 0) + (j > 1 ? L[1] : 0), d = A.s - sj, wob = (noise(x * 260, y * 260, z * 260) - 0.5) * 0.004, near = 1 - smooth(0.002, 0.0095, Math.abs(d));
      if (near <= 0) continue;
      const fold = Math.pow(0.5 + 0.5 * Math.cos((d + wob) / 0.0036 * Math.PI * 2), 3) * near * (back > 0 ? 0.75 : 1); o.h -= fold * 1.5; o.t *= 1 - fold * 0.30;
      if (back > 0.3 && Math.abs(d) < 0.008) wear = Math.max(wear, near * (back - 0.3) * 1.3);
    }
    if (dorsal === 1 && k < 4) { // a panel seam along each side of the finger's back
      const arc = Math.abs(A.th) * A.r - 0.0105; if (A.s > 0.012 && A.s < L[0] + L[1] + L[2] + 0.004) stitch(o, arc, A.s, 0.9);
    }
    const tip = smooth(L[0] + L[1] + 0.004, L[0] + L[1] + 0.012, A.s); if (tip > 0 && back < 0.35) { o.dark = Math.max(o.dark, tip * 0.45 * smooth(0.35, -0.2, back)); } // grubby finger pads
    if (k === 4) { stitch(o, A.th * A.r + 0.001, A.s, A.s > 0.02 ? 0.8 : 0); }
  } else if (z < 0.004) {
    if (ny > 0) { // back of the hand: three raised points, and pads over the knuckles
      for (const lx of [-0.019, 0.0018, 0.0215]) { const lz = clamp((z + 0.078) / 0.056, 0, 1), cx = lx * (1.04 - lz * 0.30), d = x - cx; if (z > -0.080 && z < -0.016) { o.h += 0.8 * (1 - smooth(0.0008, 0.0026, Math.abs(d))); stitch(o, d + 0.0004, z, 0.75); } }
      for (let k = 0; k < 4; k++) { const b = FINGERS[k].base, d = Math.hypot(x - b.x, z - b.z - 0.001); wear = Math.max(wear, 1 - smooth(0.003, 0.011, d)); }
      const dz = z + 0.080 + (x * x) * 6; stitch(o, dz, x, 0.8);
      const c = Math.pow(0.5 + 0.5 * Math.cos((z + 0.004 + (big - 0.5) * 0.012) / 0.0062 * Math.PI * 2), 4) * smooth(-0.026, -0.010, z); o.h -= c * 1.6; o.t *= 1 - c * 0.28; // folds above the wrist
    } else { // sewn-on palm patch, dark with use, and the lines of the palm
      const px = (x - 0.004) / 0.032, pz = (z + 0.052) / 0.036, e = (Math.pow(Math.abs(px), 3.2) + Math.pow(Math.abs(pz), 3.2)) ** (1 / 3.2) - 1, d = e * 0.033; stitch(o, -d, Math.atan2(pz, px) * 0.033, 1);
      if (d < 0) { o.h += 0.5 + pore * 0.5; o.t *= 0.70; o.dark = Math.max(o.dark, 0.25); }
      const l1 = Math.abs(z + 0.070 + x * 0.25), l2 = Math.abs(Math.hypot(x + 0.040, z + 0.024) - 0.043); for (const l of [l1, l2]) { const c = 1 - smooth(0.0003, 0.0022, l); o.h -= c * 1.4; o.t *= 1 - c * 0.35; }
    }
  } else { // cuff
    const th = Math.atan2(x, y), r = cuffR(z);
    const strap = 1 - smooth(0.0072, 0.0078, Math.abs(z - 0.011));
    if (strap > 0) { o.t = mix(o.t, 0.42 + fine * 0.12, strap); o.h += strap * 0.6; if (Math.abs(Math.abs(z - 0.011) - 0.0055) < 0.0004) o.h -= 0.6;
      const bx = Math.abs(th * r - 0.004), bz = Math.abs(z - 0.011); if (bx < 0.0085 && bz < 0.0092 && (bx > 0.0058 || bz > 0.0064 || Math.abs(th * r - 0.004) < 0.0010)) { o.metal = 1; o.h = 2.6 + fine * 0.1; } }
    else {
      const c = Math.pow(0.5 + 0.5 * Math.sin(z * 520 + th * 2.4 + big * 7), 3) * smooth(0.016, 0.026, z) * (1 - smooth(0.040, 0.056, z)); o.h -= c * 1.6; o.t *= 1 - c * 0.24;
      stitch(o, z - CUFF_END + 0.0125, th * r, 0.9); if (Math.abs(th) > 2.6) stitch(o, (Math.PI - Math.abs(th)) * r, z, 1);
      wear = Math.max(wear, smooth(CUFF_END - 0.006, CUFF_END - 0.002, z) * 0.8);
      if (z > CUFF_END - 0.006) { const in2 = smooth(0.0010, 0.0030, r - Math.hypot(x, (y + 0.001) * 1.24)); o.t *= 1 - in2 * 0.86; o.h *= 1 - in2; } // shadow inside the opening
    }
  }
  o.wear = wear * (0.45 + mid * 0.9);
  const s1 = noise(x * 74 + 31, y * 74 + 11, z * 74 + 5) * 0.50 + noise(x * 190 + 3, y * 190, z * 190 + 8) * 0.30 + fine * 0.20; o.stain = Math.max(smooth(0.60, 0.68, s1), smooth(0.52, 0.64, s1) * 0.35, smooth(0.80, 0.86, fine * 0.6 + pore * 0.4) * 0.6); // soot and old oil, in patches and specks
}
const GLOVE_RGB = [128, 101, 74], STAIN_RGB = [38, 27, 21], WEAR_RGB = [176, 150, 118], THREAD_RGB = [196, 170, 124], METAL_RGB = [176, 142, 78], SLEEVE_RGB = [84, 86, 66];

function buildGlove(high, size) {
  const { pos, nor, idx } = sculpt(high ? 0.0045 : 0.0051, high ? 0.0061 : 0.0068), nv = pos.length / 3, part = new Uint8Array(nv), ao = new Float32Array(nv), nearest = {};
  for (let i = 0; i < nv; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]; let best = palmField(x, y, z), p = 0;
    if (z < -0.05) for (let k = 0; k < 4; k++) { const d = fingerField(k, x, y, z) + 0.0004; if (d < best) { best = d; p = k + 1; } }
    if (z < 0.02) { const d = thumbField(x, y, z) + 0.001; if (d < best) p = 5; }
    part[i] = p;
    ao[i] = clamp(0.38 + 0.62 * field(x + nor[i * 3] * 0.009, y + nor[i * 3 + 1] * 0.009, z + nor[i * 3 + 2] * 0.009) / 0.0085, 0.25, 1);
  }
  // charts: part x (back, palm side)
  const charts = new Map(), P = [], N = [], UV = [], IX = [], SI = [], SW = [], AO = [];
  const flat = (p, dorsal, i) => {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]; let th, r, s;
    if (p) { along(p - 1, x, y, z, _al); th = _al.th; r = _al.r; s = -_al.s; } else { th = Math.atan2(x, y + 0.006); r = Math.hypot(x, y + 0.006); s = z; }
    if (!dorsal) { th = Math.PI - th; if (th > Math.PI) th -= Math.PI * 2; }
    return [th * r, s];
  };
  // how strongly each bone holds a vertex
  const skin = i => {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], p = part[i], w = new Map(), add = (b, v) => { if (v > 0.002) w.set(b, (w.get(b) || 0) + v); };
    const fore = smooth(-0.006, 0.020, z);
    if (!p) { // palm, with a little give near the thumb and fingers
      const t = clamp(0.5 - (thumbField(x, y, z) - palmField(x, y, z)) / 0.014, 0, 0.5) * (1 - fore); let left = 1 - fore - t; add(1, fore); add(2 + 12, t);
      for (let k = 0; k < 4 && z < -0.06; k++) { const f = clamp(0.5 - (fingerField(k, x, y, z) - palmField(x, y, z)) / 0.010, 0, 0.5) * left; add(2 + k * 3, f); left -= f; }
      add(0, left); return w;
    }
    const k = p - 1, A = along(k, x, y, z, _al), L = FINGERS[k].len, b = 2 + k * 3, r = FINGERS[k].r, w1 = 0.62 * r[1], w2 = 0.62 * r[2];
    const t2 = smooth(L[0] - w1, L[0] + w1, A.s), t3 = smooth(L[0] + L[1] - w2, L[0] + L[1] + w2, A.s);
    let root = k === 4 ? clamp(0.5 - (palmField(x, y, z) - thumbField(x, y, z)) / 0.014, 0, 0.5) : Math.max(1 - smooth(-0.007, 0.010, A.s), clamp(0.5 - (palmField(x, y, z) - fingerField(k, x, y, z)) / 0.010, 0, 0.5)); root *= 1 - t2;
    add(0, root); add(b, (1 - root) * (1 - t2)); add(b + 1, (1 - root) * t2 * (1 - t3)); add(b + 2, (1 - root) * t3); return w;
  };
  const map = new Map(), vert = (i, c) => {
    const key = i * 16 + c; if (map.has(key)) return map.get(key);
    const n = P.length / 3, [u, v] = flat(c >> 1, c & 1, i), C = charts.get(c) || { u0: 1, v0: 1, u1: -1, v1: -1, v: [], k: 1 }; charts.set(c, C);
    C.u0 = Math.min(C.u0, u); C.u1 = Math.max(C.u1, u); C.v0 = Math.min(C.v0, v); C.v1 = Math.max(C.v1, v); C.v.push(n);
    P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); N.push(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]); UV.push(u, v); AO.push(ao[i]);
    const w = [...skin(i)].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = w.reduce((a, b) => a + b[1], 0); for (let q = 0; q < 4; q++) { SI.push(w[q] ? w[q][0] : 0); SW.push(w[q] ? w[q][1] / sum : 0); }
    map.set(key, n); return n;
  };
  const triChart = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2], p = part[a] === part[b] || part[a] === part[c] ? part[a] : part[b];
    let d = 0; for (const i of [a, b, c]) { let uy; if (p) { const A = along(p - 1, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], _al); uy = Math.cos(A.th) * A.r; } else uy = pos[i * 3 + 1] + 0.006 + nor[i * 3 + 1] * 0.004; d += uy; }
    const ch = p * 2 + (d > 0 ? 1 : 0); IX.push(vert(a, ch), vert(b, ch), vert(c, ch)); triChart.push(ch);
  }
  // sleeve: heavy wool, bunched where it runs into the cuff
  const S0 = P.length / 3, su = high ? 20 : 16, sv = high ? 40 : 24, z0 = 0.044, z1 = 0.49, SC = { u0: 0, v0: 0, u1: 0.13, v1: z1 - z0, v: [], k: 0.44 };
  const sr = (th, z) => {
    const t = (z - z0) / (z1 - z0), base = mix(0.0385, 0.053, Math.pow(t, 0.8)), bunch = 1 - smooth(0.05, 0.30, z - z0) * 0.55;
    const f1 = Math.sin((z - 0.02) * 150 + Math.sin(th * 1 + 0.7) * 1.9 + Math.sin(th * 2 + z * 30) * 0.8), f2 = Math.sin(th * 3 - z * 70 + Math.sin(z * 55) * 1.4);
    return base + (Math.pow(0.5 + 0.5 * f1, 1.6) - 0.35) * 0.0068 * bunch * smooth(0, 0.02, z - z0) + f2 * 0.0022 * smooth(0.01, 0.08, z - z0);
  };
  const sp = (th, z) => { const r = sr(th, z); return [Math.sin(th) * r, Math.cos(th) * r * 0.90 - (z - z0) * 0.02, z]; };
  charts.set(20, SC);
  for (let j = 0; j <= sv; j++) for (let i = 0; i <= su; i++) {
    const th = (i / su) * Math.PI * 2 - Math.PI, z = z0 + (z1 - z0) * Math.pow(j / sv, 1.25), p = sp(th, z), a = sp(th + 0.02, z), b = sp(th, z + 0.001), ux = a[0] - p[0], uy = a[1] - p[1], uz = 0, vx = b[0] - p[0], vy = b[1] - p[1], vz = b[2] - p[2];
    let X = vy * uz - vz * uy, Y = vz * ux - vx * uz, Z = vx * uy - vy * ux; const L = -Math.hypot(X, Y, Z); X /= L; Y /= L; Z /= L; if (X * p[0] + Y * p[1] < 0) { X = -X; Y = -Y; Z = -Z; }
    const f = sr(th, z) - mix(0.0385, 0.053, Math.pow((z - z0) / (z1 - z0), 0.8));
    SC.v.push(P.length / 3); P.push(...p); N.push(X, Y, Z); UV.push(i / su * 0.27, z - z0); AO.push(clamp(0.80 + f * 62, 0.36, 1.06) * smooth(-0.02, 0.030, z - z0)); SI.push(1, 0, 0, 0); SW.push(1, 0, 0, 0);
    if (i < su && j < sv) { const q = S0 + j * (su + 1) + i, w = q + su + 1; IX.push(q, q + 1, w, q + 1, w + 1, w); triChart.push(20, 20); }
  }
  SC.u1 = 0.27;
  // check the sleeve faces outwards
  { const q = IX.length - 6, A = IX.slice(q, q + 3).map(i => V(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])), n = A[1].clone().sub(A[0]).cross(A[2].clone().sub(A[0])); if (n.x * A[0].x + n.y * A[0].y < 0) for (let t = 0; t < triChart.length; t++) if (triChart[t] === 20) { const s = IX[t * 3]; IX[t * 3] = IX[t * 3 + 1]; IX[t * 3 + 1] = s; } }
  // pack the charts into one square
  const list = [...charts.values()].map(c => { c.w = (c.u1 - c.u0) * c.k; c.h = (c.v1 - c.v0) * c.k; if (c.w > c.h) { c.turn = true; [c.w, c.h] = [c.h, c.w]; } return c; }).sort((a, b) => b.h - a.h), gap = 5 / size;
  let sc = 9; for (; sc > 0.5; sc *= 0.985) { let x = gap, y = gap, row = 0, ok = true; for (const c of list) { const w = c.w * sc, h = c.h * sc; if (x + w + gap > 1) { x = gap; y += row + gap; row = 0; } c.x = x; c.y = y; x += w + gap; row = Math.max(row, h); if (y + h + gap > 1 || w + gap * 2 > 1) { ok = false; break; } } if (ok) break; }
  for (const c of list) for (const n of c.v) { const u = (UV[n * 2] - c.u0) * c.k * sc, v = (UV[n * 2 + 1] - c.v0) * c.k * sc; UV[n * 2] = c.x + (c.turn ? v : u); UV[n * 2 + 1] = c.y + (c.turn ? u : v); }
  const tex = paint(P, N, UV, AO, IX, triChart, size, high, 1 / (sc * size));
  const geo = side => {
    const g = new THREE.BufferGeometry(), p = new Float32Array(P), n = new Float32Array(N), ix = IX.slice();
    if (side < 0) { for (let i = 0; i < p.length; i += 3) { p[i] = -p[i]; n[i] = -n[i]; } for (let i = 0; i < ix.length; i += 3) { const s = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = s; } }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(UV), 2));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(SI), 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(SW), 4)); g.setIndex(ix);
    return g;
  };
  return { geo, tex, tris: IX.length / 3, verts: P.length / 3 };
}
// fills the texture by walking every triangle in the unwrap and painting the point of the hand it covers
function paint(P, N, UV, AO, IX, chart, size, high, texel) {
  const n = size * size, rgb = new Uint8ClampedArray(n * 4), H = new Float32Array(n), R = new Float32Array(n), full = new Uint8Array(n), o = {};
  for (let t = 0; t < chart.length; t++) {
    const a = IX[t * 3], b = IX[t * 3 + 1], c = IX[t * 3 + 2], ax = UV[a * 2] * size, ay = UV[a * 2 + 1] * size, bx = UV[b * 2] * size, by = UV[b * 2 + 1] * size, cx = UV[c * 2] * size, cy = UV[c * 2 + 1] * size, D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (Math.abs(D) < 1e-6) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx))), y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5, u = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / D, v = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / D, w = 1 - u - v; if (u < -0.02 || v < -0.02 || w < -0.02) continue;
      const i = y * size + x, at = (A, q) => A[a * 3 + q] * w + A[b * 3 + q] * u + A[c * 3 + q] * v, X = at(P, 0), Y = at(P, 1), Z = at(P, 2), ao = AO[a] * w + AO[b] * u + AO[c] * v; let r, g, bl;
      if (chart[t] === 20) {
        const th = Math.atan2(X, Y) * 0.045, wv = Math.sin((th + Z) * 1250), wv2 = Math.sin((th - Z) * 1250), big = noise(X * 36, Y * 36, Z * 36 + 4), mid = noise(X * 140, Y * 140, Z * 140), hair = noise(X * 900, Y * 900, Z * 900), k = (0.62 + big * 0.34 + mid * 0.22 + (wv * 0.5 + wv2 * 0.25) * 0.10 + (hair - 0.5) * 0.24) * ao, st = smooth(0.62, 0.72, big * 0.7 + mid * 0.3) * 0.55;
        r = mix(SLEEVE_RGB[0] * k, 34, st); g = mix(SLEEVE_RGB[1] * k, 28, st); bl = mix(SLEEVE_RGB[2] * k, 22, st); H[i] = wv * 0.35 + wv2 * 0.2 + hair * 0.6 + mid * 0.6; R[i] = 0.95;
      } else {
        paintGlove(o, X, Y, Z, at(N, 0), at(N, 1), at(N, 2), chart[t] >> 1, chart[t] & 1);
        const k = o.t * ao, we = clamp(o.wear * 0.62, 0, 0.7), st = clamp(o.stain * 0.84 + o.dark * 0.7, 0, 0.93) * (1 - we * 0.5);
        const f = q => { let c = mix(GLOVE_RGB[q], WEAR_RGB[q], we) * k; c = mix(c, STAIN_RGB[q] * (0.6 + o.t * 0.5), st); c = mix(c, THREAD_RGB[q] * ao * 0.9, o.thread * (1 - st * 0.6)); return mix(c, METAL_RGB[q] * (0.7 + o.t * 0.4), o.metal); };
        r = f(0); g = f(1); bl = f(2); H[i] = o.h - o.stain * 0.12; R[i] = o.metal ? 0.38 : 0.60 + (o.t - 0.9) * 0.3 + o.stain * 0.12 - we * 0.12;
      }
      rgb[i * 4] = r; rgb[i * 4 + 1] = g; rgb[i * 4 + 2] = bl; rgb[i * 4 + 3] = 255; full[i] = 1;
    }
  }
  // bleed the edges outwards so filtering never picks up the background
  for (let pass = 0; pass < 4; pass++) { const add = []; for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) { const i = y * size + x; if (full[i]) continue; for (const j of [i - 1, i + 1, i - size, i + size]) if (full[j]) { add.push(i, j); break; } } for (let q = 0; q < add.length; q += 2) { const i = add[q], j = add[q + 1]; for (let e = 0; e < 4; e++) rgb[i * 4 + e] = rgb[j * 4 + e]; H[i] = H[j]; R[i] = R[j]; full[i] = 1; } }
  for (let i = 0; i < n; i++) if (!full[i]) { rgb[i * 4] = 90; rgb[i * 4 + 1] = 62; rgb[i * 4 + 2] = 38; rgb[i * 4 + 3] = 255; }
  const mk = (data, srgb) => { const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; };
  const out = { map: mk(rgb, true) };
  if (high) {
    const nm = new Uint8ClampedArray(n * 4), rm = new Uint8ClampedArray(n * 4), k = 0.00042 / texel;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = y * size + x, a = H[y * size + Math.max(0, x - 1)], b = H[y * size + Math.min(size - 1, x + 1)], c = H[Math.max(0, y - 1) * size + x], d = H[Math.min(size - 1, y + 1) * size + x], X = (a - b) * k, Y = (c - d) * k, L = 1 / Math.hypot(X, Y, 1); nm[i * 4] = (X * L * 0.5 + 0.5) * 255; nm[i * 4 + 1] = (Y * L * 0.5 + 0.5) * 255; nm[i * 4 + 2] = (L * 0.5 + 0.5) * 255; nm[i * 4 + 3] = 255; rm[i * 4 + 1] = clamp(R[i], 0.05, 1) * 255; rm[i * 4 + 3] = 255; }
    out.normalMap = mk(nm); out.roughnessMap = mk(rm);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Gripping: put the palm on a surface, then close every finger until it touches
// ---------------------------------------------------------------------------
// things that can be held, as distance fields in the space of the thing: box (rounded), rod (capsule)
export const box = (c, half, r = 0.006, q = null) => { const inv = q ? (q.isQuaternion ? q.clone() : new THREE.Quaternion().setFromEuler(new THREE.Euler(...q))).invert() : null, t = V(0, 0, 0); return p => { t.copy(p).sub(c); if (inv) t.applyQuaternion(inv); const x = Math.abs(t.x) - half[0] + r, y = Math.abs(t.y) - half[1] + r, z = Math.abs(t.z) - half[2] + r; return Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0) - r; }; };
export const rod = (a, b, ra, rb = ra) => p => cone(p.x, p.y, p.z, a, b, ra, rb);
const LIMIT = [1.45, 1.72, 1.15];
const _c = newChain(), _p = V(0, 0, 0), _inv = new THREE.Matrix4(), _hm = new THREE.Matrix4();
// hand matrix from: contact point c, the way the palm faces n, the way the fingers point f. `palm` is the spot of the palm that touches
export function handMatrix(side, { c, n, f, palm = [0.001, -0.0205, -0.056] }) {
  const y = n.clone().normalize().negate(), z = f.clone().negate(); z.addScaledVector(y, -z.dot(y)).normalize(); const x = y.clone().cross(z);
  const m = new THREE.Matrix4().makeBasis(x, y, z), p = V(palm[0] * side, palm[1], palm[2]).applyMatrix4(m); return m.setPosition(c.x - p.x, c.y - p.y, c.z - p.z);
}
// things: list of distance fields in the object's space. Returns { m: hand -> object matrix (as position + quaternion), pose }
export function grasp(side, spec, things) {
  const m = spec.m || handMatrix(side, spec), pose = restPose(), hit = p => { _p.set(p.x * side, p.y, p.z).applyMatrix4(m); let d = 1; for (const t of things) d = Math.min(d, t(_p)); return d; };
  const _s = V(0, 0, 0);
  // deepest overlap of finger k from joint j outwards
  const depth = (k, j0) => { chain(k, pose, _c); let d = 1; const r = FINGERS[k].r; for (let j = j0; j < 3; j++) for (let q = 1; q <= 4; q++) { const t = q / 4; _s.lerpVectors(_c[j], _c[j + 1], t); d = Math.min(d, hit(_s) - mix(r[j], r[j + 1], t)); } return d; };
  const squash = spec.squash ?? 0.0012;
  for (let k = 0; k < 5; k++) {
    const o = k * 5, want = spec.fingers && spec.fingers[k];
    if (want && want.length) { for (let j = 0; j < 5; j++) pose[o + j] = want[j] || 0; continue; }
    if (want && want.to) { reach(k, pose, want, m, side, hit); continue; }
    const lim = k === 4 ? [0.7, 0.9, 1.1] : LIMIT, st = 0.03;
    pose[o] = spec.spread ? spec.spread[k] || 0 : 0; pose[o + 1] = spec.open ? spec.open[k] ?? 0 : k === 4 ? 0 : -0.1; pose[o + 2] = pose[o + 3] = 0.02;
    if (k === 4 && spec.thumb) { pose[o] = spec.thumb[0]; pose[o + 4] = spec.thumb[1]; }
    const free = [true, true, true];
    for (let it = 0; it < 90 && (free[0] || free[1] || free[2]); it++) for (let j = 0; j < 3; j++) { // all joints fold together; each stops when its own part of the finger lands
      if (!free[j]) continue; const was = pose[o + 1 + j], was2 = pose[o + 2 + j];
      pose[o + 1 + j] = Math.min(lim[j], was + st * (j === 0 ? 1 : j === 1 ? 1.15 : 0.7));
      if (depth(k, j) < -squash) { pose[o + 1 + j] = was; free[j] = false; for (let q = 0; q < j; q++) free[q] = false; } else if (pose[o + 1 + j] >= lim[j]) free[j] = false;
    }
    if (spec.relax) for (let j = 1; j < 4; j++) pose[o + j] *= spec.relax;
  }
  const g = { pos: V(0, 0, 0), quat: new THREE.Quaternion(), pose }; m.decompose(g.pos, g.quat, V(1, 1, 1)); return g;
}
// bends finger k so its pad lands on `want.to` (object space) without passing through things
function reach(k, pose, want, m, side, hit) {
  const o = k * 5, goal = want.to.clone().applyMatrix4(_inv.copy(m).invert()); goal.x *= side;
  const r = FINGERS[k].r, lo = k === 4 ? [-0.7, -0.6, -0.15, -0.35, -1.1] : [-0.25, -0.35, 0, 0, 0], hi = k === 4 ? [0.7, 0.9, 0.9, 1.1, 1.1] : [0.25, 1.4, 1.6, 1.1, 0], s = V(0, 0, 0), rest = want.rest || (k === 4 ? [0, 0.1, 0.15, 0.2, 0] : [0, 0.3, 0.5, 0.3, 0]);
  const cost = () => { chain(k, pose, _c); s.lerpVectors(_c[2], _c[3], 0.8); let c = (s.distanceTo(goal) - (want.gap ?? r[3])) ** 2 * 9e3; for (let j = 0; j < 3; j++) for (let q = 1; q <= 3; q++) { s.lerpVectors(_c[j], _c[j + 1], q / 3); const d = hit(s) - mix(r[j], r[j + 1], q / 3) + 0.001; if (d < 0) c += d * d * 2.4e4; } for (let j = 0; j < 5; j++) c += (pose[o + j] - rest[j]) ** 2 * (want.loose ?? 0.004); return c; };
  for (let j = 0; j < 5; j++) pose[o + j] = rest[j];
  let best = cost();
  for (let st = 0.32; st > 0.006; st *= 0.62) for (let it = 0; it < 4; it++) for (let j = 0; j < 5; j++) for (const d of [st, -st]) { const was = pose[o + j]; pose[o + j] = clamp(was + d, lo[j], hi[j]); const c = cost(); if (c < best) best = c; else pose[o + j] = was; }
}
// the fingers of a finished grasp as rods, so the other hand can close over them
export function handRods(side, g, only) {
  const m = new THREE.Matrix4().compose(g.pos, g.quat, V(1, 1, 1)), out = [], c = newChain();
  for (let k = 0; k < 5; k++) { if (only && !only.includes(k)) continue; chain(k, g.pose, c); const w = c.map(p => V(p.x * side, p.y, p.z).applyMatrix4(m)), r = FINGERS[k].r; for (let j = 0; j < 3; j++) out.push(rod(w[j], w[j + 1], r[j], r[j + 1])); }
  return out;
}

// ---------------------------------------------------------------------------
// Arms
// ---------------------------------------------------------------------------
export function createHands({ HIGH, lit }) {
  const G = buildGlove(HIGH, HIGH ? 512 : 256), geo = { 1: G.geo(1), '-1': G.geo(-1) };
  const mat = lit({ matte: true, ...G.tex, ...(HIGH ? { roughness: 1, normalScale: new THREE.Vector2(1, 1) } : {}) }); mat.userData.shared = true;
  const restQ = pose => { const out = []; for (let k = 0; k < 5; k++) { out.push(rootQuat(new THREE.Quaternion(), k, pose)); for (let j = 1; j < 3; j++) out.push(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -pose[k * 5 + 1 + j])); } return out; };
  // one arm: a group at the palm, with bones inside. bones: 0 palm, 1 forearm, then three per finger
  function makeArm(side) {
    const g = new THREE.Group(), mesh = new THREE.SkinnedMesh(geo[side], mat), bones = [new THREE.Bone(), new THREE.Bone()]; bones[0].add(bones[1]);
    const q = restQ(restPose());
    for (let k = 0; k < 5; k++) for (let j = 0; j < 3; j++) {
      const b = new THREE.Bone(), F = FINGERS[k]; if (j) { b.position.set(0, 0, -F.len[j - 1]); bones[bones.length - 1].add(b); } else { b.position.set(F.base.x * side, F.base.y, F.base.z); bones[0].add(b); }
      b.quaternion.copy(q[k * 3 + j]); if (side < 0) { b.quaternion.y *= -1; b.quaternion.z *= -1; } bones.push(b);
    }
    mesh.add(bones[0]); g.add(mesh); g.updateMatrixWorld(true); mesh.bind(new THREE.Skeleton(bones), mesh.matrixWorld); mesh.frustumCulled = false;
    g.userData = { arm: true, side, bones, mesh, pose: restPose(), shown: null };
    setPose(g, g.userData.pose, true); return g;
  }
  function setPose(arm, pose, force) {
    const u = arm.userData; if (!force && u.shown && u.shown.every((v, i) => Math.abs(v - pose[i]) < 1e-4)) return;
    u.shown = [...pose];
    for (let k = 0; k < 5; k++) for (let j = 0; j < 3; j++) { const b = u.bones[2 + k * 3 + j]; if (j) b.quaternion.setFromAxisAngle(_v.set(1, 0, 0), -pose[k * 5 + 1 + j]); else rootQuat(b.quaternion, k, pose); if (u.side < 0) { b.quaternion.y *= -1; b.quaternion.z *= -1; } }
  }
  // turns the forearm so it runs from the wrist towards the elbow (a point in the space the arm lives in), as far as a wrist can bend
  const e = V(0, 0, 0), qi = new THREE.Quaternion(), Z = V(0, 0, 1);
  function aimForearm(arm, elbow, max = 1.12) {
    e.copy(elbow).sub(arm.position).applyQuaternion(qi.copy(arm.quaternion).invert()).normalize();
    const a = Math.acos(clamp(e.z, -1, 1)); if (a > max) { const s = Math.sin(max) / (Math.hypot(e.x, e.y) || 1); e.set(e.x * s, e.y * s, Math.cos(max)); }
    arm.userData.bones[1].quaternion.setFromUnitVectors(Z, e);
  }
  return { makeArm, setPose, aimForearm, stats: { tris: G.tris, verts: G.verts }, mat, geo };
}
// blends two poses into out
export function mixPose(out, a, b, t) { for (let i = 0; i < 25; i++) out[i] = a[i] + (b[i] - a[i]) * t; return out; }
export const OPEN = restPose();

// ---------------------------------------------------------------------------
// Springs: solved exactly, so they move the same at 30 and 240 frames a second
// ---------------------------------------------------------------------------
export class Spring {
  constructor(hz = 3, damp = 0.6) { this.x = 0; this.v = 0; this.w = hz * Math.PI * 2; this.z = damp; }
  step(goal, dt) {
    const { w, z } = this, d = this.x - goal, e = Math.exp(-z * w * dt);
    if (z < 0.999) { const wd = w * Math.sqrt(1 - z * z), c = Math.cos(wd * dt), s = Math.sin(wd * dt), b = (this.v + z * w * d) / wd; this.x = goal + e * (d * c + b * s); this.v = e * (this.v * c - (d * w + this.v * z) * w / wd * s); }
    else { const b = this.v + w * d; this.x = goal + e * (d + b * dt); this.v = e * (this.v - w * b * dt); }
    return this.x;
  }
  hit(v) { this.v += v; }
}
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

// ---------------------------------------------------------------------------
// How each part of a gun is held. Built from the gun's `anchors`, so the same hands fit any gun.
// A hold is { pos, quat, pose, part }: where the hand sits relative to that part of the gun (or to the gun itself).
// ---------------------------------------------------------------------------
export const partOf = (u, name) => name === 'slide' ? u.slide && u.slide[0] : u[name];
const X = V(1, 0, 0), tiltQ = s => new THREE.Quaternion().setFromAxisAngle(X, -s);
export function makeHolds(u) {
  const A = u.anchors, G = A.grip, cache = {}, stock = G.slant > 0.7, up = V(0, 1, 0);
  const tq = tiltQ(G.slant), T = A.trigger, fw = (A.frameW || Math.max(0.024, Math.min(G.width, 0.036))) / 2, top = u.sight.y - 0.004, floor = T.y + 0.014;
  const gripBox = box(G.pos, [G.width / 2, G.length / 2, G.depth / 2], Math.min(G.width, G.depth) * 0.36, tq);
  const frame = box(V(0, (top + floor) / 2, (u.tip.z + 0.03) / 2), [fw, Math.max(0.006, (top - floor) / 2), Math.max(0.02, (0.03 - u.tip.z) / 2)], 0.003);
  const F = A.fore, foreQ = tiltQ(F.slant || 0), foreBox = box(F.pos, [F.width / 2, F.height / 2, F.length / 2], Math.min(F.width, F.height) * 0.38, F.kind === 'vertical' ? foreQ : null);
  const vert = F.kind === 'vertical' ? box(F.pos, [F.width / 2, (F.length > F.height ? F.length : F.height) / 2, (F.length > F.height ? F.height : F.length) / 2], F.width * 0.36, foreQ) : null;
  // relative to a part: remember the offset from the part's resting place (`part` is a name: the holds are shared by every copy of the gun)
  const rest = {}; for (const k of ['mag', 'pump', 'cover', 'slide']) { const o = partOf(u, k); if (o) { o.updateMatrix(); rest[k] = o.matrix.clone().invert(); } }
  const onPart = (g, part) => { if (!rest[part]) return g; const m = rest[part].clone().multiply(new THREE.Matrix4().compose(g.pos, g.quat, V(1, 1, 1))); m.decompose(g.pos, g.quat, V(1, 1, 1)); g.part = part; return g; };
  const hq = stock ? tiltQ(0.42) : tq; // on a straight stock the hand sits flatter than the wood does
  const right = (index, thumb) => {
    const n = (stock ? V(-0.86, 0.10, -0.48) : V(-0.84, 0, -0.54)).applyQuaternion(hq), f = V(stock ? -0.34 : -0.04, 0.02, -1).applyQuaternion(hq), side = V(fw + 0.0005, T.y + 0.027, T.z - 0.012);
    return grasp(1, { c: stock ? V(0.008, -0.004, 0.004) : V(0.004, -0.004, 0.0), n, f, palm: [-0.0285, -0.0185, -0.047], fingers: {
      0: { to: index === 'frame' ? side : T.clone().add(V(0.001, 0, index === 'press' ? 0.006 : 0.0015)), rest: index === 'frame' ? [0.05, 0.15, 0.25, 0.15, 0] : [0, 0.45, 0.75, 0.4, 0], gap: index === 'frame' ? 0.0085 : 0.0095 },
      4: { to: thumb || (stock ? V(-G.width / 2 - 0.001, -0.012, -0.022) : V(-fw, floor + 0.012, T.z + 0.004)), loose: 0.003 } } }, [gripBox, frame]);
  };
  const make = {
    grip: () => right('frame'), trig: () => right('trigger'), press: () => right('press'),
    release: () => right('frame', A.release || V(-fw, floor + 0.016, T.z + 0.022)),
    fist: () => grasp(1, { c: V(0.004, -0.004, 0), n: V(-0.84, 0, -0.54).applyQuaternion(tq), f: V(-0.04, 0.02, -1).applyQuaternion(tq), palm: [-0.0285, -0.0185, -0.047], fingers: { 4: { to: V(-fw, floor + 0.012, T.z + 0.004) } } }, [gripBox, frame]),
    fore: () => {
      if (F.kind === 'pistol') { // thumbs forward: palm on the open panel, fingers over the right hand's, tight under the trigger guard
        const rh = handRods(1, hold('trig'), [1, 2, 3]);
        return grasp(-1, { c: V(-G.width / 2 - 0.0005, G.pos.y + 0.006, G.pos.z + 0.004), n: V(0.90, 0.06, 0.40), f: V(0.40, -0.26, -0.88), palm: [-0.004, -0.0205, -0.052], fingers: { 4: { to: V(-fw - 0.001, floor + 0.004, T.z - 0.030), rest: [0.1, 0.0, 0.05, 0.05, 0], loose: 0.006 } } }, [gripBox, frame, ...rh]);
      }
      if (F.kind === 'vertical') return grasp(-1, { c: F.pos.clone().add(V(-F.width / 2, -0.007, 0.004)), n: V(0.96, 0.05, 0.22), f: V(0.22, -0.02, -0.97), palm: [-0.004, -0.0205, -0.054], fingers: { 4: { to: F.pos.clone().add(V(F.width * 0.2, 0.022, F.height ? Math.min(F.length, F.height) / 2 : 0.02)), loose: 0.004 } } }, [vert, frame]);
      // under the fore-end: palm up, elbow down, fingers up the far side, thumb along the near side
      const p = F.pos.clone().add(V(-F.width * 0.10, -F.height / 2, 0)), tight = F.kind === 'pump';
      return grasp(-1, { c: p, n: V(0.36, 0.93, 0.06), f: V(0.80, -0.10, -0.62), palm: [0.004, -0.0205, -0.062], fingers: { 4: { to: V(-F.width / 2, F.pos.y + F.height * 0.18, F.pos.z - (tight ? 0.030 : 0.040)), loose: 0.004 } } }, [foreBox]);
    },
    mag: () => {
      const M = A.mag, q = tiltQ(M.slant), at = (x, y, z) => V(x, y, z).applyQuaternion(q).add(M.pos), L = M.length, body = box(at(0, -L / 2, 0), [M.width / 2, L / 2, M.depth / 2], Math.min(M.width, M.depth) * 0.25, q), low = Math.max(-L + 0.012, -L * 0.72);
      const wide = M.width > 0.06; // an ammunition box is carried from below
      if (wide) return onPart(grasp(-1, { c: at(-M.width * 0.12, -L, 0), n: V(0.25, 0.96, 0).applyQuaternion(q), f: V(0.55, 0.05, -0.83), palm: [0, -0.0205, -0.058] }, [body]), 'mag');
      return onPart(grasp(-1, { c: at(-M.width / 2, low, M.depth * 0.18), n: V(0.94, 0.10, -0.34).applyQuaternion(q), f: V(0.06, 0.34, -0.94).applyQuaternion(q), palm: [-0.004, -0.0205, -0.056], fingers: { 4: { to: at(M.width * 0.1, low + 0.026, M.depth / 2), loose: 0.004 } } }, [body]), 'mag');
    },
    rack: () => {
      const R = A.rack, part = 'slide';
      if (R.kind === 'slide') return onPart(grasp(-1, { c: V(-0.002, top - 0.001, R.pos.z), n: V(0.18, -0.98, 0), f: V(0.93, -0.10, -0.36), palm: [0, -0.0205, -0.060], fingers: { 4: { to: V(-fw, top - 0.012, R.pos.z + 0.030) } } }, [frame]), part);
      const knob = box(R.pos, [0.012, 0.007, 0.007], 0.004), s = R.side;
      if (s > 0) return onPart(grasp(-1, { c: R.pos.clone().add(V(-0.004, 0.012, 0.004)), n: V(0.35, -0.90, -0.25), f: V(0.90, 0.12, -0.42), palm: [0.012, -0.0205, -0.094] }, [knob, frame]), part); // over the top to the far side
      return onPart(grasp(-1, { c: R.pos.clone().add(V(-0.012, 0, 0.006)), n: V(0.72, 0.10, -0.68), f: V(0.42, 0.20, -0.88), palm: [0.014, -0.0205, -0.092], fingers: { 4: { to: R.pos.clone().add(V(-0.004, 0.010, 0.006)) } } }, [knob, frame]), part);
    },
    bolt: () => { const R = A.rack, knob = rod(R.pos.clone().add(V(-0.012, 0, 0)), R.pos, 0.006, 0.010); return onPart(grasp(1, { c: R.pos.clone().add(V(0.009, -0.004, 0.004)), n: V(-0.80, 0.25, -0.55), f: V(-0.30, 0.42, -0.86), palm: [-0.018, -0.0205, -0.088], fingers: { 4: { to: R.pos.clone().add(V(-0.004, 0.008, 0.006)) } } }, [knob]), 'slide'); },
    slap: () => grasp(-1, { c: A.release || V(-fw, floor + 0.02, T.z - 0.02), n: V(0.98, -0.05, -0.18), f: V(0.05, 0.62, -0.78), palm: [0.002, -0.0215, -0.074], fingers: { 0: [0.02, 0.10, 0.12, 0.08], 1: [0, 0.10, 0.12, 0.08], 2: [0, 0.12, 0.14, 0.08], 3: [-0.02, 0.16, 0.16, 0.08], 4: [0.2, 0.1, 0.1, 0.1] } }, []),
    cover: () => { const c = u.cover.position, w = A.coverW || 0.055, box0 = box(V(0, c.y + 0.006, c.z + 0.075), [w / 2, 0.012, 0.075], 0.004); return onPart(grasp(-1, { c: V(-w * 0.18, c.y + 0.018, c.z + 0.105), n: V(0.22, -0.97, 0), f: V(0.86, -0.06, -0.50), palm: [0.004, -0.0205, -0.066], fingers: { 4: { to: V(-w / 2, c.y + 0.006, c.z + 0.135) } } }, [box0]), 'cover'); },
    // loose rounds: held at the fingertips, relative to the round itself
    round: () => {
      const n = u.cls, z0 = V(0, 0, -0.03), z1 = V(0, 0, 0.03);
      const g = n === 'cannon' ? grasp(-1, { c: V(-0.006, -0.020, 0.018), n: V(0.30, 0.94, 0.05), f: V(0.86, -0.12, -0.50), palm: [0.004, -0.0205, -0.086], fingers: { 4: { to: V(-0.018, 0.010, 0.020) } } }, [rod(z0, z1, 0.021)])
        : u.key === 'carbine' ? grasp(-1, { c: V(-0.002, 0.040, 0.010), n: V(0.30, -0.95, 0), f: V(0.62, -0.30, -0.72), palm: [0.008, -0.0205, -0.098], fingers: { 4: { to: V(-0.008, 0.024, 0.030) } } }, [box(V(0, 0, 0), [0.009, 0.034, 0.028], 0.004)])
        : n === 'boom' ? grasp(-1, { c: V(-0.014, -0.011, 0.020), n: V(0.40, 0.74, 0.51), f: V(0.85, 0.20, -0.45), palm: [0.004, -0.0205, -0.090], fingers: { 4: { to: V(-0.024, 0.006, 0.026) } } }, [box(V(0, 0, 0), [0.028, 0.010, 0.034], 0.009)])
        : grasp(-1, { c: V(-0.004, -0.010, 0.022), n: V(0.42, 0.88, -0.22), f: V(0.38, 0.16, -0.90), palm: [0.008, -0.0205, -0.098], fingers: { 4: { to: V(-0.008, 0.003, 0.030) } } }, [rod(z0, z1, 0.0105)]);
      g.part = 'round'; return g;
    },
    belt: () => { const b = u.belt[Math.min(1, u.belt.length - 1)].position; return grasp(-1, { c: b.clone().add(V(-0.004, 0.006, 0.010)), n: V(0.25, -0.94, -0.22), f: V(0.80, -0.22, -0.56), palm: [0.010, -0.0205, -0.098], fingers: { 4: { to: b.clone().add(V(-0.012, 0.004, 0.014)) } } }, [box(b, [0.02, 0.006, 0.02], 0.003)]); },
    pouch: () => { const g = grasp(-1, { c: V(-0.10, -0.36, 0.10), n: V(0.9, 0, -0.4), f: V(0.25, -0.35, -0.90), fingers: Object.fromEntries([0, 1, 2, 3].map(k => [k, [0, 0.5, 0.6, 0.35]])) }, []); return g; },
    swing: () => grasp(-1, { c: V(-0.16, -0.20, 0.06), n: V(0.95, 0.1, 0), f: V(0.1, 0.35, -0.93), fingers: { 0: [0, 1.15, 1.45, 0.8], 1: [0, 1.2, 1.5, 0.8], 2: [0, 1.25, 1.5, 0.8], 3: [0, 1.25, 1.45, 0.8], 4: [0.35, 0.45, 0.6, 0.7] } }, []),
  };
  if (F.kind === 'pump') { const f = make.fore; make.fore = () => onPart(f(), 'pump'); }
  const hold = name => cache[name] || (cache[name] = make[name]());
  return hold;
}
