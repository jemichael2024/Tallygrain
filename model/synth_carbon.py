"""Synthetic bright-field TEM images of small metal particles on a grainy carbon support, with exact masks.

synth.py draws particles on a mostly smooth film. Here the support is built like carbon black: overlapping spheres
whose thickness darkens the image, with vacuum around them, and phase-contrast grain (band-passed noise, sometimes
curved graphitic fringes) whose strength follows the carbon thickness. The grain is as dark as the particles pixel by
pixel, which is what makes real Pt/C images hard. Particles are always dark.
Returns the same dict layout as train.load(): img (z-scored float32), fg and core (bool masks).
"""
import math, random
import numpy as np
from scipy import ndimage


def _noise(size, sigma):
    """Gaussian-filtered white noise with unit standard deviation."""
    n = ndimage.gaussian_filter(np.random.randn(size, size).astype(np.float32), sigma)
    return n / (n.std() + 1e-6)


def _grain(size, wavelength):
    """Band-passed noise: speckle with a typical spacing of about `wavelength` px."""
    s = wavelength / 5
    n = ndimage.gaussian_filter(np.random.randn(size, size).astype(np.float32), s)
    n -= ndimage.gaussian_filter(n, 1.6 * s)
    return n / (n.std() + 1e-6)


def _support(size, rng):
    """Carbon thickness (0 = vacuum, about 1 = one sphere thick) and a curved-fringe phase map."""
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    thick = np.zeros((size, size), np.float32); phase = np.zeros((size, size), np.float32)
    if rng.random() < 0.3:  # support fills the frame
        thick += 0.5
    R0 = rng.uniform(0.12, 0.5) * size
    x, y = rng.uniform(0, size), rng.uniform(0, size)
    for _ in range(rng.randint(3, 14)):  # chain of touching spheres
        R = R0 * rng.uniform(0.7, 1.3)
        d2 = (xx - x) ** 2 + (yy - y) ** 2
        inside = d2 < R * R
        thick[inside] += np.sqrt(1 - d2[inside] / (R * R))
        phase[inside] = np.sqrt(d2[inside])
        t = rng.uniform(0, 2 * math.pi)
        x = min(size, max(0, x + 1.3 * R * math.cos(t))); y = min(size, max(0, y + 1.3 * R * math.sin(t)))
    # Uneven thickness and a slightly ragged outline
    thick *= 1 + 0.2 * _noise(size, rng.uniform(10, 40))
    return ndimage.gaussian_filter(thick.clip(0, 4), rng.uniform(1, 3)), phase


def make(size=512, rng=random):
    thick, phase = _support(size, rng)
    d0 = math.exp(rng.uniform(math.log(8), math.log(55)))  # median particle diameter, px
    spread = rng.uniform(0.12, 0.45)
    on_support = np.argwhere(thick > 0.15)
    if len(on_support) == 0: return make(size, rng)
    cover = rng.uniform(0.03, 0.35)
    n = int(min(600, cover * len(on_support) / (math.pi * d0 * d0 / 4))) + 1

    fg = np.zeros((size, size), bool); core = np.zeros((size, size), bool)
    metal = np.zeros((size, size), np.float32)
    placed = []
    for _ in range(n * 4):
        if len(placed) >= n: break
        cy, cx = on_support[rng.randrange(len(on_support))]
        r = max(2.5, 0.5 * d0 * math.exp(rng.gauss(0, spread)))
        # Particles may overlap a little in projection, but not sit on top of each other
        if any((cy - y) ** 2 + (cx - x) ** 2 < (0.75 * (r + q)) ** 2 for y, x, q in placed): continue
        placed.append((cy, cx, r))
        ar = 1 + abs(rng.gauss(0, 0.15)); a, b = r * math.sqrt(ar), r / math.sqrt(ar)
        ang = rng.uniform(0, math.pi); c, s = math.cos(ang), math.sin(ang)
        m = int(a) + 2
        y0, y1, x0, x1 = max(0, cy - m), min(size, cy + m + 1), max(0, cx - m), min(size, cx + m + 1)
        yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32); yy -= cy; xx -= cx
        th = np.arctan2(yy, xx)
        wobble = 1 + rng.uniform(0, 0.08) * np.cos(rng.randint(3, 6) * th + rng.uniform(0, 6))  # faceted outline
        rho = np.sqrt(((xx * c + yy * s) / a) ** 2 + ((yy * c - xx * s) / b) ** 2) / wobble
        inside = rho < 1
        # Mass-thickness contrast of a rounded particle; diffraction makes some much darker than others
        prof = np.where(inside, (1 - rho.clip(0, 1) ** 2) ** rng.uniform(0.1, 0.5), 0) * math.exp(rng.gauss(0, 0.35))
        metal[y0:y1, x0:x1] += prof
        fg[y0:y1, x0:x1] |= inside; core[y0:y1, x0:x1] |= rho < 0.5

    grain = _grain(size, rng.uniform(4, 14))
    if rng.random() < 0.4:  # graphitic fringes following the sphere surface
        lam = rng.uniform(5, 12)
        fringe = np.sin(2 * math.pi * phase / lam + 1.5 * _noise(size, lam))
        grain = 0.6 * grain + 0.8 * fringe * (0.5 + 0.5 * _noise(size, 2 * lam)).clip(0, 2)
    contrast = rng.uniform(0.15, 0.5)
    img = np.exp(-rng.uniform(0.05, 0.3) * thick - contrast * metal)
    img *= 1 + contrast * rng.uniform(0.1, 0.55) * grain * np.sqrt(thick.clip(0, 2)) * (1 - 0.4 * fg)
    img *= 1 + 0.03 * _noise(size, 80)
    img = ndimage.gaussian_filter(img, rng.uniform(0.4, 1.5))
    img += np.random.randn(size, size).astype(np.float32) * rng.uniform(0.005, 0.06)
    if rng.random() < 0.3:  # display contrast stretched until the vacuum saturates
        lo, hi = np.quantile(img, [0.001, rng.uniform(0.6, 0.98)]); img = img.clip(lo, hi)
    img = ((img - img.mean()) / (img.std() + 1e-6)).astype(np.float32)
    return dict(img=img, fg=fg, core=core, boxes=[])


def make_seeded(seed):
    random.seed(seed); np.random.seed(seed)
    return make()


if __name__ == '__main__':  # write a few examples for a visual check
    import sys, os
    from PIL import Image
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    random.seed(1); np.random.seed(1)
    for i in range(9):
        d = make(); lo, hi = np.quantile(d['img'], [0.002, 0.998])
        g = ((d['img'] - lo) / (hi - lo) * 255).clip(0, 255).astype(np.uint8)
        Image.fromarray(np.concatenate([g, d['fg'] * np.uint8(255)], 1)).save(f'{out}/carbon_{i}.png')
