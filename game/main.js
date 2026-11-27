'use strict';
/* Langit Nusantara — an original chase-view flight game over Indonesian islands.
   Plain canvas 2D, no libraries, no network requests, all art and sound drawn
   and synthesised in code. Keyboard + mouse. 90-second rounds: fly through
   golden rings for score, keep fuel and time alive, low-pass the runway. */

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280, H = 720, CX = 640;
const F = 620;                 // projection focal length (px)
const HORIZON0 = 298;          // horizon height at level flight
const ROUND_TIME = 90;

// ---------- deterministic RNG ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
let seed = (params.get('seed') || '7') | 0;
let rng = mulberry32(seed || 7);
const SHOT = params.get('shot') || null;

// ---------- helpers ----------
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------- audio (all synthesised, WebAudio only) ----------
const AudioSys = {
  ctx: null, master: null, engineOsc: null, engineGain: null, windGain: null, muted: false,
  init() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      this.master.connect(this.ctx.destination);
      // engine hum
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 52;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 420;
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;
      this.engineOsc.connect(lp); lp.connect(this.engineGain); this.engineGain.connect(this.master);
      this.engineOsc.start();
      // wind noise
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf; noise.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 750; bp.Q.value = 0.6;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0;
      noise.connect(bp); bp.connect(this.windGain); this.windGain.connect(this.master);
      noise.start();
    } catch (e) { this.ctx = null; }
  },
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
  setFlight(throttle, speedNorm) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineOsc.frequency.setTargetAtTime(48 + throttle * 75 + speedNorm * 20, t, 0.1);
    this.engineGain.gain.setTargetAtTime(0.028 + throttle * 0.05, t, 0.2);
    this.windGain.gain.setTargetAtTime(speedNorm * 0.05, t, 0.2);
  },
  setSilent() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, t, 0.1);
    this.windGain.gain.setTargetAtTime(0, t, 0.1);
  },
  blip(freq, dur, type, vol, when) {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime + (when || 0);
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol || 0.18, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + dur + 0.05);
    } catch (e) {}
  },
  chime() { this.blip(880, 0.22, 'sine', 0.22); this.blip(1318, 0.3, 'sine', 0.18, 0.07); },
  miss() { this.blip(196, 0.25, 'square', 0.08); },
  click() { this.blip(660, 0.08, 'sine', 0.12); },
  over() { this.blip(523, 0.25, 'sine', 0.2); this.blip(392, 0.3, 'sine', 0.2, 0.18); this.blip(262, 0.5, 'sine', 0.2, 0.38); }
};

// ---------- input ----------
const keys = {};
let mouseX = CX, mouseY = 380, mouseActive = 0, mouseSeen = false;
addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  keys[e.key.toLowerCase()] = true;
  AudioSys.init(); AudioSys.resume();
  if (e.key === 'Enter' || e.key === ' ') { if (G.state === 'title' || G.state === 'over') startGame(); }
  if (e.key.toLowerCase() === 'p') {
    if (G.state === 'playing') pauseGame();
    else if (G.state === 'paused') resumeGame();
  }
  if (e.key.toLowerCase() === 'm') { AudioSys.muted = !AudioSys.muted; if (AudioSys.master) AudioSys.master.gain.value = AudioSys.muted ? 0 : 0.9; }
  if (e.key.toLowerCase() === 'r' && (G.state === 'over' || G.state === 'paused')) startGame();
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  mouseX = (e.clientX - r.left) * (W / r.width);
  mouseY = (e.clientY - r.top) * (H / r.height);
  mouseActive = performance.now(); mouseSeen = true;
});
canvas.addEventListener('click', (e) => {
  AudioSys.init(); AudioSys.resume();
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left) * (W / r.width);
  const y = (e.clientY - r.top) * (H / r.height);
  if (G.state === 'title' && x > CX - 130 && x < CX + 130 && y > 520 && y < 580) { AudioSys.click(); startGame(); return; }
  if (G.state === 'over' && x > CX - 130 && x < CX + 130 && y > 520 && y < 580) { AudioSys.click(); startGame(); return; }
  if (G.state === 'playing') { /* click = small boost */ G.boost = 0.6; }
});

// ---------- game state ----------
const G = {
  state: 'title',           // title | playing | paused | over
  t: 0,                     // wall clock for animation
  timeLeft: ROUND_TIME,
  fuel: 100,
  score: 0, combo: 0, best: 0,
  ringsHit: 0, ringsMissed: 0,
  x: 0, alt: 180, speed: 0, throttle: 0.62,
  bank: 0, pitch: 0, roll: 0, heading: 90,
  boost: 0,
  horizonY: HORIZON0,
  overReason: '',
  popups: [],               // {text, t, color}
  particles: [],            // screen-space bursts {x,y,vx,vy,life,max,color,size}
  streaks: [],
  runwayBonusGiven: false,
  flash: 0,
  shake: 0,
};
try { G.best = parseInt(localStorage.getItem('langitBest') || '0', 10) || 0; } catch (e) {}

// ---------- world ----------
const islands = [];   // {x, z, r, kind, seed, palms:[...]}
const rings = [];     // {x, y, z, r, state: 'open'|'hit'|'missed'}
const clouds = [];    // {x, y, z, s, dark, drift}
let runway = null;    // {x, z, len, w, given}
let nextRingDist = 1500;

function spawnIsland(z, forceKind) {
  const kind = forceKind || (rng() < 0.18 ? 'volcano' : (rng() < 0.3 ? 'village' : 'palm'));
  const r = 45 + rng() * 95;
  const is = { x: (rng() * 2 - 1) * 420, z, r, kind, seed: rng() * 1000, palms: [] };
  const n = 3 + Math.floor(rng() * 5);
  for (let i = 0; i < n; i++) is.palms.push({ dx: (rng() * 2 - 1) * 0.7, dy: (rng() * 2 - 1) * 0.35, s: 0.7 + rng() * 0.6 });
  islands.push(is);
}
function spawnCloud(z, dark) {
  clouds.push({ x: (rng() * 2 - 1) * 500, y: 190 + rng() * 240, z, s: 40 + rng() * 90, dark: dark || rng() < 0.16, drift: (rng() - 0.5) * 6 });
}
function spawnRing(z) {
  const y = 70 + rng() * 340;
  const x = (rng() * 2 - 1) * 46;
  rings.push({ x, y, z, r: 20 + rng() * 7, state: 'open' });
}
function spawnRunway(z) {
  runway = { x: 0, z, len: 300, w: 30, given: false };
}

function resetWorld() {
  islands.length = 0; rings.length = 0; clouds.length = 0; runway = null;
  rng = mulberry32(seed || 7);
  for (let z = 500; z < 2600; z += 260 + rng() * 240) spawnIsland(z);
  for (let z = 300; z < 2400; z += 170 + rng() * 160) spawnCloud(z);
  for (let z = 900; z < 2200; z += 380) spawnRing(z);
  spawnRunway(1500);
}
resetWorld();

function popup(text, color) {
  G.popups.push({ text, t: 0, color: color || '#ffe9a8' });
  if (G.popups.length > 5) G.popups.shift();
}
function burst(x, y, color, n) {
  for (let i = 0; i < (n || 26); i++) {
    const a = rng() * TAU, sp = 60 + rng() * 260;
    G.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0, max: 0.6 + rng() * 0.5, color, size: 2 + rng() * 4 });
  }
}

function startGame() {
  seed = (Date.now() % 100000) | 0;
  resetWorld();
  Object.assign(G, {
    state: 'playing', timeLeft: ROUND_TIME, fuel: 100, score: 0, combo: 0,
    ringsHit: 0, ringsMissed: 0, x: 0, alt: 180, speed: 230, throttle: 0.62,
    bank: 0, pitch: 0, roll: 0, heading: 90, boost: 0, overReason: '',
    popups: [], particles: [], runwayBonusGiven: false, flash: 0, shake: 0,
  });
  AudioSys.init(); AudioSys.resume();
}
function pauseGame() { if (G.state === 'playing') { G.state = 'paused'; AudioSys.setSilent(); } }
function resumeGame() { if (G.state === 'paused') { G.state = 'playing'; AudioSys.resume(); } }
function endGame(reason) {
  if (G.state !== 'playing') return;
  G.state = 'over'; G.overReason = reason;
  AudioSys.setSilent(); AudioSys.over();
  if (G.score > G.best) {
    G.best = G.score;
    try { localStorage.setItem('langitBest', String(G.best)); } catch (e) {}
  }
}

// ---------- projection ----------
// World point (x lateral m, y altitude m, z ahead m) -> screen. Plane is at z=0.
function proj(x, y, z) {
  const zz = Math.max(z, 24);
  const s = F / zz;
  return { x: CX + (x - G.x) * s, y: G.horizonY + (G.alt - y) * s, s };
}

// ---------- update ----------
function update(dt) {
  G.t += dt;
  const playing = G.state === 'playing';

  if (G.state === 'title') {
    // attract mode: gentle autopilot drift over the islands
    G.x = Math.sin(G.t * 0.11) * 26;
    G.alt = 190 + Math.sin(G.t * 0.07) * 26;
    G.bank = Math.sin(G.t * 0.11 + 0.6) * 0.35;
    G.roll = G.bank;
    G.pitch = Math.cos(G.t * 0.09) * 0.12;
    G.speed = 210;
    G.horizonY = HORIZON0 + G.pitch * 90;
    advanceWorld(dt, 58);
    return;
  }
  if (G.state !== 'playing') return;

  // --- input: keyboard wins while held, else mouse ---
  let bankT = 0, pitchT = 0;
  const left = keys['arrowleft'] || keys['a'];
  const right = keys['arrowright'] || keys['d'];
  const up = keys['arrowup'] || keys['w'];
  const down = keys['arrowdown'] || keys['s'];
  if (left) bankT = -1;
  if (right) bankT = 1;
  if (up) pitchT = 1;
  if (down) pitchT = -1;
  if (!left && !right && !up && !down && mouseSeen && performance.now() - mouseActive < 2500) {
    bankT = clamp((mouseX - CX) / 320, -1, 1);
    pitchT = clamp((392 - mouseY) / 210, -1, 1);
  }
  G.bank = lerp(G.bank, bankT, Math.min(1, dt * 5));
  G.pitch = lerp(G.pitch, pitchT, Math.min(1, dt * 4));
  G.roll = lerp(G.roll, G.bank, Math.min(1, dt * 6));

  // throttle: Shift up, Control down, else ease back to cruise
  if (keys['shift']) G.throttle = clamp(G.throttle + dt * 0.5, 0, 1);
  else if (keys['control']) G.throttle = clamp(G.throttle - dt * 0.6, 0, 1);
  else G.throttle = lerp(G.throttle, 0.62, dt * 0.4);
  if (G.boost > 0) G.boost = Math.max(0, G.boost - dt);

  const targetSpeed = 150 + G.throttle * 190 + (G.boost > 0 ? 60 : 0);
  G.speed = lerp(G.speed, targetSpeed, Math.min(1, dt * 0.8));
  const speedMs = G.speed / 3.6;

  // movement
  G.x = clamp(G.x + G.bank * speedMs * 0.42 * dt, -75, 75);
  G.alt = clamp(G.alt + G.pitch * 42 * dt - (G.fuel <= 0 ? 26 * dt : 0), 8, 520);
  G.heading = (90 + G.bank * 26 + 360) % 360;
  G.horizonY = HORIZON0 + G.pitch * 90 + G.roll * 14;

  // fuel + time
  G.fuel = Math.max(0, G.fuel - (0.55 + G.throttle * 0.85) * dt);
  G.timeLeft -= dt;
  if (G.timeLeft <= 0) { G.timeLeft = 0; endGame('Waktu habis — penerbangan 90 detik selesai.'); }
  if (G.fuel <= 0 && G.alt <= 12) endGame('Bahan bakar habis — pesawat mendarat darurat di laut.');
  if (G.alt <= 10) endGame('Pesawat menyentuh laut.');

  advanceWorld(dt, speedMs);

  // --- rings ---
  for (const r of rings) {
    if (r.state !== 'open') continue;
    const prevZ = r.z + speedMs * dt;
    if (prevZ > 0 && r.z <= 0) {
      const dx = Math.abs(r.x - G.x), dy = Math.abs(r.y - G.alt);
      if (dx < r.r && dy < r.r) {
        r.state = 'hit';
        G.combo += 1;
        const pts = 100 * Math.max(1, G.combo);
        G.score += pts;
        G.ringsHit += 1;
        G.timeLeft = Math.min(99, G.timeLeft + 3);
        G.fuel = Math.min(100, G.fuel + 8);
        const p = proj(r.x, r.y, 60);
        burst(p.x, p.y, '#ffd76a', 30);
        burst(p.x, p.y, '#ffffff', 12);
        popup('CINCIN +' + pts + (G.combo > 1 ? '  ·  COMBO x' + G.combo : ''), '#ffd76a');
        G.flash = 0.25;
        AudioSys.chime();
      } else {
        r.state = 'missed';
        G.combo = 0;
        G.ringsMissed += 1;
        popup('Cincin terlewat — combo hilang', '#ff9d9d');
        AudioSys.miss();
      }
    }
  }

  // --- runway low-pass bonus ---
  if (runway && !runway.given) {
    const rz0 = runway.z, rz1 = runway.z + runway.len;
    if (rz0 <= 0 && rz1 > -40 && Math.abs(G.x - runway.x) < runway.w / 2 + 4 && G.alt < 46) {
      runway.given = true;
      G.score += 250;
      popup('LOW PASS RUNWAY +250', '#8affc1');
      burst(CX, 560, '#8affc1', 24);
      AudioSys.chime();
    }
  }

  // --- storm clouds: flying through one costs speed + combo ---
  for (const c of clouds) {
    if (!c.dark || c.hit) continue;
    if (Math.abs(c.z) < 30 && Math.abs(c.x - G.x) < c.s * 0.9 && Math.abs(c.y - G.alt) < 46) {
      c.hit = true;
      G.combo = 0;
      G.speed = Math.max(140, G.speed - 45);
      G.shake = 0.5;
      popup('Badai! Kecepatan turun, combo hilang', '#c9b8ff');
      AudioSys.miss();
    }
  }

  // --- popups / particles ---
  for (const p of G.popups) p.t += dt;
  G.popups = G.popups.filter((p) => p.t < 2.2);
  for (const pt of G.particles) {
    pt.life += dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 160 * dt;
  }
  G.particles = G.particles.filter((p) => p.life < p.max);
  if (G.flash > 0) G.flash -= dt;
  if (G.shake > 0) G.shake -= dt;

  AudioSys.setFlight(G.throttle, clamp((G.speed - 140) / 200, 0, 1));
}

function advanceWorld(dt, speedMs) {
  // move everything toward the camera
  for (const is of islands) is.z -= speedMs * dt;
  for (const r of rings) r.z -= speedMs * dt;
  for (const c of clouds) { c.z -= speedMs * dt; c.x += c.drift * dt; }
  if (runway) runway.z -= speedMs * dt;

  // recycle
  while (islands.length && islands[0].z < -160) {
    islands.shift();
    spawnIsland(2400 + rng() * 300);
  }
  while (islands.length < 9) spawnIsland(2200 + rng() * 400);
  while (clouds.length && clouds[0].z < -120) clouds.shift();
  while (clouds.length < 13) spawnCloud(2000 + rng() * 500);
  while (rings.length && rings[0].z < -60) rings.shift();
  let farZ = 0;
  for (const r of rings) farZ = Math.max(farZ, r.z);
  while (rings.length < 5) { farZ += 340 + rng() * 120; spawnRing(farZ); }
  if (runway && runway.z + runway.len < -200) {
    spawnRunway(2300 + rng() * 300);
    G.runwayBonusGiven = false;
  }
  if (!runway) spawnRunway(1500);
}

// ---------- render ----------
const sparkles = [];
for (let i = 0; i < 70; i++) sparkles.push({ x: 0.35 + rng() * 0.3, y: 0, ph: rng() * TAU, len: 6 + rng() * 26 });

function drawSky() {
  const g = ctx.createLinearGradient(0, 0, 0, G.horizonY + 40);
  g.addColorStop(0, '#0b2a52');
  g.addColorStop(0.45, '#2a6ea6');
  g.addColorStop(0.78, '#e8915a');
  g.addColorStop(1, '#ffc27a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, G.horizonY + 40);
  // sun
  const sunX = CX + 400, sunY = G.horizonY - 64;
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
  glow.addColorStop(0, 'rgba(255, 226, 150, 0.95)');
  glow.addColorStop(0.25, 'rgba(255, 190, 110, 0.55)');
  glow.addColorStop(1, 'rgba(255, 170, 90, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath(); ctx.arc(sunX, sunY, 42, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ffe9a0';
  ctx.beginPath(); ctx.arc(sunX, sunY, 34, 0, TAU); ctx.fill();
}

function drawSea() {
  const g = ctx.createLinearGradient(0, G.horizonY, 0, H);
  g.addColorStop(0, '#8fd0dd');
  g.addColorStop(0.25, '#2f7f96');
  g.addColorStop(0.6, '#0e4d66');
  g.addColorStop(1, '#072c40');
  ctx.fillStyle = g;
  ctx.fillRect(0, G.horizonY, W, H - G.horizonY);
  // horizon shimmer line
  ctx.fillStyle = 'rgba(255, 230, 170, 0.5)';
  ctx.fillRect(0, G.horizonY - 1, W, 2);
  // sun glitter path (tight column under the sun, fading with distance)
  const sunX = CX + 400;
  for (let i = 0; i < sparkles.length; i++) {
    const sp = sparkles[i];
    const y = G.horizonY + 8 + ((sp.x * 977 + G.t * 14) % 1) * (H - G.horizonY - 16);
    const a = 0.08 + 0.16 * Math.abs(Math.sin(G.t * 2.4 + sp.ph));
    ctx.strokeStyle = 'rgba(255, 226, 150, ' + a.toFixed(3) + ')';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sunX - sp.len / 2 + (sp.x - 0.5) * 170, y);
    ctx.lineTo(sunX + sp.len / 2 + (sp.x - 0.5) * 170, y);
    ctx.stroke();
  }
}

function drawIsland(is) {
  if (is.z < 42 || is.z > 2600) return;
  const p = proj(is.x, 0, is.z);
  const fade = clamp((is.z - 42) / 90, 0, 1);
  const rx = is.r * p.s, ry = rx * 0.30;
  if (rx < 2) return;
  ctx.save();
  ctx.globalAlpha = fade;
  // sand ring
  ctx.fillStyle = '#e9d6a4';
  ctx.beginPath(); ctx.ellipse(p.x, p.y, rx, ry, 0, 0, TAU); ctx.fill();
  // green top
  ctx.fillStyle = is.kind === 'volcano' ? '#5d7a4a' : '#3e7d44';
  ctx.beginPath(); ctx.ellipse(p.x, p.y - ry * 0.38, rx * 0.88, ry * 0.88, 0, 0, TAU); ctx.fill();
  // darker green patches
  ctx.fillStyle = 'rgba(20, 70, 30, 0.5)';
  ctx.beginPath(); ctx.ellipse(p.x - rx * 0.3, p.y - ry * 0.5, rx * 0.3, ry * 0.32, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(p.x + rx * 0.35, p.y - ry * 0.42, rx * 0.22, ry * 0.26, 0, 0, TAU); ctx.fill();
  if (is.kind === 'volcano') {
    const h = rx * 1.05, bx = p.x, by = p.y - ry * 0.4;
    ctx.fillStyle = '#6b5a4e';
    ctx.beginPath();
    ctx.moveTo(bx - rx * 0.62, by); ctx.lineTo(bx, by - h); ctx.lineTo(bx + rx * 0.62, by);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#8a7a6e';
    ctx.beginPath();
    ctx.moveTo(bx - rx * 0.16, by - h * 0.82); ctx.lineTo(bx, by - h); ctx.lineTo(bx + rx * 0.16, by - h * 0.82);
    ctx.closePath(); ctx.fill();
    // smoke puffs
    for (let k = 0; k < 3; k++) {
      const ph = (G.t * 0.25 + k * 0.33 + is.seed) % 1;
      const sx2 = bx + Math.sin(ph * 9 + is.seed) * 8 - ph * 26;
      const sy2 = by - h - ph * 70;
      ctx.fillStyle = 'rgba(220, 220, 225, ' + (0.5 * (1 - ph)).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(sx2, sy2, 7 + ph * 16, 0, TAU); ctx.fill();
    }
  } else if (is.kind === 'village') {
    for (let k = 0; k < 3; k++) {
      const hx = p.x - rx * 0.45 + k * rx * 0.42;
      const hy = p.y - ry * (0.55 + (k % 2) * 0.18);
      const s2 = Math.max(2.5, rx * 0.09);
      ctx.fillStyle = '#fdf6e3';
      ctx.fillRect(hx - s2, hy - s2 * 0.8, s2 * 2, s2 * 0.8);
      ctx.fillStyle = '#c0392b';
      ctx.beginPath();
      ctx.moveTo(hx - s2 * 1.15, hy - s2 * 0.8); ctx.lineTo(hx, hy - s2 * 1.7); ctx.lineTo(hx + s2 * 1.15, hy - s2 * 0.8);
      ctx.closePath(); ctx.fill();
    }
  } else {
    // palms
    for (const pl of is.palms) {
      const px = p.x + pl.dx * rx * 0.9;
      const py = p.y - ry * 0.4 + pl.dy * ry * 0.7;
      const s2 = Math.max(2, rx * 0.075 * pl.s);
      ctx.strokeStyle = '#2c5a2e'; ctx.lineWidth = Math.max(1, s2 * 0.28);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + s2 * 0.25, py - s2 * 1.5); ctx.stroke();
      ctx.fillStyle = '#2f7a33';
      for (let f = 0; f < 5; f++) {
        const a = -Math.PI * 0.15 - f * 0.55;
        ctx.beginPath();
        ctx.moveTo(px + s2 * 0.25, py - s2 * 1.5);
        ctx.lineTo(px + s2 * 0.25 + Math.cos(a) * s2 * 1.5, py - s2 * 1.5 + Math.sin(a) * s2 * 0.8 + s2 * 0.5);
        ctx.lineTo(px + s2 * 0.25 + Math.cos(a + 0.3) * s2 * 1.1, py - s2 * 1.5 + Math.sin(a + 0.3) * s2 * 0.6 + s2 * 0.7);
        ctx.closePath(); ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawRunway() {
  if (!runway) return;
  const z0 = runway.z, z1 = runway.z + runway.len;
  if (z1 < 40 || z0 > 2600) return;
  // island base under the strip
  const mid = proj(runway.x, 0, z0 + runway.len / 2);
  const baseRx = 150 * mid.s;
  if (baseRx > 3) {
    const fade = clamp((z0 - 30) / 90, 0, 1);
    ctx.save(); ctx.globalAlpha = fade;
    ctx.fillStyle = '#e9d6a4';
    ctx.beginPath(); ctx.ellipse(mid.x, mid.y, baseRx, baseRx * 0.3, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#3e7d44';
    ctx.beginPath(); ctx.ellipse(mid.x, mid.y - baseRx * 0.1, baseRx * 0.9, baseRx * 0.27, 0, 0, TAU); ctx.fill();
    ctx.restore();
  }
  const w = runway.w;
  const c = [
    proj(-w / 2, 0, z1), proj(w / 2, 0, z1),
    proj(w / 2, 0, z0), proj(-w / 2, 0, z0),
  ];
  ctx.save();
  ctx.fillStyle = '#3a3f46';
  ctx.beginPath();
  ctx.moveTo(c[0].x, c[0].y); ctx.lineTo(c[1].x, c[1].y);
  ctx.lineTo(c[2].x, c[2].y); ctx.lineTo(c[3].x, c[3].y);
  ctx.closePath(); ctx.fill();
  // center dashes
  ctx.fillStyle = '#f4f6f8';
  for (let i = 0; i < 7; i++) {
    const t0 = i / 7, t1 = (i + 0.45) / 7;
    const zA = z1 + (z0 - z1) * t0, zB = z1 + (z0 - z1) * t1;
    const a = proj(-1.1, 0, zA), b = proj(1.1, 0, zA), d = proj(1.1, 0, zB), e = proj(-1.1, 0, zB);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(d.x, d.y); ctx.lineTo(e.x, e.y);
    ctx.closePath(); ctx.fill();
  }
  // threshold bars + edge lights
  ctx.fillStyle = '#ffd76a';
  const eL = proj(-w / 2, 0, z0), eR = proj(w / 2, 0, z0);
  ctx.beginPath(); ctx.arc(eL.x, eL.y, 3, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(eR.x, eR.y, 3, 0, TAU); ctx.fill();
  // runway number near the far end
  const num = proj(0, 0, z0 + 26);
  if (num.s > 0.35) {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = 'bold ' + Math.max(10, Math.round(26 * num.s)) + 'px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('07', num.x, num.y - 8 * num.s);
  }
  ctx.restore();
}

function drawRing(r, next) {
  if (r.z < 26 || r.z > 2400) return;
  const p = proj(r.x, r.y, r.z);
  const rx = r.r * p.s, ry = rx * 0.94;
  if (rx < 3) return;
  ctx.save();
  if (r.state === 'hit') { ctx.globalAlpha = 0.25; }
  const pulse = next ? 1 + 0.1 * Math.sin(G.t * 5) : 1;
  ctx.lineWidth = Math.max(4, 11 * p.s * 0.12) * pulse;
  ctx.strokeStyle = r.state === 'missed' ? 'rgba(160,160,170,0.5)' : 'rgba(255, 200, 80, 0.30)';
  ctx.beginPath(); ctx.ellipse(p.x, p.y, rx * 1.12, ry * 1.12, 0, 0, TAU); ctx.stroke();
  ctx.lineWidth = Math.max(3, 5.5 * p.s * 0.12) * pulse;
  ctx.strokeStyle = r.state === 'missed' ? '#8f8f9a' : '#ffd76a';
  ctx.beginPath(); ctx.ellipse(p.x, p.y, rx, ry, 0, 0, TAU); ctx.stroke();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.setLineDash([8, 7]);
  ctx.beginPath(); ctx.ellipse(p.x, p.y, rx * 0.78, ry * 0.78, 0, 0, TAU); ctx.stroke();
  ctx.setLineDash([]);
  if (next) {
    ctx.fillStyle = '#ffe9a8';
    ctx.font = 'bold 15px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(Math.round(r.z) + ' m', p.x, p.y - ry - 8);
  }
  ctx.restore();
}

function drawCloud(c) {
  if (c.z < 26 || c.z > 2600) return;
  const p = proj(c.x, c.y, c.z);
  const s = c.s * p.s;
  if (s < 4) return;
  ctx.save();
  ctx.globalAlpha = clamp(0.55 + s / 160, 0, 0.92);
  const puffs = [[-0.9, 0.15, 0.62], [-0.35, -0.18, 0.8], [0.25, -0.05, 0.9], [0.85, 0.2, 0.6], [0, 0.28, 0.7]];
  for (const [dx, dy, r] of puffs) {
    const g = ctx.createRadialGradient(p.x + dx * s, p.y + dy * s, 1, p.x + dx * s, p.y + dy * s, s * r);
    if (c.dark) {
      g.addColorStop(0, 'rgba(96, 90, 122, 0.95)');
      g.addColorStop(1, 'rgba(70, 64, 96, 0)');
    } else {
      g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    }
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x + dx * s, p.y + dy * s, s * r, 0, TAU); ctx.fill();
  }
  if (c.dark) {
    ctx.strokeStyle = 'rgba(180, 170, 220, 0.5)';
    ctx.lineWidth = 1.5;
    for (let k = 0; k < 3; k++) {
      const rx2 = p.x + (k - 1) * s * 0.5;
      ctx.beginPath(); ctx.moveTo(rx2, p.y + s * 0.3); ctx.lineTo(rx2 - 4, p.y + s * 0.75); ctx.stroke();
    }
  }
  ctx.restore();
}

function drawPlane() {
  const px = CX + G.bank * 16;
  const py = 468;
  const speedN = clamp((G.speed - 140) / 200, 0, 1);
  const sc = 1 + speedN * 0.05;
  ctx.save();
  ctx.translate(px + (rng() < 0.5 ? 0.4 : -0.4) * speedN, py);
  ctx.rotate(G.roll * 0.55);
  ctx.scale(sc, sc);
  // (no ground shadow: the plane is hundreds of metres up, a shadow
  // directly under it would read as "landed" when an island passes below)
  // tail fin (red, gold stripe)
  ctx.fillStyle = '#d92038';
  ctx.beginPath(); ctx.moveTo(-17, 56); ctx.lineTo(0, 0); ctx.lineTo(17, 56); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath(); ctx.moveTo(-8, 44); ctx.lineTo(0, 14); ctx.lineTo(8, 44); ctx.closePath(); ctx.fill();
  // fuselage: tail (near, wide) -> nose (far, narrow)
  const fg = ctx.createLinearGradient(-16, 0, 16, 0);
  fg.addColorStop(0, '#dfe9ef'); fg.addColorStop(0.5, '#ffffff'); fg.addColorStop(1, '#c8d6de');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(0, -96);
  ctx.bezierCurveTo(13, -70, 17, -30, 15, 10);
  ctx.bezierCurveTo(14, 34, 12, 48, 0, 58);
  ctx.bezierCurveTo(-12, 48, -14, 34, -15, 10);
  ctx.bezierCurveTo(-17, -30, -13, -70, 0, -96);
  ctx.closePath(); ctx.fill();
  // red cheatline along the fuselage
  ctx.strokeStyle = '#d92038'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(-11, -58); ctx.quadraticCurveTo(-13, -10, -10, 44); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(11, -58); ctx.quadraticCurveTo(13, -10, 10, 44); ctx.stroke();
  // horizontal stabilizers
  ctx.fillStyle = '#e8eef2';
  ctx.beginPath(); ctx.moveTo(-12, 34); ctx.lineTo(-58, 52); ctx.lineTo(-54, 60); ctx.lineTo(-8, 48); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(12, 34); ctx.lineTo(58, 52); ctx.lineTo(54, 60); ctx.lineTo(8, 48); ctx.closePath(); ctx.fill();
  // main wings
  const wg = ctx.createLinearGradient(0, -30, 0, 26);
  wg.addColorStop(0, '#ffffff'); wg.addColorStop(1, '#d7e2e8');
  ctx.fillStyle = wg;
  ctx.beginPath(); ctx.moveTo(-13, -26); ctx.lineTo(-122, 2); ctx.lineTo(-114, 20); ctx.lineTo(-10, 6); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(13, -26); ctx.lineTo(122, 2); ctx.lineTo(114, 20); ctx.lineTo(10, 6); ctx.closePath(); ctx.fill();
  // red wingtips
  ctx.fillStyle = '#d92038';
  ctx.beginPath(); ctx.moveTo(-122, 2); ctx.lineTo(-104, -1); ctx.lineTo(-100, 14); ctx.lineTo(-114, 20); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(122, 2); ctx.lineTo(104, -1); ctx.lineTo(100, 14); ctx.lineTo(114, 20); ctx.closePath(); ctx.fill();
  // propeller blur at the nose
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath(); ctx.ellipse(0, -92, 30, 9, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#d92038';
  ctx.beginPath(); ctx.arc(0, -92, 5, 0, TAU); ctx.fill();
  // nav lights
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath(); ctx.arc(-120, 10, 4, 0, TAU); ctx.fill();
  ctx.fillStyle = '#35e07a';
  ctx.beginPath(); ctx.arc(120, 10, 4, 0, TAU); ctx.fill();
  const blink = Math.sin(G.t * 6) > 0 ? 1 : 0.15;
  ctx.fillStyle = 'rgba(255,255,255,' + blink + ')';
  ctx.beginPath(); ctx.arc(0, 58, 4, 0, TAU); ctx.fill();
  // wingtip vortices when banking hard
  if (Math.abs(G.bank) > 0.55) {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    const side = G.bank > 0 ? -1 : 1;
    ctx.beginPath(); ctx.moveTo(side * 118, 12); ctx.lineTo(side * 150, 30); ctx.stroke();
  }
  ctx.restore();
}

// ---------- HUD ----------
function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(5, 18, 30, 0.58)';
  ctx.strokeStyle = 'rgba(125, 212, 255, 0.4)';
  ctx.lineWidth = 1.5;
  rr(x, y, w, h, 10); ctx.fill(); ctx.stroke();
}
function hudText(label, value, x, y) {
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#7fd4ff';
  ctx.font = 'bold 12px Arial, sans-serif';
  ctx.fillText(label, x, y);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 21px Arial, sans-serif';
  ctx.fillText(value, x, y + 24);
}
function drawHUD() {
  ctx.save();
  // top-left: flight data
  panel(16, 14, 300, 62);
  hudText('ALTITUDE', Math.round(G.alt) + ' m', 30, 32);
  hudText('SPEED', Math.round(G.speed) + ' km/h', 128, 32);
  hudText('HEADING', String(Math.round(G.heading)).padStart(3, '0') + '°', 238, 32);
  // top-center: score + combo
  ctx.textAlign = 'center';
  ctx.fillStyle = '#7fd4ff';
  ctx.font = 'bold 12px Arial, sans-serif';
  ctx.fillText('SKOR', CX, 30);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px Arial, sans-serif';
  ctx.fillText(String(G.score), CX, 58);
  if (G.combo > 1) {
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.fillText('COMBO x' + G.combo, CX, 82);
  }
  // top-right: time + fuel
  panel(W - 316, 14, 300, 62);
  const mm = Math.floor(G.timeLeft / 60), ss = Math.floor(G.timeLeft % 60);
  hudText('WAKTU', mm + ':' + String(ss).padStart(2, '0'), W - 302, 32);
  ctx.fillStyle = '#7fd4ff';
  ctx.font = 'bold 12px Arial, sans-serif';
  ctx.fillText('FUEL', W - 196, 32);
  const fw = 104;
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  rr(W - 196, 40, fw, 13, 6); ctx.fill();
  ctx.fillStyle = G.fuel > 50 ? '#35e07a' : G.fuel > 25 ? '#ffb02e' : '#ff5252';
  if (G.fuel > 0) { rr(W - 196, 40, fw * (G.fuel / 100), 13, 6); ctx.fill(); }
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px Arial, sans-serif';
  ctx.fillText(Math.round(G.fuel) + '%', W - 84, 52);
  if (G.fuel < 25 && G.state === 'playing' && Math.sin(G.t * 6) > 0) {
    ctx.fillStyle = '#ff5252';
    ctx.font = 'bold 16px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('! FUEL RENDAH !', CX, 112);
  }
  // bottom-left: attitude indicator (lit instruments)
  ctx.save();
  ctx.translate(76, 636);
  ctx.fillStyle = 'rgba(5, 18, 30, 0.66)';
  ctx.beginPath(); ctx.arc(0, 0, 46, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(125, 212, 255, 0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 46, 0, TAU); ctx.stroke();
  ctx.save();
  ctx.beginPath(); ctx.arc(0, 0, 40, 0, TAU); ctx.clip();
  ctx.rotate(-G.roll * 0.9);
  const py2 = G.pitch * 46;
  ctx.fillStyle = '#2f7fc4'; ctx.fillRect(-42, -42 + py2, 84, 42 - py2 + 42);
  ctx.fillStyle = '#7a5a34'; ctx.fillRect(-42, py2, 84, 84);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(-42, py2 - 1, 84, 2);
  ctx.restore();
  // fixed aircraft symbol
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(18, 0); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(0, 6); ctx.stroke();
  ctx.fillStyle = '#ffd76a';
  ctx.font = 'bold 11px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ATT', 0, 62);
  ctx.restore();
  // bottom-right: throttle + next ring
  panel(W - 236, 596, 220, 86);
  ctx.fillStyle = '#7fd4ff';
  ctx.font = 'bold 12px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('THROTTLE', W - 222, 616);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  rr(W - 222, 624, 130, 12, 6); ctx.fill();
  ctx.fillStyle = '#ffb02e';
  rr(W - 222, 624, 130 * G.throttle, 12, 6); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px Arial, sans-serif';
  ctx.fillText(Math.round(G.throttle * 100) + '%', W - 82, 636);
  const nr = nextOpenRing();
  ctx.fillStyle = '#7fd4ff';
  ctx.font = 'bold 12px Arial, sans-serif';
  ctx.fillText('CINCIN BERIKUTNYA', W - 222, 660);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.fillText(nr ? Math.round(nr.z) + ' m  ·  ' + (nr.x >= 0 ? '+' : '') + Math.round(nr.x) + ' m' : '—', W - 222, 678);
  // center flight-path marker
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(CX, 430, 9, 0, TAU); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.arc(CX, 430, 2.5, 0, TAU); ctx.fill();
  // next-ring off-screen arrow
  if (nr && G.state === 'playing') {
    const p = proj(nr.x, nr.y, nr.z);
    if (p.x < 40 || p.x > W - 40 || p.y < 90 || p.y > 640) {
      const ax = clamp(p.x, 60, W - 60), ay = clamp(p.y, 110, 620);
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(Math.atan2(p.y - ay, p.x - ax));
      ctx.fillStyle = '#ffd76a';
      ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }
  // popups
  ctx.textAlign = 'center';
  G.popups.forEach((p, i) => {
    const a = p.t < 0.3 ? p.t / 0.3 : p.t > 1.7 ? Math.max(0, (2.2 - p.t) / 0.5) : 1;
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText(p.text, CX, 150 + i * 32 - p.t * 12);
  });
  ctx.globalAlpha = 1;
  ctx.restore();
}
function nextOpenRing() {
  for (const r of rings) if (r.state === 'open' && r.z > 0) return r;
  return null;
}

// ---------- overlays ----------
function drawButton(y, label) {
  ctx.fillStyle = '#ffb02e';
  rr(CX - 130, y, 260, 56, 12); ctx.fill();
  ctx.fillStyle = '#201400';
  ctx.font = 'bold 22px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, CX, y + 29);
  ctx.textBaseline = 'alphabetic';
}
function drawTitle() {
  ctx.fillStyle = 'rgba(4, 14, 26, 0.42)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  const g = ctx.createLinearGradient(CX - 320, 0, CX + 320, 0);
  g.addColorStop(0, '#ffe9a8'); g.addColorStop(0.5, '#ffb02e'); g.addColorStop(1, '#ffe9a8');
  ctx.fillStyle = g;
  ctx.font = 'bold 68px Arial, sans-serif';
  try { ctx.letterSpacing = '6px'; } catch (e) {}
  ctx.fillText('LANGIT NUSANTARA', CX, 168);
  try { ctx.letterSpacing = '0px'; } catch (e) {}
  ctx.fillStyle = '#eaf7ff';
  ctx.font = '22px Arial, sans-serif';
  ctx.fillText('Terbang melintasi kepulauan Indonesia — lewati cincin emas, kejar skor!', CX, 206);
  ctx.fillStyle = 'rgba(5, 18, 30, 0.6)';
  rr(CX - 250, 252, 500, 132, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(125, 212, 255, 0.4)';
  ctx.stroke();
  ctx.fillStyle = '#dff6ff';
  ctx.font = '17px Arial, sans-serif';
  ctx.textAlign = 'left';
  const lines = [
    '← →  /  A D — belok        ↑ ↓  /  W S — naik · turun',
    'Shift — throttle penuh      Mouse — kemudi',
    'Lewati cincin +100 × combo  ·  cincin +3 dtk & +8 fuel',
    'Low pass di atas runway +250  ·  P jeda · M suara · R ulang',
  ];
  lines.forEach((l, i) => ctx.fillText(l, CX - 232, 282 + i * 28));
  drawButton(520, 'TERBANG');
  ctx.fillStyle = '#9fd8ef';
  ctx.font = '15px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('atau tekan ENTER', CX, 608);
  if (G.best > 0) {
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.fillText('Skor terbaik: ' + G.best, CX, 640);
  }
}
function drawPaused() {
  ctx.fillStyle = 'rgba(4, 14, 26, 0.6)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 54px Arial, sans-serif';
  ctx.fillText('JEDA', CX, 320);
  ctx.fillStyle = '#9fd8ef';
  ctx.font = '20px Arial, sans-serif';
  ctx.fillText('P — lanjut   ·   R — mulai ulang', CX, 364);
}
function drawOver() {
  ctx.fillStyle = 'rgba(4, 14, 26, 0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 52px Arial, sans-serif';
  ctx.fillText('PENERBANGAN SELESAI', CX, 210);
  ctx.fillStyle = '#ffb02e';
  ctx.font = '20px Arial, sans-serif';
  ctx.fillText(G.overReason, CX, 252);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 40px Arial, sans-serif';
  ctx.fillText('SKOR  ' + G.score, CX, 330);
  ctx.fillStyle = '#9fd8ef';
  ctx.font = '20px Arial, sans-serif';
  ctx.fillText('Cincin dilewati: ' + G.ringsHit + '   ·   Skor terbaik: ' + G.best, CX, 372);
  drawButton(520, 'TERBANG LAGI');
  ctx.fillStyle = '#9fd8ef';
  ctx.font = '15px Arial, sans-serif';
  ctx.fillText('atau tekan R', CX, 608);
}

// ---------- main render ----------
function render() {
  ctx.save();
  if (G.shake > 0) ctx.translate((Math.random() - 0.5) * G.shake * 14, (Math.random() - 0.5) * G.shake * 14);
  drawSky();
  drawSea();
  const far = [...islands].sort((a, b) => b.z - a.z);
  for (const is of far) drawIsland(is);
  drawRunway();
  const farRings = [...rings].sort((a, b) => b.z - a.z);
  const nr = nextOpenRing();
  for (const r of farRings) drawRing(r, r === nr);
  for (const c of clouds) drawCloud(c);
  // speed streaks
  if (G.state === 'playing' && G.speed > 250) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 6; i++) {
      const sx = (i * 211 + ((G.t * 900) % 300)) % W;
      const sy = 90 + ((i * 137) % 480);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - 26, sy + 10); ctx.stroke();
    }
  }
  drawPlane();
  // particles
  for (const pt of G.particles) {
    ctx.globalAlpha = Math.max(0, 1 - pt.life / pt.max);
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  // vignette
  const vg = ctx.createRadialGradient(CX, H / 2, H * 0.42, CX, H / 2, H * 0.95);
  vg.addColorStop(0, 'rgba(0,0,10,0)');
  vg.addColorStop(1, 'rgba(0,0,10,0.30)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  if (G.flash > 0) {
    ctx.fillStyle = 'rgba(255, 240, 190, ' + (G.flash * 1.4).toFixed(3) + ')';
    ctx.fillRect(0, 0, W, H);
  }
  drawHUD();
  if (G.state === 'title') drawTitle();
  else if (G.state === 'paused') drawPaused();
  else if (G.state === 'over') drawOver();
}

// ---------- shot staging (deterministic scenes for screenshots) ----------
function stageShot() {
  if (!SHOT) return;
  seed = 11;
  resetWorld();
  if (SHOT === 'start') {
    G.state = 'title';
    G.x = 0; G.alt = 185; G.speed = 210; G.bank = 0.1; G.roll = 0.1; G.pitch = 0;
    G.score = 0; G.combo = 0; G.timeLeft = ROUND_TIME; G.fuel = 100;
  } else if (SHOT === 'play') {
    G.state = 'playing';
    G.x = -6; G.alt = 185; G.speed = 238; G.throttle = 0.66; G.timeLeft = 62; G.fuel = 71;
    G.score = 350; G.combo = 2; G.ringsHit = 3;
    rings.length = 0;
    rings.push({ x: -24, y: 210, z: 420, r: 23, state: 'open' });
    rings.push({ x: 18, y: 150, z: 820, r: 21, state: 'open' });
    rings.push({ x: -6, y: 260, z: 1250, r: 24, state: 'open' });
    rings.push({ x: 30, y: 120, z: 1650, r: 20, state: 'open' });
  } else if (SHOT === 'ring') {
    G.state = 'playing';
    G.x = 0; G.alt = 185; G.speed = 252; G.throttle = 0.72; G.timeLeft = 54; G.fuel = 64;
    G.score = 480; G.combo = 3; G.ringsHit = 4;
    rings.length = 0;
    rings.push({ x: 2, y: 185, z: 175, r: 24, state: 'open' });
    rings.push({ x: -30, y: 240, z: 900, r: 22, state: 'open' });
    rings.push({ x: 22, y: 130, z: 1400, r: 21, state: 'open' });
  } else if (SHOT === 'runway') {
    G.state = 'playing';
    G.x = 2; G.alt = 58; G.speed = 196; G.throttle = 0.5; G.timeLeft = 41; G.fuel = 58;
    G.score = 720; G.combo = 2; G.ringsHit = 6;
    runway = { x: 0, z: 350, len: 400, w: 30, given: false };
    rings.length = 0;
    rings.push({ x: 0, y: 120, z: 1100, r: 22, state: 'open' });
  }
  G.horizonY = HORIZON0 + G.pitch * 90;
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT) update(dt);
  else { G.t += dt; /* frozen scene: animate only clock-driven shimmer */ }
  render();
  requestAnimationFrame(frame);
}
stageShot();
requestAnimationFrame(frame);

// ---------- test hooks (used by the local CDP play-test only) ----------
window.__langit = {
  G, islands, rings, clouds,
  start: startGame,
  version: 'langit-nusantara-1.0',
  set(patch) { Object.assign(G, patch); },
};
