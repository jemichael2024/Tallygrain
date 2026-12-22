/* Tallygrain lattice-fringe detection for high-resolution TEM (HRTEM) images.
   In HRTEM a crystalline particle shows up as a patch of regular stripes (or a grid of dots), not as one
   dark blob, so brightness thresholds cut it into stripes. Here a particle is "the patch where one stripe
   pattern is present". Pure functions, no DOM: window.TallygrainFringes in the browser, module.exports in Node. */
(function (root) {
  'use strict';

  const N = 64, HOP = 16, HALF = N / 2;
  // Stripe spacings looked for: N / 24 = 2.7 px up to N / 4 = 16 px (working pixels).
  const RMIN = 4, RMAX = 24;
  const SNR_LO = 4.5;               // peak power over the local background of the spectrum: part of a patch
  const MIN_BLOCKS = 6;             // a patch must be seen in at least this many overlapping windows
  const MIN_SNR = 10;               // and its typical (median) peak must be this strong
  const MAX_SCATTER = 0.6;          // and the spot must stay put: r.m.s. movement in frequency bins (see findPatches)
  // Auto switches on when at least two patches are beyond doubt: this many windows, with this median strength.
  const SURE_BLOCKS = 8, SURE_SNR = 20, SURE_PATCHES = 2;

  const HANN = new Float64Array(N);
  for (let i = 0; i < N; i++) HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / N);
  let WIN2 = 0; for (let i = 0; i < N; i++) WIN2 += HANN[i] * HANN[i];
  WIN2 *= WIN2;                     // sum of the squared 2-D window

  // In-place radix-2 FFT of length N.
  const COS = new Float64Array(HALF), SIN = new Float64Array(HALF), REV = new Uint8Array(N);
  for (let i = 0; i < HALF; i++) { COS[i] = Math.cos(2 * Math.PI * i / N); SIN[i] = -Math.sin(2 * Math.PI * i / N); }
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 1, v = i; b < N; b <<= 1, v >>= 1) r = (r << 1) | (v & 1); REV[i] = r; }
  function fft(re, im) {
    for (let i = 0; i < N; i++) { const j = REV[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len <<= 1) {
      const h = len >> 1, st = N / len;
      for (let i = 0; i < N; i += len) for (let k = 0; k < h; k++) {
        const c = COS[k * st], s = SIN[k * st], a = i + k, b = a + h;
        const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
  // Power spectrum of the window at (x0, y0), zero frequency at (HALF, HALF).
  const RE = new Float64Array(N * N), IM = new Float64Array(N * N), rr = new Float64Array(N), ri = new Float64Array(N);
  function spectrum(g, w, x0, y0, P) {
    let mean = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) mean += g[(y0 + y) * w + x0 + x];
    mean /= N * N;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) { rr[x] = (g[(y0 + y) * w + x0 + x] - mean) * HANN[x] * HANN[y]; ri[x] = 0; }
      fft(rr, ri);
      for (let x = 0; x < N; x++) { RE[y * N + x] = rr[x]; IM[y * N + x] = ri[x]; }
    }
    for (let x = 0; x < N; x++) {
      for (let y = 0; y < N; y++) { rr[y] = RE[y * N + x]; ri[y] = IM[y * N + x]; }
      fft(rr, ri);
      for (let y = 0; y < N; y++) P[((y + HALF) % N) * N + (x + HALF) % N] = rr[y] * rr[y] + ri[y] * ri[y];
    }
  }

  // Frequencies searched (half of the plane; the other half is its mirror image) and the ring of
  // neighbours 4 to 6 bins away that gives each one its local background.
  const CAND = [], RING = [], RINGMAP = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const fx = x - HALF, fy = y - HALF, r = Math.hypot(fx, fy);
    RINGMAP[y * N + x] = Math.min(HALF, Math.round(r));
    if (r >= RMIN && r <= RMAX && (fy > 0 || (fy === 0 && fx > 0))) CAND.push([fx, fy, r]);
  }
  for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) { const r = Math.hypot(x, y); if (r >= 4 && r <= 6) RING.push([x, y]); }

  const jpeg = (a, b) => Math.abs(a) < 0.8 && Math.abs(b - 8 * Math.round(b / 8)) < 1.2;
  const quantile = (a, q) => { const s = Array.from(a).sort((x, y) => x - y); return s.length ? s[Math.floor(q * (s.length - 1))] : 0; };

  /* Step 1: look through overlapping 64 px windows. A stripe pattern puts its energy in one sharp spot of
     the window's Fourier transform; amorphous carbon and noise spread theirs over a broad ring. A spot
     counts when it stands well above its surroundings in every direction. (The straight edge of a big
     smooth particle also gives a bright line through the centre, but that line is not a separate spot, so
     the check a few bins further in and out along the same direction rejects it.)
     Neighbouring windows with the same spot are then joined into patches.
     The atomic planes of a crystal are straight and evenly spaced, so the spot sits at the same place in
     every window of the patch. Curved graphitic layers, porous silica and carbon speckle also look stripy
     up close, but their direction and spacing wander from window to window, so the spot moves: those
     patches are dropped. So are spots at exact multiples of 1/8 px along x or y (JPEG 8x8 blocks). */
  function findPatches(g, w, h, quick) {
    const nx = Math.floor((w - N) / HOP) + 1, ny = Math.floor((h - N) / HOP) + 1;
    if (nx < 3 || ny < 3) return quick ? 0 : { patches: [], score: 0, floor: null };
    // Quick look at every fourth window: most images have no sharp spots at all, so stop there.
    if (!quick) {
      const q = findPatches(g, w, h, true);
      if (q < 0.003) return { patches: [], score: 0, floor: null, nx, ny };
    }
    const step = quick ? 2 : 1; let spotted = 0, seen = 0;
    const P = new Float64Array(N * N), P3 = new Float64Array(N * N), ringBuf = new Float64Array(RING.length);
    const peaks = [], byBlock = new Array(nx * ny), rings = [], ringN = new Float64Array(HALF + 1);
    for (const v of RINGMAP) ringN[v]++;
    for (let r = 0; r <= HALF; r++) rings.push(new Float32Array(nx * ny));
    const at = (x, y) => P3[((y + HALF) & (N - 1)) * N + ((x + HALF) & (N - 1))];
    for (let by = 0; by < ny; by += step) for (let bx = 0; bx < nx; bx += step) {
      const b = by * nx + bx, list = byBlock[b] = [];
      spectrum(g, w, bx * HOP, by * HOP, P);
      const rs = new Float64Array(HALF + 1);
      for (let i = 0; i < N * N; i++) rs[RINGMAP[i]] += P[i];
      for (let r = 0; r <= HALF; r++) rings[r][b] = rs[r] / ringN[r];
      // 3x3 mean: the window smears one frequency over about that many bins.
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
        const i = y * N + x;
        P3[i] = (P[i - N - 1] + P[i - N] + P[i - N + 1] + P[i - 1] + P[i] + P[i + 1] + P[i + N - 1] + P[i + N] + P[i + N + 1]) / 9;
      }
      for (const [fx, fy, r] of CAND) {
        const i = (fy + HALF) * N + fx + HALF, v = P[i];
        if (v < 6 * rs[RINGMAP[i]] / ringN[RINGMAP[i]] * 0.5) continue;
        if (v < P[i - 1] || v < P[i + 1] || v < P[i - N] || v < P[i + N] || v < P[i - N - 1] || v < P[i - N + 1] || v < P[i + N - 1] || v < P[i + N + 1]) continue;
        const p = P3[i];
        for (let k = 0; k < RING.length; k++) ringBuf[k] = at(fx + RING[k][0], fy + RING[k][1]);
        ringBuf.sort();
        const snr = p / (ringBuf[ringBuf.length >> 1] + 1e-9);
        if (snr < SNR_LO) continue;
        const ux = fx / r, uy = fy / r;
        if (Math.max(at(Math.round(fx - 4.5 * ux), Math.round(fy - 4.5 * uy)), at(Math.round(fx + 4.5 * ux), Math.round(fy + 4.5 * uy))) > p / 3) continue;
        // Sub-bin position: centre of mass of the 3x3 neighbourhood.
        let s = 0, sx = 0, sy = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const q = P[i + dy * N + dx]; s += q; sx += q * dx; sy += q * dy; }
        const pk = { b, bx, by, fx: fx + sx / s, fy: fy + sy / s, snr, pow: p, idx: peaks.length, parent: peaks.length };
        list.push(pk); peaks.push(pk);
      }
      seen++; if (list.some(p => p.snr >= MIN_SNR && !jpeg(p.fx, p.fy) && !jpeg(p.fy, p.fx))) spotted++;
    }
    if (quick) return spotted / seen;
    // Join the same spot in neighbouring windows (union-find).
    const find = i => { while (peaks[i].parent !== i) { peaks[i].parent = peaks[peaks[i].parent].parent; i = peaks[i].parent; } return i; };
    const same = (a, b) => Math.min(Math.hypot(a.fx - b.fx, a.fy - b.fy), Math.hypot(a.fx + b.fx, a.fy + b.fy)) < 1;
    for (const p of peaks) for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) {
      const x = p.bx + dx, y = p.by + dy; if (x < 0 || x >= nx || y >= ny) continue;
      for (const q of byBlock[y * nx + x]) if (same(p, q)) peaks[find(q.idx)].parent = find(p.idx);
    }
    const groups = new Map();
    peaks.forEach((p, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p); });
    const patches = [], used = new Set();
    for (const L of groups.values()) {
      const blocks = new Set(L.map(p => p.b)), snr = quantile(L.map(p => p.snr), 0.5);
      if (blocks.size < MIN_BLOCKS || snr < MIN_SNR) continue;
      // Average the position with a common sign (a spot and its mirror image are the same pattern).
      const ref = L.reduce((a, p) => p.pow > a.pow ? p : a); let sw = 0, fx = 0, fy = 0, sc = 0;
      const sign = p => p.fx * ref.fx + p.fy * ref.fy < 0 ? -1 : 1;
      for (const p of L) { const v = sign(p) * p.pow; sw += p.pow; fx += v * p.fx; fy += v * p.fy; }
      fx /= sw; fy /= sw;
      for (const p of L) sc += (sign(p) * p.fx - fx) ** 2 + (sign(p) * p.fy - fy) ** 2;
      if (Math.sqrt(sc / L.length) > MAX_SCATTER || jpeg(fx, fy) || jpeg(fy, fx)) continue;
      patches.push({ fx: fx / N, fy: fy / N, blocks, peaks: L, sure: blocks.size >= SURE_BLOCKS && snr >= SURE_SNR });
      for (const b of blocks) used.add(b);
    }
    // Ordinary (no-fringe) power at each distance from the centre, from the quieter windows.
    const floor = rings.map(a => quantile(a, 0.3));
    return { patches, score: used.size / (nx * ny), floor, nx, ny };
  }

  /* Do the striped patches look darker than what is around them? True for metal particles in bright-field
     HRTEM. In dark-field STEM (HAADF) crystals are brighter, and there the stripes often belong to the
     support, so Auto stays off. `smooth` is the image with the stripes blurred away. */
  function patchesDarker(smooth, w, h, found) {
    const { nx, ny, patches } = found, inP = new Uint8Array(nx * ny);
    for (const p of patches) for (const b of p.blocks) inP[b] = 1;
    const val = b => smooth[(Math.floor(b / nx) * HOP + HALF) * w + (b % nx) * HOP + HALF];
    let votes = 0;
    for (const p of patches) {
      let a = 0; const around = [];
      for (const b of p.blocks) a += val(b);
      const xs = [], ys = []; for (const b of p.blocks) { xs.push(b % nx); ys.push(Math.floor(b / nx)); }
      const x0 = Math.max(0, Math.min(...xs) - 4), x1 = Math.min(nx - 1, Math.max(...xs) + 4), y0 = Math.max(0, Math.min(...ys) - 4), y1 = Math.min(ny - 1, Math.max(...ys) + 4);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (!inP[y * nx + x]) around.push(val(y * nx + x));
      if (around.length) votes += (a / p.blocks.size < quantile(around, 0.5) ? 1 : -1) * p.blocks.size;
    }
    return votes > 0;
  }

  /* Step 2: turn patches into particles. Patches that share most of their windows are different plane sets of
     one crystal, so they are pooled. For each crystal, measure at every pixel how strongly its stripes are
     present (multiply by the matching wave, blur, take the size of the result: a lock-in amplifier in 2-D),
     subtract what noise alone would give, and outline the region where the strength stays above `edge` x its
     typical value inside. Two touching crystals with different stripe directions come out as two particles. */
  function fringeLabels(g, w, h, found, tools, opt) {
    const { blur, label, compact } = tools;   // image helpers from analysis.js
    const edge = (opt && opt.edge) || 0.3, n = w * h, L = found.patches, group = L.map((_, i) => i);
    const root = i => { while (group[i] !== i) i = group[i]; return i; };
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      let c = 0; for (const b of L[i].blocks) if (L[j].blocks.has(b)) c++;
      if (c >= 0.5 * Math.min(L[i].blocks.size, L[j].blocks.size)) group[root(j)] = root(i);
    }
    const crystals = new Map();
    L.forEach((p, i) => { const r = root(i); if (!crystals.has(r)) crystals.set(r, []); crystals.get(r).push(p); });
    const labels = new Int32Array(n), strength = new Float32Array(n), spacings = [];
    let id = 0;
    for (const ps of crystals.values()) {
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (const p of ps) for (const q of p.peaks) {
        x0 = Math.min(x0, q.bx * HOP); y0 = Math.min(y0, q.by * HOP); x1 = Math.max(x1, q.bx * HOP + N); y1 = Math.max(y1, q.by * HOP + N);
      }
      x0 = Math.max(0, x0 - 16); y0 = Math.max(0, y0 - 16); x1 = Math.min(w, x1 + 16); y1 = Math.min(h, y1 + 16);
      const bw = x1 - x0, bh = y1 - y0, bn = bw * bh, tot = new Float32Array(bn);
      let noise = 0;
      const local = new Float32Array(bn);
      let mean = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) mean += local[y * bw + x] = g[(y0 + y) * w + x0 + x];
      mean /= bn;
      const longest = Math.max(...ps.map(p => 1 / Math.hypot(p.fx, p.fy)));
      const sigma = Math.max(4, 0.8 * longest);
      for (const p of ps) {
        const re = new Float32Array(bn), im = new Float32Array(bn);
        for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
          const i = y * bw + x, a = 2 * Math.PI * (p.fx * x + p.fy * y), v = local[i] - mean;
          re[i] = v * Math.cos(a); im[i] = v * Math.sin(a);
        }
        const R = blur(re, bw, bh, sigma), I = blur(im, bw, bh, sigma);
        for (let i = 0; i < bn; i++) tot[i] += R[i] * R[i] + I[i] * I[i];
        noise += found.floor[Math.min(HALF, Math.round(N * Math.hypot(p.fx, p.fy)))] / WIN2 / (4 * Math.PI * sigma * sigma);
      }
      for (let i = 0; i < bn; i++) tot[i] = Math.sqrt(Math.max(0, tot[i] - noise));
      // Typical strength inside: the windows' centres.
      const inside = [];
      for (const p of ps) for (const q of p.peaks) if (q.snr >= MIN_SNR) inside.push(tot[(q.by * HOP + HALF - y0) * bw + q.bx * HOP + HALF - x0]);
      const typical = quantile(inside, 0.75), cut = Math.max(edge * typical, 2 * Math.sqrt(noise));
      if (!(typical > cut)) continue;
      // One clean outline per crystal: smooth the mask, keep the connected piece that holds most of the
      // strong windows, fill its holes. Drop it if the result is ragged or stringy, which means the stripes
      // belong to the support (graphitic carbon) or to noise rather than to a compact particle.
      const m = new Float32Array(bn); for (let i = 0; i < bn; i++) m[i] = tot[i] >= cut ? 1 : 0;
      const ms = blur(m, bw, bh, sigma), on = new Uint8Array(bn); for (let i = 0; i < bn; i++) on[i] = ms[i] >= 0.5 ? 1 : 0;
      const cc = label(on, bw, bh), votes = new Map();
      for (const p of ps) for (const q of p.peaks) {
        const l = cc.labels[(q.by * HOP + HALF - y0) * bw + q.bx * HOP + HALF - x0];
        if (l) votes.set(l, (votes.get(l) || 0) + 1);
      }
      if (!votes.size) continue;
      const best = [...votes].reduce((u, v) => v[1] > u[1] ? v : u)[0], off = new Uint8Array(bn);
      for (let i = 0; i < bn; i++) off[i] = cc.labels[i] === best ? 0 : 1;
      const bg = label(off, bw, bh), open = new Uint8Array(bg.n + 1);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (!x || !y || x === bw - 1 || y === bh - 1) open[bg.labels[y * bw + x]] = 1;
      // A pattern that reaches the edge of its search box (other than the image edge) has no outline of its own.
      const part = new Int32Array(bn); let spill = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const i = y * bw + x; if (off[i] && open[bg.labels[i]]) continue;
        part[i] = 1;
        if ((!x && x0) || (!y && y0) || (x === bw - 1 && x1 < w) || (y === bh - 1 && y1 < h)) spill++;
      }
      if (spill > 5 || !compact(part, bw, bh)) continue;
      id++;
      for (let i = 0; i < bn; i++) if (part[i]) {
        const x = i % bw, q = (y0 + (i - x) / bw) * w + x0 + x, v = tot[i] / typical + 1e-6;
        if (v > strength[q]) { strength[q] = v; labels[q] = id; }
      }
      spacings[id] = longest;
    }
    return { labels, n: id, spacings };
  }

  const enough = found => found.patches.filter(p => p.sure).length >= SURE_PATCHES;

  const api = { findPatches, enough, patchesDarker, fringeLabels };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TallygrainFringes = api;
})(typeof window !== 'undefined' ? window : this);
