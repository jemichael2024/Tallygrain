# Accuracy benchmarks

Scripts that score `js/analysis.js` against outside images with a known answer. The image data is not stored here; clone the source repositories first.

| Benchmark | Source | Licence | Ground truth |
|---|---|---|---|
| Supported catalysts (STEM/TEM) | [ArdaGen/STEM-Automated-Nanoparticle-Analysis-YOLOv8-SAM](https://github.com/ArdaGen/STEM-Automated-Nanoparticle-Analysis-YOLOv8-SAM) `dataset/` | MIT | 5,341 hand-drawn bounding boxes over 33 images |
| EMPS, 99-image test split (SEM/TEM paper figures) | [by256/emps](https://github.com/by256/emps) | Repository MIT; images are journal figures, so evaluate locally only | Hand-drawn instance masks (2,608 particles) |
| Commercial Au nanoparticles (TEM) | [pulcovamon/Nanoparticles_app](https://github.com/pulcovamon/Nanoparticles_app) `data/` | none stated (evaluate locally, do not redistribute) | Manufacturer's nominal size (20/40/50/80 nm) + scale bar value from the repo's metadata |
| Pd/C on carbon (bright-field TEM), 18 held-out images | [nNPipe resources](https://zenodo.org/records/7024893) `experimental_images/pd_c` | CC BY 4.0 | Expert binary masks (504 particles) |

```bash
git clone --depth 1 https://github.com/ArdaGen/STEM-Automated-Nanoparticle-Analysis-YOLOv8-SAM /tmp/ardagen
git clone --depth 1 https://github.com/pulcovamon/Nanoparticles_app /tmp/aunp
pip install pillow numpy
python3 bench/prep_ardagen.py /tmp/ardagen /tmp/bench_ard && node bench/eval_ardagen.js /tmp/bench_ard --flatten
python3 bench/prep_aunp.py /tmp/aunp /tmp/bench_au && node bench/eval_aunp.js /tmp/bench_au --flatten
```

AI model: `python3 model/predict.py unet.pt <bench dir> <prob dir>`, then add `--prob <prob dir>` to any eval script (`--only Cu3,Pd3,Pd_silica3,PtC2,PtCo1,PtW5,Ru2` restricts the catalyst set to the held-out images). EMPS: `python3 bench/prep_emps.py <emps repo> /tmp/bench_emps && node bench/eval_emps.js /tmp/bench_emps --flatten`.

To score the app's Auto setting, run `model/predict.py` with each of the three models, let `node bench/pick_auto.js <bench dir> <supported probs> <dispersed probs> <carbon probs> <out dir>` pick one per image, and pass `<out dir>` as `--prob`. Pd/C: `python3 bench/prep_pdc.py <nNPipe_resources> /tmp/bench_pdc && node bench/eval_emps.js /tmp/bench_pdc --prob <out dir>`.

HRTEM lattice fringes (simulated images, made locally): `python3 bench/prep_hrtem.py /tmp/bench_hrtem 24 3 && node bench/eval_hrtem.js /tmp/bench_hrtem --each`. The last number is the random seed; seeds 1 and 2 were used while building the method, seed 3 was not. Add `--fringes off` for the result without fringe mode.

Real HRTEM with outlines (Au and CdSe, [Zenodo 8201849](https://zenodo.org/records/8201849), CC0, about 0.7 GB per zip): download and unzip `2022_10_25_5nm_Au_nanoparticles_on_UTC.zip` and `2023_01_23_5nm_CdSe_nanoparticles_on_UTC.zip` into one folder, then `python3 bench/prep_hrtem_real.py FOLDER /tmp/bench_hr_au _Au_ && node bench/eval_hrtem.js /tmp/bench_hr_au --only even --each` (`_CdSe_` for the other set).

Drop `--flatten` to reproduce the earlier numbers. Results and interpretation: [docs/accuracy.md](../docs/accuracy.md).
