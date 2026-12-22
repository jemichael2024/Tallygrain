"""Prepare real HRTEM images with hand-drawn outlines for eval_hrtem.js.
Source: "Segmented high-resolution transmission electron microscopy images of nanoparticles" (Scott lab, UC Berkeley),
https://zenodo.org/records/8201849, CC0. Download and unzip e.g. 2022_10_25_5nm_Au_nanoparticles_on_UTC.zip and
2023_01_23_5nm_CdSe_nanoparticles_on_UTC.zip. Images are downsized to 1600 px, as the app does.
The masks are particle / not particle, so touching particles are one blob in them. Blobs with a clearly notched
outline (they fill under 92% of their convex hull) are listed as `skip`: nobody drew where one particle ends, so
they cannot be scored one by one.
Usage: python3 bench/prep_hrtem_real.py UNZIPPED_DIR OUT_DIR [NAME_FILTER]"""
import sys, os, glob, json
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import ConvexHull
Image.MAX_IMAGE_PIXELS = None
src, out = sys.argv[1], sys.argv[2]
only = sys.argv[3] if len(sys.argv) > 3 else ''
os.makedirs(out, exist_ok=True)
SIZE, NM_PER_PX = 1600, 0.0197   # camera pixel size at 330 kx (approximate: only used to print sizes in nm)
meta = {}
for f in sorted(glob.glob(os.path.join(src, '**', 'Images', f'*{only}*.jpeg'), recursive=True)):
    n = os.path.basename(f)[:-5]
    lab = glob.glob(os.path.join(os.path.dirname(f), '..', 'Labels', n + '_label.png')) + \
          glob.glob(os.path.join(os.path.dirname(f), '..', 'Labels', n + '_label_compiled.png'))
    if '.ipynb' in f or not lab: continue
    im = Image.open(f).convert('L'); W = im.width
    m = np.array(Image.open(lab[0]).convert('L').resize((SIZE, SIZE), Image.NEAREST)) > 0
    cc, k = ndimage.label(m)
    area = ndimage.sum(m, cc, np.arange(1, k + 1))
    for i, a in enumerate(area):
        if a < 100: cc[cc == i + 1] = 0             # stray specks in the masks
    skip = []
    for i, box in enumerate(ndimage.find_objects(cc)):
        if box is None: continue
        y, x = np.nonzero(cc[box] == i + 1)
        corners = np.concatenate([np.stack([x + dx, y + dy], 1) for dx in (0, 1) for dy in (0, 1)])
        if len(x) / ConvexHull(corners).volume < 0.92: skip.append(i + 1)
    im = im.resize((SIZE, SIZE), Image.BILINEAR)
    open(os.path.join(out, n + '.raw'), 'wb').write(np.array(im.convert('RGBA')).tobytes())
    cc.astype(np.int32).tofile(os.path.join(out, n + '.gt'))
    meta[n] = {'w': SIZE, 'h': SIZE, 'bright': False, 'nmPerPx': NM_PER_PX * W / SIZE, 'n': int((area >= 100).sum()), 'skip': skip}
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print(len(meta), 'images', sum(m['n'] for m in meta.values()), 'outlined blobs,', sum(len(m['skip']) for m in meta.values()), 'of them touching particles')
