// Gun models for Last Light. Everything is generated here: shapes, finishes and moving parts.
import * as THREE from './lib/three.min.js';

import * as G from './geo.js';
import { BUILD } from './arsenal.js';

const rnd = Math.random;
export function createGuns({ HIGH, SURF, MAT, WEAPONS, lit, makeTex, addBox, cyl, torus, sphere, shared }) {
// joins still parts into one mesh per material; the geometry is built once per gun and shared
function bakeParts(parent, parts, key) {
  const by = new Map();
  for (const m of parts) { if (!by.has(m.material)) by.set(m.material, []); by.get(m.material).push(m); }
  const out = []; let n = 0;
  for (const [mat, list] of by) {
    const geo = shared(`bake:${key}:${n++}`, () => { const gs = list.map(m => { m.updateMatrix(); return m.geometry.clone().applyMatrix4(m.matrix); }), g = THREE.mergeGeometries(gs, false); gs.forEach(x => x.dispose()); return g; });
    const mesh = new THREE.Mesh(geo, mat); parent.add(mesh); out.push(mesh);
  }
  parts.forEach(m => m.removeFromParent());
  return out;
}
// ---- weapon skins: procedural worn metal and wood, plus an animated skin for each forge level ----
function circuitGlow(g, s, color, n) {
  g.fillStyle = '#000'; g.fillRect(0, 0, s, s);
  g.strokeStyle = color; g.shadowColor = color; g.shadowBlur = 6; g.lineWidth = 2;
  for (let i = 0; i < n; i++) {
    let x = Math.round(rnd() * 8) * 16, y = Math.round(rnd() * 8) * 16; g.beginPath(); g.moveTo(x, y);
    for (let j = 0; j < 5; j++) { if (rnd() < 0.5) x += (rnd() < 0.5 ? -1 : 1) * 16 * (1 + (rnd() * 3 | 0)); else y += (rnd() < 0.5 ? -1 : 1) * 16 * (1 + (rnd() * 3 | 0)); g.lineTo(x, y); }
    g.stroke(); g.fillStyle = color; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill();
  }
}
function crackGlow(g, s, color) {
  g.fillStyle = '#000'; g.fillRect(0, 0, s, s);
  g.strokeStyle = color; g.shadowColor = color; g.shadowBlur = 8;
  for (let i = 0; i < 9; i++) {
    let x = rnd() * s, y = rnd() * s; g.lineWidth = 1 + rnd() * 2.5; g.beginPath(); g.moveTo(x, y);
    for (let j = 0; j < 7; j++) { x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40; g.lineTo(x, y); if (rnd() < 0.3) { g.moveTo(x, y); } }
    g.stroke();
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
    const t = ramp(0.0, 1, ring * 0.45 + broad * 0.4 + fine * 0.28), k = 1 - pore * 0.28; // dark heartwood to honey streaks
    return [(66 + t * 78) * k, (44 + t * 56) * k, (28 + t * 38) * k, wearNoise(u, v)];
  }),
  void: dataTex(256, 256, (u, v) => { const t = 0.7 + N0(u, v) * 0.5 + (N2(u, v) - 0.5) * 0.2, h = N1(u, v); return [(44 + h * 26) * t, (30 + h * 10) * t, (74 + h * 44) * t, wearNoise(u, v)]; }),
  voidGlow: makeTex(256, (g, s) => circuitGlow(g, s, '#c07bff', 16)),
  molten: dataTex(256, 256, (u, v) => { const t = 0.6 + N1(u, v) * 0.5 + N3(u, v) * 0.3; return [46 * t, 36 * t, 32 * t, wearNoise(u, v)]; }),
  moltenGlow: makeTex(256, (g, s) => crackGlow(g, s, '#ffae2a')),
  // raised squares for moulded grips, diamonds when turned; and the fine grain of moulded polymer
  gripN: HIGH ? bumpTex(128, (u, v) => { const a = Math.abs((u * 8 % 1 + 1) % 1 - 0.5) * 2, b = Math.abs((v * 8 % 1 + 1) % 1 - 0.5) * 2; return ramp(0.95, 0.5, Math.max(a, b)); }, 2.2) : null,
  polyN: HIGH ? bumpTex(128, (u, v) => N3(u, v) * 0.6 + N2(u, v) * 0.4, 0.22) : null,
};
// Every gun finish reads two extra values per vertex: a tint, and how worn the edge is. Worn spots show the bare material.
function finishMat(o, bare, bareRough = 0.32) {
  const m = lit(o); m.userData.shared = true; const u = { value: new THREE.Color(bare) };
  m.onBeforeCompile = s => {
    s.uniforms.gBare = u; s.uniforms.gBareR = { value: bareRough };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 tint; varying vec4 vTint;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = tint;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vTint; uniform vec3 gBare; uniform float gBareR;')
      .replace('#include <color_fragment>', `vec3 gT = vTint.rgb * vTint.rgb * 4.; if (vTint.r + vTint.g + vTint.b < .001) gT = vec3(1.);
        float gN = texture2D(map, vMapUv).a, gW = smoothstep(.62, .86, gN + (1. - vTint.a) * .62) * step(vTint.a, .985);
        diffuseColor.rgb = mix(diffuseColor.rgb * gT, gBare * (.75 + gN * .5), gW);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(mix(roughnessFactor + (gN - .5) * .16, gBareR, gW), .08, 1.);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= clamp((gT.r + gT.g + gT.b) * .5, 0., 1.) * (1. - gW * .6);');
  };
  m.customProgramCacheKey = () => 'gun'; return m;
}
const TILE = { metal: [16, 16], metal2: [16, 16], poly: [60, 60], grip: [64, 64], wood: [4, 11], dot: [16, 16] }; // textures per metre
const LV = HIGH ? 1 : 0.8, NG = HIGH ? { normalMap: SKIN_TEX.gripN } : {}, NP = HIGH ? { normalMap: SKIN_TEX.polyN } : {};
const SKINS = [
  { metal: finishMat({ map: SKIN_TEX.metal, color: HIGH ? 0x7e828a : 0x565a62, metalness: 0.82, roughness: 0.42, envMapIntensity: 1.0 }, 0xb4b2ac),
    metal2: finishMat({ map: SKIN_TEX.metal, color: 0xa4a5a8, metalness: 0.85, roughness: 0.34, envMapIntensity: 1.0 }, 0xd8d5cc),
    poly: finishMat({ map: SKIN_TEX.poly, color: 0x4c4e53, roughness: 0.62, ...NP }, 0x66686d, 0.5),
    grip: finishMat({ map: SKIN_TEX.poly, color: 0x46484d, roughness: 0.7, ...NG }, 0x5f6166, 0.55),
    wood: finishMat({ map: SKIN_TEX.wood, color: 0xf4ece0, roughness: 0.5, ...NP }, 0xa9855c, 0.7),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x55ff7a).multiplyScalar(1.4) }), color: 0x55ff7a },
  ...[['void', 'voidGlow', 1.3, 0xb06cff, 1.5, 0xc080ff, 0xb39ae0], ['molten', 'moltenGlow', 1.6, 0xffa030, 1.6, 0xffa040, 0xd8a468]].map(([map, glow, k, c, ck, color, bare]) => {
    const f = (tone, e, x = {}) => finishMat({ map: SKIN_TEX[map], color: tone, metalness: 0.7, roughness: 0.4, emissive: 0xffffff, emissiveMap: SKIN_TEX[glow], emissiveIntensity: e, envMapIntensity: 1, ...x }, bare);
    return { metal: f(0xffffff, k), metal2: f(0xffffff, k * 0.6), poly: f(0x9a9aa4, k * 0.35, { metalness: 0.2, roughness: 0.6, ...NP }), grip: f(0x90909a, k * 0.25, { metalness: 0.2, roughness: 0.65, ...NG }), wood: f(0xffffff, k * 1.1, NP),
      glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(ck) }), color };
  }),
];
SKINS.forEach(sk => { sk.glow.userData.shared = true; sk.brass = MAT.brass; sk.dot = sk.color === 0x55ff7a ? sk.metal : sk.glow; });
const VORTEX_GLOW = [0x40e0ff, 0xb06cff, 0xffa030];
const glassMat = lit({ color: 0x9fd8ff, transparent: true, opacity: 0.35, depthWrite: false }); glassMat.userData.shared = true;

function oldModel(key, level = 0) {
  const d = WEAPONS[key], g = new THREE.Group(), sk = SKINS[level || 0];
  const M = sk.metal, M2 = sk.metal2, Wd = sk.wood, G = level ? sk.glow : sk.metal2;
  let tip = -0.4, mag = null, pump = null, orb = null, spin = null;
  // moving parts for the reload: slide or charging handle, revolver drum, hinged barrels, a loose round
  let slide = null, rack = null, drum = null, hinge = null, round = null, cover = null, belt = null;
  let port = [0.04, 0.06, -0.05];
  // front post, and a notched rear sight so the post shows through the gap when aiming
  const sights = (front, rear, y) => { addBox(g, 0.01, 0.025, 0.012, M2, 0, y, front); addBox(g, 0.036, 0.008, 0.015, M2, 0, y - 0.006, rear); for (const x of [-0.013, 0.013]) addBox(g, 0.01, 0.02, 0.015, M2, x, y, rear); };
  switch (d.cls) {
    case 'pistol':
      addBox(g, 0.06, 0.07, 0.26, M, 0, 0.03, -0.1);
      for (let i = 0; i < 4; i++) addBox(g, 0.062, 0.05, 0.006, M2, 0, 0.04, 0.0 - i * 0.014);
      addBox(g, 0.055, 0.15, 0.07, Wd, 0, -0.07, 0.0).rotation.x = 0.25;
      addBox(g, 0.01, 0.012, 0.07, M2, 0, -0.035, -0.05);
      addBox(g, 0.01, 0.04, 0.01, M2, 0, -0.055, -0.085);
      sights(-0.21, 0.01, 0.072);
      slide = g.children.filter(c => c.position.y > 0); rack = [-0.01, 0.085, 0.0];
      mag = addBox(g, 0.045, 0.06, 0.055, G, 0, -0.16, 0.025); mag.rotation.x = 0.25;
      tip = -0.24; port = [0.035, 0.06, -0.06]; break;
    case 'cannon': {
      addBox(g, 0.07, 0.08, 0.34, M, 0, 0.04, -0.15);
      addBox(g, 0.05, 0.03, 0.3, M2, 0, 0.0, -0.16);
      drum = new THREE.Mesh(cyl(0.055, 0.055, 0.1, 10), M2); drum.rotation.x = Math.PI / 2; drum.position.set(0, 0.02, -0.03); g.add(drum);
      addBox(g, 0.06, 0.16, 0.08, Wd, 0, -0.08, 0.04).rotation.x = 0.3;
      addBox(g, 0.02, 0.03, 0.03, M2, 0, 0.09, 0.03).rotation.x = -0.5;
      sights(-0.3, -0.0, 0.09);
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2, c = new THREE.Mesh(cyl(0.012, 0.012, 0.104, 8), MAT.brass); c.position.set(Math.cos(a) * 0.034, 0, Math.sin(a) * 0.034); drum.add(c); }
      tip = -0.33; port = [0.05, 0.02, -0.03]; break;
    }
    case 'smg':
      addBox(g, 0.07, 0.1, 0.36, M, 0, 0.02, -0.12);
      addBox(g, 0.072, 0.02, 0.2, M2, 0, 0.075, -0.1);
      mag = new THREE.Group(); mag.position.set(0, -0.11, -0.14); g.add(mag); // a pair, taped end to end
      for (const [x, y] of [[0, 0], [0.043, -0.06]]) addBox(mag, 0.036, 0.18, 0.05, G, x, y, 0); addBox(mag, 0.086, 0.03, 0.056, Wd, 0.021, -0.045, 0);
      addBox(g, 0.03, 0.03, 0.14, M2, 0, 0.03, -0.36);
      addBox(g, 0.045, 0.045, 0.05, M, 0, 0.03, -0.44);
      addBox(g, 0.05, 0.13, 0.06, Wd, 0, -0.08, 0.02).rotation.x = 0.2;
      addBox(g, 0.04, 0.09, 0.04, Wd, 0, -0.07, -0.26);
      addBox(g, 0.04, 0.06, 0.18, M2, 0, 0.0, 0.14);
      sights(-0.28, 0.04, 0.1);
      slide = [addBox(g, 0.05, 0.016, 0.022, M2, -0.05, 0.052, -0.12)]; rack = [-0.08, 0.052, -0.12];
      tip = -0.47; break;
    case 'rifle': case 'sniper': case 'lmg': {
      const L = d.cls === 'lmg' ? 0.5 : 0.46, wide = d.cls === 'lmg' ? 0.1 : 0.07;
      addBox(g, wide, d.cls === 'lmg' ? 0.13 : 0.1, L, M, 0, 0.02, -0.12);
      if (d.cls !== 'lmg') addBox(g, 0.045, 0.018, L * 0.8, M2, 0, 0.078, -0.12);
      if (key !== 'carbine' && d.cls !== 'lmg') for (let i = 0; i < 6; i++) addBox(g, 0.05, 0.006, 0.01, M, 0, 0.089, -0.28 + i * 0.05);
      if (key === 'carbine') addBox(g, 0.062, 0.03, 0.2, Wd, 0, 0.05, -0.44); // wooden upper handguard
      addBox(g, 0.06, 0.1, 0.24, Wd, 0, -0.01, 0.24);
      addBox(g, 0.064, 0.12, 0.03, M2, 0, -0.01, 0.36);
      addBox(g, 0.035, 0.035, 0.32, M2, 0, 0.035, -0.5);
      addBox(g, 0.05, 0.045, 0.06, M, 0, 0.035, -0.67);
      addBox(g, 0.05, 0.13, 0.06, M2, 0, -0.09, 0.03).rotation.x = 0.2;
      addBox(g, 0.07, 0.07, 0.2, Wd, 0, -0.02, -0.32);
      addBox(g, 0.012, 0.012, 0.04, M2, 0.04, 0.04, 0.02);
      if (d.cls !== 'sniper') { slide = [addBox(g, 0.05, 0.016, 0.024, M2, -wide / 2 - 0.015, 0.045, -0.06)]; rack = [-wide / 2 - 0.045, 0.045, -0.06]; }
      if (d.cls === 'lmg') {
        mag = addBox(g, 0.13, 0.12, 0.12, G, 0.04, -0.09, -0.1);
        belt = Array.from({ length: 5 }, (_, i) => addBox(g, 0.014, 0.014, 0.05, MAT.brass, 0.02 - i * 0.02, 0.09 - Math.max(0, i - 2) * 0.022, -0.1));
        cover = new THREE.Group(); cover.position.set(0, 0.084, -0.2); g.add(cover); // hinged at the front
        addBox(cover, 0.098, 0.028, 0.23, M, 0, 0.014, 0.115); addBox(cover, 0.03, 0.03, 0.1, M2, 0, 0.036, 0.13);
        for (const x of [-0.02, 0.02]) addBox(g, 0.012, 0.012, 0.2, M2, x, -0.04, -0.5);
      } else if (d.cls === 'rifle') {
        if (key !== 'carbine') { mag = addBox(g, 0.045, 0.17, 0.07, G, 0, -0.11, -0.16); mag.rotation.x = -0.25; }
        sights(-0.6, 0.06, 0.1);
      }
      if (d.cls === 'sniper') {
        const sc = new THREE.Mesh(cyl(0.035, 0.035, 0.28, 10), M2); sc.rotation.x = Math.PI / 2; sc.position.set(0, 0.12, -0.08); g.add(sc);
        for (const z of [-0.22, 0.06]) { const lens = new THREE.Mesh(cyl(0.03, 0.03, 0.005, 10), shared('lensMat', () => new THREE.MeshBasicMaterial({ color: 0x3a5a7a }))); lens.rotation.x = Math.PI / 2; lens.position.set(0, 0.12, z); g.add(lens); }
        for (const z of [-0.15, 0.0]) addBox(g, 0.02, 0.04, 0.02, M, 0, 0.09, z);
        const bolt = new THREE.Mesh(cyl(0.008, 0.008, 0.07, 6), M2); bolt.rotation.z = Math.PI / 2; bolt.position.set(0.05, 0.04, 0.04); g.add(bolt);
        bolt.removeFromParent(); const arm = new THREE.Group(); arm.position.set(0, 0.045, 0.04); g.add(arm); // turns about the bore
        bolt.position.set(0.05, 0, 0); arm.add(bolt); arm.add(new THREE.Mesh(sphere(0.014, 10, 8), M2)); arm.children[1].position.x = 0.09; slide = [arm];
        mag = addBox(g, 0.045, 0.05, 0.05, G, 0, -0.06, -0.12);
      }
      tip = -0.7; break;
    }
    case 'shotgun':
      addBox(g, 0.07, 0.1, 0.26, M, 0, 0.02, -0.02);
      addBox(g, 0.05, 0.05, 0.6, M2, 0, 0.045, -0.36);
      addBox(g, 0.04, 0.04, 0.5, M2, 0, -0.01, -0.33);
      addBox(g, 0.012, 0.012, 0.012, G, 0, 0.076, -0.64);
      for (let i = 0; i < 4; i++) addBox(g, 0.012, 0.026, 0.02, shared('shellMat', () => lit({ color: 0xa02020 })), 0.04, 0.02, -0.08 + i * 0.03);
      pump = addBox(g, 0.075, 0.065, 0.2, Wd, 0, -0.02, -0.34);
      for (let i = 0; i < 5; i++) addBox(pump, 0.078, 0.006, 0.01, M, 0, 0, -0.08 + i * 0.04);
      addBox(g, 0.06, 0.11, 0.28, Wd, 0, -0.03, 0.24);
      addBox(g, 0.064, 0.12, 0.03, M2, 0, -0.03, 0.385);
      tip = -0.67; port = [0.04, 0.03, -0.03]; break;
    case 'boom':
      hinge = new THREE.Group(); hinge.position.set(0, 0, -0.05); g.add(hinge); // the barrels break open on this
      for (const x of [-0.025, 0.025]) { addBox(hinge, 0.045, 0.045, 0.58, M2, x, 0.04, -0.28); const c = new THREE.Mesh(cyl(0.015, 0.015, 0.012, 10), MAT.brass); c.rotation.x = Math.PI / 2; c.position.set(x, 0.04, 0.012); hinge.add(c); }
      addBox(hinge, 0.1, 0.07, 0.24, Wd, 0, -0.01, -0.15);
      addBox(g, 0.08, 0.1, 0.12, M, 0, 0.01, 0.02);
      for (const x of [-0.025, 0.025]) addBox(g, 0.015, 0.035, 0.02, G, x, 0.075, 0.04).rotation.x = -0.4;
      addBox(g, 0.09, 0.02, 0.03, G, 0, 0.0, -0.05);
      addBox(g, 0.06, 0.11, 0.28, Wd, 0, -0.04, 0.2);
      tip = -0.63; port = [0, 0.06, -0.04]; break;
    case 'ray': {
      const body = new THREE.Mesh(cyl(0.06, 0.09, 0.4, 12), level ? M : MAT.rayBody);
      body.rotation.x = Math.PI / 2; body.position.set(0, 0.02, -0.15); g.add(body);
      const glow = SKINS[level || 0].glow;
      for (let i = 0; i < 3; i++) {
        const ring = new THREE.Mesh(torus(0.075 + i * 0.004, 0.014, 6, 16), glow);
        ring.position.set(0, 0.02, -0.28 + i * 0.1); g.add(ring);
      }
      addBox(g, 0.02, 0.06, 0.2, M2, 0, 0.1, -0.12);
      addBox(g, 0.05, 0.14, 0.07, MAT.gunMetal, 0, -0.1, 0.0).rotation.x = 0.25;
      addBox(g, 0.03, 0.03, 0.06, glow, 0, 0.02, -0.37);
      mag = addBox(g, 0.05, 0.08, 0.06, glow, 0, -0.06, -0.12);
      tip = -0.4; break;
    }
    case 'vortex': {
      const glow = shared('vortexGlow' + level, () => { const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(VORTEX_GLOW[level || 0]).multiplyScalar(1.5) }); m.userData.shared = true; return m; });
      const body = new THREE.Mesh(cyl(0.075, 0.085, 0.3, 14), M); body.rotation.x = Math.PI / 2; body.position.set(0, 0.0, -0.02); g.add(body);
      const glass = new THREE.Mesh(cyl(0.062, 0.062, 0.16, 14), glassMat); glass.rotation.x = Math.PI / 2; glass.position.set(0, 0.0, -0.24); g.add(glass);
      for (const z of [-0.16, -0.32]) { const r = new THREE.Mesh(torus(0.066, 0.012, 6, 18), M2); r.position.z = z; g.add(r); }
      orb = new THREE.Mesh(sphere(0.04, 12, 10), glow); orb.position.z = -0.24; g.add(orb);
      const funnel = new THREE.Mesh(shared('vfunnel', () => new THREE.CylinderGeometry(0.12, 0.06, 0.1, 16, 1, true)), M2);
      funnel.material = shared('vfunnelMat' + level, () => { const m = M2.clone(); m.side = THREE.DoubleSide; m.userData.shared = true; return m; });
      funnel.rotation.x = -Math.PI / 2; funnel.position.z = -0.37; g.add(funnel);
      spin = new THREE.Group(); spin.position.z = -0.4; g.add(spin);
      for (let i = 0; i < 3; i++) { const vane = addBox(spin, 0.012, 0.11, 0.01, glow, 0, 0, 0); vane.rotation.z = i * Math.PI / 3; }
      addBox(g, 0.05, 0.14, 0.07, Wd, 0, -0.11, 0.05).rotation.x = 0.25;
      addBox(g, 0.03, 0.08, 0.1, M2, 0, 0.1, -0.05);
      mag = addBox(g, 0.06, 0.07, 0.08, glow, 0, -0.08, -0.14);
      tip = -0.42; port = [0.05, 0.03, -0.02]; break;
    }
  }
  g.userData.tip = new THREE.Vector3(0, 0.03, tip);
  // the line the eye looks down when aiming: [height of the sight tops, z of the rear sight]
  const SIGHT = { pistol: [0.083, 0.01], cannon: [0.101, 0], smg: [0.111, 0.04], rifle: [0.111, 0.06], lmg: [0.135, 0], sniper: [0.12, 0.06], shotgun: [0.083, 0], boom: [0.07, 0.06], ray: [0.131, -0.02], vortex: [0.1, 0] }[d.cls];
  g.userData.sight = new THREE.Vector3(0, SIGHT[0], SIGHT[1]);
  g.userData.port = new THREE.Vector3(...port);
  if (['shotgun', 'boom', 'cannon'].includes(d.cls) || key === 'carbine') { // the ammunition the left hand brings
    round = new THREE.Group(); round.visible = false; g.add(round);
    const n = d.cls === 'shotgun' ? 1 : d.cls === 'boom' ? 2 : d.cls === 'cannon' ? 6 : 5, r = d.cls === 'cannon' ? 0.012 : key === 'carbine' ? 0.009 : 0.016;
    for (let i = 0; i < n; i++) {
      const c = new THREE.Mesh(cyl(r, r, 0.06, 10), n > 2 ? MAT.brass : MAT.shell), a = i / n * Math.PI * 2; c.rotation.x = Math.PI / 2;
      if (n === 6) c.position.set(Math.cos(a) * 0.034, Math.sin(a) * 0.034, 0); else if (n === 5) c.position.y = i * 0.02 - 0.04; else c.position.x = (i - (n - 1) / 2) * 0.05;
      const cap = new THREE.Mesh(cyl(r * 1.12, r * 1.12, 0.014, 10), MAT.brass); cap.rotation.x = Math.PI / 2; cap.position.copy(c.position); cap.position.z = 0.03; round.add(c, cap);
    }
    if (key === 'carbine') addBox(round, 0.024, 0.1, 0.012, M2, 0, 0, 0.034);
    bakeParts(round, [...round.children], 'round:' + d.cls);
  }
  if (key === 'ar7') { round = mag.clone(); round.visible = false; g.add(round); } // the magazine that gets thrown away
  const id = key + ':' + level;
  if (slide && slide.length > 1) slide = bakeParts(g, slide, id + ':slide');
  if (d.cls === 'smg') bakeParts(mag, [...mag.children], id + ':mag');
  const moving = new Set([mag, pump, drum, hinge, round, cover, orb, spin, ...(slide || []), ...(belt || [])]);
  bakeParts(g, g.children.filter(c => c.isMesh && !moving.has(c)), id);
  // how it is held. right: centre of the grip and its slant; left: what the other hand wraps, and how
  const HOLD = {
    sidearm:   { r: [0, -0.07, 0.0, 0.25], l: [-0.012, -0.088, -0.016], shape: 'wrap', tilt: [0.25, 0.1, 0.1], wide: 1.16, hip: [0.13, -0.165, -0.45] },
    cannon:    { r: [0, -0.085, 0.045, 0.3], l: [-0.012, -0.105, 0.03], shape: 'wrap', tilt: [0.3, 0.1, 0.1], wide: 1.18, hip: [0.14, -0.165, -0.46] },
    carbine:   { r: [0, -0.09, 0.03, 0.2], l: [0, -0.022, -0.37], shape: 'cradle', hip: [0.17, -0.175, -0.47] },
    storm:     { r: [0, -0.08, 0.02, 0.2], l: [0, -0.075, -0.26], shape: 'wrap', tilt: [0, 0, 0], wide: 0.95, hip: [0.165, -0.165, -0.45] },
    trench:    { r: [0, -0.035, 0.135, 0.95], l: [0, -0.02, -0.34], shape: 'cradle', hip: [0.17, -0.17, -0.5] },
    ar7:       { r: [0, -0.09, 0.03, 0.2], l: [0, -0.022, -0.33], shape: 'cradle', tilt: [0, 0, -0.25], hip: [0.17, -0.175, -0.47] },
    bulldog:   { r: [0, -0.09, 0.03, 0.2], l: [0, -0.022, -0.3], shape: 'cradle', wide: 1.08, hip: [0.165, -0.205, -0.46] },
    longshot:  { r: [0, -0.09, 0.03, 0.2], l: [0, -0.022, -0.36], shape: 'cradle', tilt: [0, 0, 0.15], hip: [0.17, -0.185, -0.45] },
    boomstick: { r: [0, -0.035, 0.115, 0.95], l: [0, -0.008, -0.22], shape: 'cradle', wide: 1.25, hip: [0.165, -0.16, -0.5] },
    ray:       { r: [0, -0.1, 0.0, 0.25], l: [0, 0.0, -0.27], shape: 'cradle', wide: 1.65, hip: [0.18, -0.19, -0.5] },
    vortex:    { r: [0, -0.11, 0.05, 0.25], l: [0, 0.0, -0.24], shape: 'cradle', wide: 1.5, hip: [0.18, -0.19, -0.52] },
  }[key];
  const hold = { right: new THREE.Vector3(...HOLD.r), slant: HOLD.r[3], left: new THREE.Vector3(...HOLD.l), shape: HOLD.shape, tilt: HOLD.tilt || [0, 0, 0], wide: HOLD.wide || 1, hip: new THREE.Vector3(...HOLD.hip) };
  for (const o of slide || []) o.userData.z0 = o.position.z;
  if (drum) drum.userData.base = drum.position.clone();
  Object.assign(g.userData, { key, hold, cover, belt, slide, rack: rack && new THREE.Vector3(...rack), drum, hinge, round, cls: d.cls });
  g.userData.mag = mag; g.userData.pump = pump; g.userData.orb = orb; g.userData.spin = spin;
  if (mag) { mag.userData.base = mag.position.clone(); mag.userData.rot = mag.rotation.clone(); }
  if (pump) pump.userData.base = pump.position.clone();
  return g;
}


// TEMPORARY: the old box models, converted to metres, until the real models replace them
const K = 0.62;
function oldMetres(key, level = 0) {
  const g = oldModel(key, level), u = g.userData, seen = new Set();
  g.traverse(o => { if (o === g) return; o.position.multiplyScalar(K); if (o.isMesh) { const src = o.geometry; o.geometry = shared('metres:' + src.uuid, () => src.clone().scale(K, K, K)); } });
  for (const v of [u.tip, u.port, u.sight, u.rack, u.hold.right, u.hold.left]) if (v && !seen.has(v)) { seen.add(v); v.multiplyScalar(K); }
  for (const p of [u.mag, u.pump, u.drum]) if (p) p.userData.base.multiplyScalar(K);
  for (const o of u.slide || []) o.userData.z0 *= K;
  const h = u.hold, top = u.cls === 'pistol' || u.cls === 'cannon';
  u.anchors = {
    grip: { pos: h.right.clone(), slant: h.slant, width: 0.032, depth: 0.045, length: 0.09 },
    trigger: h.right.clone().add(new THREE.Vector3(0, 0.03, -0.05)),
    fore: { kind: top ? 'pistol' : key === 'storm' ? 'vertical' : key === 'trench' ? 'pump' : 'under', pos: h.left.clone(), width: 0.045 * h.wide, height: 0.045, length: 0.12, slant: 0 },
    mag: u.mag ? { pos: u.mag.userData.base.clone(), slant: 0, width: 0.026, depth: 0.04, length: 0.11 } : null,
    rack: u.rack ? { kind: top ? 'slide' : key === 'longshot' ? 'bolt' : 'handle', pos: u.rack.clone(), travel: 0.04, side: u.rack.x < 0 ? -1 : 1 } : null,
    butt: top ? null : new THREE.Vector3(0, -0.01, 0.23),
  };
  return g;
}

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
  if (!BUILD[key]) return oldMetres(key, level);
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
  u.hold = { right: u.anchors.grip.pos.clone(), slant: -A.grip.slant, left: u.anchors.fore.pos.clone(), shape: top || A.fore.kind === 'vertical' ? 'wrap' : 'cradle', tilt: [0, 0, 0], wide: 1, hip: top ? V(0.12, -0.13, -0.38) : V(0.13, -0.15, -0.34) };
  return g;
}

return { gunModel, SKINS, SKIN_TEX, VORTEX_GLOW };
}
