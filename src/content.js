/*
 * 8D Infinity Audio: content script for YouTube Music and YouTube.
 * Routes the page's <video> through the engine, tracks the playing song
 * (for per-song and per-artist memory), detects tempo, slows the rotation
 * in calm mode, and adds the 8D button and its quick menu to the player bar.
 */
(function () {
  'use strict';
  const I = self.I8D;
  const { STORAGE_KEY, MEMORY_KEY, PRESETS, PATTERNS, DEFAULTS, clampSettings, stripLabel, matchPreset,
    resolveSettings, planWrite, turnSeconds, Engine, TempoTracker } = I;
  const IS_MUSIC = location.hostname === 'music.youtube.com';

  let global = Object.assign({}, DEFAULTS);   // stored settings
  let memory = {};                             // stored song and artist entries
  let track = { id: null, title: '', artist: '' };
  let active = { settings: global, scope: null, key: null };   // what is playing now

  let ctx = null;
  let engine = null;
  const attached = new WeakSet();
  /** 'idle' | 'no-video' | 'waiting' | 'running' | 'error' */
  let state = 'idle';
  let lastError = '';

  // ---------------------------------------------------------------------------
  // Settings and memory

  chrome.storage.local.get([STORAGE_KEY, MEMORY_KEY]).then((res) => {
    global = clampSettings(res[STORAGE_KEY] || {});
    memory = res[MEMORY_KEY] || {};
    readTrack();
    sync();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[STORAGE_KEY]) global = clampSettings(changes[STORAGE_KEY].newValue || {});
    if (changes[MEMORY_KEY]) memory = changes[MEMORY_KEY].newValue || {};
    if (changes[STORAGE_KEY] || changes[MEMORY_KEY]) sync();
  });

  /** Save a change. Sound settings go to the song or artist entry when one is active. */
  function save(patch) {
    try {
      chrome.storage.local.set(planWrite(global, memory, active, patch));
    } catch (e) {
      // Extension was reloaded or removed: this script is orphaned.
      setState('error', 'Extension was updated. Reload this tab.');
    }
  }

  // ---------------------------------------------------------------------------
  // Track: id from the URL, title and artist from Media Session

  function readTrack() {
    let id = null;
    try { id = new URL(location.href).searchParams.get('v'); } catch (e) { /* ignore */ }
    const md = navigator.mediaSession && navigator.mediaSession.metadata;
    const next = { id, title: (md && md.title) || '', artist: (md && md.artist) || '' };
    if (next.id === track.id && next.title === track.title && next.artist === track.artist) return false;
    const songChanged = next.id !== track.id;
    track = next;
    if (songChanged) { tempo.reset(); }
    return true;
  }

  function checkTrack() { if (readTrack()) sync(); }
  setInterval(checkTrack, 1000);
  document.addEventListener('yt-navigate-finish', checkTrack);
  document.addEventListener('loadeddata', checkTrack, true);

  // ---------------------------------------------------------------------------
  // Tempo (auto sync). Bass energy is measured in 512-sample blocks on the
  // audio thread's callback, so it keeps working in background tabs.

  const tempo = {
    tracker: null,
    bpm: null,
    nodes: null,
    lastEstimate: 0,
    reset() { if (this.tracker) this.tracker.reset(); this.bpm = null; },
    start() {
      if (this.nodes || !ctx || !engine) return;
      const BLOCK = 512;
      this.tracker = new TempoTracker(BLOCK / ctx.sampleRate);
      const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 150, Q: Math.SQRT1_2 });
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      const mute = new GainNode(ctx, { gain: 0 });
      engine.input.connect(lp).connect(proc).connect(mute).connect(ctx.destination);
      proc.onaudioprocess = (e) => {
        const video = findVideo();
        if (!video || video.paused) return;
        const d = e.inputBuffer.getChannelData(0);
        for (let b = 0; b + BLOCK <= d.length; b += BLOCK) {
          let sum = 0;
          for (let i = b; i < b + BLOCK; i++) sum += d[i] * d[i];
          this.tracker.push(sum / BLOCK);
        }
        if (ctx.currentTime - this.lastEstimate > 2) {
          this.lastEstimate = ctx.currentTime;
          const bpm = this.tracker.estimate();
          if (bpm && (!this.bpm || Math.abs(bpm - this.bpm) / this.bpm > 0.01)) {
            this.bpm = bpm;
            applyEngine();
          }
        }
      };
      this.nodes = { lp, proc, mute };
    },
    stop() {
      if (!this.nodes) return;
      const { lp, proc, mute } = this.nodes;
      proc.onaudioprocess = null;
      try { engine.input.disconnect(lp); } catch (e) { /* already gone */ }
      lp.disconnect(); proc.disconnect(); mute.disconnect();
      this.nodes = null;
    },
  };

  // ---------------------------------------------------------------------------
  // Calm mode: after `calmAfter` minutes of listening in 8D, the rotation
  // slows to half speed over two minutes. Turning 8D off and on resets it.

  const calm = { listened: 0, last: 0, factor: 1 };
  document.addEventListener('timeupdate', (e) => {
    const video = e.target;
    if (!(video instanceof HTMLMediaElement) || video.paused) { calm.last = 0; return; }
    const now = performance.now();
    if (calm.last && state === 'running' && active.settings.enabled) calm.listened += Math.min(2, (now - calm.last) / 1000);
    calm.last = now;
    const after = active.settings.calmAfter * 60;
    const factor = after ? 1 + Math.min(1, Math.max(0, calm.listened - after) / 120) : 1;
    if (Math.abs(factor - calm.factor) >= 0.05 || (factor === 1) !== (calm.factor === 1)) {
      calm.factor = factor;
      applyEngine();
    }
  }, true);

  // ---------------------------------------------------------------------------
  // Audio

  function findVideo() {
    return document.querySelector('video');
  }

  /**
   * Create the engine and route the video through it, but only when the
   * AudioContext is running. Routing into a suspended context would mute
   * the page until the next click.
   */
  let pending = null;
  function ensureAudio() {
    // One attempt at a time: createMediaElementSource throws if called twice.
    if (!pending) pending = connect().finally(() => { pending = null; });
    return pending;
  }

  async function connect() {
    const video = findVideo();
    if (!video) { setState('no-video'); return; }
    try {
      if (!ctx) {
        ctx = new AudioContext();
        ctx.addEventListener('statechange', () => {
          if (ctx.state === 'running' && state === 'waiting') ensureAudio();
        });
      }
      if (ctx.state !== 'running') {
        // Chrome may allow audio on its own (sites you use often). If not,
        // resume() only works after a click or key press on the page, so
        // don't call it before one: each refused call logs a warning.
        const ua = navigator.userActivation;
        if (ua && !ua.hasBeenActive) { setState('waiting'); return; }
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
      }
      if (ctx.state !== 'running') { setState('waiting'); return; }
      // Build the graph only once audio may run (starting nodes earlier warns too).
      if (!engine) {
        engine = new Engine(ctx, ctx.destination);
        applyEngine(true);
      }
      if (!attached.has(video)) {
        const src = ctx.createMediaElementSource(video);
        src.connect(engine.input);
        attached.add(video);
      }
      setState('running');
      applyEngine();
    } catch (e) {
      setState('error', 'Could not connect to the player. Reload this tab.');
      console.warn('[8D Infinity Audio]', e);
    }
  }

  /** Seconds per turn after tempo sync and calm mode. */
  function currentTurn() {
    return turnSeconds(active.settings, tempo.bpm) * calm.factor;
  }

  function applyEngine(immediate = false) {
    if (!engine) return;
    const s = active.settings;
    if (s.enabled && s.tempoSync === 'auto') tempo.start(); else tempo.stop();
    engine.apply(s, { immediate, turn: currentTurn() });
  }

  let wasEnabled = null;
  function sync() {
    active = resolveSettings(global, memory, track);
    if (active.settings.enabled && wasEnabled === false) { calm.listened = 0; calm.factor = 1; }
    wasEnabled = active.settings.enabled;
    applyEngine();
    // Nothing is touched until 8D is turned on for the first time.
    if (active.settings.enabled || ctx) ensureAudio();
    renderButton();
    renderMenu();
  }

  // A click or key press anywhere on the page lets the AudioContext start.
  const unlock = () => { if (state === 'waiting') ensureAudio(); };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('click', unlock, true);
  document.addEventListener('play', () => { if (active.settings.enabled || ctx) ensureAudio(); }, true);

  function setState(next, message = '') {
    if (state === next && lastError === message) return;
    state = next;
    lastError = message;
    renderButton();
  }

  // ---------------------------------------------------------------------------
  // Messages from the side panel

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg && msg.type === 'i8d:status') {
      reply({
        state, error: lastError,
        site: IS_MUSIC ? 'YouTube Music' : 'YouTube',
        motion: engine ? engine.motion() : null,
        track,
        scope: active.scope,
        tempo: { bpm: tempo.bpm, confidence: tempo.tracker ? tempo.tracker.confidence : 0, listening: !!tempo.nodes },
        calm: { factor: calm.factor, listenedMin: Math.floor(calm.listened / 60) },
      });
    }
    return false;
  });

  // ---------------------------------------------------------------------------
  // Player bar button

  const ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">' +
    '<path d="M7.2 7.5C4.6 7.5 2.5 9.5 2.5 12s2.1 4.5 4.7 4.5c3.3 0 6.3-9 9.6-9 2.6 0 4.7 2 4.7 4.5s-2.1 4.5-4.7 4.5c-3.3 0-6.3-9-9.6-9z" ' +
    'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  let button = null;
  let longPress = null;
  let suppressClick = false;

  function makeButton() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'i8d-btn' + (IS_MUSIC ? ' i8d-btn--music' : ' i8d-btn--yt');
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.innerHTML = ICON + '<span class="i8d-btn__label">8D</span><span class="i8d-btn__spinner" aria-hidden="true"></span>';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (suppressClick) { suppressClick = false; return; }
      if (state === 'error') return;
      // This click is a user gesture, so the AudioContext can start now.
      if (state === 'waiting' && active.settings.enabled) { ensureAudio(); return; }
      save({ enabled: !active.settings.enabled });
    });
    // Right-click opens the quick menu.
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); openMenu(); });
    // Press and hold (touch or mouse) opens it too.
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      clearTimeout(longPress);
      longPress = setTimeout(() => { suppressClick = true; openMenu(); }, 500);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => clearTimeout(longPress));
    b.addEventListener('keydown', (e) => {
      // Keep YouTube's global shortcuts (space = play/pause) away from the button.
      if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        e.stopPropagation();
        openMenu(e.key === 'ArrowUp' ? 'last' : 'first');
      }
    });
    return b;
  }

  function renderButton() {
    if (!button) return;
    const on = active.settings.enabled;
    const waiting = on && state === 'waiting';
    const error = state === 'error';
    button.setAttribute('aria-pressed', String(on && !error));
    button.classList.toggle('is-on', on && !error);
    button.classList.toggle('is-loading', waiting);
    button.classList.toggle('is-error', error);
    button.setAttribute('aria-busy', String(waiting));
    if (error) button.setAttribute('aria-disabled', 'true'); else button.removeAttribute('aria-disabled');
    const label = error ? lastError
      : waiting ? '8D audio: click to start'
        : on ? 'Turn off 8D audio' : 'Turn on 8D audio';
    button.setAttribute('aria-label', label);
    button.title = error ? lastError : `${label} (Alt+Shift+8). Right-click for presets.`;
  }

  /** Where the button goes; falls back to a floating button. */
  function mountPoint() {
    if (IS_MUSIC) {
      const right = document.querySelector('ytmusic-player-bar .right-controls-buttons');
      if (right) return { parent: right, before: right.firstChild };
    } else {
      const right = document.querySelector('.html5-video-player .ytp-right-controls');
      if (right) return { parent: right, before: right.firstChild };
    }
    return null;
  }

  function mountButton() {
    if (!button) button = makeButton();
    const spot = mountPoint();
    if (spot) {
      button.classList.remove('i8d-btn--floating');
      if (button.parentElement !== spot.parent) spot.parent.insertBefore(button, spot.before);
    } else if (IS_MUSIC && findVideo()) {
      // Player bar not found (layout changed): float above it instead.
      button.classList.add('i8d-btn--floating');
      if (button.parentElement !== document.body) document.body.appendChild(button);
    }
    renderButton();
  }

  // ---------------------------------------------------------------------------
  // Quick menu: presets and movement, right next to the button.

  let menu = null;

  function buildMenu() {
    const m = document.createElement('div');
    m.className = 'i8d-menu';
    m.setAttribute('role', 'menu');
    m.setAttribute('aria-label', '8D quick settings');
    m.tabIndex = -1;
    const group = (title, items, kind) => {
      const head = document.createElement('div');
      head.className = 'i8d-menu__title';
      head.textContent = title;
      head.setAttribute('role', 'presentation');
      m.appendChild(head);
      for (const [id, label] of items) {
        const it = document.createElement('div');
        it.className = 'i8d-menu__item';
        it.setAttribute('role', 'menuitemradio');
        it.tabIndex = -1;
        it.dataset.kind = kind;
        it.dataset.id = id;
        it.textContent = label;
        m.appendChild(it);
      }
    };
    group('Preset', Object.entries(PRESETS).map(([k, p]) => [k, p.label]), 'preset');
    group('Movement', Object.entries(PATTERNS).map(([k, p]) => [k, p.label]), 'pattern');

    m.addEventListener('click', (e) => {
      const it = e.target.closest('.i8d-menu__item');
      if (it) { e.stopPropagation(); choose(it); }
    });
    m.addEventListener('keydown', (e) => {
      const items = [...m.querySelectorAll('.i8d-menu__item')];
      const i = items.indexOf(document.activeElement);
      const go = (n) => { e.preventDefault(); items[(n + items.length) % items.length].focus(); };
      e.stopPropagation();
      if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(items.length - 1);
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (i >= 0) choose(items[i], true); }
      else if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
      else if (e.key === 'Tab') closeMenu(false);
    });
    return m;
  }

  function choose(item, keepOpen) {
    if (item.dataset.kind === 'preset') {
      save(Object.assign({ preset: item.dataset.id }, stripLabel(PRESETS[item.dataset.id])));
    } else {
      save({ pattern: item.dataset.id });
    }
    if (!keepOpen) closeMenu(true);
  }

  function renderMenu() {
    if (!menu) return;
    const s = active.settings;
    const preset = matchPreset(s);
    for (const it of menu.querySelectorAll('.i8d-menu__item')) {
      const on = it.dataset.kind === 'preset' ? it.dataset.id === preset : it.dataset.id === s.pattern;
      it.setAttribute('aria-checked', String(on));
    }
  }

  function openMenu(focus = 'checked') {
    if (!button) return;
    if (!menu) menu = buildMenu();
    if (!menu.isConnected) document.body.appendChild(menu);
    renderMenu();
    menu.hidden = false;
    // Place above the button, kept on screen.
    const r = button.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    let left = Math.min(window.innerWidth - mw - 8, Math.max(8, r.left + r.width / 2 - mw / 2));
    let top = r.top - mh - 8;
    if (top < 8) top = Math.min(window.innerHeight - mh - 8, r.bottom + 8);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    button.setAttribute('aria-expanded', 'true');
    const items = [...menu.querySelectorAll('.i8d-menu__item')];
    const target = focus === 'last' ? items[items.length - 1]
      : focus === 'first' ? items[0]
        : items.find((x) => x.getAttribute('aria-checked') === 'true') || items[0];
    target.focus();
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  }

  function outside(e) {
    if (menu && !menu.contains(e.target) && e.target !== button && !button.contains(e.target)) closeMenu(false);
  }

  function closeMenu(returnFocus) {
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    document.removeEventListener('pointerdown', outside, true);
    if (button) {
      button.setAttribute('aria-expanded', 'false');
      if (returnFocus) button.focus();
    }
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!button || !button.isConnected || button.classList.contains('i8d-btn--floating')) mountButton();
      if (state === 'no-video' && findVideo()) ensureAudio();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });

  mountButton();
})();
