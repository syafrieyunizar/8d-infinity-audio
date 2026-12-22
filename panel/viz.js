/*
 * 8D Infinity Audio: sound map.
 * Top-down view with the listener (the extension logo) in the middle and the
 * L and R sources around it. Optionally editable:
 *   - drag L or R further or closer: distance
 *   - drag L or R towards or away from the other: stereo width
 *   - click or drag elsewhere: place the sound, only while the pattern is
 *     Point ("Stay"), so a stray click never stops the movement
 *   - keyboard: up/down distance, left/right width (or direction in Point)
 */
(function (root) {
  'use strict';
  const { LIMITS, sourcePositions, patternPoint, effectiveSpread } = root.I8D;
  const TRAIL = 48;
  const LOGO = 30;              // logo size, px
  const CLEAR = LOGO / 2 + 12;  // sources never come closer than this, px
  const HIT = 16;               // grab radius around a still dot, px
  const HIT_MOVING = 24;        // and around a moving one

  const deg = (r) => (r * 180) / Math.PI;
  const wrap = (a) => ((a + 540) % 360) - 180;
  const clamp = (v, lim) => Math.min(lim.max, Math.max(lim.min, v));
  const snap = (v, step) => +(Math.round(v / step) * step).toFixed(3);

  class SoundMap {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} o
     * @param {() => object} o.settings   current settings
     * @param {(now:number) => number} o.theta   motion angle now
     * @param {() => object} o.colors     theme colours
     * @param {(patch:object, done:boolean) => void} [o.onChange]  editable when given
     * @param {boolean} [o.placeAnywhere]  clicking places the sound in every pattern
     * @param {(text:string) => void} [o.announce]  screen reader feedback
     */
    constructor(canvas, o) {
      this.canvas = canvas;
      this.g = canvas.getContext('2d');
      this.o = o;
      this.trail = { left: [], right: [] };
      this.dots = {};
      this.geo = null;
      this.drag = null;
      this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.logo = new Image();
      this.logo.src = o.logo || '../icons/logo-256.png';
      if (o.onChange) this.bindInput();
    }

    clearTrail() { this.trail.left.length = 0; this.trail.right.length = 0; }

    // ---- Geometry -----------------------------------------------------------
    /** Metres around the listener to pixels; distance counts from the logo's edge. */
    toPx(p) {
      const { cx, cy, k } = this.geo;
      const r = Math.hypot(p.x, p.z);
      if (r < 1e-6) return { x: cx, y: cy - CLEAR };
      const pr = CLEAR + r * k;
      return { x: cx + (p.x / r) * pr, y: cy + (p.z / r) * pr };
    }

    /** Pixels to polar: metres from the listener and azimuth in degrees (0 = front, + = right). */
    fromPx(x, y) {
      const { cx, cy, k } = this.geo;
      const dx = x - cx, dy = y - cy;
      return { metres: Math.max(0, (Math.hypot(dx, dy) - CLEAR) / k), azimuth: deg(Math.atan2(dx, -dy)) };
    }

    // ---- Drawing ------------------------------------------------------------
    draw(now) {
      const { canvas, g } = this;
      const s = this.o.settings();
      const c = this.o.colors();
      if (!s || !c) return;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;   // not laid out yet, or hidden
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      const cx = w / 2, cy = h / 2 + 6;
      const k = (Math.min(h / 2, w / 2) - 16 - CLEAR) / 3.4;
      this.geo = { cx, cy, k };
      const theta = this.o.theta(now);
      this.theta = theta;
      const pos = sourcePositions(s, theta);

      // Distance ring
      g.strokeStyle = c.ring;
      g.setLineDash([2, 4]);
      g.lineWidth = 1;
      g.beginPath(); g.arc(cx, cy, CLEAR + s.distance * k, 0, Math.PI * 2); g.stroke();
      g.setLineDash([]);

      // Listener: the extension logo, with a small mark for the front.
      g.fillStyle = c.line;
      g.beginPath(); g.moveTo(cx - 4, cy - LOGO / 2 - 4); g.lineTo(cx, cy - LOGO / 2 - 9); g.lineTo(cx + 4, cy - LOGO / 2 - 4); g.closePath(); g.fill();
      if (this.logo.complete && this.logo.naturalWidth) {
        g.save();
        g.beginPath();
        g.roundRect(cx - LOGO / 2, cy - LOGO / 2, LOGO, LOGO, 8);
        g.clip();
        g.drawImage(this.logo, cx - LOGO / 2, cy - LOGO / 2, LOGO, LOGO);
        g.restore();
        g.strokeStyle = c.ring;
        g.lineWidth = 1;
        g.beginPath(); g.roundRect(cx - LOGO / 2, cy - LOGO / 2, LOGO, LOGO, 8); g.stroke();
      }

      const two = effectiveSpread(s) > 0;
      const keys = two ? ['left', 'right'] : ['left'];
      this.dots = {};
      for (const key of keys) {
        const p = this.toPx(pos[key]);
        // Higher sources are drawn a little larger.
        const r = 8 + Math.max(-2, Math.min(4, pos[key].y * 1.6));
        this.dots[key] = { x: p.x, y: p.y, r };
        const t = this.trail[key];
        if (s.enabled && !this.reduceMotion && !this.drag) { t.push(p); if (t.length > TRAIL) t.shift(); } else t.length = 0;
        g.strokeStyle = c.accent;
        g.lineWidth = 3;
        g.lineCap = 'round';
        for (let i = 1; i < t.length; i++) {
          g.globalAlpha = i / t.length;
          g.beginPath(); g.moveTo(t[i - 1].x, t[i - 1].y); g.lineTo(t[i].x, t[i].y); g.stroke();
        }
        g.globalAlpha = 1;
        const active = (this.drag && this.drag.key === key) || this.hover === key;
        if (active) {
          g.strokeStyle = c.accent;
          g.lineWidth = 2;
          g.beginPath(); g.arc(p.x, p.y, r + 4, 0, Math.PI * 2); g.stroke();
        }
        g.fillStyle = c.dot;
        g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.fill();
        if (two) {
          g.fillStyle = c.dotText;
          g.font = "500 10px 'Sometype Mono', monospace";
          g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(key === 'left' ? 'L' : 'R', p.x, p.y + 0.5);
        }
      }
    }

    // ---- Editing ------------------------------------------------------------
    canPlace() { return !!this.o.placeAnywhere || this.o.settings().pattern === 'point'; }

    hit(x, y) {
      const reach = this.canPlace() ? HIT : HIT_MOVING;
      let best = null, bestD = reach;
      for (const [key, d] of Object.entries(this.dots)) {
        const dist = Math.hypot(x - d.x, y - d.y);
        if (dist <= Math.max(reach, d.r + 6) && dist < bestD + 6) { best = key; bestD = dist; }
      }
      return best;
    }

    /** Settings patch for a dot dragged to (x, y). */
    dragDot(x, y) {
      const s = this.o.settings();
      const { metres, azimuth } = this.fromPx(x, y);
      const centre = patternPoint(s.pattern, this.theta, s);
      const scale = Math.max(0.3, Math.hypot(centre.x, centre.z));
      const patch = { distance: snap(clamp(metres / scale, LIMITS.distance), LIMITS.distance.step) };
      if (effectiveSpread(s) > 0 || (s.stereoOrbit && s.focus !== 'vocals')) {
        const centreAz = deg(Math.atan2(centre.x, -centre.z));
        patch.spread = snap(clamp(2 * Math.abs(wrap(azimuth - centreAz)), LIMITS.spread), LIMITS.spread.step);
      } else if (s.pattern === 'point') {
        patch.azimuth = Math.round(azimuth);
      }
      return patch;
    }

    /** Settings patch for placing the sound at (x, y). */
    place(x, y) {
      const { metres, azimuth } = this.fromPx(x, y);
      return {
        pattern: 'point',
        azimuth: Math.round(azimuth),
        distance: snap(clamp(metres, LIMITS.distance), LIMITS.distance.step),
      };
    }

    bindInput() {
      const cv = this.canvas;
      const at = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      cv.addEventListener('pointerdown', (e) => {
        if (!this.geo || e.button !== 0) return;
        const p = at(e);
        const key = this.hit(p.x, p.y);
        if (!key && !this.canPlace()) return;
        this.drag = { key, id: e.pointerId };
        cv.setPointerCapture(e.pointerId);
        cv.classList.add('is-dragging');
        this.clearTrail();
        this.o.onChange(key ? this.dragDot(p.x, p.y) : this.place(p.x, p.y), false);
        e.preventDefault();
      });
      cv.addEventListener('pointermove', (e) => {
        if (!this.geo) return;
        const p = at(e);
        if (this.drag && this.drag.id === e.pointerId) {
          this.o.onChange(this.drag.key ? this.dragDot(p.x, p.y) : this.place(p.x, p.y), false);
        } else {
          this.hover = this.hit(p.x, p.y);
          cv.style.cursor = this.hover ? 'grab' : this.canPlace() ? 'crosshair' : 'default';
        }
      });
      const end = (e) => {
        if (!this.drag || this.drag.id !== e.pointerId) return;
        this.drag = null;
        cv.classList.remove('is-dragging');
        this.o.onChange({}, true);
        this.announce();
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('pointerleave', () => { if (!this.drag) this.hover = null; });

      cv.addEventListener('keydown', (e) => {
        const s = this.o.settings();
        const big = e.shiftKey ? 3 : 1;
        let patch = null;
        if (e.key === 'ArrowUp') patch = { distance: snap(clamp(s.distance + 0.1 * big, LIMITS.distance), 0.1) };
        else if (e.key === 'ArrowDown') patch = { distance: snap(clamp(s.distance - 0.1 * big, LIMITS.distance), 0.1) };
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const dir = e.key === 'ArrowRight' ? 1 : -1;
          if (s.pattern === 'point' && effectiveSpread(s) === 0) patch = { azimuth: wrap(s.azimuth + 15 * dir * big) };
          else patch = { spread: clamp(s.spread + 5 * dir * big, LIMITS.spread) };
        }
        if (!patch) return;
        e.preventDefault();
        this.o.onChange(patch, true);
        this.announce();
      });
    }

    announce() {
      if (!this.o.announce) return;
      const s = this.o.settings();
      const parts = [`Distance ${s.distance.toFixed(1)} metres`];
      if (effectiveSpread(s) > 0) parts.push(`width ${s.spread} degrees`);
      if (s.pattern === 'point') parts.push(`direction ${describe(s.azimuth)}`);
      this.o.announce(parts.join(', '));
    }
  }

  /** Azimuth in words: "front", "back left"... */
  const WORDS = ['front', 'front right', 'right', 'back right', 'behind', 'back left', 'left', 'front left'];
  const describe = (az) => WORDS[Math.round((wrap(az) + 360) / 45) % 8];

  root.I8D.SoundMap = SoundMap;
  root.I8D.describeAzimuth = describe;
})(typeof self !== 'undefined' ? self : globalThis);
