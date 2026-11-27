// instruments.js — everything the pilot reads: the three-dial gauge cluster
// on a 2D canvas (airspeed, altitude, artificial horizon), the compass
// strip with its target bug, the throttle/fuel bars, the gear lamp and the
// warning line, plus the cosmetic cockpit frame shown in cockpit camera.
//
// main.js calls drawInstruments(G) once per frame; it reads only G.plane,
// G.targetBearing, G.cameraMode and G.wind, and writes only to the HUD DOM
// nodes Builder A laid out in index.html.

function $(id) { return document.getElementById(id); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

const gauges = $('gauges');
const gtx = gauges.getContext('2d');
const compass = $('compass');
const ctx2 = compass.getContext('2d');

const thrFill = $('throttle-fill');
const fuelFill = $('fuel-fill');
const gearLamp = $('gear');
const gearLabel = $('gear-label');
const warnEl = $('warn');

// The cockpit frame is created lazily on first use: a dark dashboard
// silhouette across the bottom of the screen with two bezel humps, so the
// cockpit camera reads as sitting inside the Kestrel rather than floating.
let cockpitFrame = null;
function ensureCockpitFrame() {
  if (cockpitFrame) return cockpitFrame;
  const el = document.createElement('div');
  el.id = 'cockpit-frame';
  el.style.cssText =
    'position:absolute;left:0;right:0;bottom:0;height:21%;pointer-events:none;' +
    'display:none;z-index:5;' +
    'background:' +
    'radial-gradient(ellipse 34% 130% at 22% 118%, #241d18 62%, transparent 63%),' +
    'radial-gradient(ellipse 34% 130% at 78% 118%, #241d18 62%, transparent 63%),' +
    'linear-gradient(to bottom, transparent 0%, #2e2620 26%, #1c1611 100%);' +
    'border-top:3px solid rgba(0,0,0,0.35);';
  const host = $('game-container') || document.body;
  host.appendChild(el);
  cockpitFrame = el;
  return el;
}

// ---------------------------------------------------------------------------
// Dial helpers. Each dial lives in a 100x150 cell of the 300x150 canvas.
// ---------------------------------------------------------------------------
function dialFace(g, cx, cy, r) {
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = '#17130f';
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = '#c8b18a';
  g.stroke();
}

// Face labels are drawn LAST by each gauge (after needles and fills, so
// nothing overpaints them) at a fixed spot just under the hub: clear of
// the top numerals, and fully inside the rim — the old spot at the rim's
// bottom edge left them half-clipped by the bezel.
function dialLabel(g, cx, cy, text) {
  g.fillStyle = '#e8dcc2';
  g.font = '900 8px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText(text, cx, cy + 15);
}

function needle(g, cx, cy, r, angle, len, color) {
  g.beginPath();
  g.moveTo(cx - Math.cos(angle) * 4, cy - Math.sin(angle) * 4);
  g.lineTo(cx + Math.cos(angle) * len, cy + Math.sin(angle) * len);
  g.lineWidth = 2.5;
  g.strokeStyle = color || '#f3e5c8';
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, 3, 0, Math.PI * 2);
  g.fillStyle = '#c8b18a';
  g.fill();
}

// Map a value onto a 270-degree dial: -225deg (min) .. +45deg (max), in
// canvas radians with 0 = east and positive angles clockwise-down.
function dialAngle(v, min, max) {
  const t = clamp((v - min) / (max - min), 0, 1);
  return Math.PI * (0.75 + 1.5 * t);
}

function drawAirspeed(g, cx, cy, r, P) {
  dialFace(g, cx, cy, r);
  const kt = P.speed * 1.944;
  // Green arc 40-110 kt, red line at the stall (21 m/s = ~41 kt).
  g.beginPath();
  g.arc(cx, cy, r - 5, dialAngle(40, 0, 160), dialAngle(110, 0, 160));
  g.lineWidth = 4;
  g.strokeStyle = '#57a639';
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, r - 5, dialAngle(0, 0, 160), dialAngle(41, 0, 160));
  g.strokeStyle = '#b03a2a';
  g.stroke();
  g.fillStyle = '#e8dcc2';
  g.font = '700 8px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  for (const v of [0, 40, 80, 120, 160]) {
    const a = dialAngle(v, 0, 160);
    g.fillText(String(v), cx + Math.cos(a) * (r - 13), cy + Math.sin(a) * (r - 13) + 3);
  }
  needle(g, cx, cy, r, dialAngle(kt, 0, 160), r - 9, P.stalled ? '#ff5a3c' : '#f3e5c8');
  g.fillStyle = '#fff';
  g.font = '900 11px "Arial Narrow", Arial, sans-serif';
  g.fillText(Math.round(kt) + '', cx, cy + 31);
  dialLabel(g, cx, cy, 'AIRSPEED KT');
}

function drawAltitude(g, cx, cy, r, P) {
  dialFace(g, cx, cy, r);
  const ft = Math.max(0, P.pos.y * 3.281);
  // Long needle: hundreds of feet (one turn = 1000 ft). Short: thousands.
  const aH = -Math.PI / 2 + (ft % 1000) / 1000 * Math.PI * 2;
  const aT = -Math.PI / 2 + (ft / 10000) * Math.PI * 2;
  g.fillStyle = '#e8dcc2';
  g.font = '700 8px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  for (const v of [0, 2, 4, 6, 8]) {
    const a = -Math.PI / 2 + v / 10 * Math.PI * 2;
    g.fillText(String(v), cx + Math.cos(a) * (r - 11), cy + Math.sin(a) * (r - 11) + 3);
  }
  needle(g, cx, cy, r, aT, r - 20, '#c8b18a');
  needle(g, cx, cy, r, aH, r - 8);
  g.fillStyle = '#fff';
  g.font = '900 11px "Arial Narrow", Arial, sans-serif';
  g.fillText(Math.round(ft) + '', cx, cy + 31);
  dialLabel(g, cx, cy, 'ALTITUDE FT');
}

function drawHorizon(g, cx, cy, r, P) {
  dialFace(g, cx, cy, r);
  g.save();
  g.beginPath();
  g.arc(cx, cy, r - 4, 0, Math.PI * 2);
  g.clip();
  g.translate(cx, cy);
  g.rotate(-P.roll);
  const pitchPx = clamp(P.pitch, -0.6, 0.6) * (r * 1.5);
  g.translate(0, pitchPx);
  // Sky and ground.
  g.fillStyle = '#3f6d9e';
  g.fillRect(-r, -r * 2, r * 2, r * 2);
  g.fillStyle = '#7a5230';
  g.fillRect(-r, 0, r * 2, r * 2);
  g.fillStyle = '#f3e5c8';
  g.fillRect(-r, -1, r * 2, 2);
  // Pitch ladder.
  g.lineWidth = 1.5;
  g.strokeStyle = 'rgba(243,229,200,0.85)';
  for (const deg of [-20, -10, 10, 20]) {
    const y = -deg / 30 * (r * 1.5) * 0.5;
    const w = deg % 20 === 0 ? 14 : 9;
    g.beginPath();
    g.moveTo(-w, y); g.lineTo(-4, y);
    g.moveTo(4, y); g.lineTo(w, y);
    g.stroke();
  }
  g.restore();
  // Fixed aircraft symbol.
  g.strokeStyle = '#ffb43c';
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(cx - 16, cy); g.lineTo(cx - 5, cy); g.lineTo(cx - 5, cy + 4);
  g.moveTo(cx + 16, cy); g.lineTo(cx + 5, cy); g.lineTo(cx + 5, cy + 4);
  g.stroke();
  g.beginPath();
  g.arc(cx, cy, 2, 0, Math.PI * 2);
  g.fillStyle = '#ffb43c';
  g.fill();
  // The label goes on after the sky/ground fills — dialFace's old label
  // was painted over by them and never seen.
  dialLabel(g, cx, cy, 'HORIZON');
}

// ---------------------------------------------------------------------------
// Compass strip: a sliding heading tape, 60 degrees visible either side of
// the nose, with a gold bug at the target bearing when missions set one.
// ---------------------------------------------------------------------------
const CARDINALS = [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']];
function drawCompass(P, targetBearing) {
  const w = compass.width, h = compass.height;
  ctx2.fillStyle = '#17130f';
  ctx2.fillRect(0, 0, w, h);
  const hdg = ((P.heading * 180 / Math.PI) % 360 + 360) % 360;
  const pxPerDeg = 3;
  ctx2.textAlign = 'center';
  for (let raw = Math.floor((hdg - 62) / 5) * 5; raw <= hdg + 62; raw += 5) {
    const deg = ((raw % 360) + 360) % 360;
    const x = w / 2 + (raw - hdg) * pxPerDeg;
    if (x < 4 || x > w - 4) continue;
    const cardinal = CARDINALS.find(c => c[0] === deg);
    ctx2.fillStyle = cardinal ? '#ffb43c' : '#e8dcc2';
    if (cardinal) {
      ctx2.font = '900 13px "Arial Narrow", Arial, sans-serif';
      ctx2.fillText(cardinal[1], x, 15);
    } else if (deg % 30 === 0) {
      ctx2.font = '700 10px "Arial Narrow", Arial, sans-serif';
      ctx2.fillText(String(deg / 10), x, 15);
    }
    ctx2.fillRect(x - 0.5, 20, 1, deg % 30 === 0 ? 8 : 5);
  }
  // Target bug.
  if (typeof targetBearing === 'number') {
    let rel = ((targetBearing - P.heading) * 180 / Math.PI) % 360;
    if (rel > 180) rel -= 360;
    if (rel < -180) rel += 360;
    const bx = clamp(w / 2 + rel * pxPerDeg, 8, w - 8);
    ctx2.fillStyle = '#ffd23c';
    ctx2.beginPath();
    ctx2.moveTo(bx, 24);
    ctx2.lineTo(bx - 5, 32);
    ctx2.lineTo(bx + 5, 32);
    ctx2.closePath();
    ctx2.fill();
  }
  // Centre lubber line + digital heading.
  ctx2.fillStyle = '#ff5a3c';
  ctx2.fillRect(w / 2 - 1, 0, 2, 10);
  ctx2.fillStyle = '#fff';
  ctx2.font = '900 11px "Arial Narrow", Arial, sans-serif';
  ctx2.fillText(String(Math.round(hdg)).padStart(3, '0') + '°', w / 2, h - 2);
}

// ---------------------------------------------------------------------------
// The frame entry point.
// ---------------------------------------------------------------------------
export function drawInstruments(G) {
  const P = G.plane;
  if (!P) return;

  gtx.clearRect(0, 0, gauges.width, gauges.height);
  drawAirspeed(gtx, 50, 68, 44, P);
  drawAltitude(gtx, 150, 68, 44, P);
  drawHorizon(gtx, 250, 68, 44, P);
  // Vertical speed under the cluster — the number landing quality rides on.
  // Dark ink: this text sits on the cream panel, not on a dial face.
  gtx.fillStyle = '#4a3421';
  gtx.font = '900 12px "Arial Narrow", Arial, sans-serif';
  gtx.textAlign = 'center';
  const vs = P.onGround ? 0 : P.vspeed;
  gtx.fillText('VS ' + (vs >= 0 ? '+' : '') + vs.toFixed(1) + ' m/s', 150, 138);
  drawCompass(P, G.targetBearing);

  thrFill.style.width = Math.round(P.throttle * 100) + '%';
  fuelFill.style.width = Math.round(P.fuel) + '%';
  fuelFill.style.background = P.fuel < 25 ? '#b03a2a' : '';
  gearLamp.className = P.gearDown ? 'down' : '';
  gearLabel.textContent = P.gearDown ? 'GEAR DOWN' : 'GEAR UP';

  // Warnings, highest priority first.
  let warn = '';
  if (P.stalled) warn = 'STALL';
  else if (P.fuel <= 0 && !P.onGround) warn = 'FLAMEOUT';
  else if (P.fuel < 25) warn = 'LOW FUEL';
  else if (P.damage > 45) warn = 'AIRFRAME DAMAGE';
  warnEl.textContent = warn;
  warnEl.style.display = warn ? 'block' : 'none';

  const frame = ensureCockpitFrame();
  frame.style.display = G.cameraMode === 'cockpit' ? 'block' : 'none';
}
