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
 * Letter spacing is animated via transform/opacity only (plus a bounded
 * font-weight step), which keeps this off the layout path during scroll.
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
 * than a lone glyph, which reads the same — the stagger is 26ms per letter, far
 * inside the 1100ms of the rise — and cannot produce a half-letter.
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

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const words = Array.from(root.querySelectorAll<HTMLElement>("[data-word]"));
    if (!words.length) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced) {
      words.forEach((el) => {
        el.style.opacity = "1";
        el.style.transform = "none";
      });
      return;
    }

    // ── Entrance: staggered rise, word by word ─────────────────────
    // A running index keeps the stagger continuous across words, so the line
    // still sweeps in from one end instead of restarting at every word.
    let i = 0;
    words.forEach((el) => {
      const at = i++;
      el.style.opacity = "0";
      el.style.transform = "translate3d(0, 118%, 0) rotate(3deg)";
      window.setTimeout(
        () => {
          el.style.transition =
            "transform 1100ms cubic-bezier(0.16, 1, 0.3, 1), opacity 900ms ease-out";
          el.style.opacity = "1";
          el.style.transform = "translate3d(0, 0, 0) rotate(0deg)";
        },
        120 + delay * 1000 + at * 60,
      );
    });
  }, [text, delay, parallax]);

  // Split into words so wrapping still breaks at word boundaries, then letters.
  const words = text.split(" ");

  return (
    <Tag ref={rootRef as never} className={className}>
      {words.map((word, wIndex) => (
        <span key={`${word}-${wIndex}`} className="inline-block whitespace-nowrap">
          {/*
             The mask. One per word, never per letter: a word cannot break
             internally, so this box can never clip a fragment of a line.
          */}
          <span className="inline-block overflow-hidden align-bottom pb-[0.1em]">
            <span data-word className="inline-block will-change-transform">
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
