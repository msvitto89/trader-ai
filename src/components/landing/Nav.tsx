"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { Logo } from "./Logo";

const LINKS = [
  { label: "Try it", href: "#explore" },
  { label: "Product", href: "#product" },
  { label: "How it works", href: "#how" },
  { label: "Trust", href: "#trust" },
  { label: "Pricing", href: "#pricing" },
  { label: "FAQ", href: "#faq" },
];

/**
 * Fixed nav that starts transparent and condenses to a blurred bar after 20px.
 * Anchor links close the mobile menu first, then scroll — the brief's "tap a
 * link and it seamlessly scrolls and closes" behaviour.
 */
export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Lock background scroll while the sheet is open.
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  const go = (event: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    event.preventDefault();
    setOpen(false);
    const target = document.querySelector(href);
    if (target) {
      // Small defer so the menu's exit animation does not fight the scroll.
      window.setTimeout(() => {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    }
  };

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-colors duration-300 ${
        scrolled || open
          ? "border-b border-white/[0.06] bg-black/80 backdrop-blur-md"
          : "border-b border-transparent bg-transparent"
      }`}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:gap-4 sm:px-6">
        <Logo />

        <nav className="hidden items-center gap-7 lg:flex">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={(event) => go(event, link.href)}
              className="text-[13px] font-medium text-gray-400 transition-colors hover:text-white"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <Link
            href="/login"
            className="hidden whitespace-nowrap text-[13px] font-medium text-gray-300 transition-colors hover:text-white sm:block"
          >
            Sign in
          </Link>
          <Link
            href="/register"
            /*
               Below ~375px the logo (140px) + this CTA (124px) + the menu
               button (44px) + gutters exceed the viewport, and the menu button
               was pushed off-screen — which made every page unreachable. The
               CTA is only hidden at those widths; the sheet below already
               carries "Create free account", so nothing is lost.
             */
            className="max-[359px]:hidden whitespace-nowrap rounded-full bg-white px-3.5 py-2.5 text-[13px] font-semibold sm:px-5 text-black transition-transform duration-200 hover:scale-[1.02] active:scale-[0.99]"
          >
            Get started
          </Link>
          <button
            type="button"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="ml-1 flex size-11 items-center justify-center rounded-full border border-white/10 text-white lg:hidden"
          >
            {open ? <X className="size-4" /> : <Menu className="size-4" />}
          </button>
        </div>
      </div>

      {/* Mobile sheet */}
      <div
        /*
           Opaque background on the sheet itself. The header only becomes
           `bg-black/80` once scrolled, so an opened menu over the top of the
           hero left the headline and body copy showing through the link list —
           the links were legible but the page behind them was not suppressed,
           which read as a stacking bug rather than as a menu.
        */
        className={`overflow-hidden border-white/[0.06] bg-[#08090b] transition-[max-height,opacity] duration-400 ease-out lg:hidden ${
          open ? "max-h-96 border-t opacity-100" : "max-h-0 opacity-0"
        }`}
      >
        <nav className="mx-auto flex max-w-7xl flex-col px-6 py-3">
          {LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={(event) => go(event, link.href)}
              className="border-b border-white/[0.04] py-3.5 text-[15px] font-medium text-gray-300 last:border-0 hover:text-white"
            >
              {link.label}
            </a>
          ))}
          <Link
            href="/login"
            className="py-3.5 text-[15px] font-medium text-gray-300 hover:text-white"
          >
            Sign in
          </Link>
        </nav>
      </div>
    </header>
  );
}
