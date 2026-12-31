// Gun models for Last Light. Everything is generated here: shapes, finishes and moving parts.
import * as THREE from './lib/three.min.js';

import * as G from './geo.js';
import { BUILD } from './arsenal.js';

const rnd = Math.random;
export function createGuns({ HIGH, MAT, WEAPONS, lit, makeTex }) {
// ---- weapon skins: procedural worn metal and wood, plus an animated skin for each forge level ----
// draws one line of [x, y] points so it carries on across the edges of a tiling texture
function wrapLine(g, s, pts, dot) {
  for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
    g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x + ox, y + oy) : g.moveTo(x + ox, y + oy)); g.stroke();
    if (dot) { const [x, y] = pts[pts.length - 1]; g.beginPath(); g.arc(x + ox, y + oy, dot, 0, 7); g.fill(); }
  }
}
function circuitGlow(g, s, color) { // etched traces, spread evenly
  g.fillStyle = '#000'; g.fillRect(0, 0, s, s); g.strokeStyle = g.fillStyle = color; g.shadowColor = color; g.shadowBlur = 6; g.lineWidth = 2;
  for (let i = 0; i < 25; i++) {
    let x = (i % 5 + rnd() * 0.7) * s / 5, y = ((i / 5 | 0) + rnd() * 0.7) * s / 5, flat = rnd() < 0.5; const p = [[x, y]];
    for (let j = 0; j < 4; j++) { const d = (rnd() < 0.5 ? -1 : 1) * (10 + rnd() * 26); if (flat) x += d; else y += d; flat = !flat; p.push([x, y]); }
    wrapLine(g, s, p, 3);
  }
}
function crackGlow(g, s, color) { // jagged cracks, spread evenly
  g.fillStyle = '#000'; g.fillRect(0, 0, s, s); g.strokeStyle = color; g.shadowColor = color; g.shadowBlur = 8;
  for (let i = 0; i < 16; i++) {
    let x = (i % 4 + rnd()) * s / 4, y = ((i / 4 | 0) + rnd()) * s / 4, a = rnd() * 6.3; const p = [[x, y]]; g.lineWidth = 1 + rnd() * 2.2;
    for (let j = 0; j < 7; j++) { a += (rnd() - 0.5) * 1.9; const d = 6 + rnd() * 15; x += Math.cos(a) * d; y += Math.sin(a) * d; p.push([x, y]); if (rnd() < 0.22) wrapLine(g, s, [[x, y], [x + Math.cos(a + 1.3) * 16, y + Math.sin(a + 1.3) * 16]]); }
    wrapLine(g, s, p);
  }
}
// tiling noise, n cells across
function noise(n, seed) {
  const g = new Float32Array(n * n); let s = seed * 7919 + 17; for (let i = 0; i < g.length; i++) { s = (s * 16807 + 11) % 2147483647; g[i] = s / 2147483647; }
  return (u, v) => { u = (u - Math.floor(u)) * n; v = (v - Math.floor(v)) * n; const x = Math.floor(u), y = Math.floor(v), a = u - x, b = v - y, p = a * a * (3 - 2 * a), q = b * b * (3 - 2 * b), x1 = (x + 1) % n, y1 = (y + 1) % n; return (g[y % n * n + x % n] * (1 - p) + g[y % n * n + x1] * p) * (1 - q) + (g[y1 * n + x % n] * (1 - p) + g[y1 * n + x1] * p) * q; };
}
const [N0, N1, N2, N3] = [[5, 1], [17, 2], [53, 3], [128, 4]].map(a => noise(...a));
const ramp = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
// colour texture whose alpha channel decides where worn edges show through; fn(u, v) returns [r, g, b, wear]
function dataTex(w, h, fn, srgb = true) {
  const d = new Uint8Array(w * h * 4); let i = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = fn((x + 0.5) / w, (y + 0.5) / h); for (let k = 0; k < 4; k++) d[i++] = Math.max(0, Math.min(255, c[k])); }
  const t = new THREE.DataTexture(d, w, h); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
}
function bumpTex(size, h, k) { const e = 1 / size; return dataTex(size, size, (u, v) => { const x = (h(u - e, v) - h(u + e, v)) * k, y = (h(u, v - e) - h(u, v + e)) * k, l = Math.hypot(x, y, 1); return [(x / l * 0.5 + 0.5) * 255, (y / l * 0.5 + 0.5) * 255, (1 / l * 0.5 + 0.5) * 255, 255]; }, false); }
const wearNoise = (u, v) => 255 * Math.min(1, Math.max(0, N1(u, v) * 0.4 + N2(u, v) * 0.35 + N3(u, v) * 0.25));
const SKIN_TEX = {
  metal: dataTex(256, 256, (u, v) => { const t = 226 + N0(u, v) * 10 + (N3(u, v) - 0.5) * 16 + ramp(0.86, 0.97, N2(u * 0.2 + v, v * 2)) * 40; return [t, t, t + 2, wearNoise(u, v)]; }),
  poly: dataTex(128, 128, (u, v) => { const t = 218 + N0(u, v) * 26 + (N2(u, v) - 0.5) * 18; return [t, t, t, wearNoise(u, v)]; }),
  // oiled walnut, grain along u
  wood: dataTex(512, 256, (u, v) => {
    const warp = (N0(u, v) - 0.5) * 0.16 + (N1(u, v * 0.5) - 0.5) * 0.03, w = v + warp, ring = Math.abs(Math.sin(w * Math.PI * 7)), broad = N0(u * 1, w * 1 + 0.3), fine = N3(u * 0.0625 * 2, w * 2), pore = ramp(0.7, 0.92, N3(u * 0.25, v * 1));
    const t = ramp(0.0, 1, ring * 0.45 + broad * 0.4 + fine * 0.28), k = 1 - pore * 0.16; // dark heartwood to honey streaks
    return [(76 + t * 48) * k, (59 + t * 40) * k, (43 + t * 30) * k, wearNoise(u, v)];
  }),
  void: dataTex(256, 256, (u, v) => { const t = 0.7 + N0(u, v) * 0.5 + (N2(u, v) - 0.5) * 0.2, h = N1(u, v); return [(56 + h * 32) * t, (38 + h * 14) * t, (92 + h * 52) * t, wearNoise(u, v)]; }),
  voidGlow: makeTex(256, (g, s) => circuitGlow(g, s, '#c07bff')),
  molten: dataTex(256, 256, (u, v) => { const t = 0.6 + N1(u, v) * 0.5 + N3(u, v) * 0.3; return [84 * t, 66 * t, 57 * t, wearNoise(u, v)]; }),
  moltenGlow: makeTex(256, (g, s) => crackGlow(g, s, '#ffae2a')),
  // raised squares for moulded grips, diamonds when turned; and the fine grain of moulded polymer
  gripN: HIGH ? bumpTex(128, (u, v) => { const a = Math.abs((u * 8 % 1 + 1) % 1 - 0.5) * 2, b = Math.abs((v * 8 % 1 + 1) % 1 - 0.5) * 2; return ramp(0.95, 0.5, Math.max(a, b)); }, 2.2) : null,
  gripC: HIGH ? null : dataTex(128, 128, (u, v) => { const a = Math.abs(u * 8 % 1 - 0.5) * 2, b = Math.abs(v * 8 % 1 - 0.5) * 2, t = 130 + ramp(0.95, 0.6, Math.max(a, b)) * 110; return [t, t, t, wearNoise(u, v)]; }),
  polyN: HIGH ? bumpTex(128, (u, v) => N3(u, v) * 0.6 + N2(u, v) * 0.4, 0.22) : null,
};
// Every gun finish reads two extra values per vertex: a tint, and how worn the edge is. Worn spots show the bare material.
function finishMat(o, bare, bareRough = 0.32, glowScale = [1, 1]) {
  const m = lit(o); m.userData.shared = true; const u = { value: new THREE.Color(bare).multiplyScalar(HIGH ? 1 : 0.55) };
  m.onBeforeCompile = s => {
    s.uniforms.gBare = u; s.uniforms.gBareR = { value: bareRough }; s.uniforms.gGlow = { value: new THREE.Vector2(...glowScale) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 tint; varying vec4 vTint;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = tint;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vTint; uniform vec3 gBare; uniform float gBareR; uniform vec2 gGlow;')
      .replace('#include <color_fragment>', `vec3 gT = vTint.rgb * vTint.rgb * 4.; if (vTint.r + vTint.g + vTint.b < .001) gT = vec3(1.);
        float gN = texture2D(map, vMapUv).a, gW = smoothstep(.62, .86, gN + (1. - vTint.a) * .62) * step(vTint.a, .985);
        diffuseColor.rgb = mix(diffuseColor.rgb * gT, gBare * (.75 + gN * .5), gW);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(mix(roughnessFactor + (gN - .5) * .16, gBareR, gW), .08, 1.);')
      .replace('#include <emissivemap_fragment>', `#ifdef USE_EMISSIVEMAP
        totalEmissiveRadiance *= texture2D(emissiveMap, vEmissiveMapUv * gGlow).rgb * clamp((gT.r + gT.g + gT.b) * .5, 0., 1.) * (1. - gW * .6);
        #endif`);
  };
  m.customProgramCacheKey = () => 'gun'; return m;
}
const TILE = { metal: [16, 16], metal2: [16, 16], poly: [60, 60], grip: [64, 64], wood: [4, 11], dot: [16, 16] }; // textures per metre
const NG = HIGH ? { normalMap: SKIN_TEX.gripN } : {}, NP = HIGH ? { normalMap: SKIN_TEX.polyN } : {};
const SKINS = [
  { metal: finishMat({ map: SKIN_TEX.metal, color: HIGH ? 0x7e828a : 0x565a62, metalness: 0.82, roughness: 0.42, envMapIntensity: 1.0 }, 0xb4b2ac),
    metal2: finishMat({ map: SKIN_TEX.metal, color: 0xa4a5a8, metalness: 0.85, roughness: 0.34, envMapIntensity: 1.0 }, 0xd8d5cc),
    poly: finishMat({ map: SKIN_TEX.poly, color: 0x4c4e53, roughness: 0.62, ...NP }, 0x66686d, 0.5),
    grip: finishMat({ map: SKIN_TEX.gripC || SKIN_TEX.poly, color: 0x46484d, roughness: 0.7, ...NG }, 0x5f6166, 0.55),
    wood: finishMat({ map: SKIN_TEX.wood, color: 0xf4ece0, roughness: 0.5, ...NP }, 0xa9855c, 0.7),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x55ff7a).multiplyScalar(1.4) }), color: 0x55ff7a },
  ...[['void', 'voidGlow', 1.3, 0xb06cff, 1.5, 0xc080ff, 0xb39ae0], ['molten', 'moltenGlow', 1.6, 0xffa030, 1.6, 0xffa040, 0xd8a468]].map(([map, glow, k, c, ck, color, bare]) => {
    const f = (tone, e, x = {}, gs = [0.55, 0.55]) => finishMat({ map: SKIN_TEX[map], color: tone, metalness: 0.7, roughness: 0.4, emissive: 0xffffff, emissiveMap: SKIN_TEX[glow], emissiveIntensity: e, envMapIntensity: 1, ...x }, bare, 0.32, gs);
    return { metal: f(0xffffff, k), metal2: f(0xffffff, k * 0.6), poly: f(0x9a9aa4, k * 0.5, { metalness: 0.2, roughness: 0.6, ...NP }, [0.15, 0.15]), grip: f(0x90909a, k * 0.4, { metalness: 0.2, roughness: 0.65, ...NG }, [0.14, 0.14]), wood: f(0xffffff, k * 0.9, NP, [2.1, 0.76]),
      glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(ck) }), color };
  }),
];
SKINS.forEach(sk => { sk.glow.userData.shared = true; sk.brass = MAT.brass; sk.shell = MAT.shell; sk.dot = sk.color === 0x55ff7a ? sk.metal : sk.glow; });
const VORTEX_GLOW = [0x40e0ff, 0xb06cff, 0xffa030];
const glassMat = lit({ color: 0x9fd8ff, transparent: true, opacity: 0.35, depthWrite: false }); glassMat.userData.shared = true;

SKINS.forEach((sk, i) => { const deep = c => { c = new THREE.Color(c); const m = new THREE.MeshBasicMaterial({ color: c.multiply(c).multiplyScalar(1.3) }); m.userData.shared = true; return m; }; sk.vglow = deep(VORTEX_GLOW[i]); sk.lamp = deep(sk.color); sk.glass = glassMat; });
// ---- building: a gun is a set of parts (each its own object, so it can move), each part holds solids per finish ----
class Part {
  constructor(name, pos = [0, 0, 0], rot = [0, 0, 0], parent = null) { this.name = name; this.pos = pos; this.rot = rot; this.parent = parent; this.by = new Map(); this.inv = new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(1, 1, 1)).invert(); }
  add(mat, ...solids) { if (!this.by.has(mat)) this.by.set(mat, []); this.by.get(mat).push(...solids.flat()); return this; } // in the part's own space
  put(mat, ...solids) { return this.add(mat, ...solids.flat().map(s => s.apply(this.inv))); } // given in gun space
}
const plans = new Map();
function plan(key) {
  if (!plans.has(key)) {
    const parts = new Map(), P = (name, ...a) => { const p = new Part(name, ...a); parts.set(name, p); return p; };
    const info = BUILD[key](P); // shapes; then one geometry per part and finish, shared by every copy of the gun
    for (const p of parts.values()) { p.geo = [...p.by].map(([mat, solids]) => [mat, G.finish(solids, ...(TILE[mat] || [16]))]); p.by = null; }
    plans.set(key, { parts, info });
  }
  return plans.get(key);
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function gunModel(key, level = 0) {
  level = +level || 0; const { parts, info } = plan(key), sk = SKINS[level], g = new THREE.Group(), O = { body: g };
  for (const p of parts.values()) {
    let o = g;
    if (p.name !== 'body') { // a part with a single finish is one mesh; otherwise a group
      const solo = p.geo.length === 1 || p.solo; o = solo ? new THREE.Mesh(p.geo[0][1], sk[p.geo[0][0]]) : new THREE.Group();
      o.position.set(...p.pos); o.rotation.set(...p.rot); O[p.name] = o; (p.parent ? O[p.parent] : g).add(o);
      if (solo) { for (const [m, geo] of p.geo.slice(1)) o.add(new THREE.Mesh(geo, sk[m])); continue; }
    }
    for (const [m, geo] of p.geo) o.add(new THREE.Mesh(geo, sk[m]));
  }
  const c = info.at, u = g.userData, vec = a => a ? V(...a) : null, A = info.anchors, box = a => a ? { ...a, pos: vec(a.pos) } : null;
  Object.assign(u, { key, cls: WEAPONS[key].cls, tip: vec(c.tip), port: vec(c.port), sight: V(0, c.sight[0], c.sight[1]), mag: O.mag || null, slide: O.slide ? [O.slide] : null, pump: O.pump || null, drum: O.drum || null, hinge: O.hinge || null,
    cover: O.cover || null, belt: O.belt0 ? Object.keys(O).filter(k => /^belt\d/.test(k)).map(k => O[k]) : null, round: O.round || null, orb: O.orb || null, spin: O.spin || null,
    anchors: { grip: box(A.grip), trigger: vec(A.trigger), fore: box(A.fore), mag: box(A.mag), rack: box(A.rack), butt: vec(A.butt), frameW: A.frameW, release: vec(A.release) } });
  if (u.round) u.round.visible = false;
  if (u.slide) u.slide[0].userData.z0 = u.slide[0].position.z;
  for (const o of [u.mag, u.pump, u.drum]) if (o) { o.userData.base = o.position.clone(); o.userData.rot = o.rotation.clone(); }
  // legacy, until the hands stop reading it
  const top = A.fore.kind === 'pistol'; u.rack = A.rack ? u.anchors.rack.pos.clone() : null;
  if (info.flip && u.mag) u.mag.userData.flip = vec(info.flip); // turn the pair about this point
  u.hold = { right: u.anchors.grip.pos.clone(), slant: -A.grip.slant, left: u.anchors.fore.pos.clone(), shape: top || A.fore.kind === 'vertical' ? 'wrap' : 'cradle', tilt: [0, 0, 0], wide: 1, hip: top ? V(0.12, -0.13, -0.38) : V(0.13, -0.15, -0.34) };
  return g;
}

// shape the other guns one at a time while the browser is idle, so a new one never causes a hitch
const idle = window.requestIdleCallback ? f => requestIdleCallback(f, { timeout: 3000 }) : f => setTimeout(f, 250), queue = Object.keys(BUILD);
const next = () => { const k = queue.shift(); if (k) { plan(k); idle(next); } }; setTimeout(() => idle(next), 1200);
return { gunModel, SKINS, SKIN_TEX, VORTEX_GLOW };
}
