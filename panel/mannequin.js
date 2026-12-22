/*
 * 8D Infinity Audio: the 3D listener.
 * A head-and-shoulders mannequin with headphones, ray marched in WebGL. It is
 * drawn into a still picture only when the view or theme changes, so the
 * moving sound map costs almost nothing on top.
 * World axes match Web Audio: +x right, +y up, -z front. The head's centre is
 * the origin.
 */
(function (root) {
  'use strict';
  const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }';
  const FRAG = `
precision highp float;
uniform vec2 centre;                 // projected target, px from the bottom left
uniform float scale, dist, dark;     // px per unit, camera distance, theme
uniform vec3 right, up, back, target;

float ell(vec3 p, vec3 r) { float k = length(p / r); return k * (k - 1.) / length(p / (r * r)); }
float cap(vec3 p, vec3 a, vec3 b, float r) { vec3 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0., 1.)) - r; }
float blend(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }

float body(vec3 p) {
  vec3 q = vec3(abs(p.x), p.yz);
  float d = ell(p - vec3(0., .05, .02), vec3(.31, .37, .36));                                   // skull
  d = blend(d, ell(p - vec3(0., -.16, -.07), vec3(.22, .26, .25)), .14);                        // jaw
  d = blend(d, cap(p, vec3(0., .02, -.32), vec3(0., -.08, -.365), .03), .05);                   // nose
  d = blend(d, -blend(-d, ell(q - vec3(.115, .03, -.345), vec3(.075, .045, .05)), .04), .02);   // eye sockets
  d = min(d, cap(p, vec3(0., -.3, .05), vec3(0., -.6, .07), .12) + .007 * sin(p.y * 70.));      // ringed neck
  float t = ell(p - vec3(0., -.98, .05), vec3(.42, .4, .25));
  t = blend(t, cap(q, vec3(0., -.68, .06), vec3(.36, -.75, .04), .1), .16);
  d = min(d, t);                                                                                // chest
  d = min(d, length(q - vec3(.53, -.78, .03)) - .14);                                           // shoulder joint
  d = min(d, cap(q, vec3(.57, -.92, .03), vec3(.62, -1.4, .02), .1));                           // upper arm
  return d;
}
float phones(vec3 p) {
  vec3 q = vec3(abs(p.x), p.yz);
  float cup = ell(q - vec3(.35, -.03, 0.), vec3(.08, .16, .15));
  float band = max(length(vec2(length(p.xy - vec2(0., .02)) - .42, p.z)) - .032, -p.y);
  return min(cup, band);
}
float map(vec3 p) { return min(body(p), phones(p)); }

void main() {
  vec2 s = (gl_FragCoord.xy - centre) / scale;
  vec3 ro = target + back * dist, rd = normalize(right * s.x + up * s.y - back * dist);
  gl_FragColor = vec4(0.);
  vec3 oc = ro - vec3(0., -.5, 0.);                 // skip rays that miss the figure
  float b = dot(oc, rd), disc = b * b - dot(oc, oc) + 1.2;
  if (disc < 0.) return;
  float t = -b - sqrt(disc), end = -b + sqrt(disc), d = 1.;
  for (int i = 0; i < 110; i++) { d = map(ro + rd * t); if (d < .0015 || t > end) break; t += d * .8; }
  if (d >= .01 || t > end) return;
  vec3 p = ro + rd * t;
  vec2 e = vec2(.002, 0.);
  vec3 n = normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx)));
  vec3 key = normalize(-right * .5 + up * .8 + back * .6);          // the light follows the view
  float lit = .5 + .5 * dot(n, key);
  float shine = pow(max(dot(reflect(rd, n), key), 0.), 24.);
  float rim = pow(clamp(1. + dot(n, rd), 0., 1.), 3.);
  vec3 c;
  if (phones(p) < body(p)) {
    c = mix(mix(vec3(.05), vec3(.27), lit), mix(vec3(.1, .1, .13), vec3(.34, .35, .42), lit), dark) + shine * .3 + rim * .25 * dark;
  } else {
    c = mix(mix(vec3(.47, .48, .53), vec3(.97), lit), mix(vec3(.12, .12, .16), vec3(.74, .75, .8), lit), dark) + shine * .12;
    c += rim * mix(-.28, .18, dark);
    if (abs(p.x) < .006) c -= .1;                                   // seam
  }
  float a = smoothstep(-1.2, -.85, p.y);                            // fades out below the chest
  gl_FragColor = vec4(clamp(c, 0., 1.) * a, a);
}`;

  class Mannequin {
    constructor() {
      this.canvas = document.createElement('canvas');
      const gl = this.gl = this.canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false });
      this.key = '';
      this.ok = !!gl && this.build(gl);
    }

    build(gl) {
      const prog = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        gl.attachShader(prog, sh);
      }
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('[8D Infinity Audio]', gl.getProgramInfoLog(prog)); return false; }
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const a = gl.getAttribLocation(prog, 'a');
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      this.u = (n) => gl.getUniformLocation(prog, n);
      return true;
    }

    /** Draw for this camera (see SoundMap.look) at w x h pixels, if anything changed. False without WebGL. */
    render(cam, w, h, px, dark) {
      const { gl, canvas, u } = this;
      if (!this.ok || gl.isContextLost()) { this.key = ''; return false; }
      const key = [w, h, px, dark, cam.yaw, cam.pitch, cam.cx, cam.cy, cam.scale].join();
      if (key === this.key) return true;
      this.key = key;
      canvas.width = w * px; canvas.height = h * px;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(u('centre'), cam.cx * px, (h - cam.cy) * px);
      gl.uniform1f(u('scale'), cam.scale * px);
      gl.uniform1f(u('dist'), cam.dist);
      gl.uniform1f(u('dark'), dark ? 1 : 0);
      for (const n of ['right', 'up', 'back', 'target']) gl.uniform3fv(u(n), cam[n]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    }
  }

  root.I8D.Mannequin = Mannequin;
})(typeof self !== 'undefined' ? self : globalThis);
