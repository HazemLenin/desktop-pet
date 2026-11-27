// Turns an AI-upscaled "pixel art" image into true 1:1 pixel art with transparent background.
// Usage: node tools/pixelate.js raw/pet1.png assets/pet1.png
const sharp = require('sharp');

async function main(src, dst) {
  const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const px = (x, y) => { const i = (y * W + x) * 3; return [data[i], data[i + 1], data[i + 2]]; };
  const diff = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

  // Edge profiles: art-pixel borders show up as periodic spikes.
  const colP = new Float64Array(W), rowP = new Float64Array(H);
  for (let y = 1; y < H; y++) for (let x = 1; x < W; x++) {
    const c = px(x, y);
    colP[x] += diff(c, px(x - 1, y));
    rowP[y] += diff(c, px(x, y - 1));
  }

  // Find the pitch (cell size, may be fractional) shared by both axes, then the phase per axis.
  const fit = (prof, p) => {
    let best = { score: -1, phase: 0 };
    for (let ph = 0; ph < p; ph += 0.25) {
      let s = 0, n = 0;
      for (let k = ph; k < prof.length; k += p) { s += prof[Math.round(k)] || 0; n++; }
      if (s / n > best.score) best = { score: s / n, phase: ph };
    }
    return best;
  };
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  const mc = mean(colP), mr = mean(rowP);
  let pitch = 0, bestScore = -1;
  for (let p = 6; p <= 24; p += 0.02) {
    const s = fit(colP, p).score / mc + fit(rowP, p).score / mr;
    if (s > bestScore) { bestScore = s; pitch = p; }
  }
  const phX = fit(colP, pitch).phase, phY = fit(rowP, pitch).phase;

  // Sample the centre of each cell (median per channel) to dodge JPEG/antialias edges.
  const cols = Math.floor((W - phX) / pitch), rows = Math.floor((H - phY) / pitch);
  const bg = px(4, 4);
  const out = Buffer.alloc(cols * rows * 4);
  const m = Math.max(1, Math.floor(pitch * 0.25));
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    const x0 = Math.round(phX + cx * pitch), y0 = Math.round(phY + cy * pitch), x1 = Math.round(phX + (cx + 1) * pitch), y1 = Math.round(phY + (cy + 1) * pitch);
    const ch = [[], [], []];
    for (let y = y0 + m; y < y1 - m; y++) for (let x = x0 + m; x < x1 - m; x++) { const c = px(x, y); ch[0].push(c[0]); ch[1].push(c[1]); ch[2].push(c[2]); }
    const c = ch.map(a => a.sort((p, q) => p - q)[a.length >> 1]);
    const o = (cy * cols + cx) * 4;
    // Chroma key: background blue, or anything strongly blue-dominant (keeps denim/greys which are low-saturation).
    const isBg = diff(c, bg) < 120 || (c[2] > 150 && c[2] - Math.max(c[0], c[1]) > 110);
    out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; out[o + 3] = isBg ? 0 : 255;
  }

  restyleShadow(out, cols, rows);

  await sharp(out, { raw: { width: cols, height: rows, channels: 4 } })
    .trim({ threshold: 0 })
    .png({ palette: true, colors: 48, dither: 0 })
    .toFile(dst);
  const meta = await sharp(dst).metadata();
  console.log(`${src}: pitch=${pitch.toFixed(2)} grid=${cols}x${rows} -> ${dst} ${meta.width}x${meta.height}`);
}

// The ground shadow is a flat grey blob touching the lowest opaque row. Flood-fill it, then
// repaint it one uniform fill with a dark 1px rim so it reads on light and dark backgrounds.
const SHADOW_FILL = [85, 85, 90], SHADOW_RIM = [20, 20, 24];
function restyleShadow(buf, w, h) {
  const at = (x, y) => (y * w + x) * 4;
  let bottom = h - 1;
  while (bottom > 0 && ![...Array(w).keys()].some(x => buf[at(x, bottom) + 3])) bottom--;
  const grey = i => Math.max(buf[i], buf[i + 1], buf[i + 2]) - Math.min(buf[i], buf[i + 1], buf[i + 2]) < 14;
  const seeds = [...Array(w).keys()].filter(x => buf[at(x, bottom) + 3] && grey(at(x, bottom)));
  if (!seeds.length) return;
  const ref = buf[at(seeds[0], bottom)];
  const inShadow = new Uint8Array(w * h), stack = seeds.map(x => [x, bottom]);
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= w || y >= h || inShadow[y * w + x]) continue;
    const i = at(x, y);
    if (!buf[i + 3] || !grey(i) || Math.abs(buf[i] - ref) > 12) continue;
    inShadow[y * w + x] = 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  const opaqueOut = (x, y) => x < 0 || y < 0 || x >= w || y >= h || !buf[at(x, y) + 3];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inShadow[y * w + x]) {
    const edge = opaqueOut(x + 1, y) || opaqueOut(x - 1, y) || opaqueOut(x, y + 1) || opaqueOut(x, y - 1);
    buf.set(edge ? SHADOW_RIM : SHADOW_FILL, at(x, y));
  }
}

main(process.argv[2], process.argv[3]).catch(e => { console.error(e); process.exit(1); });
