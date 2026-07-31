"use client";

import { useCallback, useState } from "react";

import Ascii3D, { type Stats } from "@/components/ascii-3d";
import Aurora from "@/components/aurora";
import BootOverlay from "@/components/boot-overlay";
import FireMark from "@/components/fire-mark";
import Marquee from "@/components/marquee";
import Scramble from "@/components/scramble";
import ThemeSwitch from "@/components/theme-switch";

const NAME = "Irshit Mukherjee";
const POSITION = "Founding Engineer at Cosx";
const ROLE = "Backend Developer · AI Architect";
const QUOTE = "Everything comes at a price to pay.";

/**
 * The loader wipes over 900ms and the page fades in behind it, so the decode
 * waits that out — otherwise it plays while the content is still hidden.
 */
const REVEAL = 950;

const TICKER = [
  "Irshit",
  "Founding Engineer at Cosx",
  "AI Architect",
  "Backend Developer",
  "Everything comes at a price to pay",
  "Systems · Scale · Architecture",
] as const;

/**
 * Brand marks as inline paths rather than an icon package: the piece ships two
 * icons total, and the CSP-free, request-free version of two icons is two
 * strings. Both are 24-unit viewBoxes so they share one wrapper.
 */
const LINKS = [
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/in/irshit-mukherjee-693a99219/",
    path:
      "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 " +
      "2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 " +
      "4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.125 2.062 2.062 0 0 1 0 " +
      "4.125zM7.119 20.452H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 " +
      "23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0z",
  },
  {
    label: "X",
    href: "https://x.com/irshit0",
    path:
      "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 " +
      "1.153h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z",
  },
] as const;

function Social() {
  return (
    // The identity column is pointer-events-none so the portrait can be dragged
    // through it; these have to opt back in or they are not clickable.
    <ul className="pointer-events-auto flex items-center gap-2">
      {LINKS.map((l) => (
        <li key={l.label}>
          <a
            href={l.href}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={l.label}
            title={l.label}
            // Full-strength ink in a chip, inverting to a solid accent fill on
            // hover. These sit over a busy canvas, and at the dimmed weight
            // they used to carry they read as disabled rather than as quiet.
            className="inline-flex size-9 items-center justify-center rounded-sm border border-ink/20 bg-ink/5 text-ink transition-colors duration-200 hover:border-accent hover:bg-accent hover:text-bg focus-visible:border-accent focus-visible:bg-accent focus-visible:text-bg focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <svg viewBox="0 0 24 24" aria-hidden className="size-[18px] fill-current">
              <path d={l.path} />
            </svg>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex gap-3">
      <span className="label w-20 shrink-0 text-ink/25">{k}</span>
      <span className="label text-ink/50 tabular-nums">{v}</span>
    </div>
  );
}

export default function Page() {
  const [booted, setBooted] = useState(false);
  const [stats, setStats] = useState<Stats>({ fps: 0, cells: 0, grid: "— × —" });
  const [failed, setFailed] = useState(false);

  const onDone = useCallback(() => setBooted(true), []);
  const onStats = useCallback((s: Stats) => setStats(s), []);
  const onError = useCallback(() => setFailed(true), []);

  return (
    <>
      <BootOverlay onDone={onDone} />
      <Aurora />

      {/* Scrim between aurora and portrait, so the silhouette sits on clean
          black. Load-bearing: the field this replaced punched its own radial
          hole in the middle, and the aurora has no such thing. */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-[5]"
        style={{
          background:
            "radial-gradient(closest-side at 50% 48%, rgb(var(--bg-rgb)) 0%, rgb(var(--bg-rgb)) 46%, rgb(var(--bg-rgb) / 0.86) 66%, rgb(var(--bg-rgb) / 0) 100%)",
        }}
      />

      <main
        className={[
          "fixed inset-0 flex flex-col transition-opacity duration-500 delay-350",
          booted ? "opacity-100" : "opacity-0",
        ].join(" ")}
      >
        <div className="relative min-h-0 flex-1">
          {/* portrait — centred in the stage */}
          <div className="absolute inset-0">
            {failed ? (
              <div className="flex size-full items-center justify-center">
                <p className="label text-ink/40">cloud.bin missing from /public</p>
              </div>
            ) : (
              <Ascii3D
                src="/cloud.bin"
                active={booted}
                onStats={onStats}
                onError={onError}
              />
            )}
          </div>

          {/* Scrims behind the type — the ASCII field is busy enough to swallow
              small mono text without them. They run in different directions by
              breakpoint: on a phone the text sits above the portrait rather than
              beside it, and the sideways gradient was full-width there, which
              greyed out the whole piece instead of just backing the header. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-56 sm:hidden"
            style={{
              background:
                "linear-gradient(to bottom, rgb(var(--bg-rgb)) 0%, rgb(var(--bg-rgb) / 0.92) 45%, rgb(var(--bg-rgb) / 0) 100%)",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 hidden w-[42%] sm:block lg:w-[36%]"
            style={{
              background:
                "linear-gradient(to right, rgb(var(--bg-rgb)) 0%, rgb(var(--bg-rgb) / 0.94) 55%, rgb(var(--bg-rgb) / 0) 100%)",
            }}
          />

          {/* identity — left column, over the portrait */}
          <div className="pointer-events-none absolute inset-y-0 left-0 flex w-full flex-col justify-between p-6 sm:w-[34%] lg:w-[29%] sm:p-8">
            <div>
              <div className="flex items-center gap-2">
                <FireMark className="text-accent" />
                <Scramble
                  text={NAME}
                  active={booted}
                  delay={REVEAL}
                  replayOnHover
                  className="label-lg text-ink"
                />
              </div>
              <Scramble
                text={POSITION}
                active={booted}
                delay={REVEAL + 220}
                replayOnHover
                className="label mt-2.5 block text-accent-2"
              />
              <Scramble
                text={ROLE}
                active={booted}
                delay={REVEAL + 380}
                replayOnHover
                className="label mt-1 block text-ink/35"
              />
            </div>

            <figure className="hidden border-l-2 border-accent-2/50 pl-4 sm:block">
              <blockquote className="text-[17px] leading-snug text-ink/80">
                <Scramble text={QUOTE} active={booted} delay={REVEAL + 560} stagger={26} replayOnHover />
              </blockquote>
              <figcaption className="label mt-3 text-ink/30">
                <Scramble text="On architecture" active={booted} delay={REVEAL + 900} />
              </figcaption>
            </figure>

            <div>
              <div className="mb-4 hidden space-y-1.5 lg:block">
                <Row k="Grid" v={stats.grid} />
                <Row k="Points" v={stats.cells ? stats.cells.toLocaleString() : "—"} />
                <Row k="Render" v={stats.fps ? `${stats.fps} fps` : "—"} />
              </div>

              <div className="flex items-center gap-4">
                <Social />
                <span aria-hidden className="h-5 w-px shrink-0 bg-ink/15" />
                <ThemeSwitch />
              </div>
            </div>
          </div>
        </div>

        <Marquee items={TICKER} />
      </main>
    </>
  );
}
