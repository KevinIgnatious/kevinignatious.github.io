// Gun models for Last Light. Everything is generated here: shapes, finishes and moving parts.
import * as THREE from './lib/three.min.js';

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
function gunTex(fn) { return makeTex(128, fn); }
function wear(g, s, light) {
  for (let i = 0; i < 70; i++) { g.strokeStyle = `rgba(${light},${light},${light + 8},${0.05 + rnd() * 0.12})`; g.lineWidth = 1; g.beginPath(); const y = rnd() * s; g.moveTo(0, y); g.lineTo(s, y + (rnd() - 0.5) * 4); g.stroke(); }
  for (let i = 0; i < 14; i++) { g.strokeStyle = `rgba(210,210,220,${0.15 + rnd() * 0.25})`; g.beginPath(); const x = rnd() * s, y = rnd() * s; g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 30, y + (rnd() - 0.5) * 8); g.stroke(); }
  for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(0,0,0,${rnd() * 0.25})`; g.fillRect(rnd() * s, rnd() * s, 1, 1); }
  g.strokeStyle = 'rgba(200,200,210,0.25)'; g.lineWidth = 3; g.strokeRect(1, 1, s - 2, s - 2); // worn edges
}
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
const SKIN_TEX = {
  metal: gunTex((g, s) => { g.fillStyle = '#24262a'; g.fillRect(0, 0, s, s); wear(g, s, 70); }),
  metal2: gunTex((g, s) => { g.fillStyle = '#3d4046'; g.fillRect(0, 0, s, s); wear(g, s, 100); }),
  wood: gunTex((g, s) => {
    g.fillStyle = '#6b4325'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 60; i++) { g.strokeStyle = `rgba(${30 + rnd() * 30},${15 + rnd() * 15},5,${0.25 + rnd() * 0.35})`; g.lineWidth = 0.5 + rnd() * 1.5; g.beginPath(); const y = rnd() * s; g.moveTo(0, y); g.bezierCurveTo(s * 0.3, y + (rnd() - 0.5) * 10, s * 0.7, y + (rnd() - 0.5) * 10, s, y + (rnd() - 0.5) * 6); g.stroke(); }
    g.fillStyle = 'rgba(255,220,170,0.08)'; g.fillRect(0, 0, s, s / 3);
  }),
  void: gunTex((g, s) => { g.fillStyle = '#1b1030'; g.fillRect(0, 0, s, s); for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(${60 + rnd() * 40},20,${100 + rnd() * 80},0.3)`; g.beginPath(); g.arc(rnd() * s, rnd() * s, 2 + rnd() * 10, 0, 7); g.fill(); } wear(g, s, 60); }),
  voidGlow: gunTex((g, s) => circuitGlow(g, s, '#c07bff', 14)),
  molten: gunTex((g, s) => { g.fillStyle = '#140a05'; g.fillRect(0, 0, s, s); for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${40 + rnd() * 40},${15 + rnd() * 15},5,0.5)`; g.fillRect(rnd() * s, rnd() * s, 2, 2); } }),
  moltenGlow: gunTex((g, s) => crackGlow(g, s, '#ffae2a')),
};
const skinMat = o => { const m = lit(o); m.userData.shared = true; return m; };
const SKINS = [
  { metal: skinMat({ ...SURF.gun, color: 0xc0c4cc, metalness: 0.5 }), metal2: skinMat({ ...SURF.gun, color: 0xd8d2c6, metalness: 0.55 }), wood: skinMat({ ...SURF.wood, color: 0xc4b498 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0x55ff7a).multiplyScalar(1.4) }), color: 0x55ff7a },
  { metal: skinMat({ metalness: 0.7, roughness: 0.4, map: SKIN_TEX.void, emissive: 0xffffff, emissiveMap: SKIN_TEX.voidGlow, emissiveIntensity: 1.3 }),
    metal2: skinMat({ metalness: 0.7, roughness: 0.4, map: SKIN_TEX.void, color: 0xb0a0d0, emissive: 0xffffff, emissiveMap: SKIN_TEX.voidGlow, emissiveIntensity: 0.8 }),
    wood: skinMat({ metalness: 0.7, roughness: 0.4, map: SKIN_TEX.void, color: 0x8060a0, emissive: 0xffffff, emissiveMap: SKIN_TEX.voidGlow, emissiveIntensity: 1.6 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xb06cff).multiplyScalar(1.5) }), color: 0xc080ff },
  { metal: skinMat({ metalness: 0.7, roughness: 0.4, map: SKIN_TEX.molten, emissive: 0xffffff, emissiveMap: SKIN_TEX.moltenGlow, emissiveIntensity: 1.6 }),
    metal2: skinMat({ metalness: 0.7, roughness: 0.4, map: SKIN_TEX.molten, color: 0xd0a070, emissive: 0xffffff, emissiveMap: SKIN_TEX.moltenGlow, emissiveIntensity: 1.1 }),
    wood: skinMat({ metalness: 0.7, roughness: 0.4, map: SKIN_TEX.molten, color: 0xc08040, emissive: 0xffffff, emissiveMap: SKIN_TEX.moltenGlow, emissiveIntensity: 2.0 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa030).multiplyScalar(1.6) }), color: 0xffa040 },
];
SKINS.forEach(sk => { sk.glow.userData.shared = true; });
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
function gunModel(key, level = 0) {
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
return { gunModel, SKINS, SKIN_TEX, VORTEX_GLOW };
}
