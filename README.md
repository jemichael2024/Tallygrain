# Tallygrain

Fast nanoparticle sizing for SEM and TEM micrographs. Drop in an image, set the scale bar, and get a size distribution (mean, SD, D10/D50/D90, CV) with every counted particle outlined so you can check the result.

**Live app:** https://jemichael2024.github.io/Tallygrain/

> Status: early prototype. Earlier drafts used the working name "Feret". A quick check found no conflicts for "Tallygrain", but no formal trademark search has been done.

## Why

A statistically meaningful size estimate needs at least ~200 particles. Sizing that many by hand in FIJI/ImageJ takes an experienced researcher about an hour per sample, and two people measuring the same image by hand usually get different answers ([Aviles & Lear, ACS Nanoscience Au, 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12186846/)). Free automated options exist (FIJI + Trainable Weka, LLNL LIST) but need setup and tuning most students skip.

## Run it

No install or build step. Serve the folder and open it:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` straight from disk also works for your own uploads, but the sample menu needs a server because browsers block pixel reads from local files. Everything runs client-side; images never leave the browser.

Two detection methods: **Threshold** (default; best on clean TEM/SEM with dispersed particles) and **AI model** (a small U-Net run in the browser with ONNX Runtime Web; best on particles on catalyst supports, in STEM or bright-field TEM). See [docs/accuracy.md](docs/accuracy.md) for when each wins.

The app has a settings sidebar (scale, polarity, threshold, filters), a zoomable viewer with hover read-outs and hand-correction tools, and a results panel with summary stats, histogram, a per-particle table, and CSV/PNG export. `about.html` is the original landing page.

**Fixing results by hand.** The tool bar above the image has four tools. *Exclude* (E): click a particle to drop it, or click an orange cluster to count it as one particle. *Draw* (D): drag around a particle that was missed or outlined badly. *Split* (S): drag a line across touching particles. *Merge* (M): click two pieces of an over-split particle. Ctrl/⌘+Z undoes. Edits are replayed on every re-analysis, so they survive setting changes, and the particles you touched are outlined in green.

**Several images of one sample.** A good size distribution needs a few hundred particles, which usually means several images. Open (or drop) several images at once, or use *Add images*: each one is analysed with its own scale, settings and hand edits, and *Results for: All images* combines them into one set of statistics, one histogram and one CSV (with an image column). Click an image in the list to check or fix it. *Settings to all* copies the detection settings on screen to every image, keeping each image's own scale, crop and edits. Images without a scale are left out of the combined result and flagged in the list.

**Info strips.** When you open an image, Tallygrain looks for a microscope info strip (a flat band of text under the image) and ignores only that band. Without one the whole image is used, and a scale bar drawn on the image is not counted as a particle.

## How the prototype measures

1. Convert to grayscale and apply a 3x3 box blur.
2. Flatten the background: estimate a smooth background map from per-cell percentiles and subtract it, so uneven lighting does not fool the threshold.
3. Pick a global threshold with Otsu's method.
4. Label connected regions (8-connectivity).
5. Drop specks below a minimum area and regions cut by the image edge.
6. Split touching particles with a distance-transform watershed (images under 512 px wide are upsampled up to 4x first).
7. Flag likely clusters and exclude them: aspect ratio above 1.5, or solidity (area ÷ convex-hull area) below 0.85 for regions of at least 100 px.
8. Report the equivalent circular diameter of each remaining region:

$$
d_{\text{eq}} = 2\sqrt{\frac{A}{\pi}} \cdot s
$$

where $A$ is the region area in pixels and $s$ is the scale in nm/px (scale bar length in nm divided by its length in px).

Each particle also gets its **Feret diameters** from the convex hull of its outline: the longest width (max Feret, closest to a hand measurement along the long axis) and the narrowest width (min Feret). The results panel can base the statistics on any of the three; the CSV always has all three.

On the synthetic pattern it measures within about 2% of the true mean. Results on real SEM/STEM images are in [docs/test-results.md](docs/test-results.md), and accuracy against images with a known answer is in [docs/accuracy.md](docs/accuracy.md) (within a few percent on clean commercial gold NP images; fails on catalyst supports).

## Known limits

- Touching particles are split by watershed, but bright overlapping multilayers and densely packed grains (e.g. sintered cathodes) still fail.
- Background flattening handles slow brightness gradients. For particles on a grainy support such as amorphous carbon, threshold mode switches to a local-contrast method automatically (Textured support: Auto). It works when particles are a few times larger than the grain.
- High-resolution (HRTEM) images with lattice fringes switch to a fringe mode automatically (Lattice fringes: Auto). It needs particles about 35 px wide or more and clearly darker than their support: it works on gold and platinum, but misses most faint semiconductor particles such as CdSe. If Auto misses an image where you can see stripes, choose On. Overlapping particles are often flagged as clusters, faint particles can be missed, and on very faint images carbon speckle can be counted as small particles, so check the outlines.
- Equivalent circular diameter suits near-spherical particles only. For rods, use max Feret (length) and min Feret (width).
- Tested on four open-licence micrographs; touching particles are the dominant failure ([details](docs/test-results.md)).

## Layout

```
index.html            the app
about.html            landing page
css/app.css           app styles
js/analysis.js        segmentation + measurement (no DOM, runs in Node too)
js/fringes.js         lattice-fringe finder for HRTEM images (no DOM)
js/app.js             UI: loading, viewer, results, export, AI mode
js/scalebar.js        scale-bar finder + label parser (no DOM)
models/               ONNX segmentation model + model card
model/                training, export and batch-prediction scripts (PyTorch)
vendor/               ONNX Runtime Web 1.17.3 (MIT), tesseract.js 7 OCR (Apache-2.0)
samples/              test micrographs + CREDITS.md
docs/research.md      idea shortlist, competitors and sources
docs/test-results.md  how it does on real images
docs/accuracy.md      scored against known answers
bench/                benchmark scripts
```

## Roadmap

- [x] Test on real SEM/TEM images and record where it fails
- [ ] Test on our own micrographs
- [x] Split touching particles (watershed)
- [x] Measure accuracy against images with known answers ([bench/](bench/README.md))
- [x] Background flattening for uneven illumination
- [x] Trained segmentation model (AI mode) for particles on supports
- [x] Second AI model for dispersed particles (bright-field gold TEM), picked automatically per image
- [x] Third AI model for dark particles on grainy carbon (bright-field Pt/C, Pd/C)
- [ ] Size filter / two-population view for bimodal samples
- [x] Read the scale bar automatically (bar + OCR label, user confirms; see docs/accuracy.md)
- [ ] Batch mode: many images in, one combined distribution out
- [ ] Histogram export with log-normal fit
- [ ] Desktop "snap" hotkey that sizes whatever micrograph is on screen
