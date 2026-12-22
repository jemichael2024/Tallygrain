/* Tallygrain analysis core: threshold segmentation + per-particle measurements.
   Pure functions, no DOM. Works in the browser (window.TallygrainAnalysis) and in Node (module.exports). */
(function (root) {
  'use strict';
  const Fringes = typeof module !== 'undefined' && module.exports ? require('./fringes.js') : root.TallygrainFringes;

  // Below this many pixels, pixelation makes solidity too noisy to judge shape.
  const SOLIDITY_MIN_AREA = 100;

  function toGray(rgba, n) {
    const g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2];
    return g;
  }

  // 3x3 box blur to suppress pixel noise before thresholding.
  function blur3(src, w, h) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            s += src[yy * w + xx]; c++;
          }
        }
        out[y * w + x] = s / c;
      }
    }
    return out;
  }

  function autoBgCell(w, hEff) { return Math.max(24, Math.round(Math.min(w, hEff) / 10)); }

  /* Background flattening. Split the image into cells, estimate the background level in each from a
     percentile of its pixels (the dark end when particles are bright, the bright end when they are dark,
     so particles inside a cell barely move it), smooth that coarse map with a 3x3 median then a 3x3 mean,
     interpolate it back to full size, and subtract it. Removes slow brightness gradients (uneven
     illumination, thickness changes in the support film) that defeat a single global threshold. */
  function flattenBackground(img, w, h, hEff, cell, bright) {
    cell = Math.max(8, Math.round(cell));
    const gx = Math.ceil(w / cell), gy = Math.ceil(hEff / cell), grid = new Float64Array(gx * gy);
    const pct = bright ? 0.2 : 0.8, step = Math.max(1, Math.floor(cell / 24));
    const vals = [];
    for (let j = 0; j < gy; j++) {
      for (let i = 0; i < gx; i++) {
        vals.length = 0;
        const x0 = i * cell, y0 = j * cell, x1 = Math.min(w, x0 + cell), y1 = Math.min(hEff, y0 + cell);
        for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) vals.push(img[y * w + x]);
        vals.sort((a, b) => a - b);
        grid[j * gx + i] = vals[Math.min(vals.length - 1, Math.floor(pct * (vals.length - 1)))];
      }
    }
    const smooth = (src, med) => {
      const out = new Float64Array(src.length), nb = [];
      for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
        nb.length = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj; if (ii >= 0 && jj >= 0 && ii < gx && jj < gy) nb.push(src[jj * gx + ii]);
        }
        if (med) { nb.sort((a, b) => a - b); out[j * gx + i] = nb[nb.length >> 1]; }
        else out[j * gx + i] = nb.reduce((a, b) => a + b, 0) / nb.length;
      }
      return out;
    };
    const bg = smooth(smooth(grid, true), false);
    let mean = 0; for (const v of bg) mean += v; mean /= bg.length;
    const out = new Float32Array(img.length);
    out.set(img);
    for (let y = 0; y < hEff; y++) {
      const fy = Math.min(gy - 1, Math.max(0, (y + 0.5) / cell - 0.5)), j0 = Math.floor(fy), j1 = Math.min(gy - 1, j0 + 1), ty = fy - j0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(gx - 1, Math.max(0, (x + 0.5) / cell - 0.5)), i0 = Math.floor(fx), i1 = Math.min(gx - 1, i0 + 1), tx = fx - i0;
        const b = (bg[j0 * gx + i0] * (1 - tx) + bg[j0 * gx + i1] * tx) * (1 - ty) + (bg[j1 * gx + i0] * (1 - tx) + bg[j1 * gx + i1] * tx) * ty;
        out[y * w + x] = img[y * w + x] - b + mean;
      }
    }
    return out;
  }

  // Fast blur: three passes of a running-sum box filter approximate a Gaussian of the given sigma (px).
  // Cost does not grow with sigma, so large background scales stay cheap. Edges are clamped.
  function boxBlurGauss(src, w, h, sigma) {
    const r = Math.max(0, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));  // 3 boxes of width 2r+1 ~ variance sigma^2
    let a = Float32Array.from(src);
    if (!r) return a;
    const b = new Float32Array(w * h), norm = 1 / (2 * r + 1);
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < h; y++) {          // horizontal
        const o = y * w; let s = 0;
        for (let i = -r; i <= r; i++) s += a[o + Math.min(w - 1, Math.max(0, i))];
        for (let x = 0; x < w; x++) {
          b[o + x] = s * norm;
          s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < w; x++) {          // vertical
        let s = 0;
        for (let i = -r; i <= r; i++) s += b[Math.min(h - 1, Math.max(0, i)) * w + x];
        for (let y = 0; y < h; y++) {
          a[y * w + x] = s * norm;
          s += b[Math.min(h - 1, y + r + 1) * w + x] - b[Math.max(0, y - r) * w + x];
        }
      }
    }
    return a;
  }

  /* How grainy is the image? Fine-scale texture (residual after a 2 px blur, averaged over 8 px) at the
     75th percentile, divided by the contrast between the two Otsu classes of the lightly blurred image.
     Clean films (bright-field gold, most HAADF) score below ~0.15; amorphous carbon and other textured
     supports in bright field score above ~0.2. */
  function textureScore(gray, w, hEff) {
    const n = w * hEff, g = gray.subarray(0, n);
    const g2 = boxBlurGauss(g, w, hEff, 2), f = new Float32Array(n);
    for (let i = 0; i < n; i++) { const d = g[i] - g2[i]; f[i] = d * d; }
    const E = boxBlurGauss(f, w, hEff, 8);
    const step = Math.max(1, Math.floor(n / 200000)), e = [];
    for (let i = 0; i < n; i += step) e.push(Math.sqrt(Math.max(0, E[i])));
    e.sort((a, b) => a - b);
    const thr = otsu(g2, n);
    let s0 = 0, n0 = 0, s1 = 0, n1 = 0;
    for (let i = 0; i < n; i++) { if (g2[i] > thr) { s1 += g2[i]; n1++; } else { s0 += g2[i]; n0++; } }
    const contrast = (n1 && n0) ? s1 / n1 - s0 / n0 : 0;
    const p75 = e[Math.floor(0.75 * (e.length - 1))] || 0;
    return { score: contrast > 1 ? p75 / contrast : 0, energy: E, p75 };
  }
  const TEXTURE_CUTOFF = 0.2;

  function median(arr) { const a = Array.from(arr).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : 0; }

  /* Mask for particles on a textured support (e.g. Pt on amorphous carbon, bright field).
     A global threshold fails there: the carbon's grain is as dark as the particles pixel-for-pixel, and
     thick carbon or the vacuum edge shifts the brightness. Instead we ask, for every spot, "is this
     clearly darker (or brighter) than the support right around it, by more than the grain itself?":
       1. Smooth the image enough to wash out the grain but not the particles (Gaussian, sigma ~2 px).
       2. Find the support: skip vacuum / empty areas, which have almost no fine texture.
       3. Estimate the local support level from support pixels only (a wide, masked blur), so the vacuum
          edge and thick regions do not bias it. Repeat once with likely particles left out.
       4. Residual = how much darker than the local support each pixel is. Measure the grain's own
          spread of that residual (robust, from the median absolute deviation).
       5. Keep regions that reach a strong residual somewhere (seed: k_hi x grain) and grow them while
          they stay above a weak level (k_lo x grain). This is hysteresis thresholding.
       6. Trim each region to its half-maximum contour, the usual edge definition for a blurred blob,
          so the size does not depend on k_lo.
     Returns { mask, resid, noise, seeds }. */
  function texturedMask(gray, w, hEff, bright, tex, opt) {
    const n = w * hEff;
    const sig = opt.smooth || 2, kHi = opt.kHi || 3, kLo = opt.kLo || 1.5;
    const p = new Float32Array(n);
    for (let i = 0; i < n; i++) p[i] = bright ? gray[i] : 255 - gray[i];   // particles positive
    const S = boxBlurGauss(p, w, hEff, sig);
    // Support = pixels with real fine texture nearby. Vacuum and blank film are smooth.
    const sup = new Uint8Array(n), eRef = tex.p75;
    for (let i = 0; i < n; i++) sup[i] = Math.sqrt(Math.max(0, tex.energy[i])) > 0.35 * eRef ? 1 : 0;
    const sigB = opt.bgSigma || Math.max(12, Math.min(w, hEff) / 30);
    const bgFrom = keep => {
      const num = new Float32Array(n), den = new Float32Array(n);
      for (let i = 0; i < n; i++) if (keep[i]) { num[i] = S[i]; den[i] = 1; }
      const bn = boxBlurGauss(num, w, hEff, sigB), bd = boxBlurGauss(den, w, hEff, sigB);
      const B = new Float32Array(n);
      for (let i = 0; i < n; i++) B[i] = bd[i] > 0.02 ? bn[i] / bd[i] : S[i];
      return B;
    };
    let B = bgFrom(sup), r = new Float32Array(n);
    const noiseOf = () => {
      const v = []; const step = Math.max(1, Math.floor(n / 200000));
      for (let i = 0; i < n; i += step) if (sup[i]) v.push(r[i]);
      const m = median(v);
      return 1.4826 * median(v.map(x => Math.abs(x - m))) + 1e-3;
    };
    for (let i = 0; i < n; i++) r[i] = S[i] - B[i];
    let noise = noiseOf();
    // Second pass: leave out likely particles (and a margin) when estimating the support level.
    const cand = new Uint8Array(n);
    for (let i = 0; i < n; i++) cand[i] = r[i] > 2 * noise ? 1 : 0;
    const candW = boxBlurGauss(cand, w, hEff, 2);
    const keep = new Uint8Array(n);
    for (let i = 0; i < n; i++) keep[i] = sup[i] && candW[i] < 0.05 ? 1 : 0;
    B = bgFrom(keep);
    for (let i = 0; i < n; i++) r[i] = S[i] - B[i];
    noise = noiseOf();
    // Hysteresis, restricted to pixels on or next to the support.
    const supNear = boxBlurGauss(sup, w, hEff, 3);
    const weak = new Uint8Array(n);
    for (let i = 0; i < n; i++) weak[i] = r[i] > kLo * noise && supNear[i] > 0.2 ? 1 : 0;
    const cc = labelComponents(weak, w, hEff);
    const peak = new Float32Array(cc.n + 1);
    for (let i = 0; i < n; i++) { const l = cc.labels[i]; if (l && r[i] > peak[l]) peak[l] = r[i]; }
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const l = cc.labels[i];
      if (l && peak[l] >= kHi * noise && r[i] >= Math.max(kLo * noise, 0.5 * peak[l])) mask[i] = 1;
    }
    // Smooth the outlines: the grain makes the half-maximum contour ragged, which would wrongly mark
    // round particles as "clusters" by their solidity. Blur the mask a little and cut it at 50%.
    const mb = boxBlurGauss(mask, w, hEff, opt.edgeSmooth || 2.5);
    for (let i = 0; i < n; i++) mask[i] = mb[i] >= 0.5 ? 1 : 0;
    // Particle centres for the watershed: local maxima of the residual. Two maxima in one region stay
    // separate only if the residual dips clearly between them (by max(2 x grain, 30% of the weaker peak));
    // otherwise they are bumps of the grain on one particle. This stops one particle being cut in two.
    const seeds = new Float32Array(n), maxima = [];
    for (let y = 1; y < hEff - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; if (!mask[i]) continue;
      const v = r[i]; let isMax = true;
      for (let dy = -2; dy <= 2 && isMax; dy++) { const yy = y + dy; if (yy < 0 || yy >= hEff) continue;
        for (let dx = -2; dx <= 2; dx++) { const xx = x + dx; if (xx < 0 || xx >= w || (!dx && !dy)) continue;
          const q = yy * w + xx; if (r[q] > v || (r[q] === v && q < i)) { isMax = false; break; } } }
      if (isMax) maxima.push(i);
    }
    maxima.sort((a, b) => r[b] - r[a]);
    const acc = [];
    for (const qi of maxima) {
      const qx = qi % w, qy = (qi - qx) / w, lq = cc.labels[qi];
      let ok = true;
      for (const pi of acc) {
        if (cc.labels[pi] !== lq) continue;
        const px = pi % w, py = (pi - px) / w, L = Math.ceil(Math.hypot(qx - px, qy - py));
        let lo = Infinity;
        for (let t = 1; t < L; t++) { const xx = Math.round(px + (qx - px) * t / L), yy = Math.round(py + (qy - py) * t / L); lo = Math.min(lo, r[yy * w + xx]); }
        const h = Math.max(2 * noise, 0.3 * r[qi]);
        if (!(lo < r[qi] - h)) { ok = false; break; }
      }
      if (ok) { acc.push(qi); seeds[qi] = 1; }
    }
    return { mask, resid: r, noise, seeds };
  }

  // Share of its convex hull that region `id` fills, plus its aspect ratio (box = [x0, y0, x1, y1], inclusive).
  function outlineShape(lab, w, id, box) {
    const [x0, y0, x1, y1] = box, bw = x1 - x0 + 1, bh = y1 - y0 + 1, one = new Int32Array(bw * bh), pts = [];
    for (let y = 0; y < bh; y++) {
      let a = -1, b = -1;
      for (let x = 0; x < bw; x++) if (lab[(y0 + y) * w + x0 + x] === id) { one[y * bw + x] = 1; if (a < 0) a = x; b = x; }
      if (a >= 0) pts.push([a, y], [b + 1, y], [a, y + 1], [b + 1, y + 1]);
    }
    if (!pts.length) return { solidity: 0, ar: Infinity };
    const c = measure(one, 1, bw, bh)[0];
    return { solidity: c.area / polyArea(convexHull(pts)), ar: c.ar };
  }

  /* Lattice-fringe (HRTEM) mode. Two independent views of each particle are combined:
       dark spots: blur the image just enough to erase the stripes, then find spots darker than the support
                   around them (texturedMask). Sees every particle that is dark enough, striped or not.
       crystals:   patches where one stripe pattern is present (js/fringes.js). Sees crystals even when they
                   are no darker than the carbon.
     Dark spots are the main view, because their edge is the particle's edge; stripes can run a little past
     it (delocalisation) or cover only part of a particle. Crystals then do two jobs:
       join:   dark spots lying inside one crystal are pieces of the same particle;
       rescue: a crystal that dark spots mostly miss becomes a particle of its own. */
  const CRYSTAL_SOLIDITY = 0.88;
  function fringeSegment(gray, w, hEff, bright, tex, found, o) {
    const n = w * hEff, to = Object.assign({}, o.textureOpt || {});
    const compact = (one, bw, bh) => { const s = outlineShape(one, bw, 1, [0, 0, bw - 1, bh - 1]); return s.ar < 2 && s.solidity > CRYSTAL_SOLIDITY; };
    const fr = found.patches.length ? Fringes.fringeLabels(gray, w, hEff, found, { blur: boxBlurGauss, label: labelComponents, compact }) : { labels: new Int32Array(n), n: 0, spacings: [] };
    const spacing = fr.n ? median(fr.spacings.slice(1)) : null;   // px
    // Blur that hides the stripes: about 1.6 x their spacing (5 to 10 px).
    to.smooth = Math.max(5, Math.min(10, 1.6 * (spacing || 5))); to.edgeSmooth = 0.6 * to.smooth;
    const tm = texturedMask(gray, w, hEff, bright, tex, to), cc = labelComponents(tm.mask, w, hEff);
    let dark = cc.labels, nD = cc.n;
    if (o.split) { const ws = watershedSplit(tm.mask, cc.labels, cc.n, w, hEff, hEff, o.splitStrength || 1, tm.seeds); dark = ws.labels; nD = ws.n; }
    growToEdge(dark, nD, tm.resid, tm.noise, w, hEff, to.edgeFrac || 0.2, to.maxGrow || 3, to.growFloor || 1);

    const nF = fr.n, aD = new Int32Array(nD + 1), aF = new Int32Array(nF + 1), cover = new Int32Array(nF + 1), ov = new Map();
    for (let i = 0; i < n; i++) {
      const d = dark[i], f = fr.labels[i]; if (d) aD[d]++; if (f) aF[f]++;
      if (d && f) { cover[f]++; const k = f * (nD + 1) + d; ov.set(k, (ov.get(k) || 0) + 1); }
    }
    // Spots narrower than about four blur widths cannot be told from carbon speckle at this blur.
    const minArea = Math.PI * (2 * to.smooth) ** 2, owner = new Int32Array(nD + 1);  // owner: crystal a dark spot lies inside
    for (const [k, v] of ov) { const f = Math.floor(k / (nD + 1)), d = k % (nD + 1); if (v > 0.6 * aD[d]) owner[d] = f; }
    const idD = new Int32Array(nD + 1), idF = new Int32Array(nF + 1), rescued = new Uint8Array(nF + 1);
    // A dark spot with no stripes to back it up has to stand out more (one grain unit).
    const peak = new Float32Array(nD + 1), kPlain = (to.kHi || 3) + 1;
    for (let i = 0; i < n; i++) { const d = dark[i]; if (d && tm.resid[i] > peak[d]) peak[d] = tm.resid[i]; }
    let id = 0;
    for (let f = 1; f <= nF; f++) if (cover[f] < 0.5 * aF[f]) { rescued[f] = 1; idF[f] = ++id; }
    for (let d = 1; d <= nD; d++) {
      if (!aD[d]) continue;
      const f = owner[d];
      if (f) idD[d] = idF[f] || (idF[f] = ++id);
      else if (aD[d] >= minArea && peak[d] >= kPlain * tm.noise) idD[d] = ++id;
    }
    // Pixels: dark spots first; a crystal's own pixels fill in around the spots it owns.
    const labels = new Int32Array(n);
    for (let i = 0; i < n; i++) labels[i] = idD[dark[i]] || idF[fr.labels[i]];
    // Stripes that leak past the edge of a dark particle leave a crescent next to it, not a particle: drop it.
    const drop = new Uint8Array(id + 1), comps = measure(labels, id, w, hEff);
    for (let f = 1; f <= nF; f++) if (rescued[f]) {
      const c = comps[idF[f] - 1], s = c.area ? outlineShape(labels, w, c.id, c.bbox) : null;
      if (!s || s.ar >= 2 || s.solidity <= CRYSTAL_SOLIDITY) drop[c.id] = 1;
    }
    for (const c of comps) if (c.area < minArea) drop[c.id] = 1;   // leftovers of joined or overlapping crystals
    // Close the gaps in the numbering while dropping.
    const renum = new Int32Array(id + 1); let kept = 0;
    for (let k = 1; k <= id; k++) if (!drop[k]) renum[k] = ++kept;
    for (let i = 0; i < n; i++) labels[i] = renum[labels[i]];
    id = kept;
    fillHoles(labels, id, w, hEff);
    return { labels, n: id, noise: tm.noise, spacing, smooth: to.smooth };
  }
  // Is this a bright-field HRTEM image, with crystals showing lattice fringes? The search takes about a second
  // on a large image, so the answer is kept for as long as the image is.
  const fringeCache = new WeakMap();
  function detectFringes(rgba, w, h, cropPct, gray) {
    const hEff = Math.max(1, Math.floor(h * (1 - Math.max(0, Math.min(40, cropPct || 0)) / 100))), hit = fringeCache.get(rgba);
    if (hit && hit.hEff === hEff && hit.w === w) return hit;
    const g = gray || toGray(rgba, w * h), found = Fringes.findPatches(g, w, hEff);
    const res = { found, score: found.score, hEff, w, hrtem: Fringes.enough(found) && Fringes.patchesDarker(boxBlurGauss(g.subarray(0, w * hEff), w, hEff, 8), w, hEff, found) };
    fringeCache.set(rgba, res);
    return res;
  }

  // Background pockets enclosed by a single region become part of it.
  function fillHoles(labels, nLab, w, h) {
    const n = w * h, off = new Uint8Array(n); for (let i = 0; i < n; i++) off[i] = labels[i] ? 0 : 1;
    const bg = labelComponents(off, w, h), ring = new Int32Array(bg.n + 1);   // 0 unseen, id, or -1 = open / several
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, b = bg.labels[i]; if (!b || ring[b] === -1) continue;
      if (!x || !y || x === w - 1 || y === h - 1) { ring[b] = -1; continue; }
      for (const q of [i - 1, i + 1, i - w, i + w]) if (labels[q]) { if (!ring[b]) ring[b] = labels[q]; else if (ring[b] !== labels[q]) { ring[b] = -1; break; } }
    }
    for (let i = 0; i < n; i++) { const b = bg.labels[i]; if (b && ring[b] > 0) labels[i] = ring[b]; }
  }

  // Otsu's method: threshold that maximises between-class variance.
  function otsu(img, count) {
    const hist = new Float64Array(256);
    for (let i = 0; i < count; i++) hist[Math.max(0, Math.min(255, Math.round(img[i])))]++;
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sB = 0, wB = 0, best = -1, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = count - wB; if (!wF) break;
      sB += t * hist[t];
      const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = t; }
    }
    return thr;
  }

  function labelComponents(mask, w, hEff) {
    const n = w * hEff, labels = new Int32Array(mask.length), stack = new Int32Array(n);
    let id = 0;
    for (let i = 0; i < n; i++) {
      if (!mask[i] || labels[i]) continue;
      id++; let sp = 0; stack[sp++] = i; labels[i] = id;
      while (sp) {
        const p = stack[--sp], x = p % w, y = (p - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= hEff) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (mask[q] && !labels[q]) { labels[q] = id; stack[sp++] = q; }
          }
        }
      }
    }
    return { labels, n: id };
  }

  // Exact Euclidean distance transform (Felzenszwalb & Huttenlocher): distance from each
  // foreground pixel to the nearest background pixel. Returns distances in px.
  function distanceTransform(mask, w, hEff) {
    const BIG = 1e12, n = w * hEff, f = new Float64Array(n);
    for (let i = 0; i < n; i++) f[i] = mask[i] ? BIG : 0;
    const len = Math.max(w, hEff), g = new Float64Array(len), d = new Float64Array(len);
    const v = new Int32Array(len), z = new Float64Array(len + 1);
    function pass(m) {
      const sep = (q, r) => ((g[q] + q * q) - (g[r] + r * r)) / (2 * q - 2 * r);
      let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
      for (let q = 1; q < m; q++) {
        let s = sep(q, v[k]);
        while (s <= z[k]) { k--; s = sep(q, v[k]); }
        k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
      }
      k = 0;
      for (let q = 0; q < m; q++) { while (z[k + 1] < q) k++; const t = q - v[k]; d[q] = t * t + g[v[k]]; }
    }
    for (let x = 0; x < w; x++) { for (let y = 0; y < hEff; y++) g[y] = f[y * w + x]; pass(hEff); for (let y = 0; y < hEff; y++) f[y * w + x] = d[y]; }
    for (let y = 0; y < hEff; y++) { for (let x = 0; x < w; x++) g[x] = f[y * w + x]; pass(w); for (let x = 0; x < w; x++) f[y * w + x] = Math.sqrt(d[x]); }
    return f;
  }

  /* Marker-controlled watershed on the distance transform.
     Markers are distance-transform peaks (roughly particle centres). A weaker peak is dropped when it
     lies within strength x (radius of a stronger peak) of that peak, so one particle keeps one marker
     while two touching particles (centres about 2 radii apart) keep two. Pixels are then flooded from
     the markers in order of decreasing distance, which places the cut at the neck between particles. */
  function watershedSplit(mask, ccLabels, nCC, w, h, hEff, strength, seeds) {
    const n = w * hEff, dt = distanceTransform(mask, w, hEff);
    const markers = new Int32Array(mask.length);
    const kept = new Map(); // cc label -> accepted peaks
    let id = 0;
    if (seeds) {
      // Model-predicted particle cores: each connected core blob inside the mask becomes one marker.
      const seedMask = new Uint8Array(mask.length);
      for (let i = 0; i < n; i++) seedMask[i] = mask[i] && seeds[i] > 0.5 ? 1 : 0;
      const sc = labelComponents(seedMask, w, hEff);
      for (let i = 0; i < n; i++) if (sc.labels[i]) { markers[i] = sc.labels[i]; kept.set(ccLabels[i], true); }
      id = sc.n;
    }
    const peaks = [];
    for (let y = 0; y < hEff; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, v = dt[i];
        if (seeds || !mask[i] || v < 1.4) continue;
        let isMax = true;
        for (let dy = -1; dy <= 1 && isMax; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= hEff) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w || (!dx && !dy)) continue;
            if (dt[yy * w + xx] > v) { isMax = false; break; }
          }
        }
        if (isMax) peaks.push(i);
      }
    }
    peaks.sort((a, b) => dt[b] - dt[a]);
    for (const p of (seeds ? [] : peaks)) {
      const c = ccLabels[p], px = p % w, py = (p - px) / w;
      const list = kept.get(c) || [];
      let ok = true;
      for (const q of list) {
        const qx = q % w, qy = (q - qx) / w;
        if (Math.hypot(px - qx, py - qy) < strength * dt[q]) { ok = false; break; }
      }
      if (!ok) continue;
      list.push(p); kept.set(c, list); markers[p] = ++id;
    }
    // Regions with no peak (thin or tiny) keep one marker at their deepest pixel.
    const best = new Int32Array(nCC + 1).fill(-1);
    for (let i = 0; i < n; i++) { const c = ccLabels[i]; if (c && !kept.has(c) && (best[c] < 0 || dt[i] > dt[best[c]])) best[c] = i; }
    for (let c = 1; c <= nCC; c++) if (best[c] >= 0) markers[best[c]] = ++id;

    // Priority flood (max-heap on distance).
    const out = new Int32Array(mask.length), heapI = new Int32Array(n), heapP = new Float64Array(n);
    let hs = 0;
    const push = (i, pr) => { let k = hs++; while (k > 0) { const pa = (k - 1) >> 1; if (heapP[pa] >= pr) break; heapI[k] = heapI[pa]; heapP[k] = heapP[pa]; k = pa; } heapI[k] = i; heapP[k] = pr; };
    const pop = () => {
      const top = heapI[0], li = heapI[--hs], lp = heapP[hs]; let k = 0;
      for (;;) { let c = 2 * k + 1; if (c >= hs) break; if (c + 1 < hs && heapP[c + 1] > heapP[c]) c++; if (heapP[c] <= lp) break; heapI[k] = heapI[c]; heapP[k] = heapP[c]; k = c; }
      heapI[k] = li; heapP[k] = lp; return top;
    };
    const queued = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (markers[i]) { out[i] = markers[i]; queued[i] = 1; push(i, dt[i]); }
    while (hs) {
      const p = pop(), x = p % w, y = (p - x) / w, L = out[p];
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= hEff) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] && !queued[q] && ccLabels[q] === ccLabels[p]) { out[q] = L; queued[q] = 1; push(q, dt[q]); }
        }
      }
    }
    return { labels: out, n: id };
  }

  /* Textured mode: the detection outline (half-maximum of the smoothed contrast) sits inside the edge a
     person would draw, which is where the particle fades into the support. Grow each region outward, one
     pixel ring at a time, into pixels still darker than the support by at least `frac` of that region's
     peak contrast (and by at least 1 x grain), never into another region, and by at most `maxGrow` rings
     plus half the region's own radius. Done after splitting, so neighbours keep their own pixels. */
  function growToEdge(labels, nLab, resid, noise, w, hEff, frac, maxGrow, floorK) {
    const n = w * hEff, peak = new Float32Array(nLab + 1), area = new Int32Array(nLab + 1);
    for (let i = 0; i < n; i++) { const l = labels[i]; if (l) { area[l]++; if (resid[i] > peak[l]) peak[l] = resid[i]; } }
    const limit = new Float32Array(nLab + 1), rings = new Int32Array(nLab + 1);
    for (let l = 1; l <= nLab; l++) { limit[l] = Math.max(floorK * noise, frac * peak[l]); rings[l] = Math.round(maxGrow + 0.5 * Math.sqrt(area[l] / Math.PI)); }
    let front = [];
    for (let i = 0; i < n; i++) if (labels[i]) front.push(i);
    for (let ring = 1; front.length; ring++) {
      const next = [];
      for (const p of front) {
        const L = labels[p]; if (ring > rings[L]) continue;
        const x = p % w, y = (p - x) / w;
        for (let k = 0; k < 4; k++) {
          const xx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), yy = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (xx < 0 || yy < 0 || xx >= w || yy >= hEff) continue;
          const q = yy * w + xx;
          if (!labels[q] && resid[q] >= limit[L]) { labels[q] = L; next.push(q); }
        }
      }
      front = next;
    }
  }

  function measure(labels, nLab, w, hEff) {
    const A = new Float64Array(nLab + 1), SX = new Float64Array(nLab + 1), SY = new Float64Array(nLab + 1);
    const SXX = new Float64Array(nLab + 1), SYY = new Float64Array(nLab + 1), SXY = new Float64Array(nLab + 1);
    const X0 = new Int32Array(nLab + 1).fill(w), Y0 = new Int32Array(nLab + 1).fill(hEff), X1 = new Int32Array(nLab + 1), Y1 = new Int32Array(nLab + 1);
    const E = new Uint8Array(nLab + 1);
    for (let y = 0; y < hEff; y++) {
      for (let x = 0; x < w; x++) {
        const l = labels[y * w + x]; if (!l) continue;
        A[l]++; SX[l] += x; SY[l] += y; SXX[l] += x * x; SYY[l] += y * y; SXY[l] += x * y;
        if (x < X0[l]) X0[l] = x; if (x > X1[l]) X1[l] = x; if (y < Y0[l]) Y0[l] = y; if (y > Y1[l]) Y1[l] = y;
        if (x === 0 || y === 0 || x === w - 1 || y === hEff - 1) E[l] = 1;
      }
    }
    const comps = [];
    for (let l = 1; l <= nLab; l++) {
      const a = A[l] || 1, mx = SX[l] / a, my = SY[l] / a;
      const cxx = SXX[l] / a - mx * mx, cyy = SYY[l] / a - my * my, cxy = SXY[l] / a - mx * my;
      const tr = cxx + cyy, det = cxx * cyy - cxy * cxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
      const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
      comps.push({ id: l, area: A[l], cx: mx, cy: my, ar: Math.sqrt(l1 / l2), edge: !!E[l], bbox: [X0[l], Y0[l], X1[l], Y1[l]], cls: A[l] ? 'ok' : 'small' });
    }
    return comps;
  }

  /* Hand edits on the label image, applied in the order the user made them. Coordinates are working-image px.
     add   { t:'add', pts:[[x,y],...] }  outline drawn by hand: its pixels become a new particle (taking them
           from whatever region was there, so drawing over a bad outline replaces it).
     split { t:'split', a:[x,y], b:[x,y] }  a cut line: every region it crosses is cut along the line and
           each side becomes its own particle; the cut pixels go back to the side they touch.
     merge { t:'merge', a:[x,y], b:[x,y] }  the regions under a and b become one particle.
     Drawn, split and merged particles are forced to count (the user has judged them), so the cluster shape
     rules are skipped for them. Returns { nLab, forced: Map(id -> 'added' | 'split' | 'merged') }. */
  function applyEdits(labels, nLab, w, hEff, edits) {
    const forced = new Map();
    const at = p => {
      const x = Math.round(p[0]), y = Math.round(p[1]);
      return x >= 0 && y >= 0 && x < w && y < hEff ? labels[y * w + x] : 0;
    };
    for (const e of edits) {
      if (e.t === 'add' && e.pts && e.pts.length >= 3) {
        const P = e.pts;
        let x0 = w, y0 = hEff, x1 = -1, y1 = -1;
        for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(w - 1, Math.ceil(x1)); y1 = Math.min(hEff - 1, Math.ceil(y1));
        const id = ++nLab; let cnt = 0;
        for (let y = y0; y <= y1; y++) {
          // Scanline fill: pixel centres inside the polygon (even-odd rule).
          const yc = y + 0.5, xs = [];
          for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
            const [xa, ya] = P[i], [xb, yb] = P[j];
            if ((ya > yc) !== (yb > yc)) xs.push(xa + (yc - ya) * (xb - xa) / (yb - ya));
          }
          xs.sort((a, b) => a - b);
          for (let k = 0; k + 1 < xs.length; k += 2) {
            for (let x = Math.max(x0, Math.ceil(xs[k] - 0.5)); x <= Math.min(x1, Math.floor(xs[k + 1] - 0.5)); x++) { labels[y * w + x] = id; cnt++; }
          }
        }
        if (cnt) forced.set(id, 'added');
      } else if (e.t === 'split') {
        // A cut drawn a little short would leave the region joined, so extend each end of the line
        // straight on while it is still inside a region the line touches.
        let [ax, ay] = e.a, [bx, by] = e.b;
        const len0 = Math.hypot(bx - ax, by - ay); if (len0 < 1) continue;
        const ux = (bx - ax) / len0, uy = (by - ay) / len0, touched = new Set();
        for (let t = 0; t <= len0; t += 0.5) { const L = at([ax + ux * t, ay + uy * t]); if (L) touched.add(L); }
        const extend = (x, y, sx, sy) => {
          for (let k = 0; k < 4 * (w + hEff); k++) { const L = at([x + sx * 0.5, y + sy * 0.5]); if (!L || !touched.has(L)) break; x += sx * 0.5; y += sy * 0.5; }
          return [x + sx, y + sy];
        };
        [ax, ay] = extend(ax, ay, -ux, -uy); [bx, by] = extend(bx, by, ux, uy);
        // Rasterise a 4-connected line (so 8-connected regions are really cut), only through labelled pixels.
        const steps = Math.ceil(2 * Math.max(Math.abs(bx - ax), Math.abs(by - ay))) + 1;
        const cut = new Set(), hit = new Set();
        let px = -1, py = -1;
        const mark = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= hEff) return; const i = y * w + x; if (labels[i]) { cut.add(i); hit.add(labels[i]); } };
        for (let k = 0; k <= steps; k++) {
          const x = Math.floor(ax + (bx - ax) * k / steps), y = Math.floor(ay + (by - ay) * k / steps);
          if (x === px && y === py) continue;
          if (px >= 0 && x !== px && y !== py) mark(x, py);  // diagonal step: add the corner pixel
          mark(x, y); px = x; py = y;
        }
        if (!hit.size) continue;
        const owner = new Map(); for (const i of cut) { owner.set(i, labels[i]); labels[i] = 0; }
        // Re-label each cut region by connectivity: the first piece keeps the id, the others get new ids.
        const seen = new Uint8Array(w * hEff), stack = [], first = new Set(), origin = new Map();
        for (let i = 0; i < w * hEff; i++) {
          const L = labels[i]; if (!L || seen[i] || !hit.has(L)) continue;
          const nid = first.has(L) ? ++nLab : L;
          first.add(L); origin.set(nid, L);
          if (nid !== L || !forced.has(L)) forced.set(nid, forced.get(L) || 'split');
          stack.push(i); seen[i] = 1;
          while (stack.length) {
            const q = stack.pop(), x = q % w, y = (q - x) / w; labels[q] = nid;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= hEff) continue;
              const r = yy * w + xx; if (!seen[r] && labels[r] === L) { seen[r] = 1; stack.push(r); }
            }
          }
        }
        // Give each cut pixel back to a neighbouring piece of the region it came from (so the cut costs no area).
        for (let pass = 0; pass < 2; pass++) for (const [i, L] of owner) {
          if (labels[i]) continue;
          const x = i % w, y = (i - x) / w;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= hEff) continue;
            const r = labels[yy * w + xx];
            if (r && origin.get(r) === L) { labels[i] = r; break; }
          }
        }
      } else if (e.t === 'merge') {
        const la = at(e.a), lb = at(e.b);
        if (!la || !lb || la === lb) continue;
        for (let i = 0; i < w * hEff; i++) if (labels[i] === lb) labels[i] = la;
        forced.delete(lb); forced.set(la, 'merged');
      }
    }
    return { nLab, forced };
  }

  // AI-mode cleanup of the particle mask: (1) fill small enclosed holes (the model sometimes leaves gaps
  // inside pale particles, which would otherwise split them), (2) drop blobs that contain no predicted core
  // (texture specks and fragments rather than particles).
  function cleanMask(mask, core, w, hEff) {
    const n = w * hEff;
    const fgL = labelComponents(mask, w, hEff);
    const areas = new Int32Array(fgL.n + 1), hasCore = new Uint8Array(fgL.n + 1);
    for (let i = 0; i < n; i++) { const l = fgL.labels[i]; if (l) { areas[l]++; if (core[i] > 0.5) hasCore[l] = 1; } }
    const sorted = Array.from(areas.subarray(1)).sort((a, b) => a - b);
    const med = sorted.length ? sorted[sorted.length >> 1] : 0;
    const inv = new Uint8Array(n);
    for (let i = 0; i < n; i++) inv[i] = mask[i] ? 0 : 1;
    const bg = labelComponents(inv, w, hEff);
    const bArea = new Int32Array(bg.n + 1), border = new Uint8Array(bg.n + 1);
    for (let y = 0; y < hEff; y++) for (let x = 0; x < w; x++) {
      const l = bg.labels[y * w + x]; if (!l) continue;
      bArea[l]++; if (x === 0 || y === 0 || x === w - 1 || y === hEff - 1) border[l] = 1;
    }
    const holeMax = Math.max(4, 0.3 * med);
    for (let i = 0; i < n; i++) {
      const b = bg.labels[i];
      if (b && !border[b] && bArea[b] <= holeMax) mask[i] = 1;
      else { const l = fgL.labels[i]; if (l && !hasCore[l]) mask[i] = 0; }
    }
  }

  // The carbon model marks some carbon grain as particles, but with less certainty. Keep only particles whose
  // predicted core peaks at CARBON_MIN_CORE or higher (chosen on training images, see docs/accuracy.md).
  const CARBON_MIN_CORE = 0.95;
  function dropUnsure(labels, nLab, core, n, minCore) {
    const peak = new Float32Array(nLab + 1);
    for (let i = 0; i < n; i++) if (core[i] > peak[labels[i]]) peak[labels[i]] = core[i];
    const id = new Int32Array(nLab + 1); let kept = 0;
    for (let l = 1; l <= nLab; l++) if (peak[l] >= minCore) id[l] = ++kept;
    for (let i = 0; i < n; i++) labels[i] = id[labels[i]];
    return kept;
  }

  // AI mode, first question: dark particles on a grainy support (bright-field Pt/C and the like) go to the
  // "carbon" model. Uses the same texture cut-off that switches threshold mode to its textured method.
  function needsCarbonModel(rgba, w, h, bright, cropPct) {
    if (bright) return false;
    const hEff = Math.max(1, Math.floor(h * (1 - Math.max(0, Math.min(40, cropPct || 0)) / 100)));
    return textureScore(toGray(rgba, w * h), w, hEff).score > TEXTURE_CUTOFF;
  }

  // Everything else: decide per image between the "supported" model (particles on textured catalyst
  // supports) and the "dispersed" model (separate particles on a clean film, e.g. bright-field gold TEM).
  // Pick "dispersed" when it finds no more particle centres than the supported model AND the background
  // (where the supported model sees no particle) has little fine texture. Thresholds were chosen on the
  // benchmark sets in docs/accuracy.md, so treat them as a heuristic, not a law.
  function chooseModel(rgba, w, h, probSup, probDis) {
    const n = w * h, g = toGray(rgba, n);
    const count = core => { const m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = core[i] > 0.5 ? 1 : 0; return labelComponents(m, w, h).n; };
    const nSup = count(probSup.core), nDis = count(probDis.core);
    // Fine texture: residual after a Gaussian blur (sigma 2 px), measured on background pixels, relative to image contrast.
    const r = 6, k = []; let ks = 0;
    for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / 8); k.push(v); ks += v; }
    const tmp = new Float32Array(n), bl = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0; for (let i = -r; i <= r; i++) { const xx = Math.min(w - 1, Math.max(0, x + i)); a += k[i + r] * g[y * w + xx]; } tmp[y * w + x] = a / ks;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0; for (let i = -r; i <= r; i++) { const yy = Math.min(h - 1, Math.max(0, y + i)); a += k[i + r] * tmp[yy * w + x]; } bl[y * w + x] = a / ks;
    }
    let gm = 0; for (let i = 0; i < n; i++) gm += g[i]; gm /= n;
    let gv = 0, hs = 0, hs2 = 0, hn = 0;
    for (let i = 0; i < n; i++) {
      gv += (g[i] - gm) * (g[i] - gm);
      if (probSup.fg[i] < 0.2) { const d = g[i] - bl[i]; hs += d; hs2 += d * d; hn++; }
    }
    const gsd = Math.sqrt(gv / n) + 1e-6;
    const texture = hn ? Math.sqrt(Math.max(0, hs2 / hn - (hs / hn) ** 2)) / gsd : 0;
    const ratio = nDis / Math.max(nSup, 1);
    return { pick: ratio < 1.0 && texture < 0.2 ? 'dispersed' : 'supported', ratio, texture, nSup, nDis };
  }

  /**
   * rgba: Uint8ClampedArray (w*h*4). Options:
   *  nmPerPx, bright (bool), minArea (px), elongMax, solidityMin, cropPct (bottom strip ignored),
   *  threshold (0-255, or null for Otsu), flatten (bool), bgCell (px, background cell size; auto if 0),
   *  prob ({fg, core} Float32Arrays from the segmentation model; replaces thresholding), minCore (0-1: drop AI particles whose core probability peaks lower), split (bool), splitStrength (~0.5-1.5, higher splits less),
   *  texture ('auto' | 'on' | 'off': textured-support mode, auto switches on above TEXTURE_CUTOFF), textureOpt ({ kHi, kLo, smooth, edgeSmooth, bgSigma, edgeFrac, maxGrow, growFloor }),
   *  fringes ('auto' | 'on' | 'off': lattice-fringe mode for HRTEM; auto needs dark particles, texture 'auto' and enough fringes),
   *  excluded: [{x,y}] points the user clicked to exclude.
   */
  function analyze(rgba, w, h, o) {
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const n = w * h;
    const crop = Math.max(0, Math.min(40, o.cropPct || 0));
    const hEff = Math.max(1, Math.floor(h * (1 - crop / 100)));
    const nEff = w * hEff;
    const bright = o.bright !== false;
    const mask = new Uint8Array(n);
    let fg = 0, autoThr = null, thr = null, tex = null, textured = false, noise = null, texSeeds = null, texResid = null, fringe = null, fringeScore = null;
    if (o.prob) {
      // AI mode: the segmentation model's particle probability replaces blur + flatten + threshold.
      for (let i = 0; i < nEff; i++) mask[i] = o.prob.fg[i] > 0.5 ? 1 : 0;
      if (o.cleanup !== false) cleanMask(mask, o.prob.core, w, hEff);
      for (let i = 0; i < nEff; i++) fg += mask[i];
    } else {
      const gray = toGray(rgba, n);
      const mode = o.texture || 'auto';
      const fm = o.fringes || 'auto';
      let useFringes = fm === 'on', found = null;
      if (fm === 'on' || (fm === 'auto' && mode === 'auto' && !bright)) {
        const d = detectFringes(rgba, w, h, crop, gray);
        found = d.found; fringeScore = d.score; useFringes = useFringes || d.hrtem;
      }
      if (mode !== 'off' || useFringes) tex = textureScore(gray, w, hEff);
      textured = !useFringes && (mode === 'on' || (mode === 'auto' && tex.score > TEXTURE_CUTOFF));
      if (useFringes) {
        // Keep the last result: hand edits and size filters re-run analyze() but do not change it.
        const entry = detectFringes(rgba, w, h, crop, gray), key = JSON.stringify([bright, !!o.split, o.splitStrength || 1, o.textureOpt || {}]);
        if (entry.key !== key) { entry.segment = fringeSegment(gray.subarray(0, nEff), w, hEff, bright, tex, found, o); entry.key = key; }
        fringe = entry.segment;
        noise = fringe.noise;
        for (let i = 0; i < nEff; i++) { mask[i] = fringe.labels[i] ? 1 : 0; fg += mask[i]; }
      } else if (textured) {
        const tm = texturedMask(gray, w, hEff, bright, tex, o.textureOpt || {});
        mask.set(tm.mask); noise = tm.noise; texSeeds = tm.seeds; texResid = tm.resid;
        for (let i = 0; i < nEff; i++) fg += mask[i];
      } else {
        let bl = blur3(gray, w, h);
        if (o.flatten) bl = flattenBackground(bl, w, h, hEff, o.bgCell || autoBgCell(w, hEff), bright);
        autoThr = otsu(bl, nEff);
        thr = (o.threshold == null) ? autoThr : o.threshold;
        for (let i = 0; i < nEff; i++) { mask[i] = bright ? (bl[i] > thr) : (bl[i] < thr); fg += mask[i]; }
      }
    }

    // 1) Connected components of the mask, 8-connectivity.
    //    (Fringe mode has already separated and labelled its particles.)
    const cc = fringe ? { labels: new Int32Array(n), n: fringe.n } : labelComponents(mask, w, hEff);
    if (fringe) cc.labels.set(fringe.labels);
    let labels = cc.labels, nLab = cc.n;
    // 2) Optionally split touching particles with a distance-transform watershed.
    let splitCount = 0;
    if (o.split && !fringe) {
      const ws = watershedSplit(mask, cc.labels, cc.n, w, h, hEff, o.splitStrength || 1, (o.prob && o.prob.core) || texSeeds);
      labels = ws.labels; nLab = ws.n; splitCount = ws.n - cc.n;
    }
    if (o.prob && o.minCore) {
      if (labels === cc.labels) labels = Int32Array.from(labels);
      nLab = dropUnsure(labels, nLab, o.prob.core, nEff, o.minCore);
    }
    // 2b) Textured mode: grow the outlines out to where each particle fades into the support.
    if (textured) {
      if (labels === cc.labels) labels = Int32Array.from(labels);
      growToEdge(labels, nLab, texResid, noise, w, hEff, (o.textureOpt && o.textureOpt.edgeFrac) || 0.2, (o.textureOpt && o.textureOpt.maxGrow) || 3, (o.textureOpt && o.textureOpt.growFloor) || 1);
    }
    // 2c) The user's hand edits (draw, split, merge), replayed in order on every run so they survive
    //     setting changes.
    let forced = null;
    if (o.edits && o.edits.length) {
      if (labels === cc.labels) labels = Int32Array.from(labels);
      const ed = applyEdits(labels, nLab, w, hEff, o.edits);
      nLab = ed.nLab; forced = ed.forced;
    }
    // 3) Measure each region: area, centroid, bounding box, edge contact, ellipse aspect ratio.
    const comps = measure(labels, nLab, w, hEff);

    // Solidity = pixel area / convex hull area (hull over the corners of boundary pixels).
    // A lone particle is close to 1; a clump of touching particles has notches and scores lower.
    const corners = comps.map(() => []);
    for (let y = 0; y < hEff; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, l = labels[i]; if (!l) continue;
        if (x === 0 || labels[i - 1] !== l || x === w - 1 || labels[i + 1] !== l || y === 0 || labels[i - w] !== l || y === hEff - 1 || labels[i + w] !== l) {
          corners[l - 1].push([x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]);
        }
      }
    }
    // The same hull gives the Feret (caliper) diameters: the longest and shortest width across the outline,
    // which is what a hand measurement with a line tool approximates.
    comps.forEach((c, k) => {
      const hull = convexHull(corners[k]), ha = polyArea(hull), f = feret(hull);
      c.solidity = ha > 0 ? Math.min(1, c.area / ha) : 1;
      c.feretMax = f.max; c.feretMin = f.min;
    });

    const excluded = o.excluded || [];
    const s = o.nmPerPx > 0 ? o.nmPerPx : 1;
    for (const c of comps) {
      c.dNm = 2 * Math.sqrt(c.area / Math.PI) * s;
      c.areaNm2 = c.area * s * s;
      c.feretMaxNm = c.feretMax * s; c.feretMinNm = c.feretMin * s;
      if (forced && forced.has(c.id)) { c.cls = c.area ? (c.edge ? 'edge' : 'ok') : 'small'; c.edited = forced.get(c.id); continue; }
      if (c.area < (o.minArea || 1)) c.cls = 'small';
      else if (c.edge) c.cls = 'edge';
      else if (c.ar > (o.elongMax || 1.5) || (c.area >= SOLIDITY_MIN_AREA && c.solidity < (o.solidityMin || 0))) c.cls = 'cluster';
    }
    // Burned-in annotations (the scale bar and its label) sitting on the image: not particles.
    for (const b of o.annotBoxes || []) {
      for (const c of comps) {
        const [x0, y0, x1, y1] = c.bbox;
        const touches = x0 <= b.x1 && x1 >= b.x0 && y0 <= b.y1 && y1 >= b.y0;
        const inside = x0 >= b.x0 && x1 <= b.x1 && y0 >= b.y0 && y1 <= b.y1;
        if (c.cls !== 'small' && (b.whole ? touches : inside)) c.cls = 'annot';
      }
    }
    for (const p of excluded) {
      const xi = Math.round(p.x), yi = Math.round(p.y);
      if (xi < 0 || yi < 0 || xi >= w || yi >= hEff) continue;
      const L = labels[yi * w + xi];
      if (L && comps[L - 1].cls !== 'small' && comps[L - 1].cls !== 'annot') comps[L - 1].cls = 'manual';
    }
    // Regions the user kept although the shape rules flagged them as a cluster.
    for (const p of o.included || []) {
      const xi = Math.round(p.x), yi = Math.round(p.y);
      if (xi < 0 || yi < 0 || xi >= w || yi >= hEff) continue;
      const L = labels[yi * w + xi];
      if (L && comps[L - 1].cls === 'cluster') { comps[L - 1].cls = 'ok'; comps[L - 1].kept = true; }
    }

    const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    return { labels, comps, threshold: thr, autoThreshold: autoThr, hEff, splitCount, foreground: fg / nEff, ms: t1 - t0,
      textured, textureScore: tex ? tex.score : null, noise,
      fringes: fringe ? { spacing: fringe.spacing, smooth: fringe.smooth } : null, fringeScore };
  }

  // Convex hull (Andrew's monotone chain), counter-clockwise, no repeated end point.
  function convexHull(pts) {
    if (pts.length < 3) return pts.slice();
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
    for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
  }
  function polyArea(h) {
    if (h.length < 3) return 0;
    let s = 0; for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; s += a[0] * b[1] - b[0] * a[1]; }
    return Math.abs(s) / 2;
  }
  // Feret diameters of a convex polygon. Max: the largest distance between two vertices.
  // Min: the narrowest caliper width, which always lies flush with one hull edge, so for each edge take
  // the farthest vertex from that edge's line and keep the smallest of those widths.
  function feret(h) {
    const n = h.length;
    if (n < 3) return { max: 0, min: 0 };
    let max2 = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = h[i][0] - h[j][0], dy = h[i][1] - h[j][1], d = dx * dx + dy * dy;
      if (d > max2) max2 = d;
    }
    let min = Infinity;
    for (let i = 0; i < n; i++) {
      const a = h[i], b = h[(i + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
      if (!len) continue;
      let far = 0;
      for (const p of h) { const d = Math.abs(ex * (p[1] - a[1]) - ey * (p[0] - a[0])) / len; if (d > far) far = d; }
      if (far < min) min = far;
    }
    return { max: Math.sqrt(max2), min: isFinite(min) ? min : 0 };
  }

  function percentile(sorted, p) {
    if (!sorted.length) return NaN;
    const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }

  // Size measures a report can be based on. Equivalent-circle d suits round particles and matches
  // area-based methods; max Feret is closest to a hand line measurement across the longest axis.
  const SIZE_KEYS = { eq: 'dNm', feretMax: 'feretMaxNm', feretMin: 'feretMinNm' };
  function summarize(comps, measure) {
    const key = SIZE_KEYS[measure] || 'dNm';
    const ok = comps.filter(c => c.cls === 'ok');
    const d = ok.map(c => c[key]).sort((a, b) => a - b), n = d.length;
    const mean = n ? d.reduce((a, b) => a + b, 0) / n : NaN;
    const sd = n > 1 ? Math.sqrt(d.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1)) : NaN;
    const count = k => comps.filter(c => c.cls === k).length;
    return {
      n, mean, sd, cv: sd / mean, d10: percentile(d, 0.1), d50: percentile(d, 0.5), d90: percentile(d, 0.9),
      min: d[0], max: d[n - 1], sorted: d, clusters: count('cluster'), edge: count('edge'), manual: count('manual')
    };
  }

  /* Guess whether particles are brighter or darker than the background (threshold mode only).
     Split the (blurred) image into two classes with Otsu's threshold, then ask which class looks like
     "the background": the background is one big connected sheet, while particles are many separate
     blobs. For each class we take the share of its pixels that sit in its single largest connected
     region. If one class is clearly more connected (shares differ by >= 0.6), it is the background.
     Otherwise (dense packing or a textured support makes both classes connected) we use the skewness
     of the brightness histogram: the background is the big peak and the particles form the long tail,
     so a tail towards bright (positive skew) means bright particles.
     The 0.6 cut-off was picked on the bench test sets (see docs/accuracy.md), so treat it as tuned.
     HRTEM images with lattice fringes skip all this: their stripes swamp both cues, and the fringe check has
     already asked whether the crystals are darker than the support around them.
     Returns { bright, confident, by, giantBright, giantDark, skew }. */
  function detectPolarity(rgba, w, h, cropPct) {
    const crop = Math.max(0, Math.min(40, cropPct || 0));
    const hEff = Math.max(1, Math.floor(h * (1 - crop / 100)));
    if (detectFringes(rgba, w, h, cropPct).hrtem) return { bright: false, confident: true, by: 'fringes' };
    // Work on a copy at most ~512 px wide: polarity does not need full resolution.
    const f = Math.max(1, Math.ceil(Math.max(w, hEff) / 512)), sw = Math.max(1, Math.floor(w / f)), sh = Math.max(1, Math.floor(hEff / f));
    const small = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      let s = 0;
      for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) {
        const i = 4 * ((y * f + dy) * w + (x * f + dx));
        s += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      }
      small[y * sw + x] = s / (f * f);
    }
    const bl = blur3(small, sw, sh), n = sw * sh, thr = otsu(bl, n);
    const giant = isBright => {
      const m = new Uint8Array(n); let cnt = 0;
      for (let i = 0; i < n; i++) { m[i] = isBright ? (bl[i] > thr ? 1 : 0) : (bl[i] > thr ? 0 : 1); cnt += m[i]; }
      if (!cnt) return { share: 0, cnt };
      const cc = labelComponents(m, sw, sh), sizes = new Int32Array(cc.n + 1);
      for (let i = 0; i < n; i++) sizes[cc.labels[i]]++;
      let big = 0; for (let k = 1; k <= cc.n; k++) if (sizes[k] > big) big = sizes[k];
      return { share: big / cnt, cnt };
    };
    const gB = giant(true), gD = giant(false);
    const diff = gD.share - gB.share;   // > 0: the dark class is the connected sheet, so particles are bright
    let mean = 0; for (let i = 0; i < n; i++) mean += bl[i]; mean /= n;
    let m2 = 0, m3 = 0; for (let i = 0; i < n; i++) { const d = bl[i] - mean; m2 += d * d; m3 += d * d * d; }
    m2 /= n; m3 /= n;
    const skew = m2 > 0 ? m3 / Math.pow(m2, 1.5) : 0;
    const byShape = Math.abs(diff) >= 0.6;
    const bright = byShape ? diff > 0 : skew > 0;
    // "confident" = both cues agree, or one of them is strong.
    const confident = (diff > 0) === (skew > 0) || byShape || Math.abs(skew) > 0.5;
    return { bright, confident, by: byShape ? 'shape' : 'skew', giantBright: gB.share, giantDark: gD.share, skew };
  }

  /* Find a microscope info strip (the band of text under the image: magnification, kV, scale bar).
     Such strips are drawn on a flat colour (black, white or grey), so most pixels in each strip row equal
     the row's most common value, and the strip starts with a straight edge across the whole width.
     Walk up from the bottom while rows stay flat in the same colour; the strip counts only if
     (a) it is 1.5-35% of the height, (b) it contains some marks (text or a bar), and (c) the image rows
     just above are mostly NOT that colour (so a black HAADF background is not mistaken for a strip).
     Returns { rows, pct } (pct rounded up, ready for the "Ignore bottom" field) or null. */
  function detectInfoStrip(rgba, w, h) {
    if (w < 16 || h < 32) return null;
    const g = toGray(rgba, w * h), TOL = 10;
    const rowMode = y => {
      const hist = new Int32Array(256);
      for (let x = 0; x < w; x++) hist[g[y * w + x]]++;
      let best = 0, m = 0;
      for (let v = 0; v < 256; v++) { let c = 0; for (let k = Math.max(0, v - 4); k <= Math.min(255, v + 4); k++) c += hist[k]; if (c > best) { best = c; m = v; } }
      return m;
    };
    const share = (y, m) => { let c = 0; for (let x = 0; x < w; x++) if (Math.abs(g[y * w + x] - m) <= TOL) c++; return c / w; };
    // The strip colour: the mode of the bottom rows (skip the last 2 in case of a thin border).
    const m = rowMode(h - 3);
    const yMin = Math.floor(0.65 * h);
    let top = h, marked = 0, flatRun = 0;
    for (let y = h - 1; y >= yMin; y--) {
      const f = share(y, m);
      if (f >= 0.55) { top = y; flatRun = 0; if (f < 0.985) marked++; continue; }
      // allow a short run of busy rows inside the strip (a line of text across most of the width)
      if (++flatRun > Math.max(2, Math.round(0.01 * h))) break;
    }
    const rows = h - top;
    if (rows < 0.015 * h || rows > 0.35 * h || marked < 2) return null;
    // Rows above the strip must be image, not more of the same colour.
    let above = 0, k = 0;
    for (let y = top - 1; y >= Math.max(0, top - 6); y--, k++) above += share(y, m);
    if (!k || above / k > 0.4) return null;
    return { rows, pct: Math.min(40, Math.ceil(100 * rows / h + 0.3)), colour: m };
  }

  const api = { analyze, summarize, detectInfoStrip, SIZE_KEYS, percentile, otsu, autoBgCell, chooseModel, needsCarbonModel, CARBON_MIN_CORE, detectPolarity, detectFringes, textureScore, TEXTURE_CUTOFF };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TallygrainAnalysis = api;
})(typeof window !== 'undefined' ? window : this);
