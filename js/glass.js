/* Mathspace — ガラスの粒 (WebGL2)
   うしろの景色を曲げて透かし、ふちに光を集める。黒い背景では「ふちだけが光る」のがガラスらしく見える。
   WebGL2 が使えないときは ok = false になり、blobs.js が 2D で描く。 */
window.MS = window.MS || {};
(function (MS) {
  'use strict';

  const RIM = 60; // ふちの点の数（20 点の輪郭を 3 倍になめらかにする）

  const VS = `#version 300 es
  layout(location=0) in vec2 aPos; layout(location=1) in vec2 aQ;
  uniform vec2 uRes; uniform float uMirror; // 0: ふつう、それ以外: この高さの床に映す
  out vec2 vQ; out vec2 vP;
  void main(){
    vec2 p = aPos; vQ = aQ;
    if (uMirror > 0.) p.y = 2. * uMirror - p.y;
    vP = p;
    gl_Position = vec4(p.x / uRes.x * 2. - 1., 1. - p.y / uRes.y * 2., 0., 1.);
  }`;

  const FS = `#version 300 es
  precision highp float;
  in vec2 vQ; in vec2 vP; out vec4 o;
  uniform sampler2D uScene; uniform vec2 uRes; uniform float uR, uAlpha, uMirror, uLift, uTint; uniform vec3 uCol;
  vec3 scene(vec2 p){ return texture(uScene, vec2(p.x / uRes.x, 1. - p.y / uRes.y)).rgb; }
  float box(vec2 p, vec2 c, vec2 h, float s){ vec2 d = abs(p - c) - h; return (1. - smoothstep(0., s, d.x)) * (1. - smoothstep(0., s, d.y)); }
  void main(){
    float t = length(vQ); if (t > 1.) discard;
    vec2 d = t > .0001 ? vQ / t : vec2(0.);
    float px = 1. / uR;                                  // 1pt の幅
    float aa = 1. - smoothstep(1. - 1.3 * px, 1., t);
    // まん中は平らで、ふちに近づくほど急に曲がるレンズ
    float bend = pow(t, 3.6);
    vec2 off = -d * bend * uR * .92 - vQ * uR * .10;
    vec3 col = vec3(scene(vP + off * .95).r, scene(vP + off).g, scene(vP + off * 1.06).b) * (1.25 + .5 * bend);
    // 球としての向き（映りこみ用）
    vec3 n = vec3(vQ, sqrt(max(0., 1. - t * t)));
    float fres = pow(1. - n.z, 3.2);
    vec2 L = normalize(vec2(-.55, -.84));                // 光は左上から
    float side = dot(d, L);
    // ガラスの厚み：ふちの内側がほんのり明るい
    col += vec3(.055) * smoothstep(.35, 1., t) + vec3(.16) * fres * (.45 + .55 * side * side);
    // 光が反対側に抜けてたまるところ（数の種類の色は、ここにだけ出る）
    float pool = pow(max(0., -side), 2.2) * smoothstep(.30, .93, t) * (1. - smoothstep(.93, 1., t) * .5);
    col += mix(vec3(.62), uCol, uTint) * pool * .62;
    col += uCol * uTint * .075 * (1. - smoothstep(.1, 1., distance(vQ, vec2(.22, .42))));
    // ふちの細い光（左上と右下に強く。色が少しだけずれる）
    float w = 1.5 * px;
    vec3 rim; for (int i = 0; i < 3; i++) { float c = 1. - (1.7 + float(i) * .20) * px; rim[i] = 1. - smoothstep(0., w, abs(t - c)); }
    col += rim * (.16 + .95 * pow(max(0., side), 2.4) + .55 * pow(max(0., -side), 3.2)) * vec3(1., .99, .98);
    // 窓あかりの映りこみ（写真スタジオの照明の形）
    vec2 b = vec2(dot(vQ, vec2(L.y, -L.x)), dot(vQ, L)); b.y += b.x * b.x * .55; // 光の向きにそろえ、球に沿って曲げる
    float win = box(b, vec2(0., .735), vec2(.20, .080), .05);
    win *= 1. - smoothstep(.06, .25, abs(b.x));
    col += win * mix(.16, .62, smoothstep(.62, .84, b.y));
    col += box(b, vec2(.0, -.80), vec2(.16, .012), .03) * .28;
    col += uLift * (.03 + .10 * fres);
    float a = aa * uAlpha;
    if (uMirror > 0.) a *= .30 * (1. - smoothstep(0., 26., vP.y - uMirror));
    o = vec4(col * a, a);
  }`;

  const BV = `#version 300 es
  layout(location=0) in vec2 aPos; out vec2 v; void main(){ v = aPos * .5 + .5; gl_Position = vec4(aPos, 0., 1.); }`;
  const BF = `#version 300 es
  precision mediump float; in vec2 v; out vec4 o; uniform sampler2D uTex; void main(){ o = vec4(texture(uTex, v).rgb, 1.); }`;

  function hsl(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    const f = (n) => { const k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return [f(0), f(8), f(4)];
  }

  class Glass {
    /** canvas（数字を描く 2D のほう）のすぐ下に、ガラス用の canvas を敷く */
    constructor(canvas) {
      this.ok = false;
      const c = this.canvas = document.createElement('canvas');
      c.className = 'glass-layer'; c.setAttribute('aria-hidden', 'true');
      canvas.parentNode.insertBefore(c, canvas);
      c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ok = false; });
      c.addEventListener('webglcontextrestored', () => { this.setup(); this.resize(this.w, this.h, this.dpr); });
      this.back = document.createElement('canvas');
      this.text = ''; this.shown = null; this.fade = 1;
      this.data = new Float32Array((RIM + 2) * 4);
      this.setup();
      if (!this.ok) c.remove();
    }

    setup() {
      let gl = null;
      try { gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' }); } catch (e) { /* 使えない */ }
      if (!gl) return;
      const prog = (v, f) => {
        const p = gl.createProgram();
        for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
          const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
          if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { console.warn(gl.getShaderInfoLog(sh)); return null; }
          gl.attachShader(p, sh);
        }
        gl.linkProgram(p);
        return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
      };
      this.pg = prog(VS, FS); this.pb = prog(BV, BF);
      if (!this.pg || !this.pb) return;
      this.gl = gl; this.u = {};
      for (const k of ['uScene', 'uRes', 'uR', 'uAlpha', 'uMirror', 'uLift', 'uTint', 'uCol']) this.u[k] = gl.getUniformLocation(this.pg, k);
      this.vbo = gl.createBuffer(); this.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
      const tex = () => {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
      };
      this.tBack = tex(); this.tScene = tex(); this.fbo = gl.createFramebuffer();
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.dirty = true; this.ok = true;
      addEventListener('hibi:sky', () => { this.dirty = true; }); // ひび手帳の空の色が変わったら、背景を描き直す
    }

    resize(w, h, dpr) {
      this.w = w; this.h = h; this.dpr = dpr; this.dirty = true;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      this.canvas.width = this.back.width = W; this.canvas.height = this.back.height = H;
      if (!this.ok) return;
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.tScene);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tScene, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    /** うしろに大きく置く数。変わったときだけ、前の数から入れかわる */
    setText(t) { if (t !== this.text) { this.text = t; this.fade = 0; this.dirty = true; } }

    paintBack() {
      const g = this.back.getContext('2d'), { w, h, dpr } = this;
      MS.paintBackdrop(g, w, h, dpr, this.shown, this.text, this.fade);
    }

    mesh(b) {
      const d = this.data, P = b.pts, n = P.length, S = RIM / n;
      d[0] = b.cx; d[1] = b.cy; d[2] = d[3] = 0;
      let k = 4;
      for (let i = 0; i < n; i++) {
        const a = P[(i + n - 1) % n], p = P[i], q = P[(i + 1) % n], c = P[(i + 2) % n];
        for (let s = 0; s < S; s++, k += 4) {
          const t = s / S, t2 = t * t, t3 = t2 * t;
          d[k] = 0.5 * (2 * p.x + (q.x - a.x) * t + (2 * a.x - 5 * p.x + 4 * q.x - c.x) * t2 + (3 * p.x - a.x - 3 * q.x + c.x) * t3);
          d[k + 1] = 0.5 * (2 * p.y + (q.y - a.y) * t + (2 * a.y - 5 * p.y + 4 * q.y - c.y) * t2 + (3 * p.y - a.y - 3 * q.y + c.y) * t3);
        }
      }
      for (let i = 0; i < RIM; i++) { // ふちの外向き
        const a = 4 + ((i + RIM - 1) % RIM) * 4, c = 4 + ((i + 1) % RIM) * 4, e = 4 + i * 4;
        const x = d[c + 1] - d[a + 1], y = -(d[c] - d[a]), l = Math.hypot(x, y) || 1;
        d[e + 2] = x / l; d[e + 3] = y / l;
      }
      for (let i = 0; i < 4; i++) d[(RIM + 1) * 4 + i] = d[4 + i];
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
    }

    blob(b, floor, lift, tint) {
      if (b.R < 2) return;
      const gl = this.gl, u = this.u;
      this.mesh(b);
      gl.uniform1f(u.uR, b.R); gl.uniform1f(u.uLift, lift); gl.uniform1f(u.uTint, tint);
      gl.uniform1f(u.uAlpha, (b.alpha == null ? 1 : b.alpha) * Math.min(1, b.scale * 1.6));
      gl.uniform3fv(u.uCol, hsl(b.hue, 0.78, 0.62));
      if (floor && floor - b.cy - b.R < 26) { gl.uniform1f(u.uMirror, floor); gl.drawArrays(gl.TRIANGLE_FAN, 0, RIM + 2); }
      gl.uniform1f(u.uMirror, 0); gl.drawArrays(gl.TRIANGLE_FAN, 0, RIM + 2);
    }

    blit(tex) {
      const gl = this.gl;
      gl.disable(gl.BLEND); gl.useProgram(this.pb); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
      gl.enableVertexAttribArray(0); gl.disableVertexAttribArray(1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    /** blobs を描く。front（つかんでいる粒）は、ほかの粒も透けて見えるよう最後に重ねる */
    draw(blobs, front, floor, tint) {
      const gl = this.gl, u = this.u, W = this.canvas.width, H = this.canvas.height;
      if (!this.ok || !W || !H) return;
      if (this.fade < 1) { this.fade = Math.min(1, this.fade + 1 / 16); this.dirty = true; }
      if (this.dirty) {
        this.paintBack();
        gl.bindTexture(gl.TEXTURE_2D, this.tBack);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.back);
        this.dirty = false; if (this.fade >= 1) this.shown = this.text;
      }
      gl.viewport(0, 0, W, H);
      const pass = (list, tex) => {
        gl.useProgram(this.pg); gl.enable(gl.BLEND); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform2f(u.uRes, this.w, this.h); gl.uniform1i(u.uScene, 0);
        for (const b of list) this.blob(b, floor, b === front ? 1 : 0, tint);
      };
      const top = front && blobs.includes(front);
      gl.bindFramebuffer(gl.FRAMEBUFFER, top ? this.fbo : null);
      this.blit(this.tBack); pass(top ? blobs.filter((b) => b !== front) : blobs, this.tBack);
      if (!top) return;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.blit(this.tScene); pass([front], this.tScene);
    }
  }

  /** ひび手帳の「光」の中で開いたとき：画面全体の空の、この場所のぶんを描く（--hs1〜 は、ひび手帳が入れる）。ふだんは何もしないで false */
  MS.paintSky = function (g, w, h, el) {
    const root = document.documentElement; if (!root.classList.contains('hkin')) return false;
    const v = (k) => root.style.getPropertyValue(k).trim(), H = parseFloat(v('--hk-h')) || innerHeight, r = el ? el.getBoundingClientRect() : { top: 0, left: 0 };
    const y0 = -(r.top + (parseFloat(v('--hk-top')) || 0)), x0 = -r.left;
    const c = [v('--hs1'), v('--hs2'), v('--hs3'), v('--hsl')]; if (c.some((x) => !x)) return false;
    const lg = g.createLinearGradient(0, y0, 0, y0 + H);
    lg.addColorStop(0, c[0]); lg.addColorStop(0.22, c[1]); lg.addColorStop(0.45, c[2]); lg.addColorStop(0.74, '#000');
    g.fillStyle = lg; g.fillRect(0, 0, w, h);
    const sx = x0 + innerWidth * (parseFloat(v('--hsx')) || 80) / 100, sy = y0 + H * (parseFloat(v('--hsy')) || 14) / 100;
    const rg = g.createRadialGradient(sx, sy, 0, sx, sy, 250), m = c[3].match(/[\d.]+/g) || [0, 0, 0, 0];
    rg.addColorStop(0, c[3]); rg.addColorStop(1, `rgba(${m[0]},${m[1]},${m[2]},0)`);
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
    return true;
  };

  /** 黒い背景と、うしろの大きな数 */
  MS.paintBackdrop = function (g, w, h, dpr, from, to, fade) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalAlpha = 1;
    if (!MS.paintSky(g, w, h, document.querySelector('.stage'))) {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      const lg = g.createRadialGradient(w / 2, h * 0.44, 0, w / 2, h * 0.44, h * 0.44); // 上のふちでは真っ黒になり、見出しとつながる
      lg.addColorStop(0, '#0e0e10'); lg.addColorStop(1, '#000');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
    }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const one = (t, a, dy) => {
      if (!t || a <= 0) return;
      const face = '200 100px "SF Pro Display", -apple-system, "Helvetica Neue", "Inter", sans-serif';
      g.font = face;
      const fs = Math.min(h * 0.52, 100 * w * 0.86 / g.measureText(t).width);
      g.font = face.replace('100px', fs + 'px');
      const y = h * 0.44 + dy, fg = g.createLinearGradient(0, y - fs * 0.4, 0, y + fs * 0.42);
      const sky = document.documentElement.classList.contains('hkin');
      fg.addColorStop(0, sky ? 'rgba(255,255,255,.2)' : '#3a3a3e'); fg.addColorStop(1, sky ? 'rgba(255,255,255,.03)' : '#141416');
      g.globalAlpha = a; g.fillStyle = fg; g.fillText(t, w / 2, y);
    };
    const e = 1 - Math.pow(1 - fade, 3);
    one(from, 1 - e, -14 * e); one(to, e, 14 * (1 - e));
    g.globalAlpha = 1;
  };

  MS.Glass = Glass;
})(window.MS);
