// world.js — KESTREL POST: Canyon Mail Run
// Builds the whole flying country: a noise-built desert with a river canyon
// carved through it, two flat plateau airfields, a lake with a boat, mesas,
// pines and cacti, a lighthouse, and a golden-hour sky with drifting clouds.
// Exports buildWorld(scene, rng) -> { group, heightAt, runways, boatPos, update }

function makeNoise(seedX, seedZ) {
  // Deterministic value noise: integer hash -> smooth bilinear fBm.
  function hash(ix, iz) {
    let n = (ix * 374761393 + iz * 668265263 + seedX * 1442695041 + seedZ * 97) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function valueNoise(x, z) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const a = hash(ix, iz), b = hash(ix + 1, iz);
    const c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    const u = smooth(fx), v = smooth(fz);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, z, octaves) {
    let sum = 0, amp = 0.5, freq = 1, norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * valueNoise(x * freq, z * freq);
      norm += amp; amp *= 0.5; freq *= 2.03;
    }
    return sum / norm; // 0..1
  }
  return { valueNoise, fbm };
}

function riverX(z) {
  return 260 * Math.sin(z * 0.0016) + 120 * Math.sin(z * 0.004);
}

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function smoothstep(lo, hi, v) {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

const PLATEAUS = [
  { x: -620, z: -980, r: 260, h: 42 },
  { x: 880, z: 1150, r: 240, h: 58 },
];

function makeHeightAt(noise) {
  return function heightAt(x, z) {
    // Rolling desert base, 0..26 m.
    let h = noise.fbm(x * 0.0016 + 31.7, z * 0.0016 + 11.2, 4) * 26;
    h += noise.fbm(x * 0.008 + 3.1, z * 0.008 + 7.7, 3) * 4;
    // Raised rim far from the middle so the horizon is not a billiard table.
    // Applied before the canyon carve so the river cuts through it.
    const rim = smoothstep(900, 1900, Math.hypot(x + 500, z + 1400));
    h += rim * noise.fbm(x * 0.002 + 51, z * 0.002 + 5, 3) * 22;
    // Canyon carved along the river line: floor near -34, walls over ~150 m.
    const dRiver = Math.abs(x - riverX(z));
    const canyonFloor = -34 + noise.fbm(x * 0.01, z * 0.01, 2) * 3;
    h = lerp(canyonFloor, h, smoothstep(40, 175, dRiver));
    // Flatten the two airfield plateaus (dead flat inside 75% of radius).
    for (const p of PLATEAUS) {
      const d = Math.hypot(x - p.x, z - p.z);
      const f = clamp((p.r - d) / (p.r * 0.25), 0, 1);
      const s = f * f * (3 - 2 * f);
      h = lerp(h, p.h, s);
    }
    return h;
  };
}

const COL = {
  canyon: new THREE.Color(0x7e3b26),
  sand: new THREE.Color(0xe6b173),
  grass: new THREE.Color(0x93a04e),
  scrub: new THREE.Color(0xc09a58),
  rock: new THREE.Color(0x8f5638),
};

function terrainColor(h, slope, noise, x, z, out) {
  const jitter = noise.fbm(x * 0.02, z * 0.02, 2) * 0.2 - 0.1;
  if (h < -8) out.copy(COL.canyon);
  else if (h < 14) out.copy(COL.sand);
  else if (h < 40) out.copy(COL.scrub);
  else out.copy(COL.grass);
  if (slope > 0.48) out.lerp(COL.rock, clamp((slope - 0.48) * 1.9, 0, 0.9));
  const m = 1 + jitter;
  out.r = clamp(out.r * m, 0, 1);
  out.g = clamp(out.g * m, 0, 1);
  out.b = clamp(out.b * m, 0, 1);
  return out;
}

function buildTerrain(heightAt, noise) {
  const SIZE = 4000, SEG = 150;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
  }
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = pos.getY(i);
    const slope = 1 - nrm.getY(i);
    terrainColor(h, slope * 2.2, noise, x, z, c);
    // The palette was authored in sRGB; with the renderer's sRGB output
    // encoding it must be stored linear or the whole country washes out.
    c.convertSRGBToLinear();
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // Flat shading: each heightfield facet takes one normal, so the ground
  // reads as modelled low-poly 3D instead of a smooth wash.
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  return mesh;
}

function buildLake(group) {
  const mat = new THREE.MeshLambertMaterial({ color: 0x2e6ba6, emissive: 0x0a2438 });
  const geo = new THREE.CircleGeometry(82, 20);
  for (let i = 0; i < 24; i++) {
    const z = -1840 + i * 160;
    const disc = new THREE.Mesh(geo, mat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(riverX(z), -30, z);
    group.add(disc);
  }
  return mat;
}

function buildBoat(group, boatPos) {
  const boat = new THREE.Group();
  const hullMat = new THREE.MeshLambertMaterial({ color: 0xb8452c });
  const woodMat = new THREE.MeshLambertMaterial({ color: 0x8a6844 });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.6, 13), hullMat);
  hull.position.y = 0.4;
  boat.add(hull);
  const bow = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 2.2, 1.6, 4), hullMat);
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 0.4, 7.4);
  boat.add(bow);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(3, 1.8, 3.4),
    new THREE.MeshLambertMaterial({ color: 0xf3e9d2 }));
  cabin.position.set(0, 1.9, -1.5);
  boat.add(cabin);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 6.5), woodMat);
  mast.position.set(0, 4, 2);
  boat.add(mast);
  const crate = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), woodMat);
  crate.position.set(0, 1.6, 4.2);
  boat.add(crate);
  boat.position.set(boatPos.x, -29.4, boatPos.z);
  boat.rotation.y = 0.4;
  group.add(boat);
  return boat;
}

function buildMesas(group, heightAt, rng) {
  const sideMat = new THREE.MeshLambertMaterial({ color: 0x9c5636, flatShading: true });
  const capMat = new THREE.MeshLambertMaterial({ color: 0xdca668, flatShading: true });
  let placed = 0, guard = 0;
  while (placed < 14 && guard++ < 300) {
    const x = (rng() * 2 - 1) * 1800;
    const z = (rng() * 2 - 1) * 1800;
    if (Math.abs(x - riverX(z)) < 300) continue;
    let ok = true;
    for (const p of PLATEAUS) if (Math.hypot(x - p.x, z - p.z) < 430) ok = false;
    if (!ok) continue;
    const r = 60 + rng() * 90;
    const h = 40 + rng() * 50;
    const base = heightAt(x, z);
    const mesa = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.7, r, h, 7), sideMat);
    mesa.position.set(x, base + h / 2 - 5, z);
    mesa.rotation.y = rng() * Math.PI;
    mesa.castShadow = true;
    mesa.receiveShadow = true;
    group.add(mesa);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.72, r * 0.72, 3, 7), capMat);
    cap.castShadow = true;
    cap.receiveShadow = true;
    cap.position.set(x, base + h - 5 + 1.5, z);
    cap.rotation.y = mesa.rotation.y;
    group.add(cap);
    placed++;
  }
}

const RUNWAYS = [
  { id: 'HOME', x: -620, z: -980, heading: 0.5, len: 300, alt: 42 },
  { id: 'FAR', x: 880, z: 1150, heading: -0.35, len: 280, alt: 58 },
];

function buildRunway(group, rw, withHangar) {
  const g = new THREE.Group();
  g.position.set(rw.x, rw.alt, rw.z);
  g.rotation.y = rw.heading;
  const asphalt = new THREE.MeshLambertMaterial({ color: 0x3c3a38 });
  const white = new THREE.MeshLambertMaterial({ color: 0xf5f2e8, emissive: 0x555048 });
  const strip = new THREE.Mesh(new THREE.BoxGeometry(26, 0.3, rw.len), asphalt);
  strip.position.y = 0.15;
  strip.receiveShadow = true;
  g.add(strip);
  // Threshold bars at both ends.
  for (const end of [-1, 1]) {
    for (let i = -1.5; i <= 1.5; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.34, 9), white);
      bar.position.set(i * 5.4, 0.16, end * (rw.len / 2 - 8));
      g.add(bar);
    }
  }
  // Centreline dashes.
  for (let d = -rw.len / 2 + 26; d < rw.len / 2 - 20; d += 30) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.34, 12), white);
    dash.position.set(0, 0.16, d);
    g.add(dash);
  }
  // Edge lights, ten per side.
  const lampMat = new THREE.MeshLambertMaterial({ color: 0xffc46b, emissive: 0xcc7a1e });
  const lampGeo = new THREE.SphereGeometry(0.55, 6, 5);
  for (let i = 0; i < 10; i++) {
    const z = -rw.len / 2 + 12 + i * ((rw.len - 24) / 9);
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(side * 14.5, 0.7, z);
      g.add(lamp);
    }
  }
  // Windsock near the near threshold.
  const sock = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 7),
    new THREE.MeshLambertMaterial({ color: 0xd8d2c2 }));
  pole.position.y = 3.5;
  sock.add(pole);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.85, 3.4, 8),
    new THREE.MeshLambertMaterial({ color: 0xe07b39, emissive: 0x5a2c08 }));
  cone.rotation.z = Math.PI / 2.25;
  cone.position.set(1.7, 6.6, 0);
  sock.add(cone);
  sock.position.set(20, 0, -rw.len / 2 + 6);
  g.add(sock);
  if (withHangar) {
    const hangar = new THREE.Group();
    const walls = new THREE.Mesh(new THREE.BoxGeometry(34, 9, 24),
      new THREE.MeshLambertMaterial({ color: 0x7d8a96 }));
    walls.position.y = 4.5;
    hangar.add(walls);
    const roof = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 13.5, 34.6, 3, 1),
      new THREE.MeshLambertMaterial({ color: 0xb8452c }));
    roof.rotation.z = Math.PI / 2;
    roof.rotation.x = Math.PI;
    roof.scale.y = 1;
    roof.position.y = 11.5;
    roof.rotation.y = Math.PI / 2;
    hangar.add(roof);
    const door = new THREE.Mesh(new THREE.BoxGeometry(24, 7, 0.4),
      new THREE.MeshLambertMaterial({ color: 0x4a4238 }));
    door.position.set(0, 3.5, 12.2);
    hangar.add(door);
    hangar.position.set(-46, 0, -30);
    hangar.rotation.y = 0.2;
    g.add(hangar);
  }
  group.add(g);
  return { sockCone: cone };
}

function buildProps(group, heightAt, rng) {
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6e4f30 });
  const pineMat = new THREE.MeshLambertMaterial({ color: 0x44683a });
  const cactusMat = new THREE.MeshLambertMaterial({ color: 0x4d7d43 });
  let placed = 0, guard = 0;
  while (placed < 120 && guard++ < 1600) {
    const x = (rng() * 2 - 1) * 1900;
    const z = (rng() * 2 - 1) * 1900;
    const h = heightAt(x, z);
    if (h <= 0.5) continue;
    const slope = Math.abs(heightAt(x + 6, z) - h) + Math.abs(heightAt(x, z + 6) - h);
    if (slope > 3.4) continue;
    if (Math.abs(x - riverX(z)) < 130) continue;
    let ok = true;
    for (const rw of RUNWAYS) if (Math.hypot(x - rw.x, z - rw.z) < 210) ok = false;
    if (!ok) continue;
    if (rng() < 0.55) {
      const pine = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 3), trunkMat);
      trunk.position.y = 1.5;
      pine.add(trunk);
      const c1 = new THREE.Mesh(new THREE.ConeGeometry(2.6, 5.5, 7), pineMat);
      c1.position.y = 5;
      pine.add(c1);
      const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.8, 4, 7), pineMat);
      c2.position.y = 8;
      pine.add(c2);
      const s = 0.8 + rng() * 0.9;
      pine.scale.setScalar(s);
      pine.position.set(x, h - 0.2, z);
      group.add(pine);
    } else {
      const cactus = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 4.6, 7), cactusMat);
      body.position.y = 2.3;
      cactus.add(body);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 2.2, 6), cactusMat);
      arm.position.set(1.1, 3.1, 0);
      cactus.add(arm);
      const armUp = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.8, 6), cactusMat);
      armUp.rotation.z = Math.PI / 2;
      armUp.position.set(0.55, 2.1, 0);
      cactus.add(armUp);
      const s = 0.8 + rng() * 0.8;
      cactus.scale.setScalar(s);
      cactus.position.set(x, h - 0.2, z);
      cactus.rotation.y = rng() * Math.PI;
      group.add(cactus);
    }
    placed++;
  }
}

function buildLighthouse(group, heightAt) {
  const x = 1650, z = -1500;
  const base = Math.max(heightAt(x, z), 2);
  const g = new THREE.Group();
  const rock = new THREE.Mesh(new THREE.CylinderGeometry(16, 24, 14, 8),
    new THREE.MeshLambertMaterial({ color: 0x8a5a3c }));
  rock.position.y = 4;
  g.add(rock);
  const white = new THREE.MeshLambertMaterial({ color: 0xf3ead6 });
  const red = new THREE.MeshLambertMaterial({ color: 0xb8452c });
  const t1 = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.2, 7, 10), white);
  t1.position.y = 14.5;
  g.add(t1);
  const t2 = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.4, 7, 10), red);
  t2.position.y = 21.5;
  g.add(t2);
  const t3 = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.8, 6, 10), white);
  t3.position.y = 28;
  g.add(t3);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.7, 10, 8),
    new THREE.MeshLambertMaterial({ color: 0xffe9a8, emissive: 0xffb63e }));
  lamp.position.y = 32.5;
  g.add(lamp);
  const capTop = new THREE.Mesh(new THREE.ConeGeometry(3, 2.6, 10), red);
  capTop.position.y = 35;
  g.add(capTop);
  const beamPivot = new THREE.Group();
  beamPivot.position.y = 32.5;
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffe2a0, transparent: true, opacity: 0.16,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const beam = new THREE.Mesh(new THREE.ConeGeometry(7, 90, 12, 1, true), beamMat);
  beam.rotation.z = Math.PI / 2;
  beam.position.x = 45;
  beamPivot.add(beam);
  g.add(beamPivot);
  g.position.set(x, base, z);
  group.add(g);
  return beamPivot;
}

function buildSky(scene) {
  // Gradient dome via canvas texture; fall back to a flat colour if the
  // canvas is unavailable (headless test rigs).
  let mat;
  try {
    const cv = document.createElement('canvas');
    cv.width = 4; cv.height = 256;
    const ctx = cv.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#5f9fd6');
    grad.addColorStop(0.45, '#c9e0ec');
    grad.addColorStop(0.72, '#f7d9a8');
    grad.addColorStop(1, '#f0a96e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 4, 256);
    const tex = new THREE.CanvasTexture(cv);
    tex.encoding = THREE.sRGBEncoding; // canvas colours are sRGB already
    mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false });
  } catch (e) {
    mat = new THREE.MeshBasicMaterial({ color: 0xf2c99a, side: THREE.BackSide, fog: false });
  }
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3800, 24, 14), mat);
  scene.add(dome);
  // Sun disc sprite low in the west.
  try {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const ctx = cv.getContext('2d');
    const rg = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    rg.addColorStop(0, 'rgba(255,244,200,1)');
    rg.addColorStop(0.35, 'rgba(255,214,140,0.85)');
    rg.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, 128, 128);
    const sunTex = new THREE.CanvasTexture(cv);
    sunTex.encoding = THREE.sRGBEncoding;
    const smat = new THREE.SpriteMaterial({ map: sunTex, fog: false, depthWrite: false });
    const sun = new THREE.Sprite(smat);
    sun.scale.setScalar(900);
    sun.position.set(-2900, 620, -900);
    scene.add(sun);
  } catch (e) { /* sun is decoration only */ }
}

function buildClouds(group, rng) {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x55483a, transparent: true, opacity: 0.94 });
  const clouds = [];
  for (let i = 0; i < 26; i++) {
    const cl = new THREE.Group();
    const n = 3 + Math.floor(rng() * 3);
    for (let j = 0; j < n; j++) {
      const w = 40 + rng() * 70;
      const puff = new THREE.Mesh(new THREE.BoxGeometry(w, 7 + rng() * 6, 22 + rng() * 26), mat);
      puff.position.set((rng() * 2 - 1) * 46, (rng() * 2 - 1) * 4, (rng() * 2 - 1) * 20);
      cl.add(puff);
    }
    cl.position.set((rng() * 2 - 1) * 2000, 240 + rng() * 80, (rng() * 2 - 1) * 2000);
    group.add(cl);
    clouds.push({ g: cl, speed: 4 + rng() * 6 });
  }
  return clouds;
}

export function buildWorld(scene, rng) {
  const group = new THREE.Group();
  const noise = makeNoise(17, 91);
  const heightAt = makeHeightAt(noise);

  const sunLight = new THREE.DirectionalLight(0xffd9a0, 1.05);
  sunLight.position.set(-1400, 900, -500);
  // Shadows: a 2048 map over a ±180 m ortho box that FOLLOWS the plane
  // (see update), so a 4000 m world still gets crisp local shadows —
  // the Kestrel's own shadow on the canyon floor included.
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -180;
  sunLight.shadow.camera.right = 180;
  sunLight.shadow.camera.top = 180;
  sunLight.shadow.camera.bottom = -180;
  sunLight.shadow.camera.near = 50;
  sunLight.shadow.camera.far = 1100;
  sunLight.shadow.bias = -0.0002;
  sunLight.shadow.normalBias = 1.5;
  scene.add(sunLight);
  scene.add(sunLight.target);
  scene.add(new THREE.HemisphereLight(0xbfd9ff, 0x8a6a4a, 0.55));
  scene.fog = new THREE.Fog(0xf2c99a, 700, 3800);
  scene.fog.color.convertSRGBToLinear();
  buildSky(scene);

  group.add(buildTerrain(heightAt, noise));
  buildLake(group);
  const boatPos = { x: riverX(300), z: 300 };
  buildBoat(group, boatPos);
  buildMesas(group, heightAt, rng);
  const sockCones = [];
  for (const rw of RUNWAYS) {
    const built = buildRunway(group, rw, rw.id === 'HOME');
    sockCones.push(built.sockCone);
  }
  buildProps(group, heightAt, rng);
  const beamPivot = buildLighthouse(group, heightAt);
  const clouds = buildClouds(group, rng);
  // Every colour in the world was authored in sRGB (see the terrain note):
  // convert each material once so the sRGB output pass shows the palette
  // as painted instead of a bleached version of it. Shared materials are
  // converted exactly once via the Set.
  const seenMats = new Set();
  group.traverse(o => {
    if (!o.isMesh || !o.material || seenMats.has(o.material)) return;
    seenMats.add(o.material);
    if (o.material.color) o.material.color.convertSRGBToLinear();
    if (o.material.emissive) o.material.emissive.convertSRGBToLinear();
  });
  scene.add(group);

  // The sun keeps its golden-hour bearing but rides with the plane, so
  // the shadow box above is always centred on the action.
  const SUN_OFF = new THREE.Vector3(-420, 270, -150);
  function update(dt, t, focus) {
    if (focus) {
      sunLight.position.set(focus.x + SUN_OFF.x, focus.y + SUN_OFF.y, focus.z + SUN_OFF.z);
      sunLight.target.position.set(focus.x, focus.y, focus.z);
      sunLight.target.updateMatrixWorld();
    }
    for (const cl of clouds) {
      cl.g.position.x += cl.speed * dt;
      if (cl.g.position.x > 2100) cl.g.position.x = -2100;
    }
    beamPivot.rotation.y = t * 0.45;
    for (let i = 0; i < sockCones.length; i++) {
      sockCones[i].rotation.y = Math.sin(t * 1.7 + i * 2.1) * 0.35;
      sockCones[i].rotation.x = Math.sin(t * 2.3 + i) * 0.07;
    }
  }

  return { group, heightAt, runways: RUNWAYS, boatPos, update, sun: sunLight };
}
