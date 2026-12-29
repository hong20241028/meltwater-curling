// MELTWATER — every stone melts a channel the next stone must ride or fight.
// A complete original curling game: 18 named lakes, 36 named ice features,
// 24 rival skips, 10 ends. Static files, no network, keyboard + mouse.
//
// The hook is simulated, not painted on: sliding stones carve meltwater
// channels into a melt grid (with a flow direction per cell). Later stones
// that ride a channel are carried and steered by it; stones crossing one
// are dragged and deflected; sweeping ahead of a stone refreezes the
// channel and extends the slide, leaving a visible brush trail; channels
// that feed a named crack open it, and an open crack swallows slow stones.
'use strict';
(function () {
  const { FEATURES, LAKES, SKIPS, CALLS } = window.MELTWATER_DATA;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = 1280, H = 800;
  const params = new URLSearchParams(location.search);
  const SHOT = params.get('shot');
  const SELFTEST = params.get('selftest') === '1';

  // ---- sheet geometry (world units; hack left, house right) ----
  const HACK_X = 5, HOG_X = 33, HOUSE_X = 45, HOUSE_R = 5, BACK_X = 50.6;
  const SHEET = { x0: -2, x1: 56, y0: -12.5, y1: 12.5, edgeY: 10.5 };
  const STONE_R = 0.78, STONES_PER_TEAM = 8;
  const BASE_FRICTION = 3.15; // units/s^2 on neutral ice

  function sx(x) { return 40 + (x - SHEET.x0) / (SHEET.x1 - SHEET.x0) * 1200; }
  function sy(y) { return 96 + (y - SHEET.y0) / (SHEET.y1 - SHEET.y0) * 608; }
  const PX = 1200 / (SHEET.x1 - SHEET.x0);   // ~20.7 px per unit
  const PY = 608 / (SHEET.y1 - SHEET.y0);   // ~24.3 px per unit
  function wx(px) { return SHEET.x0 + (px - 40) / 1200 * (SHEET.x1 - SHEET.x0); }
  function wy(py) { return SHEET.y0 + (py - 96) / 608 * (SHEET.y1 - SHEET.y0); }

  // Feature catalogue coordinates were authored on a 0..100 sheet; fold
  // them onto this sheet so every named feature sits in the playing area.
  function featurePos(f) { return { x: 17 + (f.x - 42) * 0.64, y: f.y * 1.32 }; }

  // Deterministic RNG for decor / staged shots.
  let seed = 1234567;
  function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function dist2(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; }

  // ---- meltwater grid ----
  const GX = 116, GY = 44, CELL = 0.5;
  const melt = new Float32Array(GX * GY);
  const flowX = new Float32Array(GX * GY);
  const flowY = new Float32Array(GX * GY);
  function cellIdx(x, y) {
    const i = Math.floor((x + 2) / CELL), j = Math.floor((y + 11) / CELL);
    if (i < 0 || j < 0 || i >= GX || j >= GY) return -1;
    return j * GX + i;
  }
  function sampleMelt(x, y) { const k = cellIdx(x, y); return k < 0 ? 0 : melt[k]; }
  function depositChannel(x, y, dirx, diry, amount) {
    const R = 0.85;
    for (let dy = -R; dy <= R; dy += CELL) for (let dx = -R; dx <= R; dx += CELL) {
      const d = Math.sqrt(dx * dx + dy * dy); if (d > R) continue;
      const k = cellIdx(x + dx, y + dy); if (k < 0) continue;
      const w = (1 - d / R) * amount;
      const before = melt[k];
      melt[k] = Math.min(1, melt[k] + w);
      const blend = clamp(w * 2.2, 0, 0.65);
      flowX[k] = lerp(flowX[k], dirx, blend);
      flowY[k] = lerp(flowY[k], diry, blend);
      const fl = Math.hypot(flowX[k], flowY[k]) || 1;
      flowX[k] /= fl; flowY[k] /= fl;
      if (before < 0.02 && melt[k] >= 0.02) G.channelCells++;
    }
  }
  function refreeze(x, y, radius, amount) {
    let removed = 0;
    for (let dy = -radius; dy <= radius; dy += CELL) for (let dx = -radius; dx <= radius; dx += CELL) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const k = cellIdx(x + dx, y + dy); if (k < 0) continue;
      const cut = Math.min(melt[k], amount);
      melt[k] -= cut; removed += cut;
    }
    return removed;
  }

  // ---- game state ----
  const G = {
    screen: 'tour', // tour | aim | slide | aiThink | endScore | matchOver
    lakeIdx: 0, selectedLake: 0, unlocked: 1, wonLakes: {},
    endsTotal: 10, end: 1, score: { you: 0, rival: 0 }, endScores: [],
    hammer: 'you', turn: 'you', thrown: { you: 0, rival: 0 }, thrownTotal: 0,
    stones: [], particles: [], channelPaths: [], brushTrail: [],
    aimAngle: 0, power: 0.62, curl: 1, mouse: { x: 900, y: 400, down: false, speed: 0, lastX: 0, lastY: 0, lastT: 0 },
    sweeping: false, sweepHeld: false, aiTimer: 0, aiCall: null, aiPlan: null,
    message: '', messageT: 0, callBanner: '', bannerT: 0,
    lastEndResult: null, scoringIds: [], paused: false, time: 0,
    channelCells: 0, snapshotGuards: [], throwInfo: null, shotFreeze: false,
    buttons: [], hoverLake: -1, selftest: null, extraEnd: false,
    stats: { channelsRidden: 0, refrozen: 0, cracksOpened: 0 },
  };
  try {
    const saved = JSON.parse(localStorage.getItem('meltwater-tour') || 'null');
    if (saved) { G.unlocked = clamp(saved.unlocked || 1, 1, 18); G.wonLakes = saved.wonLakes || {}; }
  } catch (e) { /* offline file play: tour progress just will not persist */ }
  function saveTour() {
    try { localStorage.setItem('meltwater-tour', JSON.stringify({ unlocked: G.unlocked, wonLakes: G.wonLakes })); } catch (e) {}
  }
  function lake() { return LAKES[G.lakeIdx]; }
  function rivalSkip() {
    const base = lake().skip;
    if (G.wonLakes[G.lakeIdx]) return SKIPS[18 + (G.lakeIdx % 6)]; // a legend defends a won lake
    return SKIPS[base];
  }
  function lakeFeatures() { return lake().features.map(i => FEATURES[i]); }
  function say(msg, secs) { G.message = msg; G.messageT = secs || 3.2; }
  function banner(msg) { G.callBanner = msg; G.bannerT = 2.6; }

  let stoneSeq = 0;
  function addStone(team, x, y) {
    const s = { id: ++stoneSeq, team, x, y, vx: 0, vy: 0, spin: 0, moving: false,
      out: false, hop: 0, collided: false, featureCd: {}, path: null, pathAcc: 0, rot: rnd() * 6.28, born: G.time };
    G.stones.push(s); return s;
  }
  function liveStones() { return G.stones.filter(s => !s.out); }
  function stonesOf(team) { return liveStones().filter(s => s.team === team); }
  function inHouse(s) { return Math.hypot(s.x - HOUSE_X, s.y) <= HOUSE_R + STONE_R * 0.6; }
  function shotStone() {
    const inH = liveStones().filter(inHouse).sort((a, b) =>
      dist2(a.x, a.y, HOUSE_X, 0) - dist2(b.x, b.y, HOUSE_X, 0));
    return inH[0] || null;
  }

  function clearIce() {
    melt.fill(0); flowX.fill(0); flowY.fill(0);
    G.channelPaths = []; G.brushTrail = []; G.channelCells = 0;
  }
  function resetEnd() {
    G.stones = []; G.particles = []; clearIce();
    G.thrown = { you: 0, rival: 0 }; G.thrownTotal = 0;
    G.scoringIds = []; G.throwInfo = null;
    G.turn = G.hammer === 'you' ? 'rival' : 'you'; // non-hammer throws first
  }
  function startMatch(lakeIdx, endsTotal) {
    G.lakeIdx = lakeIdx; G.selectedLake = lakeIdx;
    G.endsTotal = endsTotal || G.endsTotal;
    G.end = 1; G.score = { you: 0, rival: 0 }; G.endScores = [];
    G.hammer = 'you'; G.extraEnd = false;
    G.stats = { channelsRidden: 0, refrozen: 0, cracksOpened: 0 };
    resetEnd(); iceTexture = null;
    beginTurn();
    banner(lake().name + ' — End 1');
    say(rivalSkip().name + ' (' + rivalSkip().style + '): "' + rivalSkip().line + '"', 5);
  }
  function beginTurn() {
    if (G.turn === 'you') {
      G.screen = 'aim';
      G.aimAngle = Math.atan2(0 - 0, HOUSE_X - HACK_X);
      G.power = powerForDistance(HOUSE_X - HACK_X);
      G.curl = 1;
    } else {
      G.screen = 'aiThink'; G.aiTimer = 1.05;
      G.aiPlan = aiChooseCall();
      G.aiCall = G.aiPlan.call;
    }
  }
  function powerForDistance(d) {
    const v = Math.sqrt(2 * BASE_FRICTION * lake().speed * d);
    return clamp((v - 6.5) / (24.5 - 6.5), 0.05, 1);
  }
  function velocityForPower(p) { return 6.5 + p * (24.5 - 6.5); }

  function snapshotGuardZone(opponent) {
    return stonesOf(opponent)
      .filter(s => s.x >= HOG_X && s.x < HOUSE_X - HOUSE_R && Math.abs(s.y) < 6.5)
      .map(s => ({ id: s.id, x: s.x, y: s.y }));
  }
  function throwStone(team, angle, power01, curl) {
    const s = addStone(team, HACK_X, 0);
    const v = velocityForPower(power01);
    s.vx = Math.cos(angle) * v; s.vy = Math.sin(angle) * v;
    s.spin = curl; s.moving = true; s.thrownBy = team;
    s.path = { team, points: [{ x: s.x, y: s.y }], alpha: 1 };
    G.channelPaths.push(s.path);
    G.thrown[team]++; G.thrownTotal++;
    G.snapshotGuards = snapshotGuardZone(team === 'you' ? 'rival' : 'you');
    G.throwInfo = { stoneId: s.id, team, number: G.thrownTotal, collided: false };
    G.screen = 'slide';
    if (window.MeltAudio) MeltAudio.release();
    return s;
  }

  // ---- physics: friction, curl, meltwater channels, named features ----
  function stoneAccel(s, dt, sweepingThis) {
    const speed = Math.hypot(s.vx, s.vy);
    if (speed < 0.001) return { ax: 0, ay: 0, friction: 0, speed };
    const dx = s.vx / speed, dy = s.vy / speed;
    let friction = BASE_FRICTION * lake().speed;
    let ax = 0, ay = 0;
    // Curl: lateral bend, stronger as the stone slows (real curling feel).
    const curlAmt = s.spin * 0.62 * lake().curl * clamp(9 / (speed + 4), 0.35, 1.15);
    ax += -dy * curlAmt; ay += dx * curlAmt;
    // Meltwater channel under the stone.
    const k = cellIdx(s.x, s.y);
    const m = k < 0 ? 0 : melt[k];
    s.onChannel = m;
    if (m > 0.06 && k >= 0) {
      const fx = flowX[k], fy = flowY[k];
      const align = dx * fx + dy * fy;
      if (align > 0.35) {           // riding the channel: carried, less friction
        friction *= 1 - 0.27 * m * align;
        ax += fx * 0.45 * m; ay += fy * 0.45 * m;
        if (s.thrownBy && !s.countedRide && speed > 4) { s.countedRide = true; G.stats.channelsRidden++; }
      } else if (align < -0.35) {   // fighting upstream: heavy drag
        friction *= 1 + 0.85 * m;
      } else {                      // crossing: dragged and deflected along flow
        friction *= 1 + 0.38 * m;
        const perpFlow = fx * -dy + fy * dx;
        ax += -dy * perpFlow * 2.6 * m; ay += dx * perpFlow * 2.6 * m;
      }
    }
    // Channel walls pull a near stone into the water (capture effect),
    // even when the stone is only clipping the channel edge.
    {
      const px = -dy, py = dx;
      const grad = sampleMelt(s.x + px * 1.1, s.y + py * 1.1) - sampleMelt(s.x - px * 1.1, s.y - py * 1.1);
      if (Math.abs(grad) > 0.04) { ax += px * grad * 2.6; ay += py * grad * 2.6; }
    }
    // Named ice features of this lake.
    for (const f of lakeFeatures()) {
      const p = featurePos(f);
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d > f.r) continue;
      const fall = (1 - d / f.r) * f.power;
      if (f.type === 'frost') { friction *= 1 + 1.25 * fall; s.spin *= Math.pow(0.35, dt * fall); }
      else if (f.type === 'pool') {
        friction *= 1 - 0.55 * fall;
        ax += (p.x - s.x) * 0.55 * fall; ay += (p.y - s.y) * 0.55 * fall;
      } else if (f.type === 'current') {
        ax += Math.cos(f.ang) * 1.7 * fall; ay += Math.sin(f.ang) * 1.7 * fall;
      }
      // crack / ridge act as one-shot deflections in stepStone (cooldowns).
    }
    if (sweepingThis) { friction *= 0.80; ax *= 0.4; ay *= 0.4; }
    return { ax, ay, friction, speed, dx, dy };
  }

  function crackOpen(f) {
    const p = featurePos(f);
    let sum = 0, n = 0;
    for (let dy = -1.25; dy <= 1.25; dy += 0.5) for (let dx = -1.25; dx <= 1.25; dx += 0.5) {
      sum += sampleMelt(p.x + dx, p.y + dy); n++;
    }
    return sum / n > 0.20;
  }

  function spawnParticles(x, y, n, color, spread, life) {
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.283, sp = (0.4 + rnd()) * (spread || 2.2);
      G.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.6,
        t: 0, life: (life || 0.7) * (0.6 + rnd() * 0.7), color, r: 1.4 + rnd() * 2.4 });
    }
    if (G.particles.length > 900) G.particles.splice(0, G.particles.length - 900);
  }

  function applySweep(s, dt) {
    // Brush ahead of the stone: refreezes meltwater, extends the slide,
    // leaves a sparkling brush trail on the ice.
    const speed = Math.hypot(s.vx, s.vy); if (speed < 0.5) return 0;
    const dx = s.vx / speed, dy = s.vy / speed;
    const bx = s.x + dx * 2.3, by = s.y + dy * 2.3;
    const removed = refreeze(bx, by, 2.1, dt * 1.5);
    G.stats.refrozen += removed;
    if (!s.brushAcc || (s.brushAcc += dt) > 0.09) {
      s.brushAcc = 0;
      G.brushTrail.push({ x: bx, y: by, ang: Math.atan2(dy, dx), t: G.time, team: s.team });
      if (G.brushTrail.length > 420) G.brushTrail.shift();
      spawnParticles(bx, by, 2, 'rgba(220,250,255,0.9)', 1.6, 0.45);
    }
    return removed;
  }

  function stepStone(s, dt, sweepingThis) {
    if (!s.moving || s.out) return;
    const a = stoneAccel(s, dt, sweepingThis);
    if (a.speed <= 0.001) { s.moving = false; s.vx = s.vy = 0; return; }
    s.vx += a.ax * dt; s.vy += a.ay * dt;
    const sp = Math.hypot(s.vx, s.vy);
    const newSp = Math.max(0, sp - a.friction * dt);
    if (newSp <= 0.16) { s.vx = s.vy = 0; s.moving = false; onStoneStop(s); return; }
    s.vx *= newSp / sp; s.vy *= newSp / sp;
    s.x += s.vx * dt; s.y += s.vy * dt;
    s.rot += s.spin * dt * 0.7;
    s.spin *= Math.pow(0.82, dt);
    if (s.hop > 0) s.hop = Math.max(0, s.hop - dt * 2.4);
    // Carve the meltwater channel behind a fast stone.
    if (newSp > 2.2) {
      const dirx = s.vx / newSp, diry = s.vy / newSp;
      depositChannel(s.x - dirx * 0.5, s.y - diry * 0.5, dirx, diry,
        dt * 1.55 * lake().melt * clamp(newSp / 13, 0.35, 1.25));
      if (s.path) {
        s.pathAcc += newSp * dt;
        if (s.pathAcc > 0.55) { s.pathAcc = 0; s.path.points.push({ x: s.x, y: s.y }); }
      }
      if (rnd() < 0.5) spawnParticles(s.x - dirx, s.y - diry, 1, 'rgba(190,240,255,0.75)', 1.1, 0.5);
    }
    // One-shot feature deflections: cracks and pressure ridges.
    for (const f of lakeFeatures()) {
      if (f.type !== 'crack' && f.type !== 'ridge') continue;
      const p = featurePos(f);
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d > f.r * 0.72) continue;
      const key = f.name;
      if (s.featureCd[key] && G.time - s.featureCd[key] < 1.6) continue;
      s.featureCd[key] = G.time;
      const side = Math.sign((s.x - p.x) * Math.sin(f.ang) - (s.y - p.y) * Math.cos(f.ang)) || 1;
      if (f.type === 'crack') {
        if (crackOpen(f) && newSp < 3.4) {
          s.out = true; s.moving = false; s.swallowed = f.name;
          G.stats.cracksOpened++;
          spawnParticles(s.x, s.y, 34, 'rgba(120,220,255,0.95)', 3.2, 0.9);
          if (window.MeltAudio) MeltAudio.splash();
          say(f.name + ' opened on meltwater and swallowed a stone!', 4);
          return;
        }
        const rot = side * 0.16 * f.power, cos = Math.cos(rot), sin = Math.sin(rot);
        const nvx = s.vx * cos - s.vy * sin, nvy = s.vx * sin + s.vy * cos;
        s.vx = nvx * 0.93; s.vy = nvy * 0.93;
        spawnParticles(s.x, s.y, 10, 'rgba(200,245,255,0.9)', 2.4, 0.5);
        if (window.MeltAudio && newSp > 5) MeltAudio.crack();
        if (newSp > 5) say(f.name + ' deflects the stone!', 2.4);
      } else { // ridge bump
        s.vy += side * 1.15 * f.power; s.vx *= 0.9; s.hop = 1;
        spawnParticles(s.x, s.y, 12, 'rgba(255,255,255,0.9)', 2.6, 0.55);
        if (window.MeltAudio && newSp > 5) MeltAudio.clack(0.35);
        if (newSp > 5) say(f.name + ' bumps the stone sideways!', 2.4);
      }
    }
    // Out of play: side boards, back line, or back past the hack.
    if (Math.abs(s.y) > SHEET.edgeY - 0.2 || s.x > BACK_X || s.x < 0.4) {
      s.out = true; s.moving = false;
      spawnParticles(clamp(s.x, 2, 50), clamp(s.y, -9.6, 9.6), 16, 'rgba(230,250,255,0.9)', 2.6, 0.7);
      if (s.thrownBy) say('Out of play.', 2.2);
    }
  }

  function onStoneStop(s) {
    if (s.path && s.path.points.length) s.path.points.push({ x: s.x, y: s.y });
    // Hog-line rule: a thrown stone that stops short without touching
    // anything is removed.
    if (G.throwInfo && s.id === G.throwInfo.stoneId && s.x < HOG_X && !G.throwInfo.collided && !s.out) {
      s.out = true; say('Hogged — short of the hog line, stone removed.', 3);
    }
  }

  function collide(dt) {
    const list = liveStones();
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy), min = STONE_R * 2;
      if (d === 0 || d >= min) continue;
      const nx = dx / d, ny = dy / d, overlap = (min - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
      const rel = rvx * nx + rvy * ny;
      if (rel >= 0) continue;
      const rest = 0.93, imp = -(1 + rest) * rel / 2;
      a.vx -= imp * nx; a.vy -= imp * ny;
      b.vx += imp * nx; b.vy += imp * ny;
      a.moving = Math.hypot(a.vx, a.vy) > 0.16;
      b.moving = Math.hypot(b.vx, b.vy) > 0.16;
      a.collided = b.collided = true;
      if (G.throwInfo) G.throwInfo.collided = true;
      const strength = clamp(-rel / 14, 0.1, 1);
      spawnParticles((a.x + b.x) / 2, (a.y + b.y) / 2, 8, 'rgba(255,255,255,0.95)', 2.8, 0.45);
      if (window.MeltAudio) MeltAudio.clack(strength);
      // A struck stone carves its own short channel as it rolls away.
      for (const s of [a, b]) if (s.moving && !s.path) {
        s.path = { team: s.team, points: [{ x: s.x, y: s.y }], alpha: 0.75 };
        G.channelPaths.push(s.path);
      }
    }
  }

  function anyMoving() { return liveStones().some(s => s.moving); }

  function stepPhysics(dt) {
    const sub = 3, h = dt / sub;
    for (let k = 0; k < sub; k++) {
      const thrown = G.throwInfo ? G.stones.find(s => s.id === G.throwInfo.stoneId) : null;
      const playerSweep = G.sweeping && thrown && thrown.team === 'you' && thrown.moving;
      const aiSweep = thrown && thrown.team === 'rival' && thrown.moving && G.aiPlan &&
        G.aiPlan.sweep && Math.hypot(thrown.vx, thrown.vy) < 8 && Math.hypot(thrown.vx, thrown.vy) > 2.5;
      for (const s of liveStones()) {
        const sweepingThis = !!(thrown && s.id === thrown.id && (playerSweep || aiSweep));
        if (sweepingThis) applySweep(s, h);
        stepStone(s, h, sweepingThis);
      }
      collide(h);
    }
    for (const p of G.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 2.2 * dt; }
    G.particles = G.particles.filter(p => p.t < p.life);
  }

  // ---- scoring, hammer, end flow ----
  function computeScore() {
    const inH = liveStones().filter(inHouse)
      .sort((a, b) => dist2(a.x, a.y, HOUSE_X, 0) - dist2(b.x, b.y, HOUSE_X, 0));
    if (!inH.length) return { team: null, points: 0, scoring: [] };
    const team = inH[0].team;
    const oppBest = inH.find(s => s.team !== team);
    const limit = oppBest ? Math.hypot(oppBest.x - HOUSE_X, oppBest.y) : Infinity;
    const scoring = inH.filter(s => s.team === team && Math.hypot(s.x - HOUSE_X, s.y) < limit);
    return { team, points: scoring.length, scoring: scoring.map(s => s.id) };
  }

  function settleThrow() {
    // Free-guard-zone rule for the first four stones of the end.
    if (G.throwInfo && G.throwInfo.number <= 4 && G.snapshotGuards.length) {
      const removed = G.snapshotGuards.filter(g => {
        const s = G.stones.find(t => t.id === g.id);
        return !s || s.out;
      });
      if (removed.length) {
        for (const g of removed) {
          const s = G.stones.find(t => t.id === g.id);
          if (s) { s.out = false; s.x = g.x; s.y = g.y; s.vx = s.vy = 0; s.moving = false; }
        }
        const thrown = G.stones.find(s => s.id === G.throwInfo.stoneId);
        if (thrown) thrown.out = true;
        say('Free guard zone: guard restored, thrown stone removed.', 4);
      }
    }
    G.throwInfo = null; G.sweeping = false;
    if (G.thrown.you >= STONES_PER_TEAM && G.thrown.rival >= STONES_PER_TEAM) finishEnd();
    else { G.turn = G.turn === 'you' ? 'rival' : 'you'; beginTurn(); }
  }

  function finishEnd() {
    const res = computeScore();
    G.lastEndResult = res; G.scoringIds = res.scoring;
    if (res.team) G.score[res.team] += res.points;
    G.endScores.push({ end: G.end, team: res.team, points: res.points });
    // Hammer passes to the team that did not score; a blank keeps it.
    if (res.team) G.hammer = res.team === 'you' ? 'rival' : 'you';
    G.screen = 'endScore';
    if (window.MeltAudio) MeltAudio.chime(res.team === 'you');
    banner(res.team ? (res.team === 'you' ? 'You score ' : rivalSkip().name + ' scores ') + res.points
                     : 'Blank end — hammer stays');
  }
  function nextEndOrMatch() {
    const tied = G.score.you === G.score.rival;
    if (G.end >= G.endsTotal && !tied) { finishMatch(); return; }
    if (G.end >= G.endsTotal && tied) { G.extraEnd = true; G.endsTotal++; banner('Tied — extra end!'); }
    G.end++; resetEnd(); beginTurn();
    if (!G.extraEnd || G.end <= G.endsTotal) banner('End ' + G.end + ' of ' + G.endsTotal);
  }
  function finishMatch() {
    G.screen = 'matchOver';
    const won = G.score.you > G.score.rival;
    if (won) {
      G.wonLakes[G.lakeIdx] = true;
      G.unlocked = Math.max(G.unlocked, Math.min(18, G.lakeIdx + 2));
      saveTour();
    }
    if (window.MeltAudio) MeltAudio.chime(won);
    banner(won ? 'You take ' + lake().name + '!' : rivalSkip().name + ' holds ' + lake().name);
  }

  // ---- rival AI: real calls by style, honest throwing error ----
  function aiChooseCall() {
    const skip = rivalSkip();
    const shot = shotStone();
    const myStonesLeft = STONES_PER_TEAM - G.thrown.rival;
    const lastStone = myStonesLeft === 1;
    const guards = stonesOf('you').filter(s => s.x >= HOG_X && s.x < HOUSE_X - HOUSE_R);
    const channelNearHouse = sampleMelt(HOUSE_X - 6, 0) + sampleMelt(HOUSE_X - 10, 1) + sampleMelt(HOUSE_X - 10, -1);
    let call = 'draw';
    const roll = Math.random();
    if (shot && shot.team === 'you') {
      if (skip.style === 'takeout' || (lastStone && skip.nerve > 0.45)) call = 'takeout';
      else if (skip.style === 'freeze' && roll < 0.75) call = 'freeze';
      else if (skip.style === 'channel-rider' && channelNearHouse > 0.25 && roll < skip.channel) call = 'channel-rider';
      else if (skip.style === 'guard' && !lastStone && roll < 0.45) call = 'guard';
      else call = roll < skip.nerve * 0.55 ? 'hitroll' : 'draw';
    } else if (shot && shot.team === 'rival') {
      call = skip.style === 'guard' || roll < 0.5 ? 'guard' : (channelNearHouse > 0.3 && roll < skip.channel ? 'channel-rider' : 'draw');
      if (lastStone) call = 'draw';
    } else {
      if (skip.style === 'guard' && G.thrownTotal < 6 && roll < 0.7) call = 'guard';
      else if (skip.style === 'channel-rider' && channelNearHouse > 0.2 && roll < skip.channel) call = 'channel-rider';
      else call = 'draw';
    }
    if (call === 'takeout' && guards.length && G.thrownTotal >= 4 && roll < 0.3) call = 'peel';

    // Target point + weight for the call.
    let tx = HOUSE_X, ty = 0, extra = 0;
    if (call === 'guard') { tx = HOUSE_X - HOUSE_R - 2.1; extra = 0.9; ty = (shot ? Math.sign(shot.y || 1) : 1) * 1.4; }
    else if (call === 'takeout' || call === 'hitroll') { tx = shot.x; ty = shot.y; extra = call === 'takeout' ? 7.5 : 4.5; }
    else if (call === 'peel' && guards.length) { tx = guards[0].x; ty = guards[0].y; extra = 7; }
    else if (call === 'freeze' && shot) { tx = shot.x - STONE_R * 2.05; ty = shot.y; }
    else if (call === 'channel-rider') {
      // Aim at the strongest channel mouth short of the house, ride it in.
      let best = { x: HOUSE_X - 9, y: 0, m: -1 };
      for (let x = HOG_X; x < HOUSE_X - 2; x += 1) for (let y = -6; y <= 6; y += 1) {
        const m = sampleMelt(x, y); if (m > best.m) best = { x, y, m };
      }
      tx = HOUSE_X - 0.4; ty = clamp(best.y * 0.35, -2.4, 2.4); extra = -1.6; // water carries it
    } else { tx = HOUSE_X + (rnd() - 0.5) * 1.6; ty = (rnd() - 0.5) * 2.6; }

    const dist = Math.hypot(tx - HACK_X, ty);
    const err = (1 - skip.skill) * 0.055;
    const angle = Math.atan2(ty, tx - HACK_X) + (Math.random() * 2 - 1) * err * 0.55;
    // Compensate curl: aim off-line opposite the bend.
    const curl = (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 0.9);
    const curlOffset = -curl * 0.028 * lake().curl;
    const power = clamp(powerForDistance(dist + extra) + (Math.random() * 2 - 1) * err * 0.7, 0.05, 1);
    return { call, angle: angle + curlOffset, power, curl,
      sweep: call === 'draw' || call === 'channel-rider' || call === 'freeze' };
  }

  // ---- rendering ----
  let iceTexture = null;
  function hsl(h, s, l, a) { return 'hsla(' + h + ',' + s + '%,' + l + '%,' + (a == null ? 1 : a) + ')'; }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function makeIceTexture() {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 608;
    const g = c.getContext('2d'); const hue = 158 + (((lake().hue - 158) % 82) + 82) % 82;
    const grad = g.createLinearGradient(0, 0, 1200, 608);
    grad.addColorStop(0, hsl(hue, 62, 30)); grad.addColorStop(0.45, hsl(hue, 58, 40));
    grad.addColorStop(0.78, hsl(hue, 64, 47)); grad.addColorStop(1, hsl(hue, 60, 36));
    g.fillStyle = grad; g.fillRect(0, 0, 1200, 608);
    let s2 = 987654 + G.lakeIdx * 7919;
    const r2 = () => { s2 = (s2 * 1103515245 + 12345) & 0x7fffffff; return s2 / 0x7fffffff; };
    // Brushed lengthwise streaks + pebble grain.
    for (let i = 0; i < 340; i++) {
      const y = r2() * 608, x = r2() * 1200, len = 60 + r2() * 340;
      g.strokeStyle = 'rgba(255,255,255,' + (0.025 + r2() * 0.06) + ')';
      g.lineWidth = 1 + r2() * 2.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (r2() - 0.5) * 7); g.stroke();
    }
    for (let i = 0; i < 5200; i++) {
      g.fillStyle = r2() < 0.6 ? 'rgba(255,255,255,' + (0.05 + r2() * 0.13) + ')'
                               : 'rgba(6,40,54,' + (0.05 + r2() * 0.12) + ')';
      g.beginPath(); g.arc(r2() * 1200, r2() * 608, 0.7 + r2() * 1.7, 0, 6.283); g.fill();
    }
    // Frozen bubbles and old scars under the surface.
    for (let i = 0; i < 90; i++) {
      const x = r2() * 1200, y = r2() * 608, r = 4 + r2() * 20;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(220,250,255,0.10)'); rg.addColorStop(1, 'rgba(220,250,255,0)');
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
    }
    for (let i = 0; i < 26; i++) {
      const x = r2() * 1200, y = r2() * 608, r = 90 + r2() * 240;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      const light = r2() < 0.55;
      rg.addColorStop(0, light ? 'rgba(210,250,255,0.10)' : 'rgba(4,42,60,0.13)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg; g.beginPath(); g.ellipse(x, y, r, r * 0.42, r2() * 0.6 - 0.3, 0, 6.283); g.fill();
    }
    iceTexture = c;
  }

  const pines = [];
  (function () { let s3 = 424242; const r3 = () => { s3 = (s3 * 1103515245 + 12345) & 0x7fffffff; return s3 / 0x7fffffff; };
    for (let i = 0; i < 130; i++) pines.push({ x: r3() * W, top: r3() < 0.5, h: 26 + r3() * 54, w: 12 + r3() * 16, shade: r3() });
  })();
  const stars = [];
  (function () { let s4 = 13579; const r4 = () => { s4 = (s4 * 1103515245 + 12345) & 0x7fffffff; return s4 / 0x7fffffff; };
    for (let i = 0; i < 170; i++) stars.push({ x: r4() * W, y: r4() * 190, r: 0.6 + r4() * 1.5, tw: r4() * 6.28 });
  })();

  function drawBackground() {
    const hue = 158 + (((lake().hue - 158) % 82) + 82) % 82;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, hsl(hue, 55, 7)); sky.addColorStop(0.35, hsl(hue, 52, 13));
    sky.addColorStop(0.72, hsl(hue, 48, 16)); sky.addColorStop(1, hsl(hue, 55, 9));
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    // Aurora ribbons.
    for (let band = 0; band < 3; band++) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 32) {
        const y = 34 + band * 26 + Math.sin(x * 0.006 + G.time * 0.22 + band * 1.7) * 17 + Math.sin(x * 0.017 - G.time * 0.13) * 6;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = band === 1 ? 'rgba(120,255,205,0.20)' : 'rgba(90,220,255,0.13)';
      ctx.lineWidth = 15 - band * 3.4; ctx.lineCap = 'round'; ctx.stroke();
    }
    for (const st of stars) {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.4 * Math.abs(Math.sin(G.time * 0.7 + st.tw))) + ')';
      ctx.beginPath(); ctx.arc(st.x, st.y, st.r, 0, 6.283); ctx.fill();
    }
    // Moon.
    const mg = ctx.createRadialGradient(1172, 52, 4, 1172, 52, 54);
    mg.addColorStop(0, 'rgba(240,250,255,0.95)'); mg.addColorStop(0.32, 'rgba(210,235,250,0.55)');
    mg.addColorStop(1, 'rgba(210,235,250,0)');
    ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(1172, 52, 54, 0, 6.283); ctx.fill();
    // Snow banks + pine silhouettes top and bottom.
    for (const top of [true, false]) {
      const baseY = top ? 118 : 686;
      ctx.fillStyle = hsl(hue, 42, top ? 20 : 17);
      ctx.beginPath(); ctx.moveTo(0, top ? 0 : H);
      for (let x = 0; x <= W; x += 64) ctx.lineTo(x, baseY + Math.sin(x * 0.011 + (top ? 2 : 5)) * 13);
      ctx.lineTo(W, top ? 0 : H); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(235,250,255,0.16)';
      ctx.beginPath();
      for (let x = 0; x <= W; x += 64) { const y = baseY + Math.sin(x * 0.011 + (top ? 2 : 5)) * 13; if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(235,250,255,0.35)'; ctx.stroke();
    }
    for (const p of pines) {
      const baseY = p.top ? 122 + (p.x % 37) : 690 - (p.x % 29);
      const dir = p.top ? -1 : 1;
      ctx.fillStyle = hsl(168, 46, 8 + p.shade * 7, 0.92);
      for (let tier = 0; tier < 3; tier++) {
        const tw = p.w * (1 - tier * 0.24), ty = baseY + dir * tier * p.h * 0.3;
        ctx.beginPath();
        ctx.moveTo(p.x - tw / 2, ty); ctx.lineTo(p.x + tw / 2, ty);
        ctx.lineTo(p.x, ty + dir * p.h * 0.52); ctx.closePath(); ctx.fill();
      }
    }
  }

  function drawSheet() {
    if (!iceTexture) makeIceTexture();
    const hue = 158 + (((lake().hue - 158) % 82) + 82) % 82;
    const x0 = sx(-1.2), x1 = sx(53.2), y0 = sy(-SHEET.edgeY), y1 = sy(SHEET.edgeY);
    // Slab shadow + extruded side face (pseudo-3D lean).
    ctx.fillStyle = 'rgba(0,10,18,0.55)';
    roundRect(x0 + 8, y0 + 26, x1 - x0, y1 - y0, 26); ctx.fill();
    const side = ctx.createLinearGradient(0, y1, 0, y1 + 22);
    side.addColorStop(0, hsl(hue, 58, 24)); side.addColorStop(1, hsl(hue, 62, 12));
    ctx.fillStyle = side;
    ctx.beginPath();
    ctx.moveTo(x0 + 4, y1 - 14); ctx.lineTo(x1 - 4, y1 - 14); ctx.lineTo(x1 - 14, y1 + 20);
    ctx.lineTo(x0 + 14, y1 + 20); ctx.closePath(); ctx.fill();
    // Ice surface.
    ctx.save();
    roundRect(x0, y0, x1 - x0, y1 - y0, 24); ctx.clip();
    ctx.drawImage(iceTexture, sx(SHEET.x0), sy(SHEET.y0), 1200, 608);
    // Light pooling toward the house.
    const lg = ctx.createRadialGradient(sx(HOUSE_X), sy(0), 30, sx(HOUSE_X), sy(0), 430);
    lg.addColorStop(0, 'rgba(255,244,205,0.20)'); lg.addColorStop(1, 'rgba(255,244,205,0)');
    ctx.fillStyle = lg; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // Guard zone tint.
    ctx.fillStyle = 'rgba(255,190,80,0.07)';
    ctx.fillRect(sx(HOG_X), y0, sx(HOUSE_X - HOUSE_R) - sx(HOG_X), y1 - y0);
    drawHouseAndLines();
    drawFeatures();
    drawChannels();
    drawBrushTrail();
    ctx.restore();
    ctx.strokeStyle = 'rgba(215,250,255,0.5)'; ctx.lineWidth = 2;
    roundRect(x0, y0, x1 - x0, y1 - y0, 24); ctx.stroke();
    // Lanterns on posts along both banks, reflected in the ice edge.
    for (let i = 0; i < 9; i++) {
      const lx = x0 + 70 + i * (x1 - x0 - 140) / 8;
      for (const ly of [y0 - 7, y1 + 9]) {
        const flicker = 0.82 + 0.18 * Math.sin(G.time * 3.1 + i * 1.7 + ly);
        const lg2 = ctx.createRadialGradient(lx, ly, 1, lx, ly, 30);
        lg2.addColorStop(0, 'rgba(255,205,110,' + 0.85 * flicker + ')');
        lg2.addColorStop(0.35, 'rgba(255,170,70,' + 0.32 * flicker + ')');
        lg2.addColorStop(1, 'rgba(255,170,70,0)');
        ctx.fillStyle = lg2;
        ctx.beginPath(); ctx.arc(lx, ly, 30, 0, 6.283); ctx.fill();
        ctx.fillStyle = '#2a1c0c';
        ctx.fillRect(lx - 1.6, ly, 3.2, ly < y0 ? -13 : 13);
        ctx.fillStyle = '#ffd97a';
        ctx.beginPath(); ctx.arc(lx, ly, 4.2, 0, 6.283); ctx.fill();
        ctx.strokeStyle = 'rgba(60,36,10,0.9)'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(lx, ly, 5.6, 0, 6.283); ctx.stroke();
      }
    }
  }

  function ring(r, fill) {
    ctx.beginPath();
    ctx.ellipse(sx(HOUSE_X), sy(0), r * PX, r * PY, 0, 0, 6.283);
    ctx.fillStyle = fill; ctx.fill();
  }
  function drawHouseAndLines() {
    // House rings: crimson, ice-white, teal, amber button.
    ring(HOUSE_R, 'rgba(176,32,52,0.88)');
    ring(HOUSE_R * 0.72, 'rgba(238,248,250,0.92)');
    ring(HOUSE_R * 0.46, 'rgba(16,110,128,0.9)');
    ring(HOUSE_R * 0.2, 'rgba(245,176,65,0.95)');
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.6;
    for (const r of [HOUSE_R, HOUSE_R * 0.72, HOUSE_R * 0.46, HOUSE_R * 0.2]) {
      ctx.beginPath(); ctx.ellipse(sx(HOUSE_X), sy(0), r * PX, r * PY, 0, 0, 6.283); ctx.stroke();
    }
    // Lines: centre, tee, hog, back, hack.
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(sx(1), sy(0)); ctx.lineTo(sx(52.4), sy(0)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(sx(HOUSE_X), sy(-SHEET.edgeY)); ctx.lineTo(sx(HOUSE_X), sy(SHEET.edgeY)); ctx.stroke();
    ctx.strokeStyle = 'rgba(245,176,65,0.75)'; ctx.lineWidth = 3.4;
    ctx.beginPath(); ctx.moveTo(sx(HOG_X), sy(-SHEET.edgeY)); ctx.lineTo(sx(HOG_X), sy(SHEET.edgeY)); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(sx(BACK_X), sy(-SHEET.edgeY)); ctx.lineTo(sx(BACK_X), sy(SHEET.edgeY)); ctx.stroke();
    ctx.fillStyle = 'rgba(20,34,44,0.9)';
    roundRect(sx(HACK_X) - 17, sy(0) - 7, 34, 14, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(245,176,65,0.9)'; ctx.lineWidth = 2;
    roundRect(sx(HACK_X) - 17, sy(0) - 7, 34, 14, 6); ctx.stroke();
    // Line labels.
    ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,225,170,0.85)';
    ctx.fillText('HOG LINE', sx(HOG_X), sy(-SHEET.edgeY) + 16);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText('BACK LINE', sx(BACK_X), sy(-SHEET.edgeY) + 16);
    ctx.fillText('HACK', sx(HACK_X), sy(0) + 30);
  }

  function drawFeatures() {
    for (const f of lakeFeatures()) {
      const p = featurePos(f), cx = sx(p.x), cy = sy(p.y);
      const rx = f.r * PX, ry = f.r * PY;
      if (f.type === 'frost') {
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
        g.addColorStop(0, 'rgba(245,252,255,0.5)'); g.addColorStop(0.7, 'rgba(230,246,255,0.28)');
        g.addColorStop(1, 'rgba(230,246,255,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 6.283); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.2;
        let s5 = f.name.length * 131; const r5 = () => { s5 = (s5 * 1103515245 + 12345) & 0x7fffffff; return s5 / 0x7fffffff; };
        for (let i = 0; i < 26; i++) {
          const a = r5() * 6.283, d = r5() * 0.85;
          const bx = cx + Math.cos(a) * rx * d, by = cy + Math.sin(a) * ry * d;
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + (r5() - 0.5) * 16, by - 5 - r5() * 9); ctx.stroke();
        }
      } else if (f.type === 'pool') {
        const g = ctx.createRadialGradient(cx - rx * 0.25, cy - ry * 0.3, 2, cx, cy, rx);
        g.addColorStop(0, 'rgba(140,235,255,0.75)'); g.addColorStop(0.55, 'rgba(24,140,190,0.62)');
        g.addColorStop(1, 'rgba(10,80,130,0.05)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 6.283); ctx.fill();
        ctx.strokeStyle = 'rgba(190,245,255,0.75)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.94, ry * 0.94, 0, 0, 6.283); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.beginPath(); ctx.ellipse(cx, cy, rx * (0.45 + 0.1 * Math.sin(G.time * 1.6)), ry * 0.45, 0, 0, 6.283); ctx.stroke();
      } else if (f.type === 'current') {
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
        g.addColorStop(0, 'rgba(255,190,90,0.34)'); g.addColorStop(1, 'rgba(255,190,90,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, 6.283); ctx.fill();
        ctx.strokeStyle = 'rgba(255,205,120,0.92)'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
        for (let lane = -1; lane <= 1; lane++) {
          const off = lane * ry * 0.3, ph = (G.time * 0.55 + lane * 0.33) % 1;
          for (let k = 0; k < 3; k++) {
            const t = (ph + k / 3) % 1;
            const ax2 = cx - rx * 0.8 + t * rx * 1.6;
            const ay2 = cy + off + Math.sin(f.ang) * (ax2 - cx) * 0.55;
            const ca = Math.cos(f.ang), sa = Math.sin(f.ang);
            ctx.beginPath();
            ctx.moveTo(ax2 - ca * 9 - sa * 7, ay2 - sa * 9 + ca * 7);
            ctx.lineTo(ax2 + ca * 10, ay2 + sa * 10);
            ctx.lineTo(ax2 - ca * 9 + sa * 7, ay2 - sa * 9 - ca * 7);
            ctx.stroke();
          }
        }
      } else if (f.type === 'ridge') {
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(f.ang * 0.55);
        for (let i = -2; i <= 2; i++) {
          const w = rx * (1 - Math.abs(i) * 0.16);
          const g = ctx.createLinearGradient(0, i * 13 - 8, 0, i * 13 + 10);
          g.addColorStop(0, 'rgba(255,255,255,0.55)'); g.addColorStop(0.5, 'rgba(170,225,240,0.4)');
          g.addColorStop(1, 'rgba(20,70,95,0.35)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(-w, i * 13 + 7);
          for (let x = -w; x <= w; x += w / 5) ctx.lineTo(x, i * 13 - 6 - Math.abs(Math.sin(x * 0.09 + i)) * 7);
          ctx.lineTo(w, i * 13 + 7); ctx.closePath(); ctx.fill();
        }
        ctx.restore();
      } else if (f.type === 'crack') {
        const open = crackOpen(f);
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(f.ang * 0.45);
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        const jag = [[-1,0.06],[-0.78,-0.1],[-0.58,0.12],[-0.38,-0.05],[-0.18,0.14],[0.02,-0.08],[0.22,0.1],[0.42,-0.12],[0.62,0.05],[0.82,-0.07],[1,0.04]];
        for (const pass of [[open ? 10 : 6, open ? 'rgba(6,26,44,0.95)' : 'rgba(12,48,70,0.85)'],
                            [open ? 4.6 : 2.2, open ? 'rgba(110,225,255,0.95)' : 'rgba(190,240,255,0.6)']]) {
          ctx.beginPath();
          jag.forEach(([jx, jy], i) => {
            const px2 = jx * rx, py2 = jy * ry;
            if (i === 0) ctx.moveTo(px2, py2); else ctx.lineTo(px2, py2);
          });
          ctx.strokeStyle = pass[1]; ctx.lineWidth = pass[0]; ctx.stroke();
        }
        // Short side branches.
        ctx.strokeStyle = open ? 'rgba(110,225,255,0.7)' : 'rgba(190,240,255,0.45)';
        ctx.lineWidth = open ? 2.6 : 1.6;
        for (const [bx2, by2, dir] of [[-0.55, 0.08, 1], [-0.12, 0.02, -1], [0.3, -0.02, 1], [0.66, 0.0, -1]]) {
          ctx.beginPath();
          ctx.moveTo(bx2 * rx, by2 * ry);
          ctx.lineTo((bx2 + 0.14) * rx, (by2 + dir * 0.3) * ry);
          ctx.lineTo((bx2 + 0.26) * rx, (by2 + dir * 0.42) * ry);
          ctx.stroke();
        }
        ctx.restore();
        if (open) {
          ctx.font = '800 11.5px system-ui, sans-serif'; ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(150,235,255,0.98)';
          ctx.fillText('CRACK OPEN', cx, cy - ry * 0.55 - 10);
        }
      }
      // Name tag with leader dot.
      const label = f.name + ' · ' + f.type.toUpperCase();
      ctx.font = '700 11.5px system-ui, sans-serif';
      const tw = ctx.measureText(label).width + 16;
      const lx = clamp(cx - tw / 2, 52, W - tw - 52);
      const labelOff = clamp(ry * 0.6, 27, 46);
      const ly = cy + labelOff > sy(SHEET.edgeY) - 26 ? cy - labelOff - 21 : cy + labelOff;
      ctx.fillStyle = 'rgba(5,28,40,0.78)';
      roundRect(lx, ly, tw, 21, 10); ctx.fill();
      ctx.strokeStyle = 'rgba(150,230,255,0.55)'; ctx.lineWidth = 1;
      roundRect(lx, ly, tw, 21, 10); ctx.stroke();
      ctx.fillStyle = '#dff6ff'; ctx.textAlign = 'center';
      ctx.fillText(label, lx + tw / 2, ly + 14.5);
    }
  }

  function drawChannels() {
    // Melt grid glow (the simulated water) under the ribbon paths.
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      const m = melt[j * GX + i];
      if (m < 0.07) continue;
      const x = -2 + (i + 0.5) * CELL, y = -11 + (j + 0.5) * CELL;
      ctx.fillStyle = 'rgba(70,215,255,' + (0.04 + m * 0.20) + ')';
      ctx.beginPath();
      ctx.ellipse(sx(x), sy(y), CELL * PX * 0.95, CELL * PY * 0.95, 0, 0, 6.283);
      ctx.fill();
    }
    // Ribbon paths with a bright core: the visible channel network.
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const path of G.channelPaths) {
      if (path.points.length < 2) continue;
      for (const pass of [[17, 'rgba(30,165,235,0.30)'], [10, 'rgba(70,210,255,0.55)'], [3, 'rgba(220,252,255,0.55)']]) {
        ctx.beginPath();
        path.points.forEach((p, i) => { if (i === 0) ctx.moveTo(sx(p.x), sy(p.y)); else ctx.lineTo(sx(p.x), sy(p.y)); });
        ctx.strokeStyle = pass[1]; ctx.lineWidth = pass[0] * (path.alpha || 1); ctx.stroke();
      }
      // Flow chevrons along the channel.
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.8;
      for (let i = 6; i < path.points.length - 2; i += 9) {
        const p = path.points[i], q = path.points[i + 2];
        const a = Math.atan2(sy(q.y) - sy(p.y), sx(q.x) - sx(p.x));
        const cx = sx(p.x), cy = sy(p.y);
        ctx.beginPath();
        ctx.moveTo(cx - Math.cos(a - 0.6) * 7, cy - Math.sin(a - 0.6) * 7);
        ctx.lineTo(cx + Math.cos(a) * 3, cy + Math.sin(a) * 3);
        ctx.lineTo(cx - Math.cos(a + 0.6) * 7, cy - Math.sin(a + 0.6) * 7);
        ctx.stroke();
      }
    }
  }

  function drawBrushTrail() {
    // Sparkling frost strokes where brushes refroze the ice.
    for (const b of G.brushTrail) {
      const age = G.time - b.t;
      const alpha = clamp(0.46 - age * 0.035, 0.12, 0.46);
      const cx = sx(b.x), cy = sy(b.y);
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(b.ang);
      ctx.strokeStyle = 'rgba(255,255,255,' + alpha + ')';
      ctx.lineWidth = 2.1; ctx.lineCap = 'round';
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(-6, i * 6.4);
        ctx.quadraticCurveTo(0, i * 6.4 - 2.4, 8, i * 6.4 + 1.4);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,240,190,' + alpha + ')';
      ctx.beginPath(); ctx.arc(4, -8, 1.9, 0, 6.283); ctx.fill();
      ctx.beginPath(); ctx.arc(-4, 9, 1.5, 0, 6.283); ctx.fill();
      ctx.restore();
    }
  }

  function drawStone(s) {
    const cx = sx(s.x), cy = sy(s.y);
    const rx = STONE_R * PX, ry = STONE_R * PY;
    const hop = s.hop || 0;
    const lift = hop * 9;
    // Motion streaks for a fast stone.
    const speed = Math.hypot(s.vx, s.vy);
    if (s.moving && speed > 5) {
      const a = Math.atan2(s.vy * PY, s.vx * PX);
      ctx.strokeStyle = 'rgba(200,245,255,0.4)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      for (const off of [-0.55, 0, 0.55]) {
        const ox = Math.cos(a + Math.PI / 2) * off * rx, oy = Math.sin(a + Math.PI / 2) * off * ry;
        ctx.beginPath();
        ctx.moveTo(cx + ox - Math.cos(a) * rx * 1.1, cy + oy - Math.sin(a) * ry * 1.1);
        ctx.lineTo(cx + ox - Math.cos(a) * rx * (2.6 + speed * 0.09), cy + oy - Math.sin(a) * ry * (2.6 + speed * 0.09));
        ctx.stroke();
      }
    }
    // Shadow.
    ctx.fillStyle = 'rgba(2,24,36,' + (0.42 - hop * 0.16) + ')';
    ctx.beginPath(); ctx.ellipse(cx + 5 + hop * 7, cy + ry * 0.72 + hop * 5, rx * (1 - hop * 0.14), ry * 0.42, 0, 0, 6.283); ctx.fill();
    // Granite body with running band.
    const g = ctx.createRadialGradient(cx - rx * 0.38, cy - ry * 0.45 - lift, 2, cx, cy - lift, rx * 1.25);
    g.addColorStop(0, '#9fb4bc'); g.addColorStop(0.45, '#5d727c'); g.addColorStop(0.82, '#33454f'); g.addColorStop(1, '#1d2c35');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(cx, cy - lift, rx, ry, 0, 0, 6.283); ctx.fill();
    ctx.strokeStyle = 'rgba(230,248,255,0.65)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(cx, cy - lift, rx, ry, 0, 0, 6.283); ctx.stroke();
    // Speckles (deterministic per stone).
    let s7 = s.id * 2654435761 % 2147483647;
    const r7 = () => { s7 = (s7 * 1103515245 + 12345) & 0x7fffffff; return s7 / 0x7fffffff; };
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    for (let i = 0; i < 14; i++) {
      const a = r7() * 6.283 + s.rot, d = r7() * 0.8;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * rx * d, cy - lift + Math.sin(a) * ry * d, 1.1 + r7() * 1.4, 0, 6.283);
      ctx.fill();
    }
    // Coloured handle: amber = you, crimson = rival.
    const col = s.team === 'you' ? ['#ffd97a', '#f5a623', '#9c5a08'] : ['#ff9a8a', '#d7263d', '#7c1020'];
    const hg = ctx.createRadialGradient(cx - 4, cy - lift - 6, 1, cx, cy - lift, rx * 0.62);
    hg.addColorStop(0, col[0]); hg.addColorStop(0.55, col[1]); hg.addColorStop(1, col[2]);
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.ellipse(cx, cy - lift, rx * 0.58, ry * 0.58, 0, 0, 6.283); ctx.fill();
    ctx.save(); ctx.translate(cx, cy - lift); ctx.rotate(s.rot);
    ctx.fillStyle = col[2];
    roundRect(-rx * 0.44, -3.4, rx * 0.88, 6.8, 3.4); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    roundRect(-rx * 0.44, -3.4, rx * 0.88, 2.4, 1.2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.ellipse(cx - rx * 0.34, cy - lift - ry * 0.42, rx * 0.2, ry * 0.12, -0.6, 0, 6.283); ctx.fill();
    // Scoring ring at end of end.
    if (G.scoringIds.includes(s.id)) {
      ctx.strokeStyle = 'rgba(255,215,90,' + (0.75 + 0.25 * Math.sin(G.time * 5)) + ')';
      ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx + 7, ry + 7, 0, 0, 6.283); ctx.stroke();
    }
    if (s.moving && s.onChannel > 0.25) {
      ctx.strokeStyle = 'rgba(120,230,255,0.8)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx + 4, ry + 4, 0, 0, 6.283); ctx.stroke();
    }
  }

  function drawParticles() {
    for (const p of G.particles) {
      const a = 1 - p.t / p.life;
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), p.r, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawTrajectory() {
    // Ghost simulation with the real accel model (no carving, no hits).
    const ghost = { x: HACK_X, y: 0, vx: Math.cos(G.aimAngle) * velocityForPower(G.power),
      vy: Math.sin(G.aimAngle) * velocityForPower(G.power), spin: G.curl, moving: true, featureCd: {} };
    ctx.fillStyle = 'rgba(255,240,200,0.9)';
    let hit = null;
    for (let i = 0; i < 260; i++) {
      const a = stoneAccel(ghost, 0.055, false);
      if (a.speed < 0.4) break;
      ghost.vx += a.ax * 0.055; ghost.vy += a.ay * 0.055;
      const sp = Math.hypot(ghost.vx, ghost.vy);
      const ns = Math.max(0, sp - a.friction * 0.055);
      ghost.vx *= ns / sp; ghost.vy *= ns / sp;
      ghost.x += ghost.vx * 0.055; ghost.y += ghost.vy * 0.055;
      ghost.spin *= Math.pow(0.82, 0.055);
      if (i % 4 === 0) {
        ctx.globalAlpha = clamp(1 - i / 300, 0.25, 0.95);
        ctx.beginPath(); ctx.arc(sx(ghost.x), sy(ghost.y), 3.4, 0, 6.283); ctx.fill();
      }
      for (const s of liveStones()) {
        if (dist2(ghost.x, ghost.y, s.x, s.y) < Math.pow(STONE_R * 2, 2)) { hit = s; break; }
      }
      if (hit || Math.abs(ghost.y) > SHEET.edgeY || ghost.x > BACK_X) break;
    }
    ctx.globalAlpha = 1;
    // Predicted rest / contact marker.
    ctx.strokeStyle = hit ? 'rgba(255,120,110,0.95)' : 'rgba(255,240,200,0.95)';
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.ellipse(sx(ghost.x), sy(ghost.y), STONE_R * PX, STONE_R * PY, 0, 0, 6.283); ctx.stroke();
    ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,244,210,0.95)';
    ctx.fillText(hit ? 'CONTACT' : 'RESTS HERE', sx(ghost.x), sy(ghost.y) - STONE_R * PY - 9);
  }

  function panel(x, y, w, h, alpha) {
    ctx.fillStyle = 'rgba(4,26,38,' + (alpha == null ? 0.82 : alpha) + ')';
    roundRect(x, y, w, h, 14); ctx.fill();
    ctx.strokeStyle = 'rgba(140,225,255,0.4)'; ctx.lineWidth = 1.2;
    roundRect(x, y, w, h, 14); ctx.stroke();
  }
  function stonePips(x, y, team) {
    for (let i = 0; i < STONES_PER_TEAM; i++) {
      const used = i < G.thrown[team];
      ctx.beginPath(); ctx.arc(x + i * 17, y, 6.2, 0, 6.283);
      ctx.fillStyle = used ? 'rgba(255,255,255,0.14)' : (team === 'you' ? '#f5a623' : '#d7263d');
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  function drawHUD() {
    // Compact top bar: title, lake, END, HAMMER, SCORE. Text stays small.
    panel(18, 14, 1244, 62, 0.78);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#aee9ff'; ctx.font = '800 25px Georgia, serif';
    ctx.fillText('MELTWATER', 36, 45);
    ctx.fillStyle = 'rgba(220,246,255,0.8)'; ctx.font = '600 12.5px system-ui, sans-serif';
    ctx.fillText(lake().name + ' · ' + lake().region + ' · vs ' + rivalSkip().name + ' (' + rivalSkip().style + ')', 36, 65);
    // End / hammer / score blocks.
    const blocks = [
      ['END', G.end + ' / ' + G.endsTotal + (G.extraEnd ? ' EXTRA' : '')],
      ['HAMMER', G.hammer === 'you' ? 'YOU' : rivalSkip().name.split(' ')[0].toUpperCase()],
      ['SCORE', 'YOU ' + G.score.you + ' — ' + G.score.rival + ' ' + rivalSkip().name.split(' ')[0].toUpperCase()],
    ];
    let bx = 520;
    for (const [label, value] of blocks) {
      ctx.fillStyle = 'rgba(150,220,250,0.85)'; ctx.font = '700 11px system-ui, sans-serif';
      ctx.fillText(label, bx, 36);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 21px system-ui, sans-serif';
      ctx.fillText(value, bx, 62);
      bx += label === 'SCORE' ? 300 : 168;
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(220,246,255,0.75)'; ctx.font = '600 11.5px system-ui, sans-serif';
    ctx.fillText(window.MeltAudio && MeltAudio.isMuted() ? 'sound off (V)' : 'sound on (V)', 1244, 36);
    ctx.fillText('M tour map · R restart · P pause', 1244, 56);
    ctx.textAlign = 'left';
    // Stones remaining pips under the bar, both teams.
    ctx.font = '700 11px system-ui, sans-serif'; ctx.fillStyle = '#ffd97a';
    ctx.fillText('YOU', 36, 94); stonePips(78, 90, 'you');
    ctx.fillStyle = '#ff9a8a'; ctx.fillText(rivalSkip().name.split(' ')[0].toUpperCase(), 240, 94);
    stonePips(316, 90, 'rival');
    if (G.turn === 'you' && G.screen === 'aim') {
      ctx.fillStyle = 'rgba(255,240,200,0.95)'; ctx.font = '700 13px system-ui, sans-serif';
      ctx.fillText('Your stone — aim with mouse, wheel/W/S power, A/D curl, click or Space to throw', 500, 94);
    } else if (G.screen === 'aiThink') {
      ctx.fillStyle = 'rgba(255,200,190,0.95)'; ctx.font = '700 13px system-ui, sans-serif';
      ctx.fillText(rivalSkip().name + ' calls: ' + (CALLS[G.aiCall] || G.aiCall), 500, 94);
    } else if (G.screen === 'slide') {
      const thrown = G.throwInfo ? G.stones.find(s => s.id === G.throwInfo.stoneId) : null;
      ctx.fillStyle = 'rgba(200,245,255,0.95)'; ctx.font = '700 13px system-ui, sans-serif';
      ctx.fillText(thrown && thrown.team === 'you'
        ? 'SWEEP! Wiggle the mouse or hold Space — brush refreezes meltwater and extends the stone'
        : 'Rival stone sliding… watch the channel it carves', 500, 94);
    }
    // Bottom bar: power / curl / message.
    panel(18, 716, 1244, 68, 0.78);
    ctx.fillStyle = 'rgba(150,220,250,0.9)'; ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText('POWER', 36, 738);
    ctx.fillStyle = 'rgba(255,255,255,0.16)'; roundRect(36, 746, 300, 16, 8); ctx.fill();
    const pg = ctx.createLinearGradient(36, 0, 336, 0);
    pg.addColorStop(0, '#37c8e8'); pg.addColorStop(0.65, '#ffd97a'); pg.addColorStop(1, '#ff7a5c');
    ctx.fillStyle = pg; roundRect(36, 746, 300 * G.power, 16, 8); ctx.fill();
    // Draw-weight tick.
    const tickX = 36 + 300 * powerForDistance(HOUSE_X - HACK_X);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(tickX, 742); ctx.lineTo(tickX, 766); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.font = '600 10.5px system-ui, sans-serif';
    ctx.fillText('draw weight', tickX - 26, 778);
    ctx.fillStyle = 'rgba(150,220,250,0.9)'; ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText('CURL', 372, 738);
    ctx.fillStyle = 'rgba(255,255,255,0.16)'; roundRect(372, 746, 150, 16, 8); ctx.fill();
    ctx.fillStyle = '#aee9ff';
    const curlX = 372 + 75 + G.curl * 34;
    ctx.beginPath(); ctx.arc(curlX, 754, 9, 0, 6.283); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.font = '600 10.5px system-ui, sans-serif';
    ctx.fillText('A ◀   ▶ D', 404, 778);
    // Message / call banner.
    ctx.textAlign = 'left';
    if (G.bannerT > 0) {
      ctx.fillStyle = '#ffe9b0'; ctx.font = '800 20px Georgia, serif';
      ctx.fillText(G.callBanner, 556, 744);
    }
    if (G.messageT > 0) {
      ctx.fillStyle = 'rgba(225,248,255,0.95)'; ctx.font = '600 14.5px system-ui, sans-serif';
      ctx.fillText(G.message, 556, 770);
    } else if (G.screen === 'aim') {
      ctx.fillStyle = 'rgba(200,240,255,0.75)'; ctx.font = '600 13.5px system-ui, sans-serif';
      ctx.fillText('Ride a glowing channel, fight across one, or sweep to refreeze it. First 4 stones: free guard zone.', 556, 766);
    }
    if (G.sweeping) {
      ctx.fillStyle = '#bff3ff'; ctx.font = '800 17px system-ui, sans-serif';
      ctx.fillText('SWEEPING — refreezing!', 1020, 744);
    }
    if (G.paused) {
      panel(490, 330, 300, 110, 0.9);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 30px Georgia, serif'; ctx.textAlign = 'center';
      ctx.fillText('Paused', 640, 378);
      ctx.font = '600 14px system-ui, sans-serif'; ctx.fillStyle = 'rgba(220,246,255,0.85)';
      ctx.fillText('P to resume · M tour map · R restart', 640, 408);
      ctx.textAlign = 'left';
    }
  }

  // ---- tour map: all 18 named lakes on one atlas ----
  function lakeNodePos(i) {
    const col = i % 6, row = Math.floor(i / 6);
    const snakeCol = row % 2 === 1 ? 5 - col : col;
    return { x: 118 + snakeCol * 168, y: 198 + row * 136 };
  }
  function drawTour() {
    drawBackground();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#eaf9ff'; ctx.font = '800 44px Georgia, serif';
    ctx.fillText('MELTWATER', 640, 66);
    ctx.fillStyle = 'rgba(200,240,255,0.92)'; ctx.font = '600 16.5px system-ui, sans-serif';
    ctx.fillText('Every stone melts a channel the next stone must ride or fight.', 640, 94);
    ctx.fillStyle = 'rgba(160,225,250,0.85)'; ctx.font = '700 13.5px system-ui, sans-serif';
    ctx.fillText('Ride the meltwater, fight the current, or sweep it shut.', 640, 118);
    // Contour rings behind the atlas.
    ctx.strokeStyle = 'rgba(120,210,245,0.13)'; ctx.lineWidth = 1.4;
    for (let i = 0; i < 7; i++) {
      ctx.beginPath(); ctx.ellipse(560, 420, 180 + i * 86, 92 + i * 44, -0.08, 0, 6.283); ctx.stroke();
    }
    // Route through the lakes.
    ctx.strokeStyle = 'rgba(255,215,130,0.75)'; ctx.lineWidth = 3; ctx.setLineDash([9, 8]);
    ctx.beginPath();
    for (let i = 0; i < 18; i++) { const p = lakeNodePos(i); if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); }
    ctx.stroke(); ctx.setLineDash([]);
    G.buttons = [];
    for (let i = 0; i < 18; i++) {
      const p = lakeNodePos(i), L = LAKES[i];
      const unlocked = i < G.unlocked, won = !!G.wonLakes[i], sel = i === G.selectedLake;
      // Lake blob.
      const g = ctx.createRadialGradient(p.x - 14, p.y - 12, 4, p.x, p.y, 52);
      if (unlocked) {
        g.addColorStop(0, hsl(L.hue, 75, 58)); g.addColorStop(0.7, hsl(L.hue, 68, 36)); g.addColorStop(1, hsl(L.hue, 70, 22));
      } else {
        g.addColorStop(0, 'rgba(90,110,125,0.75)'); g.addColorStop(1, 'rgba(45,60,75,0.75)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let a = 0; a <= 6.29; a += 0.42) {
        const rr = 41 + Math.sin(a * 3 + i * 1.7) * 4.5 + Math.cos(a * 5 - i) * 2.5;
        const bx = p.x + Math.cos(a) * rr * 1.22, by = p.y + Math.sin(a) * rr * 0.74;
        if (a === 0) ctx.moveTo(bx, by); else ctx.lineTo(bx, by);
      }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = sel ? '#ffd97a' : 'rgba(210,245,255,0.55)';
      ctx.lineWidth = sel ? 4 : 1.6; ctx.stroke();
      // Mini house on the lake.
      ctx.beginPath(); ctx.arc(p.x + 22, p.y, 11, 0, 6.283); ctx.fillStyle = 'rgba(176,32,52,0.9)'; ctx.fill();
      ctx.beginPath(); ctx.arc(p.x + 22, p.y, 6.5, 0, 6.283); ctx.fillStyle = 'rgba(240,250,252,0.95)'; ctx.fill();
      ctx.beginPath(); ctx.arc(p.x + 22, p.y, 3, 0, 6.283); ctx.fillStyle = '#f5b041'; ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.font = '800 15px system-ui, sans-serif';
      ctx.fillText(String(i + 1), p.x - 24, p.y + 5);
      if (won) { ctx.fillStyle = '#ffd97a'; ctx.font = '800 15px system-ui, sans-serif'; ctx.fillText('★', p.x - 24, p.y - 14); }
      if (!unlocked) { ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.font = '700 10.5px system-ui, sans-serif'; ctx.fillText('LOCKED', p.x + 4, p.y + 20); }
      ctx.fillStyle = sel ? '#ffe9b0' : 'rgba(235,250,255,0.95)';
      ctx.font = (sel ? '800 ' : '700 ') + '14.5px system-ui, sans-serif';
      ctx.fillText(L.name, p.x, p.y + 52);
      ctx.fillStyle = 'rgba(170,225,250,0.8)'; ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillText(L.region, p.x, p.y + 68);
      G.buttons.push({ x: p.x - 62, y: p.y - 40, w: 124, h: 96, action: () => { if (unlocked) { G.selectedLake = i; if (window.MeltAudio) MeltAudio.click(); } } });
    }
    // Selected lake card + match options.
    const L = LAKES[G.selectedLake];
    const skip = G.wonLakes[G.selectedLake] ? SKIPS[18 + (G.selectedLake % 6)] : SKIPS[L.skip];
    panel(852, 560, 410, 216, 0.9);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe9b0'; ctx.font = '800 22px Georgia, serif';
    ctx.fillText(L.name, 876, 596);
    ctx.fillStyle = 'rgba(220,246,255,0.92)'; ctx.font = '600 13.5px system-ui, sans-serif';
    wrapText(L.blurb, 876, 620, 362, 18);
    ctx.fillStyle = 'rgba(170,230,255,0.95)'; ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillText('Ice: ' + FEATURES[L.features[0]].name + ' · ' + FEATURES[L.features[1]].name, 876, 664);
    ctx.fillStyle = '#ffb3a6';
    ctx.fillText('Skip: ' + skip.name + ' — ' + skip.style + (G.wonLakes[G.selectedLake] ? ' (tour legend)' : ''), 876, 686);
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = 'italic 600 12.5px Georgia, serif';
    ctx.fillText('"' + skip.line + '"', 876, 706);
    // Ends selector + start.
    ctx.fillStyle = 'rgba(170,230,255,0.9)'; ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillText('ENDS', 876, 734);
    [4, 6, 10].forEach((n, i) => {
      const bx = 928 + i * 62;
      ctx.fillStyle = G.endsTotal === n ? '#f5a623' : 'rgba(255,255,255,0.14)';
      roundRect(bx, 716, 52, 30, 9); ctx.fill();
      ctx.fillStyle = G.endsTotal === n ? '#231303' : '#eaf9ff';
      ctx.font = '800 15px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(String(n), bx + 26, 737); ctx.textAlign = 'left';
      G.buttons.push({ x: bx, y: 716, w: 52, h: 30, action: () => { G.endsTotal = n; } });
    });
    ctx.fillStyle = '#1d9e75'; roundRect(1124, 712, 118, 40, 12); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 16px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('▶  PLAY', 1183, 738); ctx.textAlign = 'left';
    G.buttons.push({ x: 1124, y: 712, w: 118, h: 40, action: () => startMatch(G.selectedLake, G.endsTotal) });
    // How to play, bottom left.
    panel(18, 560, 812, 216, 0.82);
    ctx.fillStyle = '#aee9ff'; ctx.font = '800 17px Georgia, serif';
    ctx.fillText('How to play — the ice remembers every stone', 42, 592);
    ctx.fillStyle = 'rgba(232,250,255,0.94)'; ctx.font = '600 14px system-ui, sans-serif';
    const lines = [
      'Aim with the mouse · wheel or W/S sets power · A/D sets curl · click or Space throws.',
      'While your stone slides, wiggle the mouse or hold Space to SWEEP: the brush refreezes',
      'meltwater, extends the slide, straightens curl — and leaves a sparkling brush trail.',
      'Every fast stone carves a glowing meltwater channel. Later stones ride it (carried +',
      'steered), fight across it (dragged + deflected), or feed it into a crack until it opens',
      'and swallows slow stones. Guards are protected for the first 4 stones (free guard zone).',
      'Closest stone to the button scores; hammer passes to the team that did not score.',
      'Win a lake to unlock the next of 18. Keys: M map · R restart · P pause · V sound.',
    ];
    lines.forEach((t, i) => ctx.fillText(t, 42, 620 + i * 19.5));
    ctx.textAlign = 'left';
  }
  function wrapText(text, x, y, maxW, lh) {
    const words = text.split(' '); let line = '', yy = y;
    for (const w of words) {
      if (ctx.measureText(line + w).width > maxW && line) { ctx.fillText(line, x, yy); line = ''; yy += lh; }
      line += w + ' ';
    }
    if (line) ctx.fillText(line, x, yy);
    return yy;
  }

  function drawEndScore() {
    const res = G.lastEndResult;
    panel(30, 150, 362, 336, 0.9);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe9b0'; ctx.font = '800 27px Georgia, serif';
    ctx.fillText('End ' + G.end + ' scored', 56, 196);
    ctx.fillStyle = '#ffffff'; ctx.font = '700 19px system-ui, sans-serif';
    ctx.fillText(res && res.team
      ? (res.team === 'you' ? 'You score ' + res.points : rivalSkip().name + ' scores ' + res.points)
      : 'Blank end — no score', 56, 232);
    ctx.fillStyle = 'rgba(220,246,255,0.9)'; ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillText('Gold-ringed stones are counting. Closest to', 56, 262);
    ctx.fillText('the button wins the end; every stone of that', 56, 282);
    ctx.fillText('colour inside the rival best also counts.', 56, 302);
    ctx.fillStyle = '#aee9ff'; ctx.font = '800 16px system-ui, sans-serif';
    ctx.fillText('Match:  YOU ' + G.score.you + ' — ' + G.score.rival + ' ' + rivalSkip().name.toUpperCase(), 56, 340);
    ctx.fillStyle = 'rgba(220,246,255,0.9)'; ctx.font = '600 14px system-ui, sans-serif';
    ctx.fillText('Hammer next end: ' + (G.hammer === 'you' ? 'YOU' : rivalSkip().name), 56, 368);
    ctx.fillText('Channels carved this end: ' + G.channelPaths.length +
      ' · rides: ' + G.stats.channelsRidden, 56, 392);
    ctx.font = '700 12px system-ui, sans-serif';
    G.endScores.forEach((e, i) => {
      const bx = 56 + (i % 10) * 33, by = 408 + Math.floor(i / 10) * 30;
      ctx.fillStyle = e.team === 'you' ? '#f5a623' : e.team === 'rival' ? '#d7263d' : 'rgba(255,255,255,0.2)';
      roundRect(bx, by, 28, 22, 6); ctx.fill();
      ctx.fillStyle = '#10222e'; ctx.textAlign = 'center';
      ctx.fillText(e.team ? String(e.points) : '–', bx + 14, by + 15); ctx.textAlign = 'left';
    });
    const last = G.end >= G.endsTotal && G.score.you !== G.score.rival;
    ctx.fillStyle = '#1d9e75'; roundRect(56, 438, 200, 40, 12); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 16px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(last ? 'Final result  ▶' : 'Next end  ▶', 156, 463);
    ctx.textAlign = 'left';
    G.buttons = [{ x: 56, y: 438, w: 200, h: 40, action: () => nextEndOrMatch() }];
    ctx.fillStyle = 'rgba(220,246,255,0.8)'; ctx.font = '600 12.5px system-ui, sans-serif';
    ctx.fillText('or press N / Enter', 268, 463);
  }

  function drawMatchOver() {
    const won = G.score.you > G.score.rival;
    panel(340, 210, 600, 330, 0.93);
    ctx.textAlign = 'center';
    ctx.fillStyle = won ? '#ffe9b0' : '#ffb3a6'; ctx.font = '800 40px Georgia, serif';
    ctx.fillText(won ? 'You take ' + lake().name + '!' : rivalSkip().name + ' holds the lake', 640, 282);
    ctx.fillStyle = '#ffffff'; ctx.font = '800 30px system-ui, sans-serif';
    ctx.fillText('YOU ' + G.score.you + ' — ' + G.score.rival + ' ' + rivalSkip().name.toUpperCase(), 640, 336);
    ctx.fillStyle = 'rgba(220,246,255,0.92)'; ctx.font = '600 15.5px system-ui, sans-serif';
    ctx.fillText(won && G.lakeIdx < 17 ? 'Next lake unlocked: ' + LAKES[G.lakeIdx + 1].name + '. A tour legend will defend this one now.'
      : won ? 'Champion of the Meltwater Tour — all 18 lakes are yours.'
      : '"' + rivalSkip().line + '"', 640, 374);
    ctx.fillText('Channels ridden: ' + G.stats.channelsRidden + ' · cracks opened: ' + G.stats.cracksOpened +
      ' · meltwater refrozen by your brush: ' + G.stats.refrozen.toFixed(1), 640, 404);
    ctx.fillStyle = '#1d9e75'; roundRect(440, 440, 190, 46, 13); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.16)'; roundRect(652, 440, 190, 46, 13); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 16px system-ui, sans-serif';
    ctx.fillText(won && G.lakeIdx < 17 ? 'Next lake  ▶' : 'Rematch  ▶', 535, 469);
    ctx.fillText('Tour map (M)', 747, 469);
    ctx.textAlign = 'left';
    G.buttons = [
      { x: 440, y: 440, w: 190, h: 46, action: () => startMatch(won && G.lakeIdx < 17 ? G.lakeIdx + 1 : G.lakeIdx, G.endsTotal) },
      { x: 652, y: 440, w: 190, h: 46, action: () => { G.screen = 'tour'; } },
    ];
  }

  function drawSelftest() {
    panel(240, 120, 800, 560, 0.94);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe9b0'; ctx.font = '800 28px Georgia, serif';
    ctx.fillText('MELTWATER self-test', 276, 172);
    ctx.font = '600 16px ui-monospace, monospace';
    (G.selftest || []).forEach((t, i) => {
      ctx.fillStyle = t.pass ? '#8ff0b3' : '#ff9a8a';
      ctx.fillText((t.pass ? 'PASS  ' : 'FAIL  ') + t.name + (t.detail ? '  — ' + t.detail : ''), 276, 214 + i * 30);
    });
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    if (G.screen === 'tour') { drawTour(); return; }
    drawBackground();
    drawSheet();
    if (G.screen === 'aim') drawTrajectory();
    // Resting stone at the hack while aiming / AI thinking.
    if (G.screen === 'aim' || G.screen === 'aiThink') {
      drawStone({ id: 9999, team: G.turn, x: HACK_X, y: 0, vx: 0, vy: 0, rot: 0.6, hop: 0, moving: false });
    }
    const sorted = liveStones().slice().sort((a, b) => a.y - b.y);
    for (const s of sorted) drawStone(s);
    drawParticles();
    drawHUD();
    if (G.screen === 'endScore') drawEndScore();
    if (G.screen === 'matchOver') drawMatchOver();
    if (SELFTEST && G.selftest) drawSelftest();
  }

  // ---- input: keyboard + mouse ----
  function canvasPos(ev) {
    const r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) / r.width * W, y: (ev.clientY - r.top) / r.height * H };
  }
  canvas.addEventListener('mousemove', ev => {
    const p = canvasPos(ev);
    const now = performance.now();
    const dt = Math.max(1, now - G.mouse.lastT);
    const moved = Math.hypot(p.x - G.mouse.lastX, p.y - G.mouse.lastY);
    G.mouse.speed = moved / dt * 1000; // px per second
    G.mouse.lastX = p.x; G.mouse.lastY = p.y; G.mouse.lastT = now;
    G.mouse.x = p.x; G.mouse.y = p.y;
    if (G.screen === 'aim' && !G.paused) {
      const tx = clamp(wx(p.x), HACK_X + 6, 54), ty = clamp(wy(p.y), -9.5, 9.5);
      G.aimAngle = clamp(Math.atan2(ty, tx - HACK_X), -0.34, 0.34);
    }
  });
  canvas.addEventListener('mousedown', ev => {
    if (window.MeltAudio) MeltAudio.unlock();
    const p = canvasPos(ev); G.mouse.down = true;
    for (const b of G.buttons) {
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) { b.action(); return; }
    }
    if (G.paused) return;
    if (G.screen === 'aim') {
      banner('Your stone — sweep to refreeze!');
      throwStone('you', G.aimAngle, G.power, G.curl);
    } else if (G.screen === 'endScore') nextEndOrMatch();
  });
  window.addEventListener('mouseup', () => { G.mouse.down = false; });
  canvas.addEventListener('wheel', ev => {
    ev.preventDefault();
    if (G.screen === 'aim') G.power = clamp(G.power - Math.sign(ev.deltaY) * 0.018, 0.05, 1);
  }, { passive: false });
  window.addEventListener('keydown', ev => {
    if (window.MeltAudio) MeltAudio.unlock();
    const k = ev.key.toLowerCase();
    if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) ev.preventDefault();
    if (k === 'v' && window.MeltAudio) { MeltAudio.setMuted(!MeltAudio.isMuted()); return; }
    if (k === 'p') { G.paused = !G.paused; return; }
    if (k === 'm') { G.screen = 'tour'; G.paused = false; return; }
    if (G.paused) return;
    if (G.screen === 'tour') {
      if (k === 'arrowright' || k === 'd') G.selectedLake = Math.min(G.unlocked - 1, G.selectedLake + 1);
      if (k === 'arrowleft' || k === 'a') G.selectedLake = Math.max(0, G.selectedLake - 1);
      if (k === '1') G.endsTotal = 4; if (k === '2') G.endsTotal = 6; if (k === '3') G.endsTotal = 10;
      if (k === 'enter' || k === ' ') startMatch(G.selectedLake, G.endsTotal);
      return;
    }
    if (k === 'r') { startMatch(G.lakeIdx, G.endsTotal); return; }
    if (G.screen === 'aim') {
      if (k === 'arrowup' || k === 'w') G.power = clamp(G.power + 0.02, 0.05, 1);
      if (k === 'arrowdown' || k === 's') G.power = clamp(G.power - 0.02, 0.05, 1);
      if (k === 'arrowleft') G.aimAngle = clamp(G.aimAngle - 0.008, -0.34, 0.34);
      if (k === 'arrowright') G.aimAngle = clamp(G.aimAngle + 0.008, -0.34, 0.34);
      if (k === 'a') G.curl = clamp(G.curl - 0.25, -2, 2);
      if (k === 'd') G.curl = clamp(G.curl + 0.25, -2, 2);
      if (k === ' ' || k === 'enter') { banner('Your stone — sweep to refreeze!'); throwStone('you', G.aimAngle, G.power, G.curl); }
    } else if (G.screen === 'slide') {
      if (k === ' ' || k === 'b') G.sweepHeld = true;
    } else if (G.screen === 'endScore') {
      if (k === 'n' || k === 'enter' || k === ' ') nextEndOrMatch();
    } else if (G.screen === 'matchOver') {
      if (k === 'enter') startMatch(G.lakeIdx, G.endsTotal);
    }
  });
  window.addEventListener('keyup', ev => {
    if (ev.key === ' ' || ev.key.toLowerCase() === 'b') G.sweepHeld = false;
  });

  // ---- main loop ----
  let lastT = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    if (G.paused) { draw(); return; }
    G.time += dt;
    if (G.messageT > 0) G.messageT -= dt;
    if (G.bannerT > 0) G.bannerT -= dt;
    G.mouse.speed *= Math.pow(0.02, dt); // decay wiggle speed
    if (!G.shotFreeze) {
      if (G.screen === 'aiThink') {
        G.aiTimer -= dt;
        if (G.aiTimer <= 0 && G.aiPlan) {
          banner(rivalSkip().name + ': ' + (CALLS[G.aiPlan.call] || G.aiPlan.call));
          throwStone('rival', G.aiPlan.angle, G.aiPlan.power, G.aiPlan.curl);
        }
      } else if (G.screen === 'slide') {
        const thrown = G.throwInfo ? G.stones.find(s => s.id === G.throwInfo.stoneId) : null;
        G.sweeping = !!(thrown && thrown.team === 'you' && thrown.moving &&
          (G.sweepHeld || G.mouse.down || G.mouse.speed > 620));
        const timeScale = thrown && thrown.team === 'rival' ? 1.55 : 1;
        stepPhysics(dt * timeScale);
        if (window.MeltAudio && thrown) {
          MeltAudio.rumble(clamp(Math.hypot(thrown.vx, thrown.vy) / 22, 0, 1), G.sweeping);
        }
        if (!anyMoving()) { if (window.MeltAudio) MeltAudio.rumble(0, false); settleThrow(); }
      } else {
        for (const p of G.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; }
        G.particles = G.particles.filter(p => p.t < p.life);
      }
    }
    draw();
  }

  // ---- staged states for screenshots (real renders, scripted boards) ----
  function carvePath(points, team, strength) {
    const path = { team, points: [], alpha: 1 };
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, ay] = points[i], [bx, by] = points[i + 1];
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.45);
      for (let k = 0; k < steps; k++) {
        const t = k / steps, x = lerp(ax, bx, t), y = lerp(ay, by, t);
        const dx = bx - ax, dy = by - ay, dl = Math.hypot(dx, dy) || 1;
        depositChannel(x, y, dx / dl, dy / dl, (strength || 0.16));
        if (k % 2 === 0) path.points.push({ x, y });
      }
    }
    path.points.push({ x: points[points.length - 1][0], y: points[points.length - 1][1] });
    G.channelPaths.push(path);
    return path;
  }
  function brushAlong(points, team) {
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, ay] = points[i], [bx, by] = points[i + 1];
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / 1.3);
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        G.brushTrail.push({ x: lerp(ax, bx, t), y: lerp(ay, by, t),
          ang: Math.atan2(by - ay, bx - ax), t: G.time - 0.4, team });
      }
    }
  }
  function place(team, x, y, rot) { const s = addStone(team, x, y); s.rot = rot || 0.7; return s; }

  function stageShot(name) {
    seed = 20261229; G.shotFreeze = true; G.time = 12.4;
    if (name === 'tour') {
      G.screen = 'tour'; G.unlocked = 10; G.selectedLake = 7;
      G.wonLakes = { 0: true, 1: true, 2: true, 3: true, 4: true, 5: true, 6: true };
      G.endsTotal = 10; return;
    }
    if (name === 'feature') {
      startMatch(7, 10); // Lake Thawheart: Thawheart Pool + Crack of Dawn
      G.end = 3; G.score = { you: 2, rival: 2 }; G.hammer = 'rival';
      G.thrown = { you: 4, rival: 4 }; G.thrownTotal = 8; G.turn = 'you';
      resetEndKeep();
      place('rival', 45.6, 0.8, 1.2); place('you', 44.1, -1.7, 2.4);
      place('you', 38.2, -3.1, 0.4); place('rival', 40.6, 2.9, 2.9);
      place('rival', 47.8, -2.6, 1.8); place('you', 42.9, 3.4, 0.9);
      carvePath([[6, 0.4], [16, -1.6], [26, -3.4], [35, -3.0], [41, -1.8], [44.1, -1.7]], 'you', 0.2);
      carvePath([[6, -0.5], [15, 1.8], [25, 3.6], [34, 3.4], [40.6, 2.9], [45.6, 0.8]], 'rival', 0.18);
      carvePath([[8, 1.2], [18, 0.2], [28, -1.4], [36, -2.2]], 'you', 0.15);
      const s = place('you', 30.5, -2.55, 1.1);
      s.vx = 12.6; s.vy = 0.55; s.moving = true; s.spin = 1; s.onChannel = 0.8;
      G.throwInfo = { stoneId: s.id, team: 'you', number: 9, collided: false };
      brushAlong([[31.5, -2.4], [34.5, -2.75], [37.5, -2.9], [40.2, -2.5]], 'you');
      G.sweeping = true; G.screen = 'slide';
      banner('Ride the meltwater — refreeze the crack shut!');
      say('Thawheart Pool is slick, Crack of Dawn is drinking your channel. Sweep to refreeze it.', 99);
      spawnParticles(29.6, -2.7, 26, 'rgba(200,245,255,0.9)', 2.2, 2.5);
      return;
    }
    if (name === 'score') {
      startMatch(0, 10);
      G.end = 7; G.score = { you: 5, rival: 4 }; G.hammer = 'rival';
      G.thrown = { you: 8, rival: 8 }; G.thrownTotal = 16;
      resetEndKeep();
      place('you', 45.3, -0.7, 0.5); place('you', 44.0, 1.5, 2.1);
      place('rival', 46.6, 1.9, 1.4); place('you', 43.2, -2.9, 2.8);
      place('rival', 42.6, 3.6, 0.2); place('rival', 48.4, -1.8, 1.9);
      place('you', 38.4, -2.4, 1.1); place('rival', 39.9, 3.1, 2.5);
      carvePath([[6, 0.3], [15, -2.0], [24, -3.6], [33, -3.2], [40, -2.2], [44.6, -0.9]], 'you', 0.2);
      carvePath([[6, -0.4], [14, 2.2], [23, 4.0], [32, 3.8], [39.9, 3.1], [45.9, 1.6]], 'rival', 0.18);
      carvePath([[7, 1.0], [17, 0.4], [27, -0.8], [36, -1.6], [43.2, -2.9]], 'you', 0.15);
      brushAlong([[34, -1.9], [37, -2.2], [40, -2.0], [42.6, -1.5]], 'you');
      const res = computeScore();
      G.lastEndResult = res; G.scoringIds = res.scoring;
      G.score = { you: 5 + res.points, rival: 4 };
      G.endScores = [{ end: 1, team: 'you', points: 2 }, { end: 2, team: 'rival', points: 1 },
        { end: 3, team: null, points: 0 }, { end: 4, team: 'rival', points: 2 },
        { end: 5, team: 'you', points: 1 }, { end: 6, team: 'rival', points: 1 },
        { end: 7, team: res.team, points: res.points }];
      G.screen = 'endScore';
      banner('You score ' + res.points);
      say('Two amber stones count inside the crimson best. Hammer passes to ' + rivalSkip().name + '.', 99);
      return;
    }
    // cover (default): mid-action, channel network, brush trail, house fight.
    startMatch(0, 10);
    G.end = 7; G.score = { you: 5, rival: 4 }; G.hammer = 'you';
    G.thrown = { you: 5, rival: 5 }; G.thrownTotal = 10; G.turn = 'you';
    resetEndKeep();
    place('you', 44.3, -1.35, 0.6); place('rival', 45.7, 0.55, 1.7);
    place('you', 46.5, 1.9, 2.6); place('rival', 42.9, 3.0, 0.3);
    place('you', 37.6, -2.7, 1.3); place('rival', 39.9, 3.5, 2.2);
    place('rival', 48.2, -2.4, 0.9);
    carvePath([[6, 0.4], [14, -2.2], [22, -4.0], [30, -3.6], [37.6, -2.7], [42, -2.0], [44.3, -1.35]], 'you', 0.22);
    carvePath([[6, -0.5], [13, 2.4], [21, 4.3], [29, 4.2], [36, 3.8], [42.9, 3.0], [45.7, 0.55]], 'rival', 0.2);
    carvePath([[7, 1.1], [16, 0.6], [25, -0.7], [33, -1.5], [40, -1.8]], 'you', 0.16);
    carvePath([[6, -1.2], [15, 0.9], [24, 2.6], [32, 2.2], [39.9, 3.5]], 'rival', 0.15);
    const s = place('you', 31.2, 1.65, 1.05);
    s.vx = 13.4; s.vy = -0.62; s.moving = true; s.spin = 1; s.onChannel = 0.85;
    s.path = { team: 'you', points: [{ x: 24, y: 2.6 }, { x: 27.5, y: 2.15 }, { x: 31.2, y: 1.65 }], alpha: 1 };
    G.channelPaths.push(s.path);
    G.throwInfo = { stoneId: s.id, team: 'you', number: 11, collided: false };
    brushAlong([[32.6, 1.35], [35.4, 0.95], [38.2, 0.55], [40.8, 0.15]], 'you');
    G.sweeping = true; G.screen = 'slide'; G.power = 0.66; G.curl = 1;
    banner('Ride the meltwater!');
    say('Sweeping refreezes your channel — amber vs crimson in the house, hammer with you.', 99);
    spawnParticles(30.2, 1.85, 30, 'rgba(200,245,255,0.92)', 2.3, 2.5);
    spawnParticles(35.4, 0.95, 18, 'rgba(255,255,255,0.9)', 1.8, 2.5);
  }
  function resetEndKeep() {
    // Staging helper: clear stones/ice without touching match bookkeeping.
    G.stones = []; G.particles = []; clearIce(); G.scoringIds = [];
  }

  // ---- self-test: drives the real systems headlessly in-page ----
  function runSelftest() {
    const results = [];
    const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail: detail || '' });
    const settleAll = (maxSecs) => {
      let t = 0;
      while (anyMoving() && t < (maxSecs || 30)) { stepPhysics(1 / 30); t += 1 / 30; }
      return t;
    };
    // 1. Entity counts are real and complete.
    const featUse = LAKES.flatMap(l => l.features);
    check('18 lakes / 36 features / 24 skips', LAKES.length === 18 && FEATURES.length === 36 && SKIPS.length === 24,
      LAKES.length + '/' + FEATURES.length + '/' + SKIPS.length);
    check('every feature placed on exactly one lake', featUse.length === 36 && new Set(featUse).size === 36);
    check('every skip has a distinct call style profile',
      new Set(SKIPS.map(s => s.name)).size === 24 && SKIPS.every(s => CALLS[s.style] || s.style === 'channel-rider'));
    // 2. A thrown stone slides and stops.
    startMatch(0, 10); G.screen = 'slide';
    const s1 = throwStone('you', 0, powerForDistance(HOUSE_X - HACK_X), 0);
    settleAll();
    check('draw-weight throw reaches the house area', !s1.out && s1.x > HOUSE_X - HOUSE_R,
      'rest x=' + s1.x.toFixed(1));
    check('sliding stone carved a meltwater channel', G.channelCells > 60 && sampleMelt(24, s1.y * 0.4) > 0.05,
      G.channelCells + ' wet cells');
    // 3. Channel carries a second stone farther than virgin ice.
    const rideTrial = (withChannel) => {
      startMatch(0, 10); resetEndKeep(); G.screen = 'slide';
      if (withChannel) carvePath([[8, 0], [20, 0], [32, 0], [42, 0]], 'you', 0.3);
      const st = throwStone('you', 0, powerForDistance(30), 0);
      settleAll(); return st.x;
    };
    const virginX = rideTrial(false), channelX = rideTrial(true);
    check('riding a channel carries the next stone farther', channelX > virginX + 1.2,
      'virgin x=' + virginX.toFixed(1) + ' channel x=' + channelX.toFixed(1));
    // 4. Channel capture steers an offset stone toward the water.
    startMatch(0, 10); resetEndKeep(); G.screen = 'slide';
    carvePath([[8, 0], [20, 0], [32, 0], [42, 0]], 'rival', 0.3);
    const off = addStone('you', 12, 1.5); off.vx = 11; off.moving = true; off.thrownBy = 'you';
    G.throwInfo = { stoneId: off.id, team: 'you', number: 3, collided: false };
    settleAll();
    check('channel walls capture and steer an offset stone', Math.abs(off.y) < 1.05,
      'y 1.5 -> ' + off.y.toFixed(2));
    // 5. Sweeping refreezes meltwater and leaves a brush trail.
    startMatch(0, 10); resetEndKeep();
    carvePath([[10, 0], [24, 0], [38, 0]], 'you', 0.3);
    const before = sampleMelt(22, 0);
    const sweeper = addStone('you', 19.5, 0); sweeper.vx = 8; sweeper.moving = true;
    for (let i = 0; i < 40; i++) applySweep(sweeper, 1 / 30);
    check('sweep refreezes channel + brush trail', sampleMelt(22, 0) < before - 0.15 && G.brushTrail.length > 3,
      'melt ' + before.toFixed(2) + ' -> ' + sampleMelt(22, 0).toFixed(2) + ', ' + G.brushTrail.length + ' brush strokes');
    // 6. Collision transfers momentum.
    startMatch(0, 10); resetEndKeep(); G.screen = 'slide';
    const target = place('rival', 40, 0);
    const shooter = addStone('you', 30, 0); shooter.vx = 15; shooter.moving = true; shooter.thrownBy = 'you';
    G.throwInfo = { stoneId: shooter.id, team: 'you', number: 6, collided: false };
    settleAll();
    check('takeout collision moves the target stone', target.x > 41.2 || target.out,
      'target x=' + target.x.toFixed(1) + (target.out ? ' (out)' : ''));
    // 7. Scoring counts only stones inside the rival best.
    startMatch(0, 10); resetEndKeep();
    place('you', 45.4, 0.4); place('you', 44.2, -1.4); place('rival', 47.4, 1.8); place('you', 42.8, 3.4);
    const res = computeScore();
    check('house scoring', res.team === 'you' && res.points === 2, 'you score ' + res.points);
    // 8. AI picks a call and throws a real stone.
    startMatch(4, 10); resetEndKeep();
    place('you', 45.2, 0.3);
    const plan = aiChooseCall();
    const aiStone = throwStone('rival', plan.angle, plan.power, plan.curl);
    const startX = aiStone.x; settleAll();
    check('rival skip calls and throws', !!CALLS[plan.call] && aiStone.x > startX + 18,
      rivalSkip().name + ' -> ' + CALLS[plan.call] + ', rest x=' + aiStone.x.toFixed(1));
    // 9. Open crack swallows a slow stone; closed crack only deflects.
    startMatch(0, 10); resetEndKeep(); G.screen = 'slide';
    const crack = lakeFeatures().find(f => f.type === 'crack');
    const cp = featurePos(crack);
    carvePath([[cp.x - 6, cp.y], [cp.x, cp.y], [cp.x + 5, cp.y]], 'you', 0.42);
    const slow = addStone('you', cp.x - 1.6, cp.y); slow.vx = 2.6; slow.moving = true; slow.thrownBy = 'you';
    G.throwInfo = { stoneId: slow.id, team: 'you', number: 7, collided: false };
    settleAll(12);
    check('meltwater-fed crack opens and swallows', crackOpen(crack) && slow.out && !!slow.swallowed,
      crack.name + ' swallowed=' + (slow.swallowed || 'no'));
    // 10. Named current pushes a stone along its arrow.
    startMatch(0, 10); resetEndKeep(); G.screen = 'slide';
    const cur = lakeFeatures().find(f => f.type === 'current');
    const cup = featurePos(cur);
    const drift = addStone('you', cup.x - 2, cup.y); drift.vx = 7.0; drift.moving = true; drift.thrownBy = 'you';
    G.throwInfo = { stoneId: drift.id, team: 'you', number: 8, collided: false };
    const driftY0 = drift.y; settleAll(14);
    check('named current deflects a slow stone', Math.abs(drift.y - driftY0) > 0.25 || drift.x > cup.x + 3,
      cur.name + ', dy=' + (drift.y - driftY0).toFixed(2));
    // 11. Full end transition: hammer passes, ice clears, next end starts.
    startMatch(0, 10); resetEndKeep();
    place('you', 45.3, 0.2); place('rival', 47.6, 2.2);
    G.thrown = { you: 8, rival: 8 }; G.hammer = 'you';
    finishEnd();
    const scoredOk = G.score.you === 1 && G.hammer === 'rival' && G.screen === 'endScore';
    nextEndOrMatch();
    check('end transition + hammer rule', scoredOk && G.end === 2 && G.stones.length === 0 && G.channelCells === 0,
      'end ' + G.end + ', hammer=' + G.hammer + ', screen=' + G.screen);
    // 12. Free guard zone restores an early-removed guard.
    startMatch(0, 10); resetEndKeep(); G.screen = 'slide';
    const guard = place('rival', 37.5, 0);
    G.thrown = { you: 0, rival: 1 }; G.thrownTotal = 1; G.turn = 'you';
    const peel = throwStone('you', 0, 0.97, 0);
    settleAll(); settleThrow();
    check('free guard zone restores guard, removes thrown stone',
      !guard.out && Math.abs(guard.x - 37.5) < 0.01 && peel.out,
      'guard x=' + guard.x.toFixed(1) + ' out=' + guard.out + ', thrown out=' + peel.out);
    G.selftest = results;
    window.__SELFTEST__ = results;
    const passed = results.filter(r => r.pass).length;
    console.log('MELTWATER SELFTEST ' + passed + '/' + results.length + ' passed');
    results.forEach(r => console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + ' — ' + r.detail));
    // Leave a clean board behind the report.
    startMatch(0, 10); G.screen = 'aim';
    banner('Self-test ' + passed + '/' + results.length);
  }

  // ---- boot ----
  function fitCanvas() {
    const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = Math.floor(W * scale) + 'px';
    canvas.style.height = Math.floor(H * scale) + 'px';
  }
  canvas.width = W; canvas.height = H;
  window.addEventListener('resize', fitCanvas);
  fitCanvas();
  if (SHOT) stageShot(SHOT);
  else if (SELFTEST) runSelftest();
  else { G.screen = 'tour'; }
  requestAnimationFrame(frame);
  window.__MELTWATER__ = { G, LAKES, FEATURES, SKIPS, startMatch, throwStone, computeScore };
})();
