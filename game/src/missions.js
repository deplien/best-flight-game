// missions.js — the four Kestrel Post mail contracts: ring runs down the
// canyon, a mail landing at Mesa Verde, a supply drop to the lake boat and
// the storm run home. Owns the ring meshes, the supply crate, the score in
// STAMPS, the objective HUD lines and the mission state machine.
//
// main.js wires it as: const missions = createMissions(G); G.missions = it.
// It calls missions.update(dt) only while state === 'flying', and forwards
// Space to missions.dropCrate(), R (after a failure) to missions.retry().
// G helpers used: G.banner(text, ms), G.say(text), G.showBrief(i),
// G.showDebrief(html), G.showEnd(html), G.showCrash(title, body),
// G.audio {chime, jingle, thud, drop}, G.world {heightAt, runways, boatPos}.
// Failure is signalled by setting G.state = 'crashed' after showCrash.

const RING_ZS = [-700, -350, 0, 350, 700, 1050];       // M1 ring stations
const STORM_ZS = [-600, -200, 200, 600, 1000];        // M4 ring stations
const RING_R = 14;                                    // torus radius (m)
const PASS_DIST = 30;        // max |along-track| for a crossing to count

function riverX(z) { return 260 * Math.sin(z * 0.0016) + 120 * Math.sin(z * 0.004); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function fmt(n) { return Math.round(n).toLocaleString('en-US'); }

const LAND_PAY = { SMOOTH: 120, FIRM: 80, HARD: 40, ROUGH: 30, BELLY: 20 };
const LAND_WORD = {
  SMOOTH: 'a greaser', FIRM: 'a firm arrival', HARD: 'a hard thump',
  ROUGH: 'a rough-field put-down', BELLY: 'a belly slide',
};

export function createMissions(G) {
  const P = G.plane;
  const W = G.world;
  const home = W.runways.find(r => r.id === 'HOME');
  const far = W.runways.find(r => r.id === 'FAR');

  const group = new THREE.Group();
  G.scene.add(group);

  // ---- shared scenery for objectives -------------------------------------
  const ringMat = new THREE.MeshLambertMaterial({
    color: 0xd9a419, emissive: 0x6b4d05,
  });
  const ringDoneMat = new THREE.MeshLambertMaterial({
    color: 0x3f9e4d, emissive: 0x14401c,
  });
  const ringGeo = new THREE.TorusGeometry(RING_R, 0.9, 10, 28);

  // A pulsing marker ring on the lake for the supply drop (M3).
  const dropRing = new THREE.Mesh(
    new THREE.TorusGeometry(20, 1.1, 8, 32),
    new THREE.MeshLambertMaterial({ color: 0x2e7fd9, emissive: 0x0d3355 }));
  dropRing.rotation.x = Math.PI / 2;
  dropRing.position.set(W.boatPos.x, -28.6, W.boatPos.z);
  dropRing.visible = false;
  group.add(dropRing);

  // The supply crate: a banded wooden box that falls under gravity.
  const crate = new THREE.Group();
  const crateMat = new THREE.MeshLambertMaterial({ color: 0xa9743c });
  const bandMat = new THREE.MeshLambertMaterial({ color: 0x4a3421 });
  crate.add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), crateMat));
  for (const off of [-0.45, 0.45]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(1.56, 1.56, 0.18), bandMat);
    band.position.z = off;
    crate.add(band);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.56, 1.56), bandMat);
    strap.position.x = off;
    crate.add(strap);
  }
  crate.visible = false;
  group.add(crate);

  // ---- campaign definitions ----------------------------------------------
  function canyonRing(z, lift) {
    const x = riverX(z);
    const y = W.heightAt(x, z) + lift;
    // Face the ring across the canyon's direction of travel (~+Z, tilted by
    // the river's local slope dx/dz).
    const slope = (riverX(z + 40) - riverX(z - 40)) / 80;
    const heading = Math.atan2(slope, 1);
    return { x, y, z, heading };
  }

  const DEFS = [
    {
      name: 'FIRST RINGS',
      sub: 'Contract 1 of 4 — shake-down run',
      brief: 'The Kestrel is fuelled, the mail is aboard and the canyon is ' +
        'showing off. Take off from HOME FIELD, thread all six gold rings ' +
        'down the canyon, then come back and land at HOME FIELD.<br><br>' +
        'Rings pay $40, dead-centre pays $15 more. A landing pays by how ' +
        'gentle it is. Mind the stall: below 21 m/s she stops flying and ' +
        'starts falling.',
      build() { return RING_ZS.map(z => canyonRing(z, 55 + ((z * 7) % 3) * 7 - 7)); },
      startAt: 'HOME', endAt: 'HOME',
    },
    {
      name: 'MAIL FOR MESA VERDE',
      sub: 'Contract 2 of 4 — the long leg north-east',
      brief: 'Mesa Verde is waiting on its mail and its medicine. Take off ' +
        'from HOME FIELD and put her down at MESA VERDE, the far strip on ' +
        'the high plateau.<br><br>The landing IS the delivery: a greaser ' +
        'pays $120, a firm one $80, and anything harder pays less and bends ' +
        'the aeroplane. Watch your descent rate on short final.',
      build() { return []; },
      startAt: 'HOME', endAt: 'FAR',
    },
    {
      name: 'SUPPLY DROP',
      sub: 'Contract 3 of 4 — the lake boat',
      brief: 'A fishing boat on the canyon lake is out of everything. A ' +
        'crate is slung under the Kestrel: fly to the boat, get below ' +
        '120 m and slower than 45 m/s, and press SPACE to drop it inside ' +
        'the blue ring.<br><br>The crate keeps your speed when it leaves — ' +
        'drop early, it drifts long. On target pays $150. Then land back ' +
        'at HOME FIELD.',
      build() { return []; },
      startAt: 'HOME', endAt: 'HOME', drop: true,
    },
    {
      name: 'STORM POST',
      sub: 'Contract 4 of 4 — weather moving in',
      brief: 'Last run of the day and the weather has turned. Gusts will ' +
        'shove the Kestrel sideways down the canyon and the tank starts ' +
        'at 55 — no loitering.<br><br>Thread five rings in the blow, then ' +
        'land at HOME FIELD to close the route. The postmaster pays a ' +
        '$100 completion bonus per contract, and this one ends the day.',
      build() { return STORM_ZS.map(z => canyonRing(z, 62 + ((z * 5) % 3) * 6 - 6)); },
      startAt: 'HOME', endAt: 'HOME', storm: true,
    },
  ];

  // ---- live state ----------------------------------------------------------
  const S = {
    index: -1,          // current mission index (-1 = none yet)
    def: null,
    rings: [],          // {mesh, x,y,z, nx,nz, passed, prevAlong}
    ringsPassed: 0,
    phase: 'rings',     // 'rings' | 'drop' | 'land' | 'done'
    crateState: 'slung',// 'slung' | 'falling' | 'down'
    crateVel: null,
    dropDone: false,
    lastLanded: null,   // last P.landed object seen (edge detection)
    wasAirborne: false,
    complete: false,
    failed: false,
    elapsed: 0,
  };

  function $(id) { return document.getElementById(id); }

  function setObjective(title, sub, distText) {
    $('objective-title').textContent = title;
    $('objective-sub').textContent = sub;
    $('objective-dist').textContent = distText || '';
    $('score-mission').textContent = S.def ? S.def.name : 'No contract';
    $('score-stamps').textContent = 'STAMPS $' + fmt(G.stamps);
  }

  function award(n, why) {
    G.stamps += n;
    if (why) G.say(why + '  +$' + n);
    $('score-stamps').textContent = 'STAMPS $' + fmt(G.stamps);
  }

  function clearRings() {
    for (const r of S.rings) group.remove(r.mesh);
    S.rings = [];
  }

  function buildRings(def) {
    clearRings();
    for (const spec of def.build()) {
      const mesh = new THREE.Mesh(ringGeo, ringMat);
      mesh.position.set(spec.x, spec.y, spec.z);
      mesh.rotation.y = spec.heading; // torus axis (local Z) along travel
      group.add(mesh);
      S.rings.push({
        mesh, x: spec.x, y: spec.y, z: spec.z,
        nx: Math.sin(spec.heading), nz: Math.cos(spec.heading),
        passed: false, prevAlong: null,
      });
    }
    S.ringsPassed = 0;
  }

  // ---- mission lifecycle ---------------------------------------------------
  function startMission(i) {
    S.index = i;
    S.def = DEFS[i];
    S.complete = false;
    S.failed = false;
    S.elapsed = 0;
    S.lastLanded = null;
    S.wasAirborne = false;
    S.crateState = 'slung';
    S.dropDone = false;
    crate.visible = false;
    dropRing.visible = !!S.def.drop;

    const startRw = S.def.startAt === 'FAR' ? far : home;
    const { resetPlane } = G.planeApi;
    resetPlane(G, startRw, 0);
    if (S.def.storm) P.fuel = 55; else P.fuel = 100;
    G.wind.x = 0; G.wind.z = 0; G.wind.gust = 0;

    buildRings(S.def);
    S.phase = S.rings.length ? 'rings' : (S.def.drop ? 'drop' : 'land');
    setObjective(S.def.name, objectiveSub(), '');
  }

  function objectiveSub() {
    const d = S.def;
    if (!d) return '';
    if (S.phase === 'rings') {
      return 'Ring ' + (S.ringsPassed + 1) + ' of ' + S.rings.length +
        ' — thread the gold rings';
    }
    if (S.phase === 'drop') {
      return S.crateState === 'slung'
        ? 'Drop the crate on the boat — SPACE, low and slow'
        : 'Crate away — head home and land';
    }
    const dest = d.endAt === 'FAR' ? 'MESA VERDE' : 'HOME FIELD';
    return 'Land at ' + dest + ' — mind your descent rate';
  }

  function targetPoint() {
    if (S.phase === 'rings') {
      const r = S.rings.find(r => !r.passed);
      return r ? { x: r.x, y: r.y, z: r.z } : null;
    }
    if (S.phase === 'drop' && S.crateState === 'slung') {
      return { x: W.boatPos.x, y: -29, z: W.boatPos.z };
    }
    const rw = S.def.endAt === 'FAR' ? far : home;
    return { x: rw.x, y: rw.alt, z: rw.z };
  }

  function fail(title, body) {
    if (S.failed || S.complete) return;
    S.failed = true;
    if (G.audio) G.audio.thud();
    G.showCrash(title, body);
    G.state = 'crashed';
  }

  function completeMission(landing) {
    S.complete = true;
    S.phase = 'done';
    let html = '';
    if (landing) {
      const pay = LAND_PAY[landing.quality] || 0;
      if (pay > 0) award(pay, 'Landing — ' + LAND_WORD[landing.quality]);
      html += 'Touchdown at ' + (landing.runway === 'FAR' ? 'MESA VERDE' : 'HOME FIELD') +
        ': ' + LAND_WORD[landing.quality] + ' (+$' + pay + ').<br>';
      if (P.damage > 0) html += 'The Kestrel took ' + Math.round(P.damage) +
        '% damage on the way. The mechanic sighs, audibly.<br>';
    }
    award(100, 'Contract complete');
    html += '<br><b>' + S.def.name + ' — delivered.</b><br>' +
      'Stamps banked so far: <b>$' + fmt(G.stamps) + '</b>';
    if (G.audio) G.audio.jingle();
    if (S.index + 1 < DEFS.length) {
      G.showDebrief(html);
      G.state = 'debrief';
    } else {
      G.showEnd('<b>Every contract delivered.</b><br><br>' + html +
        '<br><br>Final stamps: <b>$' + fmt(G.stamps) + '</b>. ' +
        'The canyon keeps its schedule. You kept yours.');
      G.state = 'end';
    }
  }

  // ---- the crate -------------------------------------------------------------
  function dropCrate() {
    if (!S.def || !S.def.drop || S.crateState !== 'slung') return;
    if (P.onGround) { G.say('The crate drops when you are flying, not parked.'); return; }
    const agl = P.pos.y - W.heightAt(P.pos.x, P.pos.z);
    if (agl > 120) { G.say('Too high — the crate would scatter. Below 120 m.'); return; }
    if (P.speed >= 45) { G.say('Too fast — slow below 45 m/s or it drifts long.'); return; }
    S.crateState = 'falling';
    crate.visible = true;
    crate.position.copy(P.pos);
    crate.position.y -= 1.6;
    S.crateVel = {
      x: Math.sin(P.heading) * Math.cos(P.pitch) * P.speed,
      y: Math.sin(P.pitch) * P.speed - 1,
      z: Math.cos(P.heading) * Math.cos(P.pitch) * P.speed,
    };
    if (G.audio) G.audio.drop();
    G.say('Crate away!');
  }

  function stepCrate(dt) {
    if (S.crateState !== 'falling') return;
    S.crateVel.y -= 22 * dt; // draggy crate, not a bomb
    crate.position.x += S.crateVel.x * dt;
    crate.position.y += S.crateVel.y * dt;
    crate.position.z += S.crateVel.z * dt;
    crate.rotation.x += dt * 1.2;
    const floor = Math.max(W.heightAt(crate.position.x, crate.position.z), -30.4);
    if (crate.position.y <= floor + 0.75) {
      crate.position.y = floor + 0.75;
      S.crateState = 'down';
      const d = Math.hypot(crate.position.x - W.boatPos.x, crate.position.z - W.boatPos.z);
      if (d <= 55) {
        S.dropDone = true;
        award(150, 'Crate on the boat');
        G.banner('SUPPLIES DELIVERED', 2400);
        if (G.audio) G.audio.chime();
      } else {
        G.say('The crate splashed down ' + Math.round(d) +
          ' m from the boat. The fish thank you.');
        G.banner('CRATE MISSED', 2200);
      }
      S.phase = 'land';
    }
  }

  // ---- per-frame update ------------------------------------------------------
  function update(dt) {
    if (!S.def || S.complete || S.failed) return;
    S.elapsed += dt;
    const d = S.def;

    // Storm: wandering gusts while M4 runs.
    if (d.storm) {
      const t = S.elapsed;
      G.wind.x = Math.sin(t * 0.45) * 5.5 + Math.sin(t * 1.31) * 3.0;
      G.wind.z = Math.cos(t * 0.38) * 4.0;
      G.wind.gust = 0.5 + 0.5 * Math.sin(t * 0.9);
    }

    // Ring passes: signed distance along the ring's axis flips sign as the
    // plane crosses the ring plane; count it if the crossing point is
    // inside the hoop.
    if (S.phase === 'rings') {
      for (const r of S.rings) {
        if (r.passed) continue;
        const along = (P.pos.x - r.x) * r.nx + (P.pos.z - r.z) * r.nz;
        if (r.prevAlong !== null && r.prevAlong < 0 && along >= 0 && along < PASS_DIST + 20) {
          const px = P.pos.x - along * r.nx;
          const pz = P.pos.z - along * r.nz;
          const off = Math.hypot(px - r.x, pz - r.z);
          const dy = P.pos.y - r.y;
          const radial = Math.hypot(off, dy);
          if (radial <= RING_R) {
            r.passed = true;
            r.mesh.material = ringDoneMat;
            S.ringsPassed++;
            const centre = radial <= RING_R * 0.45;
            award(centre ? 55 : 40, centre ? 'Dead centre!' : 'Ring ' + S.ringsPassed + ' of ' + S.rings.length);
            if (G.audio) G.audio.chime();
            G.banner('RING ' + S.ringsPassed + ' / ' + S.rings.length, 1300);
            if (S.ringsPassed >= S.rings.length) {
              S.phase = d.drop ? 'drop' : 'land';
              G.say(d.endAt === 'FAR' ? 'All rings done. Mesa Verde is waiting.' : 'All rings done. Bring her home.');
            }
          }
        }
        r.prevAlong = along;
        break; // only the next ring is live
      }
    }

    stepCrate(dt);
    if (dropRing.visible) {
      const s = 1 + Math.sin(S.elapsed * 3) * 0.08;
      dropRing.scale.set(s, s, 1);
    }

    // Landing / crash edges.
    if (P.crashed) {
      fail('Down in the canyon',
        'The Kestrel is down. The mail will be late, the canyon is ' +
        'unimpressed, and the walk back is nobody\'s idea of a route.<br><br>' +
        'Press R or click to fly the contract again.');
      return;
    }
    if (P.landed && P.landed !== S.lastLanded) {
      S.lastLanded = P.landed;
      const L = P.landed;
      const want = d.endAt;
      const onTarget = (want === 'FAR' && L.runway === 'FAR') ||
        (want === 'HOME' && L.runway === 'HOME');
      if (S.phase === 'land' && onTarget) {
        if (d.drop && !S.dropDone && S.crateState !== 'slung') {
          // Landed without a scored drop: crate lost/splashed counts as flown.
        }
        completeMission(L);
        return;
      }
      if (L.runway && !onTarget && S.phase === 'land') {
        G.say('Wrong strip — the mail goes to ' + (want === 'FAR' ? 'MESA VERDE' : 'HOME FIELD') + '. Take off and carry on.');
      } else if (!L.runway) {
        G.say('Rough-field put-down. Take off again when ready — gently.');
      }
    }
    if (P.onGround) S.lastLanded = P.landed; // keep edge detector honest

    // Fuel exhaustion away from a strip is a forced landing gone wrong only
    // if she comes down off-runway; stepFlight grades that. Here: a parked
    // plane with an empty tank mid-mission (never took off) just waits.

    // Objective HUD + target bearing for the compass bug.
    const tp = targetPoint();
    if (tp) {
      const dist = Math.hypot(tp.x - P.pos.x, tp.z - P.pos.z);
      G.targetBearing = Math.atan2(tp.x - P.pos.x, tp.z - P.pos.z);
      setObjective(d.name, objectiveSub(),
        dist > 950 ? (dist / 1000).toFixed(1) + ' km' : Math.round(dist) + ' m');
    }
  }

  function retry() {
    if (S.index < 0) return;
    startMission(S.index);
    G.state = 'flying';
  }

  function setProgress(ringsPassed, opts) {
    // Screenshot staging hook: mark the first N rings passed, set phase.
    for (let i = 0; i < S.rings.length; i++) {
      const r = S.rings[i];
      r.passed = i < ringsPassed;
      r.mesh.material = r.passed ? ringDoneMat : ringMat;
      r.prevAlong = null;
    }
    S.ringsPassed = ringsPassed;
    if (opts && opts.phase) S.phase = opts.phase;
    else if (S.rings.length && ringsPassed < S.rings.length) S.phase = 'rings';
    if (opts && typeof opts.crateState === 'string') S.crateState = opts.crateState;
    if (opts && typeof opts.dropDone === 'boolean') S.dropDone = opts.dropDone;
  }

  return {
    startMission, update, retry, dropCrate, setProgress,
    get current() { return S.index; },
    get state() { return S; },
    get rings() { return S.rings; },
    DEFS,
  };
}
