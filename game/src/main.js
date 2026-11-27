// main.js — boot and glue for Kestrel Post: renderer, scene and camera,
// the shared G state object, keyboard input, the chase/cockpit cameras,
// the screen state machine (title -> brief -> flying -> debrief -> end,
// with crash and pause alongside) and the frame loop. Every other module
// hangs off G; this file owns G.

import { buildWorld } from './world.js';
import { createPlane, updateVisuals, stepFlight, resetPlane } from './plane.js';
import { createMissions } from './missions.js';
import { drawInstruments } from './instruments.js';
import { createAudio } from './audio.js';
import { applyShot } from './shots.js';

function $(id) { return document.getElementById(id); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

// Deterministic RNG for the world build (same canyon on every machine).
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const G = {
  scene: null, camera: null, renderer: null,
  world: null, planeGroup: null,
  plane: {
    pos: null, heading: 0, pitch: 0, roll: 0, speed: 0, vspeed: 0,
    throttle: 0, fuel: 100, damage: 0, gearDown: true, onGround: true,
    stalled: false, crashed: false, landed: null, smoking: false,
    ctrlPitch: 0, ctrlRoll: 0,
  },
  planeApi: { resetPlane },
  wind: { x: 0, z: 0, gust: 0 },
  cameraMode: 'chase',
  stamps: 0,
  frozen: false,
  state: 'boot',
  targetBearing: null,
  missions: null,
  audio: null,
};

// ---- HUD helpers the other modules call through G -------------------------
let bannerTimer = 0;
G.banner = function (text, ms) {
  const el = $('banner');
  el.textContent = text;
  el.style.display = 'block';
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { el.style.display = 'none'; }, ms || 1800);
};

let sayTimer = 0;
G.say = function (text) {
  const el = $('subtitle');
  el.textContent = text;
  el.style.display = 'block';
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => { el.style.display = 'none'; }, 4600);
};

function showOverlay(id) {
  document.querySelectorAll('.overlay').forEach(el => el.classList.remove('show'));
  if (id) $(id).classList.add('show');
}

G.showBrief = function (i) {
  const def = G.missions.DEFS[i];
  $('brief-title').textContent = def.name;
  $('brief-body').innerHTML = '<i>' + def.sub + '</i><br><br>' + def.brief;
  showOverlay('brief-screen');
};
G.showDebrief = function (html) {
  $('brief-title').textContent = 'Contract Delivered';
  $('brief-body').innerHTML = html;
  showOverlay('brief-screen');
};
G.showEnd = function (html) {
  $('end-body').innerHTML = html;
  showOverlay('end-screen');
};
G.showCrash = function (title, body) {
  $('crash-title').textContent = title;
  $('crash-body').innerHTML = body;
  showOverlay('crash-screen');
};

// ---- input ------------------------------------------------------------------
const keys = new Set();
let advanceQueued = false;

function buildInput() {
  return {
    pitch: (keys.has('ArrowUp') ? 1 : 0) + (keys.has('ArrowDown') ? -1 : 0),
    roll: (keys.has('ArrowRight') ? 1 : 0) + (keys.has('ArrowLeft') ? -1 : 0),
    throttleDelta: (keys.has('KeyW') ? 1 : 0) + (keys.has('KeyS') ? -1 : 0),
    brake: keys.has('KeyB'),
  };
}
function yawInput() {
  return (keys.has('KeyD') ? 1 : 0) + (keys.has('KeyA') ? -1 : 0);
}

// The screen-flow click / Enter: title -> brief -> flying, debrief -> next
// brief, end -> a fresh route, crash -> retry the contract.
function advance() {
  if (!G.missions) return;
  switch (G.state) {
    case 'title':
      G.missions.startMission(0);
      G.showBrief(0);
      G.state = 'brief';
      break;
    case 'brief':
      showOverlay(null);
      G.state = 'flying';
      G.say('Engines running. The canyon is that way.');
      break;
    case 'debrief': {
      const next = G.missions.current + 1;
      G.missions.startMission(next);
      G.showBrief(next);
      G.state = 'brief';
      break;
    }
    case 'end':
      G.stamps = 0;
      G.missions.startMission(0);
      G.showBrief(0);
      G.state = 'brief';
      break;
    case 'crashed':
      showOverlay(null);
      G.missions.retry();
      break;
  }
}

function onKeyDown(e) {
  if (G.audio) G.audio.unlock();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  if (e.repeat) return;
  keys.add(e.code);
  if (e.code === 'Enter') advanceQueued = true;
  if (e.code === 'KeyP') {
    if (G.state === 'flying') { G.state = 'paused'; showOverlay('pause-screen'); }
    else if (G.state === 'paused') { G.state = 'flying'; showOverlay(null); }
  }
  if (e.code === 'KeyC' && !G.frozen) {
    G.cameraMode = G.cameraMode === 'chase' ? 'cockpit' : 'chase';
    G.say(G.cameraMode === 'cockpit' ? 'Cockpit view.' : 'Chase view.');
  }
  if (e.code === 'KeyG' && G.state === 'flying') {
    G.say('The Kestrel\'s gear is fixed down — she was born with it down.');
  }
  if (e.code === 'Space' && G.state === 'flying' && G.missions) {
    G.missions.dropCrate();
  }
  if (e.code === 'KeyR' && G.state === 'crashed') {
    showOverlay(null);
    G.missions.retry();
  }
}
function onKeyUp(e) { keys.delete(e.code); }
function onClick() {
  if (G.audio) G.audio.unlock();
  advanceQueued = true;
}

// ---- cameras ------------------------------------------------------------------
const camPos = { x: 0, y: 0, z: 0, init: false };
function updateCamera(dt, snap) {
  const P = G.plane;
  const cam = G.camera;
  const fx = Math.sin(P.heading), fz = Math.cos(P.heading);
  if (G.cameraMode === 'cockpit') {
    G.planeGroup.visible = false;
    const cp = Math.cos(P.pitch);
    const dx = fx * cp, dy = Math.sin(P.pitch), dz = fz * cp;
    cam.position.set(P.pos.x + dx * 0.6, P.pos.y + 1.55, P.pos.z + dz * 0.6);
    // The pilot's up: world up rotated about the forward axis by the bank,
    // so the horizon leans against the turn exactly as it does in the seat.
    const sa = Math.sin(P.roll);
    cam.up.set(-fz * sa, Math.cos(P.roll), fx * sa);
    cam.lookAt(P.pos.x + dx * 60, P.pos.y + 1.55 + dy * 60, P.pos.z + dz * 60);
    return;
  }
  G.planeGroup.visible = true;
  cam.up.set(0, 1, 0);
  const wantX = P.pos.x - fx * 13;
  const wantY = P.pos.y + 4.4;
  const wantZ = P.pos.z - fz * 13;
  if (snap || !camPos.init) {
    camPos.x = wantX; camPos.y = wantY; camPos.z = wantZ; camPos.init = true;
  } else {
    const k = 1 - Math.exp(-dt * 4.5);
    camPos.x += (wantX - camPos.x) * k;
    camPos.y += (wantY - camPos.y) * k;
    camPos.z += (wantZ - camPos.z) * k;
  }
  cam.position.set(camPos.x, camPos.y, camPos.z);
  cam.lookAt(P.pos.x + fx * 16, P.pos.y + 1.4, P.pos.z + fz * 16);
}

// ---- boot ---------------------------------------------------------------------
function boot() {
  const container = $('game-container');
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  // The 3D pass: real shadows, sRGB output and filmic tone mapping so
  // the scene has depth and contrast instead of a flat Lambert wash.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(container.clientWidth || window.innerWidth,
    container.clientHeight || window.innerHeight);
  container.appendChild(renderer.domElement);
  G.renderer = renderer;

  const scene = new THREE.Scene();
  G.scene = scene;
  const camera = new THREE.PerspectiveCamera(62,
    (container.clientWidth || window.innerWidth) /
    (container.clientHeight || window.innerHeight), 0.1, 7000);
  G.camera = camera;

  G.plane.pos = new THREE.Vector3();
  G.world = buildWorld(scene, mulberry32(20261126));
  G.planeGroup = createPlane(scene);
  const home = G.world.runways.find(r => r.id === 'HOME');
  resetPlane(G, home, 0);

  G.audio = createAudio();
  G.missions = createMissions(G);

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('click', onClick);
  window.addEventListener('resize', () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  // Screenshot staging replaces the whole state machine.
  const shotName = new URLSearchParams(window.location.search).get('shot');
  if (shotName && applyShot(G, shotName)) {
    G.state = 'shot';
  } else {
    G.state = 'title';
    showOverlay('title-screen');
  }
}

// ---- frame loop -----------------------------------------------------------------
let lastT = 0;
let elapsed = 0;
function frame(tms) {
  requestAnimationFrame(frame);
  const t = tms / 1000;
  let dt = Math.min(t - lastT, 0.05);
  if (!(dt > 0)) dt = 0.016;
  lastT = t;
  elapsed += dt;

  if (advanceQueued) { advanceQueued = false; advance(); }

  if (G.state === 'flying' && !G.frozen) {
    const input = buildInput();
    stepFlight(G, input, dt);
    // A/D rudder: a gentle direct yaw, authority growing with airspeed.
    const yaw = yawInput();
    if (yaw) {
      G.plane.heading += yaw * dt * 0.32 * clamp(G.plane.speed / 30, 0, 1);
    }
    G.missions.update(dt);
  }

  if (G.frozen) G.world.update(0, 8, G.plane.pos);
  else G.world.update(dt, elapsed, G.plane.pos);
  updateVisuals(G, G.frozen ? 0 : dt);
  updateCamera(dt, G.frozen);
  drawInstruments(G);
  if (G.audio && !G.frozen) G.audio.update(G, dt);
  G.renderer.render(G.scene, G.camera);
}

try {
  boot();
  requestAnimationFrame(frame);
} catch (err) {
  const s = $('status');
  if (s) s.textContent = 'Boot failed: ' + (err && err.message ? err.message : err);
  throw err;
}
