// Every sound is made on the spot with Web Audio. Off until you switch it on.
export function createSound() {
  let ctx = null, on = false, noise = null, busyUntil = 0;
  function setup() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  function burst(freq, type, dur, gain, rattle) {
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g);
    let end = g;
    if (rattle) {
      const am = ctx.createGain(); am.gain.value = 0.5;
      const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = rattle;
      const depth = ctx.createGain(); depth.gain.value = 0.5;
      lfo.connect(depth).connect(am.gain); lfo.start(t); lfo.stop(t + dur);
      g.connect(am); end = am;
    }
    end.connect(ctx.destination);
    src.start(t, Math.random() * 0.5); src.stop(t + dur);
  }
  return {
    toggle() {
      on = !on;
      try { if (on && !ctx) setup(); if (on) ctx.resume(); } catch { on = false; }
      return on;
    },
    play(kind, big) {
      if (!on || !ctx || ctx.currentTime < busyUntil) return;
      busyUntil = ctx.currentTime + 0.12;
      const loud = big ? 0.22 : 0.08;
      if (kind === 'print') burst(1400, 'bandpass', big ? 0.7 : 0.22, loud * 1.6, 28);
      else if (kind === 'burn' || kind === 'destroy') burst(500, 'lowpass', big ? 1.1 : 0.45, loud * 1.5);
      else burst(2600, 'bandpass', big ? 0.8 : 0.25, loud);
    },
  };
}
