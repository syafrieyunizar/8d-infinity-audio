/* 8D Infinity Audio: side panel. */
(function () {
  'use strict';
  const I = self.I8D;
  const { STORAGE_KEY, MEMORY_KEY, PRESETS, PATTERNS, LIMITS, DEFAULTS, CHOICES, clampSettings, matchPreset, stripLabel,
    resolveSettings, planWrite, remember, memoryKeys, turnSeconds, describeAzimuth, SoundMap } = I;
  const $ = (id) => document.getElementById(id);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let global = Object.assign({}, DEFAULTS);   // stored settings
  let memory = {};                             // stored song and artist entries
  let s = Object.assign({}, DEFAULTS);         // what the playing track uses
  let active = { scope: null, key: null };
  let tabId = null;
  let status = null;          // last reply from the content script
  let statusAt = 0;           // performance.now() of that reply
  let previewTheta = 0;       // local motion when no tab is playing
  let lastFrame = performance.now();

  // ---------------------------------------------------------------------------
  // Sliders. Rotation speed is shown fast-to-the-right, so its slider runs on
  // the inverted value.
  const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  const round = (v, step) => +(Math.round(v / step) * step).toFixed(3);
  const SLIDERS = {
    speed: {
      toInput: (v) => LIMITS.speed.max + LIMITS.speed.min - v,
      fromInput: (v) => LIMITS.speed.max + LIMITS.speed.min - v,
      text: (v) => `${fmt(v)} s per turn`,
    },
    distance: { text: (v) => `${v.toFixed(1)} m` },
    room: { text: (v) => `${Math.round(v * 100)}%` },
    height: { text: (v) => (v === 0 ? 'Flat' : `${Math.round(v * 100)}%`) },
    azimuth: { step: 5, text: (v) => describeAzimuth(v) },
    mix: { text: (v) => `${Math.round(v * 100)}%` },
    spread: { text: (v) => `${v}°` },
    crossover: { text: (v) => `${v} Hz` },
  };

  for (const [key, def] of Object.entries(SLIDERS)) {
    const el = $(key);
    const lim = LIMITS[key];
    el.min = lim.min; el.max = lim.max; el.step = def.step || lim.step;
    el.addEventListener('input', () => {
      const raw = Number(el.value);
      const v = def.fromInput ? def.fromInput(raw) : raw;
      update({ [key]: round(v, lim.step) });
    });
    el.addEventListener('change', flush);
  }

  // ---------------------------------------------------------------------------
  // Radio groups, with arrow-key navigation and a roving tab stop.
  function radioGroup(container, items, cls, onPick) {
    const buttons = items.map(([id, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.setAttribute('role', 'radio');
      b.dataset.id = String(id);
      b.textContent = label;
      b.addEventListener('click', () => onPick(id));
      container.appendChild(b);
      return b;
    });
    container.addEventListener('keydown', (e) => {
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 'first', End: 'last' };
      if (!(e.key in keys)) return;
      e.preventDefault();
      const i = buttons.indexOf(document.activeElement);
      const n = keys[e.key] === 'first' ? 0 : keys[e.key] === 'last' ? buttons.length - 1
        : (Math.max(i, 0) + keys[e.key] + buttons.length) % buttons.length;
      if (buttons[n].disabled) return;
      buttons[n].focus();
      onPick(items[n][0]);
    });
    const render = (selected, disabled = {}) => {
      buttons.forEach((b, i) => {
        const on = b.dataset.id === String(selected);
        b.setAttribute('aria-checked', String(on));
        b.disabled = !!disabled[b.dataset.id];
        b.tabIndex = on || (!buttons.some((x) => x.dataset.id === String(selected)) && i === 0) ? 0 : -1;
      });
    };
    return render;
  }

  const renderPresets = radioGroup($('presets'), Object.entries(PRESETS).map(([k, p]) => [k, p.label]), 'segmented__item',
    (id) => update(Object.assign({ preset: id }, stripLabel(PRESETS[id])), true));
  const renderPatterns = radioGroup($('patterns'), Object.entries(PATTERNS).map(([k, p]) => [k, p.label]), 'chip',
    (id) => update({ pattern: id }, true));
  const renderTempo = radioGroup($('tempoSync'), [['off', 'Off'], ['auto', 'Auto'], ['tap', 'Tap']], 'segmented__item',
    (id) => update({ tempoSync: id }, true));
  const renderBars = radioGroup($('bars'), CHOICES.barsPerTurn.map((n) => [n, n === 1 ? '1 bar' : `${n} bars`]), 'chip',
    (n) => update({ barsPerTurn: n }, true));
  const renderFocus = radioGroup($('focus'), [['all', 'Whole song'], ['vocals', 'Vocals']], 'segmented__item',
    (id) => update({ focus: id }, true));
  const renderCalm = radioGroup($('calm'), CHOICES.calmAfter.map((m) => [m, m ? `${m} min` : 'Off']), 'chip',
    (m) => update({ calmAfter: m }, true));
  const renderMemory = radioGroup($('memory'), [['off', 'Off'], ['song', 'This song'], ['artist', 'Artist']], 'segmented__item',
    (scope) => setMemory(scope));

  // ---------------------------------------------------------------------------
  // Switches and buttons
  function bindSwitch(id, key) {
    $(id).addEventListener('click', () => update({ [key]: !s[key] }, true));
  }
  bindSwitch('power', 'enabled');
  bindSwitch('bassMono', 'bassMono');
  bindSwitch('stereoOrbit', 'stereoOrbit');

  $('reset').addEventListener('click', () => update(Object.assign({ preset: 'classic' }, stripLabel(PRESETS.classic)), true));
  $('hintClose').addEventListener('click', () => { update({ headphoneHintDismissed: true }, true); $('power').focus(); });
  $('welcome').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') }));

  // Tap tempo: the average of the last few taps; a pause of 2 s starts over.
  let taps = [];
  $('tap').addEventListener('click', () => {
    const now = performance.now();
    if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
    taps.push(now);
    if (taps.length > 8) taps.shift();
    if (taps.length >= 2) {
      const span = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
      update({ tempoSync: 'tap', bpm: round(Math.min(LIMITS.bpm.max, Math.max(LIMITS.bpm.min, 60000 / span)), 0.1) });
    }
    $('tap').classList.remove('is-pulse');
    void $('tap').offsetWidth;
    $('tap').classList.add('is-pulse');
  });

  // ---------------------------------------------------------------------------
  // Theme
  const themeButtons = [...document.querySelectorAll('.theme__btn')];
  themeButtons.forEach((b) => b.addEventListener('click', () => update({ theme: b.dataset.id }, true)));
  $('theme').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = themeButtons.findIndex((b) => b.dataset.id === s.theme);
    const next = themeButtons[(i + step + themeButtons.length) % themeButtons.length];
    next.focus();
    update({ theme: next.dataset.id }, true);
  });
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  darkQuery.addEventListener('change', () => applyTheme());
  let vizColors = null;
  function applyTheme() {
    const resolved = s.theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : s.theme;
    document.documentElement.dataset.theme = resolved;
    themeButtons.forEach((b) => {
      const on = b.dataset.id === s.theme;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    vizColors = { line: v('--viz-line'), ring: v('--viz-ring'), dot: v('--viz-dot'), dotText: v('--viz-dot-text'), accent: v('--accent') };
  }

  // ---------------------------------------------------------------------------
  // State and storage
  let pendingPatch = {};
  let writeTimer = null;

  /** Change settings now on screen, and write them shortly after. */
  function update(patch, now = false) {
    s = clampSettings(Object.assign({}, s, patch));
    s.preset = matchPreset(s);
    Object.assign(pendingPatch, patch);
    if ('preset' in patch || Object.keys(patch).some((k) => I.PRESET_KEYS.includes(k))) pendingPatch.preset = s.preset;
    render();
    clearTimeout(writeTimer);
    if (now) flush(); else writeTimer = setTimeout(flush, 60);
  }
  function flush() {
    clearTimeout(writeTimer);
    if (!Object.keys(pendingPatch).length) return;
    const write = planWrite(global, memory, active, pendingPatch);
    pendingPatch = {};
    if (write[STORAGE_KEY]) global = write[STORAGE_KEY];
    if (write[MEMORY_KEY]) memory = write[MEMORY_KEY];
    chrome.storage.local.set(write);
  }

  /** Recompute what the playing track uses from storage. */
  function resolve() {
    const r = resolveSettings(global, memory, status && status.track);
    active = { scope: r.scope, key: r.key };
    s = r.settings;
    s.preset = matchPreset(s);
  }

  function setMemory(scope) {
    const track = status && status.track;
    if (!track || !track.id) return;
    flush();
    const keys = memoryKeys(track);
    let m = Object.assign({}, memory);
    const label = [track.title, track.artist].filter(Boolean).join(' · ');
    if (scope === 'off') {
      // Forget whatever applies to this track (the artist entry too, if that was it).
      if (active.key) delete m[active.key];
      if (keys.song) delete m[keys.song];
    } else if (scope === 'song') {
      m = remember(m, keys.song, s, label);
    } else if (scope === 'artist' && keys.artist) {
      if (keys.song) delete m[keys.song];
      m = remember(m, keys.artist, s, track.artist);
    }
    memory = m;
    chrome.storage.local.set({ [MEMORY_KEY]: memory });
    resolve();
    render();
  }

  // ---------------------------------------------------------------------------
  // Render
  function render() {
    applyTheme();
    map.clearTrail();
    setSwitch('power', s.enabled);
    setSwitch('bassMono', s.bassMono);
    setSwitch('stereoOrbit', s.stereoOrbit);
    renderPresets(s.preset);
    renderPatterns(s.pattern);
    renderTempo(s.tempoSync);
    renderBars(s.barsPerTurn);
    renderFocus(s.focus);
    renderCalm(s.calmAfter);
    $('customTag').hidden = s.preset !== 'custom';

    for (const [key, def] of Object.entries(SLIDERS)) {
      const el = $(key);
      const lim = LIMITS[key];
      const inputVal = def.toInput ? def.toInput(s[key]) : s[key];
      if (document.activeElement !== el) el.value = inputVal;
      const pct = ((Number(el.value) - lim.min) / (lim.max - lim.min)) * 100;
      el.style.setProperty('--fill', pct + '%');
      const text = def.text(s[key]);
      $(key + 'Out').textContent = text;
      el.setAttribute('aria-valuetext', text);
    }

    // Movement section: speed, tempo bars, or a fixed direction.
    const point = s.pattern === 'point';
    $('tempoBlock').hidden = point;
    $('speedField').hidden = point || s.tempoSync !== 'off';
    $('barsField').hidden = point || s.tempoSync === 'off';
    $('azimuthField').hidden = !point;
    $('tap').hidden = s.tempoSync !== 'tap';
    renderTempoText();

    setDisabled('spread', !s.stereoOrbit || s.focus === 'vocals');
    $('stereoOrbit').disabled = s.focus === 'vocals';
    setDisabled('crossover', !s.bassMono);
    $('hint').hidden = !!s.headphoneHintDismissed;
    renderSong();
    renderStatus();
  }

  function renderTempoText() {
    let text = '';
    if (s.tempoSync === 'tap') {
      text = `${fmt(s.bpm)} BPM · ${fmt(round(turnSeconds(s, null), 0.1))} s`;
    } else if (s.tempoSync === 'auto') {
      const t = status && status.tempo;
      if (t && t.bpm) text = `${Math.round(t.bpm)} BPM · ${fmt(round(turnSeconds(s, t.bpm), 0.1))} s`;
      else text = status && status.state === 'running' ? 'Listening for the beat…' : 'Starts when a song plays';
    }
    $('tempoOut').textContent = text;
  }

  function renderSong() {
    const track = status && status.track;
    const has = !!(track && track.id);
    $('songName').textContent = has
      ? [track.title || 'Untitled', track.artist].filter(Boolean).join(' · ')
      : 'No song playing';
    $('songName').classList.toggle('is-empty', !has);
    renderMemory(active.scope || 'off', { off: !has, song: !has, artist: !has || !track.artist });
    $('songTag').hidden = !active.scope;
    $('songTag').textContent = active.scope === 'artist' ? 'Artist' : 'Saved';
    $('memoryHelp').textContent = !has ? 'Play a song to save settings for it.'
      : active.scope === 'song' ? 'Changes you make now are saved for this song.'
        : active.scope === 'artist' ? `Changes you make now are saved for every song by ${track.artist}.`
          : 'Save the current sound for this song or this artist. It loads by itself next time.';
  }

  function setSwitch(id, on) { $(id).setAttribute('aria-checked', String(!!on)); }
  function setDisabled(id, off) {
    $(id).disabled = off;
    $(id).closest('.field').classList.toggle('is-disabled', off);
  }

  // ---------------------------------------------------------------------------
  // Status of the active tab
  const SUPPORTED = /^https:\/\/(music|www)\.youtube\.com\//;
  let tabUrl = '';

  async function findTab() {
    const forced = new URLSearchParams(location.search).get('tab');   // used by tests
    if (forced) { tabId = Number(forced); const t = await chrome.tabs.get(tabId); tabUrl = t.url || ''; return; }
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = t ? t.id : null;
    tabUrl = (t && (t.url || t.pendingUrl)) || '';
  }

  async function poll() {
    const prevTrack = JSON.stringify(status && status.track);
    if (tabId == null || !SUPPORTED.test(tabUrl)) status = null;
    else {
      try {
        status = await chrome.tabs.sendMessage(tabId, { type: 'i8d:status' });
        statusAt = performance.now();
      } catch (e) {
        status = { state: 'not-injected' };
      }
    }
    if (JSON.stringify(status && status.track) !== prevTrack) { flush(); resolve(); render(); }
    else { renderStatus(); renderTempoText(); }
  }

  function renderStatus() {
    const el = $('status');
    const notice = $('notice');
    const action = $('noticeAction');
    let text, live = false, note = '', noteAction = null, error = false;

    if (!status) {
      text = s.enabled ? '8D is on' : '8D is off';
      note = 'Open YouTube Music or YouTube to hear 8D.';
      noteAction = ['Open YouTube Music', () => chrome.tabs.create({ url: 'https://music.youtube.com/' })];
    } else if (status.state === 'not-injected') {
      text = 'Not connected';
      note = 'This tab was open before 8D Infinity Audio was installed or updated.';
      noteAction = ['Reload tab', () => chrome.tabs.reload(tabId)];
    } else if (status.state === 'error') {
      text = 'Not connected';
      note = status.error || 'Could not connect to the player.';
      noteAction = ['Reload tab', () => chrome.tabs.reload(tabId)];
      error = true;
    } else if (!s.enabled) {
      text = '8D is off';
    } else if (status.state === 'waiting') {
      text = 'Waiting to start';
      note = 'Click anywhere on the YouTube page to start the audio.';
    } else if (status.state === 'no-video' || status.state === 'idle') {
      text = `8D is on. Play something on ${status.site}.`;
    } else if (status.calm && status.calm.factor > 1.001) {
      text = 'Calm mode: slowing down';
      live = true;
    } else {
      text = `Playing in 8D on ${status.site}`;
      live = true;
    }

    el.textContent = text;
    el.title = text;
    el.classList.toggle('is-live', live);
    notice.hidden = !note;
    notice.classList.toggle('is-error', error);
    $('noticeText').textContent = note;
    action.hidden = !noteAction;
    if (noteAction) { action.textContent = noteAction[0]; action.onclick = noteAction[1]; }
    $('vizWrap').classList.toggle('is-off', !s.enabled);
  }

  // ---------------------------------------------------------------------------
  // Sound map
  function currentTheta(now) {
    const m = status && status.motion;
    let theta;
    if (m && s.enabled) theta = m.theta + 2 * Math.PI * m.rate * ((now - statusAt) / 1000);
    else {
      const turn = turnSeconds(s, status && status.tempo && status.tempo.bpm);
      if (s.enabled && Number.isFinite(turn)) previewTheta += (2 * Math.PI / turn) * ((now - lastFrame) / 1000);
      theta = m ? m.theta : previewTheta;
    }
    lastFrame = now;
    return theta;
  }

  const map = new SoundMap($('viz'), {
    settings: () => s,
    theta: currentTheta,
    colors: () => vizColors,
    onChange: (patch, done) => { if (Object.keys(patch).length) update(patch, done); else flush(); },
    announce: (text) => { $('vizLive').textContent = text; },
  });

  function loop(now) {
    map.draw(now);
    if (reduceMotion) setTimeout(() => requestAnimationFrame(loop), 250);
    else requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------------------
  // Boot
  (async function init() {
    const res = await chrome.storage.local.get([STORAGE_KEY, MEMORY_KEY]);
    global = clampSettings(res[STORAGE_KEY] || {});
    memory = res[MEMORY_KEY] || {};
    resolve();
    $('power').disabled = false;
    $('app').setAttribute('aria-busy', 'false');
    render();
    await findTab();
    await poll();
    setInterval(poll, 500);
    const refresh = async () => { await findTab(); await poll(); };
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onUpdated.addListener((id, info) => { if (id === tabId || info.url) refresh(); });
    chrome.windows.onFocusChanged.addListener(refresh);
    requestAnimationFrame(loop);
  })();

  // Changes made elsewhere (player bar button and menu, shortcut, other windows).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || Object.keys(pendingPatch).length) return;
    if (!changes[STORAGE_KEY] && !changes[MEMORY_KEY]) return;
    if (changes[STORAGE_KEY]) global = clampSettings(changes[STORAGE_KEY].newValue || {});
    if (changes[MEMORY_KEY]) memory = changes[MEMORY_KEY].newValue || {};
    const before = JSON.stringify(s);
    resolve();
    if (JSON.stringify(s) !== before) render();
  });
})();
