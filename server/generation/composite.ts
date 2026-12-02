import sharp from 'sharp';

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * "Preserve selected area" with real pixel preservation.
 * The engine output is resized to the source photo's dimensions, then the original pixels are copied
 * back into each protected rectangle exactly. Feathering happens only OUTSIDE the rectangles, in a band
 * of `feather` pixels, so the protected pixels are never blended. The result is PNG (lossless), and the
 * protected region is verified byte-identical after a decode round-trip.
 */
export async function compositeProtected(
  sourcePng: Buffer,
  engineOutput: Buffer,
  regions: Region[],
  feather = 24,
): Promise<{ png: Buffer; verified: boolean; width: number; height: number }> {
  const src = await sharp(sourcePng).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = src.info;
  const out = await sharp(engineOutput).resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
  const rects = clampRegions(regions, width, height);
  const px = Buffer.from(out);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = distanceToRegions(x, y, rects);
      if (d >= feather) continue;
      const i = (y * width + x) * 4;
      if (d === 0) {
        src.data.copy(px, i, i, i + 4);
      } else {
        const a = 1 - d / feather; // weight of the original, fading out away from the region
        for (let k = 0; k < 4; k++) px[i + k] = Math.round(src.data[i + k] * a + px[i + k] * (1 - a));
      }
    }
  }
  const png = await sharp(px, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
  const verified = await verifyProtected(sourcePng, png, rects);
  return { png, verified, width, height };
}

export function clampRegions(regions: Region[], width: number, height: number): Region[] {
  return regions
    .map((r) => {
      const x = Math.max(0, Math.floor(r.x));
      const y = Math.max(0, Math.floor(r.y));
      const w = Math.min(width - x, Math.ceil(r.w));
      const h = Math.min(height - y, Math.ceil(r.h));
      return { x, y, w, h };
    })
    .filter((r) => r.w > 0 && r.h > 0);
}

function distanceToRegions(x: number, y: number, rects: Region[]) {
  let best = Infinity;
  for (const r of rects) {
    const dx = x < r.x ? r.x - x : x >= r.x + r.w ? x - (r.x + r.w - 1) : 0;
    const dy = y < r.y ? r.y - y : y >= r.y + r.h ? y - (r.y + r.h - 1) : 0;
    const d = Math.hypot(dx, dy);
    if (d < best) best = d;
    if (best === 0) return 0;
  }
  return best;
}

/** Decode both images and compare the protected rectangles byte for byte. */
export async function verifyProtected(sourcePng: Buffer, resultPng: Buffer, rects: Region[]): Promise<boolean> {
  const a = await sharp(sourcePng).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const b = await sharp(resultPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) return false;
  const w = a.info.width;
  for (const r of rects) {
    for (let y = r.y; y < r.y + r.h; y++) {
      const start = (y * w + r.x) * 4;
      const end = start + r.w * 4;
      if (!a.data.subarray(start, end).equals(b.data.subarray(start, end))) return false;
    }
  }
  return rects.length > 0;
}

/** Engine mask (guidance only): transparent where the engine may edit, opaque where it should not. */
export async function guidanceMask(width: number, height: number, rects: Region[]): Promise<Buffer> {
  const px = Buffer.alloc(width * height * 4, 0);
  for (const r of clampRegions(rects, width, height)) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) px.writeUInt32BE(0x000000ff, (y * width + x) * 4);
    }
  }
  return sharp(px, { raw: { width, height, channels: 4 } }).png().toBuffer();
}
