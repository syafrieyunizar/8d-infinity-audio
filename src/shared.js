/*
 * 8D Infinity Audio: shared definitions.
 * Loaded by the content script, the side panel, the welcome page and the
 * service worker (classic scripts, so everything hangs off one global).
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'settings';
  const MEMORY_KEY = 'memory';       // saved settings per song or artist
  const MEMORY_LIMIT = 500;          // oldest entries are dropped beyond this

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
      height: 0,         // vertical movement, 0 to 1
    },
    chill: {
      label: 'Chill',
      speed: 14, distance: 2, room: 0.35, mix: 1,
      bassMono: true, crossover: 150, pattern: 'circle', stereoOrbit: true, spread: 90, height: 0.3,
    },
    concert: {
      label: 'Concert',
      speed: 10, distance: 2.6, room: 0.55, mix: 1,
      bassMono: true, crossover: 160, pattern: 'circle', stereoOrbit: true, spread: 80, height: 0.2,
    },
    party: {
      label: 'Party',
      speed: 4, distance: 1.2, room: 0.15, mix: 1,
      bassMono: true, crossover: 140, pattern: 'infinity', stereoOrbit: true, spread: 60, height: 0,
    },
  };

  const PRESET_KEYS = ['speed', 'distance', 'room', 'mix', 'bassMono', 'crossover', 'pattern', 'stereoOrbit', 'spread', 'height'];

  /** Everything that shapes the sound. These are what song and artist memory saves. */
  const SOUND_KEYS = PRESET_KEYS.concat(['focus', 'azimuth', 'tempoSync', 'barsPerTurn', 'bpm', 'preset']);

  const DEFAULTS = Object.assign(
    {
      enabled: true,
      preset: 'classic',
      headphoneHintDismissed: false,
      theme: 'system',          // 'system' | 'light' | 'dark'
      focus: 'all',             // 'all' | 'vocals': vocals move, the rest stays wide
      azimuth: 0,               // Point pattern: degrees, 0 = front, 90 = right
      tempoSync: 'off',         // 'off' | 'auto' | 'tap'
      barsPerTurn: 4,
      bpm: 120,                 // tapped tempo
      calmAfter: 0,             // minutes before rotation starts slowing, 0 = off
    },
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
    height: { min: 0, max: 1, step: 0.05 },
    azimuth: { min: -180, max: 180, step: 1 },
    bpm: { min: 60, max: 200, step: 0.1 },
  };

  const CHOICES = {
    theme: ['system', 'light', 'dark'],
    focus: ['all', 'vocals'],
    tempoSync: ['off', 'auto', 'tap'],
    barsPerTurn: [1, 2, 4, 8],
    calmAfter: [0, 15, 30, 60],
  };

  /*
   * Motion patterns. Each component is amp * sin(mult * theta + phase) added to
   * one axis, in head units (radius 1). theta advances 2*PI per turn.
   * Web Audio axes: +x is right, -z is in front of the listener.
   * `base` is a constant offset per axis. Point has no motion: its base comes
   * from the azimuth setting.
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
    point: {
      // Fixed position, placed by dragging in the side panel.
      label: 'Point',
      base: { x: 0, z: -1 },
      parts: [],
      fixed: true,
    },
  };

  /** Point pattern position for an azimuth in degrees. */
  function azimuthPoint(deg) {
    const a = (deg * Math.PI) / 180;
    return { x: Math.sin(a), z: -Math.cos(a) };
  }

  /** Position of the pattern centre at angle theta, before radius and spread. */
  function patternPoint(patternId, theta, settings) {
    if (patternId === 'point') return azimuthPoint(settings ? settings.azimuth : 0);
    const p = PATTERNS[patternId] || PATTERNS.circle;
    let x = p.base.x;
    let z = p.base.z;
    for (const c of p.parts) {
      const v = c.amp * Math.sin(c.mult * theta + c.phase);
      if (c.axis === 'x') x += v; else z += v;
    }
    return { x, z };
  }

  /** Vertical position in metres. Moving patterns rise and fall once every two turns. */
  function heightAt(settings, theta) {
    const amp = settings.height * settings.distance * 0.8;
    return settings.pattern === 'point' ? amp : amp * Math.sin(theta / 2);
  }

  /**
   * Rotate a point around the listener by `a` radians (positive = clockwise
   * seen from above, i.e. front towards right). Used for the stereo pair.
   */
  function rotate(pt, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return { x: c * pt.x - s * pt.z, z: c * pt.z + s * pt.x };
  }

  /** Degrees between the two sources actually used (vocals focus uses one source). */
  function effectiveSpread(settings) {
    return settings.stereoOrbit && settings.focus !== 'vocals' ? settings.spread : 0;
  }

  /** Left and right source positions for the given settings at angle theta. */
  function sourcePositions(settings, theta) {
    const r = settings.distance;
    const centre = patternPoint(settings.pattern, theta, settings);
    const half = (effectiveSpread(settings) * Math.PI) / 360;
    const l = rotate(centre, -half);
    const rr = rotate(centre, half);
    const y = heightAt(settings, theta);
    return {
      left: { x: l.x * r, y, z: l.z * r },
      right: { x: rr.x * r, y, z: rr.z * r },
    };
  }

  /**
   * Seconds per turn. With tempo sync, a turn lasts a whole number of bars
   * (4/4), folded into the allowed range by doubling or halving.
   * Returns Infinity for the Point pattern (no rotation).
   */
  function turnSeconds(settings, detectedBpm) {
    if (settings.pattern === 'point') return Infinity;
    if (settings.tempoSync === 'off') return settings.speed;
    const bpm = settings.tempoSync === 'auto' ? detectedBpm : settings.bpm;
    if (!bpm) return settings.speed;
    let t = (settings.barsPerTurn * 4 * 60) / bpm;
    while (t < LIMITS.speed.min) t *= 2;
    while (t > LIMITS.speed.max) t /= 2;
    return t;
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
    for (const [k, list] of Object.entries(CHOICES)) {
      if (!list.includes(out[k])) out[k] = DEFAULTS[k];
    }
    if (!PATTERNS[out.pattern]) out.pattern = DEFAULTS.pattern;
    out.enabled = !!out.enabled;
    out.bassMono = !!out.bassMono;
    out.stereoOrbit = !!out.stereoOrbit;
    return out;
  }

  function pick(obj, keys) {
    const out = {};
    for (const k of keys) if (obj && k in obj) out[k] = obj[k];
    return out;
  }

  // ---------------------------------------------------------------------------
  // Song and artist memory

  /** Memory keys for the playing track. */
  function memoryKeys(track) {
    return {
      song: track && track.id ? 'song:' + track.id : null,
      artist: track && track.artist ? 'artist:' + track.artist.trim().toLowerCase() : null,
    };
  }

  /**
   * Settings for the playing track: global settings with the song's saved
   * sound on top, else the artist's. `scope` says which one applied.
   */
  function resolveSettings(global, memory, track) {
    const keys = memoryKeys(track);
    let scope = null, key = null;
    if (keys.song && memory && memory[keys.song]) { scope = 'song'; key = keys.song; }
    else if (keys.artist && memory && memory[keys.artist]) { scope = 'artist'; key = keys.artist; }
    const settings = clampSettings(Object.assign({}, global, key ? pick(memory[key], SOUND_KEYS) : {}));
    return { settings, scope, key };
  }

  /**
   * Storage writes for a change made while a track is playing: sound keys go
   * to the active memory entry (if any), everything else to global settings.
   */
  function planWrite(global, memory, active, patch) {
    const out = {};
    if (active && active.key && memory && memory[active.key]) {
      const sound = pick(patch, SOUND_KEYS);
      const rest = {};
      for (const k of Object.keys(patch)) if (!SOUND_KEYS.includes(k)) rest[k] = patch[k];
      const m = Object.assign({}, memory);
      m[active.key] = Object.assign({}, m[active.key], sound, { savedAt: Date.now() });
      out[MEMORY_KEY] = m;
      if (Object.keys(rest).length) out[STORAGE_KEY] = clampSettings(Object.assign({}, global, rest));
    } else {
      out[STORAGE_KEY] = clampSettings(Object.assign({}, global, patch));
    }
    return out;
  }

  /** Memory with a new entry, keeping at most MEMORY_LIMIT entries. */
  function remember(memory, key, settings, label) {
    const m = Object.assign({}, memory);
    m[key] = Object.assign(pick(settings, SOUND_KEYS), { label, savedAt: Date.now() });
    const keys = Object.keys(m);
    if (keys.length > MEMORY_LIMIT) {
      keys.sort((a, b) => (m[a].savedAt || 0) - (m[b].savedAt || 0));
      for (const k of keys.slice(0, keys.length - MEMORY_LIMIT)) delete m[k];
    }
    return m;
  }

  root.I8D = {
    STORAGE_KEY, MEMORY_KEY, PRESETS, PRESET_KEYS, SOUND_KEYS, DEFAULTS, LIMITS, CHOICES, PATTERNS,
    azimuthPoint, patternPoint, heightAt, rotate, effectiveSpread, sourcePositions, turnSeconds,
    stripLabel, matchPreset, clampSettings, pick,
    memoryKeys, resolveSettings, planWrite, remember,
  };
})(typeof self !== 'undefined' ? self : globalThis);
