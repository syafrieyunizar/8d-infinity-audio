// node test/tempo.test.js: synthetic drum loops through the tempo tracker.
require('../src/shared.js');
require('../src/tempo.js');
const { TempoTracker } = globalThis.I8D;

function render(bpm, seconds, sr = 44100, swing = 0) {
  const out = new Float32Array(seconds * sr);
  const beat = 60 / bpm;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let b = 0; b * beat < seconds; b++) {
    const t0 = Math.floor((b * beat + (b % 2 ? swing : 0)) * sr);
    // kick: decaying 55 Hz sine
    for (let i = 0; i < 0.25 * sr && t0 + i < out.length; i++) out[t0 + i] += Math.sin(2 * Math.PI * 55 * i / sr) * Math.exp(-i / (0.06 * sr));
    // bass note on the off-beat
    const t1 = t0 + Math.floor(beat * sr / 2);
    for (let i = 0; i < 0.2 * sr && t1 + i < out.length; i++) out[t1 + i] += 0.35 * Math.sin(2 * Math.PI * 82 * i / sr) * Math.exp(-i / (0.1 * sr));
  }
  for (let i = 0; i < out.length; i++) out[i] += 0.05 * rnd();
  return out;
}

function detect(signal, sr = 44100) {
  const block = 512, tracker = new TempoTracker(block / sr);
  let lp = 0; const k = 1 - Math.exp(-2 * Math.PI * 150 / sr);
  let bpm = null;
  for (let b = 0; b + block <= signal.length; b += block) {
    let e = 0;
    for (let i = b; i < b + block; i++) { lp += (signal[i] - lp) * k; e += lp * lp; }
    tracker.push(e / block);
    if ((b / block) % 172 === 0) bpm = tracker.estimate();   // about every 2 s
  }
  return { bpm, confidence: tracker.confidence };
}

let fail = 0;
for (const bpm of [80, 95, 110, 120, 128, 140, 160, 174]) {
  const r = detect(render(bpm, 24));
  // Half or double tempo still gives whole bars per turn, so count it as a pass.
  const ok = [bpm, bpm / 2, bpm * 2].some((t) => Math.abs(r.bpm - t) / t < 0.02);
  if (!ok) fail++;
  console.log(`${bpm} BPM -> ${r.bpm} (confidence ${r.confidence.toFixed(2)}) ${ok ? 'ok' : 'FAIL'}`);
}
process.exit(fail ? 1 : 0);
