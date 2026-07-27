"use client";

import { useEffect, useRef } from "react";

import {
  GRADE,
  PLATE,
  RAMPS,
  SOURCE,
  TONE,
  blurField,
  buildAtlas,
  buildPalette,
  clamp01,
  luma,
  makeNoise,
  rowsFor,
} from "@/lib/ascii";

export type Stats = { fps: number; cols: number; rows: number };
export type Backdrop = "dark" | "accent" | "checker";

const CHECKER = "#17171a";

/** Sits behind the transparent canvas, to show that it really is transparent. */
const BACKDROPS: Record<Backdrop, React.CSSProperties> = {
  dark: { background: "#080809" },
  accent: { background: "#f9481f" },
  checker: {
    backgroundColor: "#0e0e10",
    backgroundImage: `linear-gradient(45deg, ${CHECKER} 25%, transparent 25%),
      linear-gradient(-45deg, ${CHECKER} 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, ${CHECKER} 75%),
      linear-gradient(-45deg, transparent 75%, ${CHECKER} 75%)`,
    backgroundSize: "16px 16px",
    backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
  },
};

type Props = {
  src: string;
  cols: number;
  rampIndex: number;
  /** Drop the background using the plate's matte. */
  cutout: boolean;
  backdrop: Backdrop;
  /** Flips true when the boot overlay clears; drives the resolve-in reveal. */
  active: boolean;
  onStats?: (s: Stats) => void;
  onError?: () => void;
};

/** Everything the render loop mutates, kept off the React render path. */
type Buffers = {
  cols: number;
  rows: number;
  tw: number;
  th: number;
  atlas: HTMLCanvasElement;
  atlasKey: string;
  lumaField: Float32Array;
  matteField: Float32Array;
  meanField: Float32Array;
  weightField: Float32Array;
  scratch: Float32Array;
  density: Float32Array;
  noise: Float32Array;
};

export default function AsciiVideo({
  src,
  cols,
  rampIndex,
  cutout,
  backdrop,
  active,
  onStats,
  onError,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);

  // live option mirrors, so toggling a control never restarts the loop
  const opts = useRef({ cols, rampIndex, cutout, active });
  opts.current = { cols, rampIndex, cutout, active };

  const statsRef = useRef(onStats);
  statsRef.current = onStats;

  const resolveStart = useRef(0);
  useEffect(() => {
    if (active && !resolveStart.current) resolveStart.current = performance.now();
  }, [active]);

  useEffect(() => {
    const cv = canvasRef.current;
    const video = videoRef.current;
    const holder = holderRef.current;
    if (!cv || !video || !holder) return;

    const ctx = cv.getContext("2d");
    if (!ctx) return;

    video.muted = true; // React can drop the `muted` attribute; autoplay needs it

    // one cell per pixel: top half of the plate
    const tiny = document.createElement("canvas");
    const tctx = tiny.getContext("2d", { willReadFrequently: true })!;
    // one cell per pixel: bottom half of the plate (the matte)
    const tmat = document.createElement("canvas");
    const mmctx = tmat.getContext("2d", { willReadFrequently: true })!;
    // glyph mask at full canvas resolution
    const mask = document.createElement("canvas");
    const mctx = mask.getContext("2d")!;

    const palette = buildPalette();

    let buf: Buffers | null = null;
    let dpr = 1;
    let raf = 0;
    let frames = 0;
    let acc = 0;
    let last = performance.now();

    /** Rebuild size-dependent state. Cheap to call; bails when nothing changed. */
    function sync() {
      const rect = holder!.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;

      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const c = opts.current.cols;
      const r = rowsFor(c);
      const w = Math.round(rect.width * dpr);
      const h = Math.round(rect.height * dpr);

      const chars = RAMPS[opts.current.rampIndex].chars;
      const tw = w / c;
      const th = h / r;
      const key = `${chars}|${Math.ceil(tw)}|${Math.ceil(th)}`;

      if (buf && buf.cols === c && cv!.width === w && cv!.height === h && buf.atlasKey === key)
        return;

      cv!.width = w;
      cv!.height = h;
      tiny.width = c;
      tiny.height = r;
      tmat.width = c;
      tmat.height = r;
      mask.width = w;
      mask.height = h;

      const n = c * r;
      const reuse = buf && buf.cols === c && buf.rows === r;

      buf = {
        cols: c,
        rows: r,
        tw,
        th,
        atlas: buildAtlas(chars, tw, th),
        atlasKey: key,
        lumaField: reuse ? buf!.lumaField : new Float32Array(n),
        matteField: reuse ? buf!.matteField : new Float32Array(n),
        meanField: reuse ? buf!.meanField : new Float32Array(n),
        weightField: reuse ? buf!.weightField : new Float32Array(n),
        scratch: reuse ? buf!.scratch : new Float32Array(n),
        density: reuse ? buf!.density : new Float32Array(n),
        noise: reuse ? buf!.noise : makeNoise(n),
      };

      statsRef.current?.({ fps: 0, cols: c, rows: r });
    }

    function render(now: number) {
      sync();
      if (!buf || video!.readyState < 2 || !cv!.width) return;

      const {
        cols: c,
        rows: r,
        tw,
        th,
        atlas,
        lumaField,
        matteField,
        meanField,
        weightField,
        scratch,
        density,
        noise,
      } = buf;
      const n = c * r;
      const chars = RAMPS[opts.current.rampIndex].chars;
      const nch = chars.length;
      const aw = Math.ceil(tw);
      const ah = Math.ceil(th);
      const cut = opts.current.cutout;

      const resolve = resolveStart.current
        ? Math.min(1, (now - resolveStart.current) / 1100)
        : 0;

      // 1 ── plate halves, each down to one pixel per cell
      tctx.filter = GRADE;
      tctx.drawImage(video!, 0, 0, SOURCE.w, SOURCE.h, 0, 0, c, r);
      tctx.filter = "none";
      mmctx.drawImage(video!, 0, SOURCE.h, SOURCE.w, PLATE.h - SOURCE.h, 0, 0, c, r);

      const img = tctx.getImageData(0, 0, c, r);
      const px = img.data;
      const mpx = mmctx.getImageData(0, 0, c, r).data;

      // 2 ── luminance + matte fields
      const mSpan = TONE.matteHi - TONE.matteLo;
      for (let i = 0; i < n; i++) {
        const o = i * 4;
        lumaField[i] = luma(px[o], px[o + 1], px[o + 2]);
        const raw = mpx[o] / 255;
        matteField[i] = cut ? clamp01((raw - TONE.matteLo) / mSpan) : 1;
      }

      // 3 ── matte-weighted local mean: blur(luma*matte) / blur(matte).
      //      Unweighted, the removed background would drag the mean and halo
      //      the silhouette.
      for (let i = 0; i < n; i++) {
        meanField[i] = lumaField[i] * matteField[i];
        weightField[i] = matteField[i];
      }
      blurField(meanField, scratch, c, r, TONE.blurRadius);
      blurField(weightField, scratch, c, r, TONE.blurRadius);

      // 4 ── density: exposure stretch blended with local contrast, floored
      const span = TONE.exposureHi - TONE.exposureLo;
      for (let i = 0; i < n; i++) {
        const l = lumaField[i];
        const mean = meanField[i] / Math.max(weightField[i], 1e-3);

        const stretched = clamp01((l - TONE.exposureLo) / span);
        const local = clamp01(TONE.base + (l - mean) * TONE.detail + (mean - 0.5) * TONE.globalMix);
        let d = clamp01(stretched * TONE.percentileMix + local * (1 - TONE.percentileMix));

        if (matteField[i] > 0.02) d = Math.max(d, TONE.floor);
        density[i] = d;

        // colour from the monochrome ramp, alpha from the matte
        const o = i * 4;
        const p = Math.min(255, (d * 255) | 0) * 3;
        px[o] = palette[p];
        px[o + 1] = palette[p + 1];
        px[o + 2] = palette[p + 2];
        px[o + 3] = Math.round(matteField[i] * 255);
      }
      tctx.putImageData(img, 0, 0);

      // 5 ── stamp the glyph mask
      mctx.clearRect(0, 0, mask.width, mask.height);
      for (let y = 0; y < r; y++) {
        for (let x = 0; x < c; x++) {
          const i = y * c + x;
          if (resolve < 1 && noise[i] > resolve) continue;
          if (matteField[i] <= 0.02) continue;

          const ci = Math.min(nch - 1, (density[i] * nch) | 0);
          if (chars[ci] === " ") continue;

          mctx.drawImage(atlas, ci * aw, 0, aw, ah, Math.round(x * tw), Math.round(y * th), aw, ah);
        }
      }

      // 6 ── tint. source-in multiplies alphas, so the matte rides along:
      //      result alpha = glyph coverage x cell alpha.
      mctx.globalCompositeOperation = "source-in";
      mctx.imageSmoothingEnabled = false; // one flat colour per cell
      mctx.drawImage(tiny, 0, 0, c, r, 0, 0, mask.width, mask.height);
      mctx.globalCompositeOperation = "source-over";

      // 7 ── composite. No background fill: the canvas stays transparent, so
      //      the piece can be dropped onto any backdrop.
      ctx!.clearRect(0, 0, cv!.width, cv!.height);

      ctx!.globalAlpha = 0.34;
      ctx!.filter = `blur(${Math.max(1, 2.4 * dpr)}px)`;
      ctx!.drawImage(mask, 0, 0);
      ctx!.filter = "none";
      ctx!.globalAlpha = 1;

      ctx!.drawImage(mask, 0, 0);
    }

    function loop(now: number) {
      raf = requestAnimationFrame(loop);
      frames++;
      acc += now - last;
      last = now;
      if (acc > 500 && buf) {
        statsRef.current?.({
          fps: Math.round(frames / (acc / 1000)),
          cols: buf.cols,
          rows: buf.rows,
        });
        frames = 0;
        acc = 0;
      }
      render(now);
    }

    const ro = new ResizeObserver(() => sync());
    ro.observe(holder);

    const onLoaded = () => sync();
    const onVideoError = () => onError?.();
    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("error", onVideoError);

    // muted autoplay is normally allowed; fall back to first interaction
    let kick: (() => void) | null = null;
    video.play().catch(() => {
      kick = () => void video.play();
      window.addEventListener("pointerdown", kick, { once: true });
    });

    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("error", onVideoError);
      if (kick) window.removeEventListener("pointerdown", kick);
    };
  }, [onError]);

  return (
    <div ref={holderRef} className="relative h-full aspect-9/16">
      <video
        ref={videoRef}
        src={src}
        loop
        muted
        playsInline
        preload="auto"
        className="pointer-events-none absolute size-px opacity-0"
        aria-hidden
      />
      <div className="absolute inset-0 transition-colors duration-300" style={BACKDROPS[backdrop]} />
      <canvas ref={canvasRef} className="relative block size-full" />

      {/* corner ticks */}
      <i className="absolute -top-2 -left-2 size-2.5 border-t border-l border-white/10" />
      <i className="absolute -top-2 -right-2 size-2.5 border-t border-r border-white/10" />
      <i className="absolute -bottom-2 -left-2 size-2.5 border-b border-l border-white/10" />
      <i className="absolute -bottom-2 -right-2 size-2.5 border-b border-r border-white/10" />
    </div>
  );
}
