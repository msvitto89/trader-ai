"use client";

import { useEffect, useRef } from "react";

/**
 * Kinetic display type.
 *
 * Every glyph is its own element, so the headline can be animated as a field of
 * letters rather than as a block:
 *   - entrance: letters rise through a mask in sequence
 *   - scroll:    the line drifts apart slightly as the hero leaves the viewport
 *
 * ── why the mask lives on the word and not on the letter ────────────────────
 * The entrance is a rise *through* a mask, so the letter needs an `overflow:
 * hidden` box around it. Putting that box on every character — the obvious
 * structure — is broken as soon as the line wraps: each glyph is then its own
 * inline-block, so a word is free to break between any two of its letters. The
 * tagline did exactly that on a phone. "before you risk anything." wrapped
 * between `o` and `r` of "before", and the overflow clip of the following
 * letters sliced the fragment. What a reader saw was the tail of one line and
 * what looked like a dark blob where the next word should be — a rendering
 * bug, not a typographic choice.
 *
 * So the clip is one box per WORD. Words are already `whitespace-nowrap`, so a
 * word stays a single line at every width; lines can only break between words,
 * which is where they should break. Each word's box scrolls a whole word rather
 * than a lone glyph, which reads the same — the stagger is 60ms per word, far
 * inside the 1100ms of the rise — and cannot produce a half-letter.
 *
 * ── why the entrance is CSS and not JavaScript ──────────────────────────────
 * It used to be JS: the server rendered the headline fully visible, then
 * `useEffect` called `el.style.opacity = "0"` and waited on a `setTimeout`
 * before transitioning it back in. That sequence is wrong in a way you can see.
 * The markup paints visible, so the reader gets a complete headline; React then
 * hydrates and *blanks it*, and only then does it animate back. On a refresh the
 * visible->blank->fade cycle lands right in the middle of first paint. When the
 * timer was slow the headline stayed blank — the eye was there, the words were
 * not, and the page looked half-rendered.
 *
 * The entrance is now an `animation` declared in CSS with `both` fill, so the
 * final visible state is defined in the stylesheet rather than reached at some
 * later moment. If JS never runs, the CSS still animates in and holds. Nothing
 * ever sets opacity to 0 from script, so there is no flash to recover from.
 * Only the scroll parallax below still talks to the DOM, and it is optional.
 */

interface KineticTextProps {
  text: string;
  className?: string;
  /** Applied to individual glyphs, e.g. the italic serif accent. */
  letterClassName?: string;
  delay?: number;
  /** Scroll parallax strength; 0 disables it. */
  parallax?: number;
  as?: "h1" | "h2" | "p";
}

export function KineticText({
  text,
  className = "",
  letterClassName = "",
  delay = 0,
  parallax = 0.12,
  as: Tag = "h1",
}: KineticTextProps) {
  const rootRef = useRef<HTMLElement | null>(null);

  // Scroll parallax only. The entrance is pure CSS (see the note above), so
  // there is deliberately no opacity work in this effect.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (
      typeof window === "undefined" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const wordEls = Array.from(root.querySelectorAll<HTMLElement>(".kinetic-word"));

    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const y = window.scrollY;
        const drift = Math.min(y, 620) * parallax;
        // Written as a custom property on each word box. The entrance uses the
        // `transform` property via animation; this is applied through a
        // separate `translate` property so the two never fight over `transform`.
        wordEls.forEach((el) => {
          el.style.translate = `0 ${drift.toFixed(1)}px`;
        });
      });
    };

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [parallax]);

  // Split into words so wrapping still breaks at word boundaries, then letters.
  const words = text.split(" ");

  return (
    <Tag
      ref={rootRef as never}
      className={className}
      style={{ ["--kinetic-drift" as string]: "0px" }}
    >
      {words.map((word, wIndex) => (
        <span key={`${word}-${wIndex}`} className="inline-block whitespace-nowrap">
          {/*
             The mask. One per word, never per letter: a word cannot break
             internally, so this box can never clip a fragment of a line.
          */}
          <span className="inline-block overflow-hidden align-bottom pb-[0.1em]">
            <span
              className="kinetic-word inline-block will-change-transform"
              style={{ animationDelay: `${(120 + delay * 1000 + wIndex * 60) / 1000}s` }}
            >
              {Array.from(word).map((char, cIndex) => (
                <span
                  key={`${char}-${wIndex}-${cIndex}`}
                  className={`inline-block ${letterClassName}`}
                >
                  {char}
                </span>
              ))}
            </span>
          </span>
          {wIndex < words.length - 1 && <span className="inline-block">&nbsp;</span>}
        </span>
      ))}
    </Tag>
  );
}
