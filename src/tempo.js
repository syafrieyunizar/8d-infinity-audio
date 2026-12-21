/*
 * 8D Infinity Audio: tempo detection.
 * Feed it the energy of short blocks of bass audio; it finds the beat period
 * by autocorrelating the onset envelope. Pure JavaScript, no Web Audio, so
 * the same code runs in the page and in tests.
 */
(function (root) {
  'use strict';

  const MIN_BPM = 70;
  const MAX_BPM = 180;
  const WINDOW_SEC = 10;       // onset history used for each estimate
  const HISTORY = 5;           // estimates kept for the median

  class TempoTracker {
    /** @param {number} hopSec seconds between energy values */
    constructor(hopSec) {
      this.hop = hopSec;
      this.size = Math.ceil(WINDOW_SEC / hopSec);
      this.onsets = new Float32Array(this.size);
      this.count = 0;
      this.prev = null;
      this.estimates = [];
      this.bpm = null;
      this.confidence = 0;
    }

    reset() {
      this.onsets.fill(0);
      this.count = 0;
      this.prev = null;
      this.estimates = [];
      this.bpm = null;
      this.confidence = 0;
    }

    /** Add the mean square energy of one block. */
    push(energy) {
      const e = Math.log10(1e-10 + energy);
      const onset = this.prev === null ? 0 : Math.max(0, e - this.prev);
      this.prev = e;
      this.onsets[this.count % this.size] = onset;
      this.count++;
    }

    /** Recompute the tempo. Returns the smoothed BPM, or null while unsure. */
    estimate() {
      if (this.count < this.size / 2) return this.bpm;
      const n = Math.min(this.count, this.size);
      const x = new Float32Array(n);
      const start = this.count - n;
      let mean = 0;
      const raw = new Float32Array(n);
      for (let i = 0; i < n; i++) raw[i] = this.onsets[(start + i) % this.size];
      // Smooth the onsets so a beat period that falls between two blocks
      // still lines up with itself.
      const K = [0.25, 0.5, 1, 0.5, 0.25];
      for (let i = 0; i < n; i++) {
        let v = 0;
        for (let j = 0; j < K.length; j++) { const k = i + j - 2; if (k >= 0 && k < n) v += raw[k] * K[j]; }
        x[i] = v; mean += v;
      }
      mean /= n;
      for (let i = 0; i < n; i++) x[i] -= mean;

      const ac = (lag) => {
        let s = 0;
        for (let i = lag; i < n; i++) s += x[i] * x[i - lag];
        return s / (n - lag);
      };
      const zero = ac(0);
      if (zero <= 0) return this.bpm;

      const minLag = Math.floor(60 / MAX_BPM / this.hop);
      const maxLag = Math.ceil(60 / MIN_BPM / this.hop);
      const scores = new Map();
      let best = -Infinity, bestLag = 0;
      for (let lag = minLag; lag <= maxLag; lag++) {
        const bpm = 60 / (lag * this.hop);
        // Prefer common tempos a little, and reward lags whose double also lines up.
        const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.7) ** 2);
        const s = (ac(lag) + 0.5 * (2 * lag < n ? ac(2 * lag) : 0)) * (0.5 + 0.5 * prior);
        scores.set(lag, s);
        if (s > best) { best = s; bestLag = lag; }
      }
      // Parabolic interpolation for a fractional lag.
      const a = scores.get(bestLag - 1), b = best, c = scores.get(bestLag + 1);
      let lag = bestLag;
      if (a !== undefined && c !== undefined && a - 2 * b + c !== 0) lag += (0.5 * (a - c)) / (a - 2 * b + c);

      this.confidence = Math.max(0, Math.min(1, ac(bestLag) / zero));
      if (this.confidence < 0.08) return this.bpm;
      this.estimates.push(60 / (lag * this.hop));
      if (this.estimates.length > HISTORY) this.estimates.shift();
      const sorted = this.estimates.slice().sort((p, q) => p - q);
      this.bpm = Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10;
      return this.bpm;
    }
  }

  root.I8D = root.I8D || {};
  root.I8D.TempoTracker = TempoTracker;
})(typeof self !== 'undefined' ? self : globalThis);
