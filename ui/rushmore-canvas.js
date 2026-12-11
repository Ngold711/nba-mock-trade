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
      wikiCache.set(id, src); try { sessionStorage.setItem(`rush:wp:${id}`, src || ""); } catch {}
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
  const wiki = p.id && (await wikiPhotoUrl(p.id));
  for (const src of [wiki, wiki && `/api/proxy-image?url=${encodeURIComponent(wiki)}`]) {
    if (!src) continue;
    const img = await loadImg(src, 8000);
    if (img) { img.photo = true; return img; }       // an ordinary photo (with background), not a cut-out
  }
  return null;
}

/* ---------- ordinary photos: find the face, mask out the background ---------- */
// Face detection model (face-api tiny face detector, MIT; vendored in public/vendor/face-api), loaded only when a
// Wikipedia photo has to be carved.
let faceApiP = null;
const faceApi = () => (faceApiP ||= import("/public/vendor/face-api/face-api.esm.js").then(async (fa) => {
  await fa.nets.tinyFaceDetector.loadFromUri("/public/vendor/face-api");
  return fa;
}));
async function findFace(img) {
  try {
    const fa = await faceApi();
    const hit = await fa.detectSingleFace(img, new fa.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.3 }));
    if (hit?.box?.width > 8) { const b = hit.box; return { x: b.x, y: b.y - b.height * 0.08, width: b.width, height: b.height * 1.08 }; }
  } catch (e) { console.warn("[rushmore] face model unavailable", e); }
  if ("FaceDetector" in window) {
    try { const f = (await new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 }).detect(img))[0]; if (f) return f.boundingBox; } catch {}
  }
  // skin-tone map (YCbCr), weighted toward the upper middle of the frame, on a 96 px copy
  const w = 96, h = Math.round((96 * img.naturalHeight) / img.naturalWidth), c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, xs = [], ys = [];
  for (let y = 0; y < h * 0.8; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, R = d[i], G = d[i + 1], B = d[i + 2];
    const cb = 128 - 0.168736 * R - 0.331264 * G + 0.5 * B, cr = 128 + 0.5 * R - 0.418688 * G - 0.081312 * B, Y = 0.299 * R + 0.587 * G + 0.114 * B;
    if (Y > 35 && cb > 77 && cb < 130 && cr > 132 && cr < 175 && Math.abs(x - w / 2) < w * 0.42) { xs.push(x); ys.push(y); }
  }
  const k = img.naturalWidth / w;
  if (xs.length < 30) return { x: img.naturalWidth * 0.3, y: img.naturalHeight * 0.12, width: img.naturalWidth * 0.4, height: img.naturalHeight * 0.32 };
  xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
  const q = (a, f) => a[Math.floor(a.length * f)];
  const x0 = q(xs, 0.15), x1 = q(xs, 0.85), y0 = q(ys, 0.05), fw = Math.max(8, x1 - x0), fh = fw * 1.3;   // the face: the upper skin cluster
  return { x: x0 * k, y: y0 * k, width: fw * k, height: fh * k };
}
/** Draw an ordinary photo into the bust canvas: face-centred crop, background replaced by a soft head-and-shoulders mask. */
async function drawPhotoBust(g, img) {
  const f = await findFace(img);
  const cx = f.x + f.width / 2, cropH = f.height * 2.15, cropW = cropH * (BW / BH), sy = f.y - f.height * 0.42;   // same scale as the cut-outs
  g.drawImage(img, cx - cropW / 2, sy, cropW, cropH, 0, 0, BW, BH);
  const s = BH / cropH, hx = BW / 2, hy = (f.height * 0.42 + f.height * 0.42) * s, hr = f.width * 0.58 * s, vr = f.height * 0.78 * s;
  const m = document.createElement("canvas"); m.width = BW / 4; m.height = BH / 4;                   // soft mask: drawn small, scaled up
  const mg = m.getContext("2d"); mg.scale(0.25, 0.25); mg.fillStyle = "#fff";
  mg.beginPath(); mg.ellipse(hx, hy, hr, vr, 0, 0, Math.PI * 2); mg.fill();                          // head and hair
  mg.fillRect(hx - hr * 0.55, hy + vr * 0.6, hr * 1.1, vr * 0.8);                                    // neck
  mg.beginPath(); mg.ellipse(hx, hy + vr * 1.95, hr * 2.3, vr * 0.75, 0, Math.PI, Math.PI * 2); mg.fill();   // shoulders
  g.globalCompositeOperation = "destination-in"; g.imageSmoothingQuality = "high"; g.drawImage(m, 0, 0, BW, BH);
  g.globalCompositeOperation = "source-over";
}

/* ---------- bust relief ---------- */
const BW = 330, BH = 380;
/** Height (0..~1.6) and mask (0..1) arrays for one bust, BW×BH. */
async function bustRelief(img) {
  const c = document.createElement("canvas"); c.width = BW; c.height = BH;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (img?.photo) await drawPhotoBust(g, img);
  else if (img) {
    // find the head: alpha bounding box, centroid of the top part
    const s = document.createElement("canvas"); const sw = 160, sh = Math.round((160 * img.naturalHeight) / img.naturalWidth);
    s.width = sw; s.height = sh; const sg = s.getContext("2d", { willReadFrequently: true }); sg.drawImage(img, 0, 0, sw, sh);
    const d = sg.getImageData(0, 0, sw, sh).data;
    let top = sh, bottom = 0;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (d[(y * sw + x) * 4 + 3] > 40) { if (y < top) top = y; bottom = y; }
    if (top >= bottom) { top = 0; bottom = sh; }
    const headBand = top + (bottom - top) * 0.42;
    let cx = 0, n = 0;
    for (let y = top; y < headBand; y++) for (let x = 0; x < sw; x++) { const a = d[(y * sw + x) * 4 + 3]; if (a > 40) { cx += x * a; n += a; } }
    cx = n ? cx / n : sw / 2;
    const k = img.naturalWidth / sw;
    const cropH = (bottom - top) * 0.84 * k, cropW = cropH * (BW / BH);     // head, neck and the top of the shoulders
    const sx = cx * k - cropW / 2, sy = Math.max(0, (top - 3) * k);
    g.drawImage(img, sx, sy, cropW, cropH, 0, 0, BW, BH);
  } else {
    // silhouette (no photo): a generic dressed-stone head (brow, eye sockets, nose, mouth), neck and shoulders
    const lo = document.createElement("canvas"); lo.width = BW / 5; lo.height = BH / 5;   // drawn small, scaled up: soft weathered forms
    const lg = lo.getContext("2d"), q = 0.2;
    const E = (x, y, rx, ry, c) => { lg.fillStyle = c; lg.beginPath(); lg.ellipse(BW * x * q, BH * y * q, BW * rx * q, BH * ry * q, 0, 0, Math.PI * 2); lg.fill(); };
    E(0.5, 0.95, 0.5, 0.2, "#8c8c8c");                         // shoulders
    lg.fillStyle = "#8c8c8c"; lg.fillRect(BW * 0.39 * q, BH * 0.55 * q, BW * 0.22 * q, BH * 0.3 * q);   // neck
    E(0.5, 0.36, 0.205, 0.255, "#a8a8a8");                      // head
    E(0.29, 0.4, 0.035, 0.06, "#9a9a9a"); E(0.71, 0.4, 0.035, 0.06, "#9a9a9a");   // ears
    E(0.5, 0.27, 0.16, 0.05, "#b4b4b4");                        // brow
    E(0.42, 0.34, 0.05, 0.028, "#8a8a8a"); E(0.58, 0.34, 0.05, 0.028, "#8a8a8a");   // eye sockets
    E(0.5, 0.41, 0.035, 0.07, "#b8b8b8");                       // nose
    E(0.5, 0.5, 0.06, 0.014, "#939393");                           // mouth
    g.imageSmoothingQuality = "high"; g.drawImage(lo, 0, 0, BW, BH);
  }
  const d = g.getImageData(0, 0, BW, BH).data, N = BW * BH;
  const alpha = new Float32Array(N), lum = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const y = (i / BW) | 0, x = i % BW;
    // feather the torso out of the rock and soften the side edges
    const fade = (1 - smooth(0.7, 1, y / BH)) * smooth(0, 0.1, x / BW) * smooth(0, 0.1, 1 - x / BW);
    alpha[i] = (d[i * 4 + 3] / 255) * fade;
    lum[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
  }
  // high-contrast grayscale, normalised over the figure
  let lo = 1, hi = 0;
  for (let i = 0; i < N; i++) if (alpha[i] > 0.5) { if (lum[i] < lo) lo = lum[i]; if (lum[i] > hi) hi = lum[i]; }
  const span = Math.max(0.15, hi - lo);
  for (let i = 0; i < N; i++) lum[i] = Math.min(1, Math.max(0, (lum[i] - lo) / span)) ** 0.85;
  const mass = blur(alpha, BW, BH, 9, 3), detail = blur(lum, BW, BH, 2, 1), body = blur(lum, BW, BH, 7, 2);
  const h = new Float32Array(N), m = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = alpha[i], head = 1 - smooth(0.66, 0.9, ((i / BW) | 0) / BH);   // features on the head only, plain stone below the chin
    // mass of the head + mid-frequency form + fine features (emboss relief), all inside the figure
    h[i] = Math.pow(mass[i], 0.75) * 1.0 + a * (body[i] * (0.25 + 0.45 * head) + (detail[i] - body[i]) * 0.6 * head);
    const yy = ((i / BW) | 0) / BH, xx = (i % BW) / BW;
    const win = smooth(0, 0.05, xx) * smooth(0, 0.05, 1 - xx) * smooth(0, 0.03, yy) * (1 - smooth(0.86, 1, yy));
    h[i] *= win;
    m[i] = Math.min(1, mass[i] * 1.4) * win;
  }
  return { h, m };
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

const SLOTS = [   // centre x, top y, scale, angle (deg): staggered like the real monument
  [0.2, 0.17, 1.22, -5], [0.4, 0.2, 1.16, 3], [0.605, 0.235, 1.12, -3], [0.805, 0.27, 1.08, 6]];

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

  onProgress("Carving faces…"); await tick();
  for (let k = 0; k < 4; k++) {
    const p = opts.players[k]; if (!p) continue;
    const { h, m } = await bustRelief(p.img);
    const [fx, fy, sc, deg] = SLOTS[k];
    const s = sc * 1.0, ang = (deg * Math.PI) / 180, cos = Math.cos(ang), sin = Math.sin(ang);
    const cx = fx * W, cy = fy * H + (BH * s) / 2;           // bust centre on the cliff
    const rx = (BW * s) / 2 + 40, ry = (BH * s) / 2 + 40;
    const relief = 62;                                        // carving depth in height units
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(H, cy + ry); y++) for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(W, cx + rx); x++) {
      const dx = x - cx, dy = y - cy;
      const u = (cos * dx + sin * dy) / s + BW / 2, v = (-sin * dx + cos * dy) / s + BH / 2;   // inverse rotate into bust space
      if (u < 0 || v < 0 || u >= BW - 1 || v >= BH - 1) continue;
      const u0 = u | 0, v0 = v | 0, fu = u - u0, fv = v - v0, j = v0 * BW + u0;
      const bil = (A) => (A[j] * (1 - fu) + A[j + 1] * fu) * (1 - fv) + (A[j + BW] * (1 - fu) + A[j + BW + 1] * fu) * fv;
      const i = y * W + x, hv = bil(h) * relief, mv = bil(m);
      if (hv > face[i]) face[i] = hv;
      if (mv > mask[i]) mask[i] = mv;
    }
    await tick();
  }

  for (let x = 0; x < W; x++) for (let y = 0; y < H * 0.5; y++) if (mask[y * W + x] > 0.02) { sky[x] = Math.min(sky[x], y - 40); break; }
  onProgress("Weathering stone…"); await tick();
  // combined height: the rock is planed back where a face is carved, the face stands out of it
  const ht = new Float32Array(N);
  for (let i = 0; i < N; i++) ht[i] = rock[i] * (1 - 0.9 * mask[i]) + face[i] + mask[i] * 14;
  const hb = blur(ht, W, H, 10, 2);

  const img = ctx.createImageData(W, H), o = img.data;
  const L = [-0.55, -0.62, 0.56], Ll = Math.hypot(...L); L[0] /= Ll; L[1] /= Ll; L[2] /= Ll;
  const sdx = -0.66, sdy = -0.75, STEPS = [3, 6, 10, 16, 24, 34];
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
      let nx = -gx * 1.15, ny = -gy * 1.15, nz = 1; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      let dif = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      // short cast shadows toward the light
      let occ = 0; const h0 = ht[i];
      for (const t of STEPS) {
        const sx = Math.round(x + sdx * t), sy = Math.round(y + sdy * t);
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) break;
        const d = ht[sy * W + sx] - h0 - t * 0.85; if (d > occ) occ = d;
      }
      const shadow = 1 - Math.min(0.62, occ * 0.045);
      const cav = Math.min(1.18, Math.max(0.55, 1 + (ht[i] - hb[i]) * 0.022));          // crevices dark, ridges bright
      const mk = mask[i];
      // granite albedo: warm/cool blotches, grain, mineral flecks, rain streaks (less on the dressed faces)
      const blot = fbm(x / 210, y / 160, seed + 51, 3);
      const grainN = hash(x, y, seed) - 0.5, fleck = hash(x * 7 + 3, y * 5 + 1, seed + 1) > 0.985 ? -38 : 0;
      const streak = smooth(0.62, 0.9, vnoise(x / 18, y / 420, seed + 61)) * 26;
      const base = 158 + (blot - 0.5) * 46 + grainN * (24 - mk * 12) + fleck * (1 - mk * 0.6) - streak * (1 - mk * 0.5);
      const lit = (0.2 + 0.95 * dif * shadow) * cav;
      let r = base * lit * 1.04 + 8, g = base * lit * 0.99 + 6, b = base * lit * 0.93 + 4;
      // atmospheric haze near the skyline and a warm sun tint on lit faces
      const haze = 1 - smooth(ridge, ridge + 160, y);
      r = r * (1 - haze * 0.25) + 180 * haze * 0.25 + dif * 10; g = g * (1 - haze * 0.25) + 196 * haze * 0.25 + dif * 6; b = b * (1 - haze * 0.25) + 214 * haze * 0.25;
      // edge of the skyline: anti-alias against the sky
      if (y < ridge + 1.5) { const a = (y - (ridge - 1.5)) / 3; r = r * a + 200 * (1 - a); g = g * a + 214 * (1 - a); b = b * a + 228 * (1 - a); }
      o[q] = Math.max(0, Math.min(255, r)); o[q + 1] = Math.max(0, Math.min(255, g)); o[q + 2] = Math.max(0, Math.min(255, b)); o[q + 3] = 255;
    }
    if (y % 200 === 0) await tick();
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
