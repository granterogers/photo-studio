// desktop/build/icon.png → desktop/build/icon.ico (for the single-file Photo Studio.exe). Plain 32-bit
// bitmaps in every size, which every Windows tool reads.
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = [];
for (const s of sizes) {
  const { data } = await sharp('desktop/build/icon.png').resize(s, s).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const maskRow = Math.ceil(s / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(s, 4);
  header.writeInt32LE(s * 2, 8); // colour + mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(s * s * 4 + maskRow * s, 20);
  const pixels = Buffer.alloc(s * s * 4);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const from = (y * s + x) * 4;
      const to = ((s - 1 - y) * s + x) * 4; // bottom-up, BGRA
      pixels[to] = data[from + 2];
      pixels[to + 1] = data[from + 1];
      pixels[to + 2] = data[from];
      pixels[to + 3] = data[from + 3];
    }
  images.push({ s, bytes: Buffer.concat([header, pixels, Buffer.alloc(maskRow * s)]) });
}
const dir = Buffer.alloc(6 + 16 * images.length);
dir.writeUInt16LE(1, 2);
dir.writeUInt16LE(images.length, 4);
let offset = dir.length;
images.forEach(({ s, bytes }, i) => {
  const e = 6 + i * 16;
  dir.writeUInt8(s >= 256 ? 0 : s, e);
  dir.writeUInt8(s >= 256 ? 0 : s, e + 1);
  dir.writeUInt16LE(1, e + 4);
  dir.writeUInt16LE(32, e + 6);
  dir.writeUInt32LE(bytes.length, e + 8);
  dir.writeUInt32LE(offset, e + 12);
  offset += bytes.length;
});
writeFileSync('desktop/build/icon.ico', Buffer.concat([dir, ...images.map((i) => i.bytes)]));
console.log('desktop/build/icon.ico');
