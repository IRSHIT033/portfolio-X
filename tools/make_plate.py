#!/usr/bin/env python3
"""
clip.mp4 -> public/plate.mp4

The plate is a single 576x2048 video carrying two signals stacked vertically:

    y    0..1023   the original frame
    y 1024..2047   the person matte, as greyscale

Why stacked rather than an alpha channel: alpha video means VP9/WebM (no
Safari) or HEVC-with-alpha (no Chrome). One ordinary H.264 file plays
everywhere, and the renderer just samples two regions instead of one.

The matte comes from Apple's Vision framework (VNGeneratePersonSegmentation),
so there is no model to download and no inference dependency at runtime.

Run with the venv:  tools/.venv/bin/python tools/make_plate.py
"""

import subprocess
import sys
from pathlib import Path

import numpy as np
import Quartz
import Vision

W, H = 576, 1024
ROOT = Path(__file__).resolve().parent.parent
CLIP = ROOT / "public" / "clip.mp4"
PLATE = ROOT / "public" / "plate.mp4"


def make_request():
    req = Vision.VNGeneratePersonSegmentationRequest.alloc().initWithCompletionHandler_(None)
    req.setQualityLevel_(Vision.VNGeneratePersonSegmentationRequestQualityLevelAccurate)
    req.setOutputPixelFormat_(Quartz.kCVPixelFormatType_OneComponent8)
    return req


def cgimage(raw: bytes):
    provider = Quartz.CGDataProviderCreateWithData(None, raw, len(raw), None)
    return Quartz.CGImageCreate(
        W, H, 8, 32, W * 4,
        Quartz.CGColorSpaceCreateDeviceRGB(),
        Quartz.kCGImageAlphaNoneSkipLast | Quartz.kCGBitmapByteOrderDefault,
        provider, None, False, Quartz.kCGRenderingIntentDefault,
    )


def matte_for(raw_rgba: bytes, req) -> np.ndarray:
    """-> (H, W) uint8. Vision emits a fixed-size mask; a plain resize undoes it."""
    handler = Vision.VNImageRequestHandler.alloc().initWithCGImage_options_(
        cgimage(raw_rgba), None
    )
    ok, err = handler.performRequests_error_([req], None)
    if not ok:
        raise RuntimeError(f"Vision failed: {err}")

    buf = req.results()[0].pixelBuffer()
    bw = Quartz.CVPixelBufferGetWidth(buf)
    bh = Quartz.CVPixelBufferGetHeight(buf)
    stride = Quartz.CVPixelBufferGetBytesPerRow(buf)

    Quartz.CVPixelBufferLockBaseAddress(buf, Quartz.kCVPixelBufferLock_ReadOnly)
    data = bytes(Quartz.CVPixelBufferGetBaseAddress(buf).as_buffer(stride * bh))
    Quartz.CVPixelBufferUnlockBaseAddress(buf, Quartz.kCVPixelBufferLock_ReadOnly)

    m = np.frombuffer(data, np.uint8).reshape(bh, stride)[:, :bw]

    from PIL import Image
    return np.asarray(Image.fromarray(m).resize((W, H), Image.LANCZOS), np.uint8)


def main() -> int:
    if not CLIP.exists():
        print(f"missing {CLIP}", file=sys.stderr)
        return 1

    dec = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-i", str(CLIP), "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
        stdout=subprocess.PIPE,
    )
    enc = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y",
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H * 2}", "-framerate", "30", "-i", "-",
         "-c:v", "libx264", "-crf", "16", "-preset", "slow", "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", str(PLATE)],
        stdin=subprocess.PIPE,
    )
    assert dec.stdout and enc.stdin

    req = make_request()
    chunk = W * H * 4
    n = 0

    while True:
        raw = dec.stdout.read(chunk)
        if len(raw) < chunk:
            break

        rgb = np.frombuffer(raw, np.uint8).reshape(H, W, 4)[:, :, :3]
        m = matte_for(raw, req)

        plate = np.empty((H * 2, W, 3), np.uint8)
        plate[:H] = rgb
        plate[H:] = m[:, :, None]
        enc.stdin.write(plate.tobytes())

        n += 1
        if n % 25 == 0:
            print(f"  {n} frames", flush=True)

    dec.stdout.close()
    dec.wait()
    enc.stdin.close()
    enc.wait()

    print(f"wrote {PLATE} ({n} frames, {W}x{H * 2})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
