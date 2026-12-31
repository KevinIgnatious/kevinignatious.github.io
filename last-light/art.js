// Art for Last Light: every surface, figure and sky is generated here in code.
// Direction: a late-medieval timber keep at dusk. Firelight, limewash, oak, linen and worn steel.
import * as THREE from './lib/three.min.js';

const rnd = Math.random;
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// ---------------------------------------------------------------------------
// Noise
// ---------------------------------------------------------------------------
const N = 512;
// tileable fractal noise, normalised to 0..1
function field(base, octaves) {
  const out = new Float32Array(N * N); let amp = 1;
  for (let o = 0, p = base; o < octaves && p <= N; o++, p *= 2, amp *= 0.5) {
    const lat = new Float32Array(p * p); for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    for (let y = 0; y < N; y++) {
      const fy = y * p / N, y0 = fy | 0, ty = fy - y0, sy = ty * ty * (3 - 2 * ty), r0 = y0 * p, r1 = ((y0 + 1) % p) * p;
      for (let x = 0; x < N; x++) {
        const fx = x * p / N, x0 = fx | 0, tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % p;
        out[y * N + x] += amp * mix(mix(lat[r0 + x0], lat[r0 + x1], sx), mix(lat[r1 + x0], lat[r1 + x1], sx), sy);
      }
    }
  }
  let lo = 1e9, hi = -1e9; for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
  return out;
}
const F = [field(3, 6), field(5, 6), field(12, 5), field(64, 3)];
function at(f, u, v) {
  const x = (u - Math.floor(u)) * N, y = (v - Math.floor(v)) * N, x0 = x | 0, y0 = y | 0, tx = x - x0, ty = y - y0;
  const a = (y0 & 511) * N, b = ((y0 + 1) & 511) * N, c = x0 & 511, d = (x0 + 1) & 511;
  return mix(mix(f[a + c], f[a + d], tx), mix(f[b + c], f[b + d], tx), ty);
}
// tileable cells for masonry: edge = distance to the joint, id = a random value per stone
function cells(nx, ny, jitter) {
  const px = [], py = [], id = [];
  for (let i = 0; i < nx * ny; i++) { px.push(0.5 + (rnd() - 0.5) * jitter); py.push(0.5 + (rnd() - 0.5) * jitter); id.push(rnd()); }
  const out = { edge: 0, id: 0 };
  return (u, v) => {
    const x = (u - Math.floor(u)) * nx, y = (v - Math.floor(v)) * ny, cx = x | 0, cy = y | 0;
    let f1 = 9, f2 = 9, k = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const n = ((cy + j + ny) % ny) * nx + (cx + i + nx) % nx, ddx = Math.abs(cx + i + px[n] - x), ddy = Math.abs(cy + j + py[n] - y);
      const d = ddx * ddx * ddx + ddy * ddy * ddy; // squarish stones rather than bubbles
      if (d < f1) { f2 = f1; f1 = d; k = n; } else if (d < f2) f2 = d;
    }
    out.edge = Math.cbrt(f2) - Math.cbrt(f1); out.id = id[k]; return out;
  };
}

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------
// paint(u, v, o) sets o.r o.g o.b (0..255), o.h (height) and o.k (roughness); v runs upwards
function bake(size, paint, relief, high, rx = 1, ry = 1) {
  if (!high) size /= 2;
  const n = size * size, hgt = new Float32Array(n), col = new Uint8ClampedArray(n * 4), rough = new Uint8ClampedArray(n * 4), nor = new Uint8ClampedArray(n * 4);
  const o = { r: 0, g: 0, b: 0, h: 0, k: 0.9 };
  let dull = 1, shiny = 0;
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    paint((x + 0.5) / size, 1 - (y + 0.5) / size, o);
    const j = i * 4; hgt[i] = o.h; col[j] = o.r; col[j + 1] = o.g; col[j + 2] = o.b; col[j + 3] = 255;
    if (o.k < dull) dull = o.k; if (o.k > shiny) shiny = o.k;
    rough[j] = 255; rough[j + 1] = o.k * 255; rough[j + 2] = 255; rough[j + 3] = 255;
  }
  const k = relief * size / 512, m = size - 1;
  for (let y = 0, i = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
    const dx = (hgt[y * size + ((x + 1) & m)] - hgt[y * size + ((x - 1) & m)]) * k, dy = (hgt[((y + 1) & m) * size + x] - hgt[((y - 1) & m) * size + x]) * k, j = i * 4;
    if (high) {
      const l = 1 / Math.hypot(dx, dy, 1);
      nor[j] = (-dx * l * 0.5 + 0.5) * 255; nor[j + 1] = (dy * l * 0.5 + 0.5) * 255; nor[j + 2] = (l * 0.5 + 0.5) * 255; nor[j + 3] = 255;
    } else { const s = clamp(1 + (dx + dy) * 0.25, 0.5, 1.5); col[j] *= s; col[j + 1] *= s; col[j + 2] *= s; }
  }
  const tex = (data, srgb, aniso = 1) => {
    const t = new THREE.DataTexture(data, size, size); t.flipY = true; t.generateMipmaps = true; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = aniso; return t;
  };
  // sharp filtering at grazing angles is costly: spend it on the colour, where it shows
  if (!high) return { map: tex(col, true, 2) };
  const out = { map: tex(col, true, 4), normalMap: tex(nor, false, 2) };
  // an evenly rough surface needs a number, not a texture lookup per pixel
  return shiny - dull < 0.1 ? { ...out, roughness: (dull + shiny) / 2 } : { ...out, roughnessMap: tex(rough), roughness: 1 };
}
const set = (o, r, g, b, h, k) => { o.r = r; o.g = g; o.b = b; o.h = h; o.k = k; };

export function makeSurfaces(high, W, H) {
  const S = {};
  const rubble = cells(9, 12, 0.62), flags = cells(5, 5, 0.5);
  const stone = (u, v, o) => {
    const c = rubble(u + (at(F[2], u, v) - 0.5) * 0.03, v + (at(F[2], v, u) - 0.5) * 0.03);
    const n = at(F[1], u * 2, v * 2), f = at(F[3], u, v), joint = smooth(0.02, 0.2, c.edge + (f - 0.5) * 0.06), t = (0.66 + c.id * 0.34) * (0.72 + n * 0.45) * (0.84 + f * 0.32);
    const warm = c.id > 0.6 ? 1 : 0.93;
    const m = 0.7 + f * 0.4; set(o, mix(104 * m, 150 * t, joint), mix(94 * m, 139 * t * (0.97 + warm * 0.03), joint), mix(76 * m, 119 * t / warm, joint), joint * (0.4 + c.id * 0.25) + n * 0.35 + f * 0.16, 0.94);
  };
  // one 3 m bay: rubble footing, then cracked limewash with stone showing where it has fallen away
  const wall = (seed, whole) => bake(high ? 1024 : 512, (u, v, o) => {
    const a = at(F[0], u + seed, v + seed * 0.7) - whole, b = at(F[1], u + seed, v), f = at(F[3], u * 2, v * 2);
    const lime = smooth(0, 0.02, v - 0.3 - (b - 0.5) * 0.12) * (1 - smooth(0.7, 0.72, a + (f - 0.5) * 0.05));
    stone(u, v, o);
    if (lime > 0) {
      const crack = 1 - smooth(0.002, 0.012, Math.abs(at(F[1], u + 0.37 + seed, v + 0.11) - 0.52)), damp = smooth(0.75, 0.3, v + (a - 0.5) * 0.5), soot = smooth(0.72, 1, v + (b - 0.5) * 0.25);
      const streak = at(F[2], u * 2, v * 0.12), t = (0.8 + b * 0.22 + f * 0.05) * (1 - damp * 0.28) * (1 - soot * 0.5) * (1 - crack * 0.45) * (0.88 + streak * 0.14);
      o.r = mix(o.r, 206 * t, lime); o.g = mix(o.g, 190 * t * (1 - damp * 0.03), lime); o.b = mix(o.b, 158 * t * (1 - damp * 0.1), lime);
      o.h = mix(o.h, 0.95 + a * 0.15 + b * 0.1 + f * 0.04 - crack * 0.2, lime); o.k = mix(o.k, 0.96, lime);
    }
  }, 6, high);
  S.wall = wall(0, 0.03); S.wall2 = wall(0.43, 0.22);
  S.stone = bake(512, stone, 5, high);
  S.floor = bake(high ? 1024 : 512, (u, v, o) => {
    const c = flags(u + (at(F[2], u, v) - 0.5) * 0.02, v), a = at(F[0], u, v), n = at(F[1], u, v), f = at(F[3], u * 2, v * 2), joint = smooth(0.005, 0.09, c.edge + (f - 0.5) * 0.04);
    const dirt = smooth(0.5, 0.75, a), t = (0.7 + c.id * 0.35) * (0.72 + n * 0.45) * (0.9 + f * 0.2), wet = smooth(0.62, 0.8, at(F[0], u + 0.4, v + 0.2));
    let r = mix(66, 128 * t, joint), g = mix(56, 118 * t, joint), b = mix(42, 102 * t, joint);
    r = mix(r, 84 * (0.7 + f * 0.5), dirt * 0.7); g = mix(g, 68 * (0.7 + f * 0.5), dirt * 0.7); b = mix(b, 46 * (0.7 + f * 0.5), dirt * 0.7);
    const w = 1 - wet * 0.35; set(o, r * w, g * w, b * w, joint * (0.35 + c.id * 0.12) + n * 0.28 + f * 0.14, mix(0.88, 0.5, wet * joint));
  }, 4, high, W, H);
  const grain = (u, v) => { const w = at(F[1], u * 0.5, v) * 0.35; return at(F[2], u * 0.12, v * 2 + w) * 0.6 + at(F[3], u * 0.1, v * 3 + w) * 0.4; };
  S.wood = bake(512, (u, v, o) => {
    const g = grain(u, v), a = at(F[0], u, v), split = smooth(0.24, 0.16, at(F[3], u * 0.05, v * 1.5)), t = (0.5 + g * 0.65) * (0.8 + a * 0.35) * (1 - split * 0.6);
    set(o, 132 * t, 98 * t, 66 * t, g * 0.5 - split * 0.5, 0.82);
  }, 5, high);
  S.oak = bake(512, (u, v, o) => {
    const g = grain(u, v), a = at(F[1], u, v), split = smooth(0.24, 0.17, at(F[3], u * 0.05, v * 1.5)), t = (0.5 + g * 0.6) * (0.75 + a * 0.4) * (1 - split * 0.6);
    set(o, 88 * t, 63 * t, 43 * t, g * 0.5 - split * 0.5, 0.78);
  }, 5, high);
  S.boards = bake(512, (u, v, o) => {
    const p = v * 9, i = Math.floor(p), e = Math.min(p - i, i + 1 - p), g = grain(u + i * 0.37, v * 2 + i * 0.21), gap = smooth(0.02, 0.07, e), t = (0.45 + g * 0.6) * (0.75 + at(F[3], i * 0.31, 0.5) * 0.5) * (0.25 + gap * 0.75);
    set(o, 92 * t, 68 * t, 47 * t, gap * 0.8 + g * 0.3, 0.88);
  }, 4, high, W, H);
  // the long grain doesn't wrap, so mirror it instead of showing a cut every metre
  for (const k of ['wood', 'oak', 'boards']) for (const t of Object.values(S[k])) if (t.isTexture) { t.wrapS = THREE.MirroredRepeatWrapping; if (k !== 'boards') t.wrapT = THREE.MirroredRepeatWrapping; }
  S.earth = bake(512, (u, v, o) => {
    const a = at(F[0], u, v), n = at(F[2], u, v), f = at(F[3], u * 2, v * 2), grass = smooth(0.4, 0.6, a), t = 0.55 + n * 0.5 + f * 0.25;
    set(o, mix(84, 66, grass) * t, mix(68, 74, grass) * t, mix(48, 38, grass) * t, n * 0.6 + f * 0.5, 0.97);
  }, 3, high, 90, 90);
  S.steel = bake(256, (u, v, o) => {
    const a = at(F[0], u, v), f = at(F[3], u * 1.5, v * 1.5), rust = smooth(0.58, 0.85, a + (at(F[2], u, v) - 0.5) * 0.4), t = 0.72 + f * 0.16 + a * 0.2;
    set(o, mix(168 * t, 104 * t, rust), mix(166 * t, 66 * t, rust), mix(162 * t, 40 * t, rust), f * 0.12 + rust * 0.25, mix(0.34 + f * 0.2, 0.9, rust));
  }, 2, high);
  // oiled gun steel: fine scratches, a little wear, no rust
  S.gun = bake(256, (u, v, o) => {
    const a = at(F[0], u, v), f = at(F[3], u, v), scratch = smooth(0.86, 0.95, at(F[2], u * 0.3 + v, v * 3)), t = 0.62 + a * 0.18 + f * 0.1 + scratch * 0.45;
    set(o, 176 * t, 178 * t, 184 * t, -scratch * 0.3 + f * 0.06, 0.36 + f * 0.16 + a * 0.08);
  }, 1.5, high);
  return S;
}
function gore(u, v, n) { return smooth(0.74, 0.81, at(F[0], u + n, v) + (at(F[3], u * 2, v * 2) - 0.5) * 0.06); }
export function cloth(hex, blood, high) {
  const c = new THREE.Color(hex).getRGB({}, THREE.SRGBColorSpace), s = rnd();
  return bake(256, (u, v, o) => {
    const a = at(F[0], u + s, v), n = at(F[1], u * 2 + s, v * 2), weave = (Math.sin(u * 402) * Math.sin(v * 402)) * 0.5 + 0.5, dirt = smooth(0.55, 0.05, v) * 0.45 + smooth(0.45, 0.8, n) * 0.3;
    const t = (0.72 + a * 0.4 + weave * 0.1) * (1 - dirt), g = blood * gore(u, v, s);
    set(o, mix(c.r * 255 * t, 58, g), mix(c.g * 255 * t, 9, g), mix(c.b * 255 * t * (1 - dirt * 0.2), 7, g), weave * 0.1 + n * 1.1, mix(0.95, 0.45, g));
  }, 1.6, high);
}
export function flesh(hex, high) {
  const c = new THREE.Color(hex).getRGB({}, THREE.SRGBColorSpace), s = rnd();
  return bake(256, (u, v, o) => {
    const a = at(F[0], u + s, v), n = at(F[2], u + s, v), f = at(F[3], u, v), vein = 1 - smooth(0.004, 0.03, Math.abs(at(F[1], u + s, v) - 0.5)), g = gore(u, v, s + 0.3) * 0.8, t = 0.78 + n * 0.2 + f * 0.12;
    const bruise = smooth(0.55, 0.8, a) * 0.4;
    set(o, mix(c.r * 255 * t * (1 - bruise * 0.5 - vein * 0.12), 74, g), mix(c.g * 255 * t * (1 - bruise * 0.7 - vein * 0.14), 12, g), mix(c.b * 255 * t * (1 - bruise * 0.35 - vein * 0.04), 10, g), n * 0.5 + f * 0.4 - vein * 0.1, mix(0.62, 0.35, g));
  }, 1.5, high);
}

// ---------------------------------------------------------------------------
// Figures: parametric tubes pushed into shape, with vertex colours for shading and paint
// ---------------------------------------------------------------------------
// f(u, v, p) fills p.x p.y p.z and optionally p.c (brightness) or p.rgb; the seam runs down the back
let detail = 1; // scales the segment counts, so distant figures can use lighter copies
function tube(nu, nv, f) {
  nu = Math.max(5, Math.round(nu * detail)); nv = Math.max(2, Math.round(nv * detail));
  const pos = [], uv = [], col = [], idx = [], p = { x: 0, y: 0, z: 0, c: 1, rgb: null };
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    p.c = 1; p.rgb = null; f(i / nu, j / nv, p);
    pos.push(p.x, p.y, p.z); uv.push(i / nu, j / nv);
    if (p.rgb) col.push(...p.rgb); else col.push(p.c, p.c, p.c);
    if (i < nu && j < nv) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  // make sure faces point outwards, then weld the normals across the seam
  g.computeBoundingBox(); const c = g.boundingBox.getCenter(new THREE.Vector3()), nn = g.attributes.normal; let s = 0;
  for (let i = 0; i < nn.count; i++) s += (pos[i * 3] - c.x) * nn.getX(i) + (pos[i * 3 + 2] - c.z) * nn.getZ(i);
  if (s < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  const n = g.attributes.normal, v = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) { const a = j * (nu + 1), b = a + nu; v.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z); }
  return g;
}
const ang = u => (u * 2 - 1) * Math.PI;                       // 0 = front
const curve = (pts, y) => { for (let i = 1; i < pts.length; i++) if (y <= pts[i][0]) { const [a, ...A] = pts[i - 1], [b, ...B] = pts[i], t = smooth(a, b, y); return A.map((x, k) => mix(x, B[k], t)); } return pts[pts.length - 1].slice(1); };
const blob = (x, y, z, rx, ry, rz, c = 1, nu = 10, nv = 7) => tube(nu, nv, (u, v, p) => { const a = ang(u), l = (v - 0.5) * Math.PI; p.x = x + Math.sin(a) * Math.cos(l) * rx; p.y = y + Math.sin(l) * ry; p.z = z + Math.cos(a) * Math.cos(l) * rz; p.c = c; });
const G = (dx, dy, sx, sy) => Math.exp(-(dx * dx) / (2 * sx * sx) - (dy * dy) / (2 * sy * sy));
const merge = (list, groups = false) => { const g = THREE.mergeGeometries(list, groups); list.forEach(x => x.dispose()); return g; };

// living = 1 gives a healthy, closed-mouth face; 0 a gaunt corpse
function headGeo(living, paint) {
  const skull = tube(paint ? 72 : 40, paint ? 120 : 36, (u, v, p) => {
    const w = u * 2 - 1, a = Math.PI * (0.45 * w + 0.55 * w * w * w), l = (v - 0.5) * Math.PI, dx = Math.sin(a) * Math.cos(l), dy = Math.sin(l), dz = Math.cos(a) * Math.cos(l);
    let x = dx * 0.135, y = 0.205 + dy * 0.185, z = dz * 0.168;
    const jaw = clamp((0.2 - y) / 0.2), front = smooth(0.15, 0.5, dz), ax = Math.abs(x);
    x *= 1 - (living ? 0.24 : 0.34) * jaw; z *= z > 0 ? 1 - 0.06 * jaw : 1 - 0.45 * jaw;
    const eye = G(ax - 0.05, y - 0.225, 0.024, 0.017), mouth = G(x, y - 0.095, 0.03, living ? 0.004 : 0.017);
    z += front * (-0.027 * eye + 0.013 * G(ax - 0.05, y - 0.262, 0.03, 0.012) + 0.032 * G(x, y - 0.17, 0.014, 0.02) + 0.018 * G(x, y - 0.205, 0.011, 0.03)
      + 0.01 * G(ax - 0.075, y - 0.18, 0.022, 0.02) - (living ? 0.004 : 0.018) * G(ax - 0.075, y - 0.12, 0.024, 0.026) - (living ? 0.004 : 0.034) * mouth + 0.012 * G(x, y - 0.045, 0.03, 0.018)
      + (living ? 0.008 : 0) * (G(x, y - 0.108, 0.02, 0.007) + G(x, y - 0.083, 0.018, 0.007)));
    p.x = x; p.y = y; p.z = z;
    if (paint) p.rgb = paint(x, y, front, ax); else p.c = 1 - front * Math.min(0.92, eye * 0.75 + mouth * 1.1 + 0.3 * G(ax - 0.075, y - 0.12, 0.024, 0.026));
  });
  const c = living ? 1 : 0.85;
  return merge([skull, blob(-0.137, 0.2, -0.005, 0.014, 0.036, 0.024, c), blob(0.137, 0.2, -0.005, 0.014, 0.036, 0.024, c),
    tube(14, 3, (u, v, p) => { const a = ang(u), r = 0.066 + 0.02 * (1 - v); p.x = Math.sin(a) * r; p.z = Math.cos(a) * r - 0.02; p.y = -0.1 + v * 0.2; p.c = 0.75; })]);
}
// tunic: neck, shoulders, belted waist and (optionally) a ragged skirt
function torsoGeo(skirt) {
  const pts = [[-0.3, 0.27, 0.2], [0.02, 0.215, 0.155], [0.14, 0.2, 0.14], [0.4, 0.25, 0.165], [0.6, 0.29, 0.155], [0.69, 0.285, 0.12], [0.76, 0.17, 0.1], [0.82, 0.085, 0.078]], lo = skirt ? -0.3 : 0.0;
  return tube(36, 26, (u, v, p) => {
    const a = ang(u), y = mix(lo, 0.82, v), [rx, rz] = curve(pts, y), s = Math.sin(a), c = Math.cos(a), low = smooth(0.1, -0.3, y);
    const fold = (Math.sin(a * 9 + 1) * 0.6 + Math.sin(a * 5 + 2.4) * 0.4) * (0.006 + low * 0.024) + (at(F[1], u * 2, y * 0.8 + 0.3) - 0.5) * 0.034, belt = skirt ? smooth(0.03, 0, Math.abs(y - 0.13) - 0.022) : 0;
    p.x = Math.sign(s) * Math.pow(Math.abs(s), 0.85) * (rx + fold + belt * 0.014); p.z = Math.sign(c) * Math.pow(Math.abs(c), 0.85) * (rz + fold + belt * 0.014);
    p.y = y + (skirt && v === 0 ? at(F[2], u * 2, 0.3) * 0.12 : 0) - Math.abs(s) * 0.03 * smooth(0.6, 0.75, y);
    p.c = (1 - belt * 0.72) * (0.86 + fold * 9) * (0.8 + 0.2 * smooth(-0.3, 0.2, y));
  });
}
// groups: 0 = sleeve, 1 = skin
function armGeo() {
  const bend = y => Math.max(0, -0.36 - y) * 0.28;
  const sleeve = tube(18, 18, (u, v, p) => { const y = mix(-0.59, 0.045, v), a = ang(u), r = curve([[-0.59, 0.062], [-0.5, 0.05], [-0.36, 0.056], [-0.2, 0.064], [-0.06, 0.074], [0.02, 0.055], [0.045, 0.01]], y)[0] + (at(F[1], u, y * 1.6) - 0.5) * 0.03; p.x = Math.sin(a) * r; p.z = Math.cos(a) * r + bend(y); p.y = y + (v === 0 ? Math.sin(a * 6) * 0.015 : 0); p.c = 0.82 + v * 0.18; });
  const fore = tube(12, 8, (u, v, p) => { const y = mix(-0.64, -0.36, v), a = ang(u), r = curve([[-0.64, 0.026], [-0.45, 0.043], [-0.36, 0.04]], y)[0]; p.x = Math.sin(a) * r; p.z = Math.cos(a) * r * 0.9 + bend(y); p.y = y; });
  const hand = [fore, blob(0, -0.675, bend(-0.675), 0.024, 0.05, 0.04)];
  for (let i = 0; i < 5; i++) {
    const z0 = bend(-0.7) + (i - 1.5) * 0.019, th = i === 4;
    hand.push(tube(6, 5, (u, v, p) => { const a = ang(u), t = 1 - v, r = 0.0095 * (1 - t * 0.35), curl = t * t * 0.045; p.x = Math.sin(a) * r + (th ? 0.012 + t * 0.02 : curl); p.z = Math.cos(a) * r + (th ? bend(-0.67) + 0.035 + t * 0.03 : z0 + (i - 1.5) * t * 0.012); p.y = (th ? -0.665 : -0.705) - t * (th ? 0.05 : 0.078 - Math.abs(i - 1.4) * 0.008); p.c = 1 - t * 0.45; }));
  }
  return merge([sleeve, merge(hand)], true);
}
function legGeo() {
  const hose = tube(16, 14, (u, v, p) => { const y = mix(-0.82, 0.05, v), a = ang(u), r = curve([[-0.82, 0.048], [-0.7, 0.056], [-0.55, 0.073], [-0.42, 0.066], [-0.15, 0.092], [0.05, 0.1]], y)[0], boot = y < -0.52 ? 1 : 0; p.x = Math.sin(a) * (r + boot * 0.01); p.z = Math.cos(a) * (r * 1.06 + boot * 0.01) - (y < -0.42 ? 0.012 : 0); p.y = y; p.c = boot ? 0.32 : 0.9; });
  return merge([hose, blob(0, -0.835, 0.045, 0.052, 0.045, 0.125, 0.3, 14, 8)]);
}
// shells worn over the head; the face opening is tucked inside the skull
const shell = (r, open, rough) => tube(34, 22, (u, v, p) => {
  const a = ang(u), l = (v - 0.5) * Math.PI, dx = Math.sin(a) * Math.cos(l), dy = Math.sin(l), dz = Math.cos(a) * Math.cos(l), k = open(dx, dy, dz) ? 0.72 : 1 + (at(F[2], u * 2, v * 0.6) - 0.5) * rough;
  p.x = dx * 0.135 * r * k; p.y = 0.205 + dy * 0.185 * r * k; p.z = dz * 0.168 * r * k - 0.006; p.c = 0.6 + at(F[3], u * 2, v * 0.2) * 0.5;
});
const eyeball = x => tube(16, 12, (u, v, p) => { const a = ang(u), l = (v - 0.5) * Math.PI, dx = Math.sin(a) * Math.cos(l), dy = Math.sin(l), dz = Math.cos(a) * Math.cos(l), r = Math.hypot(dx, dy); p.x = x + dx * 0.0155; p.y = 0.004 + dy * 0.0115; p.z = -0.054 + dz * 0.013; p.c = r < 0.3 && dz > 0 ? 0.05 : r < 0.62 && dz > 0 ? 0.42 : 1 - Math.max(0, dy) * 0.5; });
// q < 1 builds a lighter set of the shared body parts for figures in the distance
export function makeFigure(q = 1, full = true) {
  detail = q;
  const g = {
    head: headGeo(0), torso: torsoGeo(true), arm: armGeo(), leg: legGeo(),
    hair: shell(1.1, (x, y, z) => (z > 0.3 && y < 0.55) || y < -0.45, 0.16),
    hood: merge([shell(1.17, (x, y, z) => z > 0.42 && y < 0.62 && y > -0.75, 0.05),
      tube(24, 5, (u, v, p) => { const a = ang(u), r = mix(0.25, 0.1, v); p.x = Math.sin(a) * r; p.z = Math.cos(a) * r * 0.72 - 0.01; p.y = -0.17 + v * 0.22 + (v === 0 ? Math.sin(a * 7) * 0.015 : 0); p.c = 0.65 + v * 0.3; })]),
    eyes: merge([eyeball(-0.05), eyeball(0.05)]),
    mouth: merge([blob(0, 0.024, -0.075, 0.024, 0.005, 0.01), blob(0, 0.004, -0.08, 0.021, 0.005, 0.01, 0.8)]),
    stump: blob(0, 0, 0, 0.075, 0.045, 0.075),
  };
  detail = 1;
  if (!full) return g;
  // The Wanderer: a living man's face, painted with dark brows, a thin moustache and a chin beard
  const tone = (d, t) => [mix(1, d[0], t), mix(1, d[1], t), mix(1, d[2], t)], INK = [0.13, 0.11, 0.1];
  g.wandererHead = headGeo(1, (x, y, f, ax) => {
    const brow = G(ax - 0.05, y - 0.256 - (ax - 0.05) * 0.14, 0.02, 0.0055), tache = G(ax - 0.013, y - 0.121 + ax * 0.12, 0.016, 0.0055), beard = G(x, y - 0.042, 0.03, 0.022) * 0.95, soul = G(x, y - 0.068, 0.007, 0.007);
    const stubble = 0.22 * smooth(0.14, 0.07, y), lips = G(x, y - 0.1, 0.024, 0.009), lid = 0.5 * G(ax - 0.05, y - 0.232, 0.02, 0.01);
    const c = tone(INK, Math.min(0.95, f * Math.max(brow * 1.9, tache * 1.5, beard * 1.2, soul, lid) + stubble)), k = lips * f * 0.45; return [c[0], c[1] * (1 - k), c[2] * (1 - k * 0.8)];
  });
  const curls = [shell(1.08, (x, y, z) => (z > 0.25 && y < 0.6) || y < -0.05, 0.1)];
  for (let i = 0; i < 110; i++) {
    const a = rnd() * Math.PI * 2, h = Math.pow(rnd(), 0.8), s = Math.sqrt(1 - h * h * 0.98), dz = Math.cos(a) * s, dx = Math.sin(a) * s;
    if (dz > 0.25 && h < 0.5) continue;
    const r = 0.026 + rnd() * 0.022, lift = 1.08 + h * 0.2;
    curls.push(blob(dx * 0.142 * lift + h * 0.012, 0.225 + h * 0.2 * lift, dz * 0.168 * lift - 0.004, r, r * 0.9, r, 0.55 + rnd() * 0.6, 7, 5));
  }
  g.wandererHair = merge(curls); g.jacket = torsoGeo(false);
  // plate for the Brute
  const plate = (y0, y1, grow, f0) => tube(30, 10, (u, v, p) => { const a = ang(u) * f0, y = mix(y0, y1, v), [rx, rz] = curve([[0, 0.215, 0.155], [0.14, 0.2, 0.14], [0.4, 0.25, 0.165], [0.6, 0.285, 0.155], [0.74, 0.2, 0.12]], y); const s = Math.sin(a), c = Math.cos(a); p.x = s * (rx + grow); p.z = c * (rz + grow + 0.035 * smooth(0.25, 0.45, y) * Math.max(0, c)); p.y = y; p.c = 0.85 + 0.15 * v; });
  g.cuirass = merge([plate(0.12, 0.72, 0.035, 1), tube(30, 6, (u, v, p) => { const a = ang(u), r = mix(1.25, 1, v); p.x = Math.sin(a) * 0.25 * r; p.z = Math.cos(a) * 0.19 * r; p.y = mix(-0.14, 0.14, v); p.c = 0.7 + 0.3 * Math.abs(Math.sin(v * 9)); })]);
  // great helm: flat-topped, a dark eye slit, a riveted cross and breaths
  g.helm = tube(56, 40, (u, v, p) => {
    const w = u * 2 - 1, a = Math.PI * (0.5 * w + 0.5 * w * w * w), side = v < 0.86, y = side ? mix(-0.03, 0.4, v / 0.86) : 0.4 + (v - 0.86) * 0.22, r = side ? 1 - 0.1 * smooth(0.22, 0.4, y) : 0.9 * (1 - (v - 0.86) / 0.14), f = Math.max(0, Math.cos(a));
    const x = Math.sin(a) * 0.172 * r, slit = smooth(0.011, 0.006, Math.abs(y - 0.222)) * smooth(0.135, 0.125, Math.abs(x)) * (f > 0.3 ? 1 : 0) * smooth(0.006, 0.012, Math.abs(x));
    const cross = f > 0.5 && side ? Math.max(smooth(0.018, 0.012, Math.abs(x)), smooth(0.03, 0.022, Math.abs(y - 0.222))) : 0, hole = f > 0.5 && y < 0.15 && y > 0.03 && Math.abs(x) > 0.03 && Math.abs(x) < 0.1 ? smooth(0.3, 0.6, Math.sin(x * 240) * Math.sin(y * 240)) : 0;
    p.x = x + Math.sin(a) * cross * 0.006; p.z = Math.cos(a) * 0.2 * r + 0.012 + cross * 0.007 - slit * 0.02; p.y = y - f * 0.05 * smooth(0.1, -0.03, y); p.c = (0.8 + cross * 0.3) * (1 - slit * 0.97) * (1 - hole * 0.85);
  });
  g.pauldron = merge([blob(0, -0.02, 0, 0.13, 0.1, 0.13, 1, 16, 8), blob(0, -0.11, 0, 0.11, 0.07, 0.115, 0.8, 16, 6)]);
  g.vambrace = tube(14, 3, (u, v, p) => { const a = ang(u), r = mix(0.05, 0.065, v), y = mix(-0.6, -0.42, v); p.x = Math.sin(a) * r; p.z = Math.cos(a) * r + (-0.36 - y) * 0.28; p.y = y; });
  g.greave = merge([tube(16, 5, (u, v, p) => { const a = ang(u), r = mix(0.066, 0.09, v); p.x = Math.sin(a) * r; p.z = Math.cos(a) * r; p.y = mix(-0.78, -0.5, v); p.c = 0.9; }), blob(0, -0.43, 0.03, 0.08, 0.07, 0.085, 1, 14, 7)]);
  return g;
}
// front is u = 0.5: white shirt between the open edges of an olive coat
export function jacketSurface(high) {
  return bake(256, (u, v, o) => {
    const d = Math.abs(u - 0.5), open = 0.035 + v * 0.045, n = at(F[1], u * 2, v), weave = Math.sin(u * 402) * Math.sin(v * 402) * 0.5 + 0.5, g = gore(u, v, 0.15);
    const rib = v < 0.12 ? 0.62 + 0.25 * (Math.sin(u * 500) * 0.5 + 0.5) : 1, edge = smooth(0.012, 0, Math.abs(d - open)), fold = 0.8 + 0.3 * at(F[0], u * 2, v * 0.5);
    let r = 92 * rib, gr = 98 * rib, b = 66 * rib;
    if (d < open) { r = 150; gr = 143; b = 130; }
    const badge = Math.hypot((u - 0.36) * 1.5, v - 0.68), t = fold * (0.85 + weave * 0.12 + n * 0.12) * (1 - edge * 0.6);
    if (badge < 0.045) { r = badge > 0.034 || badge < 0.014 ? 150 : 34; gr = r * 0.98; b = r * 0.92; }
    if (Math.abs(u - 0.64) < 0.045 && Math.abs(v - 0.69) < 0.014) r = gr = b = 30;
    set(o, mix(r * t, 58, g), mix(gr * t, 9, g), mix(b * t, 7, g), weave * 0.1 + n * 1.1 + (d < open ? -0.8 : 0) + edge * 0.5, 0.9);
  }, 1.8, high);
}

// ---------------------------------------------------------------------------
// Sky, reflections and colour grade
// ---------------------------------------------------------------------------
export function makeSky() {
  const w = 1024, h = 512, c = canvas(w, h), g = c.getContext('2d'), img = g.createImageData(w, h), d = img.data;
  const ridge = [[0, 5, 0.045], [1, 9, 0.03], [2, 6, 0.02]];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    const u = x / w, e = 1 - y / h * 2, up = Math.max(0, e); // e: 1 zenith, 0 horizon
    const west = Math.pow(0.5 + 0.5 * Math.cos((u - 0.3) * Math.PI * 2), 3), glow = Math.exp(-up * 6) * west;
    let r = mix(46, 13, smooth(0, 0.7, up)) + glow * 170, gr = mix(58, 21, smooth(0, 0.7, up)) + glow * 82, b = mix(80, 40, smooth(0, 0.7, up)) + glow * 22;
    const cl = smooth(0.45, 0.75, at(F[0], u, up * 1.6 / (0.3 + up)) * 0.7 + at(F[1], u, up * 2) * 0.3) * smooth(0, 0.08, up) * 0.75;
    r = mix(r, 40 + glow * 260, cl); gr = mix(gr, 45 + glow * 120, cl); b = mix(b, 58 + glow * 40, cl);
    if (up > 0.15 && rnd() < 0.0011 * (1 - cl)) r = gr = b = 130 + rnd() * 90;
    const mx = (u - 0.78) * 2.0, my = (e - 0.42), md = Math.hypot(mx * 0.85, my), moon = smooth(0.026, 0.023, md), halo = Math.exp(-md * 13) * 70;
    const face = 212 + at(F[1], mx * 6, my * 6) * 40; r += halo * 0.85; gr += halo * 0.93; b += halo; r = mix(r, face, moon); gr = mix(gr, face * 0.97, moon); b = mix(b, face * 0.88, moon);
    // rolling hills fading into haze
    ridge.forEach(([f, k, amp], n) => { const top = 0.055 - n * 0.022 + (at(F[f], u, 0.1 + n * 0.3) - 0.4) * amp * 2; if (e < top) { const q = 1 - n * 0.28; r = 30 * q + glow * 30; gr = 37 * q + glow * 14; b = 46 * q; } });
    d[i] = r; d[i + 1] = gr; d[i + 2] = b; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.SphereGeometry(170, 48, 24), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false })); m.renderOrder = -10; return m;
}
export function makeEnvironment(renderer) {
  const s = new THREE.Scene(), add = (color, k, x, y, z, w, h, dd) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide })); m.position.set(x, y, z); s.add(m); };
  add(0x3a2c20, 0.5, 0, 0, 0, 20, 8, 20); add(0xffa050, 14, -6, 2.4, -4, 1.4, 1.4, 1.4); add(0xffa050, 10, 5, 2.6, 6, 1.2, 1.2, 1.2); add(0x7f9fd0, 5, 9.5, 1, -3, 0.2, 3, 2.4); add(0x7f9fd0, 4, -2, 1, 9.5, 2.4, 3, 0.2);
  const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, 0.03).texture; p.dispose(); return t;
}
// one final pass: tone mapping, sharpening, colour grade, vignette and grain
export function gradePass(exposure) {
  const pass = new THREE.ShaderPass(new THREE.RawShaderMaterial({
    uniforms: { tDiffuse: { value: null }, time: { value: 0 }, px: { value: new THREE.Vector2(1 / 1280, 1 / 720) }, toneMappingExposure: { value: exposure } },
    vertexShader: 'precision highp float; uniform mat4 modelViewMatrix, projectionMatrix; attribute vec3 position; attribute vec2 uv; varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `precision highp float; uniform sampler2D tDiffuse; uniform float time; uniform vec2 px; varying vec2 vUv;
      #include <tonemapping_pars_fragment>
      #include <colorspace_pars_fragment>
      vec3 film(vec2 uv){ return sRGBTransferOETF(vec4(ACESFilmicToneMapping(texture2D(tDiffuse, uv).rgb), 1.)).rgb; }
      float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main(){
        vec3 c = film(vUv);
        vec3 n = film(vUv + vec2(px.x, 0.)) + film(vUv - vec2(px.x, 0.)) + film(vUv + vec2(0., px.y)) + film(vUv - vec2(0., px.y));
        c = max(vec3(0.), c + (c - n * .25) * .35);
        float l = dot(c, vec3(.299, .587, .114));
        c = mix(vec3(l), c, .88);
        c *= mix(vec3(.94, 1.0, 1.07), vec3(1.05, 1.0, .92), smoothstep(.05, .55, l));
        c = mix(c, c * c * (3. - 2. * c), .3);
        vec2 q = vUv - .5; c *= 1. - dot(q, q) * .75;
        c += (hash(vUv * 900. + fract(time) * 7.) - .5) * .03 * (1. - l * .6);
        gl_FragColor = vec4(c, 1.);
      }`,
  }));
  pass.needsSwap = false; return pass;
}
