# Accuracy against images with a known answer (2026-11-19)

## Update 2026-12-21: AI model for dark particles on carbon

**Why:** in bright-field TEM of metal on carbon, AI mode drew blobs around whole patches of support. Only 4 of the 26 images the "supported" model was trained on show dark particles on a grainy support; most are bright particles in STEM.

**What changed:**
- A third model, **Carbon**, trained on 78 real Pd/C images with expert outlines (nNPipe, Zenodo 7024893, CC BY 4.0), the ArdaGen training images turned so particles are dark, and 400 synthetic images of particles on carbon (`model/synth_carbon.py`).
- **Auto** uses it when the particles are dark and the image is grainy (texture score above 0.2, the same cut-off threshold mode already used). All other images go through the same two models as before.
- With this model, a particle is kept only if its predicted centre reaches 0.95 certainty. This removes many specks of carbon grain.

F1 at IoU ≥ 0.5, Auto setting, before and after:

| Test set | Before | **After** | Precision | Recall | Median size error of matches |
|---|---|---|---|---|---|
| Pd/C bright-field TEM, 18 held-out images (new) | 0.229 | **0.669** | 0.17 → 0.59 | 0.34 → 0.78 | 13.6% → 7.3% |
| NanoAnalyzer, 20 images | 0.436 | **0.524** | 0.36 → 0.43 | 0.56 → 0.67 | 15.8% → 7.9% |
| ArdaGen catalysts, 7 held-out | 0.492 | **0.567** | 0.61 → 0.66 | 0.41 → 0.50 | 9.3% → 8.4% |
| EMPS, 99 images | 0.282 | **0.354** | 0.20 → 0.25 | 0.50 → 0.61 | 8.6% → 6.9% |
| Commercial Au TEM, 20 images | | unchanged (none is grainy enough to switch) | | | |

On the first tester's Pt/C image (no known answer, not in this repository) AI mode went from 83 measured particles and 94 clusters to 161 measured and 18 clusters. D50 went from 3.1 to 2.1 nm (equivalent circle; longest dimension 2.5 nm). Threshold mode gives 2.4 nm (3.0 nm) on the same image. The two hand measurements we have (2.4 and 4.2 nm, longest dimension) are too few to say which is closer.

**Caveats:**
- The Pd/C test images come from the same study as the training images, so 0.669 is the optimistic number. NanoAnalyzer is the fairer one, because nothing from that source was used in training.
- The 0.95 cut-off was chosen on Pd/C training images, but the test scores were visible at the same time, and two training runs were compared on these test sets. Expect slightly lower scores on new images.
- About 4 in 10 detections are still not labelled particles. Some are real particles the experts left out (they skipped irregular clumps), and some are carbon grain. Check the outlines.
- **HRTEM with lattice fringes:** AI Auto also picks Carbon there. On 11 real gold images where fringes are detected (Zenodo 8201849, 132 single particles) Carbon finds 42 and is right 95% of the time, but Threshold's lattice-fringe mode finds 118 (93% right). On the 6 held-out Pd/C images where fringes are detected it is the other way round: Carbon F1 0.64, fringe mode 0.55. So the app keeps Carbon and suggests comparing with Threshold. The gold images include the ones used to build fringe mode.
- PtC2 still scores 0.08 recall in Auto, because the bright/dark guess is wrong for that image. Choosing **Carbon** by hand gives precision 0.86, recall 0.34.

## Update 2026-12-21: lattice-fringe mode for HRTEM (threshold method)

**Why:** in high-resolution TEM a crystalline particle is a patch of stripes (its atomic planes), not one dark blob. A brightness threshold cuts each particle into its stripes, so sizes came out as a stripe width instead of a particle width.

**What changed** (`js/fringes.js`, and `fringeSegment` in `js/analysis.js`):
1. **Is it HRTEM?** Look through overlapping 64 px windows. Evenly spaced planes give one sharp spot in a window's Fourier transform, and the spot stays put from window to window. In graphitic carbon, porous silica and speckle it wanders, so those are ignored. Auto switches on when at least two such crystals are beyond doubt and they are darker than what surrounds them.
2. **Blur by the right amount:** about 1.6 × the measured stripe spacing (5 to 10 px), which erases the stripes but keeps the particle. Then find spots darker than the support, as in textured-support mode.
3. **Use the stripes as a second opinion:** dark spots inside one crystal are joined, and a crystal that is no darker than the carbon is added as a particle.

There is a new **Lattice fringes: Auto / On / Off** switch. Detection strength works as in textured-support mode.

| Test | Before | After |
|---|---|---|
| Real Au HRTEM, 6 held-back images (67 single particles) | 3 correct out of 1,055 measured | Auto recognises 5 of the 6 images. On those 5: **56 of 58 measured are correct**, out of 62 real ones. On the sixth Auto stays off and the result is wrong. With the switch set to On, all six work: 61 of 64 correct |
| Real CdSe HRTEM, 5 held-back images (139 single particles) | 0 correct | **Still poor:** 19 of 41 measured are correct, 14% of particles found, sizes about 16% small |
| Real HRTEM, Pt on carbon (ArdaGen `Pt_carbon2`, 178 hand-drawn boxes) | 459 measured, 5 correct, mean 15 px | 81 measured, **74 correct (91%)**, mean 82 px (boxes: 84 px); finds 42% of the labelled particles |
| Simulated Au HRTEM, 24 images (seed 3) | F1 0.00 | F1 0.90, typical diameter error 3.4% |
| Commercial Au TEM, all 20 images | | **unchanged** |
| App samples, all 5 | | **unchanged** |
| ArdaGen catalysts, all 33 images, F1 | 0.031 | 0.034 (only `Pt_carbon2` changes) |
| EMPS test split, 99 images, F1 | 0.104 | 0.105 |

The real Au and CdSe images are from the Scott lab's labelled HRTEM set ([Zenodo 8201849](https://zenodo.org/records/8201849), CC0). Odd-numbered images were used to improve the method, even-numbered ones only for the final score. The first version scored much worse on these images than on simulated ones: Auto missed half of the gold images, because it looked at how much of the image was striped rather than at how certain the crystals were.

**Caveats:**
- Diameters on real gold come out about 6% smaller than the hand-drawn outlines. Part of that may be people drawing just outside the edge.
- All the real gold images come from one microscope session. Particles that touch in the masks (50 of 204 blobs) are not scored, because the masks do not say where one ends.
- CdSe particles are barely darker than the carbon and often hold several crystal pieces. Using stripe strength as a second measure of "particle" was tried: it helped CdSe slightly and broke Pt on graphitic carbon, so it was left out. These images probably need a trained model.
- `Pt_carbon2` was used while building the method, so its 91% is optimistic. A similar image (`PtC2`) has hardly any visible fringes, and Auto leaves it alone.
- Bright crystals (dark-field STEM) are left to the other modes, because there the stripes often belong to the support.

## Update 2026-11-30: textured-support mode (threshold method)

**Why:** the first outside tester sent a bright-field TEM image of Pt particles (about 1 to 3 nm) on amorphous carbon. Threshold mode outlined the carbon grain itself: 6,502 regions, 877 "clusters", D50 0.8 nm. The carbon's grain is as dark as the particles pixel by pixel, so no single threshold can separate them.

**What changed** (`texturedMask` in `js/analysis.js`): threshold mode now measures how grainy the image is (`textureScore`). Above 0.2 it switches to a local-contrast method:
1. Smooth enough to wash out the grain (Gaussian, σ ≈ 2 px).
2. Find the support (skip vacuum and blank film, which have no fine texture).
3. Estimate the support's local brightness from support pixels only, then again with likely particles left out.
4. Measure the grain's own spread of "darker than local support" (median absolute deviation).
5. Keep spots that reach 3 × that spread somewhere and grow them down to 1.5 ×; trim each to its half-maximum contour; smooth the outline.
6. Split touching particles only where the brightness really dips between two centres (not at every bump of the distance transform), so one particle is no longer cut in two.
7. Grow each particle back out to where it fades into the support: up to 3 px plus half its radius, into pixels still darker than the support by at least 20% of that particle's peak contrast (and at least 1 × grain). Without this step the half-maximum outline sat inside the edge a person would draw, and sizes came out about 25% small.

There is a new **Textured support: Auto / On / Off** switch and a **Detection strength** setting (default 3 × grain).

| Test | Before | After |
|---|---|---|
| Tester's Pt/C image (20 nm bar = 176 px) | 6,502 regions, 1,206 measured, D50 0.8 nm, 877 clusters | **138 regions, 68 measured, D50 2.4 nm (equivalent circle), 57 clusters**; longest dimension (max Feret) D50 3.0 nm, D90 3.8 nm |
| Commercial Au TEM, all 20 images | median D50 19.3 / 49.4 nm (20 / 50 nm sets) | **unchanged** (no image switches mode; highest texture score 0.15) |
| App samples (SiO₂, JEOL HAADF, Ru, Au SEM, cathode) | | **unchanged** (none switches mode) |
| ArdaGen catalysts, all 33 images, F1 | 0.011 | 0.031 (7 images switch mode); median size error of matches −10% → −9% |
| EMPS, 99 images, F1 | 0.055 | 0.104 (21 images switch mode) |

**Caveats:**
- The 0.2 cut-off and the defaults (σ 2 px, 3 × / 1.5 ×) were chosen on the tester's image and these same test sets. Treat them as tuned, not validated.
- It assumes particles are a few times larger than the grain (roughly 8 to 40 px across). High-resolution images where particles are 50+ px and the carbon shows lattice fringes (ArdaGen `Pt_carbon*`, `PtC2`) still fail: F1 stays below 0.05.
- Recall on the tester's image is limited: faint particles on thick carbon are missed, and irregular faint spots are marked as clusters (excluded). The measured particles look right by eye; there is no hand-labelled answer for this image.
- Check by hand (ImageJ line tool, same calibration): two isolated particles measured 2.43 and 4.24 nm along their longest axis. That matches the max-Feret numbers above (D50 3.0, D90 3.8 nm). Tallygrain reports the equivalent-circle diameter, which is smaller than the longest axis for any non-round particle. Two particles is not a validation.
- AI mode is not changed. On the tester's image it outlines too generously (D50 3.0 nm, 83 clusters).

## Update 2026-11-20: automatic scale-bar reading

When you open an image, Tallygrain looks for a scale bar:
1. **Finding the bar** (`js/scalebar.js`): a solid, thin, horizontal rectangle much darker or brighter than what surrounds it.
2. **Reading the label** (tesseract.js OCR, in the browser): the app tries the area right of, below, above and left of the bar.

It fills both fields only when it reads a label. That label must be a round value (1, 2, 2.5, 3 or 5 × 10ⁿ), sit where a label belongs, and pass a confidence floor. If the bar is found but the label can't be read, only the px field is filled and the nm field is cleared. The bar is always outlined in cyan so you can check it.

| Test set | Images | Bar length correct | Both fields filled correctly | Filled wrongly | Left for manual entry |
|---|---|---|---|---|---|
| Commercial Au TEM (bar px known) | 20 | 20 / 20 | **15** | 0 | 5 |
| PSDI gold TEM (labels read by eye) | 24 | 24 found* | **12** | 0 | 12 |
| NanoAnalyzer, images with a bar | 10 (+3 too small to check by eye) | 10 found* | **9** | 0 | 1 |
| App samples with a bar (JEOL, TESCAN) | 2 | 2 / 2 | **1** | 0 | 1 |
| **All of the above** | **56** | | **37 (66%)** | **0** | **19** |
| Images with no scale bar | 9 | | correctly left alone: **9 / 9** | 0 | |

\*Bar length not checked against an independent measurement for PSDI and NanoAnalyzer. Where it was checked, it agreed within 0.5%.

**Caveats:**
- The confidence floor (20) and the round-value rule were set while looking at these same images. On new images, expect a lower hit rate and possibly some wrong fills, so always check the outline and the fields.
- Ruler-style bars, like the TESCAN tick ruler, are only found when their outline happens to look solid. Text in very small fonts often can't be read.
- Reading takes about 1 to 10 s per image. The OCR engine (about 15 MB) downloads on first use and runs locally.

## Update 2026-12-21: better label reading on grainy images

Labels drawn over a grainy support (PSDI gold) used to fail: binarising a whole box around the bar turned the grain into "ink" and OCR read garbage. The reader now first looks for the label's letters themselves. It keeps pixels that stand out from the local background (the bar itself is left out of that background), groups them into letter-sized blobs, and chains the blobs into a row next to the bar. Only that row is drawn, at a fixed letter height, and read as one line of text. The old wide boxes are still tried afterwards. OCR misreads of "nm" as "am", "hr" or "ni" are also accepted, flagged as guessed.

Same 68-image test set as below, rebuilt and re-run on 2026-12-21:

| Test set | Images | Before (re-run) | After | Filled wrongly |
|---|---|---|---|---|
| Commercial Au TEM | 20 | 14 | 14 | 0 |
| PSDI gold TEM (grainy) | 24 | 11 | **21** | 0 |
| NanoAnalyzer, with a bar | 10 | 9 | **10** | 0 |
| App samples with a bar | 2 | 1 | 1 | 0 |
| **All with a bar** | **56** | **35 (63%)** | **46 (82%)** | **0** |
| No scale bar | 9 | 9 left alone | 9 left alone | 0 |

The re-run baseline is 35, not the 37 reported in November. The test images were rebuilt from the sources, so small resampling differences change a few OCR results. Total OCR time for the set fell from 95 s to 77 s, because a good tight-row reading lets the reader stop early.

**Still missed:** the six commercial-gold images whose white "100.0nm" lettering has a dark drop shadow (OCR gets "100.0hr" or "190.0nm" at low confidence, below the cut-off), the JEOL sample, and three PSDI images. The same caveat applies as before: the blob and row rules were tuned on these images.

## Update 2026-11-20 (later): two-model AI mode

AI mode now has two models and picks one per image (**Auto**, the default). You can also force one by hand:
- **Supported:** v1 + clean-up. For particles on textured catalyst supports.
- **Dispersed:** the gold-trained v2a + clean-up. For separate particles on a clean film.

Auto runs both models, then picks **Dispersed** only when two things hold (`chooseModel` in `js/analysis.js`):
- the dispersed model finds no more particle centres than the supported model, and
- the background has little fine texture: the high-pass residual on non-particle pixels is below 0.2 of the image's contrast.

| Test set (F1 at IoU ≥ 0.5) | Threshold | Supported only (before) | **Auto (shipped)** | Auto picked Dispersed |
|---|---|---|---|---|
| ArdaGen catalysts, 7 held-out | 0.011 | **0.502** | 0.492 | 12 of all 33 images |
| EMPS, 99 images | 0.055 | 0.231 | **0.282** | 33 of 99 |
| NanoAnalyzer, 20 images | 0.032 | **0.436** | **0.436** | 0 of 20 |
| PSDI real gold TEM, 24 images | **0.332** | 0.133 | 0.271 | 19 of 24 |
| Commercial Au 50 nm, median D50 (true 50) | 49.4 nm | 20.6 nm | **51.8 nm** | 13 of 20 gold images |

**Caveats:**
- The two cut-offs (1.0 and 0.2) were chosen by looking at these same test sets. That is a mild form of tuning on the test data. Only two coarse values were tried, but the real-world gain may be a little smaller than this table shows.
- On clean gold, plain thresholding is still better (F1 0.33 vs 0.27). Auto mostly closes the gap for AI mode rather than beating thresholding.
- Running both models takes about twice as long as one: roughly 10 s for a 1,200 px image on a laptop CPU.

## Update 2026-11-20: more training data, and a clean-up step

**What changed in the app:** AI mode now cleans up the model's particle mask before measuring. It fills small holes inside particles and drops blobs that have no predicted particle centre. The model weights are unchanged (v1), because none of the retrained models beat v1 overall (see below).

**New test sets (evaluation only, not shipped):**
- **PSDI real gold TEM:** 24 experimental bright-field TEM images of Au spheres and rods, 1,109 hand-outlined particles. CC BY 4.0. Stewart & Da Silva De Sa, PSDI record sgvf0-j3g53. Scored at half resolution.
- **NanoAnalyzer:** 20 bright-field TEM/STEM images of supported particles with binary masks, 2,635 particles (touching particles in the mask count as one). GPL-3.0. ExtraUnity/NanoAnalyzer.

F1 at IoU ≥ 0.5 (box IoU for ArdaGen, mask IoU for the rest). Gold 50 nm is the median per-image D50 (true value 50 nm).

| Test set | Threshold (default settings) | v1 (before) | **v1 + clean-up (shipped)** | v2a: + synthetic + PSDI gold | v2b: + PSDI gold only |
|---|---|---|---|---|---|
| ArdaGen catalysts, 7 held-out | 0.011 | 0.409 | **0.502** | 0.191 | 0.280 |
| EMPS, 99 images | 0.055 | 0.188 | 0.231 | **0.264** | 0.221 |
| NanoAnalyzer, 20 images | 0.032 | 0.354 | **0.436** | 0.177 | 0.316 |
| PSDI real gold TEM, 24 images | **0.332** | 0.095 | 0.133 | 0.213 | 0.172 |
| Commercial Au 50 nm, D50 | **49.4 nm** | 15.8 nm | 20.6 nm | **49.3 nm** | 38.2 nm |

**Reading this:**
- The clean-up step alone lifted v1 on every set. That is the shipped change.
- Training on 400 synthetic gold TEM images (PSDI train split) plus our own synthetic bright-field images fixed 50 nm gold sizing (49.3 nm). The cost was that the model started marking support texture as particles, so catalyst F1 dropped from 0.50 to 0.19. Dropping our synthetic images (v2b) did not solve this.
- On clean bright-field gold, plain thresholding is still the best method (F1 0.33 and D50 49.4 nm). The app's advice stays the same: **Threshold for clean, dispersed particles; AI model for particles on textured supports.**
- Likely next lever: a larger model, or separate "dispersed" and "supported" models. One small CPU-trained model is trading one domain off against the other.
- The 40 nm and 80 nm commercial-gold sets fail for every method, including thresholding, so the problem is probably those images' scale metadata, not detection.

Training data options added: `model/synth.py` (synthetic bright-field TEM with exact masks), `model/coco.py` + `--psdi` (PSDI COCO outlines), `--invert`, `--extra`. Bench prep: `bench/prep_psdi.py`, `bench/prep_nanoanalyzer.py`.

## Update: trained segmentation model (AI mode)

A small U-Net (1.9 M parameters, [models/README.md](../models/README.md)) trained on CPU on 26 of the 33 ArdaGen catalyst images. Scored on the 7 held-out images, which the model never saw. Matching is stricter than the section below: a detection counts only if its bounding box overlaps a labelled box with IoU of at least 0.5.

| Test set | Threshold (+ flattening, splitting) | AI model | Better? |
|---|---|---|---|
| ArdaGen held-out, 7 images, 1,270 particles: precision | 0.6% | **39.5%** | Yes |
| ... recall | 13.8% | **42.4%** | Yes |
| ... F1 | 0.011 | **0.409** | Yes |
| ... median size error of matches | 14.8% | **9.0%** | Yes |
| EMPS (99 SEM/TEM paper figures, 2,608 outlined particles), F1 at mask IoU 0.5 | 0.055 | **0.188** | Yes, mostly through far fewer false detections |
| Commercial 20 nm Au, TEM bright field, D50 | **19.3 / 18.3 nm** | 22.9 / 2.6 nm | **No** |
| Commercial 50 nm Au, median D50 of 8 images | **49.4 nm** | 15.8 nm | **No** |

**Reading this:** the model is far better on what it was trained on (bright metal particles on a textured support in STEM), and helps on the mixed EMPS set, but it is worse on plain bright-field TEM of dispersed particles, which it never saw. So threshold stays the default and AI mode is a switch. The published YOLOv8 + SAM pipeline on this data reports F1 0.91, so there is still a large gap; more varied, shippable training data is the main lever.

Per-image held-out results (AI model): Cu3 F1 ≈ 0.70, Pd3 0.62, Pd_silica3 0.48, PtW5 0.67, Ru2 0.75, PtCo1 0.23, PtC2 (bright-field TEM on carbon) 0.02.

## Update: background flattening

Tallygrain now subtracts a smooth background before thresholding (per-cell percentile, median + mean smoothed, bilinear interpolation). It is on by default. Same benchmarks, before → after:

| Case | Before | After |
|---|---|---|
| 50 nm Au, uneven lighting (image 009) | 2,005 detections, D50 10.4 nm | **13 particles, D50 50.9 nm** |
| 50 nm Au, uneven lighting (image 008) | 1,926 detections, D50 10.4 nm | **9 particles, D50 44.7 nm** |
| 50 nm Au, all 8 images, median D50 | 46.1 nm | **49.4 nm** |
| 20 nm Au, D50 | 19.4 / 18.2 nm | 19.3 / 18.3 nm (unchanged) |
| Catalyst set recall | 31% | 41% |
| Catalyst set precision | 2% | 2% (still fails: textured supports need a trained model) |
| Repo samples (SiO₂, STEM NPs, synthetic) | | Unchanged within 1 nm |

Results below are the earlier run without flattening.


Settings for every run: Otsu threshold, watershed splitting on (strength 1.0), min. area 20 px (4 px for the catalyst set), cluster above aspect ratio 1.5 or below solidity 0.85. Scripts and sources: [bench/](../bench/README.md).

## 1. Commercial gold nanoparticles, TEM bright field (closest to a typical lab report)

Source: [pulcovamon/Nanoparticles_app](https://github.com/pulcovamon/Nanoparticles_app). Answer = manufacturer's nominal size; scale from each image's bar.

| Nominal | Images | Tallygrain D50 per image (nm) | Verdict |
|---|---|---|---|
| 20 nm | 2 | 19.4, 18.2 | **Within 3-9%** |
| 50 nm, clean images | 5 | 60.3, 56.0, 49.7, 41.3, 46.1 (median 49.7) | **Median within 1%**, single images off by up to 21% |
| 50 nm, uneven background | 2 | 10.4, 10.4 (about 2,000 junk regions) | Fails: a brightness gradient across the image beats the global threshold |
| 50 nm, very high mag | 1 | 0.5 | Fails: the 3 particles fill the frame and touch the edges |
| 40 nm and 80 nm | 10 | mostly 8-10 | Not a Tallygrain error: these grids are mostly ~8-10 nm particles with a few large ones (visible in the images). The nominal size does not describe what is on the grid |

## 2. Supported metal catalysts, STEM/TEM (hard case)

Source: [ArdaGen/STEM-Automated-Nanoparticle-Analysis-YOLOv8-SAM](https://github.com/ArdaGen/STEM-Automated-Nanoparticle-Analysis-YOLOv8-SAM) (MIT): 33 images, 5,341 hand-labelled particles (Cu, Pd, Pt, PtCo, PtW, Ru on silica, alumina or carbon).

| Metric | Tallygrain | Published model on the same data |
|---|---|---|
| Recall (labelled particles found) | 31% | F1 0.91 (YOLOv8 + SAM) |
| Precision (Tallygrain detections that are real particles) | 2% | |
| Median size error, matched particles | 54% | |

**Tallygrain fails here.** Tiny metal particles sit on a support that is itself textured and bright, so a global threshold picks up the support. This needs a trained model, not a better threshold.

## What this means

- On clean, dispersed TEM samples (the common lab-report case) Tallygrain already lands within a few percent of the known size.
- Next fixes in order of payoff: ~~background flattening~~ (done, see top), a **size filter or two-population view** (bimodal grids), and an **ML segmentation model** for particles on supports.
- Caveat: nominal sizes are the supplier's figure, not a per-particle measurement, and the 20 nm and clean 50 nm sets are only 7 images. Treat these as early evidence, not a validation.

## Auto-detecting bright vs dark particles (threshold mode)

When you open your own image, Tallygrain now guesses whether the particles are brighter or darker than the background and sets the "Particles appear" toggle. Before this, the toggle stayed on Bright, so dark-particle TEM images (the usual bright-field case) segmented the background instead. Built-in samples keep their preset.

How it guesses (`detectPolarity` in `js/analysis.js`): split the image into bright and dark with Otsu's threshold. The background is usually one connected sheet and the particles are separate blobs, so if one class is clearly more connected (largest-region share differs by at least 0.6), that class is the background. If not (dense packing or a textured support makes both connected), use the skew of the brightness histogram: the background is the big peak and the particles are the tail.

| Test set | Correct with auto-detect | Correct with the old fixed "Bright" |
|---|---|---|
| Built-in samples | 5/5 | 5/5 |
| Commercial Au TEM (dark particles) | 20/20 | 0/20 |
| Supported catalysts, STEM (bright) | 32/33 | 33/33 |
| EMPS paper figures (mixed; truth from the masks) | 82/99 | 36/99 |

Caveat: the 0.6 cut-off was chosen on these same images, so the numbers are optimistic. Misses are mostly dense or hollow/porous particles, where even a person has to look twice. The toggle always overrides the guess, and the app says "unsure" when the two cues disagree weakly.
