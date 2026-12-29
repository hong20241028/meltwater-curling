// MELTWATER sound: every noise is synthesized with WebAudio.
// Stone rumble, brush swish, granite clack, meltwater splash,
// scoring chime and a low aurora wind. Mute with V.
'use strict';
(function () {
  let ctx = null, master = null, rumbleGain = null, rumbleFilter = null;
  let sweepGain = null, muted = false;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.55;
    master.connect(ctx.destination);
    // Looping filtered noise = stone-on-ice rumble, gain driven by speed.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.04 * w) / 1.04; d[i] = last * 3.2; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    rumbleFilter = ctx.createBiquadFilter(); rumbleFilter.type = 'lowpass'; rumbleFilter.frequency.value = 420;
    rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0;
    src.connect(rumbleFilter); rumbleFilter.connect(rumbleGain); rumbleGain.connect(master);
    src.start();
    // Brush swish: band-passed noise, gain driven by sweeping.
    const src2 = ctx.createBufferSource(); src2.buffer = buf; src2.loop = true; src2.playbackRate.value = 1.7;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.8;
    sweepGain = ctx.createGain(); sweepGain.gain.value = 0;
    src2.connect(bp); bp.connect(sweepGain); sweepGain.connect(master);
    src2.start();
    return true;
  }

  function tone(freq, dur, type, vol, slideTo) {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol || 0.15, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }

  function noiseBurst(dur, freq, vol, type) {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const len = Math.max(1, (ctx.sampleRate * dur) | 0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = 1.1;
    const g = ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(master); src.start(t);
  }

  window.MeltAudio = {
    unlock() { ensure(); },
    setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.55; return muted; },
    isMuted() { return muted; },
    rumble(speed01, sweeping) {
      if (!ctx) return;
      const t = ctx.currentTime;
      rumbleGain.gain.setTargetAtTime(Math.min(0.5, speed01 * 0.5), t, 0.08);
      rumbleFilter.frequency.setTargetAtTime(320 + speed01 * 900, t, 0.1);
      sweepGain.gain.setTargetAtTime(sweeping ? 0.16 : 0, t, 0.05);
    },
    clack(strength) { noiseBurst(0.09, 1900, Math.min(0.6, 0.15 + strength * 0.5), 'bandpass'); tone(220, 0.07, 'triangle', 0.08); },
    splash() { noiseBurst(0.35, 900, 0.3, 'lowpass'); tone(300, 0.3, 'sine', 0.1, 90); },
    crack() { noiseBurst(0.22, 3400, 0.35, 'highpass'); tone(140, 0.25, 'sawtooth', 0.06, 60); },
    release() { noiseBurst(0.18, 700, 0.18, 'lowpass'); },
    chime(good) {
      if (good) { tone(660, 0.35, 'sine', 0.14); setTimeout(() => tone(880, 0.45, 'sine', 0.14), 110); setTimeout(() => tone(1320, 0.5, 'sine', 0.1), 230); }
      else { tone(330, 0.4, 'sine', 0.12); setTimeout(() => tone(262, 0.55, 'sine', 0.12), 150); }
    },
    click() { tone(980, 0.05, 'square', 0.04); },
    sweepTick() { noiseBurst(0.06, 3000, 0.05, 'bandpass'); },
  };
})();
