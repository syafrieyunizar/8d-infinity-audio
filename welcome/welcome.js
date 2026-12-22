/* 8D Infinity Audio: welcome page with a headphone test. */
(function () {
  'use strict';
  const { STORAGE_KEY, DEFAULTS, clampSettings, Engine, SoundMap, describePlace } = self.I8D;
  const $ = (id) => document.getElementById(id);

  // Theme follows the setting chosen in the side panel.
  let theme = 'system';
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let colors = null;
  function applyTheme() {
    document.documentElement.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme;
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    colors = { ring: v('--viz-ring'), label: v('--text-muted'), accent: v('--accent'), ballLight: v('--viz-ball-light'), ballDark: v('--viz-ball-dark'), dark: document.documentElement.dataset.theme === 'dark' };
  }
  dark.addEventListener('change', applyTheme);
  chrome.storage.local.get(STORAGE_KEY).then((r) => { theme = clampSettings(r[STORAGE_KEY] || {}).theme; applyTheme(); });
  applyTheme();

  // Test settings: one source (no stereo pair), light room, no bass split.
  let test = clampSettings(Object.assign({}, DEFAULTS, {
    enabled: true, pattern: 'point', azimuth: 0, distance: 1.6, room: 0.15, stereoOrbit: false,
    height: 0, mix: 1, speed: 6, tempoSync: 'off',
  }));
  let ctx = null, engine = null, src = null, playing = false;

  /** A two-second loop: plucked notes and a soft shaker, mono. */
  function makeLoop(c) {
    const sr = c.sampleRate, len = sr * 2;
    const buf = c.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 659.25, 587.33, 698.46];
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    notes.forEach((f, n) => {
      const t0 = Math.floor((n * len) / notes.length);
      for (let i = 0; i < sr * 0.4 && t0 + i < len; i++) {
        const t = i / sr;
        d[t0 + i] += 0.3 * Math.exp(-t * 7) * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t));
      }
      for (let i = 0; i < sr * 0.05 && t0 + i < len; i++) d[t0 + i] += 0.08 * rnd() * Math.exp(-i / (sr * 0.012));
    });
    return buf;
  }

  async function play(patch, label) {
    test = clampSettings(Object.assign({}, test, patch));
    if (!ctx) {
      ctx = new AudioContext();
      engine = new Engine(ctx, ctx.destination);
      engine.apply(test, { immediate: true });
    }
    await ctx.resume();
    if (!playing) {
      src = new AudioBufferSourceNode(ctx, { buffer: makeLoop(ctx), loop: true });
      src.connect(engine.input);
      src.start();
      playing = true;
    }
    engine.apply(test);
    $('testStatus').textContent = `Playing: ${label}`;
    $('testStatus').classList.add('is-live');
    $('stop').disabled = false;
    mark();
  }

  function stop() {
    if (src) { src.stop(); src.disconnect(); src = null; }
    playing = false;
    $('testStatus').textContent = 'Stopped.';
    $('testStatus').classList.remove('is-live');
    $('stop').disabled = true;
    mark();
  }

  function mark() {
    for (const b of document.querySelectorAll('[data-az]')) {
      b.setAttribute('aria-pressed', String(playing && test.pattern === 'point' && test.azimuth === Number(b.dataset.az) && test.elevation === Number(b.dataset.el || 0)));
    }
    $('circle').setAttribute('aria-pressed', String(playing && test.pattern === 'circle'));
  }

  for (const b of document.querySelectorAll('[data-az]')) {
    b.addEventListener('click', () => play({ pattern: 'point', azimuth: Number(b.dataset.az), elevation: Number(b.dataset.el || 0) }, b.textContent));
  }
  $('circle').addEventListener('click', () => play({ pattern: 'circle' }, 'circling around you'));
  $('stop').addEventListener('click', stop);
  $('openMusic').addEventListener('click', () => chrome.tabs.create({ url: 'https://music.youtube.com/' }));
  $('editKeys').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  // Shortcuts as Chrome actually has them (the user may have changed them).
  chrome.commands.getAll().then((cmds) => {
    const names = { 'toggle-8d': 'Turn 8D on or off', _execute_action: 'Open the side panel' };
    for (const c of cmds) {
      if (!names[c.name]) continue;
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = names[c.name];
      const key = document.createElement('span');
      if (c.shortcut) {
        c.shortcut.split('+').forEach((k, i) => {
          if (i) key.append(' + ');
          const kbd = document.createElement('kbd');
          kbd.textContent = k;
          key.append(kbd);
        });
      } else key.textContent = 'Not set';
      li.append(label, key);
      $('keys').appendChild(li);
    }
  });

  // Sound map: shows the test sound; click or drag to move it.
  let theta = 0, last = performance.now();
  const map = new SoundMap($('viz'), {
    settings: () => Object.assign({}, test, { enabled: playing }),
    theta: (now) => {
      if (playing && engine) theta = engine.theta();
      last = now;
      return theta;
    },
    colors: () => colors,
    placeAlways: true,
    onChange: (patch) => {
      if (!Object.keys(patch).length) return;
      play(Object.assign({ pattern: 'point' }, patch), describePlace(Object.assign({}, test, patch)));
    },
    announce: () => {},
  });
  (function loop(now) { map.draw(now); requestAnimationFrame(loop); })(performance.now());
})();
