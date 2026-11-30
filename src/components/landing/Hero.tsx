"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { BrandMarquee } from "./BrandMarquee";
import { CandleField } from "./CandleField";
import { KineticText } from "./KineticText";
import { HeroEye } from "./HeroEye";
import { FadeInUp } from "./reveal";
import { Magnetic } from "./interactive";

/**
 * Hero composition.
 *
 * Layered like a print piece rather than a web banner:
 *   1. candle field  a live, generative candlestick chart that answers the
 *                    pointer with pops, RGB-split glitches and an OHLC readout
 *   2. grain         film noise to stop the gradients banding
 *   3. type          kinetic letters, pointer-reactive
 *
 * Everything below the fold is untouched; this is the only section that is
 * allowed to be an artwork, and the product itself stays restrained.
 */
export function Hero() {
  const objectWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        // The field recedes and dims as the hero leaves, so the next section
        // arrives over a clearing rather than over a busy chart.
        if (objectWrapRef.current) {
          objectWrapRef.current.style.transform = `translate3d(0, ${(y * -0.12).toFixed(1)}px, 0)`;
          objectWrapRef.current.style.opacity = String(Math.max(0, 1 - y / 820));
        }
      });
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <section
      id="about"
      /*
         `justify-center` is what makes the hero's own height unpredictable: the
         content block is taller than the viewport, so the section grows past
         `min-h-screen`, the centring has nothing to distribute, and the extra
         height lands ABOVE the content — pushing anything anchored to the top of
         the headline off the top of the screen. Starting from the top instead
         means every offset below is measured from a known edge.
      */
      /*
         `z-0` here is load-bearing: the fixed nav lives at z-50 in its own tree,
         and without a stacking context of its own the hero's z-10 eye and z-30
         hover trigger were able to paint over the nav — the badge pill and its
         ping dot ended up drawn across the nav's bottom edge. A stacking context
         on the section pins every one of those layers beneath it.
      */
      className="relative z-0 flex min-h-screen flex-col items-center justify-start overflow-hidden px-6 pb-20 pt-[104px]"
    >
      {/* 1 — interactive candle field: the artwork, and the subject */}
      <div
        ref={objectWrapRef}
        className="pointer-events-none absolute inset-0 -z-20 will-change-transform"
      >
        <CandleField />
      </div>

      {/* 4 — film grain: kills gradient banding on wide displays */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-[5] opacity-[0.16] mix-blend-soft-light"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E\")",
        }}
      />

      {/*
         The graded wash that makes the type sit in a pool of light.

         It is deliberately smooth: the previous version had a stop at 26% with a
         different slope on each side, and on an 8-bit black page that slope change
         is visible as a horizontal seam across the whole header — the line used to
         cut straight through the eye and read as a rendering fault. Monotonic stops
         with small steps across the whole height have no seam to see.
      */}
      <div className="pointer-events-none absolute inset-0 -z-[4] bg-[linear-gradient(to_bottom,rgba(10,10,10,0.74)_0%,rgba(10,10,10,0.62)_6%,rgba(10,10,10,0.5)_12%,rgba(10,10,10,0.4)_19%,rgba(10,10,10,0.34)_27%,rgba(10,10,10,0.31)_36%,rgba(10,10,10,0.33)_46%,rgba(10,10,10,0.4)_56%,rgba(10,10,10,0.52)_66%,rgba(10,10,10,0.66)_77%,rgba(10,10,10,0.82)_88%,rgba(10,10,10,0.94)_100%)]" />

      {/* A cool bloom behind the headline: the light the eye is lit by. */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 -z-[4] h-[62vh]"
        style={{
          background:
            "radial-gradient(52% 68% at 50% 34%, rgba(141,220,247,0.10) 0%, rgba(61,143,201,0.05) 42%, rgba(61,143,201,0.015) 66%, transparent 82%)",
        }}
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 -z-[4] h-72 bg-gradient-to-b from-transparent via-black/55 to-black" />

      {/* 5 — type */}
      <div className="relative flex w-full max-w-7xl flex-col items-center">
        <FadeInUp distance={18} duration={0.9}>
          <span className="mb-9 inline-flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-[11.5px] font-medium text-gray-300 backdrop-blur-md">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
              <span className="relative inline-flex size-1.5 rounded-full bg-accent" />
            </span>
            Market analysis, not market promises
          </span>
        </FadeInUp>

        {/*
           The headline, with the eye behind it.

           The wrapper is the positioning context for both: the eye is anchored to
           the headline's top edge and the type is the last child, so the type
           genuinely paints in front of the lower part of the eye rather than the
           eye being pasted over it with a fake gradient.

           The top padding is what makes room for the eye. Without it the eye would
           have to live in the 36px gap between the badge above and the headline,
           which cannot hold anything large enough to be the subject. The space is
           reserved whether or not the eye is showing, so the headline never moves
           and nothing around it reflows when the eye pops.
        */}
        {/*
           The eye's size and the room reserved for it are one decision, so they
           live in one place. `--eye-zone` is the height the eye is guaranteed: the
           badge above eats most of the section's own padding, which left the
           headline only a few dozen pixels of air on a 900px-tall screen, far too
           little for anything that is meant to be the subject.

           Sizes are in vw with clamps so the relationship between the eye and the
           headline holds from a phone to a wide desktop. The eye's height is
           0.9375 × its width (the artwork's aspect), and the zone is that height
           less the part designed to hang behind the headline.
        */}
        <div
          className="relative w-full pt-[var(--eye-zone)]"
          style={
            {
              /*
                 One decision, expressed once. `HeroEye` reserves `--eye-zone`
                 itself, so the wrapper must NOT also pad by it: doing both made
                 the eye's space count twice and pushed the headline 350px down the
                 page. The variables live here because both the eye and the trigger
                 inside it read them.

                 The zone is the eye's height less the part designed to hang behind
                 the headline, so the headline sits exactly one eye above nothing —
                 no dead air.
              */
              "--eye-alpha": "0.78",
              /*
                 Big, as asked: 38vw up to 400px on a wide desktop. The eye is an
                 overlay, so this size costs the page nothing in layout.
              */
              "--eye-size": "clamp(240px, 34vw, 460px)",
              /*
                 `--eye-zone` is derived from the eye rather than guessed, because
                 the eye and the headline are now stacked without touching and the
                 gap between them has to come out to exactly the artwork's own
                 empty band. In the artwork's coordinates (viewBox 300 tall) the
                 oval runs y 34…248 and the alpha ramp is zero below y≈220, so of
                 the eye's rendered height (0.9375 × eye-size) only 0.602 of
                 eye-size ever carries ink above the headline. The zone is that
                 plus 14px, which leaves the eye's bottom tenth sitting exactly
                 where "Read the market" begins — the band is invisible, so the eye
                 appears to rise out of the type without a single letter dimmed.
                 Bigger zones are dead air that pushes the header down.
              */
              /*
                 The artwork's boxes, expressed once, because two different things
                 need them: the page reserves the room above the headline, and the
                 eye anchors itself where 30% of its height falls below the type.
                 The oval runs 34…248 of the 300-unit viewBox, so in rendered pixels
                 it is 0.113…0.827 of the SVG's height, and the SVG is 0.9375 ×
                 eye-size tall.
              */
              "--eye-h": "calc(0.9375 * var(--eye-size))",
              "--eye-oval-top": "calc(0.113 * var(--eye-h))",
              "--eye-oval-h": "calc(0.714 * var(--eye-h))",
              /*
                 `--eye-air` is the breathing room between the badge and the first
                 pixel of the eye, since the artwork's box starts above its ink.
              */
              "--eye-air": "28px",
              /*
                 HOW MUCH OF THE EYE SITS ABOVE THE HEADLINE, as a fraction of the
                 oval's height. This one number is the whole relationship between
                 the type and the eye, and it is used twice — once to place the eye
                 and once to reserve room for it — so the two can never disagree:

                   eye ink top   = wrapper top + --eye-air
                   headline top  = wrapper top + EYE_OVERLAP × oval + --eye-air

                 eye. Tuned against the artwork, not guessed: the iris is a circle of
                 radius 46 at (160,140) in the 320×300 viewBox, so its lower limbus
                 falls at 0.55 of the eye's height, which is 0.77 of the oval. Below
                 that line the eye is sclera — white — which is the band this number
                 has to point at. 0.56 put the type across the pupil; 0.66 still
                 clipped the bottom of the iris; 0.71 lands the first line on the
                 sclera's lower band with the pupil, iris and catchlight all clear
                 above it, and the lower lid and cornea passing in front of it.
              */
              "--eye-overlap": "0.71",
              /*
                 Negative on purpose: the eye's box starts ABOVE the headline's top
                 edge, by the overlap of the oval plus the artwork's own top margin.
              */
              "--eye-anchor":
                "calc(-1 * (var(--eye-overlap) * var(--eye-oval-h) + var(--eye-oval-top)))",
              /*
                 Layout duty, and the ONLY thing the eye does to the page: reserve
                 the eye's top edge with air above it, so the headline below stays
                 clear of the badge pill at every size. Measured from the ink, not
                 guessed — the eye's own top margin in the artwork is subtracted.
              */
              "--eye-zone":
                "calc(var(--eye-overlap) * var(--eye-oval-h) + var(--eye-air))",
              "--headline-h": "clamp(52px, 6.7vw, 100px)",
            } as React.CSSProperties
          }
        >
          <HeroEye />
          <KineticText
            text="Read the market"
            delay={0.18}
            className="relative z-20 mx-auto block w-full max-w-4xl text-center text-[42px] font-medium leading-[1.02] tracking-[-0.035em] text-white sm:text-6xl md:text-[86px]"
          />
        </div>

        <KineticText
          as="p"
          text="before you risk anything."
          delay={0.42}
          className="mt-1 max-w-4xl text-center font-serif text-[36px] font-normal italic leading-[1.05] tracking-[-0.02em] text-gray-300 sm:text-5xl md:text-[72px]"
        />

        <FadeInUp delay={0.85} distance={18}>
          <p className="mt-8 max-w-xl text-center text-[15px] leading-relaxed text-gray-400">
            An AI trading analyst, scanner and risk desk in one workspace. Seven
            timeframes, explained setups, and position sizing that keeps a wrong
            call survivable.
          </p>
        </FadeInUp>

        <FadeInUp delay={0.98} distance={18}>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
            <Magnetic strength={0.22}>
              <Link
                href="/register"
                className="group inline-flex items-center gap-2 rounded-full bg-white px-7 py-3.5 text-[13.5px] font-semibold text-black shadow-[0_0_40px_-8px_rgba(215,239,255,0.45)] transition-shadow duration-300 hover:shadow-[0_0_60px_-6px_rgba(215,239,255,0.65)]"
              >
                Create free account
                <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-1" />
              </Link>
            </Magnetic>
            <Magnetic strength={0.18}>
              <Link
                href="/login"
                className="inline-flex items-center rounded-full border border-white/12 bg-white/[0.05] px-7 py-3.5 text-[13.5px] font-semibold text-white backdrop-blur-md transition-colors hover:border-white/25 hover:bg-white/[0.09]"
              >
                Sign in
              </Link>
            </Magnetic>
          </div>
        </FadeInUp>

        <FadeInUp delay={1.1} distance={14}>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[11.5px] text-gray-500">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-3.5" />
              No card required
            </span>
            <span className="text-gray-700">·</span>
            <span>Demo data labelled throughout</span>
            <span className="text-gray-700">·</span>
            <span>Paper trading only</span>
          </div>
        </FadeInUp>

        <FadeInUp delay={1.2} distance={18} className="w-full">
          <div className="hero-floor pt-10">
            <BrandMarquee />
          </div>
        </FadeInUp>
      </div>

      {/* Scroll cue */}
      <a
        href="#explore"
        className="absolute bottom-6 left-1/2 hidden -translate-x-1/2 flex-col items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-gray-600 transition-colors hover:text-gray-300 sm:flex"
      >
        Scroll
        <span className="relative h-9 w-px overflow-hidden bg-white/10">
          <span className="absolute inset-x-0 top-0 h-3 animate-[scrollCue_1.8s_ease-in-out_infinite] bg-accent" />
        </span>
      </a>
    </section>
  );
}
