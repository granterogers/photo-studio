// Draws the app icon (a camera aperture on a dark rounded square) → desktop/build/icon.png.
import sharp from 'sharp';

const S = 1024;
const blades = Array.from({ length: 6 }, (_, i) => {
  const a = (i * Math.PI) / 3;
  const r = 250;
  const x = S / 2 + Math.cos(a) * r * 0.42;
  const y = S / 2 + Math.sin(a) * r * 0.42;
  return `<path d="M ${S / 2} ${S / 2} L ${x + Math.cos(a + 1.2) * r} ${y + Math.sin(a + 1.2) * r} A ${r} ${r} 0 0 1 ${x + Math.cos(a + 2.2) * r} ${y + Math.sin(a + 2.2) * r} Z" fill="hsl(${205 + i * 4} 45% ${62 - i * 4}%)" opacity="0.92"/>`;
}).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">
  <rect x="48" y="48" width="${S - 96}" height="${S - 96}" rx="200" fill="#232629"/>
  <circle cx="${S / 2}" cy="${S / 2}" r="300" fill="#2f3439"/>
  <clipPath id="c"><circle cx="${S / 2}" cy="${S / 2}" r="280"/></clipPath>
  <g clip-path="url(#c)">${blades}</g>
  <circle cx="${S / 2}" cy="${S / 2}" r="96" fill="#1b1d20"/>
  <circle cx="${S / 2}" cy="${S / 2}" r="300" fill="none" stroke="#c9d6e3" stroke-width="18" opacity="0.9"/>
</svg>`;
await sharp(Buffer.from(svg)).resize(512, 512).png().toFile('desktop/build/icon.png');
console.log('desktop/build/icon.png');
