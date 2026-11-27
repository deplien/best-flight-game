// audio.js — all of the Kestrel's noise, synthesised with WebAudio: a
// two-oscillator engine whose pitch follows RPM, filtered wind that rises
// with airspeed, and short cues for rings, touchdowns, drops and completed
// contracts. No audio assets; everything is built on unlock().

export function createAudio() {
  let ac = null;          // AudioContext, created on first unlock()
  let master = null;      // master gain (kept modest)
  let engOsc1 = null, engOsc2 = null, engGain = null, engFilter = null;
  let windSrc = null, windGain = null, windFilter = null;
  let started = false;
  let warnT = 0;          // stall-warning beeper timer

  function unlock() {
    if (ac) {
      if (ac.state === 'suspended') ac.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    master = ac.createGain();
    master.gain.value = 0.15;
    master.connect(ac.destination);
    buildEngine();
    buildWind();
    started = true;
  }

  function buildEngine() {
    engFilter = ac.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 420;
    engFilter.Q.value = 2;
    engGain = ac.createGain();
    engGain.gain.value = 0;
    engFilter.connect(engGain);
    engGain.connect(master);
    engOsc1 = ac.createOscillator();
    engOsc1.type = 'sawtooth';
    engOsc1.frequency.value = 58;
    engOsc2 = ac.createOscillator();
    engOsc2.type = 'triangle';
    engOsc2.frequency.value = 87;
    engOsc1.connect(engFilter);
    engOsc2.connect(engFilter);
    engOsc1.start();
    engOsc2.start();
  }

  function buildWind() {
    const len = ac.sampleRate * 2;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    windSrc = ac.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    windFilter = ac.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 480;
    windFilter.Q.value = 0.7;
    windGain = ac.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    windSrc.start();
  }

  // Per-frame: engine pitch/gain from throttle + speed, wind from speed,
  // with an extra howl when the storm gusts are up (G.wind.gust).
  function update(G, dt) {
    if (!started || !ac) return;
    const P = G.plane;
    const t = ac.currentTime;
    const rpm = 0.25 + P.throttle * 0.9 + P.speed * 0.004;
    const base = 46 + rpm * 62;                       // ~60..118 Hz
    engOsc1.frequency.setTargetAtTime(base, t, 0.08);
    engOsc2.frequency.setTargetAtTime(base * 1.5 + 2, t, 0.08);
    engFilter.frequency.setTargetAtTime(300 + rpm * 620, t, 0.1);
    const eg = P.crashed ? 0 : 0.16 + P.throttle * 0.5;
    engGain.gain.setTargetAtTime(eg, t, 0.09);
    const gust = G.wind ? (G.wind.gust || 0) : 0;
    const wg = Math.min(0.6, P.speed * 0.006 + gust * 0.12);
    windGain.gain.setTargetAtTime(P.onGround && P.speed < 2 ? 0 : wg, t, 0.15);
    windFilter.frequency.setTargetAtTime(320 + P.speed * 11 + gust * 260, t, 0.2);
    // Stall warning: a square-wave beeper, twice a second, while she hangs
    // on the prop. Silent on the ground and once she recovers.
    warnT -= dt;
    if (P.stalled && warnT <= 0) {
      warnT = 0.5;
      tone(880, t, 0.16, 'square', 0.10);
    }
  }

  // ---- one-shot cues -------------------------------------------------------
  function tone(freq, t0, dur, type, vol, glideTo) {
    if (!ac) return;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol || 0.5, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g);
    g.connect(master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  function chime() {
    if (!ac) return;
    const t = ac.currentTime;
    tone(1318.5, t, 0.35, 'sine', 0.5);        // E6
    tone(1760, t + 0.09, 0.5, 'sine', 0.45);   // A6
  }

  function jingle() {
    if (!ac) return;
    const t = ac.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];  // C5 E5 G5 C6
    notes.forEach((f, i) => tone(f, t + i * 0.13, 0.5, 'triangle', 0.5));
    tone(1318.5, t + 0.55, 0.8, 'sine', 0.35);
  }

  function thud() {
    if (!ac) return;
    const t = ac.currentTime;
    const len = ac.sampleRate * 0.25;
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const f = ac.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 160;
    const g = ac.createGain();
    g.gain.value = 0.9;
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t);
    tone(52, t, 0.3, 'sine', 0.7, 30);   // the airframe's groan underneath
  }

  function drop() {
    if (!ac) return;
    const t = ac.currentTime;
    tone(1150, t, 0.85, 'sine', 0.28, 320);  // the crate's falling whistle
  }

  return { unlock, update, chime, thud, jingle, drop };
}
