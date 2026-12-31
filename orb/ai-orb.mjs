var de = Object.defineProperty;
var ie = Object.getOwnPropertySymbols;
var me = Object.prototype.hasOwnProperty, pe = Object.prototype.propertyIsEnumerable;
var se = (s, e, t) => e in s ? de(s, e, { enumerable: !0, configurable: !0, writable: !0, value: t }) : s[e] = t, w = (s, e) => {
  for (var t in e || (e = {}))
    me.call(e, t) && se(s, t, e[t]);
  if (ie)
    for (var t of ie(e))
      pe.call(e, t) && se(s, t, e[t]);
  return s;
};
const ne = {
  ember: {
    light: {
      stops: ["#d92a0f", "#f7781f", "#ffd48c"],
      body: "#f4f0ee"
    },
    dark: {
      stops: ["#ff5a1f", "#ff9d3d", "#ffe0a8"],
      body: "#0a0708"
    }
  },
  iris: {
    light: {
      stops: ["#fa9ec7", "#dbbcf2", "#8ac9fa"],
      body: "#f6f4f7"
    },
    dark: {
      stops: ["#2a85f5", "#59d4fc", "#9e6bfa"],
      body: "#07080e"
    }
  },
  moss: {
    light: {
      stops: ["#1f8f6b", "#5cc79a", "#c9edd8"],
      body: "#eef3f0"
    },
    dark: {
      stops: ["#1fbd86", "#67e8b4", "#c2f5dd"],
      body: "#050b09"
    }
  },
  porcelain: {
    light: {
      stops: ["#b8c2cf", "#d9e0e8", "#f4f7fa"],
      body: "#f7f8fa"
    },
    dark: {
      stops: ["#6d7f96", "#a9bccf", "#e2ecf5"],
      body: "#080a0d"
    }
  },
  /**
   * Three deliberately unrelated hues. `vessel` maps one stop per inner body,
   * so a palette of near-neighbours collapses the lobes into a single mass —
   * this one keeps them readable as separate objects.
   */
  spectrum: {
    light: {
      stops: ["#2f8ff0", "#f0972a", "#8b5cf6"],
      body: "#f5f6f8"
    },
    dark: {
      stops: ["#3ba0ff", "#ffab3d", "#a077ff"],
      body: "#070910"
    }
  },
  /** Tuned for `plasma`: a cold discharge against deep blue gas. */
  discharge: {
    light: {
      stops: ["#2b3ecc", "#6f8dff", "#e6ecff"],
      body: "#eef0f7"
    },
    dark: {
      stops: ["#1b2fd6", "#7d97ff", "#f0f2ff"],
      body: "#04060f"
    }
  },
  /** The error state: an unmistakable red, kept apart from ember's orange. */
  crimson: {
    light: {
      stops: ["#b3121c", "#e5383b", "#ff8a80"],
      body: "#f6eeee"
    },
    dark: {
      stops: ["#d0161f", "#ff4538", "#ff9a8f"],
      body: "#0d0607"
    }
  }
}, oe = "spectrum", ge = (
  /* glsl */
  `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`
), ve = (
  /* glsl */
  `
precision highp float;

varying vec2 vUv;

uniform float uTime;    // wall clock, for grain
uniform float uFlow;    // accumulated interior time, accelerated by output level
uniform float uRing;    // accumulated ring phase, advanced by input level
uniform int   uState;   // 0 idle · 1 listening · 2 thinking · 3 speaking
uniform float uDark;    // 0 light field, 1 dark field
uniform float uIn;      // 0-1 microphone level
uniform float uOut;     // body energy: state level + audio, 0-1.5
uniform float uGrain;
uniform float uSeed;
uniform float uDetail;  // 0 at avatar sizes, 1 at hero sizes
uniform vec3  uC1;
uniform vec3  uC2;
uniform vec3  uC3;
uniform vec3  uBody;
uniform float uBodyAlpha;   // 0 clear glass, 1 solid body colour between the bodies

// Outer ring: a radial band that rises from uRimInner and fades out from
// uRimFade to the edge of the glass (radius 1).
uniform vec3  uRimColor;
uniform float uRimInner;    // radius where the ring starts to rise
uniform float uRimFade;     // radius where it starts falling back to 0 at the edge
uniform float uRimStrength;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  // Output swells the orb, input contracts it very slightly. Budget is ±2% (P2).
  float grow = 1.0 + 0.020 * min(uOut, 1.0) - 0.008 * uIn;
  vec2 p = (vUv - 0.5) * 2.0 / grow;
  float r = length(p);
  // smoothstep(0.982, 1.0, r) is already 1 here. No body shading needed.
  if (r >= 1.0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float fl = uFlow + uSeed * 13.77;

  float bulge = sqrt(max(1.0 - min(dot(p, p), 1.0), 0.0));
  vec3 n = vec3(p, bulge);

  float alpha = 1.0 - smoothstep(0.982, 1.0, r);

  // ---- Contents: three bodies that drift and merge --------------------------
  vec3 acc = vec3(0.0);
  float field = 0.0;
  // Contents pressed against the glass read as attention; drawn to the centre
  // they read as idle. Output drives that ratio, which is the whole signal.
  float spread = 0.26 + 0.16 * uOut + 0.04 * sin(fl * 0.3);
  float mass = 0.150 + 0.055 * uOut;

  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float orbit = spread + 0.05 * sin(fl * 0.37 + fi * 1.7);
    vec2 c = vec2(cos(fl * 0.42 + fi * 2.094), sin(fl * 0.35 + fi * 2.094)) * orbit;
    float w = mass / (dot(p - c, p - c) + 0.034);
    vec3 lc = fi < 0.5 ? uC1 : (fi < 1.5 ? uC2 : uC3);
    field += w;
    acc += w * lc;
  }

  vec3 inner = acc / max(field, 0.0001);
  float body = smoothstep(0.80, 2.10, field) * 0.96;

  // Premultiplied: the coloured bodies sit over a ground of body colour whose
  // opacity is uBodyAlpha. At 1 this is the old opaque mix(uBody, inner, body);
  // lower lets the page show through between the bodies.
  float cover = body + (1.0 - body) * uBodyAlpha;
  vec3 base = inner * body + uBody * (1.0 - body) * uBodyAlpha;

  // Everything below is light added on top of the glass, not paint.
  vec3 glow = vec3(0.0);

  // ---- Shell: outer ring, edge sheen, one specular peak ---------------------
  float rim = smoothstep(uRimInner, 0.99, r) * smoothstep(1.0, uRimFade, r);
  glow += uRimColor * rim * uRimStrength;
  glow += vec3(1.0) * pow(1.0 - bulge, 8.0) * 0.14;

  vec3 L = normalize(vec3(-0.40, 0.60, 0.69));
  glow += vec3(1.0) * pow(max(dot(normalize(n), L), 0.0), 46.0) * 0.45;

  // ---- Thinking: an orbiting sweep, distinct in form from either voice (P8) --
  if (uState == 2) {
    float ang = atan(p.y, p.x);
    float sweep = 0.5 + 0.5 * cos(ang - fl * 1.5);
    glow += mix(uC2, uC3, 0.5) * pow(sweep, 7.0) * 0.40 * smoothstep(0.05, 0.85, r);
  }

  // ---- Input lives on the boundary, never in the body (P10) -----------------
  if (uIn > 0.004) {
    float pd = fract(r * 1.35 - uRing);
    float pulse = smoothstep(0.0, 0.30, pd) - smoothstep(0.30, 0.62, pd);
    vec3 pc = mix(uC3, vec3(0.42, 0.92, 0.99), 0.35 + 0.3 * uDark);
    glow += pc * pulse * uIn * 1.15 * smoothstep(0.10, 0.95, r);
    float rim2 = smoothstep(0.74, 0.995, r) * smoothstep(1.0, 0.90, r);
    glow += pc * rim2 * uIn * 1.5;
  }

  // ---- Grain: defeats banding and gives the eye something to resolve (P6) ---
  float g = hash21(vUv * 780.0 + fract(uTime) * 91.0);
  vec3 col = (base + glow) * (1.0 - uGrain * uDetail * (g - 0.5) * 2.0);
  col = clamp(col, 0.0, 1.0);

  // Alpha must cover the brightest channel to stay valid premultiplied colour,
  // so glow on clear glass reads as light rather than being dropped.
  float a = max(cover, max(col.r, max(col.g, col.b)));
  gl_FragColor = vec4(col * alpha, a * alpha);
}
`
), be = {
  idle: 0,
  listening: 1,
  thinking: 2,
  speaking: 3,
  error: 4,
  noInput: 5
}, we = [
  "uTime",
  "uFlow",
  "uRing",
  "uState",
  "uDark",
  "uIn",
  "uOut",
  "uGrain",
  "uSeed",
  "uDetail",
  "uC1",
  "uC2",
  "uC3",
  "uBody",
  "uBodyAlpha",
  "uRimColor",
  "uRimInner",
  "uRimFade",
  "uRimStrength"
], re = 2, ye = 1.5, Ae = ["#c8141e", "#ff3b30", "#ff8a80"];
function Ie(s, e = -60) {
  return O((s - e) / -e);
}
const Le = {
  light: { color: "#8cc2f0", inner: 0.72, fade: 0.88, strength: 0.26, inputCap: 1 },
  dark: { color: "#85d6ff", inner: 0.72, fade: 0.88, strength: 0.64, inputCap: 1 }
}, P = /* @__PURE__ */ new Map();
function M(s) {
  let e = P.get(s);
  return e || (e = Ee(s), P.size > 256 && P.clear(), P.set(s, e)), e;
}
function Ee(s) {
  const e = s.trim(), t = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(e);
  if (t)
    return [
      parseInt(t[1] + t[1], 16) / 255,
      parseInt(t[2] + t[2], 16) / 255,
      parseInt(t[3] + t[3], 16) / 255
    ];
  const o = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(e);
  if (o)
    return [
      parseInt(o[1], 16) / 255,
      parseInt(o[2], 16) / 255,
      parseInt(o[3], 16) / 255
    ];
  if (typeof document != "undefined") {
    const i = document.createElement("canvas");
    i.width = i.height = 1;
    const l = i.getContext("2d");
    if (l) {
      l.fillStyle = "#808080", l.fillStyle = s, l.fillRect(0, 0, 1, 1);
      const r = l.getImageData(0, 0, 1, 1).data;
      return [r[0] / 255, r[1] / 255, r[2] / 255];
    }
  }
  return [0.5, 0.5, 0.5];
}
class Re {
  constructor(e, t, o = {}) {
    this.gl = null, this.program = null, this.loc = {}, this.raf = 0, this.running = !1, this.visible = !0, this.lastTs = null, this.startTs = null, this.flow = 0, this.ring = 0, this.inLevel = 0, this.outLevel = 0, this.stateLevel = 0, this.warn = 0, this.shown = null, this.detail = 1, this.dpr = 0, this.resizeObserver = null, this.intersectionObserver = null, this.onContextLost = (l) => {
      l.preventDefault(), this.stop();
    }, this.onContextRestored = () => {
      this.build() && this.start();
    }, this.canvas = e, this.config = t, this.hooks = o;
    const i = e.getContext("webgl", {
      alpha: !0,
      premultipliedAlpha: !0,
      antialias: !1
    }) || e.getContext("experimental-webgl", {
      alpha: !0,
      premultipliedAlpha: !0,
      antialias: !1
    });
    if (!i) {
      this.supported = !1;
      return;
    }
    this.gl = i, this.supported = this.build(), this.supported && (e.addEventListener("webglcontextlost", this.onContextLost), e.addEventListener("webglcontextrestored", this.onContextRestored), this.observe());
  }
  build() {
    const e = this.gl, t = this.compile(e.VERTEX_SHADER, ge), o = this.compile(e.FRAGMENT_SHADER, ve);
    if (!t || !o) return !1;
    const i = e.createProgram();
    if (!i) return !1;
    if (e.attachShader(i, t), e.attachShader(i, o), e.linkProgram(i), !e.getProgramParameter(i, e.LINK_STATUS))
      return console.error("[AI-Orb] link failed:", e.getProgramInfoLog(i)), !1;
    e.useProgram(i), this.program = i;
    const l = e.createBuffer();
    e.bindBuffer(e.ARRAY_BUFFER, l), e.bufferData(e.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), e.STATIC_DRAW);
    const r = e.getAttribLocation(i, "aPos");
    e.enableVertexAttribArray(r), e.vertexAttribPointer(r, 2, e.FLOAT, !1, 0, 0);
    for (const f of we)
      this.loc[f] = e.getUniformLocation(i, f);
    return !0;
  }
  compile(e, t) {
    const o = this.gl, i = o.createShader(e);
    return i ? (o.shaderSource(i, t), o.compileShader(i), o.getShaderParameter(i, o.COMPILE_STATUS) ? i : (console.error("[AI-Orb] shader compile failed:", o.getShaderInfoLog(i)), null)) : null;
  }
  observe() {
    typeof ResizeObserver != "undefined" && (this.resizeObserver = new ResizeObserver(() => this.resize()), this.resizeObserver.observe(this.canvas)), typeof IntersectionObserver != "undefined" && (this.intersectionObserver = new IntersectionObserver(
      (e) => {
        this.visible = e[0].isIntersecting;
      },
      { rootMargin: "120px" }
    ), this.intersectionObserver.observe(this.canvas));
  }
  resize() {
    const e = this.gl;
    if (!e) return;
    const t = { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
    if (!t.width || !t.height) return;
    this.detail = Math.min(1, Math.max(0, (Math.min(t.width, t.height) - 28) / 68));
    const o = Math.min(window.devicePixelRatio || 1, re);
    this.dpr = o;
    const i = Math.round(t.width * o), l = Math.round(t.height * o);
    (this.canvas.width !== i || this.canvas.height !== l) && (this.canvas.width = i, this.canvas.height = l, e.viewport(0, 0, i, l));
  }
  /** Merge a partial config. Cheap; safe to call on every React render. */
  update(e) {
    this.config = w(w({}, this.config), e);
  }
  setHooks(e) {
    this.hooks = e;
  }
  start() {
    if (!this.supported || this.running) return;
    this.running = !0, this.lastTs = null, this.startTs = null, this.resize();
    const e = (t) => {
      if (this.running) {
        if (this.frame(t), this.config.still) {
          this.running = !1;
          return;
        }
        this.raf = requestAnimationFrame(e);
      }
    };
    this.raf = requestAnimationFrame(e);
  }
  stop() {
    this.running = !1, this.raf && cancelAnimationFrame(this.raf), this.raf = 0;
  }
  /** Draw exactly one frame — the poster used for reduced motion. */
  renderStill(e = 6) {
    this.supported && (this.resize(), this.shown = null, this.ease(1), this.stateLevel = this.config.level, this.draw(e, e, 0, 0, this.config.level));
  }
  /** Move the drawn colours a fraction `k` of the way to the configured ones. */
  ease(e) {
    const { stops: t, body: o } = this.config.colors, i = { c1: M(t[0]), c2: M(t[1]), c3: M(t[2]), body: M(o) };
    if (!this.shown) {
      this.shown = {
        c1: [...i.c1],
        c2: [...i.c2],
        c3: [...i.c3],
        body: [...i.body]
      };
      return;
    }
    for (const l of ["c1", "c2", "c3", "body"]) {
      const r = this.shown[l], f = i[l];
      for (let u = 0; u < 3; u++) r[u] += (f[u] - r[u]) * e;
    }
  }
  frame(e) {
    var a, c;
    this.startTs === null && (this.startTs = e, this.lastTs = e);
    const t = (e - this.startTs) / 1e3, o = Math.min((e - ((a = this.lastTs) != null ? a : e)) / 1e3, 0.05);
    this.lastTs = e;
    const i = O(ae(this.hooks.getInputLevel)), l = O(ae(this.hooks.getOutputLevel)), r = Math.min(1, o * 11);
    this.inLevel += (i - this.inLevel) * r, this.outLevel += (l - this.outLevel) * r, this.ease(Math.min(1, o * 7)), this.stateLevel += (this.config.level - this.stateLevel) * Math.min(1, o * 5);
    const f = Math.max(this.inLevel, this.outLevel), u = Math.min(ye, this.stateLevel + f * this.config.response), p = this.config.loudness;
    let h = 0;
    if (p) {
      const d = Math.max(1e-3, (c = p.softness) != null ? c : 0.08);
      h = O((f - p.threshold) / d);
    }
    this.warn += (h - this.warn) * Math.min(1, o * 8), this.flow += o * this.config.speed * (1 + u * 3.2), this.ring += o * (0.42 + this.inLevel * 0.5), this.visible && ((!this.resizeObserver || this.dpr !== Math.min(window.devicePixelRatio || 1, re)) && this.resize(), this.draw(t, this.flow, this.ring, this.inLevel, u));
  }
  draw(e, t, o, i, l) {
    var E, x, A;
    const r = this.gl;
    if (!r || !this.program) return;
    const { state: f, field: u, grain: p, seed: h } = this.config;
    this.shown || this.ease(1);
    let { c1: a, c2: c, c3: d } = this.shown;
    const b = this.shown.body;
    if (this.warn > 1e-3) {
      const R = ((x = (E = this.config.loudness) == null ? void 0 : E.colors) != null ? x : Ae).map(M), S = this.warn, k = (v, C) => [v[0] + (C[0] - v[0]) * S, v[1] + (C[1] - v[1]) * S, v[2] + (C[2] - v[2]) * S];
      a = k(a, R[0]), c = k(c, R[1]), d = k(d, R[2]);
    }
    const g = w(w({}, Le[u]), this.config.rim), m = M(g.color);
    r.uniform1f(this.loc.uTime, e), r.uniform1f(this.loc.uFlow, t), r.uniform1f(this.loc.uRing, o), r.uniform1i(this.loc.uState, (A = be[f]) != null ? A : 0), r.uniform1f(this.loc.uDark, u === "dark" ? 1 : 0), r.uniform1f(this.loc.uIn, Math.min(i, O(g.inputCap))), r.uniform1f(this.loc.uOut, l), r.uniform1f(this.loc.uGrain, p), r.uniform1f(this.loc.uSeed, h), r.uniform1f(this.loc.uDetail, this.detail), r.uniform3f(this.loc.uC1, a[0], a[1], a[2]), r.uniform3f(this.loc.uC2, c[0], c[1], c[2]), r.uniform3f(this.loc.uC3, d[0], d[1], d[2]), r.uniform3f(this.loc.uBody, b[0], b[1], b[2]), r.uniform1f(this.loc.uBodyAlpha, O(this.config.bodyOpacity)), r.uniform3f(this.loc.uRimColor, m[0], m[1], m[2]), r.uniform1f(this.loc.uRimInner, g.inner), r.uniform1f(this.loc.uRimFade, g.fade), r.uniform1f(this.loc.uRimStrength, g.strength), r.drawArrays(r.TRIANGLES, 0, 3);
  }
  destroy() {
    var e, t;
    this.stop(), (e = this.resizeObserver) == null || e.disconnect(), (t = this.intersectionObserver) == null || t.disconnect(), this.canvas.removeEventListener("webglcontextlost", this.onContextLost), this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored), this.gl && this.program && this.gl.deleteProgram(this.program), this.gl = null, this.program = null;
  }
}
function ae(s) {
  return typeof s == "function" ? s() : 0;
}
function O(s) {
  return Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0;
}
const Se = {
  idle: { level: 0.22, response: 0 },
  listening: { level: 0.43, response: 1 },
  thinking: { level: 0.55, response: 0 },
  speaking: { level: 0.8, response: 1 },
  error: { level: 0, response: 0, palette: "crimson" },
  noInput: { level: 0, response: 0, palette: "porcelain" }
}, ke = {
  idle: "Assistant idle",
  listening: "Assistant listening",
  thinking: "Assistant thinking",
  speaking: "Assistant speaking",
  error: "Assistant error",
  noInput: "No input detected"
}, Ce = "cubic-bezier(0.34, 1.45, 0.64, 1)", Te = "cubic-bezier(0.55, 0, 0.75, 0)";
function I(s) {
  return typeof s == "function" ? s : typeof s == "number" ? () => s : s && typeof s == "object" ? () => {
    var e;
    return (e = s.current) != null ? e : 0;
  } : () => 0;
}
function le(s) {
  return typeof window != "undefined" && window.matchMedia ? window.matchMedia(s) : null;
}
function ce(s, e) {
  return s ? s.addEventListener ? (s.addEventListener("change", e), () => s.removeEventListener("change", e)) : (s.addListener(e), () => s.removeListener(e)) : () => {
  };
}
function fe(s) {
  const e = document.documentElement, t = e.getAttribute("data-theme");
  return t === "dark" ? "dark" : t === "light" ? "light" : e.classList.contains("dark") || s != null && s.matches ? "dark" : "light";
}
function Oe(s, e = {}) {
  var U, G;
  let t = w({}, e), o = (U = t.state) != null ? U : "idle", i = (G = t.visible) != null ? G : !0, l = I(t.inputLevel), r = I(t.outputLevel);
  const f = le("(prefers-color-scheme: dark)"), u = le("(prefers-reduced-motion: reduce)");
  let p = fe(f), h = !!(u != null && u.matches);
  const a = document.createElement("div");
  a.setAttribute("role", "img");
  const c = a.style;
  c.position = "relative", c.borderRadius = "50%", c.overflow = "hidden", c.transform = "scale(0)";
  const d = document.createElement("canvas");
  d.setAttribute("aria-hidden", "true"), d.style.display = "block", d.style.width = "100%", d.style.height = "100%", a.appendChild(d), s.appendChild(a);
  const b = () => {
    var n;
    return (n = t.field) != null ? n : p;
  }, g = () => {
    var $, H, V, q, X, Y, W, j, K, J, Z, Q, ee, te;
    const n = w(w({}, Se[o]), ($ = t.states) == null ? void 0 : $[o]), y = (V = (H = n.palette) != null ? H : t.palette) != null ? V : oe, L = ((q = ne[y]) != null ? q : ne[oe])[b()], D = {
      stops: (Y = n.colors) != null ? Y : n.palette ? L.stops : (X = t.colors) != null ? X : L.stops,
      body: (W = t.bodyColor) != null ? W : L.body
    };
    return {
      field: b(),
      colors: D,
      state: o,
      grain: (j = t.grain) != null ? j : 0.05,
      seed: (K = t.seed) != null ? K : 0,
      speed: (J = t.speed) != null ? J : 1,
      still: h,
      rim: t.rim,
      level: Math.min(1, Math.max(0, (Z = n.level) != null ? Z : 0)),
      response: Math.max(0, ((Q = n.response) != null ? Q : 0) * ((ee = t.audioResponse) != null ? ee : 1)),
      loudness: t.loudness,
      bodyOpacity: (te = t.bodyOpacity) != null ? te : 1
    };
  }, m = new Re(d, g(), {
    getInputLevel: () => l(),
    getOutputLevel: () => r()
  }), E = !m.supported;
  E && d.remove();
  const x = () => {
    var n, y;
    c.width = t.size ? `${t.size}px` : "100%", c.height = t.size ? `${t.size}px` : "100%", a.className = (n = t.className) != null ? n : "", a.setAttribute("aria-label", (y = t.label) != null ? y : ke[o]);
  }, A = () => {
    x();
    const n = g();
    if (E) {
      const [y, L, D] = n.colors.stops;
      c.background = `radial-gradient(circle at 34% 30%, ${D}, ${L} 45%, ${y} 100%)`;
      return;
    }
    m.update(n), h && m.renderStill();
  }, R = () => {
    var n;
    return !h && ((n = t.transitionMs) != null ? n : 420) > 0;
  };
  let S = 0, k = 0, v = 0;
  const C = (n) => {
    var L;
    const y = (L = t.transitionMs) != null ? L : 420;
    c.transition = R() ? `transform ${n ? y : Math.round(y * 0.75)}ms ${n ? Ce : Te}` : "none", c.transform = `scale(${n ? 1 : 0})`;
  }, z = () => {
    E || h || document.hidden || m.start();
  }, F = () => {
    var n;
    if (cancelAnimationFrame(S), cancelAnimationFrame(k), clearTimeout(v), c.pointerEvents = i ? "" : "none", i ? a.removeAttribute("aria-hidden") : a.setAttribute("aria-hidden", "true"), i) {
      if (z(), !R()) return C(!0);
      S = requestAnimationFrame(() => {
        k = requestAnimationFrame(() => C(!0));
      });
    } else
      C(!1), R() ? v = window.setTimeout(() => {
        i || m.stop();
      }, Math.round(((n = t.transitionMs) != null ? n : 420) * 0.75) + 50) : m.stop();
  }, _ = (n) => {
    n.target !== a || n.propertyName !== "transform" || i || (clearTimeout(v), m.stop());
  };
  a.addEventListener("transitionend", _);
  const B = () => {
    const n = fe(f);
    n !== p && (p = n, A());
  }, ue = ce(f, B), T = typeof MutationObserver != "undefined" ? new MutationObserver(B) : null;
  T == null || T.observe(document.documentElement, { attributes: !0, attributeFilter: ["data-theme", "class"] });
  const he = ce(u, () => {
    h = !!(u != null && u.matches), A(), h ? m.stop() : i && z();
  }), N = () => {
    document.hidden ? m.stop() : i && z();
  };
  return document.addEventListener("visibilitychange", N), A(), h && !E && m.renderStill(), F(), {
    element: a,
    get state() {
      return o;
    },
    get visible() {
      return i;
    },
    setState(n) {
      n !== o && (o = n, A());
    },
    setInputLevel(n) {
      l = I(n);
    },
    setOutputLevel(n) {
      r = I(n);
    },
    show() {
      i || (i = !0, F());
    },
    hide() {
      i && (i = !1, F());
    },
    update(n) {
      "inputLevel" in n && (l = I(n.inputLevel)), "outputLevel" in n && (r = I(n.outputLevel)), n.state && (o = n.state), t = w(w({}, t), n), A(), n.visible !== void 0 && n.visible !== i && (i = n.visible, F());
    },
    destroy() {
      cancelAnimationFrame(S), cancelAnimationFrame(k), clearTimeout(v), a.removeEventListener("transitionend", _), document.removeEventListener("visibilitychange", N), ue(), he(), T == null || T.disconnect(), m.destroy(), a.remove();
    }
  };
}
function xe(s, e = {}) {
  const { audioContext: t, bins: o = 160, sensitivity: i = 96, smoothing: l = 0.6 } = e, r = window.AudioContext || window.webkitAudioContext;
  if (!r) return { read: () => 0, disconnect: () => {
  } };
  const f = t != null ? t : new r(), u = !t;
  let p, h = null;
  s instanceof AnalyserNode ? p = s : (p = f.createAnalyser(), p.fftSize = 512, p.smoothingTimeConstant = l, typeof MediaStream != "undefined" && s instanceof MediaStream ? h = f.createMediaStreamSource(s) : (h = f.createMediaElementSource(s), h.connect(f.destination)), h.connect(p));
  const a = new Uint8Array(p.frequencyBinCount), c = Math.min(a.length, o), d = () => void f.resume();
  f.state === "suspended" && (window.addEventListener("pointerdown", d, { once: !0 }), window.addEventListener("keydown", d, { once: !0 }));
  let b = !1;
  return {
    read() {
      if (b) return 0;
      p.getByteFrequencyData(a);
      let g = 0;
      for (let m = 0; m < c; m++) g += a[m] * a[m];
      return Math.min(1, Math.sqrt(g / c) / i);
    },
    disconnect() {
      if (!b) {
        b = !0, window.removeEventListener("pointerdown", d), window.removeEventListener("keydown", d);
        try {
          h == null || h.disconnect(), s instanceof AnalyserNode || p.disconnect();
        } catch (g) {
        }
        u && f.close();
      }
    }
  };
}
export {
  oe as DEFAULT_PALETTE,
  Le as DEFAULT_RIM,
  Se as DEFAULT_STATE_STYLES,
  xe as connectAudioLevel,
  Oe as createOrb,
  Ie as dbToLevel,
  ne as orbPalettes
};
//# sourceMappingURL=ai-orb.mjs.map
