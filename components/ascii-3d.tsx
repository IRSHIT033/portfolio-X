"use client";

import { useEffect, useRef } from "react";

import {
  AMBIENT,
  CHAR_ASPECT,
  CULL_BIAS,
  DECODE_BAND,
  DECODE_JITTER,
  DECODE_MS,
  DECODE_TICK_MS,
  DEPTH_BINS,
  DIFFUSE,
  EASE,
  GRID_COLS,
  HIGHLIGHT_ALPHA,
  HOVER_LIFT,
  HOVER_RADIUS,
  IDLE_PITCH,
  IDLE_SPEED,
  IDLE_SPIN,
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
  WORD_FLICKER,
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
  decodeCloudBin,
  hash2,
  resetThemeInk,
  wordStream,
  wordTileWidth,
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

    // ── scratch ─────────────────────────────────────────────────────
    // Per *drawn* item, which is at most one glyph per character cell plus the
    // ring slots — not one per point. The cloud is 42k points and the grid is
    // a few thousand cells, so the draw list is bounded by the screen rather
    // than by the model: doubling the point count costs a projection pass and
    // nothing downstream.
    let px = new Float32Array(0);
    let py = new Float32Array(0);
    let pz = new Float32Array(0);
    let plevel = new Uint8Array(0);
    let phover = new Float32Array(0);
    let pglyph = new Uint8Array(0); // effective glyph, after the decode churn
    let order = new Uint32Array(0);
    const binCount = new Uint32Array(DEPTH_BINS + 1);

    // Character-cell z-buffer. `cellPoint` holds the winning point index for
    // each cell, or -1; `cellZ` its depth. Cleared per frame with .fill.
    let cellPoint = new Int32Array(0);
    let cellZ = new Float32Array(0);
    let gridW = 0;
    let gridH = 0;

    // Per-point shading, computed in the projection pass and read back in the
    // cell pass once the winners are known.
    let pshade = new Float32Array(0);
    let pscreenX = new Float32Array(0);
    let pscreenY = new Float32Array(0);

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
    // Ring cell. Square and much larger than the portrait's — see WORD_TILE.
    let twWord = 12;

    // rotation state
    let yaw = 0;
    let pitch = 0;
    let targetYaw = 0;
    let targetPitch = 0;
    /** Accumulated turn: the idle drift plus everything drag has ever added. */
    let spin = 0;
    /** Frame delta, ms, clamped — a backgrounded tab resumes with a huge one. */
    let dt = 16;
    // pointer in model units, relative to the portrait centre
    let curX = 999;
    let curY = 999;
    let hovering = false;

    // drag
    let dragging = false;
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

      // Fit the model box, which is now a 1.0 cube around the bounding sphere —
      // the baker normalises to a sphere precisely so that no rotation can push
      // the subject outside it, which a box fit could not promise once the piece
      // turned all the way round.
      scale = Math.min(w, h) * MODEL_FIT;

      const nextTw = Math.max(2, Math.round(scale / GRID_COLS));
      const nextTh = Math.max(2, Math.round((scale / GRID_COLS) * CHAR_ASPECT));
      if (!atlas || nextTw !== tw || nextTh !== th) {
        tw = nextTw;
        th = nextTh;
        twWord = wordTileWidth(tw);
        atlas = buildAtlas(tw, th);
        hiAtlas = buildHighlightAtlas(tw, th);
        wordAtlas = buildWordAtlas(twWord, twWord);
      }

      // How many characters fit around each ring depends on the glyph advance,
      // which depends on scale — so the slot count is resolved on every resize.
      // The glyphs themselves are not stored; each slot reads its letter out of
      // the stream every frame.
      ringScale = ringScaleFor(w / 2 / scale, h / 2 / scale);
      const advance = (twWord * WORD_TRACKING) / scale;
      const line = wordStream().index.length;
      ringSlots = WORD_RINGS.map((ring) => {
        const fits = (Math.PI * 2 * ring.radius * ringScale) / advance;
        // Whole repeats of the line only. Slots are placed by angle, so forcing
        // the count to a multiple costs a few percent of tracking and buys the
        // seam: land on a partial repeat and the loop closes mid-word, which is
        // the one thing on a rotating band that reads as broken rather than as
        // running.
        return Math.max(1, Math.round(fits / line)) * line;
      });
      ringTotal = ringSlots.reduce((a, b) => a + b, 0);

      // One cell per tile across the whole canvas, not just the model box: the
      // rings orbit wider than the subject and the model slides under
      // perspective, so a grid sized to the box would clip both.
      gridW = Math.ceil(w / tw) + 1;
      gridH = Math.ceil(h / th) + 1;
      const cells = gridW * gridH;
      if (cellPoint.length !== cells) {
        cellPoint = new Int32Array(cells);
        cellZ = new Float32Array(cells);
      }

      if (pshade.length !== cloud.count) {
        pshade = new Float32Array(cloud.count);
        pscreenX = new Float32Array(cloud.count);
        pscreenY = new Float32Array(cloud.count);
      }

      const total = cells + ringTotal;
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

      const { count, x, y, z, tone, cover, nx, ny, nz } = cloud;

      // ── decode-in ─────────────────────────────────────────────────
      if (!revealAt && activeRef.current) revealAt = now;
      const p = revealAt ? Math.min(1, (now - revealAt) / DECODE_MS) : 0;
      const decoding = p < 1;
      const decodeTick = (now / DECODE_TICK_MS) | 0;

      // ── rotation ──────────────────────────────────────────────────
      // Yaw accumulates and is never pulled back to a rest pose. On the relief
      // it had to be — there was one correct viewing angle and everything else
      // was a small excursion from it. A solid has no such angle, so the drift
      // below runs continuously, drag adds to it permanently, and only the
      // pointer's own lean is treated as an offset to relax out of.
      spin += IDLE_SPIN * dt;
      if (!hovering && !dragging) {
        targetYaw = Math.sin(now * IDLE_SPEED) * IDLE_YAW;
        targetPitch = Math.cos(now * IDLE_SPEED * 1.3) * IDLE_PITCH;
      }
      if (!dragging) {
        velYaw *= 0.94;
        velPitch *= 0.94;
        spin += velYaw;
        dragPitch += velPitch;
        // Pitch alone still relaxes: there is no natural "up" to drift through,
        // and left to accumulate it ends up inspecting the model's underside.
        dragPitch *= 0.96;
      }
      yaw += (targetYaw + spin - yaw) * EASE;
      pitch += (targetPitch + dragPitch - pitch) * EASE;

      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);

      const cx = cv!.width / 2;
      const cyPix = cv!.height / 2;

      // ── project the cloud into the character grid ─────────────────
      //
      // This is the pass that makes a point cloud read as ASCII at all. Drawn
      // at their projected positions the glyphs land on arbitrary subpixel
      // offsets and the piece looks like static; snapped to a cell they land on
      // a lattice, which is what a terminal is. It doubles as the hidden-surface
      // pass — one winner per cell, nearest wins — so the far side of a closed
      // mask cannot show through the near side.
      let zMin = Infinity;
      let zMax = -Infinity;

      cellPoint.fill(-1);

      for (let i = 0; i < count; i++) {
        // ── normal first: most points are culled, and the transform below is
        // wasted work on every one of them
        const m0 = nx[i];
        const m1 = ny[i];
        const m2 = nz[i];
        const nx1 = m0 * cy + m2 * sy;
        const nz1 = -m0 * sy + m2 * cy;
        const ny2 = m1 * cp - nz1 * sp;
        const nz2 = m1 * sp + nz1 * cp;
        if (nz2 > CULL_BIAS) continue;

        const zi = z[i];
        const x1 = x[i] * cy + zi * sy;
        const z1 = -x[i] * sy + zi * cy;
        const y2 = y[i] * cp - z1 * sp;
        const z2 = y[i] * sp + z1 * cp;

        const persp = 1 / (1 + z2 * PERSP_K);
        const sx = x1 * persp;
        const sy2 = y2 * persp;

        const sxPix = cx + sx * scale;
        const syPix = cyPix + sy2 * scale;
        pscreenX[i] = sx;
        pscreenY[i] = sy2;

        const gc = (sxPix / tw) | 0;
        const gr = (syPix / th) | 0;
        if (gc < 0 || gr < 0 || gc >= gridW || gr >= gridH) continue;

        const cellIx = gr * gridW + gc;
        if (cellPoint[cellIx] >= 0 && cellZ[cellIx] <= z2) continue;
        cellPoint[cellIx] = i;
        cellZ[cellIx] = z2;

        // ── shading ─────────────────────────────────────────────────
        // The normal rides the same camera as the position, so the key light
        // stays fixed in the room while the mask turns under it — which is the
        // whole point: brow, cheek and horn brighten and fall off as they
        // rotate, instead of the image just sliding sideways.
        const lam = nx1 * LIGHT_X + ny2 * LIGHT_Y + nz2 * LIGHT_Z;
        // grazing angle: |nz2| → 0 where the surface turns away from the
        // camera, i.e. along the silhouette and around the jaw and horns
        const graze = 1 - Math.abs(nz2);
        const shade =
          (AMBIENT + DIFFUSE * (lam > 0 ? lam : 0) + RIM * graze * graze * graze) * tone[i];

        const near = (persp - NEAR_LO) / NEAR_SPAN;
        pshade[i] =
          shade *
          (1 - NEAR_MIX + NEAR_MIX * 2 * (near < 0 ? 0 : near > 1 ? 1 : near)) *
          (0.55 + 0.45 * cover[i]);
      }

      // ── resolve the winning cells into the draw list ──────────────
      let n = 0;
      for (let c = 0; c < cellPoint.length; c++) {
        const i = cellPoint[c];
        if (i < 0) continue;

        const z2 = cellZ[c];
        // Cell centres, not the point's own position: the whole purpose of the
        // pass above was to quantise, and drawing at the sub-cell offset would
        // hand back exactly the crawl it removed.
        px[n] = ((c % gridW) + 0.5) * tw;
        py[n] = (((c / gridW) | 0) + 0.5) * th;
        pz[n] = z2;
        if (z2 < zMin) zMin = z2;
        if (z2 > zMax) zMax = z2;

        // Cursor influence — no positional displacement. Pushing cells apart
        // tears a hole in the subject; this drives a tint pass below and the
        // glyph churn just after.
        let hw = 0;
        if (hovering) {
          const dx = pscreenX[i] - curX;
          const dy = pscreenY[i] - curY;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < HOVER_RADIUS) {
            const t = 1 - d / HOVER_RADIUS;
            hw = t * t * (3 - 2 * t);
          }
        }
        phover[n] = hw;

        // The cursor is a lamp, applied before the glyph is chosen so that a
        // lit cell climbs the ramp instead of being replaced by a random
        // character. See HOVER_LIFT.
        let lv = pshade[i] * (1 + HOVER_LIFT * hw);

        // ── glyph: lit, or decoding ─────────────────────────────────
        // Unlike the relief, the glyph is not baked. It comes off the live
        // shading, so a cell walks up and down the ramp as its surface turns
        // through the key light.
        let gi = (lv * RAMP.length) | 0;
        if (gi < 0) gi = 0;
        else if (gi > RAMP_HI) gi = RAMP_HI;

        if (decoding) {
          // q < 0 not started, q > 1 locked; in between the cell churns and
          // brightens, so the subject fades up out of noise rather than
          // popping in
          const q = (p - resolveAt[i]) / DECODE_BAND;
          if (q < 1) {
            gi = RAMP_LO + ((hash2(i, decodeTick) * (RAMP_HI - RAMP_LO + 1)) | 0);
            lv *= 0.22 + 0.78 * (q > 0 ? q : 0);
          }
        }
        if (RAMP[gi] === " ") continue;
        pglyph[n] = gi;

        const lvl = lv * (LEVELS - 1);
        plevel[n] = lvl < 0 ? 0 : lvl > LEVELS - 1 ? LEVELS - 1 : lvl | 0;
        n++;
      }
      const cellCount = n;

      // ── codec rings ───────────────────────────────────────────────
      // Same camera and same depth sort as the portrait, so a ring really does
      // pass behind the head and back out in front of it.
      const { chars: wordChars, index: wordIndex } = wordStream();
      const nWord = wordChars.length;
      const line = wordIndex.length;
      let i = cellCount;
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

          // The line rides the ring: slot j always holds the same letter, so
          // the words turn with the orbit instead of scrolling through it.
          //
          // A few slots per tick roll to noise anyway — each on its own phase,
          // since rolling them together reads as one hard flicker rather than
          // as a readout. Hashed, not random, for the reason in `hash2`.
          const slot = ring.seed + j;
          const tick = ((now / WORD_TICK_MS) + hash2(slot, 7) * WORD_TICK_SPREAD) | 0;
          pglyph[i] =
            hash2(slot, tick) < WORD_FLICKER
              ? (hash2(slot, tick + 1) * nWord) | 0
              : wordIndex[j % line];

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
        // The ring carries its own cell width, so a full-em katakana can sit at
        // the same apparent size as the portrait's narrower glyphs. Source and
        // dest still agree, which is all the fast path asks.
        const isRing = idx >= cellCount;
        const aw = isRing ? twWord : tw;
        const ah = isRing ? twWord : th;
        // Rounded to whole device pixels. drawImage to a fractional
        // destination resamples even when source and dest are the same size,
        // which blurs every glyph and makes them crawl against each other as
        // the model turns. At dpr 2 the quantisation is half a CSS pixel.
        const dx = Math.round(px[idx] - aw / 2);
        const dy = Math.round(py[idx] - ah / 2);
        if (dx < -aw || dy < -ah || dx > W || dy > H) continue;

        ctx!.drawImage(
          isRing ? wordAtlas! : atlas!,
          pglyph[idx] * aw,
          plevel[idx] * ah,
          aw,
          ah,
          dx,
          dy,
          aw,
          ah,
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
          if (idx >= cellCount) continue;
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
      dt = Math.min(64, now - last);
      acc += now - last;
      last = now;
      if (acc > 500 && cloud) {
        statsRef.current?.({
          fps: Math.round(frames / (acc / 1000)),
          cells: cloud.count,
          grid: `${gridW} × ${gridH}`,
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
      // Negated, and pitch is not: positive yaw carries the near face to the
      // *left* while positive pitch carries it down, so mapping both straight
      // off the pointer made the two axes disagree — the mask followed the
      // cursor vertically and fled it horizontally. Both now turn the face
      // toward the pointer.
      targetYaw = -(m.nx - 0.5) * 2 * MAX_YAW;
      targetPitch = (m.ny - 0.5) * 2 * MAX_PITCH;
      curX = m.x;
      curY = m.y;

      if (dragging) {
        // Same negation as the pointer lean, for the same reason — and here it
        // is also what makes a drag feel like a grab: pull right, the surface
        // under your finger goes right.
        velYaw = -(e.clientX - lastPX) * 0.006;
        velPitch = (e.clientY - lastPY) * 0.0016;
        spin += velYaw;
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

    // The atlases carry the palette baked in, and layout() only rebuilds them
    // when the tile size changes — which a theme switch does not touch. So
    // drop the cached colours, null the atlas to force the rebuild, and lay
    // out again. Watching the attribute rather than taking a prop keeps this
    // out of the effect's deps: re-running the effect would re-fetch and
    // re-decode the whole point cloud to change three fill styles.
    const themeObserver = new MutationObserver(() => {
      resetThemeInk();
      atlas = null;
      layout();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    // ── load the baked cloud ────────────────────────────────────────
    const abort = new AbortController();
    fetch(src, { signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`${src}: ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => {
        if (disposed) return;
        cloud = decodeCloudBin(buf);

        // A top-to-bottom sweep, softened by per-point noise. Pure top-down is
        // a clean wipe and reads as a loading bar; pure noise has no direction
        // and reads as static clearing. The mix resolves downward but raggedly.
        //
        // Keyed off model y rather than a row index, which the point cloud no
        // longer has — and which is the better key anyway, since it stays put
        // while the model turns underneath it.
        resolveAt = new Float32Array(cloud.count);
        for (let i = 0; i < cloud.count; i++) {
          const yNorm = cloud.y[i] + 0.5; // 0 at the top of the model box
          const t = yNorm * (1 - DECODE_JITTER) + hash2(i, 7717) * DECODE_JITTER;
          resolveAt[i] = t * (1 - DECODE_BAND);
        }

        layout();
        raf = requestAnimationFrame(loop);
      })
      .catch((e) => {
        if (!disposed && e?.name !== "AbortError") errRef.current?.();
      });

    return () => {
      disposed = true;
      abort.abort();
      cancelAnimationFrame(raf);
      ro.disconnect();
      themeObserver.disconnect();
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
