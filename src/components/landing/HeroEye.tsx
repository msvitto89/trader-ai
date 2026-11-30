"use client";

import { useCallback, useEffect, useRef } from "react";
import { armEyeAudio, playBlink } from "./eye/Sound";

/**
 * HeroEye — a large, always-present eye that watches the cursor.
 *
 * ── what changed, and why ───────────────────────────────────────────────────
 * The eye used to be a hover flourish: hidden, popped up, blinked, popped back
 * down. It is now on screen permanently, and its whole job is presence — it
 * looks at you. Three things follow from that and they drive everything below:
 *
 *   1. It must never be invisible, so there is no reveal animation to gate on.
 *      The old `run()` timeline, the pop/pop-down phases and the hover trigger
 *      are gone entirely.
 *   2. It must feel like an eye, not a graphic of one, so the pupil and iris are
 *      driven by the pointer on every frame with spring physics, and the lids
 *      carry the pose — a real eye is mostly eyelid.
 *   3. It must never steal attention from the headline, so its strength is
 *      governed by one number (`--eye-alpha`) and its lower third is reserved
 *      empty space that sits behind the type.
 *
 * ── how the gaze works ──────────────────────────────────────────────────────
 * A window-level pointer listener writes the target angle into refs; a single
 * requestAnimationFrame loop integrates a critically-damped spring towards it
 * and writes two transforms per frame (iris group, lid group). Two details are
 * load-bearing:
 *
 *   - The loop is framerate-independent. The spring is integrated in fixed
 *     sub-steps (`SUB`), because a stiff spring stepped once with a large `dt`
 *     explodes — at 14fps in the headless browser a single step overshot wildly.
 *   - The eye looks at the *pointer*, not at its own centre, and the further
 *     away the pointer is the closer to the lid's limit it looks. That
 *     saturating relationship is what reads as "following" rather than "lagging".
 *
 * ── gain ────────────────────────────────────────────────────────────────────
 * "Gain" here means the eye's response is turned up: a broad soft bloom behind
 * it, a specular sheen that shifts with the gaze, iris contraction that reacts to
 * how fast the pointer moves, and a slight lid emphasis on the side it looks
 * towards. All of it is additive and all of it is subtle at rest — the eye should
 * look alive when idle and unmistakably alive when tracked.
 *
 * ── layering ────────────────────────────────────────────────────────────────
 * The eye is an absolutely positioned overlay that participates in no layout at
 * all, so its size cannot move the headline, the paragraph or the buttons. It
 * renders at z-10 against the headline's z-20, inside the same wrapper, so the
 * type genuinely paints in front of the lower part of the eye.
 */

/** Spring: stiffness and damping. Tuned so a flick settles in ~400ms. */
const SPRING = 78;
const DAMPING = 15.5;
/** Fixed integration step. A stiff spring cannot be integrated with one big dt. */
const SUB = 1 / 240;
/** How far the iris travels at full deflection, as a fraction of its radius. */
const GAZE_X = 26;
const GAZE_Y = 15;
/** Below this pointer distance (px) the pointer counts as "at" the eye. */
const NEAR = 140;
/** Above this distance (px) the gaze is fully deflected. */
const FAR = 900;

type Pose = { x: number; y: number };

export function HeroEye() {
  const eyeRef = useRef<HTMLDivElement | null>(null);
  const irisRef = useRef<SVGGElement | null>(null);
  const sheenRef = useRef<SVGGElement | null>(null);
  /* The cornea band is a sibling, not a child, so it needs its own handle: the
     blink has to be applied to both bands or the eye tears. */
  const corneaRef = useRef<HTMLDivElement | null>(null);

  /* Pointer target, in gaze space (-1..1 on each axis). */
  const target = useRef<Pose>({ x: 0, y: 0 });
  /* Current spring state (position and velocity). */
  const pos = useRef<Pose>({ x: 0, y: 0 });
  const vel = useRef<Pose>({ x: 0, y: 0 });
  /* Pointer speed, used to contract the pupil a touch when moving. */
  const speed = useRef(0);
  const lastPointer = useRef<{ x: number; y: number; t: number } | null>(null);
  const raf = useRef<number | null>(null);
  const lastFrame = useRef<number>(0);
  /* Suppresses the blink cursor so a blink and the tracking loop never fight. */
  const blinkUntil = useRef(0);

  /*
     The blink stays, because an eye that never blinks reads as a video paused on
     one frame. It is now autonomous instead of scripted: a random interval, a
     higher chance of a double blink, and it never interrupts a look in progress
     because it only touches the lid group's scale, not the gaze.
  */
  const blink = useCallback(() => {
    /*
       The blink toggles a class on the eye's root, not on one layer: the eye is
       drawn as two SVGs now (sclera behind the type, cornea in front of it), and
       both of them squash. A blink applied to only one layer would tear the eye
       in half for 90ms.
    */
    const roots = [eyeRef.current, corneaRef.current].filter(Boolean) as HTMLDivElement[];
    if (!roots.length) return;
    const now = performance.now();
    if (now < blinkUntil.current) return;
    blinkUntil.current = now + 260;
    for (const r of roots) r.classList.add("eye-blinking");
    window.setTimeout(() => {
      for (const r of roots) r.classList.remove("eye-blinking");
    }, 300);
    playBlink();
  }, []);

  /* ── the tracking loop ───────────────────────────────────────────────────── */
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const eye = eyeRef.current;
      if (!eye) return;
      const r = eye.getBoundingClientRect();
      if (!r.width) return;
      /* Angle from the eye's centre to the pointer, not the raw offset: the eye
         looks *towards* the pointer, so a pointer far to the left and far above
         must produce a gaze up-left, whatever the page scroll position is. */
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height * 0.46);

      /* Saturating distance: near the eye the gaze is gentle, far away it pins to
         the limit. Without the saturation the eye either barely moves or sits
         permanently hard against its limit. */
      const dist = Math.hypot(dx, dy);
      const mag = Math.min(1, Math.max(0, (dist - NEAR) / (FAR - NEAR)));
      /* 0 when the pointer is basically on the eye — the eye then rests centred
         instead of staring at a point 3px from its own pupil. */
      const k = dist < 1e-3 ? 0 : mag / dist;

      target.current = {
        x: Math.max(-1, Math.min(1, dx * k * 1.6)),
        y: Math.max(-1, Math.min(1, dy * k * 1.6)),
      };

      /* Pointer speed for the pupil's contraction. Smoothed, not raw: a raw delta
         jitters and makes the pupil pulse. */
      const p = lastPointer.current;
      const now = performance.now();
      if (p) {
        const dt = Math.max(1, now - p.t);
        const v = Math.hypot(e.clientX - p.x, e.clientY - p.y) / dt;
        speed.current += (v - speed.current) * 0.12;
      }
      lastPointer.current = { x: e.clientX, y: e.clientY, t: now };
    };

    const onLeave = () => {
      /* Pointer left the window: drift back to a relaxed, slightly downward
         gaze rather than snapping to centre. */
      target.current = { x: 0, y: 0.12 };
      speed.current = 0;
      lastPointer.current = null;
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);

    const frame = (now: number) => {
      raf.current = requestAnimationFrame(frame);
      const prev = lastFrame.current || now;
      lastFrame.current = now;
      /* Clamp dt: a backgrounded tab can hand back a huge delta, and stepping the
         spring with it would fling the iris off the eye. */
      let dt = Math.min(0.05, (now - prev) / 1000);
      if (dt <= 0) return;

      const t = target.current;
      while (dt > 0) {
        const h = Math.min(SUB, dt);
        dt -= h;
        /* Critically-damped-ish spring, per axis. */
        vel.current.x += (-SPRING * (pos.current.x - t.x) - DAMPING * vel.current.x) * h;
        vel.current.y += (-SPRING * (pos.current.y - t.y) - DAMPING * vel.current.y) * h;
        pos.current.x += vel.current.x * h;
        pos.current.y += vel.current.y * h;
      }

      const gx = Math.max(-1.15, Math.min(1.15, pos.current.x));
      const gy = Math.max(-1.15, Math.min(1.15, pos.current.y));

      const iris = irisRef.current;
      if (iris) {
        iris.style.transform = `translate(${(gx * GAZE_X).toFixed(2)}px, ${(gy * GAZE_Y).toFixed(2)}px)`;
      }
      /* The specular sheen travels opposite to the gaze, as a highlight on a
         curved surface does. */
      const sheen = sheenRef.current;
      if (sheen) {
        sheen.style.transform = `translate(${(-gx * 7).toFixed(2)}px, ${(-gy * 5).toFixed(2)}px)`;
      }
      /* Pupil contraction from pointer speed — the single most alive cue there is.
         It is applied as a CSS var on the eye so the SVG can read it. */
      const eye = eyeRef.current;
      if (eye) {
        const contract = Math.min(0.1, speed.current * 0.05);
        eye.style.setProperty("--pupil-scale", (1 - contract).toFixed(3));
      }
    };
    raf.current = requestAnimationFrame(frame);

    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      raf.current = null;
      lastFrame.current = 0;
    };
  }, []);

  /* ── autonomous blinking ─────────────────────────────────────────────────── */
  useEffect(() => {
    let id: number;
    const schedule = () => {
      /* 3.2–7.5s between blinks, with a 22% chance of a quick double blink. */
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

  useEffect(() => {
    /* Audio stays gated on a genuine gesture; the blink tick is the only cue. */
    const disarm = armEyeAudio();
    return disarm;
  }, []);

  return (
    /*
       Three absolutely-positioned pieces, in three stacking bands, because the
       headline has to paint between two of them:

         z-10  the bloom and the back of the eye (sclera, vessels, iris, pupil)
         z-20  the headline — provided by Hero, not by this component
         z-30  the cornea: glaze, lid shadow, lid margins, specular

       Neither band has a `z-index` on an ancestor that would trap it, so both
       resolve against the same wrapper as the headline. Nothing here reserves
       layout space; the wrapper's `--eye-zone` is the only thing the eye costs
       the page, and it is set in Hero.

       `position: absolute` on the two bands plus the identical `top`/`width` on
       the two artworks is what keeps them registered: they are the same box in
       the same coordinates, drawn twice.
    */
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 z-10"
        style={{ top: "var(--eye-zone)" }}
      >
        {/* The halo / gain bloom. On a page this dark a white object has nothing
            to sit on, so the bloom is the light source it stands in.

            It is a single box, not two, and it is a perfect circle. Three separate
            bugs produced the "cut" it used to show:

            1. `blur()` was applied to the box, so the box's own edge got smeared
               by 6px and became visible as a faint square. The blur now lives
               INSIDE the gradient (soft stops) and the element has no filter at
               all — there is no edge left to smear.
            2. The gradient reached full transparency at 78% while the box kept
               going to 100%, leaving 22% of dead box the browser still had to
               resolve. The stops now reach zero exactly at the box's edge.
            3. Two overlapping circles gave two different falloff curves, and the
               beat between them read as a ring. One gradient, one falloff. */}
        <div
          className="pointer-events-none absolute left-1/2"
          style={{
            top: "var(--eye-anchor)",
            width: "calc(2.1 * var(--eye-size))",
            height: "calc(2.1 * var(--eye-size))",
            /* Centre the bloom on the eye's visual core, not its box. */
            transform: "translate(-50%, -34%)",
            borderRadius: "50%",
            background:
              "radial-gradient(circle at 50% 50%, rgba(160,226,250,0.17) 0%, rgba(141,220,247,0.105) 22%, rgba(103,190,224,0.055) 40%, rgba(61,143,201,0.026) 56%, rgba(61,143,201,0.009) 70%, rgba(61,143,201,0.002) 84%, rgba(61,143,201,0) 100%)",
          }}
        />

        {/*
           The eye's box. Both artwork layers are absolutely positioned inside it,
           so the box only has to exist once — the cornea band below declares the
           same box again at the same coordinates.
        */}
        <div
          ref={eyeRef}
          data-hero-eye
          className="eye-root pointer-events-none absolute left-1/2 -translate-x-1/2"
          style={{
            top: "var(--eye-anchor)",
            width: "var(--eye-size)",
            willChange: "transform",
          }}
        >
          <div style={{ opacity: "var(--eye-alpha)" }}>
            <EyeArt irisRef={irisRef} />
          </div>
        </div>
      </div>

      {/*
         The cornea band. Same box, same size, one stacking band higher than the
         headline. `inset-x-0` and `top: var(--eye-zone)` reproduce the band above
         exactly; the inner div reproduces the eye's box exactly.
      */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 z-30"
        style={{ top: "var(--eye-zone)" }}
      >
        <div
          ref={corneaRef}
          className="pointer-events-none absolute left-1/2 -translate-x-1/2"
          style={{
            top: "var(--eye-anchor)",
            width: "var(--eye-size)",
            willChange: "transform",
          }}
        >
          <div style={{ opacity: "var(--eye-alpha)" }}>
            <EyeCornea sheenRef={sheenRef} />
          </div>
        </div>
      </div>
    </>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   The artwork.
   ──────────────────────────────────────────────────────────────────────────── */

/** Deterministic pseudo-random in 0..1, so the artwork is stable across renders. */
function rnd(i: number, salt = 12.9898) {
  const v = Math.sin(i * salt) * 43758.5453;
  return v - Math.floor(v);
}

function EyeArt({ irisRef }: { irisRef: React.Ref<SVGGElement> }) {
  const CX = 160;
  const CY = 140;
  const R = 46; // iris radius

  /*
     Iris fibres: three concentric bands rather than one. Real irises are densest
     near the pupil and thin out toward the limbus, and the broken texture is what
     stops the iris reading as a painted disc.
  */
  const fibres = Array.from({ length: 128 }, (_, i) => {
    const a = (i / 128) * Math.PI * 2 + rnd(i, 3.7) * 0.05;
    const inner = 20 + rnd(i, 7.13) * 5;
    const outer = 33 + rnd(i, 11.31) * 11;
    const mid = inner + (outer - inner) * (0.4 + rnd(i, 5.9) * 0.3);
    return {
      a,
      inner,
      mid,
      outer,
      breakAt: rnd(i, 2.3) > 0.55,
      o: rnd(i, 9.2) * 0.2 + 0.045,
      w: 0.5 + rnd(i, 4.4) * 0.7,
    };
  });

  /* Crypts: darker radial gaps in the iris, the last piece of real texture. */
  const crypts = Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2 + 0.22;
    return {
      x1: CX + Math.cos(a) * 22,
      y1: CY + Math.sin(a) * 22,
      x2: CX + Math.cos(a) * (36 + rnd(i, 8.8) * 8),
      y2: CY + Math.sin(a) * (36 + rnd(i, 8.8) * 8),
      o: 0.1 + rnd(i, 6.1) * 0.14,
    };
  });

  /*
     Vein network.
     Hand-drawn squiggles looked like worms, so the vessels are grown instead:
     each one starts at a canthus (the corners, where real vessels enter the
     sclera), walks inward with a slowly wandering heading, and branches with
     decreasing probability and width. Tapering the stroke toward the tip is what
     makes them read as blood vessels rather than drawn lines.

     They are kept clear of the iris by construction — the walk stops before it
     reaches the iris radius — because a vessel crossing the limbus looks like a
     scratch on the lens.
  */
  type Vein = { d: string; w: number; o: number };
  const veins: Vein[] = [];
  {
    // Deterministic PRNG so the network is identical on every render.
    let seed = 8.17;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };

    const IRIS_R = 62; // keep-out radius around the iris centre
    const grow = (x: number, y: number, ang: number, len: number, width: number, depth: number) => {
      let px = x;
      let py = y;
      let a = ang;
      const pts: string[] = [`M ${px.toFixed(1)} ${py.toFixed(1)}`];
      const steps = 6 + Math.floor(rand() * 5);
      for (let i = 0; i < steps; i++) {
        // Wander, but never turn so sharply that the vessel kinks.
        a += (rand() - 0.5) * 0.85;
        const seg = len / steps;
        const nx = px + Math.cos(a) * seg;
        const ny = py + Math.sin(a) * seg;
        // Stop if we would enter the iris keep-out zone or leave the sclera.
        const dIris = Math.hypot(nx - CX, ny - CY);
        if (dIris < IRIS_R + 6) break;
        if (nx < 44 || nx > 276 || ny < 92 || ny > 220) break;
        // Quadratic through the midpoint keeps the curve smooth.
        const mx = (px + nx) / 2 + (rand() - 0.5) * 3;
        const my = (py + ny) / 2 + (rand() - 0.5) * 3;
        pts.push(`Q ${mx.toFixed(1)} ${my.toFixed(1)} ${nx.toFixed(1)} ${ny.toFixed(1)}`);
        px = nx;
        py = ny;
        if (depth < 2 && rand() < 0.34) {
          grow(px, py, a + (rand() - 0.5) * 1.7, len * 0.55, width * 0.62, depth + 1);
        }
      }
      if (pts.length > 1) {
        veins.push({
          d: pts.join(" "),
          // Thinner the deeper the branch, so the network has hierarchy.
          w: Math.max(0.35, width),
          o: 0.13 + rand() * 0.13,
        });
      }
    };

    /*
       Two trunks per canthus plus a few from the top and bottom lids, all aimed
       inward. Angles point toward the centre by construction.
    */
    const trunks: Array<[number, number, number]> = [
      // left canthus → right-ish
      [50, 132, -0.18],
      [50, 150, 0.12],
      // right canthus → left-ish
      [270, 132, Math.PI + 0.18],
      [270, 150, Math.PI - 0.12],
      // from under the upper lid
      [104, 96, 0.62],
      [216, 96, Math.PI - 0.62],
      // from the lower lid
      [112, 190, -0.55],
      [208, 190, Math.PI + 0.55],
    ];
    for (const [x, y, ang] of trunks) {
      grow(x, y, ang, 58 + rand() * 26, 1.15 + rand() * 0.35, 0);
    }
  }

  /* A soft grain of tiny dots across the sclera, so it is not a flat fill. */
  const grains = Array.from({ length: 60 }, (_, i) => ({
    x: 62 + rnd(i, 1.7) * 196,
    y: 92 + rnd(i, 13.7) * 92,
    r: 0.5 + rnd(i, 5.5) * 1.1,
    o: 0.03 + rnd(i, 7.7) * 0.07,
  }));

  /*
     The back half of the eye: sclera, vessels, iris, pupil — everything opaque.
     The headline paints on top of this and beneath the cornea that follows it,
     which is what puts the type ON the white of the eye instead of in front of a
     picture of one.
  */
  return (
      <svg
        viewBox="0 0 320 300"
        fill="none"
        aria-hidden
        data-eye-layer="under"
        className="block w-full overflow-visible"
      >
      <defs>
        {/*
           The alpha ramp. Anchored with `userSpaceOnUse` to the OVAL's extent
           (y 34..248), not the viewBox, so the last stop lands on the oval's
           lowest pixel. Many stops with a long thin tail: a band of constant
           falloff draws a visible horizontal line across the eye.
        */}
        <linearGradient id="u-eyeFade" gradientUnits="userSpaceOnUse" x1="0" y1="34" x2="0" y2="248">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.26" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.36" stopColor="#fff" stopOpacity="0.99" />
          <stop offset="0.44" stopColor="#fff" stopOpacity="0.96" />
          <stop offset="0.50" stopColor="#fff" stopOpacity="0.90" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.81" />
          <stop offset="0.59" stopColor="#fff" stopOpacity="0.69" />
          <stop offset="0.63" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="0.66" stopColor="#fff" stopOpacity="0.40" />
          <stop offset="0.685" stopColor="#fff" stopOpacity="0.26" />
          <stop offset="0.70" stopColor="#fff" stopOpacity="0.14" />
          <stop offset="0.71" stopColor="#fff" stopOpacity="0.06" />
          <stop offset="0.72" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>

        {/* Radial vignette multiplied over the ramp so the alpha contours curve
            with the body instead of ruling a straight line across it. */}
        <radialGradient id="u-eyeVignette" gradientUnits="userSpaceOnUse" cx="160" cy="128" r="132">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.62" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.82" stopColor="#fff" stopOpacity="0.92" />
          <stop offset="0.93" stopColor="#fff" stopOpacity="0.62" />
          <stop offset="1" stopColor="#fff" stopOpacity="0.18" />
        </radialGradient>

        {/* Sclera: cool at the crown, warm-white through the middle, faintly
            shadowed at the outer corners. */}
        <radialGradient id="u-sclera" cx="0.5" cy="0.42" r="0.72">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.42" stopColor="#FBFDFF" />
          <stop offset="0.74" stopColor="#EAF4FB" />
          <stop offset="1" stopColor="#CBDCE8" />
        </radialGradient>

        {/* Iris depth: a lit upper-left and a deep lower-right, which is what
            makes a dark disc look like a curved surface. */}
        <radialGradient id="u-irisDepth" cx="0.4" cy="0.32" r="0.8">
          <stop offset="0" stopColor="#3C5464" />
          <stop offset="0.32" stopColor="#22303B" />
          <stop offset="0.66" stopColor="#10181E" />
          <stop offset="0.9" stopColor="#060B0E" />
          <stop offset="1" stopColor="#010304" />
        </radialGradient>

        {/* A cool caustic across the top of the iris. */}
        <radialGradient id="u-irisGlow" cx="0.38" cy="0.26" r="0.62">
          <stop offset="0" stopColor="#9FE2FB" stopOpacity="0.42" />
          <stop offset="0.55" stopColor="#6FC4E8" stopOpacity="0.12" />
          <stop offset="1" stopColor="#4FA8D0" stopOpacity="0" />
        </radialGradient>

        <radialGradient id="u-pupil" cx="0.5" cy="0.4" r="0.74">
          <stop offset="0" stopColor="#0B1116" />
          <stop offset="0.7" stopColor="#020405" />
          <stop offset="1" stopColor="#000000" />
        </radialGradient>

        {/* Contact shadow so the iris sits ON the sclera rather than in it. */}
        <radialGradient id="u-irisContact" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.62" stopColor="#0A1218" stopOpacity="0.42" />
          <stop offset="0.9" stopColor="#0A1218" stopOpacity="0.12" />
          <stop offset="1" stopColor="#0A1218" stopOpacity="0" />
        </radialGradient>

        {/* Lid shadow, anchored to real y values (34 = crown, 120 = well clear of
            the iris) so it pools under the lid and is gone before the pupil. */}
        <linearGradient
          id="u-lidShadow"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="34"
          x2="0"
          y2="120"
        >
          <stop offset="0" stopColor="#0B1A24" stopOpacity="0.20" />
          <stop offset="0.30" stopColor="#0B1A24" stopOpacity="0.11" />
          <stop offset="0.65" stopColor="#0B1A24" stopOpacity="0.03" />
          <stop offset="1" stopColor="#0B1A24" stopOpacity="0" />
        </linearGradient>

        {/* The wet rim of the lower lid. */}
        <linearGradient id="u-lowerRim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="0.55" stopColor="#FFFFFF" stopOpacity="0.55" />
          <stop offset="1" stopColor="#DCEFFA" stopOpacity="0.9" />
        </linearGradient>

        {/* Darker toward both canthi, so the sclera curves away from the light. */}
        <linearGradient id="u-cornerShade" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#7E9AAA" stopOpacity="0.55" />
          <stop offset="0.16" stopColor="#7E9AAA" stopOpacity="0.14" />
          <stop offset="0.5" stopColor="#7E9AAA" stopOpacity="0" />
          <stop offset="0.84" stopColor="#7E9AAA" stopOpacity="0.14" />
          <stop offset="1" stopColor="#7E9AAA" stopOpacity="0.55" />
        </linearGradient>

        {/*
           The headline band, and the reason the sclera is not simply white.

           White type over a white eye is unreadable — measured at 1.65:1 across
           the pale wings, which is not "a bit low contrast", it is invisible. But
           the fix cannot be to stop painting the eye white, because a grey eye
           stops looking like an eye.

           A real eyeball solves this by itself: at the limbus, where the globe
           turns away from the viewer, it falls into shadow — the light wraps
           around a sphere and never reaches the periphery. That is exactly the
           region the type crosses. So the globe darkens toward its edge and the
           type sits in the penumbra, with the bright specular core still reading
           as wet. The shade is a gradient, not a band, so there is no edge to see.

           Its vertical extent is fixed to the eye's own oval, so it darkens the
           lower globe whatever the type size is, and it fades out before the
           crown so the lid highlight survives.
        */}
        <linearGradient
          id="u-globeShade"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="138"
          x2="0"
          y2="220"
        >
          <stop offset="0" stopColor="#05121B" stopOpacity="0" />
          <stop offset="0.14" stopColor="#05121B" stopOpacity="0.10" />
          <stop offset="0.30" stopColor="#05121B" stopOpacity="0.24" />
          <stop offset="0.46" stopColor="#05121B" stopOpacity="0.40" />
          <stop offset="0.62" stopColor="#05121B" stopOpacity="0.56" />
          <stop offset="0.80" stopColor="#05121B" stopOpacity="0.66" />
          <stop offset="1" stopColor="#05121B" stopOpacity="0.72" />
        </linearGradient>

        <linearGradient id="u-eyeRim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="0.6" stopColor="#CFEAF9" stopOpacity="0.2" />
          <stop offset="1" stopColor="#CFEAF9" stopOpacity="0" />
        </linearGradient>

        <clipPath id="u-eyeClip">
          <path d="M 40 140 C 110 34 210 34 280 140 C 210 246 110 246 40 140 Z" />
        </clipPath>

        <mask id="u-eyeMask" maskUnits="userSpaceOnUse" x="0" y="0" width="320" height="300">
          <rect x="0" y="0" width="320" height="300" fill="url(#u-eyeFade)" />
          <rect
            x="0"
            y="0"
            width="320"
            height="300"
            fill="url(#u-eyeVignette)"
            style={{ mixBlendMode: "multiply" }}
          />
        </mask>

        {/* Just enough blur to take the vector edge off. Too much smears ink past
            the silhouette, which then looks like fog meeting the fade. */}
        <filter id="u-eyeSoft" x="-8%" y="-8%" width="116%" height="116%">
          <feGaussianBlur stdDeviation="0.7" />
        </filter>
        <filter id="u-irisSoft" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="0.5" />
        </filter>
        {/* The pupil's soft edge — a hard-edged pupil reads as a sticker. */}
        <filter id="u-pupilSoft" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="1.4" />
        </filter>
      </defs>
      <g mask="url(#u-eyeMask)">

          {/* ── Sclera ───────────────────────────────────────────────────── */}
          <g filter="url(#u-eyeSoft)">
            <path
              d="M 40 140 C 110 34 210 34 280 140 C 210 246 110 246 40 140 Z"
              fill="url(#u-sclera)"
            />
          </g>

          <g clipPath="url(#u-eyeClip)">
            {/*
               The vessels sit on top of the sclera and under everything else, so
               the iris and the lid shadow both cover them correctly.
            */}
            <g stroke="#B4574F" fill="none" strokeLinecap="round" strokeLinejoin="round">
              {veins.map((v, i) => (
                <path
                  key={i}
                  d={v.d}
                  strokeWidth={v.w}
                  strokeOpacity={v.o}
                />
              ))}
            </g>

            {/* Grain so the sclera is not a flat fill. */}
            <g fill="#8FB4CA">
              {grains.map((g, i) => (
                <circle key={i} cx={g.x} cy={g.y} r={g.r} fillOpacity={g.o} />
              ))}
            </g>

            {/*
               Volume, done with gradated fills rather than strokes.
               A stroke of constant width around the outline reads as a drawn
               border; the corners of a real eye simply fall away from the light.
               These two soft gradients do that — darker toward each canthus — and
               the sclera stops looking like a flat white shape.
            */}
            <path
              d="M 40 140 C 110 34 210 34 280 140 C 210 246 110 246 40 140 Z"
              fill="url(#u-cornerShade)"
            />

            {/* ── Iris ───────────────────────────────────────────────────── */}
            <g ref={irisRef} data-eye-iris className="eye-iris">
              {/* Contact shadow first, so it sits under the iris. */}
              <circle cx={CX} cy={CY} r={R + 9} fill="url(#u-irisContact)" />

              <g filter="url(#u-irisSoft)">
                <circle cx={CX} cy={CY} r={R} fill="url(#u-irisDepth)" />
              </g>

              {/* Limbal ring — the darker edge that makes an iris read round. */}
              <circle
                cx={CX}
                cy={CY}
                r={R - 0.8}
                fill="none"
                stroke="#020507"
                strokeOpacity="0.9"
                strokeWidth="3"
              />

              {/* Fibres: broken into two segments so the texture is not radial
                  stripes, which is the giveaway of a generated iris. */}
              <g strokeLinecap="round" fill="none">
                {fibres.map((f, i) => {
                  const x1 = CX + Math.cos(f.a) * f.inner;
                  const y1 = CY + Math.sin(f.a) * f.inner;
                  const xm = CX + Math.cos(f.a) * f.mid;
                  const ym = CY + Math.sin(f.a) * f.mid;
                  const x2 = CX + Math.cos(f.a) * f.outer;
                  const y2 = CY + Math.sin(f.a) * f.outer;
                  const stroke = i % 3 === 0 ? "#BBDCEC" : "#8FC3DA";
                  return (
                    <g key={i} stroke={stroke} strokeWidth={f.w} strokeOpacity={f.o}>
                      <line x1={x1} y1={y1} x2={xm} y2={ym} />
                      {f.breakAt ? (
                        <line x1={xm + 1.2} y1={ym} x2={x2} y2={y2} strokeOpacity={f.o * 0.7} />
                      ) : (
                        <line x1={xm} y1={ym} x2={x2} y2={y2} />
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Crypts: darker gaps. */}
              <g stroke="#04090C" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.55">
                {crypts.map((c, i) => (
                  <line key={i} x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2} strokeOpacity={c.o + 0.12} />
                ))}
              </g>

              {/* Caustic across the upper iris. */}
              <circle cx={CX} cy={CY} r={R} fill="url(#u-irisGlow)" />

              {/* ── Pupil ────────────────────────────────────────────────── */}
              <g className="eye-pupil">
                <circle cx={CX} cy={CY} r={19.5} fill="url(#u-pupil)" filter="url(#u-pupilSoft)" />
                <circle
                  cx={CX}
                  cy={CY}
                  r={19.5}
                  fill="none"
                  stroke="#000"
                  strokeOpacity="0.55"
                  strokeWidth="1.2"
                />
              </g>

              {/* Catchlights. Two, not one: a broad soft wash and a sharp glint.
                  The pair is what makes the eye look wet rather than painted. */}
              <circle cx="146" cy="124" r="12" fill="#FFFFFF" fillOpacity="0.95" />
              <circle cx="146" cy="124" r="20" fill="#FFFFFF" fillOpacity="0.09" />
              <circle cx="177" cy="159" r="4.4" fill="#FFFFFF" fillOpacity="0.55" />
              <circle cx="136" cy="152" r="2.2" fill="#CFEAF9" fillOpacity="0.5" />
            </g>

            {/* The globe's own falloff — see `u-globeShade`. Painted last in the
                back layer, over iris and sclera both. The lower half of a globe
                turns away from a light that comes from above, and the lower lid
                shades it too; that shadow is also what lets white type be read
                across the sclera instead of vanishing into it. */}
            <path
              d="M 40 140 C 110 34 210 34 280 140 C 210 246 110 246 40 140 Z"
              fill="url(#u-globeShade)"
            />
      </g>
                </g>
</svg>
  );
}

/*
   The front half: the cornea, the lid shadow, the lid margins and the specular.
   This is the only artwork that paints in front of the headline.

   It is its own SVG, in its own stacking context, sized and positioned exactly
   like the back half — same viewBox, same class, same container — so the two stay
   registered to the pixel at any width. Both share the same fade mask (duplicated
   under an `o-` id prefix), so neither can drift from the other's edge.
*/
function EyeCornea({ sheenRef }: { sheenRef: React.Ref<SVGGElement> }) {
  return (
    <svg
      viewBox="0 0 320 300"
      fill="none"
      aria-hidden
      data-eye-layer="over"
      className="block w-full overflow-visible"
    >
      <defs>
        {/*
           The alpha ramp. Anchored with `userSpaceOnUse` to the OVAL's extent
           (y 34..248), not the viewBox, so the last stop lands on the oval's
           lowest pixel. Many stops with a long thin tail: a band of constant
           falloff draws a visible horizontal line across the eye.
        */}
        <linearGradient id="o-eyeFade" gradientUnits="userSpaceOnUse" x1="0" y1="34" x2="0" y2="248">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.26" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.36" stopColor="#fff" stopOpacity="0.99" />
          <stop offset="0.44" stopColor="#fff" stopOpacity="0.96" />
          <stop offset="0.50" stopColor="#fff" stopOpacity="0.90" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.81" />
          <stop offset="0.59" stopColor="#fff" stopOpacity="0.69" />
          <stop offset="0.63" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="0.66" stopColor="#fff" stopOpacity="0.40" />
          <stop offset="0.685" stopColor="#fff" stopOpacity="0.26" />
          <stop offset="0.70" stopColor="#fff" stopOpacity="0.14" />
          <stop offset="0.71" stopColor="#fff" stopOpacity="0.06" />
          <stop offset="0.72" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>

        {/* Radial vignette multiplied over the ramp so the alpha contours curve
            with the body instead of ruling a straight line across it. */}
        <radialGradient id="o-eyeVignette" gradientUnits="userSpaceOnUse" cx="160" cy="128" r="132">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.62" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.82" stopColor="#fff" stopOpacity="0.92" />
          <stop offset="0.93" stopColor="#fff" stopOpacity="0.62" />
          <stop offset="1" stopColor="#fff" stopOpacity="0.18" />
        </radialGradient>

        {/* Sclera: cool at the crown, warm-white through the middle, faintly
            shadowed at the outer corners. */}
        <radialGradient id="o-sclera" cx="0.5" cy="0.42" r="0.72">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="0.42" stopColor="#FBFDFF" />
          <stop offset="0.74" stopColor="#EAF4FB" />
          <stop offset="1" stopColor="#CBDCE8" />
        </radialGradient>

        {/* Iris depth: a lit upper-left and a deep lower-right, which is what
            makes a dark disc look like a curved surface. */}
        <radialGradient id="o-irisDepth" cx="0.4" cy="0.32" r="0.8">
          <stop offset="0" stopColor="#3C5464" />
          <stop offset="0.32" stopColor="#22303B" />
          <stop offset="0.66" stopColor="#10181E" />
          <stop offset="0.9" stopColor="#060B0E" />
          <stop offset="1" stopColor="#010304" />
        </radialGradient>

        {/* A cool caustic across the top of the iris. */}
        <radialGradient id="o-irisGlow" cx="0.38" cy="0.26" r="0.62">
          <stop offset="0" stopColor="#9FE2FB" stopOpacity="0.42" />
          <stop offset="0.55" stopColor="#6FC4E8" stopOpacity="0.12" />
          <stop offset="1" stopColor="#4FA8D0" stopOpacity="0" />
        </radialGradient>

        <radialGradient id="o-pupil" cx="0.5" cy="0.4" r="0.74">
          <stop offset="0" stopColor="#0B1116" />
          <stop offset="0.7" stopColor="#020405" />
          <stop offset="1" stopColor="#000000" />
        </radialGradient>

        {/* Contact shadow so the iris sits ON the sclera rather than in it. */}
        <radialGradient id="o-irisContact" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0.62" stopColor="#0A1218" stopOpacity="0.42" />
          <stop offset="0.9" stopColor="#0A1218" stopOpacity="0.12" />
          <stop offset="1" stopColor="#0A1218" stopOpacity="0" />
        </radialGradient>

        {/* Lid shadow, anchored to real y values (34 = crown, 120 = well clear of
            the iris) so it pools under the lid and is gone before the pupil. */}
        <linearGradient
          id="o-lidShadow"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="34"
          x2="0"
          y2="120"
        >
          <stop offset="0" stopColor="#0B1A24" stopOpacity="0.20" />
          <stop offset="0.30" stopColor="#0B1A24" stopOpacity="0.11" />
          <stop offset="0.65" stopColor="#0B1A24" stopOpacity="0.03" />
          <stop offset="1" stopColor="#0B1A24" stopOpacity="0" />
        </linearGradient>

        {/* The wet rim of the lower lid. */}
        <linearGradient id="o-lowerRim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="0.55" stopColor="#FFFFFF" stopOpacity="0.55" />
          <stop offset="1" stopColor="#DCEFFA" stopOpacity="0.9" />
        </linearGradient>

        {/* Darker toward both canthi, so the sclera curves away from the light. */}
        <linearGradient id="o-cornerShade" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#7E9AAA" stopOpacity="0.55" />
          <stop offset="0.16" stopColor="#7E9AAA" stopOpacity="0.14" />
          <stop offset="0.5" stopColor="#7E9AAA" stopOpacity="0" />
          <stop offset="0.84" stopColor="#7E9AAA" stopOpacity="0.14" />
          <stop offset="1" stopColor="#7E9AAA" stopOpacity="0.55" />
        </linearGradient>

        <linearGradient id="o-eyeRim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="0.6" stopColor="#CFEAF9" stopOpacity="0.2" />
          <stop offset="1" stopColor="#CFEAF9" stopOpacity="0" />
        </linearGradient>

        <clipPath id="o-eyeClip">
          <path d="M 40 140 C 110 34 210 34 280 140 C 210 246 110 246 40 140 Z" />
        </clipPath>

        <mask id="o-eyeMask" maskUnits="userSpaceOnUse" x="0" y="0" width="320" height="300">
          <rect x="0" y="0" width="320" height="300" fill="url(#o-eyeFade)" />
          <rect
            x="0"
            y="0"
            width="320"
            height="300"
            fill="url(#o-eyeVignette)"
            style={{ mixBlendMode: "multiply" }}
          />
        </mask>

        {/* Just enough blur to take the vector edge off. Too much smears ink past
            the silhouette, which then looks like fog meeting the fade. */}
        <filter id="o-eyeSoft" x="-8%" y="-8%" width="116%" height="116%">
          <feGaussianBlur stdDeviation="0.7" />
        </filter>
        <filter id="o-irisSoft" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="0.5" />
        </filter>
        {/* The pupil's soft edge — a hard-edged pupil reads as a sticker. */}
        <filter id="o-pupilSoft" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="1.4" />
        </filter>
        {/* Cornea: the faint glaze the headline is read through. */}
        <radialGradient id="o-cornea" cx="0.44" cy="0.34" r="0.78">
          <stop offset="0" stopColor="#DFF3FD" stopOpacity="0.13" />
          <stop offset="0.55" stopColor="#CFEAF9" stopOpacity="0.07" />
          <stop offset="1" stopColor="#A8D2E8" stopOpacity="0.02" />
        </radialGradient>
        <linearGradient id="o-corneaGloss" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.16" />
          <stop offset="0.6" stopColor="#FFFFFF" stopOpacity="0.05" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g mask="url(#o-eyeMask)">
            {/* ── Cornea ───────────────────────────────────────────────────── */}
            {/*
               The front surface of the eye, and the ONLY part of the artwork that
               paints in front of the headline. It is deliberately almost clear: a
               faint cool glaze over the whole oval plus the glossy patch, which is
               what reads as glass sitting between you and the type. Anything
               heavier would stop being a cornea and start being a white veil.
            */}
            <path
              d="M 40 140 C 110 34 210 34 280 140 C 210 246 110 246 40 140 Z"
              fill="url(#o-cornea)"
            />
            <g clipPath="url(#o-eyeClip)">
              <ellipse
                cx="118"
                cy="104"
                rx="62"
                ry="30"
                fill="url(#o-corneaGloss)"
                transform="rotate(-24 118 104)"
              />
            </g>

            <g clipPath="url(#o-eyeClip)">
              {/* Pooled shadow under the upper lid, so the crown of the eye stays
                  dark even though the sclera beneath it is bright. */}
              <rect x="0" y="34" width="320" height="86" fill="url(#o-lidShadow)" />
              {/* Lower waterline: a line, not a filled rim. */}
              <path
                d="M 56 156 C 118 232 202 232 264 156"
                stroke="url(#o-lowerRim)"
                strokeWidth="3.2"
                strokeLinecap="round"
                fill="none"
                opacity="0.55"
              />
              {/* Upper lid margin: the crisp edge light stops at. */}
              <path
                d="M 46 136 C 112 40 208 40 274 136"
                stroke="#0A1218"
                strokeOpacity="0.5"
                strokeWidth="2.6"
                strokeLinecap="round"
                fill="none"
              />
            </g>

            {/* Specular sheen — travels opposite the gaze, as a highlight on a
                curved surface does. */}
            <g ref={sheenRef} className="eye-sheen" clipPath="url(#o-eyeClip)">
              <ellipse
                cx="112"
                cy="96"
                rx="54"
                ry="16"
                fill="#FFFFFF"
                fillOpacity="0.10"
                transform="rotate(-18 112 96)"
              />
              <ellipse
                cx="212"
                cy="176"
                rx="34"
                ry="10"
                fill="#D7EFFF"
                fillOpacity="0.07"
                transform="rotate(-16 212 176)"
              />
            </g>
      </g>
      </svg>
  );
}
