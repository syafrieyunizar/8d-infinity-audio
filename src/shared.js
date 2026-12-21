/*
 * 8D Infinity Audio: shared definitions.
 * Loaded by the content script, the side panel and the service worker
 * (classic scripts, so everything hangs off one global namespace).
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'settings';

  /** Settings that every preset defines. */
  const PRESETS = {
    classic: {
      label: 'Classic',
      speed: 8,          // seconds per full turn
      distance: 1.5,     // metres from the head, 1 to 3
      room: 0.25,        // reverb amount, 0 to 0.6
      mix: 1,            // 0 = original, 1 = full 8D
      bassMono: true,
      crossover: 150,    // Hz
      pattern: 'circle',
      stereoOrbit: true,
      spread: 70,        // degrees between the left and right sources
    },
    chill: {
      label: 'Chill',
      speed: 14, distance: 2, room: 0.35, mix: 1,
      bassMono: true, crossover: 150, pattern: 'circle', stereoOrbit: true, spread: 90,
    },
    concert: {
      label: 'Concert',
      speed: 10, distance: 2.6, room: 0.55, mix: 1,
      bassMono: true, crossover: 160, pattern: 'circle', stereoOrbit: true, spread: 80,
    },
    party: {
      label: 'Party',
      speed: 4, distance: 1.2, room: 0.15, mix: 1,
      bassMono: true, crossover: 140, pattern: 'infinity', stereoOrbit: true, spread: 60,
    },
  };

  const PRESET_KEYS = ['speed', 'distance', 'room', 'mix', 'bassMono', 'crossover', 'pattern', 'stereoOrbit', 'spread'];

  const DEFAULTS = Object.assign(
    { enabled: true, preset: 'classic', headphoneHintDismissed: false, theme: 'system' },
    stripLabel(PRESETS.classic)
  );

  /** Limits shared by the side panel sliders and the engine's own clamping. */
  const LIMITS = {
    speed: { min: 3, max: 20, step: 0.5 },
    distance: { min: 1, max: 3, step: 0.1 },
    room: { min: 0, max: 0.6, step: 0.01 },
    mix: { min: 0, max: 1, step: 0.01 },
    crossover: { min: 80, max: 250, step: 5 },
    spread: { min: 0, max: 120, step: 5 },
  };

  /*
   * Motion patterns. Each component is amp * sin(mult * theta + phase) added to
   * one axis, in head units (radius 1). theta advances 2*PI per turn.
   * Web Audio axes: +x is right, -z is in front of the listener.
   * `base` is a constant offset per axis.
   */
  const H = Math.PI / 2;
  const PATTERNS = {
    circle: {
      label: 'Circle',
      base: { x: 0, z: 0 },
      parts: [
        { axis: 'x', amp: 1, mult: 1, phase: 0 },      // x =  sin(t)
        { axis: 'z', amp: 1, mult: 1, phase: -H },     // z = -cos(t)
      ],
    },
    infinity: {
      // A figure eight drawn in front of the listener: sweeps left and right
      // and moves nearer and further, never passing through the head.
      label: 'Infinity',
      base: { x: 0, z: -0.65 },
      parts: [
        { axis: 'x', amp: 1, mult: 1, phase: 0 },
        { axis: 'z', amp: 0.45, mult: 2, phase: 0 },
      ],
    },
    pendulum: {
      label: 'Pendulum',
      base: { x: 0, z: -0.35 },
      parts: [
        { axis: 'x', amp: 1, mult: 1, phase: 0 },
      ],
    },
    drift: {
      // Two incommensurate cycles: wanders around the head without repeating.
      label: 'Drift',
      base: { x: 0, z: 0 },
      parts: [
        { axis: 'x', amp: 0.7, mult: 1, phase: 0 },
        { axis: 'x', amp: 0.3, mult: 2.618, phase: 1 },
        { axis: 'z', amp: 0.7, mult: 1, phase: -H },
        { axis: 'z', amp: 0.3, mult: 1.618, phase: 2 - H },
      ],
    },
  };

  /** Position of the pattern centre at angle theta, before radius and spread. */
  function patternPoint(patternId, theta) {
    const p = PATTERNS[patternId] || PATTERNS.circle;
    let x = p.base.x;
    let z = p.base.z;
    for (const c of p.parts) {
      const v = c.amp * Math.sin(c.mult * theta + c.phase);
      if (c.axis === 'x') x += v; else z += v;
    }
    return { x, z };
  }

  /**
   * Rotate a point around the listener by `a` radians (positive = clockwise
   * seen from above, i.e. front towards right). Used for the stereo pair.
   */
  function rotate(pt, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return { x: c * pt.x - s * pt.z, z: c * pt.z + s * pt.x };
  }

  /** Left and right source positions for the given settings at angle theta. */
  function sourcePositions(settings, theta) {
    const r = settings.distance;
    const centre = patternPoint(settings.pattern, theta);
    const half = settings.stereoOrbit ? (settings.spread * Math.PI) / 360 : 0;
    const l = rotate(centre, -half);
    const rr = rotate(centre, half);
    return {
      left: { x: l.x * r, z: l.z * r },
      right: { x: rr.x * r, z: rr.z * r },
    };
  }

  function stripLabel(preset) {
    const out = {};
    for (const k of PRESET_KEYS) out[k] = preset[k];
    return out;
  }

  /** Name of the preset these settings match, or 'custom'. */
  function matchPreset(settings) {
    for (const [id, p] of Object.entries(PRESETS)) {
      if (PRESET_KEYS.every((k) => settings[k] === p[k])) return id;
    }
    return 'custom';
  }

  function clampSettings(s) {
    const out = Object.assign({}, DEFAULTS, s);
    for (const [k, lim] of Object.entries(LIMITS)) {
      const v = Number(out[k]);
      out[k] = Number.isFinite(v) ? Math.min(lim.max, Math.max(lim.min, v)) : DEFAULTS[k];
    }
    if (!PATTERNS[out.pattern]) out.pattern = DEFAULTS.pattern;
    out.enabled = !!out.enabled;
    out.bassMono = !!out.bassMono;
    out.stereoOrbit = !!out.stereoOrbit;
    if (!['system', 'light', 'dark'].includes(out.theme)) out.theme = 'system';
    return out;
  }

  root.I8D = {
    STORAGE_KEY, PRESETS, PRESET_KEYS, DEFAULTS, LIMITS, PATTERNS,
    patternPoint, rotate, sourcePositions, stripLabel, matchPreset, clampSettings,
  };
})(typeof self !== 'undefined' ? self : globalThis);
