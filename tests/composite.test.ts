import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { compositeProtected, verifyProtected } from '../server/generation/composite';

async function noise(w: number, h: number, seed: number) {
  const px = Buffer.alloc(w * h * 3);
  let x = seed;
  for (let i = 0; i < px.length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    px[i] = x & 0xff;
  }
  return sharp(px, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

describe('edit a real photo: preserve selected area (acceptance 14)', () => {
  it('produces a byte-identical protected region even when the engine output differs in size', async () => {
    const source = await noise(640, 800, 1);
    const engineOut = await sharp(await noise(512, 640, 2)).jpeg().toBuffer(); // different size and lossy
    const regions = [{ x: 200, y: 150, w: 240, h: 300 }];
    const r = await compositeProtected(source, engineOut, regions, 16);
    expect(r.verified).toBe(true);
    expect([r.width, r.height]).toEqual([640, 800]);
    // Independent check: compare raw pixels of the region.
    const a = await sharp(source).ensureAlpha().raw().toBuffer();
    const b = await sharp(r.png).ensureAlpha().raw().toBuffer();
    for (let y = 150; y < 450; y++) {
      const s = (y * 640 + 200) * 4;
      expect(b.subarray(s, s + 240 * 4).equals(a.subarray(s, s + 240 * 4))).toBe(true);
    }
    // Outside the feather band, the engine output is used (not the source).
    const far = (10 * 640 + 10) * 4;
    expect(b.subarray(far, far + 4).equals(a.subarray(far, far + 4))).toBe(false);
  });

  it('verification fails if the region was changed', async () => {
    const source = await noise(100, 100, 3);
    const other = await noise(100, 100, 4);
    expect(await verifyProtected(source, other, [{ x: 10, y: 10, w: 20, h: 20 }])).toBe(false);
  });
});
