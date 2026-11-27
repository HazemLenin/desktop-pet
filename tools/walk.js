// Builds walk-cycle sprite sheets from the standing sprites by moving pixel regions (no redrawing).
// Usage: node tools/walk.js            -> writes assets/characters/<id>-sheet.png
//        node tools/walk.js --debug    -> also writes zoomed check images to tools/debug/
// Sheet layout: one row of 170x170 frames: [idle, run0, run1, run2, run3].
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const ART = 85, SCALE = 3, OFF_Y = 1;               // source sprites: art pixel (x,y) sits at (3x, 3y+1)
const OUT = 2, FRAME = ART * OUT;                   // sheets: screen px per art px (keep in step with index.html)
const SHADOW_TOP = 76;                             // shadow ellipse rows start here

// Per-character regions, in art pixels. Found by eye from a zoomed grid of each sprite.
// hip: first row of the legs. split: first column of the back (screen-right) leg.
// keep: boxes [x0,y0,x1,y1] where dark pixels are legs/shoes, not shadow.
// hand: box of the hand part that hangs below the hip; it moves with the body, not the legs.
// arms: lower arm + hand boxes that swing on run frames (front = screen-left arm).
const CHARS = {
  jailan: { hip: 63, split: 41, hand: [46, 63, 53, 67], arms: { front: [27, 54, 33, 63], back: [46, 55, 53, 67] }, keep: [[30, 63, 39, 79], [41, 63, 52, 77], [41, 78, 48, 83], [49, 78, 50, 80]] },
  alaa:   { hip: 63, split: 42, hand: [47, 63, 54, 68], arms: { front: [27, 55, 33, 65], back: [47, 56, 54, 68] }, keep: [[30, 63, 41, 79], [42, 63, 53, 77], [42, 78, 51, 83]] },
};

// --- PNG io (8-bit palette or RGBA in, RGBA out) ---
function decode(file) {
  const b = fs.readFileSync(file);
  let p = 8, w, h, bd, ct, plte, trns; const idat = [];
  while (p < b.length) {
    const l = b.readUInt32BE(p), t = b.toString('ascii', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + l);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bd = d[8]; ct = d[9]; if (d[12]) throw new Error('interlaced PNG'); }
    if (t === 'PLTE') plte = d;
    if (t === 'tRNS') trns = d;
    if (t === 'IDAT') idat.push(d);
    p += 12 + l;
  }
  if (bd !== 8 || (ct !== 3 && ct !== 6)) throw new Error(`unsupported PNG (bit depth ${bd}, color type ${ct})`);
  const bpp = ct === 6 ? 4 : 1, st = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), out = Buffer.alloc(w * h * 4);
  let prev = Buffer.alloc(st);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (st + 1)], line = Buffer.from(raw.subarray(y * (st + 1) + 1, (y + 1) * (st + 1)));
    for (let i = 0; i < st; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, u = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (ft === 1) v += a; else if (ft === 2) v += u; else if (ft === 3) v += (a + u) >> 1;
      else if (ft === 4) { const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      line[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (ct === 6) line.copy(out, o, x * 4, x * 4 + 4);
      else { const k = line[x]; plte.copy(out, o, k * 3, k * 3 + 3); out[o + 3] = trns && k < trns.length ? trns[k] : 255; }
    }
    prev = line;
  }
  return { w, h, px: out };
}

const crcT = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = ~0; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (~c) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function encode(file, w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

// --- art grid helpers: a grid is an ART x ART array of [r,g,b,a] or null ---
function toGrid({ w, px }) {
  const g = [];
  for (let y = 0; y < ART; y++) for (let x = 0; x < ART; x++) {
    const i = ((y * SCALE + OFF_Y) * w + x * SCALE) * 4;
    g.push(px[i + 3] < 128 ? null : [px[i], px[i + 1], px[i + 2], 255]);
  }
  return g;
}
const emptyGrid = () => new Array(ART * ART).fill(null);
const inBox = (x, y, boxes) => boxes.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);

// Split the sprite into a shadow layer and a character layer.
function separate(grid, cfg) {
  const shadow = emptyGrid(), body = emptyGrid();
  grid.forEach((c, i) => {
    if (!c) return;
    const x = i % ART, y = i / ART | 0, lum = (c[0] + c[1] + c[2]) / 3, sat = Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3));
    const grey = sat <= 25 && y >= SHADOW_TOP;
    const isShadow = grey && ((lum >= 70 && lum < 110) || (lum < 70 && !inBox(x, y, cfg.keep)));
    (isShadow ? shadow : body)[i] = c;
  });
  // Fill each shadow row between its outer edges so lifted feet reveal shadow, not a hole.
  const fills = shadow.filter(c => c && (c[0] + c[1] + c[2]) / 3 >= 70);
  const fill = fills[fills.length >> 1] || [80, 80, 80, 255];
  for (let y = SHADOW_TOP; y < ART; y++) {
    const xs = []; for (let x = 0; x < ART; x++) if (shadow[y * ART + x]) xs.push(x);
    if (xs.length) for (let x = xs[0] + 1; x < xs[xs.length - 1]; x++) shadow[y * ART + x] ||= fill;
  }
  return { shadow, body };
}

// Draw `src` pixels passing `pick` into `dst`, shifted by dx(y), dy.
function blit(dst, src, pick, dx, dy) {
  src.forEach((c, i) => {
    if (!c) return;
    const x = i % ART, y = i / ART | 0;
    if (!pick(x, y)) return;
    const nx = x + dx(y), ny = y + dy;
    if (nx >= 0 && nx < ART && ny >= 0 && ny < ART) dst[ny * ART + nx] = c;
  });
}

// One frame. stride: +1 front leg forward (left), -1 back leg forward. bob: body raise.
// lift: 'front'|'back'|null, raised by `knee` px. lean: px the upper body shifts forward (left).
function frame({ shadow, body }, cfg, { stride = 0, bob = 0, lift = null, reach = 0, knee = 0, lean = 0, air = 0, swing = 0 }) {
  const { hip, split } = cfg, foot = ART - 1;
  const shear = y => Math.round(reach * (y - hip) / (foot - hip)); // 0 at the hip, `reach` at the feet
  const out = emptyGrid(); // no shadow: characters only
  const hand = (x, y) => inBox(x, y, [cfg.hand]);
  const front = (x, y) => y >= hip && x < split && !hand(x, y), back = (x, y) => y >= hip && x >= split && !hand(x, y);
  // Back leg first so the front leg overlaps it. Jeans row hip+1 is copied up to fill the gap a raised body leaves.
  for (const [pick, sx, dy] of [[back, stride, (lift === 'back' ? -knee : 0) - air], [front, -stride, (lift === 'front' ? -knee : 0) - air]]) {
    for (let b = 1; b <= bob + 1; b++) blit(out, body, (x, y) => y === hip + 1 && pick(x, y), y => sx * shear(y), dy - b - 1);
    blit(out, body, pick, y => sx * shear(y), dy);
  }
  // A raised hand uncovers jeans that were never drawn: patch from the jeans pixel to the left.
  // shortcut: fills only holes inside the hand box; widen if a new sprite shows holes elsewhere.
  const [hx0, hy0, hx1, hy1] = cfg.hand;
  for (let y = hy1; y >= hy0; y--) for (let x = hx0; x <= hx1; x++) {
    const i = y * ART + x;
    if (!out[i] && out[i - 1] && out[i + ART]) out[i] = out[i - 1];
  }
  // Upper body without the arms, then patch where the arms were, then the swung arms on top.
  const { front: fa, back: ba } = cfg.arms, dy = -bob - air;
  const arm = (x, y) => inBox(x, y, [fa, ba]);
  blit(out, body, (x, y) => (y < hip || hand(x, y)) && !arm(x, y), () => -lean, dy);
  for (const [[x0, y0, x1, y1], dir] of [[fa, 1], [ba, -1]]) for (let y = y0; y <= y1; y++) {
    // Copy the nearest torso pixel inward (front arm: from the right, back arm: from the left); skip if the arm stuck out past the body.
    const edge = body[y * ART + (dir > 0 ? x1 + 1 : x0 - 1)];
    if (edge) for (let x = x0; x <= x1; x++) if (body[y * ART + x]) {
      const ny = y + dy, nx = x - lean;
      if (ny >= 0 && !out[ny * ART + nx]) out[ny * ART + nx] = edge;
    }
  }
  blit(out, body, (x, y) => inBox(x, y, [ba]), () => -lean - swing, dy);
  blit(out, body, (x, y) => inBox(x, y, [fa]), () => -lean + swing, dy);
  return out;
}

function render(frames) {
  const W = FRAME * frames.length, px = Buffer.alloc(W * FRAME * 4);
  frames.forEach((g, f) => g.forEach((c, i) => {
    if (!c) return;
    const x = i % ART, y = i / ART | 0;
    for (let dy = 0; dy < OUT; dy++) for (let dx = 0; dx < OUT; dx++) {
      const sy = y * OUT + dy;
      Buffer.from(c).copy(px, (sy * W + f * FRAME + x * OUT + dx) * 4);
    }
  }));
  return { w: W, h: FRAME, px };
}

// Run cycle: long stride, high knees, big bounce, leaning forward.
const RUN = { reach: 5, knee: 2, lean: 2 }, ARM = 2; // arms swing opposite to the legs
const WALK = [
  { ...RUN, stride: 1, swing: ARM },                 // contact: front leg reaches forward
  { ...RUN, air: 1, bob: 1, lift: 'back' }, // flight: both feet off the ground, back knee up
  { ...RUN, stride: -1, swing: -ARM },                 // contact: back leg reaches forward
  { ...RUN, air: 1, bob: 1, lift: 'front' }, // flight: both feet off the ground, front knee up
];

const debug = process.argv.includes('--debug');
const dir = path.join(__dirname, '..', 'assets', 'characters');
for (const [id, cfg] of Object.entries(CHARS)) {
  const grid = toGrid(decode(path.join(dir, `${id}.png`)));
  const layers = separate(grid, cfg);
  const frames = [frame(layers, cfg, {}), ...WALK.map(o => frame(layers, cfg, o))];
  const sheet = render(frames);
  encode(path.join(dir, `${id}-sheet.png`), sheet.w, sheet.h, sheet.px);
  if (debug) {
    fs.mkdirSync(path.join(__dirname, 'debug'), { recursive: true });
    const z = 4, crop = [20, 16, 64, 85], cw = crop[2] - crop[0], ch = crop[3] - crop[1];
    const views = [layers.body, layers.shadow, ...frames];
    const W = cw * z * views.length, H = ch * z, px = Buffer.alloc(W * H * 4);
    views.forEach((g, v) => { for (let y = 0; y < H; y++) for (let x = 0; x < cw * z; x++) {
      const c = g[(crop[1] + (y / z | 0)) * ART + crop[0] + (x / z | 0)] || [255, 0, 255, 255];
      Buffer.from(c).copy(px, (y * W + v * cw * z + x) * 4);
    } });
    encode(path.join(__dirname, 'debug', `${id}.png`), W, H, px);
  }
  console.log(`${id}: ${frames.length} frames -> ${id}-sheet.png`);
}
