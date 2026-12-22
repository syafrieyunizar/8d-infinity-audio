/* 8D Infinity Audio: side panel. */
(function () {
  'use strict';
  const I = self.I8D;
  const { STORAGE_KEY, PRESETS, PATTERNS, LIMITS, DEFAULTS, CHOICES, clampSettings, matchPreset, stripLabel,
    turnSeconds, patternPoint, pick, SoundMap, UndoStack } = I;
  const $ = (id) => document.getElementById(id);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let global = Object.assign({}, DEFAULTS);   // stored settings
  let s = Object.assign({}, DEFAULTS);         // global settings plus the matched preset
  let tabId = null;
  let status = null;          // last reply from the content script
  let statusAt = 0;           // performance.now() of that reply
  let previewTheta = 0;       // local motion when no tab is playing
  let lastFrame = performance.now();

  // ---------------------------------------------------------------------------
  // Sliders. Words on screen, exact values in the tooltip and for screen
  // readers. Speed is fast-to-the-right, so its slider runs on the inverted value.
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
    mix: { text: (v) => `${Math.round(v * 100)}%` },
    spread: { text: (v) => `${v}°` },
    crossover: { text: (v) => `${v} Hz` },
  };

  for (const [key, def] of Object.entries(SLIDERS)) {
    const el = $(key);
    const lim = LIMITS[key];
    el.min = lim.min; el.max = lim.max; el.step = lim.step;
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
    const buttons = items.map(([id, label, icon]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.setAttribute('role', 'radio');
      b.dataset.id = String(id);
      b.textContent = label;
      if (icon) b.insertAdjacentHTML('afterbegin', icon);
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

  /** Icon for a movement: its real path from above, with the listener as a dot. */
  function moveIcon(id) {
    const at = (t) => { const p = patternPoint(id, t); return `${(12 + p.x * 9).toFixed(1)} ${(12 + p.z * 9).toFixed(1)}`; };
    const pts = [];
    for (let i = 0; i <= 48; i++) pts.push(at((i / 48) * 2 * Math.PI));
    const path = PATTERNS[id].fixed ? '<circle class="dot" cx="12" cy="3.5" r="2.5"/>' : `<path d="M${pts.join('L')}"/>`;
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${path}<circle class="dot" cx="12" cy="12" r="1.5"/></svg>`;
  }

  const renderPresets = radioGroup($('presets'), Object.entries(PRESETS).map(([k, p]) => [k, p.label]), 'segmented__item',
    (id) => update(Object.assign({ preset: id }, stripLabel(PRESETS[id])), true));
  const renderPatterns = radioGroup($('patterns'), Object.entries(PATTERNS).map(([k, p]) => [k, p.label, moveIcon(k)]), 'chip move',
    (id) => update({ pattern: id }, true));
  // Fixed places for Stay, laid out as seen from above.
  const DIRECTIONS = [[-45, 'Front left'], [0, 'Front'], [45, 'Front right'], [-90, 'Left'], [90, 'Right'], [-135, 'Back left'], [180, 'Behind'], [135, 'Back right']];
  const LEVELS = [[45, 'Above'], [0, 'Ear level'], [-45, 'Below']];
  const nearest = (list, v, turn = Infinity) => list.reduce((best, [d]) => {
    const off = (x) => Math.min(Math.abs(x - v), turn - Math.abs(x - v));
    return off(d) < off(best) ? d : best;
  }, list[0][0]);
  const renderDirection = radioGroup($('direction'), DIRECTIONS, 'chip', (azimuth) => update({ azimuth }, true));
  const renderLevel = radioGroup($('level'), LEVELS, 'chip', (elevation) => update({ elevation }, true));

  const renderTempo = radioGroup($('tempoSync'), [['off', 'Off'], ['auto', 'Auto'], ['tap', 'Tap']], 'segmented__item',
    (id) => update({ tempoSync: id }, true));
  const renderBars = radioGroup($('bars'), CHOICES.barsPerTurn.map((n) => [n, n === 1 ? '1 bar' : `${n} bars`]), 'chip',
    (n) => update({ barsPerTurn: n }, true));
  const renderFocus = radioGroup($('focus'), [['all', 'Whole song'], ['vocals', 'Vocals']], 'segmented__item',
    (id) => update({ focus: id }, true));
  const renderCalm = radioGroup($('calm'), CHOICES.calmAfter.map((m) => [m, m ? `${m} min` : 'Off']), 'chip',
    (m) => update({ calmAfter: m }, true));

  // ---------------------------------------------------------------------------
  // Switches and buttons
  function bindSwitch(id, key) {
    $(id).addEventListener('click', () => update({ [key]: !s[key] }, true));
  }
  bindSwitch('power', 'enabled');
  bindSwitch('bassMono', 'bassMono');
  bindSwitch('stereoOrbit', 'stereoOrbit');

  $('reset').addEventListener('click', () => update(pick(DEFAULTS, UNDO_KEYS), true));
  $('undo').addEventListener('click', undo);
  $('resetView').addEventListener('click', () => { map.resetView(); $('viz').focus(); });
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
    vizColors = { ring: v('--viz-ring'), label: v('--text-muted'), accent: v('--accent'), ballLight: v('--viz-ball-light'), ballDark: v('--viz-ball-dark'), dark: resolved === 'dark' };
  }

  // ---------------------------------------------------------------------------
  // State and storage
  let pendingPatch = {};
  let writeTimer = null;

  // Undo covers the sound, not on/off or the theme.
  const UNDO_KEYS = I.PRESET_KEYS.concat(['style', 'focus', 'azimuth', 'elevation', 'tempoSync', 'barsPerTurn', 'bpm', 'calmAfter']);
  const history = new UndoStack();
  addEventListener('pointerdown', () => history.press(performance.now()), true);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => history.release(), true);

  function undo() {
    const step = history.pop();
    if (!step) return;
    apply(step, true);
    $('vizLive').textContent = 'Undone';
  }

  /** Change settings, as an undo step. `merge`: may continue the step before it. */
  function update(patch, now = false, merge = !now) {
    const before = pick(s, UNDO_KEYS);
    const after = pick(clampSettings(Object.assign({}, s, patch)), UNDO_KEYS);
    history.record(before, after, Object.keys(patch).join(), merge, performance.now());
    apply(patch, now);
  }

  /** Show settings now, and write them shortly after. */
  function apply(patch, now) {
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
    global = clampSettings(Object.assign({}, global, pendingPatch));
    pendingPatch = {};
    chrome.storage.local.set({ [STORAGE_KEY]: global });
  }

  /** Recompute the shown settings from storage. */
  function resolve() {
    s = Object.assign({}, global);
    s.preset = matchPreset(s);
  }

  // ---------------------------------------------------------------------------
  // Render
  function render() {
    applyTheme();
    map.clearTrail();
    setSwitch('power', s.enabled);
    setSwitch('bassMono', s.bassMono);
    setSwitch('stereoOrbit', s.stereoOrbit);
    renderPresets(s.style);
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
      el.title = text;
      el.setAttribute('aria-valuetext', text);
    }

    // Adjust shows speed, or a place when the sound stays still.
    const point = s.pattern === 'point';
    const synced = s.tempoSync !== 'off';
    const pair = I.effectiveSpread(s) > 0;
    $('tempoBlock').hidden = point;
    $('speedField').hidden = point;
    setDisabled('speed', synced);
    $('speedOut').textContent = synced ? 'Follows the beat' : '';
    $('barsField').hidden = point || !synced;
    $('heightField').hidden = point;
    $('placeField').hidden = !point;
    renderDirection(nearest(DIRECTIONS, s.azimuth, 360));
    renderLevel(nearest(LEVELS, s.elevation));
    const ball = pair ? 'L or R' : 'the ball';
    $('vizHelp').textContent = `Drag ${ball} to ${point ? 'place the sound' : pair ? 'change distance and width' : 'change distance'}. Drag elsewhere to turn the view.`;
    $('undo').setAttribute('aria-disabled', String(history.empty));
    $('tap').hidden = s.tempoSync !== 'tap';
    renderTempoText();

    setDisabled('spread', !s.stereoOrbit || s.focus === 'vocals');
    $('stereoOrbit').disabled = s.focus === 'vocals';
    setDisabled('crossover', !s.bassMono);
    $('hint').hidden = !!s.headphoneHintDismissed;
    renderStatus();
  }

  function renderTempoText() {
    let text = '';
    if (s.tempoSync === 'tap') {
      text = `${Math.round(s.bpm)} BPM`;
    } else if (s.tempoSync === 'auto') {
      const t = status && status.tempo;
      if (t && t.bpm) text = `${Math.round(t.bpm)} BPM`;
      else text = status && status.state === 'running' ? 'Listening for the beat…' : 'Starts when a song plays';
    }
    $('tempoOut').textContent = text;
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
    if (tabId == null || !SUPPORTED.test(tabUrl)) status = null;
    else {
      try {
        status = await chrome.tabs.sendMessage(tabId, { type: 'i8d:status' });
        statusAt = performance.now();
      } catch (e) {
        status = { state: 'not-injected' };
      }
    }
    renderStatus(); renderTempoText();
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
    onChange: (patch, done) => { if (Object.keys(patch).length) update(patch, done, true); else flush(); },
    onView: (turned) => { $('resetView').hidden = !turned; },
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
    const res = await chrome.storage.local.get(STORAGE_KEY);
    global = clampSettings(res[STORAGE_KEY] || {});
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
    if (!changes[STORAGE_KEY]) return;
    global = clampSettings(changes[STORAGE_KEY].newValue || {});
    const before = s;
    resolve();
    history.record(pick(before, UNDO_KEYS), pick(s, UNDO_KEYS), '', false, performance.now());
    if (JSON.stringify(s) !== JSON.stringify(before)) render();
  });
})();
