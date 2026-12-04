// Illustrated placeholder portraits for the free stub engines, the simulated local AI, tests and
// screenshots. Always a flat illustration of one made-up person, never a real photo. Deterministic: the
// same seed always draws the same picture.

type Scene = { name: string; draw: (w: number, h: number, r: Rand) => string; light: string };
type Rand = (i: number) => number; // 0..1 from the seed

// The made-up person: dark-brown short hair going grey at the sides, a short beard, warm skin.
const PERSON = { skin: '#c99a7b', skinShade: '#ad7f62', hair: '#3a2c24', grey: '#8a8078', beard: '#4a3a30' };
const SHIRTS = ['#3f5d78', '#6b7d5a', '#e9e2d4', '#b8674f', '#2f3a45', '#8aa3b5', '#c9b48f', '#5a4a6b'];

const SCENES: Scene[] = [
  {
    name: 'golden hour',
    light: '#ffd9a8',
    draw: (w, h, r) => `
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3b98d"/><stop offset="0.55" stop-color="#f8d7a8"/><stop offset="1" stop-color="#e9a87e"/></linearGradient>
      <rect width="${w}" height="${h}" fill="url(#sky)"/>
      <circle cx="${w * (0.2 + r(1) * 0.6)}" cy="${h * 0.5}" r="${w * 0.12}" fill="#fff1cf" opacity="0.85"/>
      <path d="M0 ${h * 0.62} Q ${w * 0.3} ${h * 0.52} ${w * 0.6} ${h * 0.6} T ${w} ${h * 0.58} V ${h} H0Z" fill="#c98d6c"/>
      <path d="M0 ${h * 0.72} Q ${w * 0.4} ${h * 0.64} ${w} ${h * 0.7} V ${h} H0Z" fill="#a96f55"/>`,
  },
  {
    name: 'coast',
    light: '#f4fbff',
    draw: (w, h) => `
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9cc3dc"/><stop offset="1" stop-color="#e4eef2"/></linearGradient>
      <rect width="${w}" height="${h}" fill="url(#sky)"/>
      <rect y="${h * 0.56}" width="${w}" height="${h * 0.14}" fill="#5f93ad"/>
      <rect y="${h * 0.56}" width="${w}" height="${h * 0.012}" fill="#dceef5" opacity="0.7"/>
      <rect y="${h * 0.7}" width="${w}" height="${h * 0.3}" fill="#e3cfae"/>
      <ellipse cx="${w * 0.25}" cy="${h * 0.18}" rx="${w * 0.16}" ry="${h * 0.025}" fill="#fff" opacity="0.6"/>
      <ellipse cx="${w * 0.78}" cy="${h * 0.26}" rx="${w * 0.12}" ry="${h * 0.02}" fill="#fff" opacity="0.5"/>`,
  },
  {
    name: 'studio',
    light: '#ffffff',
    draw: (w, h) => `
      <radialGradient id="bd" cx="0.5" cy="0.4" r="0.75"><stop offset="0" stop-color="#9aa8b3"/><stop offset="1" stop-color="#3b4650"/></radialGradient>
      <rect width="${w}" height="${h}" fill="url(#bd)"/>
      <ellipse cx="${w / 2}" cy="${h * 0.98}" rx="${w * 0.55}" ry="${h * 0.08}" fill="#1f262c" opacity="0.45"/>`,
  },
  {
    name: 'garden',
    light: '#f3ffe6',
    draw: (w, h, r) => `
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9e8c6"/><stop offset="1" stop-color="#a9c79a"/></linearGradient>
      <rect width="${w}" height="${h}" fill="url(#sky)"/>
      ${[0, 1, 2, 3, 4, 5, 6]
        .map((i) => `<circle cx="${w * ((i * 0.17 + r(i + 2) * 0.1) % 1.05)}" cy="${h * (0.12 + r(i + 9) * 0.45)}" r="${w * (0.08 + r(i + 4) * 0.1)}" fill="${i % 2 ? '#7fa06f' : '#6a8d5d'}" opacity="0.75"/>`)
        .join('')}
      ${[0, 1, 2, 3, 4]
        .map((i) => `<circle cx="${w * r(i + 20)}" cy="${h * (0.1 + r(i + 25) * 0.5)}" r="${w * 0.03}" fill="#fffbe6" opacity="0.35"/>`)
        .join('')}
      <rect y="${h * 0.78}" width="${w}" height="${h * 0.22}" fill="#5e7f52"/>`,
  },
  {
    name: 'loft window',
    light: '#fff6e5',
    draw: (w, h) => `
      <rect width="${w}" height="${h}" fill="#e8ded1"/>
      <rect x="${w * 0.08}" y="${h * 0.08}" width="${w * 0.42}" height="${h * 0.6}" fill="#fff6e5"/>
      <rect x="${w * 0.08}" y="${h * 0.08}" width="${w * 0.42}" height="${h * 0.6}" fill="none" stroke="#5c5047" stroke-width="${w * 0.012}"/>
      <path d="M ${w * 0.29} ${h * 0.08} V ${h * 0.68} M ${w * 0.08} ${h * 0.38} H ${w * 0.5}" stroke="#5c5047" stroke-width="${w * 0.008}"/>
      <path d="M ${w * 0.5} ${h * 0.08} L ${w} ${h * 0.5} V ${h} H ${w * 0.3}Z" fill="#fff4dc" opacity="0.35"/>
      <rect x="${w * 0.8}" y="${h * 0.6}" width="${w * 0.12}" height="${h * 0.12}" rx="${w * 0.01}" fill="#b2704f"/>
      <ellipse cx="${w * 0.86}" cy="${h * 0.54}" rx="${w * 0.1}" ry="${h * 0.09}" fill="#6f8f5f"/>
      <rect y="${h * 0.84}" width="${w}" height="${h * 0.16}" fill="#c9a882"/>`,
  },
  {
    name: 'dusk city',
    light: '#ffc69a',
    draw: (w, h, r) => `
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d3654"/><stop offset="0.7" stop-color="#b9707a"/><stop offset="1" stop-color="#e7a27d"/></linearGradient>
      <rect width="${w}" height="${h}" fill="url(#sky)"/>
      ${[0, 1, 2, 3, 4, 5, 6, 7]
        .map((i) => {
          const bw = w * 0.13;
          const bh = h * (0.18 + r(i + 30) * 0.3);
          return `<rect x="${i * bw}" y="${h * 0.82 - bh}" width="${bw * 0.92}" height="${bh + h * 0.2}" fill="#232a3f"/>` +
            `<rect x="${i * bw + bw * 0.2}" y="${h * 0.82 - bh + h * 0.04}" width="${bw * 0.15}" height="${h * 0.02}" fill="#ffd08a" opacity="0.8"/>` +
            `<rect x="${i * bw + bw * 0.55}" y="${h * 0.82 - bh + h * 0.1}" width="${bw * 0.15}" height="${h * 0.02}" fill="#ffd08a" opacity="0.6"/>`;
        })
        .join('')}`,
  },
  {
    name: 'yoga studio',
    light: '#fffaf0',
    draw: (w, h) => `
      <rect width="${w}" height="${h}" fill="#eee5da"/>
      <rect x="${w * 0.62}" y="${h * 0.1}" width="${w * 0.3}" height="${h * 0.5}" rx="${w * 0.15}" fill="#fbf6ee"/>
      <rect y="${h * 0.76}" width="${w}" height="${h * 0.24}" fill="#c59f7a"/>
      ${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="0" y="${h * (0.79 + i * 0.04)}" width="${w}" height="${h * 0.003}" fill="#a98462"/>`).join('')}
      <ellipse cx="${w * 0.12}" cy="${h * 0.62}" rx="${w * 0.08}" ry="${h * 0.12}" fill="#7f9c6c"/>
      <rect x="${w * 0.08}" y="${h * 0.68}" width="${w * 0.08}" height="${h * 0.08}" fill="#d9cbb8"/>`,
  },
];

/** Head-and-shoulders (or waist-up) figure centred at cx, sized by s (head width), turned by `turn` (-1..1). */
function figure(cx: number, top: number, s: number, turn: number, shirt: string, smile: boolean, bottom: number) {
  const P = PERSON;
  const hw = s / 2; // head half-width
  const hh = s * 0.62; // head half-height
  const cy = top + hh;
  const fx = cx + turn * hw * 0.35; // face features shift with the turn
  const shoulderY = cy + hh * 1.45;
  const sw = s * 1.6; // shoulder half-width
  const eye = (dx: number) => `<ellipse cx="${fx + dx}" cy="${cy - hh * 0.05}" rx="${s * 0.045}" ry="${s * 0.035}" fill="#2b211c"/>`;
  const brow = (dx: number) => `<path d="M ${fx + dx - s * 0.08} ${cy - hh * 0.22} Q ${fx + dx} ${cy - hh * 0.28} ${fx + dx + s * 0.08} ${cy - hh * 0.22}" stroke="${P.hair}" stroke-width="${s * 0.03}" fill="none" stroke-linecap="round"/>`;
  return `
    <path d="M ${cx - sw} ${bottom} V ${shoulderY + s * 0.55} Q ${cx - sw} ${shoulderY} ${cx - sw * 0.55} ${shoulderY - s * 0.05}
      L ${cx + sw * 0.55} ${shoulderY - s * 0.05} Q ${cx + sw} ${shoulderY} ${cx + sw} ${shoulderY + s * 0.55} V ${bottom} Z" fill="${shirt}"/>
    <path d="M ${cx - sw} ${bottom} V ${shoulderY + s * 0.55} Q ${cx - sw} ${shoulderY} ${cx - sw * 0.55} ${shoulderY - s * 0.05} L ${cx - sw * 0.2} ${shoulderY} Q ${cx - sw * 0.6} ${shoulderY + s * 0.4} ${cx - sw * 0.7} ${bottom} Z" fill="#000" opacity="0.08"/>
    <rect x="${cx - s * 0.2}" y="${cy + hh * 0.6}" width="${s * 0.4}" height="${hh * 0.95}" fill="${P.skinShade}"/>
    <path d="M ${cx - s * 0.32} ${shoulderY - s * 0.04} Q ${cx} ${shoulderY + s * 0.3} ${cx + s * 0.32} ${shoulderY - s * 0.04}" fill="${P.skinShade}"/>
    <ellipse cx="${cx - hw * (1 - turn * 0.2)}" cy="${cy + hh * 0.02}" rx="${s * 0.08}" ry="${s * 0.13}" fill="${P.skinShade}"/>
    <ellipse cx="${cx + hw * (1 + turn * 0.2)}" cy="${cy + hh * 0.02}" rx="${s * 0.08}" ry="${s * 0.13}" fill="${P.skinShade}"/>
    <ellipse cx="${cx}" cy="${cy}" rx="${hw}" ry="${hh}" fill="${P.skin}"/>
    <ellipse cx="${cx - turn * hw * 0.5}" cy="${cy}" rx="${hw * 0.9}" ry="${hh * 0.95}" fill="url(#facelight)"/>
    <path d="M ${cx - hw * 0.95} ${cy + hh * 0.1} Q ${cx - hw * 0.9} ${cy + hh * 1.08} ${cx} ${cy + hh * 1.08} Q ${cx + hw * 0.9} ${cy + hh * 1.08} ${cx + hw * 0.95} ${cy + hh * 0.1}
      Q ${cx + hw * 0.7} ${cy + hh * 0.75} ${fx} ${cy + hh * 0.62} Q ${cx - hw * 0.7} ${cy + hh * 0.75} ${cx - hw * 0.95} ${cy + hh * 0.1} Z" fill="${P.beard}" opacity="0.92"/>
    <path d="M ${cx - hw * 1.04} ${cy - hh * 0.05} Q ${cx - hw * 1.1} ${cy - hh * 1.2} ${cx} ${cy - hh * 1.12} Q ${cx + hw * 1.1} ${cy - hh * 1.2} ${cx + hw * 1.04} ${cy - hh * 0.05}
      Q ${cx + hw * 0.95} ${cy - hh * 0.55} ${cx + hw * 0.4} ${cy - hh * 0.62} Q ${cx} ${cy - hh * 0.5} ${cx - hw * 0.5} ${cy - hh * 0.6} Q ${cx - hw * 0.95} ${cy - hh * 0.55} ${cx - hw * 1.04} ${cy - hh * 0.05} Z" fill="${P.hair}"/>
    <path d="M ${cx - hw * 1.03} ${cy - hh * 0.05} Q ${cx - hw * 1.06} ${cy - hh * 0.45} ${cx - hw * 0.92} ${cy - hh * 0.55}" stroke="${P.grey}" stroke-width="${s * 0.05}" fill="none" opacity="0.7"/>
    <path d="M ${cx + hw * 1.03} ${cy - hh * 0.05} Q ${cx + hw * 1.06} ${cy - hh * 0.45} ${cx + hw * 0.92} ${cy - hh * 0.55}" stroke="${P.grey}" stroke-width="${s * 0.05}" fill="none" opacity="0.7"/>
    ${brow(-s * 0.2)}${brow(s * 0.2)}${eye(-s * 0.2)}${eye(s * 0.2)}
    <path d="M ${fx + s * 0.02} ${cy + hh * 0.05} Q ${fx + s * 0.07} ${cy + hh * 0.3} ${fx - s * 0.03} ${cy + hh * 0.33}" stroke="${P.skinShade}" stroke-width="${s * 0.03}" fill="none" stroke-linecap="round"/>
    <path d="M ${fx - s * 0.13} ${cy + hh * 0.5} Q ${fx} ${cy + hh * (smile ? 0.64 : 0.54)} ${fx + s * 0.13} ${cy + hh * 0.5}" stroke="${smile ? '#f4ece6' : '#7a4f3e'}" stroke-width="${s * (smile ? 0.05 : 0.03)}" fill="none" stroke-linecap="round"/>`;
}

export type ArtOptions = {
  /** Wider framing (waist-up) instead of head-and-shoulders. */
  wide?: boolean;
  /** A colour cast over the whole image (per engine), as [r, g, b]. */
  tint?: [number, number, number];
  /** Small text in the corner, e.g. "Placeholder 3". */
  label?: string;
};

/** An SVG illustration of the made-up person in one of several scenes, chosen by `seed`. */
export function portraitSvg(w: number, h: number, seed: Uint8Array, o: ArtOptions = {}) {
  const r: Rand = (i) => seed[i % seed.length] / 255;
  const scene = SCENES[seed[0] % SCENES.length];
  const shirt = SHIRTS[seed[1] % SHIRTS.length];
  const turn = (r(2) - 0.5) * 1.2;
  const smile = seed[3] % 3 !== 0;
  const wide = o.wide ?? seed[4] % 4 === 0;
  const base = Math.min(w, h * 0.8);
  const s = base * (wide ? 0.16 : 0.27);
  const cx = w * (0.5 + (r(5) - 0.5) * (w > h ? 0.3 : 0.12));
  const top = h * (wide ? 0.3 : 0.22);
  const tint = o.tint ? `<rect width="${w}" height="${h}" fill="rgb(${o.tint.join(',')})" opacity="0.08"/>` : '';
  const label = o.label
    ? `<text x="${w * 0.04}" y="${h * 0.055}" font-family="sans-serif" font-size="${Math.round(Math.min(w, h) * 0.032)}" fill="#ffffff" opacity="0.7" stroke="#000" stroke-opacity="0.15" stroke-width="1">${o.label}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <defs>
      <radialGradient id="facelight" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="${scene.light}" stop-opacity="0.35"/><stop offset="1" stop-color="${scene.light}" stop-opacity="0"/></radialGradient>
      <radialGradient id="vig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.28"/></radialGradient>
    </defs>
    ${scene.draw(w, h, r)}
    ${figure(cx, top, s, turn, shirt, smile, h + 10)}
    <rect width="${w}" height="${h}" fill="url(#vig)"/>
    ${tint}${label}
  </svg>`;
}
