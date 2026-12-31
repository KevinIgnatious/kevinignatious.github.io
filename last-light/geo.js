// Shape tools for the gun models: solids built from profiles, in metres, with crisp or smooth normals,
// even texture scale, and a per-face tint and edge-wear value that the gun materials read.
import * as THREE from './lib/three.min.js';

const V2 = (x, y) => new THREE.Vector2(x, y);
export class Solid {
  constructor(P, U = null, W = null, crease = 42) { this.P = P; this.U = U; this.W = W || new Float32Array(P.length / 3); this.T = null; this.crease = crease; }
  // colour multiplier (0..4 per channel); a number is grey
  tint(r, g = r, b = r) { this.T = [r, g, b]; return this; }
  wear(k) { this.W = this.W.map(w => w * k); return this; }
  allWear(w) { this.W = new Float32Array(this.P.length / 3).fill(w); return this; }
  apply(m) {
    const e = m.elements, P = this.P;
    for (let i = 0; i < P.length; i += 3) { const x = P[i], y = P[i + 1], z = P[i + 2]; P[i] = e[0] * x + e[4] * y + e[8] * z + e[12]; P[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; P[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]; }
    return this;
  }
  move(x, y, z) { return this.apply(new THREE.Matrix4().makeTranslation(x, y, z)); }
  rot(x, y = 0, z = 0) { return this.apply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z))); }
  // rotate about a point
  turn(x, y, z, px, py, pz) { return this.move(-px, -py, -pz).rot(x, y, z).move(px, py, pz); }
  scale(x, y = x, z = x) { return this.apply(new THREE.Matrix4().makeScale(x, y, z)); }
  clone() { const s = new Solid(Float32Array.from(this.P), this.U && this.U.slice(), this.W.slice(), this.crease); s.T = this.T; return s; }
  mirror() { // across x = 0
    const s = this.clone(), P = s.P;
    for (let i = 0; i < P.length; i += 9) { P[i] *= -1; P[i + 3] *= -1; P[i + 6] *= -1; for (let k = 0; k < 3; k++) { const a = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = a; } if (s.U) for (let k = 0; k < 2; k++) { const j = i / 3 * 2 + 2 + k, a = s.U[j]; s.U[j] = s.U[j + 2]; s.U[j + 2] = a; } const j = i / 3 + 1, w = s.W[j]; s.W[j] = s.W[j + 1]; s.W[j + 1] = w; }
    return s;
  }
}
// corners [a, b, radius?] -> outline with those corners rounded
export function round(pts, n = 3) {
  const out = [], N = pts.length;
  for (let i = 0; i < N; i++) {
    const [x, y, r] = pts[i]; if (!r) { out.push([x, y]); continue; }
    const a = pts[(i + N - 1) % N], b = pts[(i + 1) % N];
    let ax = a[0] - x, ay = a[1] - y, bx = b[0] - x, by = b[1] - y; const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); ax /= la; ay /= la; bx /= lb; by /= lb;
    const half = Math.acos(Math.max(-1, Math.min(1, ax * bx + ay * by))) / 2; let t = r / Math.tan(half); t = Math.min(t, la * 0.49, lb * 0.49); const rr = t * Math.tan(half);
    const cx = x + (ax + bx) / Math.hypot(ax + bx, ay + by) * rr / Math.sin(half), cy = y + (ay + by) / Math.hypot(ax + bx, ay + by) * rr / Math.sin(half);
    let p = Math.atan2(y + ay * t - cy, x + ax * t - cx), q = Math.atan2(y + by * t - cy, x + bx * t - cx), d = q - p; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
    const k = Math.max(1, Math.round(n * Math.abs(d) / 1.57 + 0.3)); for (let j = 0; j <= k; j++) out.push([cx + Math.cos(p + d * j / k) * rr, cy + Math.sin(p + d * j / k) * rr]);
  }
  return out;
}
export const circle = (x, y, r, n = 14, a0 = 0) => Array.from({ length: n }, (_, i) => [x + Math.cos(a0 + i / n * Math.PI * 2) * r, y + Math.sin(a0 + i / n * Math.PI * 2) * r]);
// outline pushed through a thickness; rounded edges get wear, since that is where a finish rubs off
function extrude(pts, t0, t1, { b = 0.0006, seg = 2, holes = [], ew = 0.5, crease = 42 } = {}) {
  const t = t1 - t0; b = Math.min(b, t * 0.45);
  const sh = new THREE.Shape(pts.map(p => V2(p[0], p[1]))); sh.holes = holes.map(h => new THREE.Path(h.map(p => V2(p[0], p[1]))));
  const g = new THREE.ExtrudeGeometry(sh, { depth: t - 2 * b, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: seg, steps: 1, curveSegments: 1 });
  g.translate(0, 0, t0 + b); const gi = g.index ? g.toNonIndexed() : g, P = gi.attributes.position.array, W = new Float32Array(P.length / 3); g.dispose();
  if (ew) for (let i = 0; i < P.length; i += 9) {
    const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1, k = Math.abs(nz / l);
    const wide = Math.max(Math.hypot(ux, uy), Math.hypot(vx, vy)); // short outline steps are rounded corners
    if ((k > 0.08 && k < 0.97) || (k < 0.08 && wide < 0.0013)) W[i / 3] = W[i / 3 + 1] = W[i / 3 + 2] = ew;
  }
  return new Solid(Float32Array.from(P), null, W, crease);
}
// side view outline [z, y] with a thickness across x (a width, or [x0, x1])
export const plate = (pts, w, o) => { const [a, b] = Array.isArray(w) ? w : [-w / 2, w / 2]; return extrude(pts, -b, -a, o).rot(0, -Math.PI / 2); };
// front view outline [x, y] running from z0 to z1
export const bar = (pts, z0, z1, o) => extrude(pts, z0, z1, o);
// top view outline [x, z] from y0 to y1
export const slab = (pts, y0, y1, o) => extrude(pts.map(p => [p[0], -p[1]]), y0, y1, o).rot(-Math.PI / 2);
export const box = (w, h, d, x = 0, y = 0, z = 0, b = 0.0006, o = {}) => extrude([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], -d / 2, d / 2, { b: Math.min(b, w * 0.3, h * 0.3, d * 0.3), seg: 1, ...o }).move(x, y, z);

// skin over a run of closed rings (same number of points each), both ends capped
export function loft(rings, { wear = null, tints = null, crease = 42, ew = 0, cap0 = true, cap1 = true, flatUV = false, dir = 0 } = {}) {
  const n = rings[0].length, P = [], U = [], W = []; let vol = 0, u = 0; let per = 0; const v = [0];
  const mid = rings[Math.floor(rings.length / 2)]; for (let i = 0; i < n; i++) { const a = mid[i], b = mid[(i + 1) % n]; per += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); v.push(per); }
  const cen = r => { const c = [0, 0, 0]; for (const p of r) { c[0] += p[0] / n; c[1] += p[1] / n; c[2] += p[2] / n; } return c; };
  const tri = (a, b, c, ua, ub, uc, w) => {
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2], acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2], nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    if (nx * nx + ny * ny + nz * nz < 1e-20) return; vol += a[0] * nx + a[1] * ny + a[2] * nz;
    P.push(...a, ...b, ...c); U.push(...ua, ...ub, ...uc); W.push(w, w, w);
  };
  const cap = (r, flip, w) => {
    const c = cen(r); let nx = 0, ny = 0, nz = 0; for (let i = 0; i < n; i++) { const a = r[i], b = r[(i + 1) % n]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); }
    const l = Math.hypot(nx, ny, nz); if (l < 1e-9) return; const N = new THREE.Vector3(nx / l, ny / l, nz / l), X = new THREE.Vector3(Math.abs(N.x) > 0.8 ? 0 : 1, 0, Math.abs(N.x) > 0.8 ? 1 : 0).cross(N).normalize(), Y = N.clone().cross(X);
    const q = r.map(p => V2((p[0] - c[0]) * X.x + (p[1] - c[1]) * X.y + (p[2] - c[2]) * X.z, (p[0] - c[0]) * Y.x + (p[1] - c[1]) * Y.y + (p[2] - c[2]) * Y.z));
    for (const f of THREE.ShapeUtils.triangulateShape(q, [])) { const [i, j, k] = flip ? [f[2], f[1], f[0]] : f; tri(r[i], r[j], r[k], [q[i].x, q[i].y], [q[j].x, q[j].y], [q[k].x, q[k].y], w); }
  };
  const Tn = tints ? [] : null;
  if (cap0) cap(rings[0], true, 0); if (Tn) while (Tn.length < P.length / 3) Tn.push(tints[0]);
  for (let s = 0; s < rings.length - 1; s++) {
    const A = rings[s], B = rings[s + 1], ca = cen(A), cb = cen(B); let du = Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]); if (du < 1e-5) du = Math.hypot(A[0][0] - B[0][0], A[0][1] - B[0][1], A[0][2] - B[0][2]); const w = wear ? wear[s] : 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n, ww = ew && Math.hypot(A[i][0] - A[j][0], A[i][1] - A[j][1], A[i][2] - A[j][2]) < 0.0013 ? Math.max(w, ew) : w; tri(A[i], A[j], B[j], [u, v[i]], [u, v[i + 1]], [u + du, v[i + 1]], ww); tri(A[i], B[j], B[i], [u, v[i]], [u + du, v[i + 1]], [u + du, v[i]], ww); }
    if (Tn) while (Tn.length < P.length / 3) Tn.push(tints[s]);
    u += du;
  }
  if (cap1) cap(rings[rings.length - 1], false, 0); if (Tn) while (Tn.length < P.length / 3) Tn.push(tints[rings.length - 1]);
  if (dir ? dir < 0 : vol < 0) for (let i = 0; i < P.length; i += 9) { for (let k = 0; k < 3; k++) { const a = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = a; } for (let k = 0; k < 2; k++) { const j = i / 3 * 2 + 2 + k, a = U[j]; U[j] = U[j + 2]; U[j + 2] = a; } }
  const s = new Solid(Float32Array.from(P), flatUV ? null : U, Float32Array.from(W), crease); if (Tn) s.perT = Tn; return s;
}
// turned part about the z axis: profile of [radius, z]; start and end at radius 0, or let it close on itself
export function lathe(prof, n = 20, { wear = null, tints = null, crease = 42, x = 0, y = 0 } = {}) {
  const rings = prof.map(([r, z]) => Array.from({ length: n }, (_, i) => { const a = (i + 0.5) / n * Math.PI * 2; return [x + Math.cos(a) * r, y + Math.sin(a) * r, z]; }));
  const e = prof[prof.length - 1], shut = Math.hypot(e[0] - prof[0][0], e[1] - prof[0][1]) < 1e-7; // a closed ring has no ends to cap
  return loft(rings, { wear, tints, crease, cap0: !shut && prof[0][0] > 0, cap1: !shut && e[0] > 0 });
}
// solid rod with lightly chamfered ends
export const rod = (r, z0, z1, n = 16, c = 0.0005, x = 0, y = 0) => { c = Math.min(c, r * 0.4); return lathe([[0, z0], [r - c, z0], [r, z0 + c], [r, z1 - c], [r - c, z1], [0, z1]], n, { x, y, wear: [0, 0.8, 0, 0.8, 0] }); };
// barrel with a real hole at the muzzle (the -z end)
export const barrel = (r, bore, z0, z1, n = 20, x = 0, y = 0, deep = 0.03) => { const c = Math.min(0.0008, (r - bore) * 0.4); return lathe([[0, z0 + deep], [bore, z0 + deep], [bore, z0 + c], [bore + c, z0], [r - c, z0], [r, z0 + c], [r, z1], [0, z1]], n, { x, y, wear: [0, 0, 0.9, 0.2, 0.9, 0, 0], tints: [0.05, 0.12, 0.7, 1, 1, 1, 1, 1] }); };
// round bar bent along a path
export function tube(pts, r, n = 6, steps = 16, closed = false) {
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), closed, 'centripetal'), g = new THREE.TubeGeometry(c, steps, r, n, closed), gi = g.toNonIndexed(), s = new Solid(Float32Array.from(gi.attributes.position.array), null, null, 75);
  g.dispose(); gi.dispose(); return s;
}
// horizontal slice of a grip or stock: from zf (front) to zb (back), width w, corner radii front and back; tilt raises the back
export function slice(y, zf, zb, w, rf, rb, { tilt = 0, x = 0, seg = 4 } = {}) {
  const h = w / 2, d = zb - zf, out = []; rf = Math.min(rf, h, d / 2); rb = Math.min(rb, h, d / 2);
  for (const [cx, cz, r, a0] of [[h - rb, zb - rb, rb, 0], [-h + rb, zb - rb, rb, 1], [-h + rf, zf + rf, rf, 2], [h - rf, zf + rf, rf, 3]]) for (let i = 0; i <= seg; i++) { const a = (a0 + i / seg) * Math.PI / 2, px = cx + Math.cos(a) * r, pz = cz + Math.sin(a) * r; out.push([x + px, y + (pz - (zf + zb) / 2) * tilt, pz]); }
  return out;
}
// upright slice of a stock or fore-end at z: from yb (bottom) to yt (top), width w, radii bottom and top
export const section = (z, yb, yt, w, rb, rt, o = {}) => slice(0, yb, yt, w, rb, rt, { ...o, tilt: 0 }).map(([x, , y]) => [x, y, z + (o.lean || 0) * (y - (yb + yt) / 2)]);

const LIM = 1 << 16;
// joins solids into one geometry: smooths across soft edges (weighted by face size, so flats stay flat), keeps hard ones
export function finish(solids, su = 1, sv = su) {
  let n = 0; for (const s of solids) n += s.P.length / 3;
  const pos = new Float32Array(n * 3), nor = new Int16Array(n * 4), uv = new Float32Array(n * 2), tint = new Uint8Array(n * 4); let o = 0;
  for (const s of solids) {
    const P = s.P, m = P.length / 3, F = new Float32Array(m), at = new Map(), keys = new Float64Array(m), cos = Math.cos(s.crease * Math.PI / 180); pos.set(P, o * 3); // F: face normal (length = twice its area)
    for (let i = 0; i < P.length; i += 9) {
      const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
      F[i / 3] = uy * vz - uz * vy; F[i / 3 + 1] = uz * vx - ux * vz; F[i / 3 + 2] = ux * vy - uy * vx;
      for (let k = 0; k < 9; k += 3) { const key = (Math.round(P[i + k] * 5e4) + LIM) + (Math.round(P[i + k + 1] * 5e4) + LIM) * 131072 + (Math.round(P[i + k + 2] * 5e4) + LIM) * 17179869184; keys[(i + k) / 3] = key; const l = at.get(key); if (l) l.push(i / 3); else at.set(key, [i / 3]); }
    }
    for (let v = 0; v < m; v++) {
      const f = v - v % 3, fx = F[f], fy = F[f + 1], fz = F[f + 2], fl = Math.hypot(fx, fy, fz) || 1e-12; let x = 0, y = 0, z = 0;
      for (const g of at.get(keys[v])) { const gx = F[g], gy = F[g + 1], gz = F[g + 2], gl = Math.hypot(gx, gy, gz) || 1e-12; if ((gx * fx + gy * fy + gz * fz) / (gl * fl) > cos) { x += gx; y += gy; z += gz; } }
      const l = Math.hypot(x, y, z) || 1, j = o + v; nor[j * 4] = x / l * 32767; nor[j * 4 + 1] = y / l * 32767; nor[j * 4 + 2] = z / l * 32767;
      if (s.U) { uv[j * 2] = s.U[v * 2] * su; uv[j * 2 + 1] = s.U[v * 2 + 1] * sv; }
      else { const ax = Math.abs(fx), ay = Math.abs(fy), az = Math.abs(fz), a = P[v * 3], b = P[v * 3 + 1], c = P[v * 3 + 2]; let q, r; if (ax >= ay && ax >= az) { q = c; r = b; } else if (ay >= az) { q = c; r = a; } else { q = a; r = b; } uv[j * 2] = q * su; uv[j * 2 + 1] = r * sv; }
      const T = s.T || [1, 1, 1], p = s.perT ? s.perT[v] : 1;
      for (let k = 0; k < 3; k++) tint[j * 4 + k] = Math.max(1, Math.min(255, Math.sqrt(T[k] * p) * 127.5)); tint[j * 4 + 3] = 255 - Math.min(255, Math.max(0, s.W[v] * 255));
    }
    o += m;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
  g.computeBoundingSphere(); return g;
}
