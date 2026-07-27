"use client";

import { useEffect, useRef } from "react";

import {
  AMBIENT,
  CHAR_ASPECT,
  CHURN_PEAK,
  CHURN_TICK_MS,
  DECODE_BAND,
  DECODE_JITTER,
  DECODE_MS,
  DECODE_TICK_MS,
  DEPTH_BINS,
  DIFFUSE,
  EASE,
  HIGHLIGHT_ALPHA,
  HOVER_RADIUS,
  IDLE_PITCH,
  IDLE_SPEED,
  IDLE_YAW,
  LEVELS,
  LIGHT_X,
  LIGHT_Y,
  LIGHT_Z,
  MAX_DEVICE_PX,
  MAX_PITCH,
  MAX_YAW,
  MODEL_FIT,
  NEAR_LO,
  NEAR_MIX,
  NEAR_SPAN,
  PERSP_K,
  RAMP,
  RAMP_HI,
  RAMP_LO,
  RIM,
  WORD_CENTER_X,
  WORD_CHARS,
  WORD_FLOOR,
  WORD_NEAR_LO,
  WORD_NEAR_SPAN,
  WORD_RINGS,
  WORD_TICK_MS,
  WORD_TICK_SPREAD,
  WORD_TRACKING,
  ringScaleFor,
  buildAtlas,
  buildHighlightAtlas,
  buildWordAtlas,
  decodeCloud,
  hash2,
  type Cloud,
} from "@/lib/cloud";

export type Stats = { fps: number; cells: number; grid: string };

type Props = {
  src: string;
  active: boolean;
  onStats?: (s: Stats) => void;
  onError?: () => void;
};

export default function Ascii3D({ src, active, onStats, onError }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);

  const statsRef = useRef(onStats);
  statsRef.current = onStats;

  const errRef = useRef(onError);
  errRef.current = onError;

  // read inside the loop rather than re-running the effect, which would throw
  // away the atlases and the decoded cloud every time the page reveals
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    const cv = canvasRef.current;
    const holder = holderRef.current;
    if (!cv || !holder) return;

    const ctx = cv.getContext("2d");
    if (!ctx) return;

    let cloud: Cloud | null = null;
    let atlas: HTMLCanvasElement | null = null;
    let hiAtlas: HTMLCanvasElement | null = null;
    let wordAtlas: HTMLCanvasElement | null = null;
    let raf = 0;
    let disposed = false;

    // projected scratch, sized once the cloud and the ring lengths are known
    let px = new Float32Array(0);
    let py = new Float32Array(0);
    let pz = new Float32Array(0);
    let plevel = new Uint8Array(0);
    let phover = new Float32Array(0);
    let pglyph = new Uint8Array(0); // effective glyph, after decode and churn
    let order = new Uint32Array(0);
    const binCount = new Uint32Array(DEPTH_BINS + 1);

    // when each cell locks during the decode, 0..1
    let resolveAt = new Float32Array(0);

    // characters around each ring; the glyphs are rolled per frame
    let ringSlots: number[] = [];
    let ringTotal = 0;
    let ringScale = 1;

    let dpr = 1;
    let scale = 1;
    let tw = 6;
    let th = 11;

    // rotation state
    let yaw = 0;
    let pitch = 0;
    let targetYaw = 0;
    let targetPitch = 0;
    // pointer in model units, relative to the portrait centre
    let curX = 999;
    let curY = 999;
    let hovering = false;

    // drag
    let dragging = false;
    let dragYaw = 0;
    let dragPitch = 0;
    let lastPX = 0;
    let lastPY = 0;
    let velYaw = 0;
    let velPitch = 0;

    let frames = 0;
    let acc = 0;
    let last = performance.now();

    // decode-in: stamped the first frame after the page is revealed
    let revealAt = 0;

    function layout() {
      if (!cloud) return;
      const rect = holder!.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;

      // Whole ratios only. A fractional cap (this was 1.5) leaves the
      // compositor rescaling the finished canvas to the display's real ratio,
      // putting every glyph through a resample it did not need — the single
      // biggest thing making the type look soft.
      //
      // Fill is still the dominant cost, so the ratio steps down rather than
      // being fixed: this canvas covers the stage, and on a large display at
      // dpr 2 that is tens of millions of pixels cleared, drawn and composited
      // every frame. Measured once at ~14M: 50ms/frame, against 6.9ms for a
      // blank tab. Budget rather than guess, and never land on a fraction.
      const want = Math.min(window.devicePixelRatio || 1, 2);
      const area = rect.width * rect.height;
      dpr = want;
      while (dpr > 1 && area * dpr * dpr > MAX_DEVICE_PX) dpr -= 1;
      const w = Math.round(rect.width * dpr);
      const h = Math.round(rect.height * dpr);
      cv!.width = w;
      cv!.height = h;

      // fit the model box (1.0 wide x aspectY tall), with headroom for the swing
      const aspectY = (cloud.rows / cloud.cols) * CHAR_ASPECT;
      scale = Math.min(w / 1.0, h / aspectY) * MODEL_FIT;

      const nextTw = Math.max(2, Math.round(scale / cloud.cols));
      const nextTh = Math.max(2, Math.round((scale / cloud.cols) * CHAR_ASPECT));
      if (!atlas || nextTw !== tw || nextTh !== th) {
        tw = nextTw;
        th = nextTh;
        atlas = buildAtlas(tw, th);
        hiAtlas = buildHighlightAtlas(tw, th);
        wordAtlas = buildWordAtlas(tw, th);
      }

      // How many characters fit around each ring depends on the glyph advance,
      // which depends on scale — so the slot count is resolved on every resize.
      // The glyphs themselves are rolled per frame, not stored.
      ringScale = ringScaleFor(w / 2 / scale, h / 2 / scale);
      const advance = (tw * WORD_TRACKING) / scale;
      ringSlots = WORD_RINGS.map((ring) =>
        Math.max(8, Math.floor((Math.PI * 2 * ring.radius * ringScale) / advance)),
      );
      ringTotal = ringSlots.reduce((a, b) => a + b, 0);

      const total = cloud.count + ringTotal;
      if (px.length !== total) {
        px = new Float32Array(total);
        py = new Float32Array(total);
        pz = new Float32Array(total);
        plevel = new Uint8Array(total);
        phover = new Float32Array(total);
        pglyph = new Uint8Array(total);
        order = new Uint32Array(total);
      }
    }

    function render(now: number) {
      if (!cloud || !atlas || !cv!.width) return;

      const { count, x, y, z, glyph, cover, nx, ny, nz } = cloud;

      // ── decode-in ─────────────────────────────────────────────────
      if (!revealAt && activeRef.current) revealAt = now;
      const p = revealAt ? Math.min(1, (now - revealAt) / DECODE_MS) : 0;
      const decoding = p < 1;
      const decodeTick = (now / DECODE_TICK_MS) | 0;
      const churnTick = (now / CHURN_TICK_MS) | 0;

      // ── rotation ──────────────────────────────────────────────────
      // idles on its own whenever the pointer isn't driving it
      if (!hovering && !dragging) {
        targetYaw = Math.sin(now * IDLE_SPEED) * IDLE_YAW;
        targetPitch = Math.cos(now * IDLE_SPEED * 1.3) * IDLE_PITCH;
      }
      if (!dragging) {
        velYaw *= 0.92;
        velPitch *= 0.92;
        dragYaw += velYaw;
        dragPitch += velPitch;
        dragYaw *= 0.94; // relax back toward the pointer-driven pose
        dragPitch *= 0.94;
      }
      yaw += (targetYaw + dragYaw - yaw) * EASE;
      pitch += (targetPitch + dragPitch - pitch) * EASE;

      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);

      const cx = cv!.width / 2;
      const cyPix = cv!.height / 2;

      // ── transform + project ───────────────────────────────────────
      let zMin = Infinity;
      let zMax = -Infinity;

      for (let i = 0; i < count; i++) {
        const zi = z[i];
        const x1 = x[i] * cy + zi * sy;
        const z1 = -x[i] * sy + zi * cy;
        const y2 = y[i] * cp - z1 * sp;
        const z2 = y[i] * sp + z1 * cp;

        const persp = 1 / (1 + z2 * PERSP_K);
        const sx = x1 * persp;
        const sy2 = y2 * persp;

        // Cursor influence — no positional displacement. Pushing cells apart
        // tears a hole in the portrait; this drives a tint pass below and the
        // glyph churn just after.
        let hw = 0;
        if (hovering) {
          const dx = sx - curX;
          const dy = sy2 - curY;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < HOVER_RADIUS) {
            const t = 1 - d / HOVER_RADIUS;
            hw = t * t * (3 - 2 * t);
          }
        }
        phover[i] = hw;

        px[i] = cx + sx * scale;
        py[i] = cyPix + sy2 * scale;
        pz[i] = z2;
        if (z2 < zMin) zMin = z2;
        if (z2 > zMax) zMax = z2;

        // ── shading ─────────────────────────────────────────────────
        // The normal rides the same camera as the position, so the key light
        // stays fixed in the room while the head turns under it — which is the
        // whole point: cheeks and brow brighten and fall off as they rotate,
        // instead of the image just sliding sideways.
        const m0 = nx[i];
        const m1 = ny[i];
        const m2 = nz[i];
        const nx1 = m0 * cy + m2 * sy;
        const nz1 = -m0 * sy + m2 * cy;
        const ny2 = m1 * cp - nz1 * sp;
        const nz2 = m1 * sp + nz1 * cp;

        const lam = nx1 * LIGHT_X + ny2 * LIGHT_Y + nz2 * LIGHT_Z;
        // grazing angle: |nz2| → 0 where the surface turns away from the
        // camera, i.e. along the silhouette and around the jaw and nose
        const graze = 1 - Math.abs(nz2);
        const shade = AMBIENT + DIFFUSE * (lam > 0 ? lam : 0) + RIM * graze * graze * graze;

        const near = (persp - NEAR_LO) / NEAR_SPAN;
        let lv =
          shade *
          (1 - NEAR_MIX + NEAR_MIX * 2 * (near < 0 ? 0 : near > 1 ? 1 : near)) *
          (0.55 + 0.45 * cover[i]);

        // ── glyph: real, decoding, or churning ──────────────────────
        let gi = glyph[i];
        if (decoding) {
          // q < 0 not started, q > 1 locked; in between the cell churns and
          // brightens, so the portrait fades up out of noise rather than
          // popping in
          const q = (p - resolveAt[i]) / DECODE_BAND;
          if (q < 1) {
            gi = RAMP_LO + ((hash2(i, decodeTick) * (RAMP_HI - RAMP_LO + 1)) | 0);
            lv *= 0.22 + 0.78 * (q > 0 ? q : 0);
          }
        } else if (hw > 0.02 && hash2(i, churnTick) < hw * CHURN_PEAK) {
          gi = RAMP_LO + ((hash2(i + 9973, churnTick) * (RAMP_HI - RAMP_LO + 1)) | 0);
        }
        pglyph[i] = gi;

        const lvl = lv * (LEVELS - 1);
        plevel[i] = lvl < 0 ? 0 : lvl > LEVELS - 1 ? LEVELS - 1 : lvl | 0;
      }

      // ── codec rings ───────────────────────────────────────────────
      // Same camera and same depth sort as the portrait, so a ring really does
      // pass behind the head and back out in front of it.
      const nWord = WORD_CHARS.length;
      let i = count;
      for (let r = 0; r < WORD_RINGS.length; r++) {
        const ring = WORD_RINGS[r];
        const n = ringSlots[r];
        const cax = Math.cos(ring.tiltX);
        const sax = Math.sin(ring.tiltX);
        const phase = now * ring.speed;

        const radius = ring.radius * ringScale;
        for (let j = 0; j < n; j++, i++) {
          const a = (j / n) * Math.PI * 2 + phase;
          const lx = Math.cos(a) * radius;
          const lz = Math.sin(a) * radius;

          // tip the ring's plane toward the viewer
          const ty = ring.y * cax - lz * sax;
          const tz = ring.y * sax + lz * cax;
          const tx = lx + WORD_CENTER_X;

          const x1 = tx * cy + tz * sy;
          const z1 = -tx * sy + tz * cy;
          const y2 = ty * cp - z1 * sp;
          const z2 = ty * sp + z1 * cp;

          const persp = 1 / (1 + z2 * PERSP_K);
          px[i] = cx + x1 * persp * scale;
          py[i] = cyPix + y2 * persp * scale;
          pz[i] = z2;
          if (z2 < zMin) zMin = z2;
          if (z2 > zMax) zMax = z2;

          phover[i] = 0; // the stream is not part of the portrait

          // Each slot re-rolls on its own phase. Rolling them all on the same
          // tick reads as one hard flicker; staggered, the ring churns like a
          // readout. Hashed rather than random for the reason in `hash2`.
          const slot = ring.seed + j;
          const tick = ((now / WORD_TICK_MS) + hash2(slot, 7) * WORD_TICK_SPREAD) | 0;
          pglyph[i] = (hash2(slot, tick) * nWord) | 0;

          const d01 = Math.min(1, Math.max(0, (persp - WORD_NEAR_LO) / WORD_NEAR_SPAN));
          let w = WORD_FLOOR + (1 - WORD_FLOOR) * d01;
          if (decoding) w *= p; // the type fades up with the portrait
          plevel[i] = Math.min(LEVELS - 1, (w * LEVELS) | 0);
        }
      }

      const total = i;

      // ── counting sort into depth buckets (far drawn first) ─────────
      binCount.fill(0);
      const span = zMax - zMin || 1e-6;
      const binOf = (v: number) => {
        const b = ((v - zMin) / span) * (DEPTH_BINS - 1);
        return b < 0 ? 0 : b > DEPTH_BINS - 1 ? DEPTH_BINS - 1 : b | 0;
      };
      for (let k = 0; k < total; k++) binCount[binOf(pz[k]) + 1]++;
      for (let b = 0; b < DEPTH_BINS; b++) binCount[b + 1] += binCount[b];
      const cursor = binCount.slice(0, DEPTH_BINS);
      for (let k = 0; k < total; k++) order[cursor[binOf(pz[k])]++] = k;

      // ── draw ──────────────────────────────────────────────────────
      ctx!.clearRect(0, 0, cv!.width, cv!.height);

      const halfW = tw / 2;
      const halfH = th / 2;
      const W = cv!.width;
      const H = cv!.height;

      // Every glyph is blitted at the atlas's own tile size, never scaled.
      // Drawing them at their projected size instead is the more correct
      // perspective and does add a depth cue, but a dest rect that differs from
      // the source rect drops canvas off its blit fast path and resamples: with
      // ~6.7k sprites that measured 24fps against 118fps for 1:1 blits. Depth
      // is carried by the shading pass instead, which is free.
      //
      // larger z2 is further away, so walk buckets high → low
      for (let k = total - 1; k >= 0; k--) {
        const idx = order[k];
        // Rounded to whole device pixels. drawImage to a fractional
        // destination resamples even when source and dest are the same size,
        // which blurs every glyph and makes them crawl against each other as
        // the model turns. At dpr 2 the quantisation is half a CSS pixel.
        const dx = Math.round(px[idx] - halfW);
        const dy = Math.round(py[idx] - halfH);
        if (dx < -tw || dy < -th || dx > W || dy > H) continue;

        ctx!.drawImage(
          idx >= count ? wordAtlas! : atlas!,
          pglyph[idx] * tw,
          plevel[idx] * th,
          tw,
          th,
          dx,
          dy,
          tw,
          th,
        );
      }

      // ── highlight pass: warm sheen under the cursor ───────────────
      // Only touches cells inside the radius, so the per-cell globalAlpha
      // changes here cost nothing at rest.
      // source-over, not lighter: the cells under the cursor are the brightest
      // in the piece, and adding to them just saturates them to white. Tinting
      // proportionally keeps the skin tone readable on both the cream
      // highlights and the dark ember cells.
      if (hovering && hiAtlas) {
        for (let k = total - 1; k >= 0; k--) {
          const idx = order[k];
          if (idx >= count) continue;
          const w = phover[idx];
          if (w < 0.02) continue;
          const dx = Math.round(px[idx] - halfW);
          const dy = Math.round(py[idx] - halfH);
          if (dx < -tw || dy < -th || dx > W || dy > H) continue;
          ctx!.globalAlpha = w * HIGHLIGHT_ALPHA;
          ctx!.drawImage(hiAtlas, pglyph[idx] * tw, 0, tw, th, dx, dy, tw, th);
        }
        ctx!.globalAlpha = 1;
      }

    }

    function loop(now: number) {
      raf = requestAnimationFrame(loop);
      frames++;
      acc += now - last;
      last = now;
      if (acc > 500 && cloud) {
        statsRef.current?.({
          fps: Math.round(frames / (acc / 1000)),
          cells: cloud.count,
          grid: `${cloud.cols} × ${cloud.rows}`,
        });
        frames = 0;
        acc = 0;
      }
      render(now);
    }

    // ── pointer ─────────────────────────────────────────────────────
    function toModel(e: PointerEvent) {
      const rect = cv!.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width - 0.5) * (rect.width / (scale / dpr)),
        y: ((e.clientY - rect.top) / rect.height - 0.5) * (rect.height / (scale / dpr)),
        nx: (e.clientX - rect.left) / rect.width,
        ny: (e.clientY - rect.top) / rect.height,
      };
    }

    // Pointer is tracked on the window so the portrait reacts to the whole
    // page, not only when the cursor is over its own box.
    function onMove(e: PointerEvent) {
      const m = toModel(e);
      targetYaw = (m.nx - 0.5) * 2 * MAX_YAW;
      targetPitch = (m.ny - 0.5) * 2 * MAX_PITCH;
      curX = m.x;
      curY = m.y;

      if (dragging) {
        velYaw = (e.clientX - lastPX) * 0.0012;
        velPitch = (e.clientY - lastPY) * 0.0008;
        dragYaw += velYaw;
        dragPitch += velPitch;
        lastPX = e.clientX;
        lastPY = e.clientY;
      }
    }
    function onEnter() {
      hovering = true;
    }
    function onLeave() {
      hovering = false;
      curX = curY = 999;
    }
    function onDown(e: PointerEvent) {
      dragging = true;
      lastPX = e.clientX;
      lastPY = e.clientY;
      cv!.setPointerCapture?.(e.pointerId);
    }
    function onUp() {
      dragging = false;
    }

    window.addEventListener("pointermove", onMove, { passive: true });
    cv.addEventListener("pointerenter", onEnter);
    cv.addEventListener("pointerleave", onLeave);
    cv.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);

    const ro = new ResizeObserver(() => layout());
    ro.observe(holder);

    // ── load the baked cloud ────────────────────────────────────────
    const img = new Image();
    img.onload = () => {
      if (disposed) return;
      const off = document.createElement("canvas");
      off.width = img.width;
      off.height = img.height;
      const octx = off.getContext("2d", { willReadFrequently: true });
      if (!octx) return;
      octx.drawImage(img, 0, 0);

      cloud = decodeCloud(octx.getImageData(0, 0, img.width, img.height));

      // A top-to-bottom sweep, softened by per-cell noise. Pure top-down is a
      // clean wipe and reads as a loading bar; pure noise has no direction and
      // reads as static clearing. The mix resolves downward but raggedly.
      const rows = cloud.rows;
      resolveAt = new Float32Array(cloud.count);
      const aspectY = (cloud.rows / cloud.cols) * CHAR_ASPECT;
      for (let i = 0; i < cloud.count; i++) {
        const yNorm = cloud.y[i] / aspectY + 0.5; // 0 at the top
        const t = yNorm * (1 - DECODE_JITTER) + hash2(i, rows) * DECODE_JITTER;
        resolveAt[i] = t * (1 - DECODE_BAND);
      }

      layout();
      raf = requestAnimationFrame(loop);
    };
    img.onerror = () => errRef.current?.();
    img.src = src;

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerenter", onEnter);
      cv.removeEventListener("pointerleave", onLeave);
      cv.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
    };
  }, [src]);

  return (
    <div ref={holderRef} className="relative size-full">
      <canvas ref={canvasRef} className="block size-full cursor-grab active:cursor-grabbing" />
    </div>
  );
}

export const RAMP_LABEL = RAMP.trim();
