# Tallygrain segmentation model

`tallygrain-unet.onnx` is a small U-Net (about 1.9 M parameters) that outputs two probability maps per pixel: **particle** and **particle core**. In the app's AI mode, the particle map replaces thresholding and each core blob seeds one particle in the watershed split. Before measuring, the app fills small holes in the particle mask and drops blobs with no core (added 2026-11-20).

| | |
|---|---|
| Training data | [ArdaGen/STEM-Automated-Nanoparticle-Analysis-YOLOv8-SAM](https://github.com/ArdaGen/STEM-Automated-Nanoparticle-Analysis-YOLOv8-SAM) `dataset/`, 26 of 33 images (Cu, Pd, Pt, PtCo, PtW, Ru on silica, alumina, carbon). MIT licence, Copyright (c) 2023 ArdaGen. |
| Held out | Cu3, Pd3, Pd_silica3, PtC2, PtCo1, PtW5, Ru2 (one per material family), never seen in training |
| Labels | The dataset has bounding boxes, not outlines, so training masks are the inscribed ellipse of each box (cores: half-size ellipse). Expect slightly rounded outlines. |
| Training | `python3 model/train.py <ardagen repo> <out>`; CPU only, 2,500 steps of 8 random 256 px crops with scale, rotation, flip, contrast and noise augmentation |
| Export | `python3 model/export_onnx.py <out>/unet.pt models/tallygrain-unet.onnx` |
| Licence of the weights | MIT, as a derivative of the MIT-licensed training data |

Not used for training: EMPS (by256/emps). Its repository is MIT, but the images are figures from published journal articles whose copyright sits with the publishers, so a model trained on them may not be shippable. EMPS is used only as a local test set (`bench/eval_emps.js`).

Tried on 2026-11-20 and not shipped (results in [docs/accuracy.md](../docs/accuracy.md)): adding 400 synthetic gold TEM images from the PSDI dataset (CC BY 4.0, record sgvf0-j3g53, which would be shippable with attribution), our own synthetic bright-field images (`model/synth.py`), and brightness-inverted catalyst images. These fixed gold sizing but cut catalyst accuracy, so v1 stays. NanoAnalyzer images (GPL-3.0) are used only for testing, because training a no-licence app's model on GPL data is legally unclear.

## Carbon model (`tallygrain-unet-carbon.onnx`, added 2026-12-21)

Same architecture. AI mode uses it for dark particles on a grainy support, such as Pt/C or Pd/C in bright-field TEM. Scores are in docs/accuracy.md.

| | |
|---|---|
| Training data | 78 of the 96 experimental Pd/C images of the **nNPipe resources**: Treder, K. P.; Huang, C.; Bell, C. G.; Slater, T. J. A.; Schuster, M. E.; Özkaya, D.; Kim, J. S.; Kirkland, A. I., Zenodo record [7024893](https://zenodo.org/records/7024893) (2022), licence **CC BY 4.0** (images resized to 1600 or 1024 px). Plus ArdaGen as above (MIT), brightness-inverted where particles are bright, plus 400 synthetic images from `model/synth_carbon.py` (ours). |
| Held out | The other 18 Pd/C images (all 400kX images and the last ten 300kX images), and the 7 ArdaGen images above |
| Commands | `python3 model/train.py <ardagen> c1 --carbon 400 --bf16 --init <supported weights.pt> --iters 1500`, then `python3 model/train.py <ardagen> c2 --carbon 400 --pdc <nNPipe_resources> --pos-weight 1.5 --bf16 --init c1/unet.pt --iters 2000` |
| Licence of the weights | Derived from MIT and CC BY 4.0 data. Redistribution requires the attribution above. |

## Dispersed model (`tallygrain-unet-dispersed.onnx`, added 2026-11-20)

This model has the same architecture as the main one. AI mode uses it for separate particles on a clean film. In Auto mode, the app picks between the two models per image (see docs/accuracy.md).

| | |
|---|---|
| Training data | ArdaGen as above (MIT), plus brightness-inverted copies, plus 300 synthetic bright-field images from `model/synth.py` (ours), plus 400 images from the train split of the **PSDI synthetic gold nanoparticle TEM dataset**: Stewart, A.; Da Silva De Sa, N. *Testing, Training and Validation Synthetic Dataset of TEM Images of Gold Nano-particles for Segmentation*, PSDI record sgvf0-j3g53 (2026), licence **CC BY 4.0**. |
| Command | `python3 model/train.py <ardagen> <out> --iters 3000 --synth 300 --invert 0.3 --psdi <psdi dir> --psdi-n 400` |
| Licence of the weights | Derived from MIT and CC BY 4.0 data. Redistribution requires the attribution above. |
