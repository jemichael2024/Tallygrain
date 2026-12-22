"""Prepare the 18 held-out Pd/C TEM images (nNPipe resources, Zenodo 7024893, CC BY 4.0) for eval_emps.js.
Images are resized from 2048 to 1600 px, which is what the browser app does to large images.
Usage: python3 bench/prep_pdc.py nNPipe_resources OUT_DIR"""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'model'))
import pdc
src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
meta = {}
for f in pdc.names(src, 'test'):
    im, lab = pdc.read(f, 1600)
    n = 'pdc_' + os.path.basename(f)[:-4]
    meta[n] = {'w': im.width, 'h': im.height, 'bright': False, 'n': int(lab.max())}
    open(os.path.join(out, n + '.raw'), 'wb').write(np.array(im.convert('RGBA')).tobytes())
    lab.tofile(os.path.join(out, n + '.gt'))
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print(len(meta), 'images', sum(m['n'] for m in meta.values()), 'gt particles')
