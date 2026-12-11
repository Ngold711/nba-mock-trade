// MountRushmoreCanvas: carves four player busts into a procedural granite cliff and adds a frosted-glass plaque.
//
// Pipeline (all on a 2D canvas, no WebGL, so it runs on any phone):
//   1. Rock: a height field of layered value noise (slope + ridged fissures + vertical joints) under a skyline.
//   2. Busts: each headshot is cropped to head & shoulders, its torso feathered out, and turned into relief height
//      (blurred silhouette for the mass of the head + grayscale detail for the features). The bust heights are
//      rotated/placed at staggered heights and merged into the rock (the rock is planed down where a face is carved).
//   3. Light: normals from the combined height field, lit from the top-left, with cavity occlusion, short cast
//      shadows and granite albedo (grain, mineral flecks, rain streaks), so faces and cliff share one surface.
//   4. Sky, pine treeline, then the plaque (blurred copy of the scene + dark glass + team logo, names, years).

export const W = 1600, H = 1200;
const PLAQUE_Y = 905;

/* ---------- noise ---------- */
function hash(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, s, oct) { let t = 0, amp = 0.5, f = 1; for (let i = 0; i < oct; i++) { t += amp * vnoise(x * f, y * f, s + i * 17); f *= 2.03; amp *= 0.5; } return t; }
function ridged(x, y, s, oct) { let t = 0, amp = 0.5, f = 1; for (let i = 0; i < oct; i++) { const n = 1 - Math.abs(vnoise(x * f, y * f, s + i * 31) * 2 - 1); t += amp * n * n; f *= 2.1; amp *= 0.5; } return t; }

/** Separable box blur of a Float32 field (radius r), n passes ≈ Gaussian. */
function blur(src, w, h, r, passes = 2) {
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  const norm = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {                 // horizontal a -> b
      const o = y * w; let acc = 0;
      for (let x = -r; x <= r; x++) acc += a[o + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) { b[o + x] = acc * norm; acc += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; }
    }
    for (let x = 0; x < w; x++) {                 // vertical b -> a
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) { a[y * w + x] = acc * norm; acc += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x]; }
    }
  }
  return a;
}
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const tick = () => new Promise((r) => setTimeout(r, 0));

/* ---------- images ---------- */
function loadImg(src, ms = 6000) {
  return new Promise((res) => {
    if (!src) return res(null);
    const img = new Image(); img.crossOrigin = "anonymous"; img.decoding = "async";
    const t = setTimeout(() => { img.src = ""; res(null); }, ms);
    img.onload = () => { clearTimeout(t); res(img.naturalWidth > 20 ? img : null); };
    img.onerror = () => { clearTimeout(t); res(null); };
    img.src = src;
  });
}
/** Wikipedia lead photo for a player (server lookup, cached there and here). Retries while the lookup is busy. */
const wikiCache = new Map();
export async function wikiPhotoUrl(id, { tries = 3 } = {}) {
  if (wikiCache.has(id)) return wikiCache.get(id);
  try { const c = sessionStorage.getItem(`rush:wp:${id}`); if (c != null) { wikiCache.set(id, c || null); return c || null; } } catch {}
  for (let k = 0; k < tries; k++) {
    const r = await fetch(`/api/rushmore/photo/${encodeURIComponent(id)}`).catch(() => null);
    if (r?.ok) {
      const src = (await r.json())?.data?.src || null;
      if (src) { wikiCache.set(id, src); try { sessionStorage.setItem(`rush:wp:${id}`, src); } catch {} }   // misses are not cached: "Try again" looks again
      return src;
    }
    if (r && r.status !== 503) break;
    await new Promise((ok) => setTimeout(ok, 1500 * (k + 1)));
  }
  return null;
}
/** Headshot: NBA.com (direct, then via our proxy), ESPN, then the player's Wikipedia photo (direct, then proxied). */
export async function loadHeadshot(p) {
  const nba = p.nba ? `https://cdn.nba.com/headshots/nba/latest/1040x760/${p.nba}.png` : null;
  const espn = p.espn ? `https://a.espncdn.com/i/headshots/nba/players/full/${p.espn}.png` : null;
  for (const src of [nba, espn, nba && `/api/proxy-image?url=${encodeURIComponent(nba)}`]) {
    if (!src) continue;
    const img = await loadImg(src);
    if (img) return img;
  }
  const wiki = p.id && (await wikiPhotoUrl(p.id, { tries: 6 }));
  for (const src of [wiki, wiki && `/api/proxy-image?url=${encodeURIComponent(wiki)}`]) {
    if (!src) continue;
    const img = await loadImg(src, 8000);
    if (img) { img.photo = true; return img; }       // an ordinary photo (with background), not a cut-out
  }
  return null;
}

/* ---------- face landmarks ---------- */
// face-api (MIT, vendored in public/vendor/face-api): tiny face detector + 68-point tiny landmark net (~270 KB of
// weights), loaded once per visit. Landmarks drive the sculpting: every head gets the same carved anatomy
// (brow ridge, eye sockets with a granite pupil peg, nose, cheekbones, lips, chin), placed on that player's face.
let faceApiP = null;
const faceApi = () => (faceApiP ||= import("/public/vendor/face-api/face-api.esm.js").then(async (fa) => {
  await Promise.all([fa.nets.tinyFaceDetector.loadFromUri("/public/vendor/face-api"), fa.nets.faceLandmark68TinyNet.loadFromUri("/public/vendor/face-api")]);
  return fa;
}));
export const warmFaceModel = () => faceApi().catch(() => null);
/** 68 landmarks [[x,y]…] in image pixels, or null. Cut-outs are flattened onto mid-gray first. */
async function landmarks(img) {
  const k = Math.min(1, 640 / img.naturalWidth), c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  const g = c.getContext("2d"); g.fillStyle = "#808080"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  try {
    const fa = await faceApi();
    for (const inputSize of [416, 320, 512]) {
      const r = await fa.detectSingleFace(c, new fa.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.25 })).withFaceLandmarks(true);
      if (r?.landmarks?.positions?.length === 68) return r.landmarks.positions.map((p) => [p.x / k, p.y / k]);
    }
  } catch (e) { console.warn("[rushmore] face model unavailable", e); }
  return null;
}
/** Without landmarks: estimate the eyes from the cut-out's alpha (head = top 42% of the figure), or the photo's centre. */
function guessEyes(img) {
  const sw = 160, sh = Math.round((160 * img.naturalHeight) / img.naturalWidth), s = document.createElement("canvas"); s.width = sw; s.height = sh;
  const g = s.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, sw, sh);
  const d = g.getImageData(0, 0, sw, sh).data, k = img.naturalWidth / sw;
  let top = sh, bottom = 0, cx = 0, n = 0;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (d[(y * sw + x) * 4 + 3] > 40) { if (y < top) top = y; bottom = y; }
  if (img.photo || top >= bottom) return { l: [img.naturalWidth * 0.43, img.naturalHeight * 0.33], r: [img.naturalWidth * 0.57, img.naturalHeight * 0.33] };
  for (let y = top; y < top + (bottom - top) * 0.42; y++) for (let x = 0; x < sw; x++) { const a = d[(y * sw + x) * 4 + 3]; if (a > 40) { cx += x * a; n += a; } }
  cx = n ? cx / n : sw / 2;
  const hh = (bottom - top) * 0.42, ey = top + hh * 0.5, e = hh * 0.3;
  return { l: [(cx - e / 2) * k, ey * k], r: [(cx + e / 2) * k, ey * k] };
}
const avg = (pts, a, b) => { let x = 0, y = 0; for (let i = a; i <= b; i++) { x += pts[i][0]; y += pts[i][1]; } return [x / (b - a + 1), y / (b - a + 1)]; };
/** Template landmarks (eye midpoint at 0,0, eye distance 1) for faces the model can't read. */
function templateFace() {
  const P = [];
  for (let i = 0; i <= 16; i++) { const a = Math.PI * (0.98 - (0.96 * i) / 16); P.push([Math.cos(a) * 1.02, 0.05 + Math.sin(a) * 1.95 * (i > 2 && i < 14 ? 1 : 0.6)]); }
  for (let i = 0; i < 5; i++) P.push([-0.95 + i * 0.18, -0.38 - Math.sin((i / 4) * Math.PI) * 0.1]);
  for (let i = 0; i < 5; i++) P.push([0.23 + i * 0.18, -0.38 - Math.sin((i / 4) * Math.PI) * 0.1]);
  for (let i = 0; i < 4; i++) P.push([0, 0.05 + i * 0.22]);
  for (let i = 0; i < 5; i++) P.push([-0.3 + i * 0.15, 0.85 + (i === 2 ? 0.04 : 0)]);
  for (const s of [-1, 1]) { const c = s * 0.5; P.push([c - 0.2, 0], [c - 0.1, -0.07], [c + 0.1, -0.07], [c + 0.2, 0], [c + 0.1, 0.06], [c - 0.1, 0.06]); }
  const m = [[-0.45, 1.3], [-0.28, 1.2], [-0.1, 1.16], [0, 1.18], [0.1, 1.16], [0.28, 1.2], [0.45, 1.3], [0.28, 1.42], [0.1, 1.47], [0, 1.48], [-0.1, 1.47], [-0.28, 1.42]];
  P.push(...m, [-0.38, 1.3], [-0.1, 1.28], [0, 1.29], [0.1, 1.28], [0.38, 1.3], [0.1, 1.31], [0, 1.31], [-0.1, 1.31]);
  return P;
}

/* ---------- 3D bust sculpting ---------- */
const BW = 360, BH = 440, E = 86, EYE_Y = 178;            // bust canvas; every face is scaled to the same eye distance E
/** Two-pass chamfer distance (px) to the outside of mask > 0.5. */
function distance(mask, w, h) {
  const INF = 1e6, d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] > 0.5 ? INF : 0;
  const A = 1, B = 1.4142;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + A); else v = Math.min(v, A);
    if (y > 0) { v = Math.min(v, d[i - w] + A); if (x > 0) v = Math.min(v, d[i - w - 1] + B); if (x < w - 1) v = Math.min(v, d[i - w + 1] + B); } else v = Math.min(v, A);
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!d[i]) continue;
    let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + A); else v = Math.min(v, A);
    if (y < h - 1) { v = Math.min(v, d[i + w] + A); if (x < w - 1) v = Math.min(v, d[i + w + 1] + B); if (x > 0) v = Math.min(v, d[i + w - 1] + B); } else v = Math.min(v, A);
    d[i] = v;
  }
  return d;
}
/** Add amp·exp(-dist²/2r²) around a point or along a segment (r and amp may taper from a to b). */
function stroke(h, a, b, r0, r1, amp0, amp1, sx = 1, sy = 1) {
  const R = Math.max(r0, r1) * 3, x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - R * sx)), x1 = Math.min(BW - 1, Math.ceil(Math.max(a[0], b[0]) + R * sx));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - R * sy)), y1 = Math.min(BH - 1, Math.ceil(Math.max(a[1], b[1]) + R * sy));
  const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy || 1e-6;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const t = Math.min(1, Math.max(0, ((x - a[0]) * vx + (y - a[1]) * vy) / L2));
    const dx = (x - (a[0] + vx * t)) / sx, dy = (y - (a[1] + vy * t)) / sy, r = r0 + (r1 - r0) * t;
    h[y * BW + x] += (amp0 + (amp1 - amp0) * t) * Math.exp(-(dx * dx + dy * dy) / (2 * r * r));
  }
}
const blob = (h, p, r, amp, sx = 1, sy = 1) => stroke(h, p, p, r, r, amp, amp, sx, sy);
const polyline = (h, pts, r, amp) => { for (let i = 0; i < pts.length - 1; i++) stroke(h, pts[i], pts[i + 1], r, r, amp, amp); };
function fillPoly(g, pts) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); }

/** Height (px, true 3D scale) and mask (0..1) for one bust, BW×BH. */
async function bustRelief(img) {
  if (!img) throw new Error("no photo");               // never a generic head: the page asks for a swap instead
  // 1. landmarks → align: eyes level, eye distance E, eye midpoint at (BW/2, EYE_Y)
  let P = await landmarks(img), eyeL, eyeR;
  if (P) { eyeL = avg(P, 36, 41); eyeR = avg(P, 42, 47); }
  else { const g0 = guessEyes(img); eyeL = g0.l; eyeR = g0.r; }
  const ex = eyeR[0] - eyeL[0], ey = eyeR[1] - eyeL[1], e0 = Math.hypot(ex, ey) || 1, roll = Math.atan2(ey, ex), sc = E / e0;
  const mx = (eyeL[0] + eyeR[0]) / 2, my = (eyeL[1] + eyeR[1]) / 2, cr = Math.cos(-roll), sr = Math.sin(-roll);
  const toBust = ([x, y]) => { const dx = (x - mx) * sc, dy = (y - my) * sc; return [BW / 2 + dx * cr - dy * sr, EYE_Y + dx * sr + dy * cr]; };
  P = P ? P.map(toBust) : templateFace().map(([x, y]) => [BW / 2 + x * E, EYE_Y + y * E]);
  const c = document.createElement("canvas"); c.width = BW; c.height = BH;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.translate(BW / 2, EYE_Y); g.rotate(-roll); g.scale(sc, sc); g.translate(-mx, -my); g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
  const d = g.getImageData(0, 0, BW, BH).data, N = BW * BH;

  // 2. head mask: the figure's own silhouette (hair, ears) above the jaw, a carved neck below it; never the jersey
  const chin = P[8], jawW = Math.abs(P[16][0] - P[0][0]), cx = (P[0][0] + P[16][0]) / 2;
  const m0 = document.createElement("canvas"); m0.width = BW; m0.height = BH; const mg = m0.getContext("2d"); mg.fillStyle = "#fff";
  // one outline: jaw from ear to ear, then the cranium arc over the top (no seam between them)
  const crx = Math.max(jawW * 0.53, Math.abs(P[16][0] - cx) + 2), cry = 1.5 * E, cyy = Math.min(P[0][1], P[16][1]);
  mg.beginPath(); P.slice(0, 17).forEach(([x, y], i) => (i ? mg.lineTo(x, y) : mg.moveTo(x, y)));
  mg.lineTo(cx + crx, cyy); mg.ellipse(cx, cyy, crx, cry, 0, 0, Math.PI, true); mg.closePath(); mg.fill();
  // neck: a column under the jaw that flares into the mountain
  const neckW = jawW * 0.54, ny0 = chin[1] - 0.7 * E;
  mg.beginPath(); mg.moveTo(cx - neckW / 2, ny0); mg.lineTo(cx + neckW / 2, ny0);
  mg.quadraticCurveTo(cx + neckW * 0.48, chin[1] + 0.6 * E, cx + neckW * 0.95, BH); mg.lineTo(cx - neckW * 0.95, BH);
  mg.quadraticCurveTo(cx - neckW * 0.48, chin[1] + 0.6 * E, cx - neckW / 2, ny0); mg.fill();
  const shape = mg.getImageData(0, 0, BW, BH).data;
  // open mouths are carved closed: no teeth in granite
  const mouth = document.createElement("canvas"); mouth.width = BW; mouth.height = BH; const og = mouth.getContext("2d"); og.fillStyle = "#fff";
  fillPoly(og, [P[48], ...P.slice(60, 65), P[54], ...P.slice(65, 68)]);
  const od = og.getImageData(0, 0, BW, BH).data, mouthIn = new Float32Array(BW * BH);
  for (let i = 0; i < mouthIn.length; i++) mouthIn[i] = od[i * 4 + 3] / 255;
  mouthIn.set(blur(mouthIn, BW, BH, 4, 2).map((v) => Math.min(1, v * 1.6)));
  const cut = !img.photo;
  const head = new Float32Array(N), lum = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const y = (i / BW) | 0, a = d[i * 4 + 3] / 255, s = shape[i * 4 + 3] / 255;
    // cut-outs keep their real hairline and ears (silhouette above the chin), with the synthetic neck below it
    // cut-outs keep their real hairline and ears down to the jaw, then blend into the carved neck
    const w = smooth(chin[1] - 0.45 * E, chin[1] + 0.05 * E, y);
    head[i] = cut ? (a > 0.5 ? 1 : 0) * (1 - w) + s * w : s;
    lum[i] = a > 0.05 ? (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255 : 0.5;
  }
  if (cut) {   // the silhouette can be wide at the shoulders: keep only what's within reach of the face
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) { const i = y * BW + x; if (Math.abs(x - cx) > jawW * 0.85 + E * 0.1) head[i] = 0; }
  }
  const soft = blur(head, BW, BH, 3, 2);

  // 3. volume: inflate the silhouette into a rounded head (circular profile), the face pushed forward
  const dist = distance(soft, BW, BH), R = 0.95 * E, h = new Float32Array(N);
  for (let i = 0; i < N; i++) { const t = Math.min(dist[i], R) / R; h[i] = R * Math.sqrt(1 - (1 - t) * (1 - t)); }
  const hs = blur(h, BW, BH, 5, 2); h.set(hs);
  blob(h, [BW / 2, EYE_Y + 0.55 * E], 0.95 * E, 0.38 * E, 0.9, 1.25);                 // the face plane ahead of the skull
  blob(h, [BW / 2, EYE_Y - 0.85 * E], 0.7 * E, 0.08 * E, 1.4, 0.8);                    // brow of the forehead

  // 4. carved anatomy from the landmarks
  const eL = avg(P, 36, 41), eR = avg(P, 42, 47), nasion = P[27], tip = P[30], nL = P[31], nR = P[35], base = P[33];
  for (const [b0, b1] of [[17, 21], [22, 26]]) polyline(h, P.slice(b0, b1 + 1).map(([x, y]) => [x, y + 0.04 * E]), 0.13 * E, 0.13 * E);   // brow ridge
  for (const [e, o] of [[eL, -1], [eR, 1]]) {
    blob(h, [e[0], e[1] - 0.03 * E], 0.2 * E, -0.24 * E, 1.45, 1);                    // eye socket
    blob(h, e, 0.13 * E, 0.11 * E, 1.25, 1);                                           // eyeball
    blob(h, [e[0], e[1] - 0.02 * E], 0.032 * E, 0.07 * E);                             // the granite pupil peg that catches the light
    stroke(h, [e[0] - 0.2 * E, e[1] - 0.1 * E], [e[0] + 0.2 * E, e[1] - 0.1 * E], 0.025 * E, 0.025 * E, -0.05 * E, -0.05 * E);   // upper lid crease
    blob(h, [e[0] + o * 0.1 * E, e[1] + 0.45 * E], 0.27 * E, 0.12 * E, 1.3, 0.9);      // cheekbone
    blob(h, [e[0] + o * 0.12 * E, e[1] + 1.0 * E], 0.25 * E, -0.06 * E);               // hollow under the cheek
    blob(h, [e[0] + o * 0.05 * E, e[1] + 0.22 * E], 0.12 * E, -0.04 * E, 1.6, 0.8);    // lower lid / tear trough
  }
  stroke(h, nasion, tip, 0.1 * E, 0.15 * E, 0.08 * E, 0.4 * E);                         // nose bridge to tip
  blob(h, tip, 0.12 * E, 0.08 * E);
  for (const n of [nL, nR]) blob(h, [n[0], n[1] - 0.04 * E], 0.11 * E, 0.2 * E);       // nostril wings
  for (const n of [nL, nR]) blob(h, [(n[0] + base[0]) / 2, n[1] + 0.01 * E], 0.045 * E, -0.1 * E);   // nostrils
  const mL = P[48], mR = P[54], up = P[51], lo = P[57];
  blob(h, [BW / 2, (up[1] + lo[1]) / 2], 0.45 * E, 0.18 * E, 1.25, 0.9);               // muzzle
  stroke(h, base, up, 0.05 * E, 0.05 * E, -0.03 * E, -0.02 * E);                        // philtrum
  polyline(h, P.slice(48, 55), 0.06 * E, 0.06 * E);                                     // upper lip
  polyline(h, [...P.slice(54, 60), P[48]], 0.075 * E, 0.07 * E);                        // lower lip
  polyline(h, [P[48], ...P.slice(60, 65), P[54]], 0.03 * E, -0.1 * E);                  // the line of the mouth
  for (const [n, m, o] of [[nL, mL, -1], [nR, mR, 1]]) stroke(h, [n[0] + o * 0.08 * E, n[1] - 0.05 * E], [m[0] + o * 0.08 * E, m[1] + 0.05 * E], 0.04 * E, 0.05 * E, -0.05 * E, -0.04 * E);   // smile lines
  blob(h, [chin[0], chin[1] - 0.25 * E], 0.24 * E, 0.13 * E, 1.2, 0.9);                 // chin
  blob(h, [chin[0], lo[1] + 0.2 * E], 0.12 * E, -0.05 * E, 1.6, 0.7);                   // groove under the lip
  polyline(h, P.slice(2, 15).map(([x, y]) => [x + (cx - x) * 0.1, y - 0.02 * E]), 0.09 * E, 0.04 * E);   // jawline

  // 5. likeness: the photo's own detail (hairline, beard, brows, braids) as fine relief, normalised for skin tone
  const lo1 = blur(lum, BW, BH, 1, 1), lo2 = blur(lum, BW, BH, 9, 2), var2 = new Float32Array(N);
  for (let i = 0; i < N; i++) var2[i] = (lo1[i] - lo2[i]) ** 2;
  const sd = blur(var2, BW, BH, 9, 2);
  const skin = [eL, eR].map((e) => lum[Math.round(e[1] + 0.55 * E) * BW + Math.round(e[0])] || 0.5).reduce((a, b) => a + b) / 2;
  for (let i = 0; i < N; i++) {
    if (soft[i] < 0.05) continue;
    const y = (i / BW) | 0, hp = Math.max(-2.2, Math.min(2.2, (lo1[i] - lo2[i]) / Math.sqrt(sd[i] + 0.004)));
    const dark = Math.max(0, skin * 0.8 - lo2[i]) / Math.max(0.12, skin);              // hair or beard, relative to this player's skin
    // soft zones (hard thresholds would leave ledges in the stone)
    const hairZone = 1 - smooth(P[19][1] - 0.45 * E, P[19][1] - 0.05 * E, y), beardZone = smooth(tip[1] - 0.1 * E, tip[1] + 0.25 * E, y) * (1 - smooth(chin[1], chin[1] + 0.4 * E, y));
    const quiet = 1 - mouthIn[i];
    const top = cut ? 1 : 1 - 0.8 * hairZone;                                          // a photo's "hair" may be background
    h[i] += quiet * top * (hp * 0.012 * E * (1 + Math.max(hairZone, beardZone)) + dark * E * (0.12 * hairZone * (cut ? 1 : 0) + 0.06 * beardZone)) - mouthIn[i] * 0.05 * E;
  }

  // 6. the neck sinks back into the mountain; everything is masked by the soft silhouette
  const m = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const y = (i / BW) | 0, sink = smooth(chin[1] - 0.1 * E, Math.min(BH - 2, chin[1] + 0.95 * E), y), edge = smooth(0, 0.5, soft[i]);
    h[i] = Math.max(0, h[i]) * edge * (1 - sink);
    m[i] = edge * (1 - sink * 0.85);
  }
  return { h, m, chinY: chin[1] };
}

/* ---------- monument ---------- */
let rockCache = null;
function rockField(seed) {
  if (rockCache?.seed === seed) return rockCache;
  const N = W * H, rock = new Float32Array(N), sky = new Float32Array(W);
  for (let x = 0; x < W; x++) sky[x] = H * 0.03 + fbm(x / 240, 3.1, seed, 4) * H * 0.11 + ((x - W * 0.45) / W) ** 2 * H * 0.35;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, nx = x / W, ny = y / H;
    const slope = (1 - ny) * 26;                                                  // the cliff leans back toward the top
    const big = fbm(nx * 2.4 + 0.3 * fbm(nx * 4, ny * 4, seed + 5, 2), ny * 2.2, seed + 3, 5) * 70;   // warped boulders and buttresses
    const tb = fbm(nx * 5, ny * 3.5, seed + 9, 3) * 7, blocks = (Math.floor(tb) + smooth(0.7, 1, tb % 1)) * 6;   // stepped ledges
    const fiss = -ridged(nx * 6 + ny * 0.8, ny * 4.4, seed + 7, 4) * 34;         // craggy fissures
    const joints = -Math.pow(1 - Math.abs(vnoise(nx * 17 + fbm(nx * 3, ny * 6, seed + 15, 2) * 2, ny * 2.2, seed + 11) * 2 - 1), 10) * 16;   // irregular joints
    const grain = fbm(x / 7, y / 7, seed + 13, 2) * 5;
    rock[i] = slope + big + blocks + fiss + joints + grain;
  }
  rockCache = { seed, rock, sky };
  return rockCache;
}

const SLOTS = [   // centre x, top y, scale, angle (deg), depth offset: staggered like the real monument (the second head set back)
  [0.19, 0.12, 1.32, -4, 18], [0.4, 0.16, 1.2, 3, -10], [0.605, 0.2, 1.16, -2, 0], [0.81, 0.215, 1.2, 5, 12]];

/**
 * Render the monument. opts: { players: [{ name, years, img }], team: { name, color, alt, logoImg }, title, subtitle }.
 * onProgress(text) is called between stages so the UI can show progress.
 */
export async function carveMonument(canvas, opts, onProgress = () => {}) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  onProgress("Quarrying granite…"); await tick();
  const seed = [...(opts.team?.code || "NBA")].reduce((t, c) => t * 31 + c.charCodeAt(0), 7) % 9973;
  const { rock, sky } = rockField(seed);
  const N = W * H;
  const face = new Float32Array(N), mask = new Float32Array(N);

  onProgress("Sculpting faces…"); await tick();
  const busts = await Promise.all(opts.players.map((p) => bustRelief(p.img)));
  for (let k = 0; k < 4; k++) {
    if (!busts[k]) continue;
    const { h, m } = busts[k];
    const [fx, fy, s, deg, dz] = SLOTS[k];
    const ang = (deg * Math.PI) / 180, cos = Math.cos(ang), sin = Math.sin(ang);
    const cx = fx * W, cy = fy * H + (BH * s) / 2;
    const rx = (BW * s) / 2 + 4, ry = (BH * s) / 2 + 4;
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(H, cy + ry); y++) for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(W, cx + rx); x++) {
      const dx = x - cx, dy = y - cy;
      const u = (cos * dx + sin * dy) / s + BW / 2, v = (-sin * dx + cos * dy) / s + BH / 2;
      if (u < 0 || v < 0 || u >= BW - 1 || v >= BH - 1) continue;
      const u0 = u | 0, v0 = v | 0, fu = u - u0, fv = v - v0, j = v0 * BW + u0;
      const bil = (A) => (A[j] * (1 - fu) + A[j + 1] * fu) * (1 - fv) + (A[j + BW] * (1 - fu) + A[j + BW + 1] * fu) * fv;
      const i = y * W + x, mv = bil(m); if (mv < 0.003) continue;
      const hv = (bil(h) * s + dz * mv) * 1.05;
      if (hv > face[i]) face[i] = hv;                 // nearer head wins where two overlap
      if (mv > mask[i]) mask[i] = mv;
    }
    await tick();
  }

  for (let x = 0; x < W; x++) for (let y = 0; y < H * 0.5; y++) if (mask[y * W + x] > 0.05) { sky[x] = Math.min(sky[x], y - 46); break; }
  onProgress("Weathering stone…"); await tick();
  // the heads rise out of the mountain: on the carved area the rough rock is dressed down to its own smoothed surface
  const rockSm = blur(rock, W, H, 24, 2), ht = new Float32Array(N);
  for (let i = 0; i < N; i++) { const mk = mask[i]; ht[i] = rock[i] * (1 - mk) + (rockSm[i] - 10) * mk + face[i]; }
  // talus: the pile of blasted rubble under the faces
  for (let y = Math.floor(H * 0.55); y < H; y++) {
    const t = smooth(H * 0.58, H * 0.78, y);
    for (let x = 0; x < W; x++) { const i = y * W + x; const rub = (ridged(x / 38, y / 30, seed + 71, 3) * 28 + fbm(x / 90, y / 60, seed + 73, 3) * 30) * t; ht[i] = ht[i] * (1 - t * 0.5) + rub + t * 30; }
  }
  const hb = blur(ht, W, H, 8, 2), hbig = blur(ht, W, H, 34, 2);

  const img = ctx.createImageData(W, H), o = img.data;
  const L = [-0.58, -0.6, 0.55], Ll = Math.hypot(...L); L[0] /= Ll; L[1] /= Ll; L[2] /= Ll;
  const horiz = Math.hypot(L[0], L[1]), sdx = L[0] / horiz, sdy = L[1] / horiz, rise = L[2] / horiz;   // shadow ray: rises `rise` per pixel toward the light
  const STEPS = [2, 4, 7, 11, 16, 22, 30, 40, 52, 66, 82, 100, 124];
  for (let y = 0; y < H; y++) {
    const fadeSky = y / H;
    for (let x = 0; x < W; x++) {
      const i = y * W + x, q = i * 4;
      const ridge = sky[x];
      if (y < ridge - 1.5) {                                                    // sky: blue gradient, sun glow, wisps
        const glow = Math.max(0, 1 - Math.hypot(x / W - 0.08, fadeSky - 0.02) * 1.6);
        const cloud = smooth(0.55, 0.85, fbm(x / 380, y / 90, seed + 41, 4)) * 0.35;
        const t = fadeSky / 0.32;
        let r = 92 + t * 110, g = 146 + t * 80, b = 206 + t * 36;
        r += glow * 70 + cloud * 120; g += glow * 55 + cloud * 100; b += glow * 20 + cloud * 60;
        o[q] = Math.min(255, r); o[q + 1] = Math.min(255, g); o[q + 2] = Math.min(255, b); o[q + 3] = 255;
        continue;
      }
      const xm = Math.max(1, Math.min(W - 2, x)), ym = Math.max(1, Math.min(H - 2, y)), c = ym * W + xm;
      const gx = (ht[c + 1] - ht[c - 1]) * 0.5, gy = (ht[c + W] - ht[c - W]) * 0.5;
      let nx = -gx, ny = -gy, nz = 1; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      const dif = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      // soft cast shadows: march toward the light; anything above the ray blocks it
      let block = 0; const h0 = ht[i];
      for (const t of STEPS) {
        const sx = Math.round(x + sdx * t), sy = Math.round(y + sdy * t);
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) break;
        const over = ht[sy * W + sx] - (h0 + t * rise); if (over > 0) block = Math.max(block, Math.min(1, over / (2 + t * 0.12)));
      }
      const sun = dif * (1 - 0.88 * block);
      // ambient: sky from above, occluded in hollows (two scales of cavity)
      const up = Math.max(0, -ny * 0.6 + nz * 0.8);
      const ao = Math.min(1.12, Math.max(0.35, 1 + (ht[i] - hb[i]) * 0.03)) * Math.min(1.08, Math.max(0.55, 1 + (ht[i] - hbig[i]) * 0.006));
      const mk = mask[i];
      // granite albedo: the dressed faces are paler and smoother; the cliff has blotches, grain, flecks and rain streaks
      const blot = fbm(x / 210, y / 160, seed + 51, 3);
      const grainN = hash(x, y, seed) - 0.5, fleck = hash(x * 7 + 3, y * 5 + 1, seed + 1) > 0.985 ? -38 : 0;
      const streak = smooth(0.62, 0.9, vnoise(x / 16, y / 380, seed + 61)) * 24, pit = fbm(x / 3, y / 3, seed + 81, 2) - 0.5;
      const base = 156 + mk * 22 + (blot - 0.5) * 40 + grainN * (22 - mk * 10) + pit * 14 * mk + fleck * (1 - mk * 0.7) - streak * (1 - mk * 0.4);
      const lit = (0.16 + 0.22 * up) * ao + 0.98 * sun * Math.min(1.05, 0.55 + 0.5 * ao);
      let r = base * lit * 1.05 + 6, g = base * lit * 1.0 + 5, b = base * lit * 0.93 + 6;
      // shadowed stone picks up the blue sky; atmospheric haze near the skyline; warm sun on lit faces
      const shade = 1 - Math.min(1, sun * 1.4);
      b += shade * 10; r -= shade * 4;
      const haze = 1 - smooth(ridge, ridge + 160, y);
      r = r * (1 - haze * 0.25) + 180 * haze * 0.25 + sun * 12; g = g * (1 - haze * 0.25) + 196 * haze * 0.25 + sun * 7; b = b * (1 - haze * 0.25) + 214 * haze * 0.25;
      if (y < ridge + 1.5) { const a = (y - (ridge - 1.5)) / 3; r = r * a + 200 * (1 - a); g = g * a + 214 * (1 - a); b = b * a + 228 * (1 - a); }
      o[q] = Math.max(0, Math.min(255, r)); o[q + 1] = Math.max(0, Math.min(255, g)); o[q + 2] = Math.max(0, Math.min(255, b)); o[q + 3] = 255;
    }
    if (y % 150 === 0) await tick();
  }
  ctx.putImageData(img, 0, 0);
  drawPines(ctx, seed);
  onProgress("Setting the plaque…"); await tick();
  drawPlaque(ctx, opts);
  return canvas;
}

/* ---------- Black Hills pines at the foot of the cliff ---------- */
function drawPines(g, seed) {
  for (const [row, base, hMin, hVar, col] of [[0, H * 0.7, 50, 70, [34, 48, 40]], [1, H * 0.74, 70, 90, [22, 33, 27]], [2, H * 0.79, 90, 110, [13, 20, 16]]]) {
    let x = -20 + hash(row, 1, seed) * 20;
    while (x < W + 30) {
      const r1 = hash(Math.round(x), row, seed + 3), r2 = hash(Math.round(x), row + 9, seed + 5);
      const th = hMin + r1 * hVar, tw = th * (0.32 + r2 * 0.12), by = base + fbm(x / 160, row * 3.3, seed + 23, 3) * 50 + r2 * 18;
      const shade = 0.85 + r1 * 0.3;
      g.fillStyle = `rgb(${col[0] * shade | 0},${col[1] * shade | 0},${col[2] * shade | 0})`;
      g.beginPath(); g.moveTo(x, by - th);
      for (let k = 1; k <= 4; k++) { const yy = by - th + (th * k) / 4, ww = (tw * k) / 4; g.lineTo(x + ww, yy); g.lineTo(x + ww * 0.45, yy - th * 0.04); }
      g.lineTo(x + tw * 0.45, by + 400); g.lineTo(x - tw * 0.45, by + 400);
      for (let k = 4; k >= 1; k--) { const yy = by - th + (th * k) / 4, ww = (tw * k) / 4; g.lineTo(x - ww * 0.45, yy - th * 0.04); g.lineTo(x - ww, yy); }
      g.closePath(); g.fill();
      x += tw * (0.45 + hash(Math.round(x), row + 4, seed) * 0.5);
    }
  }
}

/* ---------- frosted plaque ---------- */
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function fit(g, text, max, size, weight = 800, family = "'Plus Jakarta Sans', system-ui, sans-serif") {
  let s = size; do { g.font = `${weight} ${s}px ${family}`; s -= 1; } while (g.measureText(text).width > max && s > 12); return text;
}
function drawPlaque(g, { players, team, title, subtitle }) {
  const x = 56, y = PLAQUE_Y, w = W - 112, h = H - PLAQUE_Y - 44, r = 30;
  // frosted glass: blur the scene behind the plaque by down- and up-sampling
  const tmp = document.createElement("canvas"), sw = Math.round(w / 14), sh = Math.round(h / 14);
  tmp.width = sw; tmp.height = sh; const tg = tmp.getContext("2d"); tg.imageSmoothingQuality = "high";
  tg.drawImage(g.canvas, x, y, w, h, 0, 0, sw, sh);
  const tmp2 = document.createElement("canvas"); tmp2.width = Math.round(sw / 2); tmp2.height = Math.round(sh / 2);
  tmp2.getContext("2d").drawImage(tmp, 0, 0, tmp2.width, tmp2.height);
  g.save();
  g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = 40; g.shadowOffsetY = 14;
  roundRect(g, x, y, w, h, r); g.fillStyle = "rgba(10,12,16,.4)"; g.fill();
  g.shadowColor = "transparent";
  roundRect(g, x, y, w, h, r); g.clip();
  g.imageSmoothingQuality = "high"; g.drawImage(tmp2, x, y, w, h);
  const fill = g.createLinearGradient(0, y, 0, y + h); fill.addColorStop(0, "rgba(16,18,24,.62)"); fill.addColorStop(1, "rgba(8,9,12,.78)");
  g.fillStyle = fill; g.fillRect(x, y, w, h);
  const acc = g.createLinearGradient(x, 0, x + w, 0); acc.addColorStop(0, team?.color || "#C9082A"); acc.addColorStop(1, team?.alt || "#17408B");
  g.fillStyle = acc; g.fillRect(x, y, w, 6);
  g.restore();
  g.save(); roundRect(g, x + 0.75, y + 0.75, w - 1.5, h - 1.5, r); g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = 1.5; g.stroke(); g.restore();

  const pad = 40, logo = 118;
  if (team?.logoImg) { g.save(); g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 16; g.drawImage(team.logoImg, x + pad, y + 34, logo, logo); g.restore(); }
  const tx = x + pad + (team?.logoImg ? logo + 26 : 0), tw = x + w - pad - tx;
  g.fillStyle = "#fff"; g.textBaseline = "alphabetic";
  fit(g, title, tw - 150, 46); g.fillText(title, tx, y + 84);
  g.fillStyle = "rgba(255,255,255,.62)"; g.font = "600 24px 'Plus Jakarta Sans', system-ui, sans-serif"; g.fillText(subtitle, tx, y + 122);
  // branding
  g.textAlign = "right"; g.fillStyle = "rgba(255,255,255,.55)"; g.font = "italic 900 30px 'Plus Jakarta Sans', system-ui, sans-serif"; g.fillText("Hooptrax", x + w - pad, y + 82);
  g.textAlign = "left";
  // names + franchise years, in monument order (left to right)
  const colW = (w - pad * 2) / 4, ny = y + 196;
  g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(x + pad, ny - 44, w - pad * 2, 1);
  players.forEach((p, k) => {
    const cx = x + pad + colW * k;
    g.fillStyle = "rgba(255,255,255,.45)"; g.font = "700 18px 'Plus Jakarta Sans', system-ui, sans-serif"; g.fillText(["I", "II", "III", "IV"][k], cx, ny - 12);
    g.fillStyle = "#fff"; fit(g, p.name, colW - 20, 30); g.fillText(p.name, cx, ny + 22);
    g.fillStyle = "rgba(255,255,255,.62)"; fit(g, p.years, colW - 20, 21, 600); g.fillText(p.years, cx, ny + 54);
  });
}
