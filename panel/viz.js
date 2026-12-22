/*
 * 8D Infinity Audio: sound map.
 * A 3D view from behind and a little above the listener, with the L and R
 * sources around the head. Each source has a line down to its shadow on the
 * floor, which shows how high it is. Optionally editable:
 *   - drag empty space: turn the view (double-click: back to the start)
 *   - drag a source while it moves: distance and stereo width
 *   - drag a source that stays (Point): place it anywhere around the head
 *   - keyboard: up/down distance and left/right width, or height and
 *     direction in Point
 */
(function (root) {
  'use strict';
  const { LIMITS, sourcePositions, patternPoint, effectiveSpread, Mannequin } = root.I8D;
  const TRAIL = 48;
  const HIT = 18;               // grab radius around a still source, px
  const HIT_MOVING = 26;        // and around a moving one
  const VIEW = { yaw: 0, pitch: 28 };
  const PITCH = { min: 12, max: 80 };
  // Metres to world units (the head is about 0.75 tall): sources start clear of the head.
  const CLEAR = 0.6;
  const PER_METRE = 0.25;
  const FLOOR = -1;
  const DIST = 7;               // camera distance

  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
  const clamp = (v, lim) => Math.min(lim.max, Math.max(lim.min, v));
  const snap = (v, step) => +(Math.round(v / step) * step).toFixed(3);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  class SoundMap {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} o
     * @param {() => object} o.settings   current settings
     * @param {(now:number) => number} o.theta   motion angle now
     * @param {() => object} o.colors     theme colours, and `dark`
     * @param {(patch:object, done:boolean) => void} [o.onChange]  editable when given
     * @param {boolean} [o.placeAlways]  dragging places the source in every pattern
     * @param {(turned:boolean) => void} [o.onView]  the view left, or is back at, the start
     * @param {(text:string) => void} [o.announce]  screen reader feedback
     */
    constructor(canvas, o) {
      this.canvas = canvas;
      this.g = canvas.getContext('2d');
      this.o = o;
      this.view = Object.assign({}, VIEW);
      this.trail = { left: [], right: [] };
      this.dots = {};
      this.cam = null;
      this.drag = null;
      this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.figure = new Mannequin();
      if (o.onChange) this.bindInput();
    }

    clearTrail() { this.trail.left.length = 0; this.trail.right.length = 0; }

    setView(yaw, pitch) {
      this.view = { yaw: wrap(yaw), pitch: clamp(pitch, PITCH) };
      if (this.o.onView) this.o.onView(this.view.yaw !== VIEW.yaw || this.view.pitch !== VIEW.pitch);
    }
    resetView() { this.setView(VIEW.yaw, VIEW.pitch); }

    // ---- Camera -------------------------------------------------------------
    look(w, h) {
      const { yaw, pitch } = this.view;
      const a = rad(yaw), p = rad(pitch);
      return {
        yaw, pitch, dist: DIST,
        cx: w / 2, cy: h * 0.53, scale: Math.min(h / 2.95, w / 3.6),
        right: [Math.cos(a), 0, -Math.sin(a)],
        up: [-Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p)],
        back: [Math.sin(a) * Math.cos(p), Math.sin(p), Math.cos(a) * Math.cos(p)],
        side: [Math.sin(a), 0, Math.cos(a)],
        target: [0, -0.12, 0],
      };
    }

    /** World point to pixels; `size` is the perspective factor, `front` whether it is nearer than the listener. */
    project(q) {
      const c = this.cam;
      const v = [q[0] - c.target[0], q[1] - c.target[1], q[2] - c.target[2]];
      const size = c.dist / (c.dist - dot(v, c.back));
      return { x: c.cx + dot(v, c.right) * c.scale * size, y: c.cy - dot(v, c.up) * c.scale * size, size, front: dot(q, c.side) > 0 };
    }

    /** Ray from the camera through a pixel. */
    ray(x, y) {
      const c = this.cam;
      const u = (x - c.cx) / c.scale, v = (c.cy - y) / c.scale;
      const d = [0, 1, 2].map((i) => c.right[i] * u + c.up[i] * v - c.back[i] * c.dist);
      const len = Math.hypot(...d);
      return { o: [0, 1, 2].map((i) => c.target[i] + c.back[i] * c.dist), d: d.map((n) => n / len) };
    }

    /** Metres around the listener to world units. */
    toWorld(p) {
      const r = Math.hypot(p.x, p.y, p.z);
      if (r < 1e-6) return [0, 0, -CLEAR];
      const k = (CLEAR + r * PER_METRE) / r;
      return [p.x * k, p.y * k, p.z * k];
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
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      g.lineCap = 'round';

      this.cam = this.look(w, h);
      const theta = this.theta = this.o.theta(now);
      const pos = sourcePositions(s, theta);
      const fixed = s.pattern === 'point';
      const two = effectiveSpread(s) > 0;
      const keys = two ? ['left', 'right'] : ['left'];

      this.drawFloor(c);

      const items = keys.map((key) => {
        const q = this.toWorld(pos[key]);
        const t = this.trail[key];
        if (s.enabled && !fixed && !this.reduceMotion && !(this.drag && this.drag.key)) { t.push(q); if (t.length > TRAIL) t.shift(); } else t.length = 0;
        const p = this.project(q);
        this.dots[key] = { x: p.x, y: p.y, r: 9 * p.size };
        this.drawShadow(q, c);
        return { key, q, p, t };
      });
      if (!two) delete this.dots.right;

      // Back to front: what is behind the listener, the listener, the rest.
      const ring = CLEAR + s.distance * PER_METRE;
      for (const front of [false, true]) {
        if (front) {
          this.drawFigure(w, h, dpr, c);
          // Sources hidden by the listener still show through.
          for (const it of items) if (!it.p.front) this.drawBall(it, two, c, 0.5);
        }
        this.drawRing(ring, front, c);
        for (const it of items) this.drawTrail(it.t, front, c);
        for (const it of items.filter((i) => i.p.front === front).sort((a, b) => a.p.size - b.p.size)) this.drawSource(it, two, fixed, c);
      }
    }

    line(a, b) {
      const { g } = this;
      const p = this.project(a), q = this.project(b);
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
    }

    drawFloor(c) {
      const { g } = this;
      g.strokeStyle = c.ring;
      g.lineWidth = 1;
      const N = 4, STEP = 0.5, R = N * STEP;
      for (let i = -N; i <= N; i++) {
        for (let j = -N; j < N; j++) {
          const a = i * STEP, b = j * STEP;
          const fade = 1 - Math.hypot(a, b + STEP / 2) / R;
          if (fade <= 0) continue;
          g.globalAlpha = 0.45 * fade;
          this.line([a, FLOOR, b], [a, FLOOR, b + STEP]);
          this.line([b, FLOOR, a], [b + STEP, FLOOR, a]);
        }
      }
      g.globalAlpha = 1;
    }

    drawShadow(q, c) {
      const { g } = this;
      const p = this.project([q[0], FLOOR, q[2]]);
      const r = 9 * p.size;
      g.fillStyle = c.accent;
      g.globalAlpha = 0.35;
      g.beginPath(); g.ellipse(p.x, p.y, r, r * Math.sin(rad(this.view.pitch)), 0, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;
    }

    /** Circle at ear level, at the set distance, with the front marked. */
    drawRing(r, front, c) {
      const { g } = this;
      const at = (i) => [Math.sin((i / 96) * Math.PI * 2) * r, 0, -Math.cos((i / 96) * Math.PI * 2) * r];
      g.strokeStyle = c.ring;
      g.lineWidth = 1.25;
      for (let i = 0; i < 96; i += 2) if (this.project(at(i + 0.5)).front === front) this.line(at(i), at(i + 1));
      const label = this.project([0, 0, -r - 0.24]);
      if (label.front !== front) return;
      g.fillStyle = c.label;
      g.font = "500 11px 'Sometype Mono', monospace";
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('FRONT', label.x, label.y);
    }

    drawTrail(t, front, c) {
      const { g } = this;
      g.strokeStyle = c.accent;
      for (let i = 1; i < t.length; i++) {
        const p = this.project(t[i]);
        if (p.front !== front) continue;
        g.globalAlpha = i / t.length;
        g.lineWidth = 3 * p.size;
        this.line(t[i - 1], t[i]);
      }
      g.globalAlpha = 1;
    }

    drawSource({ key, q, p }, two, fixed, c) {
      const { g } = this;
      const r = this.dots[key].r;
      g.strokeStyle = c.accent;
      g.lineWidth = 1.5;
      g.globalAlpha = fixed ? 0.9 : 0.35;
      this.line(q, [q[0], FLOOR, q[2]]);
      g.globalAlpha = 1;
      if ((this.drag && this.drag.key === key) || this.hover === key) {
        g.lineWidth = 2;
        g.beginPath(); g.arc(p.x, p.y, r + 4, 0, Math.PI * 2); g.stroke();
      }
      this.drawBall({ key, p }, two, c, 1);
    }

    drawBall({ key, p }, two, c, alpha) {
      const { g } = this;
      const r = this.dots[key].r;
      g.globalAlpha = alpha;
      const ball = g.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, r * 0.1, p.x, p.y, r);
      ball.addColorStop(0, c.ballLight); ball.addColorStop(0.45, c.accent); ball.addColorStop(1, c.ballDark);
      g.fillStyle = ball;
      g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.fill();
      if (two) {
        g.fillStyle = '#fff';
        g.font = `500 ${Math.round(11 * p.size)}px 'Sometype Mono', monospace`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(key === 'left' ? 'L' : 'R', p.x, p.y + 0.5);
      }
      g.globalAlpha = 1;
    }

    drawFigure(w, h, dpr, c) {
      const { g } = this;
      // Extra pixels for smooth edges, except while the view is turning.
      const px = dpr * (this.drag && !this.drag.key ? 1 : 2);
      if (this.figure.render(this.cam, w, h, px, c.dark)) {
        g.imageSmoothingQuality = 'high';
        g.drawImage(this.figure.canvas, 0, 0, w, h);
        return;
      }
      // No WebGL: a flat head and shoulders.
      const u = this.cam.scale, head = this.project([0, 0, 0]), chest = this.project([0, -0.95, 0]);
      g.fillStyle = c.ring;
      g.beginPath(); g.ellipse(chest.x, chest.y, 0.6 * u, 0.3 * u, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(head.x, head.y, 0.31 * u, 0.38 * u, 0, 0, Math.PI * 2); g.fill();
    }

    // ---- Editing ------------------------------------------------------------
    places() { return !!this.o.placeAlways || this.o.settings().pattern === 'point'; }

    hit(x, y) {
      let best = null, bestD = this.places() ? HIT : HIT_MOVING;
      for (const [key, d] of Object.entries(this.dots)) {
        const dist = Math.hypot(x - d.x, y - d.y);
        if (dist < bestD) { best = key; bestD = dist; }
      }
      return best;
    }

    /** Settings patch for a source dragged to (x, y), or null if the pointer is off the map. */
    dragSource(x, y) { return this.places() ? this.place(x, y) : this.stretch(x, y); }

    /** A moving source, dragged on its own horizontal plane: distance and width. */
    stretch(x, y) {
      const s = this.o.settings();
      const p = sourcePositions(s, this.theta)[this.drag.key];
      const level = this.toWorld(p)[1];
      const { o, d } = this.ray(x, y);
      const t = (level - o[1]) / d[1];
      if (!(t > 0)) return null;
      const wx = o[0] + d[0] * t, wz = o[2] + d[2] * t;
      const metres = Math.max(0, (Math.hypot(wx, level, wz) - CLEAR) / PER_METRE);
      const perDistance = Math.max(0.3, Math.hypot(p.x, p.y, p.z) / s.distance);
      const patch = { distance: snap(clamp(metres / perDistance, LIMITS.distance), LIMITS.distance.step) };
      if (s.stereoOrbit && s.focus !== 'vocals') {
        const centre = patternPoint(s.pattern, this.theta, s);
        const off = wrap(deg(Math.atan2(wx, -wz)) - deg(Math.atan2(centre.x, -centre.z)));
        patch.spread = snap(clamp(2 * Math.abs(off), LIMITS.spread), LIMITS.spread.step);
      }
      return patch;
    }

    /**
     * A still source, dragged over a sphere around the head. A pixel meets the
     * sphere twice; the source keeps to the near or far side it is on, and
     * changes side when the pointer goes over the edge and back.
     */
    place(x, y) {
      const s = this.o.settings(), drag = this.drag;
      const r = CLEAR + s.distance * PER_METRE;
      const { o, d } = this.ray(x, y);
      const b = dot(o, d), disc = b * b - dot(o, o) + r * r;
      if (disc < 0) drag.over = true;
      else if (drag.over) { drag.over = false; drag.near = !drag.near; }
      const t = -b + (disc < 0 ? 0 : drag.near ? -Math.sqrt(disc) : Math.sqrt(disc));
      const q = [0, 1, 2].map((i) => o[i] + d[i] * t);
      const half = (effectiveSpread(s) / 2) * (drag.key === 'left' ? 1 : -1);
      return {
        azimuth: Math.round(wrap(deg(Math.atan2(q[0], -q[2])) + half)),
        elevation: Math.round(clamp(deg(Math.asin(clamp(q[1] / Math.hypot(...q), { min: -1, max: 1 }))), LIMITS.elevation)),
      };
    }

    bindInput() {
      const cv = this.canvas;
      const at = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      const change = (p) => { const patch = this.dragSource(p.x, p.y); if (patch) this.o.onChange(patch, false); };
      cv.addEventListener('pointerdown', (e) => {
        if (!this.cam || e.button !== 0) return;
        const p = at(e);
        const key = this.hit(p.x, p.y);
        this.drag = { key, id: e.pointerId, x: p.x, y: p.y, moved: false };
        if (key) {
          const s = this.o.settings();
          const q = this.toWorld(sourcePositions(s, this.theta)[key]);
          const { o } = this.ray(p.x, p.y);
          this.drag.near = dot(q, o) > dot(q, q);   // on the side of the sphere that faces the camera
        }
        cv.setPointerCapture(e.pointerId);
        cv.classList.add('is-dragging');
      });
      cv.addEventListener('pointermove', (e) => {
        if (!this.cam) return;
        const p = at(e), drag = this.drag;
        if (!drag) {
          this.hover = this.hit(p.x, p.y);
          cv.style.cursor = this.hover ? 'grab' : 'move';
          return;
        }
        if (drag.id !== e.pointerId) return;
        // A click that wobbles a little is not a drag.
        if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < 3) return;
        drag.moved = true;
        if (drag.key) { change(p); return; }
        this.setView(this.view.yaw - (p.x - drag.x) * 0.6, this.view.pitch + (p.y - drag.y) * 0.4);
        drag.x = p.x; drag.y = p.y;
      });
      const end = (e) => {
        if (!this.drag || this.drag.id !== e.pointerId) return;
        const { key, moved } = this.drag;
        this.drag = null;
        cv.classList.remove('is-dragging');
        if (key && moved) { this.o.onChange({}, true); this.announce(); }
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('pointerleave', () => { if (!this.drag) this.hover = null; });
      cv.addEventListener('dblclick', (e) => { const p = at(e); if (!this.hit(p.x, p.y)) this.resetView(); });

      cv.addEventListener('keydown', (e) => {
        const s = this.o.settings();
        const big = e.shiftKey ? 3 : 1;
        const v = { ArrowUp: 1, ArrowDown: -1 }[e.key], h = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!v && !h) return;
        e.preventDefault();
        let patch;
        if (this.places()) {
          patch = v ? { elevation: clamp(s.elevation + 5 * v * big, LIMITS.elevation) } : { azimuth: wrap(s.azimuth + 5 * h * big) };
        } else {
          patch = v ? { distance: snap(clamp(s.distance + 0.1 * v * big, LIMITS.distance), 0.1) }
            : { spread: clamp(s.spread + 5 * h * big, LIMITS.spread) };
        }
        this.o.onChange(patch, true);
        this.announce();
      });
    }

    announce() {
      if (!this.o.announce) return;
      const s = this.o.settings();
      const parts = s.pattern === 'point' ? [describePlace(s)] : [`Distance ${s.distance.toFixed(1)} metres`];
      if (s.pattern !== 'point' && effectiveSpread(s) > 0) parts.push(`width ${s.spread} degrees`);
      this.o.announce(parts.join(', '));
    }
  }

  /** A fixed position in words: "front", "back left, above"... */
  const WORDS = ['front', 'front right', 'right', 'back right', 'behind', 'back left', 'left', 'front left'];
  function describePlace({ azimuth, elevation }) {
    const height = elevation > 22.5 ? ', above' : elevation < -22.5 ? ', below' : '';
    return WORDS[Math.round((wrap(azimuth) + 360) / 45) % 8] + height;
  }

  root.I8D.SoundMap = SoundMap;
  root.I8D.describePlace = describePlace;
})(typeof self !== 'undefined' ? self : globalThis);
