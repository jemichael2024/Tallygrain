"""Load the experimental Pd/C TEM images and expert masks of the nNPipe resources (Zenodo record 7024893, CC BY 4.0;
Treder et al.). 96 bright-field images, 2048 px, with binary masks. SRC is the unzipped nNPipe_resources folder."""
import glob, os
import numpy as np
from PIL import Image
from scipy import ndimage

# Held out for testing: all 400kX images, plus the last ten 300kX images (a block, since neighbours look alike).
N_TEST_300 = 10


def names(src, split):
    root = os.path.join(src, 'experimental_images/pd_c/img')
    lo = sorted(glob.glob(os.path.join(root, '300kX/*.tif'))); hi = sorted(glob.glob(os.path.join(root, '400kX/*.tif')))
    return lo[:-N_TEST_300] if split == 'train' else lo[-N_TEST_300:] + hi


def read(path, size):
    """Grayscale image and label map (one id per connected mask region), resized to size x size px."""
    im = Image.open(path).convert('L').resize((size, size), Image.BILINEAR)
    gt = Image.open(path.replace('/img/', '/gt/').replace('.tif', '_gt.tif')).convert('L').resize((size, size), Image.BILINEAR)
    lab, _ = ndimage.label(np.asarray(gt) > 127, structure=np.ones((3, 3)))
    return im, lab.astype(np.int32)
