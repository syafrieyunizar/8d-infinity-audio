/* 8D Infinity Audio: side panel. */
(function () {
  'use strict';
  const { STORAGE_KEY, PRESETS, PATTERNS, LIMITS, DEFAULTS, clampSettings, matchPreset, stripLabel, sourcePositions } = self.I8D;
  const $ = (id) => document.getElementById(id);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let s = Object.assign({}, DEFAULTS);
  let tabId = null;
  let status = null;          // last reply from the content script
  let statusAt = 0;           // performance.now() of that reply
  let previewTheta = 0;       // local motion when no tab is playing
  let lastFrame = performance.now();
  const trail = { left: [], right: [] };   // recent visualiser positions

  // ---------------------------------------------------------------------------
  // Slider definitions. Rotation speed is shown fast-to-the-right, so its
  // slider runs on the inverted value.
  const SLIDERS = {
    speed: {
      toInput: (v) => LIMITS.speed.max + LIMITS.speed.min - v,
      fromInput: (v) => LIMITS.speed.max + LIMITS.speed.min - v,
      text: (v) => `${fmt(v)} s per turn`,
    },
    distance: { text: (v) => `${v.toFixed(1)} m` },
    room: { text: (v) => `${Math.round(v * 100)}%` },
    mix: { text: (v) => `${Math.round(v * 100)}%` },
    spread: { text: (v) => `${v}°` },
    crossover: { text: (v) => `${v} Hz` },
  };
  const round = (v, step) => +(Math.round(v / step) * step).toFixed(3);
  const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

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
  // Radio groups (presets and patterns), with arrow-key navigation.
  function radioGroup(container, items, cls, onPick) {
    const buttons = items.map(([id, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.setAttribute('role', 'radio');
      b.dataset.id = id;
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
      let n = keys[e.key] === 'first' ? 0 : keys[e.key] === 'last' ? buttons.length - 1
        : (Math.max(i, 0) + keys[e.key] + buttons.length) % buttons.length;
      buttons[n].focus();
      onPick(buttons[n].dataset.id);
    });
    return (selected) => {
      buttons.forEach((b, i) => {
        const on = b.dataset.id === selected;
        b.setAttribute('aria-checked', String(on));
        // Roving tabindex: the selected item (or the first) is the tab stop.
        b.tabIndex = on || (!buttons.some((x) => x.dataset.id === selected) && i === 0) ? 0 : -1;
      });
    };
  }

  const renderPresets = radioGroup($('presets'), Object.entries(PRESETS).map(([k, p]) => [k, p.label]), 'segmented__item',
    (id) => update(Object.assign({ preset: id }, stripLabel(PRESETS[id])), true));
  const renderPatterns = radioGroup($('patterns'), Object.entries(PATTERNS).map(([k, p]) => [k, p.label]), 'chip',
    (id) => update({ pattern: id }, true));

  // ---------------------------------------------------------------------------
  // Switches
  function bindSwitch(id, key) {
    $(id).addEventListener('click', () => update({ [key]: !s[key] }, true));
  }
  bindSwitch('power', 'enabled');
  bindSwitch('bassMono', 'bassMono');
  bindSwitch('stereoOrbit', 'stereoOrbit');

  // Theme: system, light or dark. The buttons are in the markup.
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
    vizColors = {
      head: v('--viz-head'), line: v('--viz-line'), ring: v('--viz-ring'),
      dot: v('--viz-dot'), dotText: v('--viz-dot-text'), accent: v('--accent'),
    };
  }

  $('reset').addEventListener('click', () => update(Object.assign({ preset: 'classic' }, stripLabel(PRESETS.classic)), true));
  $('hintClose').addEventListener('click', () => { update({ headphoneHintDismissed: true }, true); $('power').focus(); });

  // ---------------------------------------------------------------------------
  // State and storage
  let writeTimer = null;
  function update(patch, now = false) {
    s = clampSettings(Object.assign({}, s, patch));
    s.preset = matchPreset(s);
    render();
    clearTimeout(writeTimer);
    if (now) flush(); else writeTimer = setTimeout(flush, 60);
  }
  function flush() {
    clearTimeout(writeTimer);
    chrome.storage.local.set({ [STORAGE_KEY]: s });
  }

  function render() {
    applyTheme();
    // A new path starts from here; don't join it to the old one.
    trail.left.length = 0; trail.right.length = 0;
    setSwitch('power', s.enabled);
    setSwitch('bassMono', s.bassMono);
    setSwitch('stereoOrbit', s.stereoOrbit);
    renderPresets(s.preset);
    renderPatterns(s.pattern);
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
    setDisabled('spread', !s.stereoOrbit);
    setDisabled('crossover', !s.bassMono);
    $('hint').hidden = !!s.headphoneHintDismissed;
    renderStatus();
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
    if (tabId == null || !SUPPORTED.test(tabUrl)) { status = null; renderStatus(); return; }
    try {
      status = await chrome.tabs.sendMessage(tabId, { type: 'i8d:status' });
      statusAt = performance.now();
    } catch (e) {
      status = { state: 'not-injected' };
    }
    renderStatus();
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
  // Visualiser
  const canvas = $('viz');
  const g = canvas.getContext('2d');
  const TRAIL = 48;

  function currentTheta(now) {
    const m = status && status.motion;
    if (m && s.enabled) return m.theta + 2 * Math.PI * m.rate * ((now - statusAt) / 1000);
    if (s.enabled) previewTheta += (2 * Math.PI / s.speed) * ((now - lastFrame) / 1000);
    return m ? m.theta : previewTheta;
  }

  function draw(now) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    const cx = w / 2, cy = h / 2 + 6;
    // Radial map: distance is measured from the edge of the head, so even
    // close sources stay clear of it. 3.4 m reaches the edge of the panel.
    const HEAD = 14, CLEAR = HEAD + 10;
    const k = (h / 2 - 14 - CLEAR) / 3.4;
    const toPx = (p) => {
      const r = Math.hypot(p.x, p.z);
      if (r < 1e-6) return { x: cx, y: cy - CLEAR };
      const pr = CLEAR + r * k;
      return { x: cx + (p.x / r) * pr, y: cy + (p.z / r) * pr };
    };
    const theta = currentTheta(now);
    lastFrame = now;
    const pos = sourcePositions(s, theta);

    // Distance ring
    g.strokeStyle = vizColors.ring;
    g.setLineDash([2, 4]);
    g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, CLEAR + s.distance * k, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);

    // Head: nose points to the front (up), ears left and right.
    g.fillStyle = vizColors.head;
    g.strokeStyle = vizColors.line;
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx - 4, cy - HEAD + 1); g.lineTo(cx, cy - HEAD - 5); g.lineTo(cx + 4, cy - HEAD + 1); g.stroke();
    g.beginPath(); g.ellipse(cx - HEAD - 1, cy, 2.5, 5, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.ellipse(cx + HEAD + 1, cy, 2.5, 5, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.arc(cx, cy, HEAD, 0, Math.PI * 2); g.fill(); g.stroke();

    const sources = s.stereoOrbit && s.spread > 0 ? ['left', 'right'] : ['left'];
    for (const key of sources) {
      const p = toPx(pos[key]);
      const t = trail[key];
      if (s.enabled && !reduceMotion) { t.push(p); if (t.length > TRAIL) t.shift(); } else t.length = 0;
      for (let i = 1; i < t.length; i++) {
        g.globalAlpha = i / t.length;
        g.strokeStyle = vizColors.accent;
        g.lineWidth = 3;
        g.lineCap = 'round';
        g.beginPath(); g.moveTo(t[i - 1].x, t[i - 1].y); g.lineTo(t[i].x, t[i].y); g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = vizColors.dot;
      g.beginPath(); g.arc(p.x, p.y, 8, 0, Math.PI * 2); g.fill();
      if (sources.length === 2) {
        g.fillStyle = vizColors.dotText;
        g.font = "500 10px 'Sometype Mono', monospace";
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(key === 'left' ? 'L' : 'R', p.x, p.y + 0.5);
      }
    }
  }

  function loop(now) {
    draw(now);
    if (reduceMotion) setTimeout(() => requestAnimationFrame(loop), 250);
    else requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------------------
  // Boot
  (async function init() {
    const res = await chrome.storage.local.get(STORAGE_KEY);
    s = clampSettings(res[STORAGE_KEY] || {});
    s.preset = matchPreset(s);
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

  // Changes made elsewhere (player bar button, Alt+8).
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    const next = clampSettings(changes[STORAGE_KEY].newValue || {});
    next.preset = matchPreset(next);
    if (JSON.stringify(next) !== JSON.stringify(s)) { s = next; render(); }
  });
})();
