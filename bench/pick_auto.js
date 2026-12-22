// Make the choice the app's Auto setting makes, for every image of a benchmark folder.
// Usage: node bench/pick_auto.js BENCH_DIR SUPPORTED_PROBS DISPERSED_PROBS CARBON_PROBS OUT_DIR [--true-polarity]
// The three *_PROBS folders come from model/predict.py. OUT_DIR gets links to the chosen maps plus picks.json, and
// can then be passed to the eval scripts as --prob. Bright/dark comes from detectPolarity, as when an image is
// opened in the app; --true-polarity uses the benchmark's known answer instead (the user corrected the toggle).
const A = require('../js/analysis.js'), fs = require('fs'), path = require('path');
const [bench, sup, dis, car, out] = process.argv.slice(2).map(p => path.resolve(p));
const truth = process.argv.includes('--true-polarity');
const load = (dir, n, N) => { const p = new Float32Array(fs.readFileSync(`${dir}/${n}.prob`).buffer.slice(0)); return { fg: p.subarray(0, N), core: p.subarray(N) }; };
fs.mkdirSync(out, { recursive: true });
const picks = {}, count = {};
for (const [n, m] of Object.entries(JSON.parse(fs.readFileSync(bench + '/meta.json')))) {
  const d = new Uint8ClampedArray(fs.readFileSync(`${bench}/${n}.raw`)), N = m.w * m.h;
  const bright = truth ? m.bright : A.detectPolarity(d, m.w, m.h, 0).bright;
  picks[n] = A.needsCarbonModel(d, m.w, m.h, bright, 0) ? 'carbon' : A.chooseModel(d, m.w, m.h, load(sup, n, N), load(dis, n, N)).pick;
  count[picks[n]] = (count[picks[n]] || 0) + 1;
  const link = `${out}/${n}.prob`;
  fs.rmSync(link, { force: true });
  fs.symlinkSync(`${{ supported: sup, dispersed: dis, carbon: car }[picks[n]]}/${n}.prob`, link);
}
fs.writeFileSync(out + '/picks.json', JSON.stringify(picks));
console.log(JSON.stringify(count));
