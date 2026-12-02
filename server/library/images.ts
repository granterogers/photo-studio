import { createHash } from 'node:crypto';
import sharp from 'sharp';
// @ts-expect-error heic-convert ships without types
import heicConvert from 'heic-convert';

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export type SniffedType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | null;

/** Identify the format from magic bytes; the filename extension is never trusted. */
export function sniff(b: Buffer): SniffedType {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12);
    if (['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
  }
  return null;
}

export const extFor = (mime: string) =>
  ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' })[mime] ?? 'bin';

/** Decode a HEIC original into a high-quality JPEG working copy. The original is kept untouched. */
export async function heicToJpeg(b: Buffer): Promise<Buffer> {
  const out = await heicConvert({ buffer: b, format: 'JPEG', quality: 0.95 });
  return Buffer.from(out);
}

/** Lossless decode of a HEIC original (used where exact pixels matter, e.g. compositing). */
export async function heicToPng(b: Buffer): Promise<Buffer> {
  const out = await heicConvert({ buffer: b, format: 'PNG' });
  return Buffer.from(out);
}

export interface Derived {
  width: number;
  height: number;
  thumb: Buffer; // webp, 480px long edge
  preview: Buffer; // jpeg, 2400px long edge
  working?: Buffer; // jpeg working copy for HEIC
}

/** Make working copies with sharp. Only derived files are encoded; the original is never touched. */
export async function deriveCopies(original: Buffer, mime: SniffedType): Promise<Derived> {
  let source = original;
  let working: Buffer | undefined;
  if (mime === 'image/heic') {
    working = await heicToJpeg(original);
    source = working;
  }
  const meta = await sharp(source).rotate().metadata();
  // `.rotate()` applies EXIF orientation; report display dimensions.
  const swap = (meta.orientation ?? 1) >= 5;
  const width = swap ? meta.height! : meta.width!;
  const height = swap ? meta.width! : meta.height!;
  const thumb = await sharp(source).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  const preview = await sharp(source)
    .rotate()
    .resize(2400, 2400, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
  return { width, height, thumb, preview, working };
}

/**
 * Only used when an engine's size limit requires it. Returns the original bytes when they already fit.
 * The caller records that downscaling happened.
 */
export async function fitWithin(
  bytes: Buffer,
  mime: string,
  maxBytes: number,
): Promise<{ bytes: Buffer; mime: string; downscaled?: { fromBytes: number; toBytes: number; fromWidth: number; toWidth: number } }> {
  if (bytes.length <= maxBytes) return { bytes, mime };
  const meta = await sharp(bytes).metadata();
  let width = meta.width ?? 4096;
  const fromWidth = width;
  let out = bytes;
  while (out.length > maxBytes && width > 512) {
    width = Math.round(width * 0.8);
    out = await sharp(bytes).rotate().resize({ width }).jpeg({ quality: 92 }).toBuffer();
  }
  return { bytes: out, mime: 'image/jpeg', downscaled: { fromBytes: bytes.length, toBytes: out.length, fromWidth, toWidth: width } };
}
