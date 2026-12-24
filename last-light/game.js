// Last Light: a round-based survival shooter. Everything (models, textures, sounds) is generated in code.
import * as THREE from './lib/three.min.js';
import * as ART from './art.js';
import { Link, newCode, cleanCode, cleanName, PROTOCOL, MAX_PLAYERS } from './net.js';

// online play (see "Online co-op" near the end): host runs the world, guests run their own player
const net = { on: false, host: false, get guest() { return this.on && !this.host; }, link: null, me: 0, name: '', names: [], hits: [], beat: 0 };

const DEBUG = new URLSearchParams(location.search).has('debug');
// graphics quality: 'high' adds glow (bloom), flashlight shadows and MSAA; 'low' renders directly
const GFX = (() => { try { return localStorage.getItem('lastlight_gfx') || 'high'; } catch (e) { return 'high'; } })();
const HIGH = GFX === 'high';
const CELL = 3, WALL_H = 3.2, EYE = 1.65;

// ---------------------------------------------------------------------------
// Map
//  #  wall          w  window (zombies break in here)    A-D debris doors
//  P  player start  1-4 tonic machines   m mystery crate  u forge   p power switch
// ---------------------------------------------------------------------------
const MAP = [
  '#####w#########w#######w####',
  '#..........#3......#......4#',
  '#..........#.......#.......#',
  'w..........A.......C.......w',
  '#....P.....#.......#.......#',
  '#..........#...#...#.......#',
  '#1.........#.......#.......#',
  '#####B######.......#.......#',
  '#..........#.......#.......#',
  '#..........#.......#.####..#',
  '#..........#...#..m#.......#',
  '#..........#.......#.......#',
  'w...###....#.......#u......#',
  '#..........#.......#.......#',
  '#..........#...#...#.......w',
  '#..........D.......#.......#',
  '#..........#.......#.......#',
  '#..........#.......#.......#',
  '#2........5#.......#......p#',
  '#####w#########w#######w####',
];
const H = MAP.length, W = MAP[0].length;
MAP.forEach((r, i) => { if (r.length !== W) console.error('map row', i, 'has length', r.length); });
const grid = MAP.map(r => r.split(''));

const DOOR_COST = { A: 750, B: 1000, C: 1250, D: 1000 };
const DOOR_NAME = { A: 'Mess Hall', B: 'Laboratory', C: 'Generator Room', D: 'Laboratory' };
const PROP_FACING = { '1': [1, 0], '2': [1, 0], '3': [0, 1], '4': [0, 1], m: [-1, 0], u: [1, 0], p: [-1, 0], '5': [-1, 0] };
const WALL_BUYS = [
  { key: 'sidearm', x: 3, y: 7, dir: [0, -1], cost: 250 },
  { key: 'carbine', x: 8, y: 0, dir: [0, 1], cost: 600 },
  { key: 'storm', x: 19, y: 6, dir: [-1, 0], cost: 1000 },
  { key: 'trench', x: 0, y: 16, dir: [1, 0], cost: 1500 },
  { key: 'ar7', x: 27, y: 9, dir: [-1, 0], cost: 1400 },
];
const ROOM_LIGHTS = [[5.5, 3.5], [15.5, 4], [15.5, 13.5], [5.5, 13], [23.5, 5], [23.5, 14.5]];

const cellAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? ' ' : grid[y][x];
const isDoor = ch => ch >= 'A' && ch <= 'D';
const isProp = ch => '12345mpu'.includes(ch);
// who: 'p' player, 'z' zombie, 'b' bullet
function solidFor(ch, who) {
  if (ch === '#' || isDoor(ch) || isProp(ch)) return true;
  if (ch === 'w') return who !== 'b';
  return false;
}
const toW = c => (c + 0.5) * CELL;
const toC = w => Math.floor(w / CELL);

// zones (rooms separated by doors)
const zoneOf = grid.map(r => r.map(() => -1));
let zoneCount = 0;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const ch = grid[y][x];
  if ((ch === '.' || ch === 'P' || isProp(ch)) && zoneOf[y][x] < 0) {
    const q = [[x, y]]; zoneOf[y][x] = zoneCount;
    while (q.length) {
      const [cx, cy] = q.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, ny = cy + dy, n = cellAt(nx, ny);
        if ((n === '.' || n === 'P' || isProp(n)) && zoneOf[ny][nx] < 0) { zoneOf[ny][nx] = zoneCount; q.push([nx, ny]); }
      }
    }
    zoneCount++;
  }
}
const activeZones = new Set();

// ---------------------------------------------------------------------------
// Renderer / scenes
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: !HIGH, // High smooths edges in its own buffer
  powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.autoClear = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.35;
renderer.shadowMap.enabled = HIGH; renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);

// skip the shading maths for lights that are out of reach or behind the surface; the picture is identical
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(/RE_Direct\( directLight,/g, 'if ( directLight.visible && dot( geometryNormal, directLight.direction ) > 0.0 ) RE_Direct( directLight,');

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x141a26);
scene.fog = new THREE.FogExp2(0x141a26, 0.021);
const sky = ART.makeSky(); scene.add(sky);
let camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 200);
camera.rotation.order = 'YXZ';
scene.add(camera);

const vmScene = new THREE.Scene();
const vmCam = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.01, 10);
// reflections only go to surfaces that visibly reflect (steel, damp flagstones, the weapon in your hands)
const reflections = HIGH ? ART.makeEnvironment(renderer) : null;
if (HIGH) { vmScene.environment = reflections; vmScene.environmentIntensity = 1.5; }
vmScene.add(new THREE.HemisphereLight(0xa8b4cc, 0x5a4028, HIGH ? 0.9 : 1.9));
const vmSun = new THREE.DirectionalLight(0xffd3a0, 2.7); vmSun.position.set(-1, 2, 1); vmScene.add(vmSun);

// post-processing: world, then the weapon on top, then bloom so muzzle flashes, eyes and glowing things bleed light
const composer = new THREE.EffectComposer(renderer);
composer.renderTarget2.samples = 2; // everything is drawn into this one; no pass writes to the other
const rpMain = new THREE.RenderPass(scene, camera);
const rpVm = new THREE.RenderPass(vmScene, vmCam); rpVm.clear = false; rpVm.clearDepth = true;
const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.38, 0.55, 1.5);
composer.addPass(rpMain); composer.addPass(rpVm); composer.addPass(bloom);
const bloomSize = bloom.setSize; bloom.setSize = (w, h) => bloomSize.call(bloom, w / 2, h / 2); // glow is soft, half size is plenty
const grade = ART.gradePass(renderer.toneMappingExposure); composer.addPass(grade);

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = vmCam.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix(); vmCam.updateProjectionMatrix();
});

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------
const rnd = Math.random;
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function makeTex(size, fn, rx = 1, ry = 1) {
  const c = makeCanvas(size, size); fn(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 4;
  return t;
}
// lit materials: physically based on High, plain diffuse on Low
function lit(o = {}) {
  const { matte, ...p } = o; o = p;
  // rough stone, wood and cloth have no visible shine: skip the highlight maths for every light on every pixel
  if (HIGH && matte) { const { roughness, roughnessMap, metalness, ...rest } = o; return new THREE.MeshLambertMaterial(rest); }
  if (HIGH) return new THREE.MeshStandardMaterial({ roughness: 0.85, ...(o.metalness > 0.3 ? { envMap: reflections, envMapIntensity: 0.55 } : {}), ...o });
  const { roughness, metalness, envMap, normalMap, roughnessMap, normalScale, envMapIntensity, ...rest } = o;
  return new THREE.MeshLambertMaterial(rest);
}
const SURF = ART.makeSurfaces(HIGH, W, H);
const tiled = (m, how) => { m.userData.tile = how; return m; }; // 'grain': follow the long side, 'bay': one 3 m wall bay, 'metre': world scale

// ---------------------------------------------------------------------------
// Materials and helpers
// ---------------------------------------------------------------------------
const MAT = {
  wall: tiled(lit({ ...SURF.wall, matte: true }), 'bay'),
  stone: tiled(lit({ ...SURF.stone, matte: true }), 'metre'),
  floor: lit({ ...SURF.floor, envMap: reflections, envMapIntensity: 0.55 }),
  dirt: lit({ matte: true, ...SURF.earth, emissive: 0x3a4a68, emissiveMap: SURF.earth.map, emissiveIntensity: 0.5 }),
  ceiling: lit({ ...SURF.boards, matte: true }),
  wood: tiled(lit({ ...SURF.wood, matte: true }), 'grain'),
  oak: tiled(lit({ ...SURF.oak, matte: true }), 'grain'),
  darkMetal: lit({ ...SURF.steel, color: 0x55565a, metalness: 0.8 }),
  steel: lit({ ...SURF.steel, color: 0xa8a8ac, metalness: 0.88, vertexColors: true }),
  rust: lit({ ...SURF.steel, color: 0x7a5a42, metalness: 0.6 }),
  tree: lit({ color: 0x141a14, emissive: 0x080d12 }),
  pipe: lit({ color: 0x4a4f55 }),
  beam: tiled(lit({ ...SURF.oak, matte: true }), 'grain'),
  gunMetal: lit({ color: 0x24262a }),
  gunMetal2: lit({ color: 0x3c3f44 }),
  gunWood: lit({ color: 0x6b4325 }),
  forgedMetal: lit({ color: 0x2a1f3d, emissive: 0x1a0d33 }),
  forgedGlow: new THREE.MeshBasicMaterial({ color: 0xb06cff }),
  rayBody: lit({ color: 0x9aa3a8 }),
  rayGlow: new THREE.MeshBasicMaterial({ color: 0x55ff7a }),
  brass: lit({ color: 0xd0a048, metalness: 0.85, roughness: 0.3 }),
  shell: lit({ color: 0xa8261c, roughness: 0.5 }),
  knife: lit({ color: 0xc8ccd2, metalness: 0.95, roughness: 0.22 }),
};
const boxGeoCache = new Map();
function boxGeo(w, h, d) {
  const k = `${w},${h},${d}`;
  if (!boxGeoCache.has(k)) {
    const lo = Math.min(w, h, d), hi = Math.max(w, h, d);
    let g;
    if (HIGH && lo > 0.004 && hi < 3.2) { // softened edges catch the light
      g = new THREE.RoundedBoxGeometry(w, h, d, 1, Math.min(lo * 0.24, 0.025));
      if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    } else g = new THREE.BoxGeometry(w, h, d);
    boxGeoCache.set(k, g);
  }
  return boxGeoCache.get(k);
}
// shapes and materials that get rebuilt often (gun models, power-ups) are made once and shared, so nothing leaks
const sharedCache = new Map();
const shared = (key, make) => { if (!sharedCache.has(key)) sharedCache.set(key, make()); return sharedCache.get(key); };
const cyl = (rt, rb, h, seg) => shared(`cyl${rt},${rb},${h},${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
const torus = (r, t, rs, ts) => shared(`tor${r},${t},${rs},${ts}`, () => new THREE.TorusGeometry(r, t, rs, ts));
const sphere = (r, w, h) => shared(`sph${r},${w},${h}`, () => new THREE.SphereGeometry(r, w, h));
// frees per-instance materials of a model whose geometry is shared
function disposeMaterials(obj) {
  obj.traverse(o => { const m = o.material; if (!m) return; for (const x of Array.isArray(m) ? m : [m]) if (!x.userData.shared) x.dispose(); });
}
function addBox(parent, w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat); m.position.set(x, y, z); parent.add(m); return m;
}
const yawFor = (dx, dz) => Math.atan2(dx, dz);

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------
const WEAPONS = {
  sidearm:   { name: 'P-9 Sidearm',     cls: 'pistol',  dmg: 45,  head: 2.5, rpm: 420, auto: false, mag: 8,  reserve: 80,  reload: 1.4, spread: 0.010, pen: 1 },
  carbine:   { name: 'Ranger Carbine',  cls: 'rifle',   dmg: 110, head: 3,   rpm: 380, auto: false, mag: 10, reserve: 120, reload: 2.0, spread: 0.006, pen: 2 },
  storm:     { name: 'Storm SMG',       cls: 'smg',     dmg: 48,  head: 2,   rpm: 820, auto: true,  mag: 32, reserve: 192, reload: 2.0, spread: 0.022, pen: 1 },
  trench:    { name: 'Trench Shotgun',  cls: 'shotgun', dmg: 48,  head: 1.5, rpm: 75,  auto: false, mag: 6,  reserve: 48,  reload: 2.6, spread: 0.075, pen: 1, pellets: 8 },
  ar7:       { name: 'AR-7 Rifle',      cls: 'rifle',   dmg: 80,  head: 3,   rpm: 650, auto: true,  mag: 30, reserve: 210, reload: 2.3, spread: 0.014, pen: 2 },
  bulldog:   { name: 'Bulldog LMG',     cls: 'lmg',     dmg: 95,  head: 2.5, rpm: 600, auto: true,  mag: 80, reserve: 320, reload: 4.0, spread: 0.02,  pen: 2 },
  cannon:    { name: 'Hand Cannon',     cls: 'cannon',  dmg: 320, head: 2.5, rpm: 160, auto: false, mag: 6,  reserve: 54,  reload: 2.2, spread: 0.008, pen: 3 },
  longshot:  { name: 'Longshot Rifle',  cls: 'sniper',  dmg: 700, head: 4,   rpm: 55,  auto: false, mag: 5,  reserve: 45,  reload: 3.0, spread: 0.002, pen: 6, zoom: 28 },
  boomstick: { name: 'Twin Boomstick',  cls: 'boom',    dmg: 70,  head: 1.5, rpm: 280, auto: false, mag: 2,  reserve: 44,  reload: 2.2, spread: 0.1,   pen: 1, pellets: 10 },
  ray:       { name: 'Ray Projector',   cls: 'ray',     dmg: 1300, head: 1,  rpm: 190, auto: false, mag: 20, reserve: 140, reload: 2.6, spread: 0.004, splash: 2.6 },
  // hold fire to drag zombies in and trap them; aim button fires a trapped zombie back as an exploding projectile
  vortex:    { name: 'Vortex Siphon',   cls: 'vortex',  dmg: 2400, head: 1,  rpm: 120, auto: true,  mag: 100, reserve: 400, reload: 2.4, spread: 0, splash: 3.6, capacity: 4, range: 14, drain: 15 },
};
const BOX_POOL = ['carbine', 'storm', 'trench', 'ar7', 'bulldog', 'cannon', 'longshot', 'boomstick', 'ray', 'vortex'];
const BOX_WEIGHT = { ray: 1, vortex: 1, longshot: 2 };
const LEVEL_NAME = ['', 'Forged ', 'Ascended '];

// forge level 0 = stock, 1 = Forged, 2 = Ascended
function wDef(slot) {
  const b = WEAPONS[slot.key], L = slot.forged || 0;
  if (!L) return b;
  const two = L === 2;
  return {
    ...b, level: L, name: LEVEL_NAME[L] + b.name,
    dmg: b.dmg * (b.cls === 'ray' || b.cls === 'vortex' ? (two ? 3.2 : 2) : (two ? 4.6 : 2.6)),
    rpm: b.rpm * (two ? 1.15 : 1),
    mag: b.cls === 'boom' ? 2 * (L + 1) : Math.ceil(b.mag * (two ? 2 : 1.5)),
    reserve: Math.ceil(b.reserve * (two ? 2.2 : 1.6)),
    splash: b.splash ? b.splash * (two ? 1.7 : 1.35) : undefined, pen: (b.pen || 1) + L,
    capacity: b.capacity ? b.capacity + 2 * L : undefined, range: b.range ? b.range + 4 * L : undefined,
  };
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

function gunModel(key, level = 0) {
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

// ---------------------------------------------------------------------------
// Audio (all synthesized)
// ---------------------------------------------------------------------------
const AU = { ctx: null, vol: { master: 0.8, music: 0.6, sfx: 0.9 }, budget: 0 };
try { Object.assign(AU.vol, JSON.parse(localStorage.getItem('lastlight_vol') || '{}')); } catch (e) { /* storage blocked */ }
function applyVolume() {
  if (!AU.ctx) return;
  const t = AU.ctx.currentTime;
  AU.out.gain.setTargetAtTime(AU.vol.master, t, 0.05);
  AU.music.gain.setTargetAtTime(AU.vol.music * 0.55 * (AU.duck || 1), t, 0.3);
  AU.master.gain.setTargetAtTime(AU.vol.sfx * 0.6, t, 0.05);
}
// a synthetic room: decaying stereo noise as the reverb impulse
function makeImpulse(ctx, secs, decay) {
  const len = Math.floor(ctx.sampleRate * secs), buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (rnd() * 2 - 1) * Math.pow(1 - i / len, decay) * (i < 200 ? i / 200 : 1);
  }
  return buf;
}
function initAudio() {
  if (AU.ctx) { AU.ctx.resume(); return; }
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  AU.ctx = ctx;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6; comp.connect(ctx.destination);
  AU.out = ctx.createGain(); AU.out.connect(comp);
  // everything passes a low-pass that muffles the world when badly hurt
  AU.muffle = ctx.createBiquadFilter(); AU.muffle.type = 'lowpass'; AU.muffle.frequency.value = 20000; AU.muffle.connect(AU.out);
  const verb = ctx.createConvolver(); verb.buffer = makeImpulse(ctx, 2.6, 3); verb.connect(AU.muffle);
  AU.master = ctx.createGain(); AU.master.connect(AU.muffle);
  const sfxSend = ctx.createGain(); sfxSend.gain.value = 0.22; AU.master.connect(sfxSend); sfxSend.connect(verb);
  AU.music = ctx.createGain(); AU.music.connect(AU.muffle);
  const musSend = ctx.createGain(); musSend.gain.value = 0.45; AU.music.connect(musSend); musSend.connect(verb);
  applyVolume();
  const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = rnd() * 2 - 1;
  AU.noise = buf;
  // ambient wind / drone
  const n = ctx.createBufferSource(); n.buffer = buf; n.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220;
  const gn = ctx.createGain(); gn.gain.value = 0.05;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 120; lfo.connect(lg); lg.connect(f.frequency); lfo.start();
  n.connect(f); f.connect(gn); gn.connect(AU.master); n.start();
  const drone = ctx.createOscillator(); drone.type = 'sine'; drone.frequency.value = 41;
  const dg = ctx.createGain(); dg.gain.value = 0.035; drone.connect(dg); dg.connect(AU.master); drone.start();
  if (state.power) machineHum();
}
function envGain(t0, attack, peak, decay, dest) {
  const g = AU.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  g.connect(dest || AU.master);
  return g;
}
function sNoise({ dur = 0.2, type = 'lowpass', freq = 1000, q = 0.7, peak = 0.5, attack = 0.002, dest, delay = 0 }) {
  if (!AU.ctx) return;
  const t0 = AU.ctx.currentTime + delay;
  const src = AU.ctx.createBufferSource(); src.buffer = AU.noise;
  src.playbackRate.value = 0.8 + rnd() * 0.4;
  const f = AU.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  src.connect(f); f.connect(envGain(t0, attack, peak, dur, dest));
  src.start(t0, rnd() * 1.5); src.stop(t0 + attack + dur + 0.05);
}
function sTone({ type = 'sine', f0 = 440, f1, dur = 0.2, peak = 0.3, attack = 0.005, dest, delay = 0 }) {
  if (!AU.ctx) return;
  const t0 = AU.ctx.currentTime + delay;
  const o = AU.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t0);
  if (f1) o.frequency.exponentialRampToValueAtTime(f1, t0 + attack + dur);
  o.connect(envGain(t0, attack, peak, dur, dest));
  o.start(t0); o.stop(t0 + attack + dur + 0.05);
}
function spatial(pos) {
  const p = AU.ctx.createPanner();
  p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 2.5; p.rolloffFactor = 1.3;
  if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
  p.connect(AU.master);
  return p;
}
const _fwd = new THREE.Vector3();
function updateListener() {
  if (!AU.ctx) return;
  const L = AU.ctx.listener; camera.getWorldDirection(_fwd);
  const p = camera.position;
  if (L.positionX) {
    L.positionX.value = p.x; L.positionY.value = p.y; L.positionZ.value = p.z;
    L.forwardX.value = _fwd.x; L.forwardY.value = _fwd.y; L.forwardZ.value = _fwd.z;
    L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
  } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(_fwd.x, _fwd.y, _fwd.z, 0, 1, 0); }
}
const SFX = {
  shot(cls) {
    switch (cls) {
      case 'pistol': sNoise({ dur: 0.13, type: 'bandpass', freq: 1700, q: 0.6, peak: 0.7 }); sTone({ f0: 160, f1: 45, dur: 0.1, peak: 0.5 }); break;
      case 'cannon': sNoise({ dur: 0.35, freq: 1400, peak: 1.0 }); sTone({ f0: 120, f1: 30, dur: 0.25, peak: 0.8 }); break;
      case 'smg': sNoise({ dur: 0.09, type: 'bandpass', freq: 2200, q: 0.5, peak: 0.55 }); sTone({ f0: 180, f1: 60, dur: 0.06, peak: 0.35 }); break;
      case 'rifle': sNoise({ dur: 0.16, type: 'bandpass', freq: 1400, q: 0.5, peak: 0.75 }); sTone({ f0: 140, f1: 40, dur: 0.12, peak: 0.55 }); break;
      case 'lmg': sNoise({ dur: 0.15, freq: 1300, peak: 0.75 }); sTone({ f0: 120, f1: 40, dur: 0.12, peak: 0.6 }); break;
      case 'sniper': sNoise({ dur: 0.6, freq: 1500, peak: 1.0 }); sTone({ f0: 110, f1: 28, dur: 0.4, peak: 0.8 }); break;
      case 'shotgun': case 'boom': sNoise({ dur: 0.38, freq: 900, peak: 1.0 }); sTone({ f0: 95, f1: 28, dur: 0.28, peak: 0.9 }); break;
      case 'ray': sTone({ type: 'square', f0: 1400, f1: 140, dur: 0.28, peak: 0.18 }); sTone({ type: 'sine', f0: 600, f1: 2400, dur: 0.15, peak: 0.2 }); break;
    }
  },
  empty() { sTone({ type: 'square', f0: 1800, dur: 0.015, peak: 0.12 }); },
  // each gun's clicks land on the matching moments of its own routine; T is the reload's length
  reload(T, key) {
    const click = (at, f, peak = 0.35, dur = 0.05) => { sNoise({ dur, type: 'bandpass', freq: f, q: 1.4, peak, delay: T * at }); sTone({ type: 'square', f0: f * 0.5, f1: f * 0.3, dur: 0.02, peak: peak * 0.12, delay: T * at }); };
    const tinkle = (at, n) => { for (let i = 0; i < n; i++) sTone({ type: 'triangle', f0: 3200 + rnd() * 900, dur: 0.09, peak: 0.06, delay: T * at + i * 0.05 }); };
    const slide = (at, f = 1500, peak = 0.12) => sNoise({ dur: 0.16, type: 'highpass', freq: f, peak, delay: T * at, attack: 0.05 });
    const seat = (at) => click(at, 1200, 0.65, 0.07), bolt = (at) => click(at, 2300, 0.6);
    switch (key) {
      case 'sidearm': click(0.14, 2600, 0.35); click(0.34, 700, 0.18, 0.09); seat(0.645); bolt(0.805); break;
      case 'carbine': click(0.12, 1700, 0.45, 0.08); slide(0.48, 2200); click(0.6, 1500, 0.55, 0.07); sTone({ type: 'triangle', f0: 2900, dur: 0.35, peak: 0.12, delay: T * 0.64 }); bolt(0.805); break;
      case 'storm': click(0.15, 2400); slide(0.32, 900, 0.08); slide(0.46, 900, 0.08); seat(0.665); click(0.83, 1700, 0.45, 0.08); bolt(0.875); break;
      case 'trench': for (let i = 0; i < 4; i++) { click(0.12 + 0.17 * i + 0.11, 1500, 0.28); click(0.12 + 0.17 * i + 0.14, 2600, 0.4); } click(0.88, 1100, 0.6, 0.09); click(0.94, 1700, 0.65, 0.08); break;
      case 'ar7': click(0.3, 2400, 0.4); slide(0.31, 1000); click(0.5, 600, 0.16, 0.1); seat(0.535); click(0.705, 900, 0.5, 0.06); bolt(0.715); break;
      case 'bulldog': click(0.1, 1300, 0.45, 0.08); click(0.2, 1900); seat(0.515); tinkle(0.58, 6); click(0.765, 800, 0.95, 0.1); click(0.87, 1300, 0.55, 0.09); bolt(0.92); break;
      case 'cannon': click(0.14, 1300, 0.5); tinkle(0.27, 6); click(0.61, 2200, 0.45); click(0.77, 1200, 0.75, 0.08); for (let i = 0; i < 6; i++) click(0.79 + i * 0.022, 3000, 0.14, 0.02); break;
      case 'longshot': click(0.14, 1900, 0.4); click(0.2, 1300, 0.5, 0.08); click(0.31, 2300); seat(0.615); click(0.77, 1400, 0.5, 0.08); click(0.835, 2100, 0.55); break;
      case 'boomstick': click(0.14, 1300, 0.5); tinkle(0.27, 2); click(0.61, 1900, 0.45); click(0.775, 1000, 0.9, 0.09); break;
      case 'ray': slide(0.12, 700, 0.16); sNoise({ dur: 0.4, type: 'highpass', freq: 3000, peak: 0.1, delay: T * 0.2 }); seat(0.575); slide(0.64, 700, 0.16); sTone({ type: 'sine', f0: 180, f1: 1300, dur: T * 0.2, peak: 0.16, attack: 0.05, delay: T * 0.71 }); sTone({ type: 'triangle', f0: 1760, dur: 0.2, peak: 0.14, delay: T * 0.9 }); break;
      case 'vortex': for (let i = 0; i < 3; i++) { sNoise({ dur: 0.2, type: 'bandpass', freq: 500 + i * 200, q: 2, peak: 0.45, attack: 0.05, delay: T * (0.17 + i * 0.2) }); click(0.32 + i * 0.2, 900 + i * 150, 0.5, 0.07); } sTone({ type: 'sawtooth', f0: 60, f1: 340, dur: T * 0.55, peak: 0.07, attack: 0.2, delay: T * 0.2 }); break;
    }
  },
  hit() { sTone({ type: 'triangle', f0: 2300, dur: 0.03, peak: 0.12 }); },
  groan(pos, runner) {
    if (!AU.ctx) return;
    const dest = spatial(pos), t0 = AU.ctx.currentTime, dur = 0.6 + rnd() * 0.7;
    const o = AU.ctx.createOscillator(); o.type = 'sawtooth';
    const f0 = runner ? 150 + rnd() * 80 : 70 + rnd() * 50;
    o.frequency.setValueAtTime(f0, t0); o.frequency.linearRampToValueAtTime(f0 * (0.7 + rnd() * 0.25), t0 + dur);
    const vib = AU.ctx.createOscillator(); vib.frequency.value = 5 + rnd() * 6; const vg = AU.ctx.createGain(); vg.gain.value = f0 * 0.06; vib.connect(vg); vg.connect(o.frequency);
    const f = AU.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = runner ? 1100 : 650; f.Q.value = 4;
    o.connect(f); f.connect(envGain(t0, 0.12, runner ? 0.3 : 0.25, dur, dest));
    o.start(t0); vib.start(t0); o.stop(t0 + dur + 0.2); vib.stop(t0 + dur + 0.2);
  },
  swipe(pos) { if (AU.ctx) sNoise({ dur: 0.12, type: 'highpass', freq: 1200, peak: 0.4, dest: spatial(pos) }); },
  hurt() { sNoise({ dur: 0.2, freq: 500, peak: 0.6 }); sTone({ type: 'sawtooth', f0: 210, f1: 90, dur: 0.22, peak: 0.12 }); },
  tear(pos) { if (AU.ctx) { const d = spatial(pos); sNoise({ dur: 0.18, type: 'bandpass', freq: 600, q: 2, peak: 0.9, dest: d }); sNoise({ dur: 0.08, type: 'bandpass', freq: 1800, q: 3, peak: 0.4, dest: d, delay: 0.05 }); } },
  board() { sTone({ f0: 320, f1: 180, dur: 0.08, peak: 0.35 }); sNoise({ dur: 0.06, type: 'bandpass', freq: 900, q: 2, peak: 0.4 }); },
  buy() { sTone({ type: 'triangle', f0: 1320, dur: 0.08, peak: 0.25 }); sTone({ type: 'triangle', f0: 1760, dur: 0.25, peak: 0.25, delay: 0.08 }); },
  deny() { sTone({ type: 'square', f0: 110, dur: 0.25, peak: 0.12 }); },
  door() { sNoise({ dur: 1.4, freq: 280, peak: 0.9, attack: 0.05 }); sNoise({ dur: 0.3, type: 'bandpass', freq: 700, peak: 0.5, delay: 0.2 }); },
  roundStart() {
    if (!AU.ctx) return;
    const t0 = AU.ctx.currentTime;
    for (const [f, dt] of [[55, 0], [82.4, 0.4], [58.3, 0.8], [110, 1.2]]) {
      const o = AU.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const fl = AU.ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 420;
      const g = envGain(t0 + dt, 1.2, 0.12, 4.5); o.connect(fl); fl.connect(g); o.start(t0 + dt); o.stop(t0 + dt + 6);
    }
    sTone({ f0: 98, f1: 92, dur: 5, peak: 0.4, attack: 0.01 });
    sTone({ f0: 196, f1: 190, dur: 3, peak: 0.15, attack: 0.01 });
  },
  roundEnd() {
    [392, 349, 311, 262, 233].forEach((f, i) => sTone({ type: 'triangle', f0: f, dur: 0.9, peak: 0.18, delay: i * 0.35 }));
    sTone({ f0: 65, dur: 4, peak: 0.3, delay: 1.6, attack: 0.3 });
  },
  powerupSpawn(pos) { if (AU.ctx) { const d = spatial(pos); [1200, 1600, 2000].forEach((f, i) => sTone({ type: 'sine', f0: f, dur: 0.3, peak: 0.12, dest: d, delay: i * 0.06 })); } },
  pickup() { [523, 659, 784, 1047].forEach((f, i) => sTone({ type: 'triangle', f0: f, dur: 0.25, peak: 0.22, delay: i * 0.07 })); },
  boom(pos) { const d = AU.ctx && spatial(pos); sNoise({ dur: 1.3, freq: 600, peak: 1.4, dest: d }); sTone({ f0: 70, f1: 18, dur: 0.9, peak: 1.0, dest: d }); },
  knife() { sNoise({ dur: 0.1, type: 'highpass', freq: 3000, peak: 0.4 }); },
  flesh() { sNoise({ dur: 0.08, type: 'lowpass', freq: 700, peak: 0.6 }); },
  power() { sTone({ type: 'sawtooth', f0: 40, f1: 320, dur: 2.2, peak: 0.25, attack: 0.1 }); sNoise({ dur: 0.3, freq: 400, peak: 1, delay: 0 }); sTone({ f0: 60, dur: 3, peak: 0.3, delay: 2 }); },
  step() { sNoise({ dur: 0.05, freq: 350, peak: 0.12 }); },
  jingle() { const notes = [523, 587, 659, 784, 880, 1047]; for (let i = 0; i < 14; i++) sTone({ type: 'triangle', f0: notes[(rnd() * notes.length) | 0], dur: 0.2, peak: 0.12, delay: i * 0.22 }); },
  capPop() { sTone({ type: 'square', f0: 2400, f1: 1200, dur: 0.03, peak: 0.15 }); sNoise({ dur: 0.25, type: 'highpass', freq: 4000, peak: 0.2, delay: 0.03 }); },
  glug() { sTone({ type: 'sine', f0: 210 + rnd() * 40, f1: 110, dur: 0.1, peak: 0.35 }); sNoise({ dur: 0.08, freq: 350, peak: 0.25 }); },
  ahh() { sNoise({ dur: 0.4, type: 'bandpass', freq: 700, q: 1.5, peak: 0.12, attack: 0.05 }); sTone({ type: 'sawtooth', f0: 140, f1: 110, dur: 0.35, peak: 0.04, attack: 0.05 }); },
  forge() { for (let i = 0; i < 6; i++) { sTone({ type: 'square', f0: 900 + rnd() * 400, dur: 0.05, peak: 0.12, delay: i * 0.45 }); sNoise({ dur: 0.1, type: 'bandpass', freq: 3000, peak: 0.4, delay: i * 0.45 }); } },
  // spatial one-shots are rationed so a horde doesn't flood the mixer
  zstep(pos, kind) {
    if (!AU.ctx || AU.budget < 1) return;
    const dx = pos.x - camera.position.x, dz = pos.z - camera.position.z;
    if (dx * dx + dz * dz > 144) return;
    if (kind !== 'brute') AU.budget--;
    if (kind === 'brute') { const d = spatial(_au.copy(pos).setY(0.1)); sTone({ f0: 70, f1: 30, dur: 0.25, peak: 0.9, dest: d }); sNoise({ dur: 0.15, freq: 200, peak: 0.7, dest: d }); const dd = Math.sqrt(dx * dx + dz * dz); state.shake = Math.max(state.shake, 0.07 * (1 - dd / 12)); return; }
    sNoise({ dur: kind === 'walker' ? 0.09 : 0.06, freq: kind === 'walker' ? 260 : 420, peak: kind === 'walker' ? 0.3 : 0.38, dest: spatial(_au.copy(pos).setY(0.1)) });
  },
  death(pos) {
    if (!AU.ctx || AU.budget < 1) return;
    AU.budget--;
    const d = spatial(pos), f0 = 110 + rnd() * 60;
    sTone({ type: 'sawtooth', f0, f1: f0 * 0.45, dur: 0.5 + rnd() * 0.3, peak: 0.16, attack: 0.03, dest: d });
    sNoise({ dur: 0.35, type: 'bandpass', freq: 500, q: 3, peak: 0.35, dest: d, delay: 0.05 });
  },
  roar(pos, big = 1) {
    if (!AU.ctx) return;
    const c = AU.ctx, t0 = c.currentTime, dur = 1.1 * big + 0.4, dest = spatial(pos);
    for (const f0 of [48, 73]) {
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f0, t0); o.frequency.linearRampToValueAtTime(f0 * 1.35, t0 + dur * 0.3); o.frequency.linearRampToValueAtTime(f0 * 0.7, t0 + dur);
      const vib = c.createOscillator(); vib.frequency.value = 17; const vg = c.createGain(); vg.gain.value = f0 * 0.12; vib.connect(vg); vg.connect(o.frequency);
      const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 700; fl.Q.value = 5;
      o.connect(fl); fl.connect(envGain(t0, 0.08, 0.55 * big, dur, dest));
      o.start(t0); vib.start(t0); o.stop(t0 + dur + 0.2); vib.stop(t0 + dur + 0.2);
    }
    sNoise({ dur, type: 'bandpass', freq: 450, q: 2, peak: 0.6 * big, attack: 0.08, dest });
  },
  slam(pos) { if (!AU.ctx) return; const d = spatial(pos); sTone({ f0: 90, f1: 22, dur: 0.8, peak: 1.3, dest: d }); sNoise({ dur: 0.7, freq: 500, peak: 1.2, dest: d }); sNoise({ dur: 0.2, type: 'bandpass', freq: 1500, peak: 0.6, dest: d, delay: 0.03 }); },
  burst(pos) { if (!AU.ctx) return; const d = spatial(pos); sNoise({ dur: 0.5, freq: 1200, peak: 0.8, dest: d }); sTone({ f0: 90, f1: 30, dur: 0.35, peak: 0.5, dest: d }); for (let i = 0; i < 5; i++) sNoise({ dur: 0.03, type: 'highpass', freq: 3000, peak: 0.25, dest: d, delay: 0.08 + rnd() * 0.4 }); },
  vortex(on) {
    if (!AU.ctx) return;
    const c = AU.ctx, t = c.currentTime;
    if (on) {
      if (AU.vtx) return;
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.15); g.connect(AU.master);
      const n = c.createBufferSource(); n.buffer = AU.noise; n.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 3; bp.frequency.value = 700;
      const lfo = c.createOscillator(); lfo.frequency.value = 3.2; const lg = c.createGain(); lg.gain.value = 450; lfo.connect(lg); lg.connect(bp.frequency);
      n.connect(bp); bp.connect(g);
      const low = c.createOscillator(); low.type = 'sine'; low.frequency.value = 48; const lowG = c.createGain(); lowG.gain.value = 0.7; low.connect(lowG); lowG.connect(g);
      const whine = c.createOscillator(); whine.type = 'sawtooth'; whine.frequency.setValueAtTime(180, t); whine.frequency.exponentialRampToValueAtTime(520, t + 0.6);
      const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 1200; const wg = c.createGain(); wg.gain.value = 0.12;
      whine.connect(wf); wf.connect(wg); wg.connect(g);
      const srcs = [n, lfo, low, whine]; srcs.forEach(o => o.start(t));
      AU.vtx = { g, srcs };
    } else if (AU.vtx) {
      const { g, srcs } = AU.vtx; AU.vtx = null;
      g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      srcs.forEach(o => o.stop(t + 0.3));
      sTone({ type: 'sawtooth', f0: 400, f1: 90, dur: 0.3, peak: 0.08 });
    }
  },
  absorb() { sTone({ f0: 320, f1: 55, dur: 0.28, peak: 0.9 }); sNoise({ dur: 0.3, type: 'bandpass', freq: 1400, q: 2, peak: 0.6 }); sTone({ type: 'triangle', f0: 880, f1: 1760, dur: 0.15, peak: 0.12, delay: 0.12 }); },
  launch() { sNoise({ dur: 0.45, type: 'bandpass', freq: 900, q: 1.2, peak: 1.0 }); sTone({ f0: 140, f1: 32, dur: 0.4, peak: 1.0 }); sTone({ type: 'sawtooth', f0: 900, f1: 120, dur: 0.35, peak: 0.12 }); },
  perkTune(id, pos) {
    if (!AU.ctx) return;
    const tune = PERK_TUNES[id], d = spatial(pos), beat = 0.14;
    let t = 0;
    for (const [n, len] of tune.notes) {
      sTone({ type: tune.wave, f0: midi(tune.base + n), dur: len * beat * 0.9, peak: tune.wave === 'triangle' ? 0.35 : 0.16, dest: d, delay: t });
      sTone({ type: 'sine', f0: midi(tune.base + n - 12), dur: len * beat * 0.9, peak: 0.12, dest: d, delay: t });
      t += len * beat;
    }
  },
};
const _au = new THREE.Vector3();
// ---------------------------------------------------------------------------
// Music: a generative score in D minor that swells with the fight
// ---------------------------------------------------------------------------
const midi = m => 440 * Math.pow(2, (m - 69) / 12);
const CHORDS = [[38, 50, 53, 57], [34, 50, 53, 58], [31, 50, 55, 58], [33, 49, 52, 57]]; // Dm  Bb  Gm  A
const Music = {
  step: 0, nextT: 0, I: 0, target: 0.1, on: false,
  voice(type, f, t, attack, hold, release, peak, cutoff, q = 0.7, detune = 0) {
    const c = AU.ctx, o = c.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = cutoff; fl.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
    o.connect(fl); fl.connect(g); g.connect(AU.music);
    o.start(t); o.stop(t + attack + hold + release + 0.05);
  },
  hit(t, freq, type, dur, peak, q = 0.7) {
    const c = AU.ctx, src = c.createBufferSource(); src.buffer = AU.noise;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = freq; fl.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl); fl.connect(g); g.connect(AU.music); src.start(t, rnd()); src.stop(t + dur + 0.02);
  },
  kick(t, peak) {
    const c = AU.ctx, o = c.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.22);
    const g = c.createGain(); g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(AU.music); o.start(t); o.stop(t + 0.4);
  },
  schedule(step, t) {
    const I = this.I, sd = 60 / 84 / 4;
    const chord = CHORDS[Math.floor(step / 32) % 4], s16 = step % 16;
    if (step % 32 === 0) { // pad: detuned saws breathing in over two bars
      const cut = 500 + I * 1400;
      for (let i = 1; i < 4; i++) for (const det of [-9, 9]) this.voice('sawtooth', midi(chord[i]), t, 1.6, sd * 32 - 2.2, 1.8, 0.028, cut, 1, det);
      this.voice('sine', midi(chord[0]), t, 1.2, sd * 32 - 1.6, 1.5, 0.08, 400);
    }
    if (I > 0.28 && step % 2 === 0) { // pulsing bass
      const acc = s16 % 8 === 0 ? 1 : 0.6;
      this.voice('sawtooth', midi(chord[0] + (s16 === 14 ? 7 : 0)), t, 0.01, 0.05, 0.16, 0.13 * Math.min(1, I * 1.4) * acc, 260 + I * 500, 4);
    }
    if (I > 0.45 && (s16 === 0 || s16 === 7 || s16 === 10)) this.kick(t, 0.5 * I);
    if (I > 0.6 && (s16 === 4 || s16 === 12)) this.hit(t, 1600, 'bandpass', 0.18, 0.35 * I, 0.8);
    if (I > 0.75 && s16 % 2 === 1) this.hit(t, 7000, 'highpass', 0.04, 0.12 * I);
    if (I > 0.85 && s16 % 4 === 2) this.voice('square', midi(chord[1 + ((step >> 2) % 3)] + 12), t, 0.005, 0.04, 0.2, 0.035, 2200);
    // between rounds: a broken music-box melody
    if (I < 0.4 && step % 2 === 0 && rnd() < 0.22) {
      const note = chord[1 + ((rnd() * 3) | 0)] + 24 + (rnd() < 0.3 ? 12 : 0);
      this.voice('triangle', midi(note), t, 0.004, 0.02, 1.6, 0.045, 5000);
      this.voice('sine', midi(note + 12), t, 0.004, 0.01, 0.6, 0.015, 8000);
    }
  },
  update(dt) {
    if (!AU.ctx || !this.on) return;
    this.I += (this.target - this.I) * Math.min(1, dt * 0.6);
    const now = AU.ctx.currentTime, sd = 60 / 84 / 4;
    if (this.nextT < now - 0.3) this.nextT = now + 0.05;
    while (this.nextT < now + 0.25) { this.schedule(this.step, this.nextT); this.step++; this.nextT += sd; }
  },
};
// fight intensity, heartbeat and the hurt muffle
const audioState = { hbT: 0, muf: 20000 };
function updateAudio(dt) {
  if (!AU.ctx) return;
  AU.budget = Math.min(6, AU.budget + dt * 12);
  if (state.started && !state.over) Music.on = true;
  let near = 0;
  for (const z of zombies) if (!z.dead && z.state === 'chase' && Math.abs(z.pos.x - player.pos.x) + Math.abs(z.pos.z - player.pos.z) < 14) near++;
  Music.target = player.downed ? 0.05 : state.round === 0 || state.betweenT > 0 ? 0.12 : Math.min(1, 0.32 + near * 0.07 + Math.min(0.2, state.round * 0.015) + (zombies.some(z => z.boss && !z.dead) ? 0.6 : 0));
  Music.update(dt);
  const duck = state.running ? 1 : 0.35;
  if (duck !== AU.duck) { AU.duck = duck; applyVolume(); }
  const hurt = player.downed ? 1 : Math.max(0, 1 - player.health / (player.maxHealth * 0.45));
  const muf = hurt > 0 ? 600 + (1 - hurt) * 2600 : 20000;
  if (Math.abs(muf - audioState.muf) > 50) { audioState.muf = muf; AU.muffle.frequency.setTargetAtTime(muf, AU.ctx.currentTime, 0.15); }
  if (hurt > 0 && state.running && !state.over) {
    audioState.hbT -= dt;
    if (audioState.hbT <= 0) {
      audioState.hbT = 0.95 - hurt * 0.3;
      sTone({ f0: 70, f1: 38, dur: 0.14, peak: 0.55 * (0.5 + hurt * 0.5), dest: AU.out });
      sTone({ f0: 62, f1: 34, dur: 0.16, peak: 0.42 * (0.5 + hurt * 0.5), dest: AU.out, delay: 0.24 });
    }
  }
}
// perk machines hum once the power is on
function machineHum() {
  if (!AU.ctx || AU.hum) return;
  AU.hum = true;
  for (const m of machines) {
    const c = AU.ctx, o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 55 + rnd() * 3;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 160;
    const g = c.createGain(); g.gain.value = 0.05;
    o.connect(fl); fl.connect(g); g.connect(spatial(m.pos)); o.start();
  }
}
// each tonic has its own little tune
const PERK_TUNES = {
  ironhide:  { wave: 'square',   base: 50, notes: [[0, 2], [3, 1], [7, 1], [12, 2], [10, 1], [7, 3]] },
  quickhand: { wave: 'triangle', base: 72, notes: [[0, 1], [4, 1], [7, 1], [12, 1], [7, 1], [12, 1], [16, 2]] },
  rapid:     { wave: 'sawtooth', base: 62, notes: [[0, 1], [0, 1], [5, 1], [7, 2], [5, 1], [3, 1], [0, 2]] },
  second:    { wave: 'triangle', base: 67, notes: [[0, 2], [-5, 1], [0, 1], [4, 2], [2, 2], [0, 3]] },
  fleet:     { wave: 'square',   base: 69, notes: [[0, 1], [2, 1], [4, 1], [7, 1], [9, 1], [12, 1], [14, 1], [16, 3]] },
};
function say(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text); u.pitch = 0.1; u.rate = 0.8; u.volume = 1;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch (e) { /* speech is optional */ }
}

// ---------------------------------------------------------------------------
// Level construction
// ---------------------------------------------------------------------------
const level = new THREE.Group(); scene.add(level);
{
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(W * CELL, H * CELL), MAT.floor);
  fl.rotation.x = -Math.PI / 2; fl.position.set(W * CELL / 2, 0, H * CELL / 2); fl.receiveShadow = true; level.add(fl);
  // the ground outside, with the building's footprint cut out so it can never show through the floor
  const land = new THREE.Shape([[-200, -200], [200, -200], [200, 200], [-200, 200]].map(([a, b]) => new THREE.Vector2(a, b))), hw = W * CELL / 2 - 1, hh = H * CELL / 2 - 1;
  land.holes.push(new THREE.Path([[-hw, -hh], [-hw, hh], [hw, hh], [hw, -hh]].map(([a, b]) => new THREE.Vector2(a, b))));
  const landGeo = new THREE.ShapeGeometry(land), luv = landGeo.attributes.uv; for (let k = 0; k < luv.count; k++) luv.setXY(k, luv.getX(k) / 400 + 0.5, luv.getY(k) / 400 + 0.5);
  const out = new THREE.Mesh(landGeo, MAT.dirt);
  out.rotation.x = -Math.PI / 2; out.position.set(W * CELL / 2, -0.02, H * CELL / 2); level.add(out);
  const ce = new THREE.Mesh(new THREE.PlaneGeometry(W * CELL, H * CELL), MAT.ceiling);
  ce.rotation.x = Math.PI / 2; ce.position.set(W * CELL / 2, WALL_H, H * CELL / 2); level.add(ce);
  // walls
  const cells = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grid[y][x] === '#') cells.push([x, y]);
  const m4 = new THREE.Matrix4(), bay = new THREE.BoxGeometry(CELL, WALL_H, CELL);
  [MAT.wall, lit({ ...SURF.wall2, matte: true })].forEach((mat, k) => { // mostly sound limewash, with a damaged bay here and there
    const mine = cells.filter(([x, y]) => ((x * 7 + y * 11) % 5 === 0) === (k === 0)), im = new THREE.InstancedMesh(bay, mat, mine.length);
    mine.forEach(([x, y], i) => { m4.makeTranslation(toW(x), WALL_H / 2, toW(y)); im.setMatrixAt(i, m4); });
    im.receiveShadow = true; im.castShadow = HIGH; level.add(im);
  });
  // a spruce wood on the slope outside, and rocks close to the walls
  const cone = new THREE.ConeGeometry(1, 1, 9, 1);
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2, r = 0.62 + rnd() * 0.75;
    const x = W * CELL / 2 + Math.cos(a) * (W * CELL * r + 6), z = H * CELL / 2 + Math.sin(a) * (H * CELL * r + 12);
    if (x > -7 && x < W * CELL + 7 && z > -7 && z < H * CELL + 7) continue;
    const h = 6 + rnd() * 9, add = (geo, sx, sy, y) => { const m = new THREE.Mesh(geo, MAT.tree); m.scale.set(sx, sy, sx); m.position.set(x, y, z); m.rotation.y = rnd() * 6; m.userData.static = true; level.add(m); };
    addBox(level, 0.25, h * 0.4, 0.25, MAT.tree, x, h * 0.2, z).userData.static = true;
    for (let k = 0; k < 4; k++) add(cone, h * (0.24 - k * 0.05), h * 0.38, h * (0.32 + k * 0.2));
  }
  for (let i = 0; i < 24; i++) {
    const side = i % 4, k = rnd();
    const x = side < 2 ? k * W * CELL : (side === 2 ? -6 - rnd() * 6 : W * CELL + 6 + rnd() * 6);
    const z = side >= 2 ? k * H * CELL : (side === 0 ? -6 - rnd() * 6 : H * CELL + 6 + rnd() * 6);
    const rb = addBox(level, 0.8 + rnd(), 0.6 + rnd(), 0.8 + rnd(), MAT.stone, x, 0.2, z); rb.rotation.set(rnd() * 0.5, rnd() * 3, rnd() * 0.5); rb.userData.static = true;
  }
}

// ---------------------------------------------------------------------------
// Set dressing: ceiling beams, pipes, rubble, wall writing, window light, dust
// ---------------------------------------------------------------------------
const WRITING = [];
const isFloor = (x, y) => { const c = cellAt(x, y); return c === '.' || c === 'P'; };
{
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  // oak joists across the ceiling, carried on two long beams (their ends vanish into the walls)
  for (let y = 1; y < H - 1; y++) addBox(level, W * CELL, 0.16, 0.18, MAT.beam, W * CELL / 2, WALL_H - 0.08, y * CELL + CELL / 2).userData.static = true;
  // rubble, papers and bricks you walk over
  const floorCells = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (isFloor(x, y)) floorCells.push([x, y]);
  const N = 420, dim = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), lit({ color: 0xffffff }), N);
  const col = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const [cx, cy] = floorCells[(rnd() * floorCells.length) | 0];
    const paper = rnd() < 0.6;
    const sx = paper ? 0.02 : 0.12 + rnd() * 0.3, sy = paper ? 0.008 : 0.05 + rnd() * 0.09, sz = paper ? 0.25 + rnd() * 0.3 : 0.1 + rnd() * 0.2;
    e.set(0, rnd() * 6, 0); q.setFromEuler(e);
    m4.compose(new THREE.Vector3(toW(cx) + (rnd() - 0.5) * 2.6, sy / 2, toW(cy) + (rnd() - 0.5) * 2.6), q, new THREE.Vector3(sx, sy, sz));
    dim.setMatrixAt(i, m4);
    dim.setColorAt(i, paper ? col.setHSL(0.12, 0.42, 0.22 + rnd() * 0.12) : col.setHSL(0.07, 0.15, 0.12 + rnd() * 0.12));
  }
  dim.receiveShadow = true; level.add(dim);
  // blood-red writing on the walls
  WRITING.push(
    { x: 11, y: 5, dir: [-1, 0], text: 'THEY COME AT NIGHT' },
    { x: 11, y: 10, dir: [-1, 0], text: "DON'T LET THEM IN" },
    { x: 17, y: 19, dir: [0, -1], text: 'KEEP THE LIGHTS ON' },
    { x: 27, y: 16, dir: [-1, 0], text: 'NO WAY OUT' },
  );
  for (const w of WRITING) {
    const c = makeCanvas(512, 256), g = c.getContext('2d');
    g.fillStyle = '#7a0b0b'; g.font = 'bold 56px "Brush Script MT", "Segoe Script", cursive'; g.textAlign = 'center';
    const words = w.text.split(' '), half = Math.ceil(words.length / 2);
    [words.slice(0, half).join(' '), words.slice(half).join(' ')].forEach((line, i) => g.fillText(line, 256, 100 + i * 70));
    for (let i = 0; i < 26; i++) { const x = 60 + rnd() * 390; g.fillRect(x, 90 + rnd() * 70, 2 + rnd() * 3, 20 + rnd() * 70); }
    for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(40 + rnd() * 430, 210 + rnd() * 30, 9 + rnd() * 6, 0, 7); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 1.35), lit({ map: t, transparent: true, depthWrite: false }));
    const [dx, dy] = w.dir;
    m.position.set(toW(w.x) + dx * (CELL / 2 + 0.015), 1.85, toW(w.y) + dy * (CELL / 2 + 0.015));
    m.rotation.y = yawFor(dx, dy); level.add(m);
  }
}
// moonlight streaming in through the windows (soft additive shafts)
const shaftTex = (() => {
  const c = makeCanvas(64, 128), g = c.getContext('2d');
  const v = g.createLinearGradient(0, 0, 0, 128); v.addColorStop(0, 'rgba(255,255,255,0.9)'); v.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = v; g.fillRect(0, 0, 64, 128);
  g.globalCompositeOperation = 'destination-in';
  const h = g.createLinearGradient(0, 0, 64, 0); h.addColorStop(0, 'rgba(0,0,0,0)'); h.addColorStop(0.5, 'rgba(0,0,0,1)'); h.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = h; g.fillRect(0, 0, 64, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const shaftMat = new THREE.MeshBasicMaterial({ map: shaftTex, color: 0x7d98cc, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
// floating dust
const dust = (() => {
  const n = 420, pos = new Float32Array(n * 3), seed = new Float32Array(n);
  for (let i = 0; i < n; i++) { pos[i * 3] = rnd() * W * CELL; pos[i * 3 + 1] = rnd() * WALL_H; pos[i * 3 + 2] = rnd() * H * CELL; seed[i] = rnd() * 100; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xa89880, size: 0.035, transparent: true, opacity: 0.55, depthWrite: false }));
  scene.add(pts);
  return { update(dt) {
    for (let i = 0; i < n; i++) {
      const k = seed[i];
      pos[i * 3] += Math.sin(state.time * 0.3 + k) * dt * 0.08;
      pos[i * 3 + 1] += Math.cos(state.time * 0.23 + k * 1.3) * dt * 0.05 - dt * 0.01;
      pos[i * 3 + 2] += Math.cos(state.time * 0.27 + k * 0.7) * dt * 0.08;
      if (pos[i * 3 + 1] < 0.05) pos[i * 3 + 1] = WALL_H - 0.1;
    }
    geo.attributes.position.needsUpdate = true;
  } };
})();
// blood pools left where the dead fall
const decals = (() => {
  const texs = [0, 1, 2].map(() => {
    const c = makeCanvas(128, 128), g = c.getContext('2d');
    g.fillStyle = 'rgba(70,4,4,0.85)';
    g.beginPath(); g.arc(64, 64, 26 + rnd() * 10, 0, 7); g.fill();
    for (let i = 0; i < 14; i++) { const a = rnd() * 7, r = 28 + rnd() * 30; g.beginPath(); g.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 3 + rnd() * 8, 0, 7); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  });
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const pool = [];
  for (let i = 0; i < 40; i++) {
    const m = new THREE.Mesh(geo, lit({ map: texs[i % 3], transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.visible = false; m.position.y = 0.012 + i * 0.0004; m.receiveShadow = true; scene.add(m); pool.push(m);
  }
  let next = 0;
  return { add(p, size = 1.4) {
    if (cellAt(toC(p.x), toC(p.z)) !== '.') return;
    const m = pool[next]; next = (next + 1) % pool.length;
    m.position.x = p.x; m.position.z = p.z; m.rotation.y = rnd() * 6; m.scale.setScalar(size * (0.7 + rnd() * 0.6)); m.visible = true;
  } };
})();
// bullet tracers
const tracers = (() => {
  const geo = new THREE.BoxGeometry(0.018, 0.018, 1).translate(0, 0, 0.5);
  const pool = [];
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffc27a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.visible = false; scene.add(m); pool.push({ m, t: 0 });
  }
  let next = 0;
  return {
    add(from, to) {
      const tr = pool[next]; next = (next + 1) % pool.length;
      const len = from.distanceTo(to); if (len < 0.5) return;
      tr.m.position.copy(from); tr.m.lookAt(to); tr.m.scale.set(1, 1, len); tr.t = 0.06; tr.m.visible = true;
    },
    update(dt) { for (const tr of pool) if (tr.t > 0) { tr.t -= dt; tr.m.material.opacity = Math.max(0, tr.t / 0.06) * 0.9; if (tr.t <= 0) tr.m.visible = false; } },
  };
})();
// flying debris: limbs, heads, boards
const debris = [];
function addDebris(mesh, vel, spin, life = 6) {
  mesh.castShadow = HIGH; scene.add(mesh);
  debris.push({ m: mesh, vel, spin, life, rest: false });
  if (debris.length > 40) { const d = debris.shift(); scene.remove(d.m); }
}
function updateDebris(dt) {
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i]; d.life -= dt;
    if (!d.rest) {
      d.vel.y -= 14 * dt;
      d.m.position.addScaledVector(d.vel, dt);
      d.m.rotation.x += d.spin.x * dt; d.m.rotation.y += d.spin.y * dt; d.m.rotation.z += d.spin.z * dt;
      if (d.m.position.y < 0.08) {
        d.m.position.y = 0.08; d.vel.y *= -0.3; d.vel.x *= 0.5; d.vel.z *= 0.5; d.spin.multiplyScalar(0.5);
        if (Math.abs(d.vel.y) < 0.5) d.rest = true;
      }
      if (solidFor(cellAt(toC(d.m.position.x), toC(d.m.position.z)), 'p') && cellAt(toC(d.m.position.x), toC(d.m.position.z)) !== 'w') { d.vel.x *= -0.4; d.vel.z *= -0.4; d.m.position.addScaledVector(d.vel, dt * 2); }
    }
    if (d.life < 1.5) d.m.position.y -= dt * 0.15;
    if (d.life <= 0) { scene.remove(d.m); debris.splice(i, 1); }
  }
}

// room lights
// iron chandeliers: a few embers until the power is restored, then every candle burns
const fixtureMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff8a3a) });
const flameGeo = new THREE.SphereGeometry(1, 8, 8);
{ const a = flameGeo.attributes.position; for (let i = 0; i < a.count; i++) { const y = a.getY(i); if (y > 0) { const k = (1 - y * 0.75); a.setX(i, a.getX(i) * k); a.setZ(i, a.getZ(i) * k); a.setY(i, y * 2.1); } } flameGeo.computeVertexNormals(); }
const waxMat = lit({ color: 0xd8c9a0, emissive: 0x5a3a14, emissiveIntensity: 0.6 });
const emberTex = (() => { const c = makeCanvas(128, 128), g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,190,110,0.9)'); r.addColorStop(0.25, 'rgba(255,140,60,0.35)'); r.addColorStop(1, 'rgba(255,90,20,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
const staticMesh = (geo, mat, x, y, z, parent = level) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.userData.static = true; parent.add(m); return m; };
const roomLights = ROOM_LIGHTS.map(([cx, cy], i) => {
  const l = { position: new THREE.Vector3(), color: new THREE.Color(0xff9448), intensity: 17, fade: 0, slot: null };
  l.position.set(cx * CELL, WALL_H - 0.75, cy * CELL);
  l.userData = { base: 17, flicker: true };
  const { x, z } = l.position, y = WALL_H - 0.62;
  staticMesh(torus(0.55, 0.022, 6, 28), MAT.darkMetal, x, y, z).rotation.x = Math.PI / 2;
  staticMesh(cyl(0.02, 0.02, 0.5, 6), MAT.darkMetal, x, WALL_H - 0.3, z);
  for (let k = 0; k < 2; k++) addBox(level, 1.1, 0.03, 0.03, MAT.darkMetal, x, y, z).rotation.y = k * Math.PI / 2;
  level.children.slice(-2).forEach(o => { o.userData.static = true; });
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2, fx = x + Math.cos(a) * 0.55, fz = z + Math.sin(a) * 0.55;
    staticMesh(cyl(0.045, 0.03, 0.03, 8), MAT.darkMetal, fx, y + 0.03, fz); staticMesh(cyl(0.02, 0.022, 0.11, 7), waxMat, fx, y + 0.09, fz);
    staticMesh(flameGeo, fixtureMat, fx, y + 0.165, fz).scale.setScalar(0.015);
  }
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: emberTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.4 }));
  halo.scale.set(2.6, 1.7, 1); halo.position.set(x, y + 0.15, z); scene.add(halo); l.userData.halo = halo;
  return l;
});
// only the nearest fires cast real light; they fade over as you walk so nothing pops
const fires = Array.from({ length: HIGH ? 4 : 3 }, () => { const f = new THREE.PointLight(0xff9448, 0, 26, 1.1); f.userData.room = null; scene.add(f); return f; });
function updateFires(dt) {
  const near = l => Math.min(...ctxs.filter(c => !c.remote).map(c => Math.hypot(l.position.x - c.player.pos.x, l.position.z - c.player.pos.z)));
  const want = new Set([...roomLights].sort((a, b) => near(a) - near(b)).slice(0, fires.length));
  for (const f of fires) {
    const r = f.userData.room;
    if (r && !want.has(r) && r.fade <= 0) { r.slot = null; f.userData.room = null; }
  }
  for (const l of want) if (!l.slot) { const f = fires.find(f => !f.userData.room); if (f) { f.userData.room = l; l.slot = f; } }
  for (const f of fires) {
    const r = f.userData.room; if (!r) { f.intensity = 0; continue; }
    r.fade = Math.max(0, Math.min(1, r.fade + (want.has(r) ? dt : -dt) * (state.time < 0.5 ? 100 : 1.6)));
    f.position.copy(r.position); f.color.copy(r.color); f.intensity = r.intensity * r.fade;
  }
}
const hemi = new THREE.HemisphereLight(0x9a9ca8, 0x6a5038, 1.6); scene.add(hemi);
// the lantern on your belt
const flashlight = new THREE.SpotLight(0xffdcae, 15, 34, 0.66, 1, 0.75);
flashlight.position.set(0.3, -0.3, 0.1); camera.add(flashlight);
flashlight.castShadow = HIGH; flashlight.shadow.mapSize.set(1024, 1024); flashlight.shadow.bias = -0.0008; flashlight.shadow.normalBias = 0.02; flashlight.shadow.radius = 3; flashlight.shadow.camera.near = 0.3; flashlight.shadow.camera.far = 18;
const flTarget = new THREE.Object3D(); flTarget.position.set(0, -0.2, -5); camera.add(flTarget); flashlight.target = flTarget;
let muzzleLight = new THREE.PointLight(0xffc070, 0, 10, 1.5); muzzleLight.position.set(0.2, -0.1, -0.8); camera.add(muzzleLight);
const boomLight = new THREE.PointLight(0xff8a30, 0, 18, 1.2); scene.add(boomLight);

// ---------------------------------------------------------------------------
// Interactables
// ---------------------------------------------------------------------------
const interactables = [];
const state = {
  started: false, running: false, over: false, time: 0,
  round: 0, toSpawn: 0, spawned: 0, spawnT: 0, betweenT: 0, zHP: 150,
  power: false, instaT: 0, doubleT: 0, drops: 0, shake: 0,
  kills: 0, heads: 0, earned: 0, doors: 0, bossRound: false, bosses: 0,
};

// doors
const doors = [];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const ch = grid[y][x]; if (!isDoor(ch)) continue;
  const zs = new Set();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const z = zoneOf[y + dy]?.[x + dx]; if (z >= 0) zs.add(z); }
  const g = new THREE.Group(); g.position.set(toW(x), 0, toW(y));
  const horiz = cellAt(x - 1, y) === '#' ? false : true; // door between left/right rooms -> planks span z
  g.rotation.y = horiz ? Math.PI / 2 : 0;
  for (let i = 0; i < 6; i++) {
    const p = addBox(g, 3.0, 0.28, 0.08, MAT.wood, 0, 0.4 + i * 0.45, (i % 2 ? 0.15 : -0.15));
    p.rotation.z = (rnd() - 0.5) * 0.5;
  }
  addBox(g, 1.2, 0.8, 1.0, MAT.wood, -0.7, 0.4, 0.6).rotation.y = 0.4;
  addBox(g, 0.9, 0.5, 0.9, MAT.darkMetal, 0.8, 0.25, -0.5).rotation.y = -0.3;
  addBox(g, 0.12, 2.9, 0.12, MAT.wood, 1.3, 1.45, 0);
  addBox(g, 0.12, 2.9, 0.12, MAT.wood, -1.3, 1.45, 0);
  level.add(g);
  const door = { x, y, ch, cost: DOOR_COST[ch], zones: [...zs], mesh: g, open: false, anim: 0 };
  doors.push(door);
  door.clear = () => {
    door.open = true; grid[y][x] = '.'; zoneOf[y][x] = door.zones[0];
    door.zones.forEach(z => activeZones.add(z));
    state.doors++; SFX.door(); flowDirty = true;
  };
  interactables.push({
    pos: new THREE.Vector3(toW(x), 1, toW(y)), r: 2.7, shared: true,
    prompt: () => door.open ? null : `Press <b>F</b> to clear debris to the ${DOOR_NAME[ch]} <b>[${door.cost}]</b>`,
    use: () => {
      if (door.open || !spend(door.cost)) return;
      door.clear();
    },
  });
}

// windows
const windows = [];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  if (grid[y][x] !== 'w') continue;
  let out = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const n = cellAt(x + dx, y + dy);
    if (n === '.' || n === 'P') out = [-dx, -dy];
  }
  if (!out) { console.error('window without interior', x, y); continue; }
  const g = new THREE.Group(); g.position.set(toW(x), 0, toW(y)); g.rotation.y = yawFor(out[0], out[1]);
  for (const [w, h, x, y] of [[CELL, 0.9, 0, 0.45], [CELL, 0.8, 0, WALL_H - 0.4], [0.6, 1.5, -CELL / 2 + 0.3, 1.65], [0.6, 1.5, CELL / 2 - 0.3, 1.65]])
    addBox(g, w, h, CELL, MAT.wall, x, y, 0).userData.static = true;
  const planks = [];
  const zIn = -CELL / 2 + 0.06;
  const layout = [[1.05, 0.1], [1.3, -0.35], [1.6, 0.05], [1.85, 0.4], [2.1, -0.1], [2.3, 0.25]];
  layout.forEach(([py, rz]) => {
    const p = addBox(g, 1.95, 0.2, 0.07, MAT.wood, 0, py, zIn - (planks.length % 2) * 0.05);
    p.rotation.z = rz; planks.push(p);
  });
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 4.3), shaftMat);
  shaft.position.set(0, 1.05, -CELL / 2 - 1.75); shaft.rotation.x = 1.05; g.add(shaft);
  level.add(g);
  const local = (lx, lz) => new THREE.Vector3(lx, 0, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), g.rotation.y).add(g.position);
  const win = {
    x, y, out, zone: zoneOf[y - out[1]][x - out[0]], group: g, planks, boards: 6,
    center: g.position.clone(),
    front: local(0, CELL / 2 + 0.55), spawn: local(0, CELL / 2 + 7),
    inside: new THREE.Vector3(toW(x - out[0]), 0, toW(y - out[1])),
    repair: local(0, -CELL / 2 - 0.2), climbing: 0, tearT: 0, repairT: 0,
  };
  windows.push(win);
  interactables.push({
    pos: win.repair, r: 2.1, isWindow: win,
    prompt: () => win.boards < 6 ? 'Hold <b>F</b> to rebuild barrier' : null,
    use: () => {},
  });
}
const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
let plankIM = null;
function setBoards(win) {
  for (let i = 0; i < 6; i++) plankIM.setMatrixAt(win.plankBase + i, i < win.boards ? win.plankMats[i] : zeroMatrix);
  plankIM.instanceMatrix.needsUpdate = true;
}

// wall buys (chalk outlines)
function chalkTexture(key, cost) {
  const d = WEAPONS[key], c = makeCanvas(512, 256), g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, 512, 256);
  g.strokeStyle = 'rgba(235,235,225,0.9)'; g.lineWidth = 5; g.lineJoin = 'round'; g.shadowColor = '#fff'; g.shadowBlur = 6;
  const L = { pistol: 200, cannon: 230, smg: 300, rifle: 400, shotgun: 400, lmg: 400, sniper: 420, boom: 380, ray: 260 }[d.cls];
  const x0 = 256 - L / 2, y0 = 70;
  g.beginPath();
  g.moveTo(x0, y0); g.lineTo(x0 + L, y0); g.lineTo(x0 + L, y0 + 22); g.lineTo(x0 + L * 0.45, y0 + 26);
  g.lineTo(x0 + L * 0.42, y0 + 80); g.lineTo(x0 + L * 0.34, y0 + 80); g.lineTo(x0 + L * 0.32, y0 + 32);
  if (d.cls !== 'pistol') { g.lineTo(x0 + L * 0.12, y0 + 34); g.lineTo(x0, y0 + 60); g.lineTo(x0 - 8, y0 + 60); g.lineTo(x0 - 6, y0 + 10); }
  g.closePath(); g.stroke();
  if (d.cls === 'rifle' || d.cls === 'smg') { g.beginPath(); g.moveTo(x0 + L * 0.58, y0 + 26); g.lineTo(x0 + L * 0.6, y0 + 85); g.lineTo(x0 + L * 0.68, y0 + 82); g.lineTo(x0 + L * 0.67, y0 + 26); g.stroke(); }
  g.shadowBlur = 4; g.fillStyle = 'rgba(240,240,230,0.92)'; g.font = 'bold 34px "Trebuchet MS", sans-serif'; g.textAlign = 'center';
  g.fillText(d.name.toUpperCase(), 256, 205);
  g.font = 'bold 30px "Trebuchet MS", sans-serif'; g.fillText(String(cost), 256, 243);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
for (const wb of WALL_BUYS) {
  const [dx, dy] = wb.dir;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), new THREE.MeshBasicMaterial({ map: chalkTexture(wb.key, wb.cost), transparent: true, color: 0xb8b8b0, fog: true }));
  m.position.set(toW(wb.x) + dx * (CELL / 2 + 0.02), 1.75, toW(wb.y) + dy * (CELL / 2 + 0.02));
  m.rotation.y = yawFor(dx, dy);
  level.add(m);
  const pos = new THREE.Vector3(toW(wb.x) + dx * (CELL / 2 + 0.6), 1, toW(wb.y) + dy * (CELL / 2 + 0.6));
  const name = WEAPONS[wb.key].name;
  interactables.push({
    pos, r: 1.9,
    prompt: () => {
      const s = player.weapons.find(w => w.key === wb.key);
      if (!s) return `Press <b>F</b> to buy ${name} <b>[${wb.cost}]</b>`;
      return `Press <b>F</b> to buy ammo <b>[${s.forged ? 2500 : Math.ceil(wb.cost / 2)}]</b>`;
    },
    use: () => {
      const s = player.weapons.find(w => w.key === wb.key);
      if (s) {
        const d = wDef(s); if (s.reserve >= d.reserve && s.mag >= d.mag) { SFX.deny(); return; }
        if (!spend(s.forged ? 2500 : Math.ceil(wb.cost / 2))) return;
        s.reserve = d.reserve; s.mag = d.mag;
      } else {
        if (!spend(wb.cost)) return;
        giveWeapon(wb.key, false);
      }
    },
  });
}

// tonics (perks)
const PERKS = {
  ironhide:  { name: 'Ironhide Tonic',      cost: 2500, color: '#c8742a', letter: 'I', desc: 'Take far more hits', cell: '4', power: true },
  quickhand: { name: 'Quickhand Cola',      cost: 2500, color: '#1fa3a3', letter: 'Q', desc: 'Reload and swap twice as fast', cell: '2', power: true },
  rapid:     { name: 'Rapidfire Root Beer', cost: 2000, color: '#c43aa8', letter: 'R', desc: 'Fire a third faster', cell: '3', power: true },
  fleet:     { name: 'Fleetfoot Fizz',      cost: 2000, color: '#7ccf2e', letter: 'F', desc: 'Move and sprint faster', cell: '5', power: true },
  second:    { name: 'Second Wind',         cost: 750,  color: '#d8c35a', letter: 'S', desc: 'Get back up once when downed', cell: '1', power: false },
};
const machines = [];
function propPos(ch) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grid[y][x] === ch) return [x, y];
  return null;
}
function facingGroup(ch) {
  const [x, y] = propPos(ch), [dx, dy] = PROP_FACING[ch];
  const g = new THREE.Group(); g.position.set(toW(x), 0, toW(y)); g.rotation.y = yawFor(dx, dy);
  level.add(g);
  return { g, x, y, front: new THREE.Vector3(toW(x) + dx * 1.3, 1, toW(y) + dy * 1.3) };
}
function panelTexture(title, letter, color, sub) {
  const c = makeCanvas(256, 512), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, color); gr.addColorStop(1, '#111');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 512);
  g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 6; g.strokeRect(10, 10, 236, 492);
  g.fillStyle = '#d9c79c'; g.fillRect(18, 18, 220, 476);
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(90,60,25,${rnd() * 0.12})`; g.fillRect(18 + rnd() * 216, 18 + rnd() * 470, 2 + rnd() * 5, 1 + rnd() * 3); }
  g.strokeStyle = '#5a2a18'; g.lineWidth = 3; g.strokeRect(28, 28, 200, 456); g.strokeStyle = color; g.lineWidth = 5;
  for (const sx of [1, -1]) for (let k = 0; k < 9; k++) { const x = 128 + sx * 90, y = 60 + k * 49; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * (k % 2 ? 1.5 : -1.5)); g.stroke(); g.fillStyle = '#5a2a18'; g.beginPath(); g.arc(x - sx * 9, y + 10, 3.5, 0, 7); g.fill(); }
  g.fillStyle = color; g.beginPath(); g.arc(128, 170, 66, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#c9a24a'; g.lineWidth = 7; g.beginPath(); g.arc(128, 170, 66, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#f7ecd0'; g.textAlign = 'center'; g.font = 'bold 100px "Palatino Linotype", Palatino, Georgia, serif'; g.fillText(letter, 128, 204);
  g.fillStyle = '#3a1c10'; g.font = 'bold 25px "Palatino Linotype", Palatino, Georgia, serif';
  const words = title.toUpperCase().split(' ');
  words.forEach((w, i) => g.fillText(w, 128, 310 + i * 34));
  g.font = 'bold 26px "Palatino Linotype", Palatino, Georgia, serif'; g.fillStyle = '#8a1f14'; g.fillText(sub, 128, 462);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
for (const [id, p] of Object.entries(PERKS)) {
  const { g, front } = facingGroup(p.cell);
  const col = new THREE.Color(p.color);
  addBox(g, 1.15, 2.2, 0.9, MAT.oak, 0, 1.1, -0.2); addBox(g, 1.28, 0.16, 1.02, MAT.oak, 0, 0.08, -0.2);
  for (const sx of [-0.54, 0.54]) addBox(g, 0.1, 2.1, 0.1, MAT.wood, sx, 1.12, 0.26);
  const tex = panelTexture(p.name, p.letter, p.color, String(p.cost));
  const panelMat = lit({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.9), panelMat); panel.position.set(0, 1.15, 0.255); g.add(panel);
  const topMat = new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(0.25) });
  addBox(g, 1.2, 0.12, 0.95, topMat, 0, 2.26, -0.2);
  const m = { id, p, panelMat, topMat, col, pos: front.clone().setY(1.2) };
  machines.push(m);
  interactables.push({
    pos: front, r: 2.2,
    prompt: () => {
      if (player.drink) return null;
      if (p.power && !state.power) return 'The power must be restored first';
      if (player.perks.has(id)) return null;
      if (player.perks.size >= 5) return 'You can only hold five tonics';
      return `Press <b>F</b> to drink ${p.name} <b>[${p.cost}]</b> <span style="color:#aaa">${p.desc}</span>`;
    },
    use: () => {
      if ((p.power && !state.power) || player.perks.has(id) || player.perks.size >= 5 || player.drink) return;
      if (!spend(p.cost)) return;
      SFX.perkTune(id, m.pos);
      startDrink(id);
    },
  });
}
function startDrink(id) {
  player.drink = { id, t: 0, dur: 2.3, glugT: 0, ahh: false };
  player.reloadT = 0; player.meleeT = 0;
  bottleMat.color.set(PERKS[id].color); bottleMat.emissive.set(PERKS[id].color).multiplyScalar(0.25);
  bottleLabel.map = labelTex(id); bottleLabel.emissiveMap = bottleLabel.map; bottleLabel.needsUpdate = true;
  SFX.capPop();
}
function finishDrink() {
  const id = player.drink.id; player.drink = null;
  player.perks.add(id);
  if (id === 'ironhide') { player.maxHealth = 250; player.health = 250; }
  sTone({ type: 'sine', f0: 300, f1: 900, dur: 0.6, peak: 0.25 });
  announce(PERKS[id].name.toUpperCase(), PERKS[id].color);
  perksDirty = true; player.swapT = 0.45;
}
function setMachinePower(on) {
  for (const m of machines) {
    const live = on || !m.p.power;
    m.panelMat.emissiveIntensity = live ? 0.3 : 0.04;
    m.topMat.color.copy(m.col).multiplyScalar(live ? 0.7 : 0.18);
  }
}

// power switch
const power = (() => {
  const { g, front } = facingGroup('p');
  addBox(g, 1.0, 1.4, 0.4, MAT.darkMetal, 0, 1.5, -1.0);
  addBox(g, 0.9, 0.2, 0.2, new THREE.MeshBasicMaterial({ color: 0xaa2211 }), 0, 2.3, -0.85);
  const pivot = new THREE.Group(); pivot.position.set(0, 1.5, -0.78); g.add(pivot);
  addBox(pivot, 0.08, 0.6, 0.08, MAT.knife, 0, 0.3, 0);
  addBox(pivot, 0.22, 0.1, 0.1, MAT.rust, 0, 0.6, 0);
  pivot.rotation.x = -0.7;
  addBox(g, 1.4, 1.0, 0.8, MAT.rust, 0, 0.5, -0.9);
  interactables.push({
    pos: front, r: 2.4, shared: true,
    prompt: () => state.power ? null : 'Press <b>F</b> to restore the power',
    use: () => { if (!state.power) restore(); },
  });
  function restore() {
    state.power = true; pivot.rotation.x = 0.7;
    SFX.power(); announce('POWER RESTORED', '#ffd36b'); setMachinePower(true); machineHum();
    roomLights.forEach(l => { l.color.set(0xffb066); l.userData.base = 38; l.userData.halo.material.opacity = 0.75; });
    fixtureMat.color.set(0xffc26a).multiplyScalar(2.2); hemi.intensity = 1.85;
  }
  return { g, restore };
})();

// forge (weapon upgrade)
const FORGE_COST = [5000, 7500];
const forge = (() => {
  const { g, front } = facingGroup('u');
  addBox(g, 1.6, 1.0, 1.1, MAT.stone, 0, 0.5, -0.1);
  addBox(g, 1.3, 0.4, 0.9, MAT.stone, 0, 1.2, -0.1);
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x441800 });
  addBox(g, 1.0, 0.12, 0.05, glowMat, 0, 1.15, 0.37);
  addBox(g, 0.6, 2.0, 0.55, MAT.stone, 0.5, 2.3, -0.3);
  const holder = new THREE.Group(); holder.position.set(0, 1.75, 0.1); g.add(holder);
  const f = { g, glowMat, holder, state: 'idle', t: 0, slot: null };
  interactables.push({
    pos: front, r: 2.3, shared: true, takesGun: true,
    prompt: () => {
      if (!state.power) return 'The power must be restored first';
      if (f.state === 'working') return null;
      if (f.state === 'ready') return `Press <b>F</b> to take ${wDef(f.slot).name}`;
      const s = curSlot();
      if (!s) return null;
      const L = s.forged || 0;
      if (L >= 2) return 'This weapon is already Ascended';
      return L ? `Press <b>F</b> to Ascend your weapon <b>[${FORGE_COST[1]}]</b> <span style="color:#ffae2a">Blast Rounds</span>`
        : `Press <b>F</b> to forge your weapon <b>[${FORGE_COST[0]}]</b>`;
    },
    use: () => {
      if (!state.power) return;
      if (f.state === 'ready') { giveSlot(f.slot); f.slot = null; f.state = 'idle'; holder.clear(); return; }
      if (f.state !== 'idle') return;
      const s = curSlot(); const L = s ? s.forged || 0 : 0; if (!s || L >= 2) return;
      if (!spend(FORGE_COST[L])) return;
      player.weapons.splice(player.cur, 1); player.cur = 0; weaponChanged();
      f.slot = { key: s.key, forged: L + 1, mag: 0, reserve: 0, captured: 0 };
      const d = wDef(f.slot); f.slot.mag = d.mag; f.slot.reserve = d.reserve;
      f.state = 'working'; f.t = 3.2; SFX.forge();
      const mdl = gunModel(s.key, L); mdl.scale.setScalar(2.2); mdl.rotation.y = Math.PI / 2; holder.add(mdl);
    },
  });
  return f;
})();

// mystery crate
const crate = (() => {
  const { g, front } = facingGroup('m');
  // crate long axis along local x
  addBox(g, 2.3, 0.75, 0.95, MAT.wood, 0, 0.375, -0.2);
  const lidPivot = new THREE.Group(); lidPivot.position.set(0, 0.75, -0.67); g.add(lidPivot);
  addBox(lidPivot, 2.3, 0.12, 0.95, MAT.wood, 0, 0.06, 0.475);
  for (const sx of [-0.95, 0, 0.95]) { addBox(g, 0.09, 0.77, 0.99, MAT.darkMetal, sx, 0.375, -0.2); addBox(lidPivot, 0.09, 0.14, 0.99, MAT.darkMetal, sx, 0.06, 0.475); }
  const qTex = (() => {
    const c = makeCanvas(128, 128), x = c.getContext('2d');
    x.fillStyle = 'rgba(0,0,0,0)'; x.fillRect(0, 0, 128, 128);
    x.fillStyle = '#9fe8ff'; x.shadowColor = '#7fdfff'; x.shadowBlur = 16; x.font = 'bold 100px Georgia, serif'; x.textAlign = 'center'; x.fillText('?', 64, 100);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const qMat = new THREE.MeshBasicMaterial({ map: qTex, transparent: true, depthWrite: false });
  for (const sx of [-0.6, 0.6]) { const q = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), qMat); q.position.set(sx, 0.4, 0.28); g.add(q); }
  const glowC = makeCanvas(64, 64), gx = glowC.getContext('2d'), grd = gx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(140,215,255,0.9)'); grd.addColorStop(1, 'rgba(140,215,255,0)'); gx.fillStyle = grd; gx.fillRect(0, 0, 64, 64);
  const glowT = new THREE.CanvasTexture(glowC); glowT.colorSpace = THREE.SRGBColorSpace;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowT, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35 }));
  glow.position.set(0, 0.9, 0); glow.scale.set(3.4, 2.2, 1); g.add(glow);
  const holder = new THREE.Group(); holder.position.set(0, 1.0, -0.2); g.add(holder);
  const c = { g, lidPivot, holder, glow, state: 'idle', t: 0, cycleT: 0, key: null, cost: 950 };
  interactables.push({
    pos: front, r: 2.4, shared: true,
    prompt: () => {
      if (c.state === 'idle') return `Press <b>F</b> to open the Mystery Crate <b>[${c.cost}]</b>`;
      if (c.state === 'ready') return `Press <b>F</b> to take ${WEAPONS[c.key].name}`;
      return null;
    },
    use: () => {
      if (c.state === 'idle') {
        if (!spend(c.cost)) return;
        c.state = 'spinning'; c.t = 3.4; c.cycleT = 0; SFX.jingle();
        const owned = new Set(player.weapons.map(w => w.key));
        if (forge.slot) owned.add(forge.slot.key);
        const pool = BOX_POOL.filter(k => !owned.has(k));
        let total = 0; pool.forEach(k => total += BOX_WEIGHT[k] || 3);
        let r = rnd() * total; c.key = pool[0];
        for (const k of pool) { r -= BOX_WEIGHT[k] || 3; if (r <= 0) { c.key = k; break; } }
      } else if (c.state === 'ready') {
        giveWeapon(c.key, false); closeCrate();
      }
    },
  });
  function closeCrate() { c.state = 'idle'; c.holder.clear(); }
  c.close = closeCrate;
  return c;
})();
const crateModels = {};
function showCrateModel(key) {
  crate.holder.clear();
  if (!crateModels[key]) { const m = gunModel(key, false); m.scale.setScalar(2.3); m.rotation.y = Math.PI / 2; crateModels[key] = m; }
  crate.holder.add(crateModels[key]);
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------
const PCOUNT = 900;
const particles = (() => {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(PCOUNT * 3), col = new Float32Array(PCOUNT * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: 0.09, vertexColors: true, sizeAttenuation: true });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; scene.add(pts);
  const vel = new Float32Array(PCOUNT * 3), life = new Float32Array(PCOUNT), grav = new Float32Array(PCOUNT);
  for (let i = 0; i < PCOUNT; i++) pos[i * 3 + 1] = -100;
  let next = 0, active = 0;
  const tmpC = new THREE.Color();
  return {
    emit(p, n, color, speed = 3, lifeT = 0.6, g = 9, spread = 1, dir = null) {
      tmpC.set(color); active += n;
      for (let k = 0; k < n; k++) {
        const i = next; next = (next + 1) % PCOUNT;
        pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
        let vx = (rnd() - 0.5) * 2 * spread, vy = (rnd() - 0.2) * 2 * spread, vz = (rnd() - 0.5) * 2 * spread;
        if (dir) { vx += dir.x; vy += dir.y; vz += dir.z; }
        const s = speed * (0.4 + rnd() * 0.8);
        vel[i * 3] = vx * s; vel[i * 3 + 1] = vy * s; vel[i * 3 + 2] = vz * s;
        const v = 0.7 + rnd() * 0.5;
        col[i * 3] = tmpC.r * v; col[i * 3 + 1] = tmpC.g * v; col[i * 3 + 2] = tmpC.b * v;
        life[i] = lifeT * (0.5 + rnd()); grav[i] = g;
      }
      geo.attributes.color.needsUpdate = true;
    },
    update(dt) {
      if (!active) return;
      let alive = 0;
      for (let i = 0; i < PCOUNT; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        if (life[i] <= 0) { pos[i * 3 + 1] = -100; continue; }
        alive++;
        vel[i * 3 + 1] -= grav[i] * dt;
        pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
        if (pos[i * 3 + 1] < 0.02) { pos[i * 3 + 1] = 0.02; vel[i * 3] *= 0.5; vel[i * 3 + 2] *= 0.5; vel[i * 3 + 1] = 0; }
      }
      geo.attributes.position.needsUpdate = true;
      active = alive;
    },
  };
})();

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------
function makePlayer() { return {
  pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: -Math.PI / 2, pitch: 0, out: false, selfRevive: false, bleedT: 0, reviveT: 0,
  health: 100, maxHealth: 100, lastHurt: -99, points: 500,
  perks: new Set(), weapons: [], cur: 0, grenades: 2,
  downed: false, downT: 0, invulnT: 0,
  drink: null, meleeHitT: 0, meleeTarget: null, lungeT: 0, lungeDir: new THREE.Vector3(), lastFireDur: 1, pumpEjected: true,
  vmLower: 0, viewPitch: 0, viewRoll: 0, sprinting: false, strafe: 0, swayX: 0, swayY: 0, lastYaw: 0, lastPitch: 0,
  fireT: 0, recoilAcc: 0, reloadT: 0, reloadDur: 0, swapT: 0, meleeT: 0, nadeT: 0, stepT: 0, bob: 0, ads: 0, recoil: 0,
}; }
let player = makePlayer();
{
  const [px, py] = propPos('P'); grid[py][px] = '.';
  player.pos.set(toW(px), 0, toW(py));
  activeZones.add(zoneOf[py][px]);
}
const curSlot = () => player.weapons[player.cur] || null;
let perksDirty = true;

function giveSlot(slot) {
  if (ctx.remote) { net.to(ctx, { t: 'gun', k: WKEYS.indexOf(slot.key), f: slot.forged || 0 }); if (player.weapons.length > 1) player.weapons.splice(player.cur, 1); player.weapons.push({ key: slot.key, forged: slot.forged || 0, mag: 1, reserve: 1 }); return; }
  const exist = player.weapons.findIndex(w => w.key === slot.key);
  if (exist >= 0) { player.weapons[exist] = slot; player.cur = exist; }
  else if (player.weapons.length < 2) { player.weapons.push(slot); player.cur = player.weapons.length - 1; }
  else player.weapons[player.cur] = slot;
  weaponChanged();
}
function giveWeapon(key, forged) {
  const slot = { key, forged, mag: 0, reserve: 0 };
  const d = wDef(slot); slot.mag = d.mag; slot.reserve = d.reserve;
  giveSlot(slot);
}

// collisions against the grid
const obstacles = []; // barrels and sacks: [x, z, radius]
function collide(p, r, who) {
  for (const o of obstacles) {
    const dx = p.x - o[0], dz = p.z - o[1], d = Math.hypot(dx, dz), m = r + o[2];
    if (d < m && d > 1e-4) { p.x = o[0] + dx / d * m; p.z = o[1] + dz / d * m; }
  }
  for (let pass = 0; pass < 2; pass++) {
    const x0 = toC(p.x - r), x1 = toC(p.x + r), z0 = toC(p.z - r), z1 = toC(p.z + r);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      if (!solidFor(cellAt(cx, cz), who)) continue;
      const minX = cx * CELL, maxX = minX + CELL, minZ = cz * CELL, maxZ = minZ + CELL;
      const qx = Math.max(minX, Math.min(p.x, maxX)), qz = Math.max(minZ, Math.min(p.z, maxZ));
      let dx = p.x - qx, dz = p.z - qz; const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-8) { const d = Math.sqrt(d2), push = r - d; p.x += dx / d * push; p.z += dz / d * push; }
      else {
        const l = p.x - minX, rr = maxX - p.x, t = p.z - minZ, b = maxZ - p.z, m = Math.min(l, rr, t, b);
        if (m === l) p.x = minX - r; else if (m === rr) p.x = maxX + r; else if (m === t) p.z = minZ - r; else p.z = maxZ + r;
      }
    }
  }
}

// grid ray for bullets: distance to first solid cell along dir (3D unit vector)
function gridRay(o, d, maxT) {
  let cx = toC(o.x), cz = toC(o.z);
  const sx = d.x > 0 ? 1 : -1, sz = d.z > 0 ? 1 : -1;
  const tdx = d.x !== 0 ? Math.abs(CELL / d.x) : Infinity, tdz = d.z !== 0 ? Math.abs(CELL / d.z) : Infinity;
  let tmx = d.x !== 0 ? ((d.x > 0 ? (cx + 1) * CELL - o.x : o.x - cx * CELL) / Math.abs(d.x)) : Infinity;
  let tmz = d.z !== 0 ? ((d.z > 0 ? (cz + 1) * CELL - o.z : o.z - cz * CELL) / Math.abs(d.z)) : Infinity;
  let tPlane = maxT;
  if (d.y < 0) tPlane = Math.min(tPlane, -o.y / d.y);
  else if (d.y > 0) tPlane = Math.min(tPlane, (WALL_H - o.y) / d.y);
  let t = 0;
  for (let i = 0; i < 200 && t < tPlane; i++) {
    if (tmx < tmz) { cx += sx; t = tmx; tmx += tdx; } else { cz += sz; t = tmz; tmz += tdz; }
    if (t >= tPlane) break;
    if (cx < -2 || cz < -2 || cx > W + 1 || cz > H + 1) return tPlane;
    if (solidFor(cellAt(cx, cz), 'b')) return t;
  }
  return tPlane;
}
function losClear(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz), n = Math.ceil(len / 0.5);
  for (let i = 1; i < n; i++) {
    const x = ax + dx * i / n, z = az + dz * i / n;
    if (solidFor(cellAt(toC(x), toC(z)), 'z')) return false;
    // keep a little clearance so zombies don't hug corners
    if (solidFor(cellAt(toC(x + 0.3), toC(z)), 'z') || solidFor(cellAt(toC(x - 0.3), toC(z)), 'z') ||
        solidFor(cellAt(toC(x), toC(z + 0.3)), 'z') || solidFor(cellAt(toC(x), toC(z - 0.3)), 'z')) return false;
  }
  return true;
}

// flow field toward the player
const flow = new Int32Array(W * H);
let flowDirty = true, flowCell = -1;
function computeFlow() {
  flow.fill(-1);
  const q = [];
  for (const c of ctxs) { if (c.player.out) continue; const i = toC(c.player.pos.x) + toC(c.player.pos.z) * W; if (flow[i] < 0) { flow[i] = 0; q.push(i); } }
  let head = 0;
  while (head < q.length) {
    const i = q[head++], x = i % W, y = (i / W) | 0, d = flow[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (solidFor(grid[ny][nx], 'z')) continue;
      if (dx && dy && (solidFor(grid[y][nx], 'z') || solidFor(grid[ny][x], 'z'))) continue;
      const ni = nx + ny * W;
      if (flow[ni] >= 0) continue;
      flow[ni] = d + 1; q.push(ni);
    }
  }
  flowDirty = false; flowCell = flowKey();
}
function flowKey() { let k = 0; for (const c of ctxs) if (!c.player.out) k = k * 1000 + toC(c.player.pos.x) + toC(c.player.pos.z) * W + 1; return k; }
function zTarget(z) {
  if (z.tgt && state.time < z.tgtUntil && !z.tgt.player.out && !z.tgt.player.downed) return z.tgt;
  let best = null, bd = 1e9;
  for (const pass of [0, 1]) {
    for (const c of ctxs) {
      const P = c.player; if (P.out || (pass === 0 && P.downed)) continue;
      const d = Math.abs(P.pos.x - z.pos.x) + Math.abs(P.pos.z - z.pos.z); if (d < bd) { bd = d; best = c; }
    }
    if (best) break;
  }
  z.tgt = best || ctxs[0]; z.tgtUntil = state.time + 0.5;
  return z.tgt;
}

// ---------------------------------------------------------------------------
// Zombies
// ---------------------------------------------------------------------------
const ZG = ART.makeFigure(HIGH ? 1 : 0.7);
// lighter copies for figures further off
const farGeo = new Map(), nearGeo = new Map();
for (const [k, g] of Object.entries(ART.makeFigure(HIGH ? 0.45 : 0.38, false))) { farGeo.set(ZG[k], g); nearGeo.set(g, ZG[k]); }
let lodT = 0;
function updateLOD(dt) {
  if ((lodT -= dt) > 0) return;
  lodT = 0.15;
  for (const z of zombies) {
    let d = 1e9; for (const c of ctxs) d = Math.min(d, Math.hypot(c.player.pos.x - z.pos.x, c.player.pos.z - z.pos.z));
    const far = z.far ? d > 10 : d > 11.5; // a little slack so they don't flip back and forth
    if (far === !!z.far) continue;
    z.far = far; const map = far ? farGeo : nearGeo;
    z.root.traverse(o => { if (!o.isMesh) return; const g = map.get(o.geometry); if (g) o.geometry = g; if (o.material === ZMAT.mouth && z.kind !== 'wanderer') o.visible = !far; });
    for (const p of z.parts) if (p !== z.armL && p !== z.armR) p.castShadow = HIGH && !far;
  }
}
const cloth = (hex, blood = 0.8, o = {}) => lit({ matte: true, ...ART.cloth(hex, blood, HIGH), vertexColors: true, ...o });
const flesh = hex => lit({ ...ART.flesh(hex, HIGH), vertexColors: true });
const ZMAT = {
  skin: ['#8c8470', '#7c7462', '#94806c'].map(flesh),
  // undyed linen, walnut, woad, madder, weld-and-woad green
  shirt: ['#94866a', '#5e4630', '#40526a', '#6c3228', '#4e5636'].map(c => cloth(c)),
  pants: ['#5a5044', '#6a5638', '#444a3c'].map(c => cloth(c, 0.3)),
  eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xe6d2a8).multiplyScalar(0.6), vertexColors: true }),
  eyeRed: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff4a20).multiplyScalar(1.7) }),
  mouth: lit({ color: 0xb0a070, vertexColors: true }),
  hair: lit({ matte: true, color: 0x6a4e34, vertexColors: true }),
  gore: lit({ color: 0x5a0a08, roughness: 0.4, vertexColors: true }),
};
const pick = a => a[(rnd() * a.length) | 0];
const zombies = [];
let hitMeshes = [];

class Zombie {
  constructor(win, hp, kind) {
    this.id = 0;
    this.win = win; this.hp = hp; this.kind = kind;
    this.speed = kind === 'brute' ? 1.7 : kind === 'wanderer' ? 3.9 : kind === 'walker' ? 1.5 + rnd() * 0.5 : kind === 'runner' ? 3.6 + rnd() * 0.6 : 5.0 + rnd() * 0.5;
    this.maxHp = hp; this.chargeCool = 4; this.chargeT = 0; this.boss = kind === 'brute' || kind === 'wanderer'; this.leapT = 0;
    this.state = 'approach'; this.t = 0; this.losT = 0; this.los = false; this.attackT = 0; this.atkCool = 0; this.groanT = 1 + rnd() * 4;
    this.phase = rnd() * 6; this.dead = false; this.deadT = 0; this.stuckT = 0; this.lastPos = new THREE.Vector3();
    const root = new THREE.Group(); this.root = root;
    const W8 = kind === 'wanderer' && wandererMats();
    const skin = W8 ? W8.skin : pick(ZMAT.skin), shirt = W8 ? W8.jacket : pick(ZMAT.shirt), pants = W8 ? W8.jeans : pick(ZMAT.pants);
    const s = kind === 'brute' ? 1.65 : kind === 'wanderer' ? 1.25 : 0.92 + rnd() * 0.16; root.scale.setScalar(s);
    this.legL = new THREE.Mesh(ZG.leg, pants); this.legL.position.set(-0.11, 0.88, 0);
    this.legR = new THREE.Mesh(ZG.leg, pants); this.legR.position.set(0.11, 0.88, 0);
    this.upper = new THREE.Group(); this.upper.position.y = 0.88; this.lean = kind === 'walker' ? 0.15 : kind === 'brute' ? 0.25 : 0.35; this.upper.rotation.x = this.lean; this.flinch = 0;
    this.torso = new THREE.Mesh(ZG.torso, shirt);
    this.head = new THREE.Mesh(W8 ? ZG.wandererHead : ZG.head, skin); this.head.position.y = 0.8;
    const eyeM = kind === 'sprinter' || kind === 'brute' ? ZMAT.eyeRed : ZMAT.eye;
    const eyes = new THREE.Mesh(ZG.eyes, eyeM); eyes.position.set(0, 0.22, kind === 'brute' ? 0.235 : 0.185); this.head.add(eyes);
    const mouth = new THREE.Mesh(ZG.mouth, ZMAT.mouth); mouth.position.set(0, 0.08, 0.185); this.head.add(mouth);
    if (W8) mouth.visible = false;
    else if (kind !== 'brute') { const h = rnd(), top = new THREE.Mesh(h < 0.4 ? ZG.hood : ZG.hair, h < 0.4 ? pick(ZMAT.shirt) : ZMAT.hair); if (h < 0.93) this.head.add(top); }
    this.head.rotation.z = (rnd() - 0.5) * 0.3;
    this.armL = new THREE.Mesh(ZG.arm, [shirt, skin]); this.armL.position.set(-0.298, 0.665, 0);
    this.armR = new THREE.Mesh(ZG.arm, [shirt, skin]); this.armR.position.set(0.298, 0.665, 0);
    this.upper.add(this.torso, this.head, this.armL, this.armR);
    root.add(this.legL, this.legR, this.upper);
    this.parts = [this.legL, this.legR, this.torso, this.head, this.armL, this.armR];
    if (kind === 'brute') { // plundered plate armour
      const wear = (parent, geo, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, MAT.steel); m.position.set(x, y, z); parent.add(m); this.parts.push(m); m.userData.isHead = parent === this.head; };
      wear(this.torso, ZG.cuirass); wear(this.head, ZG.helm);
      for (const a of [this.armL, this.armR]) { wear(a, ZG.pauldron, 0, 0.02, 0); wear(a, ZG.vambrace); }
      for (const l of [this.legL, this.legR]) wear(l, ZG.greave);
    }
    if (kind === 'wanderer') dressWanderer(this);
    for (const p of this.parts) { p.userData.z = this; p.userData.part = p === this.head || p.userData.isHead ? 'head' : 'body'; p.castShadow = HIGH && p !== this.armL && p !== this.armR; }
    root.position.copy(win.spawn).add(new THREE.Vector3((rnd() - 0.5) * 3, 0, (rnd() - 0.5) * 3));
    this.yaw = 0;
    scene.add(root);
    hitMeshes.push(...this.parts);
  }
  get pos() { return this.root.position; }
  chest(v = new THREE.Vector3()) { return v.copy(this.root.position).setY(1.3); }
}

function spawnZombie() {
  const wins = windows.filter(w => activeZones.has(w.zone));
  if (!wins.length) return false;
  let total = 0;
  const ws = wins.map(w => { const d = Math.min(...ctxs.filter(c => !c.player.out).map(c => w.center.distanceTo(c.player.pos)), 999); const k = 1 / Math.pow(1 + d / 12, 2); total += k; return k; });
  let r = rnd() * total, win = wins[0];
  for (let i = 0; i < wins.length; i++) { r -= ws[i]; if (r <= 0) { win = wins[i]; break; } }
  const R = state.round;
  let kind = 'walker';
  const run = Math.min(0.85, Math.max(0, (R - 3) * 0.16)), spr = Math.min(0.5, Math.max(0, (R - 11) * 0.07));
  const k = rnd();
  if (k < spr) kind = 'sprinter'; else if (k < spr + run) kind = 'runner';
  zombies.push(new Zombie(win, state.zHP, kind));
  return true;
}

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
function updateZombie(z, dt) {
  if (z.dead) {
    z.deadT += dt;
    const t = Math.min(1, z.deadT / 0.5), e = t * t * (3 - 2 * t);
    if (z.deadT < 0.12) { z.upper.rotation.x = z.lean - z.fallDir * 0.4 * (z.deadT / 0.12); } // the hit snaps them
    z.root.rotation.x = z.fallDir * e * Math.PI / 2 * 0.95;
    z.root.position.y = Math.sin(t * Math.PI) * 0.15;
    z.legL.rotation.x = -z.fallDir * e * 0.5; z.legR.rotation.x = z.fallDir * e * 0.2;
    z.armL.rotation.set(-0.4 - e * 1.4 * z.fallDir, 0, -e * 1.1); z.armR.rotation.set(-0.4 - e * 0.9 * z.fallDir, 0, e * 1.3);
    z.head.rotation.x = z.fallDir * e * 0.4;
    if (z.deadT > 2.5) z.root.position.y = -(z.deadT - 2.5) * 0.6;
    if (z.deadT > 4) { scene.remove(z.root); z.removed = true; }
    return;
  }
  // caught in the Vortex Siphon: helpless and flailing
  if (z.suckT > 0) {
    z.suckT -= dt; z.attackT = 0;
    const t = state.time * 14 + z.phase;
    z.armL.rotation.set(-2.6 + Math.sin(t) * 0.6, 0, -0.4); z.armR.rotation.set(-2.6 - Math.sin(t * 1.1) * 0.6, 0, 0.4);
    z.legL.rotation.x = Math.sin(t * 0.8) * 0.7; z.legR.rotation.x = -Math.sin(t * 0.9) * 0.7;
    z.upper.rotation.x = -0.3; z.root.rotation.z = Math.sin(t * 0.5) * 0.3;
    return;
  }
  if (z.root.position.y > 0 && z.state === 'chase') { z.root.position.y = Math.max(0, z.root.position.y - dt * 3); z.root.rotation.z *= 0.9; }
  const P = player.pos, zp = z.root.position;
  const dx = P.x - zp.x, dz = P.z - zp.z, dist = Math.hypot(dx, dz);
  let moveX = 0, moveZ = 0, speed = z.speed, faceX = dx, faceZ = dz, moving = false;

  z.groanT -= dt;
  if (z.groanT <= 0) { z.groanT = 2 + rnd() * 5; if (dist < 30) { if (z.kind === 'brute') SFX.roar(_v.copy(zp).setY(2.2), 0.6); else SFX.groan(_v.copy(zp).setY(1.6), z.kind !== 'walker'); } }
  z.atkCool -= dt;
  if (z.flinch > 0) { z.flinch -= dt; speed *= 0.35; }
  z.upper.rotation.x = z.lean - Math.max(0, z.flinch) * 2.4;
  z.head.rotation.x = -Math.max(0, z.flinch) * 2.5;

  if (z.state === 'approach') {
    _v.subVectors(z.win.front, zp); _v.y = 0; const d = _v.length();
    if (d < 0.25) { z.state = 'tear'; z.t = 0.6; }
    else { moveX = _v.x / d; moveZ = _v.z / d; moving = true; faceX = moveX; faceZ = moveZ; }
  } else if (z.state === 'tear') {
    const w = z.win; zp.lerp(_v.copy(w.front), Math.min(1, dt * 5));
    faceX = w.center.x - zp.x; faceZ = w.center.z - zp.z;
    if (w.boards > 0) {
      z.t -= dt;
      z.armL.rotation.x = -1.2 + Math.sin(state.time * 9) * 0.5; z.armR.rotation.x = -1.2 - Math.sin(state.time * 9) * 0.5;
      if (z.t <= 0) {
        z.t = z.kind === 'walker' ? 1.4 : 0.85;
        if (z.kind === 'brute') { w.boards = 0; state.shake = Math.max(state.shake, 0.15); } else w.boards--;
        setBoards(w); SFX.tear(w.center);
        particles.emit(_v.copy(w.center).setY(1.6), 14, 0x6b4a2a, 3, 0.8, 9, 1);
      }
    } else if (w.climbing <= 0 || z.t < -0.7) { z.state = 'climb'; z.t = 0; w.climbing++; z.climbFrom = zp.clone(); }
    else z.t -= dt;
  } else if (z.state === 'climb') {
    const dur = z.kind === 'walker' ? 1.2 : 0.65;
    z.t += dt / dur; const t = Math.min(1, z.t);
    zp.lerpVectors(z.climbFrom, z.win.inside, t);
    zp.y = Math.sin(t * Math.PI) * 0.95;
    faceX = z.win.inside.x - z.climbFrom.x; faceZ = z.win.inside.z - z.climbFrom.z;
    if (t >= 1) { z.state = 'chase'; zp.y = 0; z.win.climbing = Math.max(0, z.win.climbing - 1); }
  } else if (z.state === 'chase') {
    if (z.kind === 'wanderer') {
      z.chargeCool -= dt;
      if (z.leapT > 0) {
        z.leapT -= dt; const t = Math.min(1, 1 - z.leapT / z.leapDur);
        zp.lerpVectors(z.leapFrom, z.leapTo, t); zp.y = Math.sin(t * Math.PI) * 2.0;
        z.armL.rotation.x = z.armR.rotation.x = -2.4; z.legL.rotation.x = 0.9; z.legR.rotation.x = -0.4; z.upper.rotation.x = 0.5;
        z.root.rotation.y = z.yaw;
        if (z.leapT <= 0) wandererLand(z);
        return;
      }
      if (z.chargeCool <= 0 && z.los && dist > 4 && dist < 12 && !player.downed) {
        z.leapFrom = zp.clone(); z.leapTo = _v.set(-dx, 0, -dz).normalize().multiplyScalar(1.1).add(P).clone(); z.leapTo.y = 0;
        z.leapT = z.leapDur = 0.8; z.chargeCool = 4 + rnd() * 2.5;
        z.yaw = Math.atan2(dx, dz); SFX.roar(_v.copy(zp).setY(2), 0.5);
        return;
      }
    }
    if (z.kind === 'brute') {
      z.chargeCool -= dt;
      if (z.chargeT > 0) {
        z.chargeT -= dt; speed = 7.5;
        if (dist < 1.6) { z.chargeT = 0; bruteSlam(z, 0.7); }
      } else if (z.chargeCool <= 0 && z.los && dist > 5 && dist < 16) {
        z.chargeT = 1.6; z.chargeCool = 6 + rnd() * 3; SFX.roar(_v.copy(zp).setY(2.2), 1); announce('IT CHARGES!', '#ff5030');
      }
      if (z.slamT > 0) { z.slamT -= dt; speed = 0; if (z.slamT <= 0) bruteSlamHit(z); }
      else if (dist < 2.1 && z.atkCool <= 0 && !player.downed) bruteSlam(z, 0.75);
    } else
    if (dist < 1.25 && !player.downed) {
      if (z.atkCool <= 0 && z.attackT <= 0) { z.attackT = 0.45; z.atkCool = 1.15; SFX.swipe(_v.copy(zp).setY(1.4)); }
      speed *= 0.25;
    }
    let tx = P.x, tz = P.z;
    z.losT -= dt;
    if (z.losT <= 0) { z.losT = 0.2 + rnd() * 0.1; z.los = dist < 22 && losClear(zp.x, zp.z, P.x, P.z); }
    if (!(dist < CELL * 1.1 || z.los)) {
      const cx = toC(zp.x), cz = toC(zp.z), here = flow[cx + cz * W];
      let best = here >= 0 ? here : 1e9, bx = -1, bz = -1;
      for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = cx + ox, nz = cz + oz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
        const f = flow[nx + nz * W];
        if (f < 0) continue;
        if (ox && oz && (solidFor(grid[cz][nx], 'z') || solidFor(grid[nz][cx], 'z'))) continue;
        if (f < best) { best = f; bx = nx; bz = nz; }
      }
      if (bx >= 0) { tx = toW(bx); tz = toW(bz); }
    }
    _v.set(tx - zp.x, 0, tz - zp.z); const l = _v.length();
    if (l > 0.05) { moveX = _v.x / l; moveZ = _v.z / l; moving = true; faceX = moveX; faceZ = moveZ; }
    if (dist < 2.5) { faceX = dx; faceZ = dz; }
  }

  // attack (also through the window while tearing)
  if (z.state === 'tear' && dist < 1.9 && z.atkCool <= 0 && z.attackT <= 0 && !player.downed) { z.attackT = 0.45; z.atkCool = 1.3; SFX.swipe(_v.copy(zp).setY(1.4)); }
  if (z.attackT > 0) {
    z.attackT -= dt;
    z.armL.rotation.x = z.armR.rotation.x = -1.6 + (0.45 - z.attackT) * 3;
    if (z.attackT <= 0 && dist < 1.8) hurtPlayer(state.round > 15 ? 55 : 45);
  }

  if (moving) {
    zp.x += moveX * speed * dt; zp.z += moveZ * speed * dt;
    if (z.state === 'chase') collide(zp, 0.33, 'z');
  }
  // face direction
  const targetYaw = Math.atan2(faceX, faceZ);
  let dy = targetYaw - z.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
  z.yaw += dy * Math.min(1, dt * 8); z.root.rotation.y = z.yaw;
  // animation
  if (moving) {
    const ph0 = z.phase; z.phase += dt * speed * 3.2;
    if (Math.floor(ph0 / Math.PI) !== Math.floor(z.phase / Math.PI)) SFX.zstep(zp, z.kind);
    const a = z.kind === 'walker' ? 0.5 : 0.85;
    z.legL.rotation.x = Math.sin(z.phase) * a; z.legR.rotation.x = -Math.sin(z.phase) * a;
    if (z.attackT <= 0 && z.state !== 'tear') {
      if (z.kind === 'walker') { z.armL.rotation.x = -1.35 + Math.sin(z.phase * 0.5) * 0.1; z.armR.rotation.x = -1.45 - Math.sin(z.phase * 0.5) * 0.1; }
      else { z.armL.rotation.x = -Math.sin(z.phase) * 0.9 - 0.3; z.armR.rotation.x = Math.sin(z.phase) * 0.9 - 0.3; }
    }
    z.upper.rotation.z = Math.sin(z.phase * 0.5) * 0.08;
  }
  if (z.kind === 'brute') {
    if (z.slamT > 0) { const k = 1 - z.slamT / z.slamDur; const up = k < 0.75 ? k / 0.75 : 1 - (k - 0.75) / 0.25 * 1.4; z.armL.rotation.x = z.armR.rotation.x = -3.0 * up; z.upper.rotation.x = z.lean - up * 0.35 + (k > 0.75 ? 0.5 : 0); }
    else if (z.chargeT > 0) { z.upper.rotation.x = 0.8; z.armL.rotation.x = z.armR.rotation.x = 0.6; }
  }
  // stuck detection while chasing
  if (z.state === 'chase') {
    z.stuckT += dt;
    if (z.stuckT > 5) {
      if (z.boss && z.lastPos.distanceTo(zp) < 1.0 && dist > 6) {
        const w = windows.filter(w => activeZones.has(w.zone)).sort((a, b) => a.inside.distanceTo(P) - b.inside.distanceTo(P))[0];
        if (w) zp.copy(w.inside);
      } else
      if (z.lastPos.distanceTo(zp) < 1.0 && dist > 6) { // respawn at a window
        hitMeshes = hitMeshes.filter(m => m.userData.z !== z); scene.remove(z.root); z.removed = true; z.dead = true; z.respawn = true;
        state.spawned--; return;
      }
      z.stuckT = 0; z.lastPos.copy(zp);
    }
  }
}

function separateZombies() {
  for (let i = 0; i < zombies.length; i++) {
    const a = zombies[i]; if (a.dead || a.state === 'climb') continue;
    for (let j = i + 1; j < zombies.length; j++) {
      const b = zombies[j]; if (b.dead || b.state === 'climb') continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d2 = dx * dx + dz * dz;
      if (d2 < 0.49 && d2 > 1e-6) {
        const d = Math.sqrt(d2), push = (0.7 - d) * 0.5;
        const nx = dx / d * push, nz = dz / d * push;
        if (a.state !== 'tear') { a.pos.x -= nx; a.pos.z -= nz; }
        if (b.state !== 'tear') { b.pos.x += nx; b.pos.z += nz; }
      }
    }
  }
  // push zombies off the players
  for (const c of ctxs) for (const z of zombies) {
    const player = c.player; if (player.out) continue;
    if (z.dead || z.state !== 'chase') continue;
    const dx = z.pos.x - player.pos.x, dz = z.pos.z - player.pos.z, d = Math.hypot(dx, dz);
    const rr = z.kind === 'brute' ? 1.15 : z.boss ? 0.9 : 0.75;
    if (d < rr && d > 1e-4) { z.pos.x = player.pos.x + dx / d * rr; z.pos.z = player.pos.z + dz / d * rr; collide(z.pos, 0.33, 'z'); }
  }
}

// ---------------------------------------------------------------------------
// The Brute: a boss every fourth round
// ---------------------------------------------------------------------------
function bruteSlam(z, dur) { z.slamT = z.slamDur = dur; z.atkCool = 2.2; }
function bruteSlamHit(z) {
  const at = z.pos.clone(); at.x += Math.sin(z.yaw) * 1.2; at.z += Math.cos(z.yaw) * 1.2; at.y = 0.1; slamFx(at, true);
  const d = Math.hypot(player.pos.x - at.x, player.pos.z - at.z);
  if (d < 2.8 && !player.downed) {
    hurtPlayer(state.round > 15 ? 85 : 70);
    _v2.set(player.pos.x - z.pos.x, 0, player.pos.z - z.pos.z).normalize();
    if (ctx.remote) net.to(ctx, { t: 'knock', x: r2(_v2.x * 14), z: r2(_v2.z * 14) });
    else { player.vel.addScaledVector(_v2, 14); player.viewPitch += 0.12; }
  }
}

// The Wanderer: a mini boss in an olive coat, white shirt and blue hose, with a big mop of dark curls
let _wmats = null;
function wandererMats() {
  return _wmats || (_wmats = {
    skin: lit({ color: 0x9a6c48, roughness: 0.62, vertexColors: true }), hair: lit({ color: 0x2c211a, roughness: 0.7, vertexColors: true }),
    jacket: lit({ ...ART.jacketSurface(HIGH), vertexColors: true }), sleeve: cloth('#5c6242', 0.5), jeans: cloth('#4a6184', 0.4),
    patch: [0x2a2a2a, 0x8a2a20, 0x3c4a6a].map(c => lit({ color: c })),
    eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(0xc4dc9c).multiplyScalar(0.62), vertexColors: true }),
  });
}
function dressWanderer(z) {
  const M = wandererMats();
  z.torso.geometry = ZG.jacket; z.armL.material = z.armR.material = [M.sleeve, M.skin];
  const hair = new THREE.Mesh(ZG.wandererHair, M.hair); z.head.add(hair); hair.userData.isHead = true; z.parts.push(hair);
  [[-0.14, 0.08, 0], [-0.23, 0.07, 1], [-0.32, 0.08, 2]].forEach(([y, h, k]) => addBox(z.armR, 0.012, h, 0.075, M.patch[k], 0.07, y, 0)); // sleeve patches
  z.head.children.forEach(c => { if (c.material === ZMAT.eye) c.material = M.eye; });
}
const BOSSES = {
  brute:    { name: 'THE BRUTE',    hp: 14, bonus: 1500, drop: 'ammo', intro: 'A BRUTE APPROACHES' },
  wanderer: { name: 'THE WANDERER', hp: 7,  bonus: 800,  drop: null,   intro: 'THE WANDERER HAS ARRIVED' },
};
// the ground shakes; `near` is how far the closest player on this screen is
function slamFx(at, big) {
  SFX.slam(at); particles.emit(at, big ? 60 : 40, 0x6a5a48, big ? 6 : 5, big ? 0.8 : 0.7, 9, big ? 1.4 : 1.2); if (big) particles.emit(at, 30, 0x333333, 3, 1.2, 1, 1.4);
  const P = ctxs[0].player.pos, d = Math.hypot(P.x - at.x, P.z - at.z);
  state.shake = Math.max(state.shake, big ? Math.max(0.1, 0.6 - d * 0.06) : Math.max(0.08, 0.4 - d * 0.05)); rumble(big ? 1 : 0.7, big ? 0.9 : 0.6, big ? 400 : 250);
  if (net.host) net.all({ t: 'slam', x: r2(at.x), z: r2(at.z), big: big ? 1 : 0 });
}
function wandererLand(z) {
  z.pos.y = 0; collide(z.pos, 0.33, 'z'); slamFx(z.pos.clone().setY(0.1), false);
  const d = Math.hypot(player.pos.x - z.pos.x, player.pos.z - z.pos.z);
  if (d < 2.2 && !player.downed) hurtPlayer(state.round > 15 ? 60 : 50);
  z.atkCool = 0.6;
}
function spawnBoss(kind = 'brute') {
  const wins = windows.filter(w => activeZones.has(w.zone));
  if (!wins.length) return;
  const win = wins.sort((a, b) => b.center.distanceTo(player.pos) - a.center.distanceTo(player.pos))[Math.min(1, wins.length - 1)];
  state.bosses++;
  const hp = Math.round(state.zHP * BOSSES[kind].hp * (1 + (state.bosses - 1) * 0.3));
  const z = new Zombie(win, hp, kind); zombies.push(z);
  bossIntro(kind, win.center.clone().setY(2)); if (net.host) net.all({ t: 'boss', k: kind, x: r2(win.center.x), z: r2(win.center.z) });
}
function bossIntro(kind, at) { announce(BOSSES[kind].intro, '#ff3a2a'); SFX.roar(at, 1.3); rumble(0.6, 0.8, 600); state.shake = Math.max(state.shake, 0.25); }
function updateBossBar(dt) {
  const b = zombies.find(z => z.boss && !z.dead);
  const show = b ? 'block' : 'none';
  setStyle($('boss'), 'display', show);
  if (b) {
    setHTML('bossname', BOSSES[b.kind].name);
    setStyle($('bossfill'), 'width', (Math.max(0, b.hp / b.maxHp) * 100).toFixed(1) + '%');
    state.bossHitT = Math.max(0, (state.bossHitT || 0) - dt);
    setStyle($('bossfill'), 'background', state.bossHitT > 0 ? '#fff' : '');
  }
}

function hurtZombie(z, dmg, info) {
  if (z.dead) return false;
  if (net.guest) { // the host decides what it did
    net.hits.push([z.id, r2(dmg), flagged(info)]); if (info.from) net.hitFrom = info.from.toArray().map(r2);
    if (!z.boss) z.flinch = Math.min(0.22, 0.12 + dmg / 1500); return false;
  }
  if (state.instaT > 0 && !z.boss) dmg = z.hp + 1;
  z.hp -= dmg;
  if (z.hp <= 0) { killZombie(z, info); return true; }
  z.flinch = z.boss ? (dmg > 800 ? 0.08 : z.flinch) : Math.min(0.22, 0.12 + dmg / 1500);
  if (z.boss) state.bossHitT = 0.15;
  if (!info.noPoints) addPoints(10);
  return false;
}
function killZombie(z, info) {
  if (net.host) { if (!z.id) z.id = zId.next++; net.all({ t: 'k', id: z.id, i: flagged(info), by: info.noPoints ? -1 : ctx.idx, from: info.from && info.from.toArray().map(r2) }); }
  z.dead = true; z.deadT = 0; z.fallDir = rnd() < 0.5 ? -1 : 1;
  hitMeshes = hitMeshes.filter(m => m.userData.z !== z);
  if (z.state === 'climb') z.win.climbing = Math.max(0, z.win.climbing - 1);
  z.root.position.y = Math.max(0, z.root.position.y);
  state.kills++;
  if (info.head) { state.heads++; particles.emit(_v.copy(z.pos).setY(2.0), 40, 0x8a0c0c, 4, 1, 9, 1); }
  // gore: explosions tear limbs off, headshots can send the head flying
  const fling = (part, power) => {
    part.updateWorldMatrix(true, false);
    const m = new THREE.Mesh(part.geometry, part.material);
    part.matrixWorld.decompose(m.position, m.quaternion, m.scale);
    for (const c of part.children) m.add(c.clone());
    part.visible = false;
    const stump = new THREE.Mesh(ZG.stump, ZMAT.gore); stump.position.copy(part.position); part.parent.add(stump);
    const away = _v2.copy(m.position).sub(info.from || camera.position).setY(0).normalize();
    addDebris(m, new THREE.Vector3(away.x * power + (rnd() - 0.5) * 2, 3 + rnd() * 4, away.z * power + (rnd() - 0.5) * 2),
      new THREE.Vector3(rnd() * 12 - 6, rnd() * 12 - 6, rnd() * 12 - 6));
    particles.emit(m.position, 18, 0x8a0c0c, 4, 0.8, 9, 1);
  };
  if (info.explosive) { if (rnd() < 0.7) fling(z.armL, 6); if (rnd() < 0.7) fling(z.armR, 6); if (rnd() < 0.4) fling(z.head, 5); }
  else if (info.head) { if (rnd() < 0.45) fling(z.head, 3.5); else z.head.visible = false; }
  if (!info.vortex) setTimeout(() => decals.add(z.pos, info.explosive ? 2 : 1.4), 450);
  // Ascended weapons: some kills burst into flame
  if (info.blast && !info.explosive && !net.guest && rnd() < 0.3) { const c = z.chest(new THREE.Vector3()), owner = ctx; setTimeout(() => withCtx(owner, () => explode(c, 3, state.zHP * 0.7, { color: 0xff7a1a, quiet: true })), 40); }
  if (!info.vortex && !info.explosive && rnd() < 0.35) SFX.death(z.chest(_v2));
  if (!info.noPoints && !net.guest) addPoints(info.melee ? 130 : info.head ? 100 : 60);
  if (z.boss) {
    const B = BOSSES[z.kind];
    if (!net.guest) addPoints(B.bonus, true); state.shake = Math.max(state.shake, 0.4); rumble(1, 1, 500);
    announce(B.name + ' HAS FALLEN', '#ffd36b'); SFX.roar(z.chest(_v2), 1.2);
    if (net.guest) return;
    const p = z.state === 'chase' ? z.pos.clone() : z.win.inside.clone();
    spawnPowerup(p, B.drop);
    return;
  }
  if (net.guest) return;
  // power-up drop
  if (state.drops < 4 && rnd() < 0.035) {
    let p = z.pos.clone();
    if (z.state !== 'chase') p = z.win.inside.clone();
    spawnPowerup(p); state.drops++;
  }
}

// ---------------------------------------------------------------------------
// Power-ups
// ---------------------------------------------------------------------------
const POWERUPS = {
  ammo:   { name: 'MAX AMMO',     color: '#5bff6a' },
  insta:  { name: 'INSTA-KILL',   color: '#ff4040' },
  double: { name: 'DOUBLE POINTS', color: '#ffd84a' },
  nuke:   { name: 'KABOOM',       color: '#ff9a2a' },
};
const powerupTex = {};
for (const [k, p] of Object.entries(POWERUPS)) {
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, p.color); gr.addColorStop(0.35, p.color + '88'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#111'; g.strokeStyle = '#111'; g.lineWidth = 6;
  if (k === 'ammo') { for (const x of [42, 64, 86]) { g.fillRect(x - 7, 50, 14, 40); g.beginPath(); g.arc(x, 50, 7, Math.PI, 0); g.fill(); } }
  if (k === 'insta') { g.beginPath(); g.arc(64, 58, 26, 0, Math.PI * 2); g.fill(); g.fillRect(50, 70, 28, 22); g.fillStyle = p.color; g.beginPath(); g.arc(54, 56, 7, 0, 7); g.arc(74, 56, 7, 0, 7); g.fill(); }
  if (k === 'double') { g.font = 'bold 54px Georgia, serif'; g.textAlign = 'center'; g.fillText('x2', 64, 82); }
  if (k === 'nuke') { g.beginPath(); g.arc(60, 70, 24, 0, Math.PI * 2); g.fill(); g.beginPath(); g.moveTo(76, 50); g.quadraticCurveTo(90, 30, 98, 38); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; powerupTex[k] = t;
}
const powerups = [];
const glowTex = (() => {
  const c = makeCanvas(64, 64), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const puRingGeo = new THREE.RingGeometry(0.45, 0.7, 40).rotateX(-Math.PI / 2);
for (const m of Object.values(MAT)) m.userData.shared = true;
function powerupModel(type) {
  const g = new THREE.Group(), spin = new THREE.Group(); g.add(spin);
  const col = new THREE.Color(POWERUPS[type].color);
  const glow = new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.7) });
  const dark = lit({ color: 0x141414, emissive: col.clone().multiplyScalar(0.3) });
  const black = new THREE.MeshBasicMaterial({ color: 0x050505 });
  if (type === 'ammo') {
    addBox(spin, 0.5, 0.28, 0.32, dark, 0, -0.05, 0);
    addBox(spin, 0.53, 0.05, 0.35, glow, 0, 0.09, 0); addBox(spin, 0.53, 0.05, 0.35, glow, 0, -0.18, 0);
    const bg = cyl(0.035, 0.035, 0.2, 8), tipG = shared('bulletTip', () => new THREE.ConeGeometry(0.035, 0.07, 8));
    for (const x of [-0.12, 0, 0.12]) {
      const b = new THREE.Mesh(bg, glow); b.position.set(x, 0.2, 0); spin.add(b);
      const t = new THREE.Mesh(tipG, glow); t.position.set(x, 0.33, 0); spin.add(t);
    }
  } else if (type === 'insta') {
    const sk = new THREE.Mesh(sphere(0.24, 16, 12), glow); sk.scale.set(1, 1.05, 1.1); spin.add(sk);
    addBox(spin, 0.26, 0.13, 0.22, glow, 0, -0.2, 0.04);
    for (const x of [-0.09, 0.09]) addBox(spin, 0.09, 0.08, 0.05, black, x, 0.0, 0.245);
    addBox(spin, 0.04, 0.06, 0.04, black, 0, -0.08, 0.26);
    for (const x of [-0.08, -0.027, 0.027, 0.08]) addBox(spin, 0.012, 0.07, 0.02, black, x, -0.2, 0.15);
  } else if (type === 'double') {
    const face = new THREE.MeshBasicMaterial({ map: powerupTex.double, color: 0xffffff });
    const coin = new THREE.Mesh(cyl(0.3, 0.3, 0.06, 32), [glow, face, face]);
    coin.rotation.x = Math.PI / 2; spin.add(coin);
  } else {
    const bomb = new THREE.Mesh(sphere(0.25, 16, 12), dark); spin.add(bomb);
    const band = new THREE.Mesh(torus(0.25, 0.025, 6, 24), glow); band.rotation.x = Math.PI / 2; spin.add(band);
    const fuse = new THREE.Mesh(cyl(0.05, 0.05, 0.12, 8), glow); fuse.position.y = 0.28; spin.add(fuse);
    const spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffe080, blending: THREE.AdditiveBlending, depthWrite: false }));
    spark.position.y = 0.38; spark.scale.setScalar(0.3); spin.add(spark); g.userData.spark = spark;
  }
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.75 }));
  halo.scale.setScalar(1.7); g.add(halo);
  const ring = new THREE.Mesh(puRingGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.position.y = -0.97; g.add(ring);
  g.userData.spin = spin; g.userData.halo = halo; g.userData.ring = ring; g.userData.col = col;
  return g;
}
function spawnPowerup(pos, type) {
  type = type || pick(Object.keys(POWERUPS));
  const m = powerupModel(type);
  m.position.copy(pos).setY(1.0); scene.add(m);
  powerups.push({ type, sprite: m, t: 26 });
  particles.emit(m.position, 30, POWERUPS[type].color, 3, 0.8, -1, 1);
  SFX.powerupSpawn(m.position);
}
function powerupFx(type, at) {
  const P = POWERUPS[type];
  particles.emit(at, 70, P.color, 6, 0.9, 2, 1);
  for (const c of ctxs) withCtx(c, () => flashScreen(type === 'nuke' ? 0.9 : 0.35, type === 'nuke' ? '#fff' : P.color)); rumble(0.3, 0.6, 180);
  announce(P.name, P.color); say(P.name.replace('-', ' ').toLowerCase()); SFX.pickup();
  if (type === 'ammo') for (const c of ctxs) if (!c.remote) { for (const s of c.player.weapons) s.reserve = wDef(s).reserve; c.player.grenades = 4; }
}
function collectPowerup(pu) {
  powerupFx(pu.type, pu.sprite.position);
  if (net.host) net.all({ t: 'pu', k: pu.type, x: r2(pu.sprite.position.x), z: r2(pu.sprite.position.z) });
  if (pu.type === 'insta') state.instaT = 30;
  else if (pu.type === 'double') state.doubleT = 30;
  else if (pu.type === 'nuke') {
    for (const z of zombies) if (!z.dead) { if (z.boss) hurtZombie(z, z.maxHp * 0.25, { noPoints: true }); else killZombie(z, { noPoints: true }); }
    for (const c of ctxs) withCtx(c, () => addPoints(400, true));
  }
}

// ---------------------------------------------------------------------------
// Grenades & projectiles
// ---------------------------------------------------------------------------
const grenades = [], bolts = [];
const nadeGeo = new THREE.SphereGeometry(0.09, 8, 6), nadeMat = lit({ color: 0x3a4a2a });
const boltGeo = new THREE.SphereGeometry(0.12, 8, 6);
function throwGrenade() {
  if (player.grenades <= 0 || player.nadeT > 0 || player.downed || player.drink) return;
  player.grenades--; player.nadeT = 0.8;
  const m = new THREE.Mesh(nadeGeo, nadeMat);
  camera.getWorldDirection(_v);
  m.position.copy(camera.position).addScaledVector(_v, 0.5);
  scene.add(m);
  grenades.push({ m, vel: _v.clone().multiplyScalar(15).add(new THREE.Vector3(0, 4, 0)), fuse: 2.3, owner: ctx });
  SFX.knife();
}
function explosionFx(pos, opts) {
  if (opts.quiet) SFX.burst(pos); else SFX.boom(pos);
  boomLight.position.copy(pos).setY(Math.max(pos.y, 0.8)); boomLight.intensity = opts.quiet ? 14 : 30; boomLight.color.set(opts.color || 0xff8a30);
  particles.emit(pos, 70, opts.color || 0xff9a40, 9, 0.7, 4, 1);
  particles.emit(pos, 40, 0x333333, 4, 1.4, 1, 1);
  const dp = pos.distanceTo(ctx.remote ? ctxs[0].camera.position : camera.position);
  state.shake = Math.max(state.shake, Math.max(0, (opts.quiet ? 0.2 : 0.6) - dp * 0.04));
  if (dp < 16) rumble(1 - dp / 16, 1 - dp / 20, 350);
  return dp;
}
function explode(pos, radius, dmg, opts = {}) {
  const dp = explosionFx(pos, opts);
  if (net.on) { const m = { t: 'x', p: pos.toArray().map(r2), c: opts.color || 0, q: opts.quiet ? 1 : 0 }; if (net.host) net.all(m); else net.up(m); }
  for (const z of zombies) {
    if (z.dead) continue;
    const d = z.chest(_v2).distanceTo(pos);
    if (d < radius) {
      const killed = hurtZombie(z, dmg * (1 - (d / radius) * 0.5), { explosive: true, from: pos });
      if (killed) particles.emit(_v2, 20, 0x8a0c0c, 5, 0.9, 9, 1);
    }
  }
  if (opts.self && dp < opts.self) hurtPlayer(opts.selfDmg * (1 - dp / opts.self));
}
function updateProjectiles(dt) {
  if (flung.length) updateFlung(dt);
  for (let i = grenades.length - 1; i >= 0; i--) {
    const g = grenades[i];
    g.vel.y -= 18 * dt;
    const nx = g.m.position.x + g.vel.x * dt, nz = g.m.position.z + g.vel.z * dt;
    if (solidFor(cellAt(toC(nx), toC(g.m.position.z)), 'p')) g.vel.x *= -0.5; else g.m.position.x = nx;
    if (solidFor(cellAt(toC(g.m.position.x), toC(nz)), 'p')) g.vel.z *= -0.5; else g.m.position.z = nz;
    g.m.position.y += g.vel.y * dt;
    if (g.m.position.y < 0.09) { g.m.position.y = 0.09; g.vel.y *= -0.4; g.vel.x *= 0.6; g.vel.z *= 0.6; }
    if (g.m.position.y > WALL_H - 0.1) { g.m.position.y = WALL_H - 0.1; g.vel.y *= -0.3; }
    g.fuse -= dt;
    if (g.fuse <= 0) {
      scene.remove(g.m); grenades.splice(i, 1);
      withCtx(g.owner, () => explode(g.m.position.clone(), 6, 500 + 90 * state.round, { self: 3.5, selfDmg: 45 }));
    }
  }
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i];
    const prev = b.m.position.clone();
    b.m.position.addScaledVector(b.vel, dt); b.life -= dt;
    let hit = b.life <= 0 || b.m.position.y < 0.05 || b.m.position.y > WALL_H || solidFor(cellAt(toC(b.m.position.x), toC(b.m.position.z)), 'b');
    if (!hit) for (const z of zombies) {
      if (z.dead) continue;
      const c = z.chest(_v2); if (Math.abs(b.m.position.y - 1.2) < 1 && Math.hypot(c.x - b.m.position.x, c.z - b.m.position.z) < 0.5) { hit = true; break; }
    }
    particles.emit(b.m.position, 2, b.color, 0.5, 0.25, 0, 0.5);
    if (hit) {
      scene.remove(b.m); bolts.splice(i, 1);
      const at = b.life <= 0 ? b.m.position : prev;
      withCtx(b.owner, () => explode(at, b.splash, b.dmg, { color: b.color, self: 1.8, selfDmg: 20 }));
    }
  }
}

// ---------------------------------------------------------------------------
// Viewmodel
// ---------------------------------------------------------------------------
// each player owns a viewmodel rig; the variables below point at the rig of the player being processed
let rigGroup, vmRoot, vmGun, armR, armL, vmKnife, vmBottle, bottleMat, bottleLabel, bottleArm, shells, vmFlash;
const VM_SCALE = 0.62;
const SLEEVE = lit({ ...ART.cloth('#7c6444', 0, HIGH) }), GLOVE = lit({ ...ART.cloth('#94734c', 0, HIGH), roughness: 0.6 }), CUFF = lit({ ...ART.cloth('#33251a', 0, HIGH) });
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
// Hand shapes. Each is modelled around the thing it holds, which sits at the origin:
//  grip: wraps an upright handle, trigger finger straight   wrap: the same with all fingers closed (magazines, bottles, foregrips)
//  cradle: palm under a barrel, fingers up the far side     claw: palm on top, pulling a slide or a cover
//  pinch: a shell between thumb and fingers                  fist: a handle that points forwards
const HANDS = {
  grip(b, s) {
    b(0.024, 0.088, 0.078, s * 0.044, -0.002, 0.008); b(0.074, 0.074, 0.024, s * 0.01, -0.006, 0.05);
    for (let i = 1; i < 4; i++) { const y = 0.03 - i * 0.022; b(0.022, 0.02, 0.046, s * 0.043, y, -0.04); b(0.078, 0.02, 0.022, s * 0.004, y, -0.062); b(0.02, 0.019, 0.04, -s * 0.038, y, -0.04); }
    b(0.018, 0.018, 0.092, s * 0.038, 0.038, -0.064); b(0.02, 0.024, 0.075, -s * 0.038, 0.04, -0.006, 0.12);
  },
  wrap(b, s) {
    b(0.024, 0.088, 0.074, s * 0.044, 0, 0.006); b(0.07, 0.074, 0.022, s * 0.012, -0.004, 0.048);
    for (let i = 0; i < 4; i++) { const y = 0.034 - i * 0.022; b(0.022, 0.02, 0.046, s * 0.043, y, -0.04); b(0.078, 0.02, 0.022, s * 0.004, y, -0.06); b(0.02, 0.019, 0.034, -s * 0.038, y, -0.042); }
    b(0.021, 0.024, 0.07, -s * 0.038, 0.03, 0.006, 0.1);
  },
  cradle(b, s) {
    b(0.084, 0.024, 0.09, 0, -0.05, 0); b(0.07, 0.03, 0.03, s * 0.008, -0.046, 0.05);
    for (let i = 0; i < 4; i++) { const z = 0.034 - i * 0.023; b(0.022, 0.05, 0.02, -s * 0.05, -0.03, z); b(0.02, 0.034, 0.019, -s * 0.047, 0.008, z - 0.002, 0, s * 0.18); }
    b(0.022, 0.05, 0.026, s * 0.05, -0.026, 0.006); b(0.02, 0.036, 0.024, s * 0.049, 0.006, -0.012, -0.3);
  },
  claw(b, s) {
    b(0.08, 0.024, 0.086, 0, 0.05, 0.004); b(0.06, 0.03, 0.03, s * 0.01, 0.05, 0.052);
    for (let i = 0; i < 4; i++) { const z = 0.034 - i * 0.023; b(0.021, 0.048, 0.02, -s * 0.048, 0.03, z); b(0.019, 0.03, 0.019, -s * 0.044, -0.004, z); }
    b(0.021, 0.05, 0.024, s * 0.048, 0.026, 0.012);
  },
  pinch(b, s) {
    b(0.07, 0.03, 0.08, 0, -0.05, 0.05, 0.25);
    for (let i = 0; i < 4; i++) { const x = -s * (0.03 - i * 0.02); b(0.019, 0.022, 0.056, x, -0.032 - i * 0.004, -0.006, -0.35); b(0.018, 0.019, 0.034, x, -0.02 - i * 0.01, -0.042 + i * 0.007, 0.35); }
    b(0.022, 0.022, 0.066, s * 0.034, -0.02, 0.012, -0.5);
  },
  fist(b, s) {
    b(0.066, 0.075, 0.09, 0, -0.004, 0.012);
    for (let i = 0; i < 4; i++) { const y = 0.026 - i * 0.021; b(0.03, 0.019, 0.05, s * 0.024, y, -0.045); b(0.05, 0.019, 0.022, -s * 0.004, y, -0.066); }
    b(0.022, 0.024, 0.066, -s * 0.04, 0.026, -0.02, 0, 0, s * 0.25);
  },
};
// where the wrist leaves each hand shape and how the forearm hangs from it: [x, y, z, pitch, yaw]; x and yaw follow the arm's side
const WRIST = { grip: [0.02, -0.03, 0.045, 0.62, 0.34], wrap: [0.022, -0.02, 0.04, 0.6, 0.55], cradle: [0.012, -0.05, 0.03, 0.42, 0.42], claw: [0.045, 0.035, 0.01, 1.05, 1.0], pinch: [0, -0.06, 0.06, 0.55, 0.4], fist: [0, 0, 0, 0.5, 0.42] };
function handGeo(shape, side) {
  return shared(`hand:${shape}:${side}`, () => {
    const g = new THREE.Group(), list = [];
    HANDS[shape]((w, h, d, x, y, z, rx = 0, rz = 0, ry = 0) => { const m = addBox(g, w, h, d, null, x, y, z); m.rotation.set(rx, ry, rz); m.updateMatrix(); list.push(m.geometry.clone().applyMatrix4(m.matrix)); }, side);
    const out = THREE.mergeGeometries(list, false); list.forEach(x => x.dispose()); return out;
  });
}
// a gloved hand that can change shape, with a sleeved forearm running back towards the bottom of the screen
function makeArm(side, shape = 'fist') {
  const g = new THREE.Group(), hand = new THREE.Mesh(handGeo(shape, side), GLOVE); g.add(hand);
  const fore = new THREE.Group(); g.add(fore);
  const tubeAt = (rt, rb, h, mat, z) => { const m = new THREE.Mesh(cyl(rt, rb, h, 14), mat); m.rotation.x = Math.PI / 2; m.position.z = z; fore.add(m); };
  tubeAt(0.05, 0.042, 0.1, CUFF, 0.05); tubeAt(0.072, 0.054, 0.56, SLEEVE, 0.37);
  const strap = new THREE.Mesh(torus(0.049, 0.006, 5, 16), MAT.gunMetal2); strap.position.z = 0.06; fore.add(strap);
  Object.assign(g.userData, { fore, hand, side, shape: '' });
  g.scale.setScalar(0.55); setHand(g, shape);
  return g;
}
function setHand(arm, shape) {
  const u = arm.userData; if (u.shape === shape) return;
  u.shape = shape; u.hand.geometry = handGeo(shape, u.side);
  const [x, y, z, rx, ry] = WRIST[shape]; u.fore.position.set(u.side * x, y, z); u.fore.rotation.set(rx, u.side * ry, 0);
}
const labelTexCache = {};
function labelTex(id) {
  if (labelTexCache[id]) return labelTexCache[id];
  const p = PERKS[id], c = makeCanvas(256, 64), g = c.getContext('2d');
  g.fillStyle = '#f2ead8'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = p.color; g.fillRect(0, 8, 256, 48);
  g.fillStyle = '#fff'; g.font = 'bold 36px Georgia, serif'; g.textAlign = 'center';
  for (const x of [40, 168]) g.fillText(p.letter, x, 46);
  g.font = 'bold 15px "Trebuchet MS", sans-serif'; g.fillText(p.name.split(' ')[0].toUpperCase(), 104, 38);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; labelTexCache[id] = t; return t;
}
const flashTex = (() => {
  const c = makeCanvas(64, 64), g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,220,1)'); gr.addColorStop(0.3, 'rgba(255,190,80,0.9)'); gr.addColorStop(1, 'rgba(255,120,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  g.globalCompositeOperation = 'lighter'; g.strokeStyle = 'rgba(255,220,150,0.8)'; g.lineWidth = 3;
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; g.beginPath(); g.moveTo(32, 32); g.lineTo(32 + Math.cos(a) * 30, 32 + Math.sin(a) * 30); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
function buildRig() {
  const G = new THREE.Group(); vmScene.add(G);
  const vmRoot = new THREE.Group(); G.add(vmRoot);
  const vmGun = new THREE.Group(); vmRoot.add(vmGun);
const armR = makeArm(1, 'grip'), armL = makeArm(-1, 'cradle');
// knife in its own hand
const vmKnife = new THREE.Group(); G.add(vmKnife); vmKnife.visible = false;
{
  const arm = makeArm(1); vmKnife.add(arm);
  addBox(arm, 0.03, 0.045, 0.13, MAT.gunWood, -0.005, 0.0, -0.02);
  addBox(arm, 0.075, 0.022, 0.025, MAT.gunMetal2, -0.005, 0.0, -0.095);
  addBox(arm, 0.008, 0.048, 0.22, MAT.knife, -0.005, 0.004, -0.215);
  const tip = addBox(arm, 0.008, 0.034, 0.06, MAT.knife, -0.005, 0.014, -0.33); tip.rotation.x = 0.45;
}
// perk bottle
const vmBottle = new THREE.Group(); G.add(vmBottle); vmBottle.visible = false; vmBottle.scale.setScalar(0.5);
const bottleMat = lit({ color: 0x884422, emissive: 0x220000 });
const bottleLabel = lit({ color: 0xffffff, emissive: 0x333333 });
{
  const add = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.set(-0.045, y, 0); vmBottle.add(m); return m; };
  add(new THREE.CylinderGeometry(0.045, 0.045, 0.17, 16), bottleMat, 0.0);
  add(new THREE.CylinderGeometry(0.0465, 0.0465, 0.08, 16, 1, true), bottleLabel, -0.005);
  add(new THREE.CylinderGeometry(0.018, 0.045, 0.05, 16), bottleMat, 0.11);
  add(new THREE.CylinderGeometry(0.017, 0.017, 0.06, 12), bottleMat, 0.16);
  add(new THREE.CylinderGeometry(0.021, 0.021, 0.016, 12), MAT.knife, 0.195);
}
const bottleArm = makeArm(1, 'wrap'); G.add(bottleArm); bottleArm.visible = false; bottleArm.scale.setScalar(0.38);
// ejected shell casings
const shells = (() => {
  const geo = new THREE.CylinderGeometry(0.006, 0.006, 0.03, 6).rotateX(Math.PI / 2);
  const mat = lit({ color: 0xc8a040, emissive: 0x3a2800 });
  const red = lit({ color: 0xa02020, emissive: 0x200000 });
  const pool = [];
  for (let i = 0; i < 16; i++) { const m = new THREE.Mesh(geo, mat); m.visible = false; G.add(m); pool.push({ m, vel: new THREE.Vector3(), t: 0 }); }
  let next = 0;
  return {
    eject(big) {
      if (!vmModel) return;
      const s = pool[next]; next = (next + 1) % pool.length;
      s.m.material = big ? red : mat; s.m.scale.setScalar(big ? 2 : 1);
      s.m.position.copy(vmModel.userData.port).multiplyScalar(VM_SCALE); vmGun.localToWorld(s.m.position);
      s.vel.set(0.8 + rnd() * 0.5, 0.9 + rnd() * 0.5, 0.15 + rnd() * 0.2); s.t = 0.55; s.m.visible = true;
      s.m.rotation.set(rnd() * 6, rnd() * 6, 0);
    },
    update(dt) {
      for (const s of pool) {
        if (s.t <= 0) continue;
        s.t -= dt; s.vel.y -= 6 * dt; s.m.position.addScaledVector(s.vel, dt); s.m.rotation.x += dt * 20; s.m.rotation.y += dt * 13;
        if (s.t <= 0) s.m.visible = false;
      }
    },
  };
})();
const vmFlash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, color: new THREE.Color(1.6, 1.4, 1.1), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
vmFlash.scale.setScalar(0.22); vmFlash.visible = false;
  return { rigGroup: G, vmRoot, vmGun, armR, armL, vmKnife, vmBottle, bottleMat, bottleLabel, bottleArm, shells, vmFlash, vmModel: null, flashT: 0 };
}
({ rigGroup, vmRoot, vmGun, armR, armL, vmKnife, vmBottle, bottleMat, bottleLabel, bottleArm, shells, vmFlash } = buildRig());
let vmModel = null, flashT = 0;
function weaponChanged() {
  if (ctx && ctx.remote) return;
  player.reloadT = 0;
  player.swapT = player.perks.has('quickhand') ? 0.25 : 0.5;
  vmGun.clear();
  const s = curSlot();
  if (s) {
    vmModel = gunModel(s.key, s.forged); vmModel.scale.setScalar(VM_SCALE); vmGun.add(vmModel);
    vmFlash.position.copy(vmModel.userData.tip).multiplyScalar(VM_SCALE); vmGun.add(vmFlash);
    vmGun.add(armR, armL);
    const h = vmModel.userData.hold;
    armR.position.copy(h.right).multiplyScalar(VM_SCALE); armR.rotation.set(h.slant, 0, 0); setHand(armR, 'grip');
    armL.position.copy(h.left).multiplyScalar(VM_SCALE);
  } else vmModel = null;
}

// ---------------------------------------------------------------------------
// Combat
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const _dir = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3();
function fire() {
  const s = curSlot(); if (!s) return;
  const d = wDef(s);
  if (player.fireT > 0 || player.reloadT > 0 || player.swapT > 0 || player.meleeT > 0.25 || player.downed || player.drink) return;
  if (s.mag <= 0) { SFX.empty(); player.fireT = 0.25; if (s.reserve > 0) startReload(); return; }
  s.mag--; player.shots = (player.shots || 0) + 1;
  player.fireT = player.lastFireDur = 60 / d.rpm / (player.perks.has('rapid') ? 1.33 : 1);
  player.pumpEjected = false;
  SFX.shot(d.cls);
  if (!['shotgun', 'boom', 'ray', 'cannon'].includes(d.cls)) shells.eject(false);
  rumble({ shotgun: 0.9, boom: 1, sniper: 0.9, cannon: 0.8, lmg: 0.45, ray: 0.5 }[d.cls] || 0.3, 0.4, d.auto ? 50 : 110);
  flashT = 0.05; muzzleLight.intensity = 6;
  const kick = { pistol: 0.012, cannon: 0.05, smg: 0.008, rifle: 0.014, lmg: 0.012, sniper: 0.06, shotgun: 0.05, boom: 0.06, ray: 0.02 }[d.cls];
  player.recoil = Math.min(1, player.recoil + kick * 10);
  const climb = kick * (player.ads > 0.5 ? 0.6 : 1);
  player.pitch += climb; player.recoilAcc += climb;
  player.yaw += (rnd() - 0.5) * kick * 0.4;

  camera.updateMatrixWorld();
  camera.getWorldDirection(_dir);
  _right.setFromMatrixColumn(camera.matrixWorld, 0); _up.setFromMatrixColumn(camera.matrixWorld, 1);
  const moving = Math.hypot(player.vel.x, player.vel.z) > 1;
  const spreadMul = (player.ads > 0.5 ? (d.pellets ? 0.7 : 0.25) : 1) * (moving ? 1.6 : 1);

  if (d.cls === 'ray') {
    const m = new THREE.Mesh(boltGeo, SKINS[s.forged || 0].glow);
    m.position.copy(camera.position).addScaledVector(_dir, 0.6).addScaledVector(_up, -0.1);
    scene.add(m);
    bolts.push({ owner: ctx, m, vel: _dir.clone().multiplyScalar(45), life: 2, dmg: d.dmg, splash: d.splash, color: SKINS[s.forged || 0].color });
    return;
  }
  const pellets = d.pellets || 1;
  const acc = new Map();
  let anyHit = false;
  for (let p = 0; p < pellets; p++) {
    const sp = d.spread * spreadMul;
    const dir = _v.copy(_dir).addScaledVector(_right, (rnd() - 0.5) * 2 * sp).addScaledVector(_up, (rnd() - 0.5) * 2 * sp).normalize();
    const wallT = gridRay(camera.position, dir, 120);
    raycaster.set(camera.position, dir); raycaster.far = wallT;
    const hits = raycaster.intersectObjects(hitMeshes, false);
    let pen = d.pen || 1, endT = wallT; const seen = new Set();
    for (const h of hits) {
      const z = h.object.userData.z;
      if (seen.has(z) || z.dead) continue; seen.add(z);
      const head = h.object.userData.part === 'head';
      let dmg = d.dmg * (head ? d.head : 1);
      if (d.pellets) dmg *= Math.max(0.3, 1 - h.distance / 18);
      const a = acc.get(z) || { dmg: 0, head: false, point: h.point.clone() };
      a.dmg += dmg; a.head = a.head || head; acc.set(z, a);
      particles.emit(h.point, 6, 0x7a0a0a, 2.5, 0.5, 9, 0.6);
      anyHit = true;
      if (--pen <= 0) { endT = h.distance; break; }
    }
    if (p < 3 && rnd() < (d.pellets ? 0.5 : 0.7)) {
      const from = _v2.copy(camera.position).addScaledVector(_dir, 0.9).addScaledVector(_right, 0.17 * (1 - player.ads)).addScaledVector(_up, -0.13 + player.ads * 0.06);
      tracers.add(from, camera.position.clone().addScaledVector(dir, Math.min(endT, 60)));
    }
    if (pen > 0 || !hits.length) {
      if (wallT < 120) {
        const ip = _v2.copy(camera.position).addScaledVector(dir, wallT - 0.02);
        particles.emit(ip, 5, 0x9a9488, 2, 0.35, 6, 0.6);
      }
    }
  }
  let killed = false;
  for (const [z, a] of acc) if (hurtZombie(z, a.dmg, { head: a.head, blast: s.forged === 2 })) killed = true;
  if (anyHit) showHit(killed);
  if (s.mag === 0 && s.reserve > 0) setTimeout(() => { if (curSlot() === s && s.mag === 0) startReload(); }, 250);
}

// ---------------------------------------------------------------------------
// Vortex Siphon: hold fire to drag the dead into the chamber, aim to fire them back out
// ---------------------------------------------------------------------------
const flung = [];
function updateVortex(dt, s, d) {
  const P = player;
  s.captured = s.captured || 0;
  const busy = P.reloadT > 0 || P.swapT > 0 || P.meleeT > 0 || P.downed || P.drink;
  const alt = adsHeld || pad.ads;
  if (alt && !P.prevAlt && !busy && P.fireT <= 0) { if (s.captured > 0) launchZombie(s, d); else { SFX.empty(); P.fireT = 0.25; } }
  P.prevAlt = alt;
  const want = (mouseDown || pad.fire) && !busy;
  if (want && s.mag <= 0 && mouseClicked) { SFX.empty(); if (s.reserve > 0) startReload(); }
  const on = want && s.mag > 0;
  if (on !== !!P.vortexOn) { P.vortexOn = on; SFX.vortex(on); }
  P.vortexPow = lerpN(P.vortexPow || 0, on ? 1 : 0, Math.min(1, dt * 6));
  if (!on) return;
  s.mag = Math.max(0, s.mag - d.drain * dt);
  if (s.mag <= 0) { P.vortexOn = false; SFX.vortex(false); if (s.reserve > 0) startReload(); return; }
  camera.getWorldDirection(_dir);
  const color = VORTEX_GLOW[s.forged || 0];
  // a stream of motes pulled in towards the muzzle
  P.vparT = (P.vparT || 0) - dt;
  if (P.vparT <= 0) {
    P.vparT = 0.015;
    const dist = 2 + rnd() * (d.range - 2);
    _v.copy(_dir).multiplyScalar(dist).add(camera.position);
    _v.x += (rnd() - 0.5) * dist * 0.5; _v.y += (rnd() - 0.5) * dist * 0.3; _v.z += (rnd() - 0.5) * dist * 0.5;
    _v2.subVectors(camera.position, _v).normalize();
    particles.emit(_v, 3, color, 0.6, 0.5, 0, 0.5, _v2.multiplyScalar(dist * 1.6));
  }
  P.vrumbleT = (P.vrumbleT || 0) - dt;
  if (P.vrumbleT <= 0) { P.vrumbleT = 0.12; rumble(0.25, 0.15, 120); if (net.guest) net.up({ t: 'suck', c: s.captured, f: s.forged || 0 }); }
  if (!net.guest) siphon(dt, s, d, color);
}
function siphon(dt, s, d, color) {
  for (const z of zombies) {
    if (z.dead || (z.state !== 'chase' && z.state !== 'climb')) continue;
    if (z.boss) { // too heavy to lift: the siphon just grinds at it
      if (z.chest(_v2).distanceTo(camera.position) < d.range) { _v.subVectors(_v2, camera.position).normalize(); if (_v.dot(_dir) > 0.9) hurtZombie(z, state.zHP * 0.8 * dt, { noPoints: true }); }
      continue;
    }
    const c = z.chest(_v2); _v.subVectors(c, camera.position); const dd = _v.length();
    if (dd > d.range) continue;
    _v.y = 0; const hd = _v.length() || 1; _v.divideScalar(hd);
    _tmp.copy(_dir).setY(0).normalize();
    if (_v.dot(_tmp) < 0.84 && dd > 2) continue;
    if (!z.suckT && !losClear(camera.position.x, camera.position.z, z.pos.x, z.pos.z)) continue;
    if (z.state === 'climb') { z.state = 'chase'; z.win.climbing = Math.max(0, z.win.climbing - 1); }
    z.suckT = 0.15;
    const pull = 3 + (1 - dd / d.range) * 8;
    z.pos.x -= _v.x * pull * dt; z.pos.z -= _v.z * pull * dt;
    collide(z.pos, 0.33, 'z');
    z.pos.y = Math.min(0.7, z.pos.y + dt * 1.6);
    z.yaw = Math.atan2(-_v.x, -_v.z); z.root.rotation.y = z.yaw;
    if (hd < 1.7) {
      if (s.captured < d.capacity) absorbZombie(z, s, color);
      else { // chamber full: shred them instead
        const dmg = state.zHP * 1.2 * dt;
        if (z.hp <= dmg) { killZombie(z, { vortex: true }); vanish(z, color); } else z.hp -= dmg;
      }
    }
  }
}
function vanish(z, color) {
  scene.remove(z.root); z.removed = true;
  particles.emit(z.chest(_v2), 40, color, 3, 0.6, 0, 1);
  particles.emit(_v2, 16, 0x8a0c0c, 3, 0.6, 9, 0.8);
}
function absorbZombie(z, s, color) {
  killZombie(z, { vortex: true });
  vanish(z, color);
  s.captured++;
  if (ctx.remote) { net.to(ctx, { t: 'ate' }); return; }
  SFX.absorb(); rumble(0.8, 0.5, 160);
  player.recoil = Math.min(1, player.recoil + 0.4);
}
const flungMats = [];
function makeFlung() {
  const g = new THREE.Group();
  const skin = pick(ZMAT.skin), shirt = pick(ZMAT.shirt), pants = pick(ZMAT.pants);
  const part = (geo, mat, x, y, rx, rz) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, 0); m.rotation.set(rx || 0, 0, rz || 0); g.add(m); return m; };
  part(ZG.torso, shirt, 0, 0);
  part(ZG.head, skin, 0, 0.8);
  part(ZG.arm, [shirt, skin], -0.335, 0.68, -2.6, -0.5); part(ZG.arm, [shirt, skin], 0.335, 0.68, -2.6, 0.5);
  part(ZG.leg, pants, -0.15, -0.05, 0.4); part(ZG.leg, pants, 0.15, -0.05, -0.4);
  g.scale.setScalar(0.85);
  return g;
}
function launchZombie(s, d) {
  const P = player;
  s.captured--; P.fireT = 0.4; P.shots = (P.shots || 0) + 1;
  const color = VORTEX_GLOW[s.forged || 0];
  camera.updateMatrixWorld(); camera.getWorldDirection(_dir);
  const m = makeFlung();
  m.position.copy(camera.position).addScaledVector(_dir, 1.1); m.position.y -= 0.35;
  m.rotation.set(rnd() * 6, rnd() * 6, 0);
  scene.add(m);
  flung.push({ owner: ctx, m, vel: _dir.clone().multiplyScalar(26), spin: new THREE.Vector3(rnd() * 14 - 7, rnd() * 10 - 5, rnd() * 14 - 7), life: 3, dmg: d.dmg, splash: d.splash, color, trailT: 0 });
  SFX.launch(); rumble(1, 0.8, 260);
  P.recoil = 1; P.pitch += 0.05; P.recoilAcc += 0.05; state.shake = Math.max(state.shake, 0.18);
  flashT = 0.08; muzzleLight.intensity = 8;
}
function updateFlung(dt) {
  for (let i = flung.length - 1; i >= 0; i--) {
    const f = flung[i], p = f.m.position;
    const prev = _tmp.copy(p);
    f.vel.y -= 5 * dt; p.addScaledVector(f.vel, dt); f.life -= dt;
    f.m.rotation.x += f.spin.x * dt; f.m.rotation.y += f.spin.y * dt; f.m.rotation.z += f.spin.z * dt;
    f.trailT -= dt; if (f.trailT <= 0) { f.trailT = 0.02; particles.emit(p, 3, f.color, 0.8, 0.4, 0, 0.8); }
    let hit = f.life <= 0 || p.y < 0.35 || p.y > WALL_H - 0.2 || solidFor(cellAt(toC(p.x), toC(p.z)), 'b');
    if (!hit) for (const z of zombies) {
      if (z.dead) continue;
      if (Math.abs(p.y - 1.1) < 1.2 && Math.hypot(z.pos.x - p.x, z.pos.z - p.z) < 0.85) { hit = true; break; }
    }
    if (hit) {
      const at = (f.life <= 0 ? p : prev).clone(); at.y = Math.max(0.5, Math.min(WALL_H - 0.4, at.y));
      scene.remove(f.m); flung.splice(i, 1);
      withCtx(f.owner, () => explode(at, f.splash, f.dmg, { color: f.color }));
      particles.emit(at, 50, 0x8a0c0c, 6, 1, 9, 1);
      for (const geo of [ZG.head, ZG.arm, ZG.arm, ZG.leg]) {
        const gm = new THREE.Mesh(geo, pick(ZMAT.skin)); gm.position.copy(at);
        addDebris(gm, new THREE.Vector3(rnd() * 10 - 5, 3 + rnd() * 5, rnd() * 10 - 5), new THREE.Vector3(rnd() * 12 - 6, rnd() * 12 - 6, rnd() * 12 - 6));
      }
      setTimeout(() => decals.add(at, 2.2), 300);
    }
  }
}
function startReload() {
  const s = curSlot(); if (!s) return;
  const d = wDef(s);
  if (player.reloadT > 0 || s.mag >= d.mag || s.reserve <= 0 || player.swapT > 0 || player.drink || player.meleeT > 0) return;
  player.reloadDur = player.reloadT = d.reload * (player.perks.has('quickhand') ? 0.5 : 1);
  SFX.reload(player.reloadDur, s.key);
}
function melee() {
  if (player.meleeT > 0 || player.downed || player.drink) return;
  player.meleeT = 0.55; player.reloadT = 0; SFX.knife();
  camera.getWorldDirection(_dir);
  let best = null, bd = 3.4;
  for (const z of zombies) {
    if (z.dead || z.state === 'approach') continue;
    const c = z.chest(_v2); _v.subVectors(c, camera.position); const dd = _v.length();
    if (dd < bd && _v.normalize().dot(_dir) > 0.6) { best = z; bd = dd; }
  }
  player.meleeTarget = best; player.meleeHitT = 0.13;
  // lunge at a zombie that's a step or two away
  if (best && bd > 1.5) { player.lungeT = 0.16; player.lungeDir.set(best.pos.x - player.pos.x, 0, best.pos.z - player.pos.z).normalize(); }
}
// the blade connects partway through the swing
function meleeHit() {
  const z = player.meleeTarget; player.meleeTarget = null;
  if (!z || z.dead) return;
  if (z.chest(_v2).distanceTo(camera.position) > 2.6) return;
  SFX.flesh(); rumble(0.6, 0.3, 100);
  state.shake = Math.max(state.shake, 0.12);
  particles.emit(_v2, 18, 0x7a0a0a, 3.5, 0.6, 9, 0.9);
  const killed = hurtZombie(z, state.round < 5 ? 150 : 150 + state.round * 15, { melee: true });
  showHit(killed);
}

function revivePlayer() {
  const P = player;
  P.downed = false; P.selfRevive = false; P.health = P.maxHealth; P.invulnT = 2.5; $('downed').style.display = 'none';
  for (const z of zombies) if (!z.dead && z.state === 'chase' && z.pos.distanceTo(P.pos) < 4) {
    _v.subVectors(z.pos, P.pos).setY(0).normalize(); z.pos.addScaledVector(_v, 2.5); collide(z.pos, 0.33, 'z');
  }
}
function bleedOut() {
  player.downed = false; player.out = true; player.drink = null;
  setHTML('downed', 'BLED OUT<div class="sub">You will be back next round</div>');
  if (!net.on) announce(`PLAYER ${ctx.idx + 1} BLED OUT`, '#ff5050');
}
function respawnPlayer(near) {
  const P = player;
  P.out = false; P.downed = false; P.health = P.maxHealth = 100; P.invulnT = 3;
  P.pos.copy(near).add(_v.set(0.8, 0, 0.8)); collide(P.pos, 0.35, 'p');
  P.weapons = []; P.cur = 0; giveWeapon('sidearm', false); P.weapons[0].reserve = 32;
  $('downed').style.display = 'none';
}
function hurtPlayer(dmg) {
  if (player.downed || player.invulnT > 0 || state.over) return;
  if (ctx.remote) { net.to(ctx, { t: 'hurt', n: Math.round(dmg) }); return; }
  player.health -= dmg; player.lastHurt = state.time; SFX.hurt(); rumble(0.9, 0.7, 220);
  player.viewRoll += (rnd() < 0.5 ? -1 : 1) * 0.08; player.viewPitch += 0.05;
  state.shake = Math.max(state.shake, 0.15);
  if (player.health <= 0) {
    player.health = 0;
    player.drink = null;
    if (player.perks.has('second')) {
      player.downed = true; player.downT = 4.5; player.selfRevive = true;
      player.perks.clear(); player.maxHealth = 100; perksDirty = true;
      setHTML('downed', 'YOU ARE DOWN'); $('downed').style.display = 'block';
    } else if (net.guest || ctxs.some(c => c.player !== player && !c.player.downed && !c.player.out)) {
      // co-op: wait for a teammate to revive you before you bleed out
      player.downed = true; player.selfRevive = false; player.bleedT = 30;
      player.perks.clear(); player.maxHealth = 100; perksDirty = true;
      $('downed').style.display = 'block';
      announce(net.on ? 'YOU ARE DOWN' : `PLAYER ${ctx.idx + 1} IS DOWN`, '#ff5050');
    } else gameOver();
  }
}

// ---------------------------------------------------------------------------
// Points & HUD
// ---------------------------------------------------------------------------
let HS = '';
const NOWHERE = document.createElement('div');
const $ = id => HS === '~' ? NOWHERE : (HS && document.getElementById(id + HS)) || document.getElementById(id);
function addPoints(n, noDouble) {
  if (!noDouble && state.doubleT > 0) n *= 2;
  player.points += n; state.earned += n;
  if (ctx.remote) { ctx.earned += n; return; }
  pop('+' + n);
}
function spend(n) {
  if (ctx.remote) { if (player.points < n) { net.to(ctx, { t: 'no' }); return false; } player.points -= n; ctx.spent += n; return true; }
  if (player.points < n) { SFX.deny(); return false; }
  player.points -= n; pop('-' + n, true); SFX.buy(); return true;
}
function pop(text, neg) {
  const e = document.createElement('div'); e.className = 'pop' + (neg ? ' neg' : ''); e.textContent = text;
  e.style.left = (rnd() * 40) + 'px';
  $('pops').appendChild(e); setTimeout(() => e.remove(), 900);
  if ($('pops').children.length > 12) $('pops').firstChild.remove();
}
let hitT = 0;
function showHit(kill) { hitT = 0.15; $('hit').className = kill ? 'kill' : ''; SFX.hit(); }
let announceT = 0;
function announce(text, color) { for (const sfx of ['', '_2']) { const a = document.getElementById('announce' + sfx); if (!a) continue; a.textContent = text; a.style.color = color || '#fff'; a.style.opacity = 1; } announceT = 2.6; }
let flashA = 0;
function flashScreen(a, color = '#fff') { flashA = a; $('flash').style.background = color; }
const txtCache = new Map();
function setHTML(id, html) {
  if (HS === '~') return; const k = id + HS; if (txtCache.get(k) !== html) { txtCache.set(k, html); $(id).innerHTML = html; } }
const styleCache = new Map();
let styleKeys = 0;
function setStyle(el, prop, value) {
  const key = (el.id || el.dataset.k || (el.dataset.k = 'k' + styleKeys++)) + ':' + prop;
  if (styleCache.get(key) !== value) { styleCache.set(key, value); el.style[prop] = value; }
}

function updateHUD(dt) {
  setHTML('points', String(player.points));
  setHTML('round', state.round > 0 ? String(state.round) : '');
  const s = curSlot();
  if (s) {
    const d = wDef(s);
    const wcls = ['', 'forged', 'ascended'][s.forged || 0]; setHTML('wname', d.name); if ($('wname').className !== wcls) $('wname').className = wcls;
    setHTML('ammo', `${Math.ceil(s.mag)} <small>/ ${Math.ceil(s.reserve)}</small>`);
    const low = s.mag <= Math.ceil(d.mag * 0.25) ? 'low' : ''; if ($('ammo').className !== low) $('ammo').className = low;
    setHTML('captured', d.cls === 'vortex' ? 'CHAMBER ' + '●'.repeat(s.captured || 0) + '○'.repeat(d.capacity - (s.captured || 0)) : '');
  } else { setHTML('wname', 'Knife only'); setHTML('ammo', ''); setHTML('captured', ''); }
  setHTML('nades', 'Grenades: ' + '● '.repeat(player.grenades));
  if (perksDirty) {
    perksDirty = false;
    $('perks').innerHTML = [...player.perks].map(id => `<div class="perk" style="background:${PERKS[id].color};color:${PERKS[id].color}" title="${PERKS[id].name}"><span style="color:#fff">${PERKS[id].letter}</span></div>`).join('');
  }
  const timers = [];
  if (state.instaT > 0) timers.push(`<div class="timer" style="color:#ff4040">INSTA-KILL ${Math.ceil(state.instaT)}</div>`);
  if (state.doubleT > 0) timers.push(`<div class="timer" style="color:#ffd84a">DOUBLE POINTS ${Math.ceil(state.doubleT)}</div>`);
  setHTML('timers', timers.join(''));
  const hp = player.health / player.maxHealth;
  setStyle($('vignette'), 'opacity', (player.downed ? 1 : Math.min(1, (1 - hp) * 1.3)).toFixed(2));
  if (hitT > 0) hitT -= dt;
  setStyle($('hit'), 'opacity', hitT > 0 ? '1' : '0');
  if (announceT > 0 && !HS) { announceT -= dt; if (announceT <= 0) for (const sfx of ['', '_2']) { const a = document.getElementById('announce' + sfx); if (a) a.style.opacity = 0; } }
  if (flashA > 0) { flashA = Math.max(0, flashA - dt * 1.5); }
  setStyle($('flash'), 'opacity', flashA.toFixed(2));
  const spread = Math.round((player.ads > 0.5 ? 2 : 8) + player.recoil * 10 + (Math.hypot(player.vel.x, player.vel.z) > 1 ? 5 : 0));
  const cr = $('cross').children;
  setStyle(cr[0], 'left', (-spread - 8) + 'px'); setStyle(cr[1], 'left', spread + 'px'); setStyle(cr[2], 'top', (-spread - 8) + 'px'); setStyle(cr[3], 'top', spread + 'px');
  setStyle($('cross'), 'opacity', player.ads > 0.6 ? '0' : '1');
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
let keys = {};
let mouseDown = false, mouseClicked = false, adsHeld = false, interactHeld = false;
const canPlay = () => state.running && !state.over;
// which input was used last decides the button names in prompts (F or the controller's square)
const newPad = () => ({ slot: undefined, useHeld: false, active: false, gp: null, prev: [], mx: 0, my: 0, lx: 0, ly: 0, fire: false, ads: false, use: false, sprint: false, friction: false });
let pad = newPad();
function setInputMode(isPad) {
  if (pad.active === isPad) return;
  pad.active = isPad;
  if (!HS) document.body.classList.toggle('pad', isPad);
}
// doors, power, crate and forge belong to the host's world: guests ask, the host does it
function useIt(it) { if (net.guest && it.shared) net.up({ t: 'use', i: interactables.indexOf(it) }); else it.use(); }
const canInput = () => canPlay() && !state.away;
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  keys[e.code] = !state.away; setInputMode(false);
  if (e.code === 'Escape' && state.noLock && canInput()) { pauseGame(); return; }
  if (!canInput()) return;
  if (e.repeat) return;
  if (e.code === 'KeyR') startReload();
  if (e.code === 'KeyV') melee();
  if (e.code === 'KeyG') throwGrenade();
  if (e.code === 'KeyF' || e.code === 'KeyE') { interactHeld = true; if (currentInteract && !player.downed) useIt(currentInteract); }
  if (player.drink) return;
  if (e.code === 'Digit1' && player.cur !== 0 && player.weapons[0]) { player.cur = 0; weaponChanged(); }
  if (e.code === 'Digit2' && player.cur !== 1 && player.weapons[1]) { player.cur = 1; weaponChanged(); }
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'KeyF' || e.code === 'KeyE') interactHeld = false; });
addEventListener('mousedown', e => {
  setInputMode(false);
  if (!canInput()) return;
  if (e.button === 0) { mouseDown = true; mouseClicked = true; }
  if (e.button === 2) adsHeld = true;
});
addEventListener('mouseup', e => { if (e.button === 0) mouseDown = false; if (e.button === 2) adsHeld = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('wheel', e => {
  if (!canInput() || player.weapons.length < 2 || player.drink) return;
  player.cur = (player.cur + 1) % player.weapons.length; weaponChanged();
});
addEventListener('mousemove', e => {
  if ((document.pointerLockElement !== renderer.domElement && !state.noLock) || !canInput()) return;
  // browsers sometimes report a bogus jump right after pointer lock; ignore it
  if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
  if (e.movementX || e.movementY) setInputMode(false);
  const sens = 0.0022 * (player.ads > 0.5 ? 0.6 : 1);
  player.yaw -= e.movementX * sens; player.pitch -= e.movementY * sens;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
});
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseDown = false; adsHeld = false; interactHeld = false; });

// ---- controller (PS5 DualSense, Xbox or any "standard" gamepad) ----
// R2 fire, L2 aim, square reload / use (hold to rebuild), cross use, circle or R3 knife,
// R1 or L1 grenade, triangle switch weapon, L3 sprint, left stick move, right stick look, options pause
const PAD_DEAD = 0.13;
const deadzone = v => { const a = Math.abs(v); return a < PAD_DEAD ? 0 : Math.sign(v) * (a - PAD_DEAD) / (1 - PAD_DEAD); };
function getPad() {
  const list = navigator.getGamepads ? [...navigator.getGamepads()] : [];
  if (pad.slot === null) return null;
  if (pad.slot !== undefined) { const g = list[pad.slot]; return g && g.connected ? g : null; }
  return list.find(g => g && g.connected && g.mapping === 'standard') || list.find(g => g && g.connected) || null;
}
function rumble(strong, weak, ms) {
  const a = pad.active && pad.gp && pad.gp.vibrationActuator;
  if (!a || !a.playEffect) return;
  try { const p = a.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) }); if (p && p.catch) p.catch(() => {}); } catch (e) { /* no rumble */ }
}
function pollPad(dt) {
  const gp = getPad(); pad.gp = gp;
  if (!gp) { pad.fire = pad.ads = pad.use = false; pad.mx = pad.my = pad.lx = pad.ly = 0; return; }
  const btn = i => { const b = gp.buttons[i]; return !!b && (b.pressed || b.value > 0.4); };
  const now = gp.buttons.map((_, i) => btn(i));
  const prev = pad.prev;
  const hit = i => now[i] && !prev[i];
  pad.prev = now;
  pad.mx = deadzone(gp.axes[0] || 0); pad.my = deadzone(gp.axes[1] || 0);
  pad.lx = deadzone(gp.axes[2] || 0); pad.ly = deadzone(gp.axes[3] || 0);
  if (now.some(Boolean) || pad.mx || pad.my || pad.lx || pad.ly) setInputMode(true);
  if (!state.started && net.on) { if (net.host && !net.failed && hit(9)) beginOnline(); return; }
  if (!state.started) { if (hit(3)) startGame(true, true); else if (hit(0) || hit(9)) startGame(true); return; }
  if (state.over) { if (hit(0) || hit(9)) again(); return; }
  if (!state.running || state.away) { pad.mx = pad.my = 0; pad.fire = pad.ads = pad.use = pad.useHeld = false; if (hit(0) || hit(9)) resumeGame(true); return; }
  if (hit(9)) { pauseGame(); return; }
  pad.fire = btn(7); if (hit(7)) mouseClicked = true;
  pad.ads = btn(6);
  if (hit(2) || hit(0)) { if (currentInteract && !player.downed) useIt(currentInteract); else if (hit(2)) startReload(); }
  pad.useHeld = btn(2) || btn(0);
  pad.use = pad.useHeld && !!currentInteract;
  if (hit(1) || hit(11)) melee();
  if (hit(5) || hit(4)) throwGrenade();
  if (hit(3) && player.weapons.length > 1 && !player.drink) { player.cur = (player.cur + 1) % player.weapons.length; weaponChanged(); }
  if (hit(10)) pad.sprint = !pad.sprint;
  if (pad.my > -0.3) pad.sprint = false;
  // look: squared response for fine aim, slower while aiming down sights, a little "sticky" over a target
  const sens = (player.ads > 0.5 ? 0.42 : 1) * (pad.friction ? 0.55 : 1);
  player.yaw -= pad.lx * Math.abs(pad.lx) * 3.6 * sens * dt;
  player.pitch -= pad.ly * Math.abs(pad.ly) * 2.6 * sens * dt;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
}
addEventListener('gamepadconnected', e => {
  setInputMode(true);
  if (state.started && !state.over) announce('CONTROLLER CONNECTED', '#9fd3ff');
});
addEventListener('gamepaddisconnected', () => { if (canPlay() && pad.active) pauseGame(); });

function lock() { try { const p = renderer.domElement.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ } }
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (locked && state.started && !state.over) { state.running = true; state.away = false; $('pause').style.display = 'none'; }
  if (locked) state.noLock = false;
  if (!locked && state.started && !state.over && !DEBUG && !state.noLock) pauseGame();
});
function startGame(viaPad, split, guest) {
  if (state.started) return;
  initAudio();
  if (split) setupSplit();
  $('menu').style.display = 'none'; for (const h of document.querySelectorAll('#hud, #hud_2')) h.style.display = 'block';
  state.started = true;
  if (DEBUG || viaPad || net.on) state.running = true;
  if (guest) { player.invulnT = 5; if (!DEBUG) pauseGame(); return; } // the browser only hands over the mouse after a click
  if (viaPad) state.noLock = true;
  else {
    lock();
    // some embedded viewers refuse pointer lock: fall back to plain mouse look so the game still runs
    setTimeout(() => {
      if (document.pointerLockElement !== renderer.domElement && !state.over && !state.noLock) {
        state.noLock = true; state.running = true;
        announce('Mouse capture unavailable: move the mouse inside the window to look', '#ccc');
      }
    }, 700);
  }
  if (!guest) setTimeout(() => startRound(1), 2500);
}
function pauseGame() {
  // the others keep playing, so online the menu opens but the world doesn't stop
  if (net.on) { state.away = true; for (const k in keys) keys[k] = false; } else state.running = false; $('pause').style.display = 'flex';
  mouseDown = false; adsHeld = false; interactHeld = false;
}
function resumeGame(viaPad) {
  initAudio();
  if (viaPad || state.noLock) { state.noLock = true; state.running = true; state.away = false; $('pause').style.display = 'none'; if (document.pointerLockElement) document.exitPointerLock(); }
  else { lock(); if (net.on) setTimeout(() => { if (state.away && !document.pointerLockElement) resumeGame(true); }, 800); }
}
$('menu').addEventListener('click', () => startGame(false));
$('split').addEventListener('click', e => { e.stopPropagation(); startGame(false, true); });
$('pause').addEventListener('click', () => { if (state.noLock && !pad.active) { state.noLock = false; lock(); setTimeout(() => { if (!document.pointerLockElement) resumeGame(true); }, 600); } else resumeGame(pad.active); });
// online, everyone who clicks comes back to the same lobby
function again() { if (net.on) try { sessionStorage.setItem('lastlight_room', JSON.stringify({ host: net.host, code: net.code, again: true })); } catch (e) { /* storage blocked */ } location.reload(); }
$('over').addEventListener('click', again);
$('gfx').addEventListener('click', e => {
  e.stopPropagation();
  try { localStorage.setItem('lastlight_gfx', HIGH ? 'low' : 'high'); } catch (err) { /* storage blocked */ }
  location.reload();
});
$('gfx').textContent = 'Graphics: ' + (HIGH ? 'High' : 'Low');
// volume sliders (one set on the title screen, one on the pause screen)
for (const box of document.querySelectorAll('.audio')) {
  for (const stop of ['click', 'mousedown', 'pointerdown']) box.addEventListener(stop, e => e.stopPropagation());
  for (const inp of box.querySelectorAll('input')) {
    inp.value = Math.round(AU.vol[inp.dataset.k] * 100);
    inp.addEventListener('input', () => {
      AU.vol[inp.dataset.k] = inp.value / 100;
      for (const o of document.querySelectorAll(`.audio input[data-k="${inp.dataset.k}"]`)) if (o !== inp) o.value = inp.value;
      store.set('lastlight_vol', JSON.stringify(AU.vol));
      applyVolume();
    });
  }
}
if (matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches) $('mobile').style.display = 'block';
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } } };
const best = +store.get('lastlight_best') || 0;
if (best) $('best').textContent = `Best: round ${best}`;

// ---------------------------------------------------------------------------
// Rounds
// ---------------------------------------------------------------------------
const zombieCount = r => r === 1 ? 6 : Math.round(5 + 2.2 * r + 0.09 * r * r);
const zombieHP = r => r < 10 ? 150 + 100 * (r - 1) : Math.round(950 * Math.pow(1.1, r - 9));
function startRound(n) {
  if (state.over) return;
  state.round = n; state.toSpawn = Math.round(zombieCount(n) * (net.on ? 1 + (ctxs.length - 1) * 0.35 : 1)); state.spawned = 0; state.spawnT = 2; state.zHP = zombieHP(n); state.drops = 0;
  roundPerks(n); if (net.host) net.all({ t: 'round', n });
  state.bossRound = n % 4 === 0 ? 'brute' : n >= 6 && n % 4 === 2 ? 'wanderer' : '';
}
// what every player gets when a round begins
function roundPerks(n) {
  for (const c of ctxs) if (!c.remote) withCtx(c, () => {
    if (n > 1) player.grenades = Math.min(4, player.grenades + 2);
    if (player.out) { const mate = ctxs.find(o => !o.player.out); respawnPlayer((mate || c).player.pos); }
  });
  SFX.roundStart();
  $('round').classList.add('flash'); setTimeout(() => $('round').classList.remove('flash'), 1200);
}
function updateRounds(dt) {
  if (state.round === 0) return;
  if (state.betweenT > 0) {
    state.betweenT -= dt;
    if (state.betweenT <= 0) startRound(state.round + 1);
    return;
  }
  let alive = 0; for (const z of zombies) if (!z.dead) alive++;
  state.spawnT -= dt;
  if (state.bossRound && state.spawned >= state.toSpawn * 0.3) { const k = state.bossRound; state.bossRound = ''; spawnBoss(k); }
  if (state.spawnT <= 0 && state.spawned < state.toSpawn && alive < 24) {
    if (spawnZombie()) state.spawned++;
    state.spawnT = Math.max(0.35, 2.0 - state.round * 0.1) * (0.6 + rnd() * 0.8);
  }
  if (state.spawned >= state.toSpawn && alive === 0) {
    state.betweenT = 10; SFX.roundEnd(); if (net.host) net.all({ t: 'clear' });
    $('round').classList.add('flash'); setTimeout(() => $('round').classList.remove('flash'), 8000);
  }
}

function gameOver() {
  if (state.over) return;
  if (net.host) net.all({ t: 'over', r: state.round, k: state.kills, h: state.heads, d: state.doors });
  state.over = true; state.running = false; Music.on = false; SFX.vortex(false);
  document.exitPointerLock?.();
  const prevBest = +store.get('lastlight_best') || 0;
  if (state.round > prevBest) store.set('lastlight_best', state.round);
  sTone({ type: 'sawtooth', f0: 220, f1: 40, dur: 2.5, peak: 0.2 });
  setTimeout(() => {
    $('survived').textContent = `You survived ${state.round} round${state.round === 1 ? '' : 's'}`;
    $('stats').innerHTML = `Kills: <b>${state.kills}</b><br>Headshots: <b>${state.heads}</b><br>Points earned: <b>${state.earned}</b><br>Doors opened: <b>${state.doors}</b>` +
      (state.round > prevBest ? '<br><b>New best!</b>' : `<br>Best: round ${Math.max(prevBest, state.round)}`);
    $('over').style.display = 'flex'; for (const h of document.querySelectorAll('#hud, #hud_2')) h.style.display = 'none'; $('pause').style.display = 'none';
  }, 1200);
}

// ---------------------------------------------------------------------------
// Main update
// ---------------------------------------------------------------------------
let currentInteract = null;
function updatePlayer(dt) {
  const P = player;
  // downed
  if (P.downed) {
    if (P.selfRevive) { P.downT -= dt; if (P.downT <= 0) revivePlayer(); }
    else {
      P.bleedT -= dt;
      setHTML('downed', `YOU ARE DOWN ${Math.ceil(P.bleedT)}<div class="sub">Your teammate can revive you</div>`);
      if (P.bleedT <= 0) bleedOut();
    }
  }
  if (P.out) { setHTML('prompt', ''); P.vel.set(0, 0, 0); return; }
  P.invulnT = Math.max(0, P.invulnT - dt);
  // regen
  if (!P.downed && state.time - P.lastHurt > 3 && P.health < P.maxHealth) P.health = Math.min(P.maxHealth, P.health + 70 * dt);
  // movement
  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) - pad.my, r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + pad.mx;
  const amount = Math.min(1, Math.hypot(f, r));
  const sprint = (keys.ShiftLeft || keys.ShiftRight || pad.sprint) && f > 0.3 && P.ads < 0.3 && !P.downed && !P.drink;
  P.sprinting = sprint; P.strafe = Math.max(-1, Math.min(1, r));
  let speed = P.downed ? 0.8 : sprint ? 7.0 : 4.6;
  if (P.perks.has('fleet') && !P.downed) speed *= sprint ? 1.25 : 1.2;
  if (P.ads > 0.5) speed *= 0.6;
  if (P.drink) speed *= 0.7;
  const sy = Math.sin(P.yaw), cy = Math.cos(P.yaw);
  let wx = -sy * f + cy * r, wz = -cy * f - sy * r;
  const wl = Math.hypot(wx, wz); if (wl > 0) { wx = wx / wl * amount; wz = wz / wl * amount; }
  const k = Math.min(1, dt * 12);
  P.vel.x += (wx * speed - P.vel.x) * k; P.vel.z += (wz * speed - P.vel.z) * k;
  P.pos.x += P.vel.x * dt; P.pos.z += P.vel.z * dt;
  if (P.lungeT > 0) { P.lungeT -= dt; P.pos.addScaledVector(P.lungeDir, 10 * dt); }
  collide(P.pos, 0.35, 'p');
  const sp = Math.hypot(P.vel.x, P.vel.z);
  if (sp > 0.5) {
    P.bob += dt * sp * 1.9;
    P.stepT -= dt * sp; if (P.stepT <= 0) { P.stepT = 2.6; SFX.step(); }
  }
  // camera
  const isVortex = !!curSlot() && WEAPONS[curSlot().key].cls === 'vortex';
  P.ads += (((adsHeld || pad.ads) && !isVortex && !sprint && P.reloadT <= 0 && !P.downed && !P.drink && P.meleeT <= 0 && curSlot() ? 1 : 0) - P.ads) * Math.min(1, dt * 12);
  const eye = P.downed ? 0.55 : EYE;
  camera.position.set(P.pos.x, eye + Math.sin(P.bob * 2) * 0.04 * (1 - P.ads), P.pos.z);
  P.pitch = Math.max(-1.45, Math.min(1.45, P.pitch));
  const sh = state.shake;
  camera.rotation.set(P.pitch + P.viewPitch + (rnd() - 0.5) * sh * 0.1, P.yaw + (rnd() - 0.5) * sh * 0.1, P.downed ? 0.35 : P.viewRoll);
  state.shake = Math.max(0, sh - dt * 1.2);
  const s = curSlot(), d = s && wDef(s);
  const zoomFov = d && d.zoom ? d.zoom : 55;
  const fov = 75 + (zoomFov - 75) * P.ads + (sprint ? 4 : 0);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  // timers
  P.fireT -= dt; P.meleeT -= dt; P.nadeT -= dt; P.swapT = Math.max(0, P.swapT - dt);
  if (P.meleeHitT > 0) { P.meleeHitT -= dt; if (P.meleeHitT <= 0) meleeHit(); }
  if (P.drink) {
    const D = P.drink; D.t += dt; const dk = D.t / D.dur;
    if (dk > 0.36 && dk < 0.72) { D.glugT -= dt; if (D.glugT <= 0) { D.glugT = 0.21; SFX.glug(); } }
    if (dk > 0.76 && !D.ahh) { D.ahh = true; SFX.ahh(); }
    if (dk >= 1) finishDrink();
  }
  if (P.reloadT > 0) {
    const was = 1 - P.reloadT / P.reloadDur, cls = d && d.cls;
    if (was < 0.25 && 1 - (P.reloadT - dt) / P.reloadDur >= 0.25) { if (cls === 'boom') { shells.eject(true); shells.eject(true); } else if (cls === 'cannon') for (let i = 0; i < 5; i++) shells.eject(false); }
    P.reloadT -= dt;
    if (P.reloadT <= 0 && s) { const need = d.mag - s.mag, take = Math.min(need, s.reserve); s.mag += take; s.reserve -= take; }
  }
  P.recoil = Math.max(0, P.recoil - dt * 4);
  if (P.recoilAcc > 0) { const back = Math.min(P.recoilAcc, dt * 0.5); P.pitch -= back; P.recoilAcc -= back; }
  // fire
  if (isVortex) updateVortex(dt, s, d);
  else { if (P.vortexOn) { P.vortexOn = false; SFX.vortex(false); } P.vortexPow = 0; if (s && (mouseClicked || ((mouseDown || pad.fire) && d.auto))) fire(); }
  mouseClicked = false;
  // interactables
  camera.getWorldDirection(_dir);
  let bestI = null, bd = 1e9;
  for (const it of interactables) {
    const dx = it.pos.x - P.pos.x, dz = it.pos.z - P.pos.z, dd = Math.hypot(dx, dz);
    if (dd > it.r) continue;
    const facing = (dx * _dir.x + dz * _dir.z) / (dd || 1);
    if (dd > 1.0 && facing < 0.25) continue;
    if (!it.prompt()) continue;
    if (dd < bd) { bd = dd; bestI = it; }
  }
  currentInteract = P.downed || P.drink ? null : bestI;
  let promptText = currentInteract ? currentInteract.prompt() : '';
  if (pad.active && promptText) promptText = promptText.replace(/<b>F<\/b>/g, '<b class="btn">&#9633;</b>');
  // reviving a downed teammate takes priority over everything else
  const mate = ctxs.length > 1 && ctxs.find(c => c !== ctx && c.player.downed && !c.player.selfRevive && c.player.pos.distanceTo(P.pos) < 1.9);
  if (mate && !P.downed) {
    const holding = interactHeld || pad.useHeld, need = P.perks.has('quickhand') ? 1.5 : 3;
    if (holding) {
      P.reviveT += dt;
      promptText = `Reviving ${label(mate)}... <b>${Math.min(100, Math.round(P.reviveT / need * 100))}%</b>`;
      if (P.reviveT >= need) { P.reviveT = 0; reviveMate(mate); addPoints(100, true); announce(`${label(mate).toUpperCase()} REVIVED`, '#7cff7c'); SFX.buy(); }
    } else { P.reviveT = 0; promptText = `Hold <b>${pad.active ? '&#10005;' : 'F'}</b> to revive ${label(mate)}`; }
  } else P.reviveT = 0;
  if (HS && !pad.gp) promptText = 'Player 2: connect a controller and press any button';
  setHTML('prompt', promptText);
  // controller aim friction: look slows down a little while the crosshair is on a zombie
  pad.frT = (pad.frT || 0) - dt;
  if (pad.active && hitMeshes.length) {
    if (pad.frT <= 0) { pad.frT = 0.06; raycaster.set(camera.position, _dir); raycaster.far = 40; pad.friction = raycaster.intersectObjects(hitMeshes, false).length > 0; }
  } else pad.friction = false;
  // rebuild barriers while holding F
  if (currentInteract && currentInteract.isWindow && (interactHeld || pad.use)) {
    const w = currentInteract.isWindow;
    w.repairT -= dt;
    if (w.repairT <= 0 && w.boards < 6) {
      const blocked = zombies.some(z => !z.dead && z.win === w && z.state === 'climb');
      if (net.guest) net.up({ t: 'brd', i: windows.indexOf(w) });
      else if (!blocked) { w.boards++; setBoards(w); SFX.board(); addPoints(10); }
      w.repairT = 0.75;
    }
  } else windows.forEach(w => { w.repairT = Math.min(w.repairT, 0.2); });
}

const _vmT = new THREE.Vector3(), _hip = new THREE.Vector3(0.2, -0.2, -0.48), _adsP = new THREE.Vector3(0, -0.135, -0.36), _adsT = new THREE.Vector3();
const _lt = new THREE.Vector3(), _tmp = new THREE.Vector3();
const lerpN = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);
// keyframe helper: frames = [[t, [px,py,pz], [rx,ry,rz]], ...]
function keyframe(obj, frames, t) {
  let i = 0; while (i < frames.length - 2 && t > frames[i + 1][0]) i++;
  const [t0, p0, r0] = frames[i], [t1, p1, r1] = frames[i + 1];
  const k = ease(Math.max(0, Math.min(1, (t - t0) / (t1 - t0 || 1))));
  obj.position.set(lerpN(p0[0], p1[0], k), lerpN(p0[1], p1[1], k), lerpN(p0[2], p1[2], k));
  obj.rotation.set(lerpN(r0[0], r1[0], k), lerpN(r0[1], r1[1], k), lerpN(r0[2], r1[2], k));
}
const KNIFE_FRAMES = [
  [0.00, [0.30, -0.45, -0.30], [0.1, 0.6, -0.8]],
  [0.18, [0.36, 0.02, -0.36], [0.35, 1.0, -1.3]],
  [0.42, [-0.30, -0.26, -0.46], [-0.35, -0.55, 1.0]],
  [0.70, [-0.10, -0.55, -0.34], [-0.2, -0.2, 0.6]],
  [1.00, [0.15, -0.80, -0.30], [0, 0, 0]],
];
const DRINK_FRAMES = [
  [0.00, [0.14, -0.60, -0.32], [0, 0, 0.2]],
  [0.20, [0.06, -0.15, -0.30], [0.15, 0, 0.15]],
  [0.33, [0.01, -0.06, -0.34], [1.75, 0, 0.08]],
  [0.74, [0.01, -0.05, -0.33], [1.95, 0, 0.05]],
  [0.88, [0.45, -0.48, -0.26], [2.6, 0.3, -1.4]],
  [1.00, [0.60, -0.80, -0.26], [3.0, 0.3, -2.0]],
];
// ---- reloads: the gun comes up so you can watch the hands work, and every gun has its own routine ----
const seg = (t, a, b) => ease(Math.max(0, Math.min(1, (t - a) / (b - a))));
const hump = (t, a, b, c, d) => seg(t, a, b) * (1 - seg(t, c, d)); // rises over a..b, falls over c..d
const bump = (t, at, w) => { const d = (t - at) / w; return d < 0 || d > 1 ? 0 : Math.sin(d * Math.PI) * (1 - d); }; // a sharp knock that settles
// path = [[t, x, y, z], ...]
function track(out, path, t) {
  let i = 0; while (i < path.length - 2 && t > path[i + 1][0]) i++;
  const a = path[i], b = path[i + 1], k = seg(t, a[0], b[0]);
  return out.set(lerpN(a[1], b[1], k), lerpN(a[2], b[2], k), lerpN(a[3], b[3], k));
}
const _h = new THREE.Vector3(), _o = new THREE.Vector3(), _m = new THREE.Vector3(), _rest = new THREE.Vector3(), _rp = { right: new THREE.Vector3() };
function resetReloadParts(mdl) {
  const u = mdl.userData;
  if (u.mag) { u.mag.visible = true; u.mag.position.copy(u.mag.userData.base); u.mag.rotation.copy(u.mag.userData.rot); }
  for (const o of u.slide || []) { o.position.z = o.userData.z0; if (u.key === 'longshot') o.rotation.z = 0; }
  if (u.drum) { u.drum.position.copy(u.drum.userData.base); u.drum.rotation.set(Math.PI / 2, 0, 0); u.drum.children.forEach(c => { c.visible = true; }); }
  if (u.hinge) u.hinge.rotation.x = 0;
  if (u.cover) u.cover.rotation.x = 0;
  if (u.belt) u.belt.forEach(b => { b.visible = true; });
  if (u.round) u.round.visible = false;
}
const setSlide = (u, back) => { for (const o of u.slide) o.position.z = o.userData.z0 + back; };
// magazine out by `off`, a fresh one from the belt at `back`, seated at `home`; the hand goes with it
function swapMag(u, t, hand, pull, off, back, home) {
  track(_m, [[0, 0, 0, 0], [pull, 0, 0, 0], [pull + 0.08, 0, -0.15, 0.03], [off, -0.16, -0.62, 0.2], [back, -0.16, -0.62, 0.2], [home - 0.09, 0, -0.17, 0.035], [home - 0.04, 0, -0.13, 0.03], [home, 0, 0, 0], [1, 0, 0, 0]], t);
  u.mag.position.copy(u.mag.userData.base).add(_m); u.mag.visible = !(t > off && t < back);
  return _h.copy(u.mag.position).add(_o.set(0, -0.045, 0));
}
const RELOADS = {
  // the empty magazine drops free on its own while the other hand is already reaching; the slide snaps shut
  sidearm(u, t, hand, r) {
    const fall = Math.max(0, t - 0.15) / 0.2, fresh = t > 0.36;
    r.set(0.06, -0.1, -0.4, 0.38, 0.4, -0.5 - hump(t, 0.1, 0.17, 0.2, 0.32) * 0.45);
    if (!fresh) { u.mag.position.copy(u.mag.userData.base).add(_o.set(fall * 0.04, -fall * fall * 0.75, fall * 0.05)); u.mag.rotation.x = u.mag.userData.rot.x + fall * 1.4; u.mag.visible = fall < 1; }
    else { track(_m, [[0.36, -0.18, -0.6, 0.22], [0.55, 0, -0.16, 0.035], [0.6, 0, -0.12, 0.028], [0.65, 0, 0, 0], [1, 0, 0, 0]], t); u.mag.position.copy(u.mag.userData.base).add(_m); u.mag.rotation.copy(u.mag.userData.rot); u.mag.visible = true; }
    r.shape = t > 0.1 && t < 0.74 ? 'wrap' : 'cup';
    const at = fresh ? _h.copy(u.mag.position).add(_o.set(0, -0.05, 0)) : _h.set(-0.18, -0.6, 0.22);
    hand.lerp(at, hump(t, 0.06, 0.22, 0.7, 0.82));
    setSlide(u, hump(t, 0.02, 0.05, 0.8, 0.815) * 0.05);
    r.kick = bump(t, 0.64, 0.1) + bump(t, 0.8, 0.09) * 0.8;
  },
  // bolt locked open, a clip of rounds thumbed straight down into the top
  carbine(u, t, hand, r) {
    r.set(0.09, -0.17, -0.46, 0.1, 0.42, -0.22); u.round.visible = t > 0.2 && t < 0.63;
    track(_m, [[0.2, -0.3, -0.45, 0.2], [0.36, -0.13, 0.12, 0.02], [0.45, -0.01, 0.165, -0.06], [0.5, 0, 0.15, -0.06], [0.62, 0, 0.035, -0.06], [1, 0, 0.035, -0.06]], t); u.round.position.copy(_m);
    setSlide(u, hump(t, 0.08, 0.14, 0.8, 0.82) * 0.085);
    if (t < 0.18) { r.shape = 'claw'; hand.lerp(_h.copy(u.rack).setZ(u.rack.z + seg(t, 0.08, 0.14) * 0.085), seg(t, 0.02, 0.08)); }
    else { r.shape = t < 0.72 ? 'claw' : u.hold.shape; hand.copy(u.rack).lerp(_h.copy(_m).add(_o.set(0, 0.05 + 0.02 * hump(t, 0.63, 0.66, 0.7, 0.75), 0)), seg(t, 0.18, 0.24)).lerp(_rest, seg(t, 0.72, 0.88)); }
    r.kick = bump(t, 0.6, 0.1) * 0.7 + bump(t, 0.8, 0.1);
  },
  // two magazines taped together: pull, flip over, back in, slap the bolt
  storm(u, t, hand, r) {
    r.set(0.1, -0.1, -0.46, 0.32, 0.38, -0.5);
    track(_m, [[0, 0, 0, 0], [0.14, 0, 0, 0], [0.24, 0, -0.2, 0.02], [0.32, -0.12, -0.2, 0.05], [0.5, -0.12, -0.2, 0.05], [0.59, 0, -0.19, 0.02], [0.67, 0, 0, 0], [1, 0, 0, 0]], t);
    u.mag.position.copy(u.mag.userData.base).add(_m); const flip = seg(t, 0.3, 0.5); u.mag.rotation.z = flip < 1 ? flip * Math.PI : 0; // the two ends match, so it lands where it started
    r.shape = t > 0.06 && t < 0.72 ? 'wrap' : t < 0.9 && t >= 0.72 ? 'claw' : u.hold.shape;
    hand.lerp(_h.copy(u.mag.position).add(_o.set(-0.01, -0.03, 0.01)), seg(t, 0.05, 0.13));
    const back = hump(t, 0.8, 0.85, 0.87, 0.885) * 0.075; setSlide(u, back);
    hand.lerp(_h.copy(u.rack).add(_o.set(0, -0.02, back)), seg(t, 0.7, 0.79)).lerp(_rest, seg(t, 0.89, 0.98));
    r.rz = lerpN(r.rz, -0.2, seg(t, 0.7, 0.8)); r.kick = bump(t, 0.66, 0.1) + bump(t, 0.87, 0.1) * 0.8;
  },
  // shells thumbed in one at a time from below, then a pump
  trench(u, t, hand, r) {
    const c = Math.max(0, Math.min(3.999, (t - 0.12) / 0.17)), n = c % 1, live = t > 0.12 && t < 0.8, away = 1 - seg(n, 0.08, 0.55), push = seg(n, 0.62, 0.85);
    r.set(0.12, -0.1, -0.5, 0.48, 0.4, -0.85);
    u.round.visible = live && n > 0.08 && n < 0.86;
    u.round.position.set(0, -0.055, -0.09).add(_h.set(-0.1 * away, -0.42 * away - 0.02 * (1 - push), 0.16 * away + 0.05 - push * 0.07));
    r.shape = t > 0.08 && t < 0.82 ? 'pinch' : u.hold.shape;
    hand.lerp(_h.copy(u.round.position).add(_o.set(0, -0.005, 0.02)), hump(t, 0.05, 0.13, 0.8, 0.85));
    r.pump = hump(t, 0.86, 0.9, 0.92, 0.95); r.kick = (live ? bump(n, 0.8, 0.2) * 0.35 : 0) + bump(t, 0.94, 0.06) * 0.6;
    r.rx = lerpN(r.rx, 0.2, seg(t, 0.8, 0.87)); r.rz = lerpN(r.rz, -0.2, seg(t, 0.8, 0.87));
  },
  // the speed reload: fresh magazine in hand first, the old one flicked away, palm on the bolt release
  ar7(u, t, hand, r) {
    const flick = hump(t, 0.24, 0.31, 0.34, 0.44), fly = Math.max(0, t - 0.3) / 0.22;
    r.set(0.11, -0.12, -0.48, 0.34, 0.4 - flick * 0.5, -0.5 - flick * 0.5);
    u.round.visible = t < 0.52; // the old magazine
    u.round.position.copy(u.mag.userData.base).add(_o.set(fly * 0.5, -fly * 0.1 - fly * fly * 0.7, fly * 0.1)); u.round.rotation.set(u.mag.userData.rot.x + fly * 3, 0, -fly * 4);
    track(_m, [[0, -0.3, -0.6, 0.2], [0.12, -0.3, -0.6, 0.2], [0.27, -0.15, -0.2, 0.08], [0.36, -0.13, -0.19, 0.07], [0.46, 0, -0.17, 0.04], [0.54, 0, 0, 0], [1, 0, 0, 0]], t);
    u.mag.visible = t > 0.12; u.mag.position.copy(u.mag.userData.base).add(_m);
    r.shape = t > 0.07 && t < 0.6 ? 'wrap' : t < 0.8 && t >= 0.6 ? 'claw' : u.hold.shape;
    hand.lerp(_h.copy(u.mag.position).add(_o.set(0, -0.045, 0)), seg(t, 0.03, 0.14));
    hand.lerp(_h.copy(u.rack).add(_o.set(-0.01 - 0.09 * (1 - seg(t, 0.66, 0.705)), 0.02, 0)), seg(t, 0.58, 0.66)).lerp(_rest, seg(t, 0.78, 0.93)); // winds up, then slaps
    setSlide(u, hump(t, 0.02, 0.06, 0.705, 0.72) * 0.06);
    r.rz = lerpN(r.rz, -0.35, seg(t, 0.56, 0.66)); r.kick = bump(t, 0.53, 0.1) + bump(t, 0.7, 0.11);
  },
  // open the feed cover, swap the ammunition box, lay the belt, slam it, charge it
  bulldog(u, t, hand, r) {
    r.set(0.12, -0.19, -0.5, 0.22, 0.42, -0.3);
    u.cover.rotation.x = -hump(t, 0.07, 0.14, 0.73, 0.765) * 1.15;
    const at = swapMag(u, t, hand, 0.2, 0.34, 0.38, 0.52), top = _rest.clone().set(-0.02, 0.13 + hump(t, 0.05, 0.14, 0.72, 0.765) * 0.08, 0.0);
    u.belt.forEach((b, i) => { b.visible = t < 0.2 || t > 0.58 + i * 0.022; });
    r.shape = t < 0.17 || (t > 0.68 && t < 0.95) ? 'claw' : t < 0.55 ? 'wrap' : t < 0.95 ? 'pinch' : u.hold.shape;
    const back = hump(t, 0.85, 0.89, 0.91, 0.925) * 0.09; setSlide(u, back);
    hand.lerp(top, seg(t, 0.01, 0.06)).lerp(at, seg(t, 0.14, 0.2));
    hand.lerp(_h.set(-0.09 + 0.09 * seg(t, 0.58, 0.68), 0.0 + 0.11 * seg(t, 0.58, 0.68), -0.1), seg(t, 0.53, 0.58)).lerp(top, seg(t, 0.68, 0.72)).lerp(_h.copy(u.rack).add(_o.set(0, 0, back)), seg(t, 0.78, 0.84)).lerp(_rest, seg(t, 0.93, 0.99));
    r.rx += hump(t, 0.18, 0.24, 0.5, 0.58) * 0.2; r.y += hump(t, 0.18, 0.24, 0.5, 0.58) * 0.07;
    r.kick = bump(t, 0.13, 0.05) * 0.4 + bump(t, 0.51, 0.06) * 0.8 + bump(t, 0.76, 0.07) * 1.2 + bump(t, 0.915, 0.05) * 0.7;
  },
  // drum swings out, six at once from a loader, wrist flick to close
  cannon(u, t, hand, r) {
    const open = hump(t, 0.12, 0.22, 0.73, 0.77), away = 1 - seg(t, 0.36, 0.56), push = seg(t, 0.57, 0.65), spent = t > 0.26 && t < 0.64;
    r.set(0.09, -0.1, -0.4, 0.5, 0.35, -0.1 - hump(t, 0.68, 0.72, 0.74, 0.8) * 0.5); r.rx += hump(t, 0.21, 0.25, 0.28, 0.34) * 0.5; // muzzle up to shake the empties out
    u.drum.position.copy(u.drum.userData.base).add(_h.set(-open * 0.1, -open * 0.012, 0)); u.drum.rotation.y = seg(t, 0.74, 0.94) * Math.PI * 4;
    u.round.position.set(-0.1, 0.008, 0.03).add(_h.set(-0.1 * away, -0.4 * away, 0.14 * away + 0.09 * (1 - push))); u.round.visible = t > 0.36 && t < 0.645;
    u.drum.children.forEach(c => { c.visible = !spent; });
    r.shape = t > 0.24 && t < 0.72 ? 'pinch' : 'cup';
    hand.lerp(_h.copy(u.round.position).add(_o.set(0, 0.012, 0.06)), hump(t, 0.24, 0.35, 0.66, 0.74));
    r.kick = bump(t, 0.21, 0.08) * 0.5 + bump(t, 0.765, 0.12) * 1.2;
  },
  // the trigger hand works the bolt: up, back, new magazine, forward, down
  longshot(u, t, hand, r) {
    r.set(0.05, -0.15, -0.44, 0.16, 0.24, 0.12);
    const lift = hump(t, 0.12, 0.16, 0.8, 0.84), back = hump(t, 0.17, 0.23, 0.73, 0.79) * 0.1; setSlide(u, back); for (const o of u.slide) o.rotation.z = lift * 0.75;
    const knob = _m.set(0.085 * Math.cos(lift * 0.75) + 0.012, 0.045 + 0.075 * Math.sin(lift * 0.75), 0.05 + back).clone();
    r.useRight = hump(t, 0.05, 0.11, 0.26, 0.33) + hump(t, 0.62, 0.7, 0.86, 0.94); r.right.copy(knob); r.rightShape = r.useRight > 0.4 ? 'pinch' : 'grip';
    const at = swapMag(u, t, hand, 0.3, 0.42, 0.46, 0.62); r.shape = t > 0.24 && t < 0.68 ? 'wrap' : u.hold.shape;
    hand.lerp(at, hump(t, 0.22, 0.3, 0.64, 0.76));
    const roll = hump(t, 0.24, 0.32, 0.62, 0.7); r.rx += roll * 0.28; r.rz -= roll * 0.5; r.y += roll * 0.05;
    r.kick = bump(t, 0.22, 0.07) * 0.5 + bump(t, 0.61, 0.09) * 0.8 + bump(t, 0.785, 0.07) * 0.6 + bump(t, 0.835, 0.07) * 0.6;
  },
  // break it open, two shells together, snapped shut one-handed
  boomstick(u, t, hand, r) {
    const open = hump(t, 0.12, 0.2, 0.74, 0.78), away = 1 - seg(t, 0.36, 0.56), push = seg(t, 0.57, 0.65), spent = t > 0.24 && t < 0.64, snap = hump(t, 0.7, 0.76, 0.78, 0.9);
    r.set(0.1, -0.13 + snap * 0.05, -0.48, 0.3 + snap * 0.35, 0.5, -0.25);
    u.hinge.rotation.x = -open * 0.62;
    u.round.rotation.x = -0.62; u.round.visible = t > 0.36 && t < 0.645;
    u.round.position.set(0, 0.075, 0.02).add(_h.set(-0.12 * away, -0.4 * away + 0.04 * (1 - push), 0.18 * away + 0.075 * (1 - push)));
    u.hinge.children.forEach(c => { if (c.material === MAT.brass) c.visible = !spent; });
    r.shape = t > 0.24 && t < 0.78 ? 'pinch' : u.hold.shape;
    hand.lerp(_h.copy(u.round.position).add(_o.set(0, 0.0, 0.05)), hump(t, 0.24, 0.35, 0.67, 0.72)).lerp(_h.set(-0.2, -0.3, 0.1), hump(t, 0.67, 0.72, 0.8, 0.86));
    r.kick = bump(t, 0.2, 0.1) * 0.6 + bump(t, 0.775, 0.13) * 1.3;
  },
  // unscrew the spent cell, screw in a live one, and hold on while it winds up
  ray(u, t, hand, r) {
    r.set(0.11, -0.09, -0.48, 0.42, 0.36, -0.55);
    const at = swapMag(u, t, hand, 0.2, 0.36, 0.42, 0.58); u.mag.rotation.y = hump(t, 0.1, 0.19, 0.6, 0.7) * Math.PI * 0.75;
    r.shape = t > 0.06 && t < 0.76 ? 'wrap' : u.hold.shape; hand.lerp(at, hump(t, 0.04, 0.1, 0.72, 0.84));
    const wind = hump(t, 0.72, 0.84, 0.88, 0.96); r.x += Math.sin(t * 420) * 0.004 * wind; r.y += Math.cos(t * 370) * 0.004 * wind;
    r.rx = lerpN(r.rx, 0.12, seg(t, 0.7, 0.82)); r.rz = lerpN(r.rz, -0.1, seg(t, 0.7, 0.82)); r.kick = bump(t, 0.57, 0.09) + bump(t, 0.69, 0.06) * 0.5 + bump(t, 0.88, 0.1) * 0.6;
  },
  // nothing to swap: three hard strokes on the pump and the chamber spins back up
  vortex(u, t, hand, r) {
    r.set(0.12, -0.1, -0.5, 0.3, 0.4, -0.4);
    const p = Math.max(0, Math.min(2.999, (t - 0.16) / 0.2)), stroke = t > 0.16 && t < 0.76 ? Math.sin(Math.min(1, (p % 1) / 0.9) * Math.PI) : 0;
    u.mag.position.copy(u.mag.userData.base).add(_o.set(0, -stroke * 0.12, 0));
    r.shape = t > 0.06 && t < 0.82 ? 'wrap' : u.hold.shape; hand.lerp(_h.copy(u.mag.position).add(_o.set(0, -0.03, 0)), hump(t, 0.04, 0.12, 0.8, 0.92));
    r.charge = seg(t, 0.16, 0.76) * (1 - seg(t, 0.86, 1)); r.kick = t < 0.78 && t > 0.2 ? bump(p % 1, 0.78, 0.22) * 0.7 : 0; r.y -= stroke * 0.012;
  },
};
_rp.set = function (x, y, z, rx, ry, rz) { this.x = x; this.y = y; this.z = z; this.rx = rx; this.ry = ry; this.rz = rz; };
// moves the gun's parts, puts the left hand's place in `hand`, and returns where the gun itself should be
function reloadPose(mdl, t, hand) {
  const u = mdl.userData, r = _rp;
  r.k = seg(t, 0, 0.1) * (1 - seg(t, 0.9, 1)); r.kick = r.pump = r.charge = r.useRight = 0; r.shape = u.hold.shape; r.rightShape = 'grip';
  hand.copy(u.hold.left); _rest.copy(u.hold.left);
  RELOADS[u.key](u, t, hand, r);
  if (r.shape === 'cup') r.shape = 'wrap';
  hand.lerp(u.hold.left, seg(t, 0.93, 1)).multiplyScalar(VM_SCALE);
  return r;
}
const NOTILT = [0, 0, 0];
function updateViewmodel(dt) {
  const P = player, s = curSlot(), d = s && wDef(s), mdl = vmModel;
  const sp = Math.hypot(P.vel.x, P.vel.z);
  // weapon sway follows how fast you turn
  let dyaw = P.yaw - P.lastYaw, dpitch = P.pitch - P.lastPitch;
  P.lastYaw = P.yaw; P.lastPitch = P.pitch;
  if (Math.abs(dyaw) > 1) dyaw = 0;
  P.swayX = lerpN(P.swayX, Math.max(-0.05, Math.min(0.05, dyaw * 0.6)), Math.min(1, dt * 10));
  P.swayY = lerpN(P.swayY, Math.max(-0.05, Math.min(0.05, dpitch * 0.6)), Math.min(1, dt * 10));
  // aiming puts the gun's sight line exactly on the centre of the screen
  if (mdl) { const sg = mdl.userData.sight; _adsT.set(-sg.x * VM_SCALE, -sg.y * VM_SCALE + 0.0015, -0.27 - sg.z * VM_SCALE); } else _adsT.copy(_adsP);
  const target = _vmT.copy(mdl ? mdl.userData.hold.hip : _hip).lerp(_adsT, P.ads);
  const steady = 1 - P.ads * 0.92;
  const bobA = (1 - P.ads * 0.85) * Math.min(1, sp / 4) * (P.sprinting ? 1.8 : 1);
  target.x += Math.cos(P.bob) * 0.012 * bobA + P.swayX * steady;
  target.y += Math.abs(Math.sin(P.bob)) * 0.014 * bobA - P.swayY * steady;
  let rx = 0, ry = P.swayX * 1.5 * steady, rz = -P.swayX * 2 * steady;
  if (P.sprinting) { target.x += 0.06; target.y -= 0.06; ry += 0.65; rx -= 0.3; rz += Math.sin(P.bob) * 0.06; }
  // gun ducks out of view for the knife or a drink
  const lowerGoal = P.drink || P.meleeT > 0 ? 1 : 0;
  P.vmLower = lerpN(P.vmLower, lowerGoal, Math.min(1, dt * (lowerGoal ? 22 : 9)));
  target.y -= P.vmLower * 0.55; rx -= P.vmLower * 0.6;
  // left hand follows the foregrip unless a reload moves it
  const hold = mdl && mdl.userData.hold; let shape = hold && hold.shape, busy = 0, rightTo = null;
  if (mdl) _lt.copy(hold.left).multiplyScalar(VM_SCALE);
  if (P.reloadT > 0 && mdl) {
    const r = reloadPose(mdl, 1 - P.reloadT / P.reloadDur, _lt);
    target.lerp(_tmp.set(r.x, r.y, r.z), r.k);
    rx = rx * (1 - r.k) + r.rx * r.k + r.kick * 0.12; ry = ry * (1 - r.k) + r.ry * r.k; rz = rz * (1 - r.k) + r.rz * r.k;
    target.y += r.kick * 0.022; P.rlPump = r.pump; P.rlCharge = r.charge;
    if (r.shape !== shape) busy = 1; shape = r.shape; if (r.useRight > 0) rightTo = r;
  } else { P.rlPump = P.rlCharge = 0; if (mdl) resetReloadParts(mdl); }
  // shotgun pump after every shot
  if (mdl && mdl.userData.pump) {
    const pump = mdl.userData.pump, prog = P.fireT > 0 ? 1 - P.fireT / P.lastFireDur : 1;
    const back = P.reloadT > 0 ? P.rlPump : P.fireT > 0 && prog > 0.15 ? Math.sin(Math.min(1, (prog - 0.15) / 0.75) * Math.PI) : 0;
    pump.position.z = pump.userData.base.z + back * 0.14;
    _lt.z += back * 0.14 * VM_SCALE;
    if (!P.pumpEjected && prog > 0.5 && P.reloadT <= 0) { P.pumpEjected = true; shells.eject(true); }
  }
  if (mdl) {
    armL.position.lerp(_lt, Math.min(1, dt * 40)); setHand(armL, shape);
    // each gun has its own angle for the supporting hand; it straightens when the hand is busy with something else
    const e = Math.min(1, dt * 22), T = busy ? NOTILT : hold.tilt, w = busy ? 1 : hold.wide;
    armL.rotation.set(lerpN(armL.rotation.x, T[0], e), lerpN(armL.rotation.y, T[1], e), lerpN(armL.rotation.z, T[2], e)); armL.scale.x = lerpN(armL.scale.x, 0.55 * w, e);
    _tmp.copy(hold.right); if (rightTo) _tmp.lerp(rightTo.right, rightTo.useRight);
    armR.position.lerp(_tmp.multiplyScalar(VM_SCALE), Math.min(1, dt * 40)); setHand(armR, rightTo ? rightTo.rightShape : 'grip'); armR.rotation.x = lerpN(armR.rotation.x, rightTo ? hold.slant * (1 - rightTo.useRight) : hold.slant, e);
  }
  if (P.swapT > 0) { target.y -= P.swapT * 0.8; rx -= P.swapT * 1.4; }
  target.z += P.recoil * 0.07; rx += P.recoil * 0.14 * (1 - P.ads * 0.75); target.y -= P.recoil * 0.01 * P.ads;
  if (mdl && mdl.userData.orb) {
    const pw = Math.max(P.vortexPow || 0, P.rlCharge || 0), cap = (s && s.captured) || 0;
    mdl.userData.orb.scale.setScalar(1 + cap * 0.45 + pw * 0.35 + Math.sin(state.time * 20) * 0.08 * pw);
    mdl.userData.spin.rotation.z += dt * (1.5 + pw * 30);
    target.x += (rnd() - 0.5) * 0.006 * pw; target.y += (rnd() - 0.5) * 0.006 * pw;
  }
  vmRoot.position.lerp(target, Math.min(1, dt * 18));
  vmRoot.rotation.set(rx, ry, rz);
  const scoped = !!(d && d.zoom) && P.ads > 0.85;
  setStyle($('scope'), 'display', scoped ? 'block' : 'none');
  vmGun.visible = !!s && !P.downed && !P.out && P.vmLower < 0.97 && !scoped;
  // knife slash (with a little camera roll into the swing)
  let roll = -P.strafe * 0.018, pitchOff = 0;
  if (P.meleeT > 0) {
    const t = 1 - P.meleeT / 0.55; vmKnife.visible = true;
    keyframe(vmKnife, KNIFE_FRAMES, t);
    roll += Math.sin(Math.min(1, t / 0.5) * Math.PI) * 0.06;
  } else vmKnife.visible = false;
  // drinking a tonic
  if (P.drink) {
    const t = P.drink.t / P.drink.dur;
    vmBottle.visible = bottleArm.visible = t < 0.97;
    keyframe(vmBottle, DRINK_FRAMES, t);
    if (t > 0.33 && t < 0.74) vmBottle.position.y += Math.sin(P.drink.t * 14) * 0.004;
    bottleArm.position.copy(vmBottle.position).add(_tmp.set(0.006, -0.015, 0.015));
    bottleArm.rotation.set(0, 0, vmBottle.rotation.z * 0.3);
    const tilt = t > 0.2 && t < 0.88 ? Math.sin(Math.min(1, (t - 0.2) / 0.68) * Math.PI) : 0;
    pitchOff += tilt * 0.14;
  } else { vmBottle.visible = bottleArm.visible = false; }
  P.viewRoll = lerpN(P.viewRoll, roll, Math.min(1, dt * 8));
  P.viewPitch = lerpN(P.viewPitch, pitchOff, Math.min(1, dt * 6));
  // muzzle flash
  flashT -= dt; vmFlash.visible = flashT > 0;
  if (vmFlash.visible) { vmFlash.material.rotation = rnd() * 6; vmFlash.scale.setScalar(0.18 + rnd() * 0.1); }
  muzzleLight.intensity = Math.max(0, muzzleLight.intensity - dt * 120);
  shells.update(dt);
  // animated skins: energy runs along the Forged circuits, the Ascended cracks shimmer
  SKIN_TEX.voidGlow.offset.y += dt * 0.25; SKIN_TEX.moltenGlow.offset.x += dt * 0.08;
  SKINS[2].metal.emissiveIntensity = 1.4 + Math.sin(state.time * 5) * 0.35;
}

function updateWorld(dt) {
  // flicker lights
  for (const l of roomLights) {
    const b = l.userData.base;
    const t = state.time * 7 + l.position.x; // fire breathes, it doesn't blink
    l.intensity = b * (0.9 + Math.sin(t) * 0.05 + Math.sin(t * 2.7) * 0.04 + Math.sin(t * 6.1) * 0.025);
  }
  updateFires(dt);
  boomLight.intensity = Math.max(0, boomLight.intensity - dt * 80);
  // doors sink away
  for (const d of doors) if (d.open && d.mesh.parent) {
    d.anim += dt; d.mesh.position.y = -d.anim * 2.5;
    if (d.anim > 1.4) level.remove(d.mesh);
  }
  // crate
  const c = crate;
  if (c.state === 'spinning') {
    c.lidPivot.rotation.x = Math.max(c.lidPivot.rotation.x - dt * 4, -1.9);
    c.t -= dt; c.cycleT -= dt;
    c.holder.position.y = 1.0 + Math.min(1, (3.4 - c.t) / 2) * 0.6;
    if (c.cycleT <= 0) { c.cycleT = 0.08 + (3.4 - c.t) * 0.06; showCrateModel(pick(BOX_POOL)); }
    if (c.t <= 0) { c.state = 'ready'; c.t = 10; showCrateModel(c.key); }
  } else if (c.state === 'ready') {
    c.t -= dt; c.holder.position.y = 1.6 - (1 - c.t / 10) * 0.6;
    if (c.t <= 0) c.close();
  } else {
    c.lidPivot.rotation.x = Math.min(0, c.lidPivot.rotation.x + dt * 3);
  }
  c.holder.rotation.y = c.state === 'idle' ? 0 : Math.sin(state.time * 1.5) * 0.3;
  c.glow.material.opacity = 0.32 + Math.sin(state.time * 3) * 0.1;
  // forge
  if (forge.state === 'working') {
    forge.t -= dt; forge.glowMat.color.setRGB(1, 0.35 + rnd() * 0.3, 0.05);
    if (rnd() < 0.3) particles.emit(_v.copy(forge.holder.getWorldPosition(_v2)), 3, 0xffaa33, 4, 0.5, 9, 1);
    forge.holder.position.z = 0.1 - Math.min(1, (3.2 - forge.t) / 0.6) * 0.5 + Math.max(0, 0.6 - forge.t) * 0.85;
    if (forge.t <= 0) {
      forge.state = 'ready'; forge.holder.clear();
      const m = gunModel(forge.slot.key, forge.slot.forged); m.scale.setScalar(2.2); m.rotation.y = Math.PI / 2; forge.holder.add(m);
      forge.holder.position.z = 0.1;
    }
  } else forge.glowMat.color.set(state.power ? 0xff5a10 : 0x441800);
  // power-ups
  for (let i = powerups.length - 1; i >= 0; i--) {
    const pu = powerups[i]; pu.t -= dt;
    const u = pu.sprite.userData;
    pu.sprite.position.y = 1.0 + Math.sin(state.time * 3 + i) * 0.12;
    u.ring.position.y = -0.97 - (pu.sprite.position.y - 1.0);
    u.spin.rotation.y += dt * 2.2;
    u.halo.material.opacity = 0.6 + Math.sin(state.time * 6) * 0.2;
    u.ring.scale.setScalar(1 + Math.sin(state.time * 4) * 0.12);
    if (u.spark) u.spark.scale.setScalar(0.22 + rnd() * 0.18);
    pu.sprite.visible = pu.t < 6 ? Math.sin(state.time * (pu.t < 3 ? 30 : 16)) > -0.3 : true;
    if (rnd() < dt * 12) particles.emit(_v.set(pu.sprite.position.x + (rnd() - 0.5) * 0.6, 0.3, pu.sprite.position.z + (rnd() - 0.5) * 0.6), 1, u.col, 0.4, 1.2, -1.5, 0.2);
    if (net.guest) continue; // the host says who picked it up and when it's gone
    const who = ctxs.find(c => !c.player.downed && !c.player.out && Math.hypot(pu.sprite.position.x - c.player.pos.x, pu.sprite.position.z - c.player.pos.z) < 1.3);
    if (who) {
      withCtx(who, () => collectPowerup(pu)); scene.remove(pu.sprite); disposeMaterials(pu.sprite); powerups.splice(i, 1); continue;
    }
    if (pu.t <= 0) { scene.remove(pu.sprite); disposeMaterials(pu.sprite); powerups.splice(i, 1); }
  }
  state.instaT = Math.max(0, state.instaT - dt);
  state.doubleT = Math.max(0, state.doubleT - dt);
}

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------
// ---- draw-call batching: static pieces sharing a material become one mesh ----
// texture boxes at real-world scale instead of stretching one image over each face
function tileUV(g, m, how) {
  if (how === 'bay') return;
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, ox = rnd(), oy = rnd();
  g.computeBoundingBox(); const s = g.boundingBox.getSize(new THREE.Vector3()), long = s.x >= s.y && s.x >= s.z ? 0 : s.y >= s.z ? 1 : 2;
  for (let i = 0; i < p.count; i++) {
    const a = [p.getX(i), p.getY(i), p.getZ(i)], k = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))], ax = k[0] > k[1] && k[0] > k[2] ? 0 : k[1] > k[2] ? 1 : 2;
    if (how === 'bay2') { uv.setXY(i, (ax === 0 ? a[2] : a[0]) / CELL, (ax === 1 ? a[2] : a[1]) / WALL_H); continue; }
    let u = (ax + 1) % 3, v = (ax + 2) % 3; if (v === long) [u, v] = [v, u]; if (how === 'metre' && ax !== 1 && v !== 1) [u, v] = [v, u];
    const k2 = how === 'metre' ? 1 / 3 : 1; uv.setXY(i, a[u] * k2 + ox, a[v] * k2 + oy);
  }
}
function mergeInto(meshes, parent) {
  parent.updateWorldMatrix(true, true);
  // the level is split into 21 m blocks so whatever is off screen is skipped
  const inv = parent.matrixWorld.clone().invert(), rel = new THREE.Matrix4(), byMat = new Map(), at = new THREE.Vector3();
  const block = v => Math.max(0, Math.min(3, Math.floor(v / 21)));
  for (const m of meshes) {
    m.updateWorldMatrix(true, false);
    let g = m.geometry.clone();
    const how = m.material.userData.tile;
    if (how && !m.userData.tiled) tileUV(g, m, how);
    g.applyMatrix4(rel.multiplyMatrices(inv, m.matrixWorld));
    if (how === 'bay') tileUV(g, m, 'bay2');
    at.setFromMatrixPosition(m.matrixWorld);
    const key = m.material.uuid + (parent === level ? block(at.x) + ',' + block(at.z) : '');
    if (!byMat.has(key)) byMat.set(key, [m.material]);
    byMat.get(key).push(g);
  }
  for (const m of meshes) m.removeFromParent();
  for (const [mat, ...geos] of byMat.values()) {
    const mesh = new THREE.Mesh(THREE.mergeGeometries(geos, false), mat);
    geos.forEach(g => g.dispose());
    mesh.receiveShadow = !mat.isMeshBasicMaterial; mesh.castShadow = HIGH && parent !== level; parent.add(mesh); // fixed trim hugs the walls, its shadows aren't worth a second pass
  }
}
// ---------------------------------------------------------------------------
// The keep: stone footings, timber framing, torches, banners, stores in the corners
// ---------------------------------------------------------------------------
const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa040 });
{
  // the layout must match on every player's computer, so this block rolls its own repeatable dice
  let seed = 20261224; const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const still = m => { m.userData.static = true; return m; };
  const busy = (x, z, r) => interactables.some(i => Math.hypot(i.pos.x - x, i.pos.z - z) < r) || WRITING.some(w => Math.hypot(toW(w.x) + w.dir[0] * 1.6 - x, toW(w.y) + w.dir[1] * 1.6 - z) < r);
  const inside = (x, y) => { const c = cellAt(x, y); return c === '.' || c === 'P' || isProp(c); };
  const posts = new Set(), free = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!inside(x, y)) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (cellAt(x + dx, y + dy) !== '#') continue;
      const wx = toW(x) + dx * CELL / 2, wz = toW(y) + dy * CELL / 2, ry = dx ? Math.PI / 2 : 0; // middle of the wall face
      const box = (w, h, d, mat, along, yy) => { const m = still(addBox(level, w, h, d, mat, wx + (dx ? 0 : along), yy, wz + (dx ? along : 0))); m.rotation.y = ry; return m; };
      box(CELL, 0.34, 0.18, MAT.stone, 0, 0.17);
      box(CELL, 0.2, 0.2, MAT.oak, 0, WALL_H - 0.24); box(CELL, 0.13, 0.12, MAT.oak, 0, 1.04);
      for (const e of [-1, 1]) {
        const px = wx + (dx ? 0 : e * CELL / 2), pz = wz + (dx ? e * CELL / 2 : 0), key = px.toFixed(1) + ',' + pz.toFixed(1);
        if (!posts.has(key)) { posts.add(key); still(addBox(level, 0.22, WALL_H - 0.3, 0.22, MAT.oak, px, WALL_H / 2 + 0.15, pz)); }
      }
      const cx = wx - dx * 0.6, cz = wz - dy * 0.6;
      if (busy(cx, cz, 1.9) || isProp(cellAt(x, y))) continue;
      if (rnd() < 0.35) for (const e of rnd() < 0.5 ? [-1, 1] : [rnd() < 0.5 ? -1 : 1]) box(0.15, 2.05, 0.1, MAT.oak, e * 0.83, 1.95).rotation.set(0, ry, e * (dx ? -1 : 1) * 0.6, 'YXZ');
      free.push({ x: wx, z: wz, dx, dy, ry: yawFor(-dx, -dy) });
    }
  }
  // torches and painted banners share out the free wall faces, never too close together
  const placed = [], far = (f, r) => placed.every(p => Math.hypot(p.x - f.x, p.z - f.z) > r);
  const halo = new THREE.MeshBasicMaterial({ map: emberTex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.55 });
  const wash = new THREE.PlaneGeometry(2.8, 2.8), tip = new THREE.PlaneGeometry(0.75, 0.95);
  const local = (f, lx, y, lz) => new THREE.Vector3(lx, y, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), f.ry).add(new THREE.Vector3(f.x, 0, f.z));
  const hang = (f, geo, mat, lx, y, lz, rx = 0) => { const m = still(new THREE.Mesh(geo, mat)); m.position.copy(local(f, lx, y, lz)); m.rotation.set(rx, f.ry, 0, 'YXZ'); level.add(m); return m; };
  for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [free[i], free[j]] = [free[j], free[i]]; }
  let torches = 0, flags = 0;
  const banner = ['#7a2018', '#2c4466', '#5a5a2a'].map(col => {
    const c = makeCanvas(128, 256), g = c.getContext('2d');
    g.beginPath(); g.moveTo(0, 0); g.lineTo(128, 0); g.lineTo(128, 256); g.lineTo(96, 214); g.lineTo(64, 252); g.lineTo(32, 214); g.lineTo(0, 256); g.fillStyle = col; g.fill(); g.globalCompositeOperation = 'source-atop';
    g.fillStyle = '#c8a860'; g.fillRect(7, 0, 5, 256); g.fillRect(116, 0, 5, 256);
    g.beginPath(); g.moveTo(64, 60); g.quadraticCurveTo(92, 104, 64, 128); g.quadraticCurveTo(36, 104, 64, 60); g.fill(); g.fillRect(56, 134, 16, 46); g.fillRect(44, 180, 40, 7); // the last light: a single candle
    for (let k = 0; k < 9; k++) { const a = Math.PI * (1 + k / 8); g.save(); g.translate(64, 100); g.rotate(a); g.fillRect(34, -1.5, 10, 3); g.restore(); }
    for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(20,12,6,${rnd() * 0.2})`; g.fillRect(rnd() * 128, rnd() * 256, 1 + rnd() * 2, 1 + rnd() * 9); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return lit({ map: t, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95 });
  });
  const cloth3 = new THREE.PlaneGeometry(0.85, 1.7, 8, 6);
  { const a = cloth3.attributes.position; for (let i = 0; i < a.count; i++) a.setZ(i, Math.sin(a.getX(i) * 14) * 0.022 * (1 - a.getY(i))); cloth3.computeVertexNormals(); }
  for (const f of free) {
    if (torches < 14 && far(f, 7)) {
      torches++; placed.push(f);
      hang(f, boxGeo(0.12, 0.3, 0.04), MAT.darkMetal, 0, 1.75, 0.09); hang(f, torus(0.055, 0.012, 5, 14), MAT.darkMetal, 0, 1.92, 0.24, Math.PI / 2 - 0.35);
      hang(f, cyl(0.04, 0.026, 0.62, 9), MAT.wood, 0, 1.86, 0.2, 0.35); hang(f, flameGeo, flameMat, 0, 2.21, 0.31).scale.set(0.05, 0.075, 0.05);
      hang(f, wash, halo, 0, 2.2, 0.12); hang(f, tip, halo, 0, 2.3, 0.34);
    } else if (flags < 9 && far(f, 4.5)) {
      flags++; placed.push(f); hang(f, cloth3, banner[flags % 3], 0, 1.95, 0.15); hang(f, cyl(0.018, 0.018, 1.0, 7), MAT.oak, 0, 2.8, 0.15).rotation.set(0, f.ry, Math.PI / 2, 'YXZ');
    }
  }
  // barrels, sacks and crates in the quiet corners
  const barrel = new THREE.LatheGeometry([[0, 0], [0.24, 0], [0.29, 0.2], [0.31, 0.42], [0.29, 0.64], [0.24, 0.84], [0.22, 0.84], [0.22, 0.8], [0, 0.8]].map(([a, b]) => new THREE.Vector2(a, b)), 18);
  const sack = new THREE.SphereGeometry(0.3, 14, 10); { const a = sack.attributes.position; for (let i = 0; i < a.count; i++) { const y = a.getY(i); a.setY(i, y * (y > 0 ? 1.25 : 0.8)); if (y > 0.2) { a.setX(i, a.getX(i) * 0.6); a.setZ(i, a.getZ(i) * 0.6); } } sack.computeVertexNormals(); }
  const linen = lit({ matte: true, ...ART.cloth('#a48f68', 0, HIGH) }), stave = lit({ ...SURF.wood, matte: true });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!isFloor(x, y)) continue;
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      if (cellAt(x + sx, y) !== '#' || cellAt(x, y + sy) !== '#') continue;
      const ox = toW(x) + sx * 0.98, oz = toW(y) + sy * 0.98;
      if (busy(ox, oz, 1.7)) continue;
      const kind = rnd();
      if (kind < 0.55) {
        staticMesh(barrel, stave, ox, 0, oz).rotation.y = rnd() * 6;
        for (const [by, r] of [[0.12, 0.275], [0.3, 0.306], [0.56, 0.304], [0.73, 0.272]]) staticMesh(torus(r, 0.012, 4, 22), MAT.darkMetal, ox, by, oz).rotation.x = Math.PI / 2;
        if (kind < 0.2) { staticMesh(cyl(0.022, 0.024, 0.13, 7), waxMat, ox + 0.08, 0.86, oz); staticMesh(flameGeo, flameMat, ox + 0.08, 0.95, oz).scale.setScalar(0.016); }
      } else if (kind < 0.8) { staticMesh(sack, linen, ox, 0.22, oz).rotation.y = rnd() * 6; staticMesh(sack, linen, ox - sx * 0.12, 0.2, oz - sy * 0.45).rotation.y = rnd() * 6; }
      else { still(addBox(level, 0.62, 0.5, 0.55, MAT.wood, ox, 0.25, oz)).rotation.y = rnd() * 0.4; still(addBox(level, 0.42, 0.34, 0.4, MAT.oak, ox, 0.67, oz)).rotation.y = rnd(); }
      obstacles.push([ox, oz, 0.3]);
    }
  }
  // soft contact shadow where floor and ceiling meet the walls, painted once instead of computed per frame
  const k = 12, c = makeCanvas(W * k, H * k), g = c.getContext('2d'), img = g.createImageData(W * k, H * k);
  for (let py = 0; py < H * k; py++) for (let px = 0; px < W * k; px++) {
    const fx = (px + 0.5) / k, fy = (py + 0.5) / k, cx = fx | 0, cy = fy | 0; let d = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const ch = cellAt(cx + i, cy + j); if (ch !== '#' && !isProp(ch) && ch !== 'w') continue; d = Math.min(d, Math.hypot(Math.max(cx + i - fx, 0, fx - cx - i - 1), Math.max(cy + j - fy, 0, fy - cy - j - 1))); }
    img.data[(py * W * k + px) * 4 + 3] = 175 * Math.exp(-d * 5);
  }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c);
  const ao = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1 }), plane = new THREE.PlaneGeometry(W * CELL, H * CELL);
  const lowAO = new THREE.Mesh(plane, ao); lowAO.rotation.x = -Math.PI / 2; lowAO.position.set(W * CELL / 2, 0.006, H * CELL / 2); lowAO.renderOrder = -2; level.add(lowAO);
}
{
  // props that stay separate meshes get the same real-world texture scale
  level.traverse(o => { const how = o.isMesh && !o.isInstancedMesh && !o.userData.static && o.material.userData?.tile; if (how && how !== 'bay') { o.geometry = o.geometry.clone(); tileUV(o.geometry, o, how); o.userData.tiled = true; } });
  const statics = [];
  level.traverse(o => { if (o.isMesh && o.userData.static) statics.push(o); });
  mergeInto(statics, level);
  for (const d of doors) mergeInto(d.mesh.children.filter(o => o.isMesh), d.mesh);
  plankIM = new THREE.InstancedMesh(boxGeo(1.95, 0.2, 0.07), MAT.wood, windows.length * 6);
  plankIM.frustumCulled = false; plankIM.castShadow = HIGH; plankIM.receiveShadow = true;
  windows.forEach((w, wi) => {
    w.plankBase = wi * 6;
    w.plankMats = w.planks.map(pl => { pl.updateWorldMatrix(true, false); const m = pl.matrixWorld.clone(); pl.removeFromParent(); return m; });
  });
  level.add(plankIM);
}
windows.forEach(setBoards);
setMachinePower(false);
// ---------------------------------------------------------------------------
// Players: everything that belongs to one player lives in a context; the module-level
// variables (player, camera, pad, viewmodel rig, HUD suffix...) point at the active one
// ---------------------------------------------------------------------------
const ctxs = [];
let ctx = null;
function saveCtx(c) {
  c.player = player; c.camera = camera; c.pad = pad; c.keys = keys; c.hs = HS;
  c.mouseDown = mouseDown; c.mouseClicked = mouseClicked; c.adsHeld = adsHeld; c.interactHeld = interactHeld;
  c.currentInteract = currentInteract; c.perksDirty = perksDirty; c.hitT = hitT; c.flashA = flashA;
  c.rigGroup = rigGroup; c.vmRoot = vmRoot; c.vmGun = vmGun; c.armR = armR; c.armL = armL; c.vmKnife = vmKnife; c.vmBottle = vmBottle;
  c.bottleMat = bottleMat; c.bottleLabel = bottleLabel; c.bottleArm = bottleArm; c.shells = shells; c.vmFlash = vmFlash;
  c.vmModel = vmModel; c.flashT = flashT; c.muzzleLight = muzzleLight;
}
function loadCtx(c) {
  player = c.player; camera = c.camera; pad = c.pad; keys = c.keys; HS = c.hs;
  mouseDown = c.mouseDown; mouseClicked = c.mouseClicked; adsHeld = c.adsHeld; interactHeld = c.interactHeld;
  currentInteract = c.currentInteract; perksDirty = c.perksDirty; hitT = c.hitT; flashA = c.flashA;
  rigGroup = c.rigGroup; vmRoot = c.vmRoot; vmGun = c.vmGun; armR = c.armR; armL = c.armL; vmKnife = c.vmKnife; vmBottle = c.vmBottle;
  bottleMat = c.bottleMat; bottleLabel = c.bottleLabel; bottleArm = c.bottleArm; shells = c.shells; vmFlash = c.vmFlash;
  vmModel = c.vmModel; flashT = c.flashT; muzzleLight = c.muzzleLight;
}
function enter(c) { if (c === ctx || !c) return; saveCtx(ctx); loadCtx(c); ctx = c; }
function withCtx(c, fn) { const prev = ctx; enter(c); try { return fn(); } finally { enter(prev); } }
ctxs.push(ctx = { idx: 0 }); saveCtx(ctx);

// a simple soldier so players can see each other, with a name tag that turns into a revive marker
function tagTex(text, color) {
  const c = makeCanvas(256, 64), g = c.getContext('2d');
  g.font = 'bold 40px "Trebuchet MS", sans-serif'; g.textAlign = 'center'; g.lineWidth = 6; g.strokeStyle = '#000';
  g.strokeText(text, 128, 46); g.fillStyle = color; g.fillText(text, 128, 46);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function makeAvatar(i, name) {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const coat = cloth(['#6a7040', '#3c5878', '#8a6428', '#6a4a72'][i], 0), dark = cloth('#3a3430', 0), skin = lit({ color: 0xb88a68, vertexColors: true });
  const add = (geo, mat, x, y, z = 0, rx = 0, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, 0, 'YXZ'); fig.add(m); return m; };
  const fig = new THREE.Group(); fig.rotation.y = Math.PI; body.add(fig); // figures are modelled facing +z, players look down -z
  add(ZG.leg, dark, -0.11, 0.88); add(ZG.leg, dark, 0.11, 0.88); add(ZG.torso, coat, 0, 0.88);
  add(ZG.wandererHead, skin, 0, 1.68); add(ZG.hood, coat, 0, 1.68);
  add(ZG.arm, [coat, skin], -0.3, 1.56, 0, -1.35, 0.35); add(ZG.arm, [coat, skin], 0.3, 1.56, 0, -1.45, -0.5);
  addBox(body, 0.05, 0.1, 0.7, MAT.gunMetal, 0.08, 1.46, -0.62);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex(name || 'P' + (i + 1), PLAYER_COLORS[i]), depthTest: false, transparent: true }));
  tag.scale.set(0.9, 0.22, 1); tag.position.y = 2.35; tag.renderOrder = 5; root.add(tag);
  const help = tagTex(name ? 'REVIVE' : 'REVIVE P' + (i + 1), '#ff5050');
  const muzzle = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); muzzle.position.set(0.08, 1.48, -1.05); muzzle.scale.setScalar(0.55); muzzle.visible = false; body.add(muzzle);
  root.traverse(o => { if (o.isMesh) o.castShadow = HIGH; });
  scene.add(root);
  return { root, body, tag, normal: tag.material.map, help, muzzle };
}
function retag(c) { const A = c.avatar, on = A.tag.material.map === A.normal; A.normal.dispose(); A.normal = tagTex(c.name, PLAYER_COLORS[c.idx]); if (on) A.tag.material.map = A.normal; }
function updateAvatar(c) {
  const A = c.avatar, P = c.player;
  A.root.visible = !P.out;
  A.root.position.set(P.pos.x, 0, P.pos.z); A.root.rotation.y = P.yaw;
  A.body.rotation.x = P.downed ? -1.35 : 0; A.body.position.y = P.downed ? 0.3 : 0;
  A.body.position.z = P.downed ? 0.9 : 0;
  const map = P.downed && !P.selfRevive ? A.help : A.normal;
  if (A.tag.material.map !== map) { A.tag.material.map = map; A.tag.material.needsUpdate = true; }
  A.tag.position.y = P.downed ? 1.0 : 2.35;
  A.tag.scale.set(P.downed ? 1.6 : 0.9, P.downed ? 0.4 : 0.22, 1);
}

// copy every CSS rule that names a HUD element so the second HUD looks the same
function cloneHud() {
  const h1 = $('hud'), h2 = h1.cloneNode(true), ids = new Set(['hud']);
  h1.querySelectorAll('[id]').forEach(e => ids.add(e.id));
  h2.id = 'hud_2'; h2.querySelectorAll('[id]').forEach(e => { e.id += '_2'; });
  h1.classList.add('p1'); h2.classList.add('p2');
  h1.after(h2);
  const sheet = document.styleSheets[0], add = [];
  for (const r of sheet.cssRules) {
    if (!r.selectorText) continue;
    const sel = r.selectorText.replace(/#([\w-]+)/g, (m, id) => ids.has(id) ? '#' + id + '_2' : m);
    if (sel !== r.selectorText) add.push(sel + ' { ' + r.style.cssText + ' }');
  }
  for (const rule of add) sheet.insertRule(rule, sheet.cssRules.length);
  h2.style.display = h1.style.display;
}
let split = false;
function setupSplit() {
  if (ctxs.length > 1) return;
  split = true;
  document.body.classList.add('split');
  cloneHud();
  const cam = new THREE.PerspectiveCamera(75, 1, 0.05, 200); scene.add(cam);
  const fl = new THREE.SpotLight(0xffdcae, 14, 34, 0.66, 1, 0.75); fl.position.set(0.3, -0.3, 0.1); cam.add(fl);
  const ft = new THREE.Object3D(); ft.position.set(0, -0.2, -5); cam.add(ft); fl.target = ft;
  const ml = new THREE.PointLight(0xffc070, 0, 10, 1.5); ml.position.set(0.2, -0.1, -0.8); cam.add(ml);
  const p2 = makePlayer(); p2.yaw = player.yaw;
  p2.pos.copy(player.pos).add(new THREE.Vector3(0, 0, 1.2)); collide(p2.pos, 0.35, 'p');
  const c2 = { idx: 1, hs: '_2', player: p2, camera: cam, pad: newPad(), keys: {}, mouseDown: false, mouseClicked: false, adsHeld: false, interactHeld: false,
    currentInteract: null, perksDirty: true, hitT: 0, flashA: 0, muzzleLight: ml, ...buildRig() };
  c2.pad.active = true;
  ctxs.push(c2);
  withCtx(c2, () => { giveWeapon('sidearm', false); player.weapons[0].reserve = 32; });
  for (const c of ctxs) c.avatar = makeAvatar(c.idx);
  assignPads();
}
// player 2 always plays on a controller; with two controllers player 1 gets the first one as well as the keyboard
function assignPads() {
  if (!split) return;
  const idx = (navigator.getGamepads ? [...navigator.getGamepads()] : []).filter(g => g && g.connected).map(g => g.index);
  ctxs[0].pad.slot = idx.length >= 2 ? idx[0] : null;
  ctxs[1].pad.slot = idx.length >= 2 ? idx[1] : idx.length ? idx[0] : null;
}
function renderSplit(showVm) {
  const w = innerWidth, h = innerHeight / 2;
  renderer.setScissorTest(true);
  for (const c of ctxs) {
    enter(c);
    const y = c.idx === 0 ? h : 0;
    renderer.setViewport(0, y, w, h); renderer.setScissor(0, y, w, h);
    if (camera.aspect !== w / h) { camera.aspect = w / h; camera.updateProjectionMatrix(); }
    vmCam.aspect = w / h; vmCam.updateProjectionMatrix();
    for (const o of ctxs) { o.avatar.root.visible = o !== c && !o.player.out; (o === ctx ? rigGroup : o.rigGroup).visible = o === c; }
    renderer.clear(); renderer.render(scene, camera);
    if (showVm) { renderer.clearDepth(); renderer.render(vmScene, vmCam); }
  }
  enter(ctxs[0]);
  renderer.setScissorTest(false); renderer.setViewport(0, 0, innerWidth, innerHeight);
}
giveWeapon('sidearm', false);
player.weapons[0].reserve = 32;
camera.position.set(player.pos.x, EYE, player.pos.z);
camera.rotation.set(0, player.yaw, 0);

// adaptive quality: aim for 60 frames a second. Resolution goes first, then shadows and glow; what worked is remembered
const perf = { t: 0, n: 0, scale: 1, max: renderer.getPixelRatio(), cap: 9, cool: 0, lite: false, show: false, warm: 2, raised: null };
const GPU = (() => { try { const gl = renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); } catch (e) { return ''; } })();
const SOFTWARE = /swiftshader|llvmpipe|basic render|software/i.test(GPU);
function applyScale(sc) {
  perf.scale = sc;
  renderer.setPixelRatio(sc); composer.setPixelRatio(sc); // each resizes its own buffers
  grade.uniforms.px.value.set(1 / (innerWidth * sc), 1 / (innerHeight * sc));
}
function setLite(on) { perf.lite = on; flashlight.castShadow = HIGH && !on; bloom.enabled = !on; }
{
  let saved = {}; try { saved = JSON.parse(store.get('lastlight_perf_' + GFX)) || {}; } catch (e) { /* nothing saved */ }
  if (saved.lite === true) setLite(true);
  applyScale(Math.max(0.5, Math.min(perf.max, +saved.scale || 1)));
}
function updatePerf(raw) {
  if (raw > 0.5 || !canPlay()) return;
  if (perf.warm > 0) { perf.warm -= raw; return; } // the first moments are loading hitches, not the real speed
  perf.t += raw; perf.n++; perf.cool -= raw;
  if (perf.t < 1) return;
  const fps = perf.n / perf.t; perf.t = perf.n = 0;
  const was = perf.scale, lite = perf.lite, floor = perf.lite || !HIGH ? 0.5 : 0.6;
  if (fps < 54) {
    if (perf.raised !== null) { perf.cap = perf.raised; perf.raised = null; } // the last step up was too much: don't try it again
    if (was > floor) applyScale(Math.max(floor, Math.round(Math.min(was - 0.1, was * Math.sqrt(fps / 62)) * 100) / 100));
    else if (HIGH && !perf.lite) setLite(true);
    perf.cool = 12; perf.warm = 0.4;
  } else if (perf.cool <= 0) {
    perf.raised = null;
    if (fps > 58 && was < Math.min(perf.max, perf.cap)) { perf.raised = was; applyScale(Math.min(perf.max, perf.cap, Math.round((was + 0.1) * 100) / 100)); perf.cool = 6; perf.warm = 0.4; }
  }
  if (was !== perf.scale || lite !== perf.lite) store.set('lastlight_perf_' + GFX, JSON.stringify({ scale: perf.scale, lite: perf.lite }));
  if (perf.show) $('fps').textContent = `${fps.toFixed(0)} FPS · ${Math.round(perf.scale * 100)}% resolution${perf.lite ? ' · reduced effects' : ''} · ${GPU.slice(0, 90)}`;
}
addEventListener('keydown', e => { if (e.code === 'KeyP') { perf.show = !perf.show; $('fps').style.display = perf.show ? 'block' : 'none'; } });

let last = performance.now(), frameNo = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000, dt = Math.min(0.05, raw); last = now;
  updatePerf(raw);
  assignPads();
  for (const c of ctxs) if (!c.remote) { enter(c); pollPad(dt); } enter(ctxs[0]);
  if (canPlay()) steps(raw);
  else if (!state.started) {
    // slow idle pan on the title screen
    state.time += dt;
    camera.rotation.set(-0.05, player.yaw + Math.sin(state.time * 0.15) * 0.6, 0);
    updateWorld(dt);
    dust.update(dt);
  }
  updateAudio(dt);
  grade.uniforms.time.value = state.time; flameMat.color.setHex(0xffa040).multiplyScalar(1.7 + Math.sin(state.time * 9) * 0.25);
  frameNo++;
  if (state.started && !state.running && !state.over && !DEBUG && frameNo % 6) return; // paused: nothing moves, so rest the graphics card
  renderer.shadowMap.needsUpdate = frameNo % 2 === 0; // shadows refresh every other frame
  if (DEBUG) { renderer.info.autoReset = false; renderer.info.reset(); }
  const showVm = state.started && !state.over;
  if (split) renderSplit(showVm);
  else if (HIGH) { rpVm.enabled = showVm; composer.render(dt); }
  else {
    renderer.clear();
    renderer.render(scene, camera);
    if (showVm) { renderer.clearDepth(); renderer.render(vmScene, vmCam); }
  }
}
// alone, a slow computer just runs in slow motion; online the clock has to keep up for everybody
function steps(raw) {
  if (!net.on) return simulate(Math.min(0.05, raw));
  const n = Math.max(1, Math.min(6, Math.ceil(raw / 0.05 - 0.01)));
  for (let i = 0; i < n && canPlay(); i++) simulate(Math.min(0.05, raw / n));
  if (canPlay()) netTick(Math.min(0.3, raw));
}
function simulate(dt) {
    state.time += dt;
    if (!net.guest && (flowDirty || flowKey() !== flowCell)) computeFlow();
    for (const c of ctxs) if (!c.remote) { enter(c); updatePlayer(dt); } enter(ctxs[0]);
    if (net.on) updateRemotes(dt);
    if (!net.guest && (net.on || ctxs.length > 1) && !state.over && ctxs.every(c => c.player.out || (c.player.downed && !c.player.selfRevive))) gameOver();
    if (net.guest) for (const z of zombies) updateCopy(z, dt);
    else {
      for (const c of ctxs) if (c.remote && c.suckUntil > state.time && !c.player.downed) withCtx(c, () => { camera.getWorldDirection(_dir); siphon(dt, c.suckSlot, wDef(c.suckSlot), VORTEX_GLOW[c.suckSlot.forged]); });
      for (const z of zombies) { if (ctxs.length > 1) enter(zTarget(z)); updateZombie(z, dt); }
    }
    enter(ctxs[0]);
    for (let i = zombies.length - 1; i >= 0; i--) if (zombies[i].removed) zombies.splice(i, 1);
    if (!net.guest) separateZombies();
    updateProjectiles(dt);
    if (!net.guest) updateRounds(dt);
    updateWorld(dt);
    particles.update(dt);
    updateDebris(dt);
    tracers.update(dt);
    dust.update(dt);
    updateLOD(dt);
    for (const c of ctxs) { if (!c.remote) { enter(c); updateViewmodel(dt); updateHUD(dt); updateBossBar(dt); } if (c.avatar) updateAvatar(c); } enter(ctxs[0]);
    updateListener();
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------
// Online co-op. The host's game is the real one: zombies, rounds, doors, crate and power-ups live there.
// Each guest runs their own player (so aiming and shooting feel instant), shows copies of the
// zombies, and sends the host what they hit and what they want to use.
// ---------------------------------------------------------------------------
const PLAYER_COLORS = ['#b8e07a', '#8fc4ff', '#f0b860', '#d99cf0'], KINDS = ['walker', 'runner', 'sprinter', 'brute', 'wanderer'], ZSTATES = ['approach', 'tear', 'climb', 'chase'], WKEYS = Object.keys(WEAPONS), CRATE_STATES = ['idle', 'spinning', 'ready'], FORGE_STATES = ['idle', 'working', 'ready'], PU_TYPES = Object.keys(POWERUPS);
const r2 = v => Math.round(v * 100) / 100, num = (v, lo, hi, d = 0) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const label = c => c.name || `Player ${c.idx + 1}`;
net.all = m => { for (const id of net.link.conns.keys()) net.link.send(id, m); };
net.to = (c, m) => net.link.send(c.idx, m);
net.up = m => net.link.send(0, m);
net.others = (id, m) => { for (const k of net.link.conns.keys()) if (k !== id) net.link.send(k, m); };

function addRemote(id, name) {
  const p = makePlayer(); p.pos.copy(ctxs[0].player.pos); p.weapons = [{ key: 'sidearm', forged: 0, mag: 8, reserve: 32 }];
  const cam = new THREE.PerspectiveCamera(75, 1, 0.05, 200); cam.rotation.order = 'YXZ';
  const c = { idx: id, remote: true, hs: '~', name, player: p, camera: cam, pad: newPad(), keys: {}, mouseDown: false, mouseClicked: false, adsHeld: false, interactHeld: false,
    currentInteract: null, perksDirty: false, hitT: 0, flashA: 0, muzzleLight: { intensity: 0 }, goal: null, earned: 0, spent: 0, shots: -1, suckUntil: 0 };
  c.avatar = makeAvatar(id, name); ctxs.push(c); flowDirty = true; return c;
}
function dropRemote(id) {
  const i = ctxs.findIndex(c => c.remote && c.idx === id); if (i < 0) return;
  const c = ctxs[i]; ctxs.splice(i, 1); scene.remove(c.avatar.root); for (const z of zombies) if (z.tgt === c) z.tgt = null;
  flowDirty = true; if (state.started && !state.over) announce(`${label(c)} left`, '#ccc');
}
const remoteCtx = id => ctxs.find(c => c.remote && c.idx === id);

// ---- what one player looks like to the others ----
function myState() {
  const P = ctxs[0].player, s = P.weapons[P.cur];
  return [ctxs[0].idx, r2(P.pos.x), r2(P.pos.z), r2(P.yaw % (Math.PI * 2)), r2(P.pitch), (P.downed ? 1 : 0) | (P.out ? 2 : 0) | (P.selfRevive ? 4 : 0) | (P.invulnT > 0 ? 8 : 0), s ? WKEYS.indexOf(s.key) : -1, P.shots || 0];
}
function remoteState(c) { const P = c.player, g = c.goal || { x: P.pos.x, z: P.pos.z, yaw: P.yaw }; return [c.idx, r2(g.x), r2(g.z), r2(g.yaw), r2(P.pitch), (P.downed ? 1 : 0) | (P.out ? 2 : 0) | (P.selfRevive ? 4 : 0) | (P.invulnT > 0 ? 8 : 0), c.gun ?? 0, c.shots]; }
function applyPlayer(c, a) {
  const P = c.player, x = num(a[1], 0, W * CELL, P.pos.x), z = num(a[2], 0, H * CELL, P.pos.z), f = num(a[5], 0, 15) | 0, down = !!(f & 1), out = !!(f & 2);
  if (!c.goal || Math.hypot(x - P.pos.x, z - P.pos.z) > 6) P.pos.set(x, 0, z);
  c.goal = { x, z, yaw: num(a[3], -10, 10) }; P.pitch = num(a[4], -1.5, 1.5);
  if (down && !P.downed && !(f & 4)) announce(`${label(c)} IS DOWN`, '#ff5050'); if (out && !P.out) announce(`${label(c)} BLED OUT`, '#ff5050');
  P.downed = down; P.out = out; P.selfRevive = !!(f & 4); P.invulnT = f & 8 ? 1 : 0; c.gun = num(a[6], -1, WKEYS.length - 1) | 0;
  const shots = num(a[7], 0, 1e9) | 0; if (c.shots >= 0 && shots > c.shots) c.bang = Math.min(3, (c.bang || 0) + shots - c.shots); c.shots = shots;
}
function updateRemotes(dt) {
  for (const c of ctxs) {
    if (!c.remote) continue;
    const P = c.player, g = c.goal, k = Math.min(1, dt * 14); P.invulnT = Math.max(0, P.invulnT - dt * 0.5);
    if (g) { P.pos.x += (g.x - P.pos.x) * k; P.pos.z += (g.z - P.pos.z) * k; let d = g.yaw - P.yaw; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2; P.yaw += d * k; }
    c.camera.position.set(P.pos.x, P.downed ? 0.55 : EYE, P.pos.z); c.camera.rotation.set(P.pitch, P.yaw, 0); c.camera.updateMatrixWorld();
    c.bangT = (c.bangT || 0) - dt;
    if (c.bang > 0 && c.bangT <= 0) { // their gun, heard from where they stand
      c.bang--; c.bangT = 0.07; c.flash = 0.05;
      if (AU.ctx) { const d = spatial(_v.set(P.pos.x, 1.5, P.pos.z)), big = ['shotgun', 'boom', 'sniper', 'cannon'].includes(WEAPONS[WKEYS[c.gun]]?.cls); sNoise({ dur: big ? 0.3 : 0.12, type: 'lowpass', freq: big ? 1200 : 2200, peak: big ? 0.9 : 0.6, dest: d }); sTone({ f0: 130, f1: 40, dur: big ? 0.22 : 0.1, peak: 0.5, dest: d }); }
    }
    c.flash = Math.max(0, (c.flash || 0) - dt); c.avatar.muzzle.visible = c.flash > 0; if (c.flash > 0) c.avatar.muzzle.material.rotation = rnd() * 6;
  }
}

// ---- host ----
const zId = { next: 1 };
function worldSnapshot() {
  const zs = [];
  for (const z of zombies) {
    if (z.dead) continue; if (!z.id) z.id = zId.next++;
    const an = z.suckT > 0 ? 5 : z.leapT > 0 ? 4 : z.chargeT > 0 ? 3 : z.slamT > 0 ? 2 : z.attackT > 0 ? 1 : 0;
    zs.push([z.id, KINDS.indexOf(z.kind), windows.indexOf(z.win), r2(z.pos.x), r2(z.pos.y), r2(z.pos.z), r2(z.yaw), ZSTATES.indexOf(z.state), an, z.boss ? Math.ceil(z.hp / z.maxHp * 1000) : 0]);
  }
  for (const u of powerups) if (!u.id) u.id = zId.next++;
  return { t: 's', T: r2(state.time), rd: state.round, bt: r2(state.betweenT), zh: state.zHP, z: zs, P: ctxs.map(c => c.remote ? remoteState(c) : myState()), b: windows.map(w => w.boards).join(''), d: doors.map(d => d.open ? 1 : 0).join(''), pw: state.power ? 1 : 0,
    c: [CRATE_STATES.indexOf(crate.state), WKEYS.indexOf(crate.key), r2(crate.t)], f: [FORGE_STATES.indexOf(forge.state), forge.slot ? WKEYS.indexOf(forge.slot.key) : -1, forge.slot ? forge.slot.forged : 0, r2(forge.t)],
    u: powerups.map(u => [u.id, PU_TYPES.indexOf(u.type), r2(u.sprite.position.x), r2(u.sprite.position.z), r2(u.t)]), i: r2(state.instaT), x2: r2(state.doubleT) };
}
function hostReceive(id, m) {
  const c = remoteCtx(id), P = c && c.player;
  if (m.t === 'hi') {
    if (m.v !== PROTOCOL) { net.link.send(id, { t: 'old' }); return; }
    if (c) c.name = cleanName(m.name) || `Player ${id + 1}`; else { const n = addRemote(id, cleanName(m.name) || `Player ${id + 1}`); if (state.started) announce(`${n.name} joined`, '#9fd3ff'); }
    if (c) retag(c);
    net.link.send(id, { t: 'you', id, on: state.started && !state.over }); sendLobby(); return;
  }
  if (!c || !state.started || state.over) return;
  switch (m.t) {
    case 'me': {
      if (!Array.isArray(m.p)) return; applyPlayer(c, m.p); P.points = num(m.pts, 0, 1e7) + c.earned - c.spent; P.cur = num(m.cur, 0, 1) | 0;
      if (Array.isArray(m.w)) P.weapons = m.w.slice(0, 2).filter(w => Array.isArray(w) && WKEYS[w[0]]).map(w => ({ key: WKEYS[w[0]], forged: num(w[1], 0, 2) | 0, mag: 1, reserve: 1 }));
      if (Array.isArray(m.pk)) P.perks = new Set(m.pk.filter(k => typeof k === 'string' && Object.hasOwn(PERKS, k))); break;
    }
    case 'h': {
      if (!Array.isArray(m.h)) return; const from = Array.isArray(m.from) ? new THREE.Vector3(num(m.from[0], -50, 200), num(m.from[1], 0, 5), num(m.from[2], -50, 200)) : undefined;
      withCtx(c, () => { for (const h of m.h.slice(0, 60)) { const z = Array.isArray(h) && zombies.find(z => z.id === h[0]); if (z && !z.dead) hurtZombie(z, num(h[1], 0, 1e6), { ...unflag(num(h[2], 0, 255) | 0), from, by: id }); } }); break;
    }
    case 'use': {
      const it = interactables[num(m.i, 0, interactables.length - 1, -1) | 0]; if (!it || !it.shared || P.downed || P.out || Math.hypot(it.pos.x - P.pos.x, it.pos.z - P.pos.z) > it.r + 2) return;
      const had = P.weapons.map(w => w.key); withCtx(c, () => it.use());
      for (const k of had) if (!P.weapons.some(w => w.key === k)) if (it.takesGun) net.to(c, { t: 'lose', k: WKEYS.indexOf(k) }); break;
    }
    case 'brd': {
      const w = windows[num(m.i, 0, windows.length - 1, -1) | 0]; if (!w || w.boards >= 6 || w.repair.distanceTo(P.pos) > 4 || zombies.some(z => !z.dead && z.win === w && z.state === 'climb')) return;
      w.boards++; setBoards(w); withCtx(c, () => addPoints(10)); break;
    }
    case 'x': if (fxFrom(m)) net.others(id, m); break;
    case 'suck': c.suckUntil = state.time + 0.3; c.suckSlot = c.suckSlot || {}; Object.assign(c.suckSlot, { key: 'vortex', forged: num(m.f, 0, 2) | 0, captured: num(m.c, 0, 8) | 0 }); break;
    case 'rev': {
      const who = m.p === 0 ? ctxs[0] : remoteCtx(m.p | 0); if (!who || !who.player.downed || who.player.selfRevive || who.player.pos.distanceTo(P.pos) > 4) return;
      announce(`${label(who)} REVIVED`, '#7cff7c'); reviveMate(who); break;
    }
  }
}
const FLAGS = ['head', 'explosive', 'vortex', 'melee', 'blast', 'noPoints'];
const flagged = i => FLAGS.reduce((n, k, b) => n | (i[k] ? 1 << b : 0), 0), unflag = n => Object.fromEntries(FLAGS.map((k, b) => [k, !!(n >> b & 1)]));
function reviveMate(c) {
  if (!c.remote) return withCtx(c, revivePlayer);
  c.player.downed = false; // shown at once; their own state confirms it
  if (net.host) net.to(c, { t: 'revived' }); else net.up({ t: 'rev', p: c.idx });
}

// ---- guest ----
const zMap = new Map();
let lastC = '', lastF = '';
function applySnapshot(m) {
  const T = num(m.T, 0, 1e7); net.hostT = Math.abs(T - (net.hostT || -99)) > 0.6 ? T : net.hostT + (T - net.hostT) * 0.15; net.got = performance.now();
  state.betweenT = num(m.bt, 0, 60); state.zHP = num(m.zh, 1, 1e9, 150); state.instaT = num(m.i, 0, 60); state.doubleT = num(m.x2, 0, 60); if (m.rd !== state.round) state.round = num(m.rd, 0, 9999) | 0;
  const seen = new Set();
  for (const a of m.z || []) {
    let z = zMap.get(a[0]); seen.add(a[0]);
    if (!z) { const win = windows[a[2]], kind = KINDS[a[1]]; if (!win || !kind) continue; z = new Zombie(win, 1e9, kind); z.maxHp = 1000; z.id = a[0]; z.buf = []; z.pos.set(a[3], a[4], a[5]); z.yaw = a[6]; zombies.push(z); zMap.set(a[0], z); }
    if (z.dead) continue;
    z.buf.push({ T, x: a[3], y: a[4], z: a[5], yaw: a[6] }); if (z.buf.length > 6) z.buf.shift();
    z.state = ZSTATES[a[7]] || 'chase'; if (a[8] !== z.an) { z.an = a[8]; z.anT = 0; animSound(z); } if (z.boss) { if (a[9] < z.hp && z.hp <= 1000) state.bossHitT = 0.15; z.hp = Math.max(1, a[9]); }
  }
  for (const [id, z] of zMap) if (!seen.has(id)) { zMap.delete(id); if (!z.dead) { z.dead = z.removed = true; scene.remove(z.root); hitMeshes = hitMeshes.filter(h => h.userData.z !== z); } }
  for (const a of m.P || []) if (Array.isArray(a) && a[0] !== ctxs[0].idx) { const c = remoteCtx(a[0]); if (c) applyPlayer(c, a); }
  windows.forEach((w, i) => { const n = +m.b[i]; if (n === w.boards || !(n >= 0 && n <= 6)) return; if (n < w.boards) { SFX.tear(w.center); if (net.synced) particles.emit(_v.copy(w.center).setY(1.6), 14, 0x6b4a2a, 3, 0.8, 9, 1); } else if (net.synced && w.center.distanceTo(player.pos) < 6) SFX.board(); w.boards = n; setBoards(w); });
  doors.forEach((d, i) => { if (m.d[i] === '1' && !d.open) d.clear(); });
  if (m.pw && !state.power) power.restore();
  const cs = CRATE_STATES[m.c[0]], ck = WKEYS[m.c[1]], C = cs + ck;
  if (C !== lastC) { lastC = C; if (cs === 'idle') crate.close(); else { crate.key = ck; crate.t = m.c[2]; crate.cycleT = 0; if (cs === 'spinning') { crate.state = cs; SFX.jingle(); } else { crate.state = cs; showCrateModel(ck); } } }
  const fs = FORGE_STATES[m.f[0]], fk = WKEYS[m.f[1]], FK = fs + fk + m.f[2];
  if (FK !== lastF) {
    lastF = FK; forge.holder.clear(); forge.state = fs; forge.t = m.f[3]; forge.holder.position.z = 0.1; forge.slot = fk ? { key: fk, forged: m.f[2], mag: 0, reserve: 0, captured: 0 } : null;
    if (fk) { const g = gunModel(fk, fs === 'working' ? m.f[2] - 1 : m.f[2]); g.scale.setScalar(2.2); g.rotation.y = Math.PI / 2; forge.holder.add(g); if (fs === 'working') SFX.forge(); }
  }
  const have = new Set((m.u || []).map(u => u[0]));
  for (let i = powerups.length - 1; i >= 0; i--) if (!have.has(powerups[i].id)) { scene.remove(powerups[i].sprite); disposeMaterials(powerups[i].sprite); powerups.splice(i, 1); }
  for (const u of m.u || []) { let p = powerups.find(p => p.id === u[0]); if (!p && PU_TYPES[u[1]]) { spawnPowerup(_v.set(u[2], 1, u[3]).clone(), PU_TYPES[u[1]]); p = powerups[powerups.length - 1]; p.id = u[0]; } if (p) p.t = u[4]; }
  net.synced = true;
}
function animSound(z) {
  if (!net.synced) return; const at = _v.copy(z.pos).setY(1.6);
  if (z.an === 1) SFX.swipe(at); else if (z.an === 3) { SFX.roar(at, 1); announce('IT CHARGES!', '#ff5030'); } else if (z.an === 4) SFX.roar(at, 0.5);
}
// a copy of the host's zombie: glide between the positions it sent, and act the part
function updateCopy(z, dt) {
  if (z.dead) return updateZombie(z, dt);
  const t = net.hostT - 0.13, b = z.buf, zp = z.pos, ox = zp.x, oz = zp.z; let i = b.length - 1; while (i > 0 && b[i - 1].T > t) i--;
  const q = b[i], p = b[Math.max(0, i - 1)], k = q.T > p.T ? Math.max(0, Math.min(1.25, (t - p.T) / (q.T - p.T))) : 1;
  zp.set(p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * Math.min(1, k), p.z + (q.z - p.z) * k);
  let d = q.yaw - z.yaw; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2; z.yaw += d * Math.min(1, dt * 12); z.root.rotation.y = z.yaw;
  z.v = lerpN(z.v || 0, Math.hypot(zp.x - ox, zp.z - oz) / Math.max(dt, 0.001), Math.min(1, dt * 8)); z.anT = (z.anT || 0) + dt;
  const P = player.pos, dist = Math.hypot(P.x - zp.x, P.z - zp.z), walk = z.kind === 'walker';
  z.groanT -= dt; if (z.groanT <= 0) { z.groanT = 2 + rnd() * 5; if (dist < 30) { if (z.kind === 'brute') SFX.roar(_v.copy(zp).setY(2.2), 0.6); else SFX.groan(_v.copy(zp).setY(1.6), !walk); } }
  if (z.flinch > 0) z.flinch -= dt; const fl = Math.max(0, z.flinch || 0);
  z.upper.rotation.x = z.lean - fl * 2.4; z.head.rotation.x = -fl * 2.5; z.root.rotation.z *= 0.85;
  if (z.v > 0.2) {
    const ph = z.phase, a = walk ? 0.5 : 0.85; z.phase += dt * Math.min(z.v, 8) * 3.2; const s = Math.sin(z.phase);
    if (Math.floor(ph / Math.PI) !== Math.floor(z.phase / Math.PI) && zp.y < 0.05) SFX.zstep(zp, z.kind);
    z.legL.rotation.x = s * a; z.legR.rotation.x = -s * a; z.upper.rotation.z = Math.sin(z.phase * 0.5) * 0.08;
    if (walk) { z.armL.rotation.x = -1.35 + Math.sin(z.phase * 0.5) * 0.1; z.armR.rotation.x = -1.45 - Math.sin(z.phase * 0.5) * 0.1; } else { z.armL.rotation.x = -s * 0.9 - 0.3; z.armR.rotation.x = s * 0.9 - 0.3; }
  }
  if (z.state === 'tear') { z.armL.rotation.x = -1.2 + Math.sin(state.time * 9) * 0.5; z.armR.rotation.x = -1.2 - Math.sin(state.time * 9) * 0.5; }
  if (z.an === 1) z.armL.rotation.x = z.armR.rotation.x = -1.6 + Math.min(0.45, z.anT) * 3;
  else if (z.an === 2) { const n = Math.min(1, z.anT / 0.73), up = n < 0.75 ? n / 0.75 : 1 - (n - 0.75) / 0.25 * 1.4; z.armL.rotation.x = z.armR.rotation.x = -3 * up; z.upper.rotation.x = z.lean - up * 0.35 + (n > 0.75 ? 0.5 : 0); }
  else if (z.an === 3) { z.upper.rotation.x = 0.8; z.armL.rotation.x = z.armR.rotation.x = 0.6; }
  else if (z.an === 4) { z.armL.rotation.x = z.armR.rotation.x = -2.4; z.legL.rotation.x = 0.9; z.legR.rotation.x = -0.4; z.upper.rotation.x = 0.5; }
  if (z.an === 5) { const s = state.time * 14 + z.phase; z.armL.rotation.set(-2.6 + Math.sin(s) * 0.6, 0, -0.4); z.armR.rotation.set(-2.6 - Math.sin(s * 1.1) * 0.6, 0, 0.4); z.legL.rotation.x = Math.sin(s * 0.8) * 0.7; z.legR.rotation.x = -Math.sin(s * 0.9) * 0.7; z.upper.rotation.x = -0.3; z.root.rotation.z = Math.sin(s * 0.5) * 0.3; z.loose = true; }
  else if (z.loose) { z.loose = false; z.armL.rotation.set(-1.3, 0, 0); z.armR.rotation.set(-1.3, 0, 0); }
}
function guestReceive(m) {
  const P = player;
  switch (m.t) {
    case 'you': net.me = ctxs[0].idx = num(m.id, 1, MAX_PLAYERS - 1, 1) | 0; if (m.on) net.wantStart = true; break;
    case 'lobby': {
      if (!Array.isArray(m.p)) return; const names = m.p.slice(0, MAX_PLAYERS).map(a => [num(a[0], 0, MAX_PLAYERS - 1) | 0, cleanName(a[1])]);
      for (const [id, n] of names) if (id !== net.me) { const c = remoteCtx(id); if (!c) { addRemote(id, n); if (state.started) announce(`${n} joined`, '#9fd3ff'); } else if (c.name !== n) { c.name = n; retag(c); } }
      for (const c of ctxs.filter(c => c.remote && !names.some(a => a[0] === c.idx))) dropRemote(c.idx);
      net.names = names; showLobby(); if (net.wantStart) { net.wantStart = false; beginOnline(); } break;
    }
    case 'start': beginOnline(); break;
    case 's': if (state.started && !state.over && Array.isArray(m.z)) applySnapshot(m); break;
    case 'k': {
      const z = zMap.get(m.id); if (!z || z.dead) return; const i = unflag(m.i | 0); if (m.by === net.me) showHit(true); if (Array.isArray(m.from)) i.from = _v2.fromArray(m.from).clone();
      killZombie(z, i); if (i.vortex) vanish(z, VORTEX_GLOW[0]); break;
    }
    case 'x': fxFrom(m); break;
    case 'pts': if (m.up > 0) { P.points += num(m.up, 0, 1e6); state.earned += num(m.up, 0, 1e6); pop('+' + num(m.up, 0, 1e6)); } if (m.dn > 0) { P.points = Math.max(0, P.points - num(m.dn, 0, 1e6)); pop('-' + num(m.dn, 0, 1e6), true); SFX.buy(); } break;
    case 'no': SFX.deny(); break;
    case 'hurt': hurtPlayer(num(m.n, 0, 500)); break;
    case 'knock': P.vel.x += num(m.x, -20, 20); P.vel.z += num(m.z, -20, 20); P.viewPitch += 0.12; break;
    case 'gun': if (WKEYS[m.k]) { giveWeapon(WKEYS[m.k], num(m.f, 0, 2) | 0); } break;
    case 'lose': { const i = P.weapons.findIndex(w => w.key === WKEYS[m.k]); if (i >= 0) { P.weapons.splice(i, 1); P.cur = 0; weaponChanged(); } break; }
    case 'round': state.round = num(m.n, 1, 9999) | 0; roundPerks(state.round); break;
    case 'clear': SFX.roundEnd(); $('round').classList.add('flash'); setTimeout(() => $('round').classList.remove('flash'), 8000); break;
    case 'boss': if (BOSSES[m.k]) bossIntro(m.k, _v.set(num(m.x, -50, 200), 2, num(m.z, -50, 200)).clone()); break;
    case 'slam': slamFx(_v.set(num(m.x, -50, 200), 0.1, num(m.z, -50, 200)).clone(), !!m.big); break;
    case 'pu': if (POWERUPS[m.k]) powerupFx(m.k, _v.set(num(m.x, -50, 200), 1, num(m.z, -50, 200)).clone()); break;
    case 'ate': { const s = curSlot(); if (s && s.key === 'vortex') { s.captured = Math.min(wDef(s).capacity, (s.captured || 0) + 1); P.recoil = Math.min(1, P.recoil + 0.4); } SFX.absorb(); rumble(0.8, 0.5, 160); break; }
    case 'revived': if (P.downed) revivePlayer(); break;
    case 'over': state.round = num(m.r, 0, 9999) | 0; state.kills = m.k | 0; state.heads = m.h | 0; state.doors = m.d | 0; gameOver(); break;
    case 'full': lobbyError('That lobby is full (4 players).', true); break;
    case 'old': lobbyError('You and the host have different versions of the game. Both of you, refresh the page.', true); break;
  }
}
function fxFrom(m) {
  if (!Array.isArray(m.p)) return false;
  explosionFx(new THREE.Vector3(num(m.p[0], -50, 200), num(m.p[1], 0, 5), num(m.p[2], -50, 200)), { color: num(m.c, 0, 0xffffff) || undefined, quiet: !!m.q }); return true;
}

// ---- sent on a steady beat, whatever the frame rate ----
function netTick(dt) {
  if (net.host) {
    for (const c of ctxs) if (c.remote && (c.earned || c.spent)) { net.to(c, { t: 'pts', up: Math.round(c.earned), dn: Math.round(c.spent) }); c.earned = c.spent = 0; }
    if ((net.beat -= dt) > 0) return; net.beat = 1 / 15;
    let m = null; for (const id of net.link.conns.keys()) if (remoteCtx(id) && net.link.clear(id)) net.link.send(id, m = m || worldSnapshot());
  } else {
    if (net.hits.length) { net.up({ t: 'h', h: net.hits.splice(0), from: net.hitFrom }); net.hitFrom = undefined; }
    net.hostT = (net.hostT || 0) + dt;
    if ((net.beat -= dt) > 0) return; net.beat = 1 / 20;
    const P = player; if (net.link.clear(0)) net.up({ t: 'me', p: myState(), pts: P.points, cur: P.cur, w: P.weapons.map(w => [WKEYS.indexOf(w.key), w.forged || 0]), pk: [...P.perks] });
    if (state.time > 5 && performance.now() - (net.got || performance.now()) > 4000) { if (!net.lag) announce('Waiting for the host\u2026', '#ccc'); net.lag = true; } else net.lag = false;
  }
}

// ---- lobby screen ----
const EMBEDDED = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
function lobbyError(text, fatal) { $('lobbymsg').textContent = text + (fatal && EMBEDDED ? ' Online play may be blocked in this preview; open the game on its own website instead.' : ''); if (fatal) { net.failed = true; $('lobby').classList.add('failed'); if (net.link) net.link.close(); } }
function sendLobby() { net.names = [[0, net.name], ...ctxs.filter(c => c.remote).map(c => [c.idx, c.name])]; net.all({ t: 'lobby', p: net.names }); showLobby(); }
function showLobby() {
  const ul = $('lobbylist'); ul.textContent = '';
  for (let i = 0; i < MAX_PLAYERS; i++) { const a = net.names.find(n => n[0] === i), li = document.createElement('li'); li.textContent = a ? a[1] + (i === 0 ? ' (host)' : '') + (i === net.me ? ' \u2013 you' : '') : 'Open place'; if (a) li.style.color = PLAYER_COLORS[i]; else li.className = 'free'; ul.append(li); }
  $('lobbystart').textContent = net.names.length > 1 ? `Start with ${net.names.length} players` : 'Start alone (friends can join later)';
}
function openLobby(code) {
  if (net.on || state.started) return;
  net.host = !code; net.code = code || net.reuse || newCode(); net.on = true; net.me = 0; net.name = cleanName(store.get('lastlight_name')) || (net.host ? 'Host' : 'Guest'); net.names = net.host ? [[0, net.name]] : [];
  $('menu').style.display = 'none'; $('lobby').style.display = 'flex'; $('lobby').classList.toggle('host', net.host); $('lobbyname').value = net.name; $('lobbycode').textContent = net.code;
  const url = new URL(location.href); url.searchParams.set('lobby', net.code); url.searchParams.delete('host'); url.hash = ''; $('lobbylink').value = url.href;
  try { sessionStorage.setItem('lastlight_room', JSON.stringify({ host: net.host, code: net.code })); } catch (e) { /* storage blocked */ }
  lobbyError(net.host ? 'Opening the lobby\u2026' : 'Connecting\u2026'); showLobby();
  net.link = new Link({
    ready: () => lobbyError('Send the link to your friends. They appear here when they join.'),
    open: id => { if (!net.host) { net.up({ t: 'hi', v: PROTOCOL, name: net.name }); lobbyError('You\u2019re in. Waiting for the host to start.'); } },
    data: (id, m) => { try { if (net.host) hostReceive(id, m); else guestReceive(m); } catch (e) { console.error('bad message', m && m.t, e); } },
    close: id => {
      if (net.host) { dropRemote(id); sendLobby(); return; }
      if (state.over) return; if (state.started) { announce('THE HOST LEFT', '#ff5050'); gameOver(); $('hostleft').style.display = 'block'; } else lobbyError('The host closed the lobby.', true);
    },
    error: (text, fatal) => lobbyError(text, fatal),
  });
  const go = net.host ? net.link.host(net.code) : net.link.join(net.code); go.catch(e => { console.error(e); lobbyError('Online play could not start here.', true); });
}
function leaveLobby() { try { sessionStorage.removeItem('lastlight_room'); } catch (e) { /* storage blocked */ } if (net.link) net.link.close(); const u = new URL(location.href); u.searchParams.delete('lobby'); location.href = u.href; }
function beginOnline() {
  if (state.started) return;
  $('lobby').style.display = 'none'; net.beat = 0; state.online = true;
  if (net.host) { net.all({ t: 'start' }); startGame(false); return; }
  player.pos.x += (net.me - 1) * 0.9; player.pos.z += 1.2; collide(player.pos, 0.35, 'p');
  startGame(false, false, true);
}
$('online').addEventListener('click', e => { e.stopPropagation(); openLobby(); });
$('joinbtn').addEventListener('click', e => { e.stopPropagation(); const c = cleanCode($('joincode').value); if (c.length === 5) openLobby(c); else $('joincode').focus(); });
$('joinrow').addEventListener('click', e => e.stopPropagation());
$('joincode').addEventListener('keydown', e => { if (e.key === 'Enter') $('joinbtn').click(); });
$('lobbystart').addEventListener('click', () => { if (net.host && !net.failed) beginOnline(); });
$('lobbyleave').addEventListener('click', leaveLobby);
$('lobbyname').addEventListener('change', () => { net.name = cleanName($('lobbyname').value) || net.name; $('lobbyname').value = net.name; store.set('lastlight_name', net.name); if (net.host) sendLobby(); else net.up({ t: 'hi', v: PROTOCOL, name: net.name }); });
$('lobbycopy').addEventListener('click', async () => { const i = $('lobbylink'); try { await navigator.clipboard.writeText(i.value); } catch (e) { i.select(); document.execCommand('copy'); } $('lobbycopy').textContent = 'Copied'; setTimeout(() => { $('lobbycopy').textContent = 'Copy link'; }, 1600); });
// someone followed an invitation, or is back for another go in the same lobby
{
  const q = cleanCode(new URLSearchParams(location.search).get('lobby')); let room = null; try { room = JSON.parse(sessionStorage.getItem('lastlight_room')); } catch (e) { /* storage blocked */ }
  if (room && room.again) { try { sessionStorage.removeItem('lastlight_room'); } catch (e) { /* storage blocked */ } if (room.host) net.reuse = cleanCode(room.code); }
  setTimeout(() => { if (net.reuse) openLobby(); else if (room && room.again) openLobby(cleanCode(room.code)); else if (q.length === 5) openLobby(q); }, 0);
}
// a hidden tab stops drawing, which would freeze the game for everyone: keep its clock running from a worker
if (window.Worker) {
  let worker = null, at = 0;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !net.on || !state.started || state.over) { if (worker) { worker.terminate(); worker = null; last = performance.now(); } return; }
    if (worker) return; at = performance.now();
    try { worker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' }))); worker.onmessage = () => { const n = performance.now(), raw = (n - at) / 1000; at = n; if (canPlay()) steps(raw); }; } catch (e) { worker = null; }
  });
}

if (DEBUG) window.LL = { net, openLobby, beginOnline, zMap, useIt, obstacles, power, killZombie, hurtZombie, fire, state, player, zombies, windows, giveWeapon, spawnZombie, startRound, spawnPowerup, interactables, doors, crate, forge, THREE, camera, hurtPlayer, pad, melee, decals, updateViewmodel, renderer, scene, perf, setBoards, showCrateModel, collectPowerup, powerups, composer, bloom, roomLights, flashlight, vmScene, vmCam, MAT, grade, spawnBoss, ctxs, enter, withCtx, setupSplit, startGame, AU, Music, flung, wDef, curSlot, machines };
// prepare every material now, so the first zombie, boss or new gun doesn't cause a hitch
{
  const warm = new THREE.Group(), warmVm = new THREE.Group(), w = wandererMats();
  const add = (g, m) => { const o = new THREE.Mesh(ZG.head, m); o.receiveShadow = false; g.add(o); };
  for (const m of [...Object.values(ZMAT).flat(), ...Object.values(w).flat(), ...Object.values(MAT)]) add(warm, m);
  for (const sk of SKINS) for (const m of [sk.metal, sk.metal2, sk.wood, sk.glow]) { add(warm, m); add(warmVm, m); }
  for (const m of [MAT.brass, MAT.shell]) add(warmVm, m);
  scene.add(warm); vmScene.add(warmVm);
  if (HIGH) renderer.setRenderTarget(composer.renderTarget2);
  renderer.compile(scene, camera); renderer.compile(vmScene, vmCam);
  renderer.setRenderTarget(null); scene.remove(warm); vmScene.remove(warmVm);
}
if (SOFTWARE && !DEBUG) { $('mobile').textContent = 'Your browser is not using your graphics card, so the game will be slow. Turn on "graphics acceleration" (or "hardware acceleration") in the browser settings, then restart it.'; $('mobile').style.display = 'block'; }
document.body.classList.remove('loading');
