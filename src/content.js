/*
 * 8D Infinity Audio: content script for YouTube Music and YouTube.
 * Routes the page's <video> through the engine and adds the 8D button
 * to the player bar.
 */
(function () {
  'use strict';
  const { STORAGE_KEY, DEFAULTS, clampSettings, Engine } = self.I8D;
  const IS_MUSIC = location.hostname === 'music.youtube.com';

  let settings = Object.assign({}, DEFAULTS);
  let ctx = null;
  let engine = null;
  const attached = new WeakSet();
  /** 'idle' | 'no-video' | 'waiting' | 'running' | 'error' */
  let state = 'idle';
  let lastError = '';

  // ---------------------------------------------------------------------------
  // Settings
  chrome.storage.local.get(STORAGE_KEY).then((res) => {
    settings = clampSettings(res[STORAGE_KEY] || {});
    sync();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    settings = clampSettings(changes[STORAGE_KEY].newValue || {});
    sync();
  });

  function save(patch) {
    settings = clampSettings(Object.assign({}, settings, patch));
    try {
      chrome.storage.local.set({ [STORAGE_KEY]: settings });
    } catch (e) {
      // Extension was reloaded or removed: this script is orphaned.
      setState('error', 'Extension was updated. Reload this tab.');
    }
    sync();
  }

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
        engine.apply(settings, { immediate: true });
      }
      if (!attached.has(video)) {
        const src = ctx.createMediaElementSource(video);
        src.connect(engine.input);
        attached.add(video);
      }
      setState('running');
    } catch (e) {
      setState('error', 'Could not connect to the player. Reload this tab.');
      console.warn('[8D Infinity Audio]', e);
    }
  }

  function sync() {
    if (engine) engine.apply(settings);
    // Nothing is touched until 8D is turned on for the first time.
    if (settings.enabled || ctx) ensureAudio();
    renderButton();
  }

  // A click or key press anywhere on the page lets the AudioContext start.
  const unlock = () => { if (state === 'waiting') ensureAudio(); };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('click', unlock, true);
  document.addEventListener('play', () => { if (settings.enabled || ctx) ensureAudio(); }, true);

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

  function makeButton() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'i8d-btn' + (IS_MUSIC ? ' i8d-btn--music' : ' i8d-btn--yt');
    b.innerHTML = ICON + '<span class="i8d-btn__label">8D</span><span class="i8d-btn__spinner" aria-hidden="true"></span>';
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (state === 'error') return;
      // This click is a user gesture, so the AudioContext can start now.
      if (state === 'waiting' && settings.enabled) { ensureAudio(); return; }
      save({ enabled: !settings.enabled });
    });
    // Keep YouTube's global shortcuts (space = play/pause) away from the button.
    b.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
    });
    return b;
  }

  function renderButton() {
    if (!button) return;
    const on = settings.enabled;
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
    button.title = error ? lastError : label + ' (Alt+8)';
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
