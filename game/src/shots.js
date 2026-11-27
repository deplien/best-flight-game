// shots.js — deterministic screenshot staging. When the page is opened
// with ?shot=<name>, main.js calls applyShot(G, name) after boot instead of
// starting the title state machine: the plane, the mission state, the HUD
// and the camera are posed exactly, G.frozen stops the simulation, and the
// render loop draws the one composed frame forever.

function riverX(z) { return 260 * Math.sin(z * 0.0016) + 120 * Math.sin(z * 0.004); }
function canyonHeading(z) {
  const slope = (riverX(z + 40) - riverX(z - 40)) / 80;
  return Math.atan2(slope, 1);
}
function $(id) { return document.getElementById(id); }

function setHUD(G, title, sub, distText) {
  $('objective-title').textContent = title;
  $('objective-sub').textContent = sub;
  $('objective-dist').textContent = distText || '';
  $('score-mission').textContent = title;
  $('score-stamps').textContent = 'STAMPS $' + Math.round(G.stamps).toLocaleString('en-US');
}

// Pose the plane mid-flight with coherent instruments: every field the
// gauges read is set, and vspeed is derived the way stepFlight derives it.
function posePlane(G, o) {
  const P = G.plane;
  P.pos.set(o.x, o.y, o.z);
  P.heading = o.heading;
  P.pitch = o.pitch || 0;
  P.roll = o.roll || 0;
  P.speed = o.speed;
  P.throttle = o.throttle;
  if (typeof o.fuel === 'number') P.fuel = o.fuel;
  P.vspeed = P.speed * Math.sin(P.pitch) - 1.8;
  P.onGround = false;
  P.gearDown = true;
  P.damage = 0;
  P.stalled = false;
  P.crashed = false;
  P.landed = null;
  P.smoking = false;
  P.ctrlPitch = 0;
  P.ctrlRoll = 0;
}

function aimAt(G, tx, tz) {
  const P = G.plane;
  G.targetBearing = Math.atan2(tx - P.pos.x, tz - P.pos.z);
}

const SHOTS = {
  // Cover: mid-canyon on the first contract, two rings already green, the
  // next gold rings strung down the river ahead, full HUD up.
  cover(G) {
    G.missions.startMission(0);
    G.missions.setProgress(2);
    G.stamps = 95;
    const z = 100;
    const x = riverX(z);
    posePlane(G, {
      x, z, y: G.world.heightAt(x, z) + 62,
      heading: canyonHeading(z), pitch: 0.03, roll: -0.18,
      speed: 46, throttle: 0.8, fuel: 88,
    });
    const next = G.missions.rings[2];
    aimAt(G, next.x, next.z);
    setHUD(G, 'FIRST RINGS', 'Ring 3 of 6 — thread the gold rings', '412 m');
  },

  // Rings: close chase shot, one hoop filling the middle distance, the
  // Kestrel banked slightly as she lines it up.
  rings(G) {
    G.missions.startMission(0);
    G.missions.setProgress(2);
    G.stamps = 95;
    const r = G.missions.rings[2];
    const back = 26;
    posePlane(G, {
      x: r.x - r.nx * back, z: r.z - r.nz * back, y: r.y + 1,
      heading: Math.atan2(r.nx, r.nz), pitch: 0.01, roll: -0.12,
      speed: 48, throttle: 0.85, fuel: 86,
    });
    aimAt(G, r.x, r.z);
    setHUD(G, 'FIRST RINGS', 'Ring 3 of 6 — thread the gold rings', '26 m');
  },

  // Landing: short final for Mesa Verde — gear down, descent on the
  // gauges, the far strip filling the windscreen.
  landing(G) {
    G.missions.startMission(1);
    G.stamps = 255;
    const rw = G.world.runways.find(r => r.id === 'FAR');
    const fx = Math.sin(rw.heading), fz = Math.cos(rw.heading);
    const along = -(rw.len / 2) - 190;   // 190 m short of the threshold
    posePlane(G, {
      x: rw.x + fx * along, z: rw.z + fz * along, y: rw.alt + 26,
      heading: rw.heading, pitch: -0.02, roll: 0.02,
      speed: 30, throttle: 0.25, fuel: 64,
    });
    aimAt(G, rw.x, rw.z);
    setHUD(G, 'MAIL FOR MESA VERDE', 'Land at MESA VERDE — mind your descent rate', '340 m');
  },

  // Storm: from the cockpit, fourth contract, tank low, gusts up, the
  // Kestrel banked gently over the canyon with the next ring ahead.
  // Staged ON ring 4's approach line, 130 m out: the cockpit then looks
  // straight down the canyon — river below, sky above, the gold ring
  // centred ahead — instead of across it into the east wall. The bank
  // is LEFT, into the river's westward turn: a right bank rolled the
  // east wall up across half the frame.
  storm(G) {
    G.missions.startMission(3);
    G.missions.setProgress(3, { phase: 'rings' });
    G.stamps = 640;
    G.cameraMode = 'cockpit';
    G.wind.x = 6; G.wind.z = 3; G.wind.gust = 0.9;
    const next = G.missions.rings[3];
    const back = 130;
    const x = next.x - next.nx * back;
    const z = next.z - next.nz * back;
    posePlane(G, {
      x, z, y: G.world.heightAt(x, z) + 70,
      heading: Math.atan2(next.nx, next.nz), pitch: -0.04, roll: -0.2,
      speed: 47, throttle: 0.75, fuel: 18,
    });
    aimAt(G, next.x, next.z);
    const dist = Math.round(Math.hypot(next.x - x, next.z - z));
    setHUD(G, 'STORM POST', 'Ring 4 of 5 — thread the gold rings', dist + ' m');
  },
};

export function applyShot(G, name) {
  const shot = SHOTS[name];
  if (!shot) return false;
  G.frozen = true;
  G.state = 'shot';
  G.cameraMode = 'chase';
  shot(G);
  // No overlays in a screenshot: title, briefs and end cards all hidden.
  document.querySelectorAll('.overlay').forEach(el => el.classList.remove('show'));
  const status = $('status');
  if (status) status.textContent = '';
  return true;
}
