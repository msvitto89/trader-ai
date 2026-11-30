"use client";

import { useCallback, useEffect, useRef } from "react";
import { armEyeAudio, playBlink } from "./eye/Sound";

/**
 * HeroEye — a real-time 3D eyeball, rendered on the GPU.
 *
 * ── why WebGL and not SVG ───────────────────────────────────────────────────
 * The reference is a 3D render: a sphere with a raised cornea, a wet specular
 * film, and an iris with thousands of fibres. That look comes from per-pixel
 * shading of a curved surface — every pixel knows its own normal, its own angle
 * from the gaze axis, and its own Fresnel term. A vector illustration cannot get
 * there: flat shapes have no normal, so no amount of layering produces a
 * convincing specular roll-off around a cornea.
 *
 * So the eye is a single fullscreen quad and a fragment shader that raymarches
 * (analytically) the sphere. The shader below is a direct port of a reference
 * implementation that was rendered and inspected offline before being ported —
 * the amber iris, the sclera veins, the limbal darkening and the window
 * reflection were all tuned against the actual reference image.
 *
 * ── how it stays honest ─────────────────────────────────────────────────────
 * Every pixel is computed from the sphere's analytic normal, so:
 *   - the iris stays circular and correctly foreshortened as the gaze turns
 *   - the specular highlight moves across the cornea instead of sliding with it
 *   - the limbus gets its Fresnel darkening for free
 * And because the gaze is a uniform, tracking the cursor costs one uniform
 * update per frame — no geometry, no layout, no reflow.
 *
 * ── fallback ────────────────────────────────────────────────────────────────
 * If WebGL is unavailable the component renders the static SVG artwork that was
 * here before, so the hero never loses its subject. The SVG is also what is
 * server-rendered, so the eye is present before the canvas boots.
 */

/** Spring for the gaze. Stiffness and damping; settles in ~380ms. */
const SPRING = 80;
const DAMPING = 15.5;
/** Fixed integration step for the spring (a stiff spring cannot take one big dt). */
const SUB = 1 / 240;
/** Gaze deflection limit in radians (~19°) — real eyes rarely turn further. */
const GAZE_LIMIT = 0.34;
/** Pointer distance (px) under which the eye considers the cursor "at" it. */
const NEAR = 160;
const FAR = 950;

type Props = { className?: string };

export function HeroEye({ className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fallbackRef = useRef<HTMLDivElement | null>(null);

  /* Pointer target in screen-normalised gaze (-1..1). */
  const target = useRef({ x: 0, y: 0 });
  const pos = useRef({ x: 0, y: 0 });
  const vel = useRef({ x: 0, y: 0 });
  /* Pupil dilation and blink, both smoothed toward their targets. */
  const pupil = useRef(1);
  const pupilTarget = useRef(1);
  const blinkAmount = useRef(0);
  const blinkUntil = useRef(0);
  const speed = useRef(0);
  const lastPointer = useRef<{ x: number; y: number; t: number } | null>(null);
  const raf = useRef<number | null>(null);
  const lastFrame = useRef(0);

  const blink = useCallback(() => {
    const now = performance.now();
    if (now < blinkUntil.current) return;
    blinkUntil.current = now + 280;
    blinkAmount.current = 1;
    playBlink();
  }, []);

  /* ── pointer → gaze target ───────────────────────────────────────────────── */
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const el = canvasRef.current ?? fallbackRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width) return;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height * 0.44;

      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      /* Saturating: gentle when the cursor is near the eye, pinned to the limit
         when it is far away. Without this the eye either barely moves or sits
         permanently hard against its limit. */
      const mag = Math.min(1, Math.max(0, (dist - NEAR) / (FAR - NEAR)));
      const k = dist < 1e-3 ? 0 : mag / dist;
      target.current = {
        x: Math.max(-1, Math.min(1, dx * k * 1.7)),
        y: Math.max(-1, Math.min(1, dy * k * 1.7)),
      };

      const p = lastPointer.current;
      const now = performance.now();
      if (p) {
        const dt = Math.max(1, now - p.t);
        speed.current += (Math.hypot(e.clientX - p.x, e.clientY - p.y) / dt - speed.current) * 0.12;
      }
      lastPointer.current = { x: e.clientX, y: e.clientY, t: now };
    };
    const onLeave = () => {
      target.current = { x: 0, y: 0.1 };
      speed.current = 0;
      lastPointer.current = null;
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, []);

  /* ── autonomous blinking ─────────────────────────────────────────────────── */
  useEffect(() => {
    let id: number;
    const schedule = () => {
      const gap = 3200 + Math.random() * 4300;
      id = window.setTimeout(() => {
        blink();
        if (Math.random() < 0.22) window.setTimeout(blink, 260);
        schedule();
      }, gap);
    };
    schedule();
    return () => window.clearTimeout(id);
  }, [blink]);

  /* ── the WebGL renderer ──────────────────────────────────────────────────── */
  useEffect(() => {
    const canvas = canvasRef.current;
    const fallback = fallbackRef.current;
    if (!canvas) return;

    const gl =
      canvas.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: false }) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
    if (!gl) return; // keep the SVG fallback visible

    const vsSource = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        vUv = aPos * 0.5 + 0.5;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;

    /*
       The fragment shader. Ported from the reference implementation; comments
       explain the physical intent of each block, because the numbers are only
       meaningful in terms of what they represent.
    */
    const fsSource = `
      precision highp float;

      varying vec2 vUv;

      uniform vec2  uGaze;      // gaze direction, -1..1 per axis
      uniform float uPupil;     // pupil dilation multiplier
      uniform float uBlink;     // 0 open .. 1 closed
      uniform float uAlpha;     // overall strength
      uniform float uFadeTop;   // y (0..1) where the fade starts
      uniform float uFadeBottom;// y (0..1) where the fade ends (fully invisible)
      uniform vec2  uRes;       // canvas resolution
      uniform vec3  uIrisA;     // iris inner colour
      uniform vec3  uIrisB;     // iris mid colour
      uniform vec3  uIrisC;     // iris outer colour

      const float THETA_IRIS   = 0.545;
      const float THETA_CORNEA = 0.615;

      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p){
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.0; a *= 0.5; }
        return s;
      }
      vec3 norm3(vec3 v){ return v / max(1e-5, length(v)); }

      void main() {
        // Map to [-1,1] with y up, then correct for the canvas aspect so the
        // eyeball stays a circle at any size.
        vec2 p = vUv * 2.0 - 1.0;
        p.y = -p.y;
        float aspect = uRes.x / max(1.0, uRes.y);
        vec2 q = vec2(p.x * aspect, p.y);

        // The eyeball fills the vertical axis; a little margin so the limbal
        // edge is never clipped.
        q /= 0.94;

        float r2 = dot(q, q);
        float edge = smoothstep(1.0, 0.995, r2);

        // Sphere normal (orthographic view down +Z).
        float z = sqrt(max(0.0, 1.0 - r2));
        vec3 N = vec3(q, z);

        // Gaze axis.
        vec3 G = norm3(vec3(uGaze.x * 0.55, uGaze.y * 0.55, 1.0));
        float cosA = clamp(dot(N, G), -1.0, 1.0);
        float A = acos(cosA);
        float facing = z;

        // ── sclera ───────────────────────────────────────────────────────────
        vec3 col = vec3(0.975, 0.955, 0.935);

        float ang = atan(q.y, q.x);
        float vn1 = fbm(vec2(ang * 9.0 + 3.1, r2 * 34.0));
        float vn2 = fbm(vec2(ang * 24.0, r2 * 60.0 + 7.0));
        float fil1 = pow(clamp(1.0 - abs(vn1 - 0.5) * 16.0, 0.0, 1.0), 2.2);
        float fil2 = pow(clamp(1.0 - abs(vn2 - 0.5) * 20.0, 0.0, 1.0), 2.2);
        float awayFromIris = smoothstep(THETA_IRIS * 1.02, THETA_IRIS * 1.85, A);
        float peripheral = smoothstep(0.35, 0.95, r2);
        float vein = (fil1 * 0.62 + fil2 * 0.38) * awayFromIris * (0.35 + 0.65 * peripheral);
        col = vec3(mix(col.r, 0.60, vein * 0.72),
                   mix(col.g, 0.24, vein * 0.80),
                   mix(col.b, 0.26, vein * 0.72));

        // Diffuse from an upper-left key.
        vec3 L = norm3(vec3(-0.42, 0.52, 0.75));
        float diff = clamp(dot(N, L), 0.0, 1.0);
        // A living eye is soft and subsurface, not metallic: a high ambient floor
        // with a gentle diffuse term reads as tissue, whereas a low floor with a
        // sharp term reads as a polished ball bearing.
        col *= 0.62 + 0.38 * pow(diff, 1.35);

        // Limbal darkening where the sclera meets the cornea.
        float limbal = smoothstep(THETA_CORNEA * 1.5, THETA_CORNEA * 0.98, A);
        col *= mix(1.0, 0.61, limbal);

        // Peripheral occlusion toward the silhouette.
        col *= mix(0.58, 1.0, pow(facing, 0.45));

        // ── iris ─────────────────────────────────────────────────────────────
        if (A < THETA_IRIS * 1.02) {
          // Tangent frame around the gaze axis.
          vec3 up = abs(G.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
          vec3 e1 = norm3(cross(up, G));
          vec3 e2 = cross(G, e1);
          vec3 pn = N - G * cosA;
          float phi = atan(dot(pn, e2), dot(pn, e1));
          float rho = A / THETA_IRIS;

          // Pupil with an irregular edge — real pupils are not circles.
          float wobble = 1.0 + 0.09 * (fbm(vec2(phi * 2.2 + 5.0, 0.5)) - 0.5) * 2.0;
          float pupilR = 0.315 * uPupil * wobble;
          float pupilMask = smoothstep(pupilR + 0.022, pupilR - 0.022, rho);

          // Fibres: three angular frequencies, broken so they are not stripes.
          float f1 = pow(clamp(1.0 - abs(fbm(vec2(phi * 26.0 + 1.7, rho * 3.0 + 1.2)) - 0.5) * 3.0, 0.0, 1.0), 1.6);
          float f2 = pow(clamp(1.0 - abs(fbm(vec2(phi * 58.0 + 4.3, rho * 3.4 + 3.0)) - 0.5) * 3.0, 0.0, 1.0), 1.6);
          float f3 = pow(clamp(1.0 - abs(fbm(vec2(phi * 120.0 + 9.1, rho * 4.0 + 6.0)) - 0.5) * 3.0, 0.0, 1.0), 1.6);
          float fib = f1 * 0.55 + f2 * 0.30 + f3 * 0.15;

          // Collarette and crypts.
          float collarette = exp(-pow((rho - 0.44) / 0.055, 2.0));
          float crypt = pow(clamp(fbm(vec2(phi * 9.0 + 2.0, rho * 7.0)) - 0.42, 0.0, 1.0) * 2.4, 1.4);

          // Colour ramp: golden near the pupil, deep brown outward.
          float t1 = smoothstep(0.0, 0.34, rho);
          float t2 = smoothstep(0.34, 0.72, rho);
          float t3 = smoothstep(0.72, 1.0, rho);
          vec3 icol = vec3(
            mix(mix(mix(uIrisA.r, uIrisB.r, t1), uIrisC.r, t2), 0.10, t3),
            mix(mix(mix(uIrisA.g, uIrisB.g, t1), uIrisC.g, t2), 0.07, t3),
            mix(mix(mix(uIrisA.b, uIrisB.b, t1), uIrisC.b, t2), 0.08, t3)
          );

          // Fibre contrast is what reads as detail.
          icol *= 0.44 + fib * 1.85;
          icol += collarette * vec3(0.16, 0.10, 0.04);
          icol *= 1.0 - crypt * vec3(0.55, 0.55, 0.50);

          // The iris is a concave bowl: shade it with depth.
          icol *= 0.72 + 0.28 * pow(clamp(1.0 - rho * 0.9, 0.0, 1.0), 0.6);

          // Limbal ring.
          icol *= mix(1.0, 0.35, smoothstep(0.80, 0.99, rho));

          // Pupil.
          icol = mix(icol, vec3(0.012, 0.010, 0.012), pupilMask);

          // Behind the cornea: very slightly dimmed and cooled.
          icol *= vec3(0.96, 0.97, 1.0);

          // Blend into the sclera at the limbus.
          float limbusAA = smoothstep(THETA_IRIS * 1.02, THETA_IRIS * 0.985, A);
          col = mix(vec3(0.62), icol, limbusAA);
        }

        // ── cornea: gloss, Fresnel and the environment reflection ────────────
        float inCornea = smoothstep(THETA_CORNEA, THETA_CORNEA * 0.86, A);

        // Fresnel rim of the wet film.
        float fres = pow(1.0 - clamp(facing, 0.0, 1.0), 4.2);
        float rimGloss = fres * 1.15 * inCornea;

        // Broad specular lobe over the front.
        float lobeD = length(vec2(q.x * 0.92 + 0.30, q.y * 0.92 - 0.34));
        float lobe = pow(clamp(1.0 - lobeD, 0.0, 1.0), 2.2) * 0.34 * inCornea;

        /*
           The environment reflection. Reflect the view ray off the sphere normal
           (which is what physically happens) and sample a window pattern where
           that ray lands. Because the reflected direction changes across a curved
           surface, the panes stretch and bend around the cornea by themselves —
           which is exactly why a painted rectangle can never look right.
        */
        vec3 V = vec3(0.0, 0.0, 1.0);
        float ndv = dot(N, V);
        vec3 R = norm3(2.0 * ndv * N - V);
        float D = 1.15;
        float wx = (R.x / max(0.22, R.z)) * D - 0.34;
        float wy = (R.y / max(0.22, R.z)) * D - 0.30;
        vec2 puv = fract(vec2(wx, wy) * 1.45 + 0.5);
        vec2 duv = min(puv, 1.0 - puv);
        float mull = min(smoothstep(0.012, 0.16, duv.x), smoothstep(0.012, 0.16, duv.y));
        float winR = length(vec2(wx + 0.10, wy + 0.02));
        float winShape = smoothstep(0.70, 0.08, winR);
        float frame = smoothstep(0.66, 0.60, winR);
        // Keep the reflection off the pupil: a pane landing exactly on the pupil
        // reads as a dark cross drawn on the eye rather than a reflection.
        float pupilGuard = 1.0 - inCornea * smoothstep(THETA_IRIS * 0.42, THETA_IRIS * 0.20, A) * 0.75;
        float window = mull * winShape * inCornea * frame * 0.62 * pupilGuard;

        // Softbox key light and a sharp glint.
        float key  = smoothstep(0.24, 0.03, length(vec2(q.x + 0.30, q.y - 0.30))) * inCornea;
        float key2 = smoothstep(0.075, 0.0, length(vec2(q.x + 0.055, q.y - 0.375))) * inCornea;

        float gloss = clamp(rimGloss + lobe + window * 1.05 + key * 0.9 + key2 * 0.85, 0.0, 1.9);
        col += gloss * vec3(0.92, 0.96, 1.0);

        // Tear film tint.
        col *= vec3(0.995, 0.998, 1.005);

        col = clamp(col, 0.0, 1.0);

        // Display-space conversion, matching the reference render.
        col = pow(col, vec3(1.0 / 1.9));

        // ── the eyelid, as a closing aperture ────────────────────────────────
        /*
           A blink is the lid coming down over the sphere. Squashing the sphere
           would be wrong (the eyeball does not change size), so the lid is drawn
           as a shaped occluder that sweeps down from the top, and its edge is a
           curve — an arc, not a line, because a lid follows the globe.
        */
        /*
           The lid only exists during a blink. At rest it must not clip the sphere
           at all — this is a whole eyeball, not an eye seen through a slit — so
           the lid line starts well above the sphere and sweeps down only as
           uBlink rises.
        */
        float lidEdge = 1.15 - uBlink * 2.30;
        float lidY = q.y - (lidEdge - 0.16 * (1.0 - q.x * q.x));
        float lid = smoothstep(-0.014, 0.014, lidY) * step(0.001, uBlink);
        // A thin bright waterline at the lid margin while it closes.
        float lidGlint = smoothstep(0.02, 0.0, abs(lidY + 0.008)) * step(0.02, uBlink) * 0.5;
        col += lidGlint * vec3(0.9, 0.95, 1.0);

        // ── alpha ────────────────────────────────────────────────────────────
        // The vertical fade: the eye dissolves before it reaches the headline.
        float yn = vUv.y;                       // 0 at the bottom of the canvas
        float fade = smoothstep(uFadeBottom, uFadeTop, yn);
        float a = edge * fade * (1.0 - lid) * uAlpha;

        gl_FragColor = vec4(col * a, a);
      }
    `;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.warn("eye shader:", gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSource);
    const fs = compile(gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn("eye link:", gl.getProgramInfoLog(prog));
      return;
    }
    gl.useProgram(prog);

    // One fullscreen triangle-pair.
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const U = {
      gaze: gl.getUniformLocation(prog, "uGaze"),
      pupil: gl.getUniformLocation(prog, "uPupil"),
      blink: gl.getUniformLocation(prog, "uBlink"),
      alpha: gl.getUniformLocation(prog, "uAlpha"),
      fadeTop: gl.getUniformLocation(prog, "uFadeTop"),
      fadeBottom: gl.getUniformLocation(prog, "uFadeBottom"),
      res: gl.getUniformLocation(prog, "uRes"),
      irisA: gl.getUniformLocation(prog, "uIrisA"),
      irisB: gl.getUniformLocation(prog, "uIrisB"),
      irisC: gl.getUniformLocation(prog, "uIrisC"),
    };

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    /* Amber iris, matching the reference. */
    gl.uniform3f(U.irisA, 0.62, 0.38, 0.13);
    gl.uniform3f(U.irisB, 0.44, 0.24, 0.11);
    gl.uniform3f(U.irisC, 0.26, 0.12, 0.06);

    /* The eyelid haze needs a colour that matches the page: black. */
    gl.uniform1f(U.alpha, 0.92);

    let cssW = 0;
    let cssH = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (!w || !h) return;
      const nw = Math.max(1, Math.round(w * dpr));
      const nh = Math.max(1, Math.round(h * dpr));
      if (nw === canvas.width && nh === canvas.height) return;
      canvas.width = nw;
      canvas.height = nh;
      cssW = w;
      cssH = h;
      gl.viewport(0, 0, nw, nh);
      gl.uniform2f(U.res, nw, nh);
      /* Fade: the eye is fully opaque until 34% up from the bottom, then
         dissolves to nothing by the bottom edge. That is the band that sits
         behind "Read the market". */
      gl.uniform1f(U.fadeTop, 0.062);
      gl.uniform1f(U.fadeBottom, 0.0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const frame = (now: number) => {
      raf.current = requestAnimationFrame(frame);
      const prev = lastFrame.current || now;
      lastFrame.current = now;
      let dt = Math.min(0.05, (now - prev) / 1000);
      if (dt <= 0) return;

      const t = target.current;
      while (dt > 0) {
        const h = Math.min(SUB, dt);
        dt -= h;
        vel.current.x += (-SPRING * (pos.current.x - t.x) - DAMPING * vel.current.x) * h;
        vel.current.y += (-SPRING * (pos.current.y - t.y) - DAMPING * vel.current.y) * h;
        pos.current.x += vel.current.x * h;
        pos.current.y += vel.current.y * h;
      }
      const gx = Math.max(-1.2, Math.min(1.2, pos.current.x));
      const gy = Math.max(-1.2, Math.min(1.2, pos.current.y));

      /* Pupil: contracts when the pointer moves fast, dilates when idle. The
         single most "alive" cue there is. */
      pupilTarget.current = 1 - Math.min(0.16, speed.current * 0.09);
      pupil.current += (pupilTarget.current - pupil.current) * Math.min(1, 0.08);

      /* Blink decays back open over ~130ms, and the shader shapes the lid. */
      if (blinkAmount.current > 0) {
        blinkAmount.current = Math.max(0, blinkAmount.current - 0.045);
      }

      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(U.gaze, gx * GAZE_LIMIT, gy * GAZE_LIMIT);
      gl.uniform1f(U.pupil, pupil.current);
      gl.uniform1f(U.blink, blinkAmount.current);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      void cssW;
      void cssH;
    };
    raf.current = requestAnimationFrame(frame);

    /* The canvas replaces the SVG fallback once it is actually running. */
    if (fallback) fallback.style.opacity = "0";
    canvas.style.opacity = "1";

    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      raf.current = null;
      lastFrame.current = 0;
      ro.disconnect();
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      const lose = gl.getExtension("WEBGL_lose_context");
      lose?.loseContext();
    };
  }, []);

  useEffect(() => {
    const disarm = armEyeAudio();
    return disarm;
  }, []);

  return (
    <div
      data-hero-eye
      className={className}
      style={{ position: "relative", width: "100%", height: "100%" }}
    >
      {/*
         The WebGL eyeball. It is the artwork AND the animation: every frame is
         shaded from the sphere's analytic normal, so the specular, the limbus and
         the iris foreshortening all follow the gaze for free.
      */}
      <canvas
        ref={canvasRef}
        aria-hidden
        style={{
          display: "block",
          width: "100%",
          height: "100%",
          opacity: 0,
          transition: "opacity 500ms ease",
        }}
      />
      {/*
         Server-rendered fallback: the previous SVG eye, shown until the GL
         context is running, and left in place if WebGL is unavailable.
      */}
      <div
        ref={fallbackRef}
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          opacity: 1,
          transition: "opacity 500ms ease",
          pointerEvents: "none",
        }}
      >
        <FallbackEye />
      </div>
    </div>
  );
}

/**
 * The static fallback and pre-hydration artwork.
 *
 * Kept deliberately close to the shader's output — same amber ramp, same limbal
 * ring, same specular placement — so the swap from SVG to GPU is not a visual
 * jump, and so the painted eye is still convincing if WebGL never starts.
 */
function FallbackEye() {
  return (
    <svg viewBox="0 0 320 300" fill="none" aria-hidden className="block h-full w-full">
      <defs>
        <radialGradient id="fbSclera" cx="0.46" cy="0.42" r="0.62">
          <stop offset="0" stopColor="#F5F3F0" />
          <stop offset="0.6" stopColor="#EDE9E5" />
          <stop offset="0.88" stopColor="#CFC9C3" />
          <stop offset="1" stopColor="#9A948F" />
        </radialGradient>
        <radialGradient id="fbIris" cx="0.42" cy="0.34" r="0.72">
          <stop offset="0" stopColor="#C79A55" />
          <stop offset="0.28" stopColor="#9E6E32" />
          <stop offset="0.62" stopColor="#5A3A18" />
          <stop offset="0.88" stopColor="#2A1A0B" />
          <stop offset="1" stopColor="#12100C" />
        </radialGradient>
        <radialGradient id="fbPupil" cx="0.5" cy="0.4" r="0.7">
          <stop offset="0" stopColor="#0B0A0A" />
          <stop offset="1" stopColor="#000000" />
        </radialGradient>
        <radialGradient id="fbGloss" cx="0.36" cy="0.3" r="0.4">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.85" />
          <stop offset="0.45" stopColor="#EAF6FF" stopOpacity="0.18" />
          <stop offset="1" stopColor="#EAF6FF" stopOpacity="0" />
        </radialGradient>
        <clipPath id="fbClip">
          <circle cx="160" cy="150" r="140" />
        </clipPath>
      </defs>

      <circle cx="160" cy="150" r="140" fill="url(#fbSclera)" />
      <g clipPath="url(#fbClip)">
        {/* veins */}
        <g stroke="#B04A45" fill="none" strokeLinecap="round" opacity="0.5">
          <path d="M20 110 q40 16 62 4 q28 -14 34 10" strokeWidth="1.1" />
          <path d="M16 168 q52 -10 76 8 q20 14 34 2" strokeWidth="1.4" />
          <path d="M300 104 q-40 18 -60 6 q-26 -12 -32 12" strokeWidth="1.1" />
          <path d="M304 176 q-46 -14 -72 6 q-18 12 -30 0" strokeWidth="1.3" />
        </g>
        {/* iris */}
        <circle cx="160" cy="150" r="66" fill="url(#fbIris)" />
        <circle cx="160" cy="150" r="66" fill="none" stroke="#0A0A0A" strokeOpacity="0.6" strokeWidth="6" />
        <circle cx="160" cy="150" r="26" fill="url(#fbPupil)" />
        {/* specular */}
        <circle cx="160" cy="150" r="70" fill="url(#fbGloss)" />
        <ellipse cx="134" cy="116" rx="20" ry="13" fill="#FFFFFF" opacity="0.9" transform="rotate(-18 134 116)" />
        <circle cx="140" cy="106" r="5" fill="#FFFFFF" />
      </g>
    </svg>
  );
}
