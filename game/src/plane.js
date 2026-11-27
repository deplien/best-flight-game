// plane.js — the Kestrel bush plane: low-poly mesh build, visual updater and
// the arcade flight model. THREE is a global (vendored three.min.js).
//
// Conventions shared with every module:
//   forward = (sin h, 0, cos h), heading 0 = +Z, all units metres / seconds.
//   The plane group faces +Z (nose at +Z) and uses rotation order 'YXZ', so
//   main.js / updateVisuals can apply heading (Y), pitch (X), roll (Z).
//   P.pitch > 0 is nose-up; P.roll > 0 is banked right.
// Input contract (built by main.js from the keys):
//   input.pitch       -1..1, +1 = pull / nose-up command
//   input.roll        -1..1, -1 = ArrowLeft (bank left), +1 = ArrowRight
//   input.throttleDelta -1..1, rate of throttle change
//   input.brake       bool — wheel brakes on the ground, airbrake in the air
// G.plane state: { pos, heading, pitch, roll, speed, vspeed, throttle, fuel,
//   damage, gearDown, onGround, stalled, crashed, landed, smoking,
//   ctrlPitch, ctrlRoll } — landed is null or { runway, quality }.

const GEAR_H = 1.1;      // fuselage origin height above the ground on its gear
const STALL_BASE = 21;   // m/s at zero damage; +0.05 per damage point
const MAX_SPEED = 78;    // m/s hard cap (dives included)

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// A strut / spar between two points, as a thin cylinder aligned a -> b.
function strut(a, b, r, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

// Soft round sprite texture for the smoke puffs.
function makePuffTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(235,230,225,0.85)');
  grad.addColorStop(0.6, 'rgba(200,195,190,0.45)');
  grad.addColorStop(1, 'rgba(190,185,180,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------------------
// createPlane(scene): build the Kestrel from primitives, add it to the scene
// and return the group. Nose is +Z, origin at the fuselage centre, ground
// contact at y = -GEAR_H. Moving parts are exposed on group.userData:
// prop (spinning group), blades, propDisc, aileronL/R, elevator, rudder.
// ---------------------------------------------------------------------------
export function createPlane(scene) {
  const grp = new THREE.Group();
  grp.rotation.order = 'YXZ';

  // Phong skins with a real specular term: the airframe catches a sheen
  // as she banks through the sun, where Lambert left her flat cardboard.
  const orange = new THREE.MeshPhongMaterial({ color: 0xc75b21, shininess: 38, specular: 0x775533 });
  const orangeDark = new THREE.MeshPhongMaterial({ color: 0x9e4517, shininess: 30, specular: 0x664422 });
  const cream = new THREE.MeshPhongMaterial({ color: 0xf3e5c8, shininess: 55, specular: 0x666666 });
  const darkMetal = new THREE.MeshPhongMaterial({ color: 0x2b2724, shininess: 60, specular: 0x888888 });
  const tyre = new THREE.MeshPhongMaterial({ color: 0x1d1b1a, shininess: 12, specular: 0x333333 });
  const leather = new THREE.MeshPhongMaterial({ color: 0x7a4a26, shininess: 22, specular: 0x443322 });
  const cheat = new THREE.MeshPhongMaterial({ color: 0x5a2c14, shininess: 42, specular: 0x664433 });
  const wingGrey = new THREE.MeshPhongMaterial({ color: 0xb9b3a4, shininess: 40, specular: 0x555555 });
  const glass = new THREE.MeshPhongMaterial({
    color: 0x1c2a33, shininess: 90, specular: 0x99bbcc,
  });

  // Fuselage: engine cowling, cabin body and a tapered tail cone (~8 m long).
  grp.add(box(1.5, 1.45, 1.7, orange, 0, 0.05, 2.75));       // cowling
  grp.add(box(1.2, 1.1, 0.5, darkMetal, 0, 0.05, 3.75));     // nose plate
  grp.add(box(1.7, 1.8, 3.6, orange, 0, 0.25, 0.5));         // cabin body
  grp.add(box(1.74, 0.26, 3.3, cheat, 0, 0.08, 0.45));       // cheatline stripe
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.82, 3.6, 8), orangeDark);
  tail.rotation.x = -Math.PI / 2;                            // narrow end to -Z
  tail.position.set(0, 0.5, -2.3);
  grp.add(tail);
  grp.add(box(1.42, 0.85, 2.0, glass, 0, 1.28, 1.05));       // canopy
  grp.add(box(0.12, 0.12, 0.5, darkMetal, -0.6, -0.55, 2.6)); // exhaust stub
  grp.add(box(0.04, 0.5, 0.04, darkMetal, 0, 1.95, 0.2));    // antenna mast

  // High wing (span 11 m) with cream skin, orange tips and separate ailerons.
  // Two-tone: a light-grey underside skin a hair below the cream top, so
  // the wing has a modelled thickness from below instead of one flat slab.
  grp.add(box(10.9, 0.05, 1.8, wingGrey, 0, 1.545, 0.85));
  grp.add(box(11, 0.16, 1.85, cream, 0, 1.66, 0.85));
  grp.add(box(1.0, 0.17, 1.85, orange, 5.0, 1.66, 0.85));
  grp.add(box(1.0, 0.17, 1.85, orange, -5.0, 1.66, 0.85));
  const aileronGeo = new THREE.BoxGeometry(2.4, 0.08, 0.55);
  const aileronL = new THREE.Mesh(aileronGeo, cream);
  aileronL.position.set(3.9, 1.66, -0.32);
  const aileronR = new THREE.Mesh(aileronGeo, cream);
  aileronR.position.set(-3.9, 1.66, -0.32);
  grp.add(aileronL, aileronR);
  // Wing struts, two per side, fuselage low point up to the wing underside.
  const strutMat = new THREE.MeshLambertMaterial({ color: 0x8a8378 });
  for (const s of [1, -1]) {
    grp.add(strut(new THREE.Vector3(s * 0.8, -0.5, 1.5), new THREE.Vector3(s * 2.6, 1.58, 1.15), 0.045, strutMat));
    grp.add(strut(new THREE.Vector3(s * 0.8, -0.5, 0.2), new THREE.Vector3(s * 2.6, 1.58, 0.55), 0.045, strutMat));
  }

  // Tail feathers: tailplane + elevator, fin + rudder (cream tip on the fin).
  grp.add(box(3.7, 0.13, 1.05, cream, 0, 0.72, -3.85));
  const elevator = box(3.7, 0.07, 0.5, cream, 0, 0.72, -4.55);
  grp.add(elevator);
  grp.add(box(0.13, 1.5, 1.15, orange, 0, 1.5, -3.8));
  grp.add(box(0.14, 0.4, 1.15, cream, 0, 2.2, -3.8));
  const rudder = box(0.07, 1.3, 0.5, orangeDark, 0, 1.45, -4.55);
  grp.add(rudder);

  // Propeller: hub + 2-blade group that spins, plus a translucent blur disc
  // that fades in at high RPM while the real blades fade out.
  const prop = new THREE.Group();
  prop.position.set(0, 0.05, 4.15);
  const hub = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.42, 10), darkMetal);
  hub.rotation.x = Math.PI / 2;
  prop.add(hub);
  const blades = new THREE.Group();
  const bladeMat = new THREE.MeshLambertMaterial({ color: 0x4a3421 });
  blades.add(box(0.17, 2.75, 0.05, bladeMat, 0, 0, 0));
  blades.add(box(0.19, 0.34, 0.055, cream, 0, 1.22, 0));
  blades.add(box(0.19, 0.34, 0.055, cream, 0, -1.22, 0));
  prop.add(blades);
  grp.add(prop);
  const propDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1.42, 24),
    new THREE.MeshBasicMaterial({
      color: 0xeeeeee, transparent: true, opacity: 0,
      side: THREE.DoubleSide, depthWrite: false,
    }));
  propDisc.position.set(0, 0.05, 4.08);
  grp.add(propDisc);

  // Fixed landing gear: two braced main wheels + a tail wheel. Wheel bottoms
  // sit exactly at y = -GEAR_H so the flight model's ground offset matches.
  const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 14);
  const hubGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.32, 10);
  for (const s of [1, -1]) {
    grp.add(strut(new THREE.Vector3(s * 0.6, -0.6, 1.3), new THREE.Vector3(s * 1.0, -0.68, 1.3), 0.06, strutMat));
    grp.add(strut(new THREE.Vector3(s * 0.6, -0.6, 0.75), new THREE.Vector3(s * 1.0, -0.68, 1.3), 0.05, strutMat));
    const wheel = new THREE.Mesh(wheelGeo, tyre);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(s * 1.0, -0.68, 1.3);
    grp.add(wheel);
    // Wheel pants: an orange fairing over the top of each main wheel.
    grp.add(box(0.36, 0.52, 1.05, orangeDark, s * 1.0, -0.42, 1.3));
    const hubcap = new THREE.Mesh(hubGeo, cream);
    hubcap.rotation.z = Math.PI / 2;
    hubcap.position.copy(wheel.position);
    grp.add(hubcap);
  }
  grp.add(strut(new THREE.Vector3(0, -0.1, -3.6), new THREE.Vector3(0, -0.9, -3.75), 0.04, strutMat));
  const tailWheel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 10), tyre);
  tailWheel.rotation.z = Math.PI / 2;
  tailWheel.position.set(0, -0.9, -3.75);
  grp.add(tailWheel);

  // Navigation lights: port (+X) red, starboard (-X) green, white at the tail.
  const lightGeo = new THREE.SphereGeometry(0.08, 8, 6);
  const portLight = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0xff2a1a }));
  portLight.position.set(5.52, 1.66, 0.85);
  const stbdLight = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0x2aff5a }));
  stbdLight.position.set(-5.52, 1.66, 0.85);
  const tailLight = new THREE.Mesh(lightGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
  tailLight.position.set(0, 0.75, -4.15);
  grp.add(portLight, stbdLight, tailLight);

  // The mail satchel, strapped to the port side of the fuselage.
  grp.add(box(0.55, 0.75, 1.0, leather, 1.02, 0.05, -0.5));
  grp.add(box(0.58, 0.1, 1.04, darkMetal, 1.02, 0.32, -0.5));
  grp.add(box(0.58, 0.1, 1.04, darkMetal, 1.02, -0.22, -0.5));

  // Smoke system: a pool of sprites living in the scene (world space), so
  // puffs stay behind as the plane moves on. Recycled round-robin.
  const smokeTex = makePuffTexture();
  const pool = [];
  for (let i = 0; i < 24; i++) {
    const mat = new THREE.SpriteMaterial({
      map: smokeTex, transparent: true, opacity: 0, depthWrite: false,
    });
    const spr = new THREE.Sprite(mat);
    spr.visible = false;
    spr.scale.set(1, 1, 1);
    scene.add(spr);
    pool.push({ spr, life: 0, ttl: 1.6, vel: new THREE.Vector3() });
  }

  grp.userData.prop = prop;
  grp.userData.blades = blades;
  grp.userData.propDisc = propDisc;
  grp.userData.aileronL = aileronL;
  grp.userData.aileronR = aileronR;
  grp.userData.elevator = elevator;
  grp.userData.rudder = rudder;
  grp.userData.smoke = { pool, next: 0, timer: 0 };

  // The livery colours were picked in sRGB; with the renderer's sRGB
  // output encoding they must be stored linear or she renders bleached.
  for (const m of [orange, orangeDark, cream, darkMetal, tyre, leather,
    cheat, wingGrey, glass, strutMat, bladeMat]) {
    m.color.convertSRGBToLinear();
  }

  // The whole airframe casts shadows (her own shadow on the canyon floor
  // is the game's best altitude cue) — except the prop blur disc, which
  // is invisible and would stamp a phantom circle on the ground.
  grp.traverse(o => { if (o.isMesh) o.castShadow = true; });
  propDisc.castShadow = false;

  scene.add(grp);
  return grp;
}

// ---------------------------------------------------------------------------
// updateVisuals(G, dt): pose the group from the flight state, spin the prop,
// deflect the control surfaces from the pilot's last inputs, and run the
// smoke puffs while the plane is smoking. main.js sets G.planeGroup to the
// group createPlane returned (G.plane.group also accepted).
// ---------------------------------------------------------------------------
export function updateVisuals(G, dt) {
  const grp = G.planeGroup || (G.plane && G.plane.group);
  if (!grp) return;
  const P = G.plane;
  const u = grp.userData;

  grp.position.set(P.pos.x, P.pos.y, P.pos.z);
  grp.rotation.set(-P.pitch, P.heading, P.roll); // order 'YXZ': Y then X then Z

  // Prop: spin rate follows throttle and airflow; blur disc trades places
  // with the solid blades once the RPM is up.
  if (u.prop) u.prop.rotation.z -= (2 + P.throttle * 46 + P.speed * 0.25) * dt;
  if (u.propDisc) {
    const o = clamp((P.throttle - 0.3) * 1.1, 0, 0.32);
    u.propDisc.material.opacity = o;
    if (u.blades) u.blades.visible = o < 0.2;
  }

  // Control surfaces mirror the pilot's current inputs.
  const ci = P.ctrlRoll || 0;
  const cp = P.ctrlPitch || 0;
  if (u.aileronL) u.aileronL.rotation.x = ci * 0.5;
  if (u.aileronR) u.aileronR.rotation.x = -ci * 0.5;
  if (u.elevator) u.elevator.rotation.x = -cp * 0.45;
  if (u.rudder) u.rudder.rotation.y = ci * 0.3;

  // Smoke: emit from the tail while smoking, drift up and back, fade out.
  const smoke = u.smoke;
  if (smoke) {
    if (P.smoking) {
      smoke.timer -= dt;
      if (smoke.timer <= 0) {
        smoke.timer = 0.06;
        const puff = smoke.pool[smoke.next];
        smoke.next = (smoke.next + 1) % smoke.pool.length;
        const fx = Math.sin(P.heading), fz = Math.cos(P.heading);
        puff.spr.position.set(
          P.pos.x - fx * 3.8, P.pos.y + 0.3, P.pos.z - fz * 3.8);
        puff.vel.set(-fx * 2.5, 2.2, -fz * 2.5);
        puff.life = 0;
        puff.ttl = 1.4 + Math.random() * 0.5;
        puff.spr.visible = true;
      }
    }
    for (const puff of smoke.pool) {
      if (!puff.spr.visible) continue;
      puff.life += dt;
      if (puff.life >= puff.ttl) { puff.spr.visible = false; continue; }
      puff.spr.position.addScaledVector(puff.vel, dt);
      const k = puff.life / puff.ttl;
      const s = 1 + k * 2.6;
      puff.spr.scale.set(s, s, 1);
      puff.spr.material.opacity = 0.55 * (1 - k);
    }
  }
}

// ---------------------------------------------------------------------------
// resetPlane(G, runway, headingOffset): park the Kestrel at a runway
// threshold, engine off, tank full, airframe clean, ready for a sortie.
// ---------------------------------------------------------------------------
export function resetPlane(G, runway, headingOffset) {
  const P = G.plane;
  const h = runway.heading + (headingOffset || 0);
  const back = runway.len / 2 - 40; // start 40 m in from the threshold
  P.pos.set(
    runway.x - Math.sin(h) * back,
    0,
    runway.z - Math.cos(h) * back);
  P.pos.y = G.world.heightAt(P.pos.x, P.pos.z) + GEAR_H;
  P.heading = h;
  P.pitch = 0;
  P.roll = 0;
  P.speed = 0;
  P.vspeed = 0;
  P.throttle = 0;
  P.fuel = 100;
  P.damage = 0;
  P.gearDown = true; // fixed gear — always down, kept for landing flavour
  P.onGround = true;
  P.stalled = false;
  P.crashed = false;
  P.landed = null;
  P.smoking = false;
  P.ctrlPitch = 0;
  P.ctrlRoll = 0;
  return P;
}

// Touchdown evaluation, run once on the airborne -> ground transition.
// Decides between a graded runway landing, a rough-field put-down and a
// crash, and charges damage accordingly. vy is the descent rate at contact.
function evaluateTouchdown(G) {
  const P = G.plane;
  const vy = P.vspeed;

  // Is the contact point inside a runway strip? Transform into the strip's
  // local frame: along the heading, across perpendicular to it.
  let strip = null;
  for (const r of G.world.runways) {
    const dx = P.pos.x - r.x;
    const dz = P.pos.z - r.z;
    const fx = Math.sin(r.heading);
    const fz = Math.cos(r.heading);
    const along = dx * fx + dz * fz;
    const across = dx * -fz + dz * fx; // right vector is (-cos h, sin h)
    if (Math.abs(across) <= 13 && Math.abs(along) <= r.len / 2) { strip = r; break; }
  }

  const crash = () => {
    P.crashed = true;
    P.damage = 100;
    P.speed = 0;
    P.throttle = 0;
    P.pitch = -0.12; // nose-down, one-wing-low wreck pose for updateVisuals
    P.roll = 0.42;
    P.landed = null;
  };

  if (vy < -5.5) { crash(); return; } // arrived far too fast, anywhere

  if (strip) {
    if (!P.gearDown) { // belly landing (fixed gear: flavour path only)
      P.damage = Math.min(100, P.damage + 25);
      P.landed = { runway: strip.id, quality: 'BELLY' };
      return;
    }
    let quality = vy >= -1.6 ? 'SMOOTH' : vy >= -2.6 ? 'FIRM' : 'HARD';
    let dmg = quality === 'HARD' ? 12 : 0;
    if (vy < -3.2) { quality = 'HARD'; dmg = 30; }      // below the graded band
    if (P.speed > 46) { quality = 'HARD'; dmg = Math.max(dmg, 15); } // too hot
    P.damage = Math.min(100, P.damage + dmg);
    P.landed = { runway: strip.id, quality };
    return;
  }

  // Off-strip: only a slow, gentle arrival counts as a rough-field landing.
  if (vy >= -2.2 && P.speed <= 30) {
    P.damage = Math.min(100, P.damage + 10);
    P.landed = { runway: null, quality: 'ROUGH' };
    return;
  }
  crash();
}

// ---------------------------------------------------------------------------
// stepFlight(G, input, dt): advance the flight model one step.
//
// One coherent formulation, used everywhere below:
//   velocity = (sin h * cos p, sin p, cos h * cos p) * speed
//   pos += velocity * dt, then pos.y -= sink * dt while airborne, where
//   sink = 1.8 + stall 6.5 + |roll| * 1.2 (the wing's tax for flying slow,
//   stalled or banked). So the net climb rate P.vspeed = speed*sin(p) - sink.
// Speed itself integrates thrust - drag - gravity along the flight path.
// ---------------------------------------------------------------------------
export function stepFlight(G, input, dt) {
  const P = G.plane;
  dt = Math.min(dt, 0.05); // never let a hitched frame teleport the plane
  if (dt <= 0) return P;
  P.ctrlPitch = input.pitch || 0;
  P.ctrlRoll = input.roll || 0;

  if (P.crashed) { // a wreck just settles; missions read P.crashed
    P.throttle = 0;
    P.speed = Math.max(0, P.speed - 9 * dt);
    P.smoking = true;
    return P;
  }

  const stallSpeed = STALL_BASE + P.damage * 0.05; // damage makes her twitchier
  const airborne = !P.onGround;

  // Throttle and fuel. Flameout at empty: the lever is forced to zero.
  // Burn is tuned so a full tank lasts ~4-5 minutes of mixed flying.
  if (P.fuel > 0) {
    P.throttle = clamp(P.throttle + (input.throttleDelta || 0) * dt * 0.5, 0, 1);
    if (P.throttle > 0.02 || airborne) {
      P.fuel = Math.max(0, P.fuel - dt * (0.10 + P.throttle * 0.38));
    }
  } else {
    P.throttle = 0;
  }

  P.stalled = airborne && P.speed < stallSpeed;

  // Controls. Authority grows with airflow; on the ground roll the elevator
  // only answers once she is nearly flying, and the wings stay level.
  const authority = clamp(P.speed / 26, 0, 1);
  let targetPitch;
  if (airborne) {
    targetPitch = P.ctrlPitch * 0.5 * (0.35 + 0.65 * authority);
  } else {
    targetPitch = (P.speed > STALL_BASE - 2 && P.ctrlPitch > 0)
      ? P.ctrlPitch * 0.35 : 0;
  }
  if (P.stalled) targetPitch = Math.min(targetPitch, 0); // no mushing upward
  const targetRoll = airborne ? P.ctrlRoll * 0.95 * (0.3 + 0.7 * authority) : 0;
  P.pitch += (targetPitch - P.pitch) * Math.min(1, dt * 3.4);
  P.roll += (targetRoll - P.roll) * Math.min(1, dt * 4.2);
  if (P.stalled) { // the nose drops away whether the pilot likes it or not
    P.pitch += (-0.38 - P.pitch) * Math.min(1, dt * 1.7);
  }

  // Heading: banked turns in the air, gentle nosewheel steering on the roll.
  if (airborne) {
    P.heading += -P.roll * (P.speed / 38) * dt * 1.15;
  } else if (P.speed > 2) {
    P.heading += -P.ctrlRoll * clamp(P.speed / 30, 0, 1) * dt * 0.55;
  }

  // Speed: engine thrust (damage saps it) against parasite + turn drag and
  // the gravity component along the flight path; brakes bite on the ground.
  const thrust = P.throttle * 14 * (1 - P.damage * 0.004);
  let drag = 0.0035 * P.speed * P.speed + Math.abs(P.roll) * P.speed * 0.045;
  if (input.brake && airborne) drag += 5.5; // airbrake: spoilers out
  const along = thrust - drag - (airborne ? 9.8 * Math.sin(P.pitch) : 0);
  P.speed = clamp(P.speed + along * dt, 0, MAX_SPEED);
  if (!airborne) {
    P.speed = Math.max(0, P.speed - (1.0 + (input.brake ? 6.5 : 0)) * dt);
  }

  // Position: the formulation in the header, plus wind drift when airborne
  // (mission 4 raises G.wind.gust to make the storm run a fight).
  const sink = airborne ? 1.8 + (P.stalled ? 6.5 : 0) + Math.abs(P.roll) * 1.2 : 0;
  P.vspeed = P.speed * Math.sin(P.pitch) - sink;
  const cp = Math.cos(P.pitch);
  P.pos.x += Math.sin(P.heading) * cp * P.speed * dt;
  P.pos.z += Math.cos(P.heading) * cp * P.speed * dt;
  P.pos.y += P.vspeed * dt;
  if (airborne && G.wind) {
    const g = 1 + (G.wind.gust || 0);
    P.pos.x += G.wind.x * g * dt;
    P.pos.z += G.wind.z * g * dt;
  }

  // Ground contact, landing evaluation and takeoff. The frame's starting
  // state decides: a plane that starts on her gear can only leave it through
  // the takeoff gate (fast enough, nose up, climbing) — the integration
  // nudging pos.y a hair above the floor while rolling is not a liftoff.
  const groundY = G.world.heightAt(P.pos.x, P.pos.z);
  const floorY = groundY + GEAR_H;
  if (!airborne) {
    if (!P.crashed && P.speed > stallSpeed + 2 && P.pitch > 0.10 && P.vspeed > 0) {
      P.onGround = false; // she unsticks — a fresh sortie, landing forgotten
      P.landed = null;
    } else {
      P.pos.y = floorY;
      P.onGround = true;
      if (P.speed < 8) { // parked attitude: wings and nose settle level
        P.pitch += (0 - P.pitch) * Math.min(1, dt * 5);
        P.roll += (0 - P.roll) * Math.min(1, dt * 5);
      }
    }
  } else if (P.pos.y <= floorY) {
    evaluateTouchdown(G);
    P.pos.y = floorY;
    P.onGround = true;
  } else {
    P.onGround = false;
  }

  P.smoking = P.crashed || P.damage > 45;
  return P;
}
