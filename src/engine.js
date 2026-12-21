/*
 * 8D Infinity Audio: audio engine.
 *
 * Signal flow
 *
 *   input ─┬─ bypass ─────────────────────────────────────────────────────┐
 *          └─ split L/R ─ highpass ─ HRTF panner L ─┐                     │
 *                       ─ highpass ─ HRTF panner R ─┼─ dry ─┐             │
 *                                                   └─ send ─ reverb ─┤   │
 *          └─ lowpass (bass, mono, centred) ───────────────────────────┤   │
 *                                         wet ─ compressor ─ limiter ─ out┘
 *
 * Motion runs on the audio thread: oscillators drive the panners' position
 * AudioParams, so it stays smooth in background tabs (no JS timers).
 * Every parameter change is ramped, so nothing clicks.
 */
(function (root) {
  'use strict';
  const { PATTERNS, clampSettings } = root.I8D;

  const RAMP = 0.08;        // time constant for parameter changes, seconds
  const FADE = 0.4;         // on/off crossfade, seconds
  const MORPH = 0.6;        // pattern morph, seconds
  const MAKEUP = 0.63;      // matches 8D loudness to the original; see test/engine-test.html
  const TWO_PI = Math.PI * 2;

  class Engine {
    /**
     * @param {BaseAudioContext} ctx
     * @param {AudioNode} destination
     */
    constructor(ctx, destination) {
      this.ctx = ctx;
      this.settings = null;
      this.enabled = false;

      // Phase bookkeeping: theta(t) = theta0 + 2*PI*rate*(t - t0)
      this.theta0 = 0;
      this.t0 = ctx.currentTime;
      this.rate = 1 / 8;      // turns per second

      const g = (v) => new GainNode(ctx, { gain: v });

      // Input: always stereo, mono sources are upmixed.
      this.input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });

      // Bypass (pristine) and processed (wet) paths.
      this.bypass = g(1);
      this.wet = g(0);
      this.input.connect(this.bypass).connect(destination);

      // ---- Band split ------------------------------------------------------
      // Linkwitz-Riley 4th order = two cascaded Butterworth biquads.
      const bq = (type, f) => new BiquadFilterNode(ctx, { type, frequency: f, Q: Math.SQRT1_2 });
      this.hp = [bq('highpass', 150), bq('highpass', 150), bq('highpass', 150), bq('highpass', 150)];
      this.lp = [bq('lowpass', 150), bq('lowpass', 150)];

      // Bass: sum to mono, keep centred.
      this.bassMono = new GainNode(ctx, { gain: 1, channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      this.input.connect(this.lp[0]).connect(this.lp[1]).connect(this.bassMono);
      this.bassLevel = g(1);
      this.bassMono.connect(this.bassLevel);

      // Highs: split L/R, each through its own HRTF panner.
      const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
      this.input.connect(splitter);
      const panner = () => new PannerNode(ctx, {
        panningModel: 'HRTF',
        distanceModel: 'inverse',
        refDistance: 1,
        rolloffFactor: 0.35,
        positionX: 0, positionY: 0, positionZ: 0,
      });
      this.panL = panner();
      this.panR = panner();
      splitter.connect(this.hp[0], 0).connect(this.hp[1]).connect(this.panL);
      splitter.connect(this.hp[2], 1).connect(this.hp[3]).connect(this.panR);

      const ear = ctx.listener;
      if (ear.forwardZ) { ear.forwardX.value = 0; ear.forwardY.value = 0; ear.forwardZ.value = -1; }

      // ---- Room ------------------------------------------------------------
      this.moving = g(1);           // sum of both moving sources
      this.panL.connect(this.moving);
      this.panR.connect(this.moving);

      this.send = g(0.25);
      this.reverb = new ConvolverNode(ctx, { buffer: makeImpulse(ctx, 2.2) });
      const preDelay = new DelayNode(ctx, { delayTime: 0.018, maxDelayTime: 0.1 });
      const sendHp = bq('highpass', 250);
      const returnLp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7000, Q: 0.5 });
      this.moving.connect(this.send).connect(sendHp).connect(preDelay).connect(this.reverb).connect(returnLp);

      // ---- Output ----------------------------------------------------------
      this.mixBus = g(1);
      this.moving.connect(this.mixBus);
      this.bassLevel.connect(this.mixBus);
      returnLp.connect(this.mixBus);

      this.comp = new DynamicsCompressorNode(ctx, { threshold: -18, knee: 6, ratio: 3, attack: 0.01, release: 0.25 });
      this.makeup = g(MAKEUP);
      this.limiter = new DynamicsCompressorNode(ctx, { threshold: -1.5, knee: 0, ratio: 20, attack: 0.001, release: 0.08 });
      this.mixBus.connect(this.comp).connect(this.makeup).connect(this.limiter).connect(this.wet).connect(destination);

      // ---- Motion ----------------------------------------------------------
      // One shared rate signal (radians per second / 2PI = turns per second)
      // feeds every oscillator's frequency, so all of them stay phase-locked.
      this.rateSrc = new ConstantSourceNode(ctx, { offset: this.rate });
      this.rateSrc.start();

      // Pattern buses, in head units. Their gain is the radius.
      this.busX = g(1.5);
      this.busZ = g(1.5);

      // Rotation matrix for the stereo pair: L = rotate(-half), R = rotate(+half)
      this.m = {
        lxx: g(1), lxz: g(0), lzz: g(1), lzx: g(0),
        rxx: g(1), rxz: g(0), rzz: g(1), rzx: g(0),
      };
      const m = this.m;
      this.busX.connect(m.lxx).connect(this.panL.positionX);
      this.busZ.connect(m.lxz).connect(this.panL.positionX);
      this.busZ.connect(m.lzz).connect(this.panL.positionZ);
      this.busX.connect(m.lzx).connect(this.panL.positionZ);
      this.busX.connect(m.rxx).connect(this.panR.positionX);
      this.busZ.connect(m.rxz).connect(this.panR.positionX);
      this.busZ.connect(m.rzz).connect(this.panR.positionZ);
      this.busX.connect(m.rzx).connect(this.panR.positionZ);

      this.layer = null;            // current pattern's oscillators
      this.patternId = null;
    }

    /** Current motion angle, in radians. */
    theta(t = this.ctx.currentTime) {
      return this.theta0 + TWO_PI * this.rate * (t - this.t0);
    }

    /** Snapshot for the side panel visualiser. */
    motion() {
      return {
        theta: this.theta(),
        rate: this.rate,
        pattern: this.patternId,
        enabled: this.enabled,
      };
    }

    /** Apply a full settings object. Safe to call often. */
    apply(raw, { immediate = false } = {}) {
      const s = clampSettings(raw);
      const prev = this.settings;
      this.settings = s;
      const now = this.ctx.currentTime;
      const tc = immediate ? 0.001 : RAMP;
      const set = (param, v, k = tc) => {
        param.cancelScheduledValues(now);
        param.setTargetAtTime(v, now, k);
      };

      // Speed: re-anchor the phase, then change the rate in one step so the
      // position never jumps.
      const rate = 1 / s.speed;
      if (rate !== this.rate) {
        this.theta0 = this.theta(now);
        this.t0 = now;
        this.rate = rate;
        this.rateSrc.offset.cancelScheduledValues(now);
        this.rateSrc.offset.setValueAtTime(rate, now);
      }

      // Pattern
      if (s.pattern !== this.patternId) this.setPattern(s.pattern, immediate);

      // Radius
      set(this.busX.gain, s.distance);
      set(this.busZ.gain, s.distance);

      // Stereo pair rotation
      const half = s.stereoOrbit ? (s.spread * Math.PI) / 360 : 0;
      const c = Math.cos(half), sn = Math.sin(half);
      const m = this.m;
      // L = rotate(-half): x' = c*x + s*z, z' = c*z - s*x
      set(m.lxx.gain, c); set(m.lxz.gain, sn); set(m.lzz.gain, c); set(m.lzx.gain, -sn);
      // R = rotate(+half): x' = c*x - s*z, z' = c*z + s*x
      set(m.rxx.gain, c); set(m.rxz.gain, -sn); set(m.rzz.gain, c); set(m.rzx.gain, sn);

      // Bass
      const xo = s.crossover;
      for (const f of this.lp) set(f.frequency, xo);
      // With bass centring off, the full band goes through the panners.
      for (const f of this.hp) set(f.frequency, s.bassMono ? xo : 10);
      set(this.bassLevel.gain, s.bassMono ? 1 : 0);

      // Room: further away means more reverb relative to the direct sound.
      const distNorm = (s.distance - 1) / 2;
      set(this.send.gain, s.room * (0.7 + 0.6 * distNorm));

      // On/off and mix, as a crossfade between the pristine and 8D paths.
      const on = s.enabled;
      const wet = on ? s.mix : 0;
      const k = immediate ? 0.001 : FADE / 3;
      if (!prev || prev.enabled !== on || prev.mix !== s.mix || immediate) {
        set(this.wet.gain, wet, k);
        set(this.bypass.gain, 1 - wet, k);
      }
      this.enabled = on;
    }

    /** Build oscillators for a pattern and morph to it from the current one. */
    setPattern(id, immediate) {
      const ctx = this.ctx;
      const p = PATTERNS[id] || PATTERNS.circle;
      const start = ctx.currentTime + 0.02;
      const theta = this.theta(start);
      const nodes = [];

      const baseX = new ConstantSourceNode(ctx, { offset: p.base.x });
      const baseZ = new ConstantSourceNode(ctx, { offset: p.base.z });
      const lx = new GainNode(ctx), lz = new GainNode(ctx);
      baseX.connect(lx); baseZ.connect(lz);
      nodes.push(baseX, baseZ);

      for (const c of p.parts) {
        // amp*sin(mult*(theta + w*t') + phase), expanded so the oscillator
        // starts at the right phase: a*cos(w't') + b*sin(w't').
        const ph = c.mult * theta + c.phase;
        const real = new Float32Array([0, c.amp * Math.sin(ph)]);
        const imag = new Float32Array([0, c.amp * Math.cos(ph)]);
        const wave = new PeriodicWave(ctx, { real, imag, disableNormalization: true });
        const osc = new OscillatorNode(ctx, { frequency: 0 });
        osc.setPeriodicWave(wave);
        const mult = new GainNode(ctx, { gain: c.mult });
        this.rateSrc.connect(mult).connect(osc.frequency);
        osc.connect(c.axis === 'x' ? lx : lz);
        nodes.push(osc);
        nodes.push(mult);
      }
      // One level per axis; both ramp together when morphing.
      const levelX = new GainNode(ctx, { gain: immediate ? 1 : 0 });
      const levelZ = new GainNode(ctx, { gain: immediate ? 1 : 0 });
      lx.connect(levelX).connect(this.busX);
      lz.connect(levelZ).connect(this.busZ);

      for (const n of nodes) if (n.start) n.start(start);

      // Morph: fade the new layer in and the old one out over the same time,
      // so the position glides from one path to the other.
      if (!immediate) {
        for (const lv of [levelX, levelZ]) {
          lv.gain.setValueAtTime(0, start);
          lv.gain.linearRampToValueAtTime(1, start + MORPH);
        }
      }
      const old = this.layer;
      if (old) {
        for (const lv of old.levels) {
          lv.gain.cancelScheduledValues(start);
          lv.gain.setValueAtTime(lv.gain.value, start);
          lv.gain.linearRampToValueAtTime(0, start + (immediate ? 0.005 : MORPH));
        }
        const stopAt = start + (immediate ? 0.01 : MORPH) + 0.05;
        for (const n of old.nodes) if (n.stop) n.stop(stopAt);
        setTimeout(() => {
          for (const lv of old.levels) lv.disconnect();
        }, (stopAt - ctx.currentTime) * 1000 + 200);
      }
      this.layer = { nodes, levels: [levelX, levelZ] };
      this.patternId = id;
    }
  }

  /** Stereo impulse response: decorrelated noise with an exponential, darkening decay. */
  function makeImpulse(ctx, seconds) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    let seed = 0x8d8d8d;
    const rand = () => {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return ((seed >>> 0) / 4294967296) * 2 - 1;
    };
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env = Math.exp((-6.9 * t) / seconds);     // -60 dB at `seconds`
        const damp = 0.15 + 0.8 * (t / seconds);         // darker as it decays
        lp += (rand() - lp) * (1 - damp);
        d[i] = lp * env * (t < 0.004 ? t / 0.004 : 1);
      }
    }
    return buf;
  }

  root.I8D.Engine = Engine;
})(typeof self !== 'undefined' ? self : globalThis);
