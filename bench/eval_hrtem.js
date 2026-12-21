// Score fringe mode on HRTEM images with known outlines: simulated (prep_hrtem.py) or real (prep_hrtem_real.py).
// A prediction matches a particle at IoU >= 0.5. Particles cut by the image edge are left out, as the app does.
// Usage: node bench/eval_hrtem.js DIR [--fringes auto|on|off] [--strength 3] [--each] [--only odd|even]   (odd / even: by the last digit of the image name)
const A = require('../js/analysis.js'), fs = require('fs'), S = process.argv[2];
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const fringes = arg('--fringes', 'auto'), kHi = +arg('--strength', 3);
const meta = JSON.parse(fs.readFileSync(S + '/meta.json'));
let TP = 0, NP = 0, NG = 0, used = 0, dark = 0, images = 0; const errs = [], d50 = [];
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const only = arg('--only', '');
Object.entries(meta).forEach(([n, m]) => {
  if (only && (+n.slice(-1) % 2 === 1) !== (only === 'odd')) return;
  const px = new Uint8ClampedArray(fs.readFileSync(S + '/' + n + '.raw')), gt = new Int32Array(fs.readFileSync(S + '/' + n + '.gt').buffer.slice(0));
  const pol = A.detectPolarity(px, m.w, m.h, 0); if (!pol.bright) dark++;
  const r = A.analyze(px, m.w, m.h, { nmPerPx: m.nmPerPx, bright: false, minArea: 40, elongMax: 1.5, solidityMin: 0.85, cropPct: 0, flatten: true, split: true, splitStrength: 1, fringes, textureOpt: { kHi } });
  images++; if (r.fringes) used++;
  const area = {}, cut = {}, ov = {};
  for (const g of m.skip || []) cut[g] = 1;   // blobs of touching particles in real masks: not scored
  for (let i = 0; i < gt.length; i++) {
    const g = gt[i], p = r.labels[i]; if (!g) continue;
    area[g] = (area[g] || 0) + 1;
    const x = i % m.w, y = (i - x) / m.w; if (!x || !y || x === m.w - 1 || y === m.h - 1) cut[g] = 1;
    if (p) ov[g + ',' + p] = (ov[g + ',' + p] || 0) + 1;
  }
  const onCut = new Set(); for (const k in ov) { const [g, p] = k.split(',').map(Number); if (cut[g] && ov[k] > 0.5 * r.comps[p - 1].area) onCut.add(p); }
  const ok = r.comps.filter(c => c.cls === 'ok' && !onCut.has(c.id)), okId = new Set(ok.map(c => c.id)), real = Object.keys(area).filter(g => !cut[g]);
  let tp = 0;
  for (const k in ov) {
    const [g, p] = k.split(',').map(Number); if (cut[g] || !okId.has(p)) continue;
    const a = r.comps[p - 1].area; if (ov[k] / (area[g] + a - ov[k]) >= 0.5) { tp++; errs.push(Math.sqrt(a / area[g]) - 1); }
  }
  const dT = med(real.map(g => 2 * Math.sqrt(area[g] / Math.PI) * m.nmPerPx)), dP = med(ok.map(c => c.dNm));
  if (real.length >= 4) d50.push(ok.length ? dP / dT - 1 : NaN);
  if (process.argv.includes('--each')) console.log(n, 'truth', real.length, 'measured', ok.length, 'matched', tp, 'D50 nm truth', dT.toFixed(2), 'measured', dP.toFixed(2), Math.round(r.ms) + ' ms');
  TP += tp; NP += ok.length; NG += real.length;
});
const pc = v => (100 * v).toFixed(1) + '%';
console.log(`images ${images}  fringe mode used ${used}  polarity read as dark ${dark}  truth ${NG}  measured ${NP}  matched ${TP}  precision ${(TP / NP).toFixed(3)}  recall ${(TP / NG).toFixed(3)}  F1 ${(2 * TP / (NP + NG)).toFixed(3)}  diameter error: median ${pc(med(errs))}, median size ${pc(med(errs.map(Math.abs)))}  per-image D50 error: median size ${pc(med(d50.filter(isFinite).map(Math.abs)))}, worst ${pc(Math.max(...d50.filter(isFinite).map(Math.abs)))}`);
