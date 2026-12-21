"""Simulate HRTEM images of gold nanoparticles on amorphous carbon with known outlines, for eval_hrtem.js.
These are SIMULATED images, not real micrographs. Each one is built from atom positions:
  1. fcc gold ellipsoids, some on a zone axis, some showing one set of planes, some tilted off axis (no fringes);
  2. an amorphous carbon film made of randomly placed atoms;
  3. weak-phase-object imaging: the projected potential goes through the microscope's contrast transfer
     function (300 kV, random defocus), which produces the fringes and the carbon speckle;
  4. a little absorption, so gold is darker than carbon on average, uneven lighting, electron counting noise.
Usage: python3 bench/prep_hrtem.py OUT_DIR [images] [seed]"""
import sys, os, json
import numpy as np
from PIL import Image

out = sys.argv[1]
count = int(sys.argv[2]) if len(sys.argv) > 2 else 24
seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1
os.makedirs(out, exist_ok=True)
A_AU, LAMBDA, CS = 0.408, 0.00197, 1.2e6   # nm: gold lattice constant, 300 kV wavelength, spherical aberration
OUT, PAD = 1024, 64                          # saved size (px); margin simulated then cut off, so nothing wraps around
N = OUT + 2 * PAD


def rotation(axis, inplane):
    """Rotation that puts the crystal direction `axis` along the beam (z), then spins the image."""
    z = np.array(axis, float); z /= np.linalg.norm(z)
    x = np.cross(z, [0.31, 0.77, 0.55]); x /= np.linalg.norm(x)
    c, s = np.cos(inplane), np.sin(inplane)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]]) @ np.array([x, np.cross(z, x), z])


def splat(img, x, y, weight):
    """Add point atoms to the image with bilinear weights."""
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0
    for dx, dy, f in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
        xx, yy = x0 + dx, y0 + dy
        ok = (xx >= 0) & (yy >= 0) & (xx < N) & (yy < N)
        img += np.bincount(yy[ok] * N + xx[ok], weights=weight * f[ok], minlength=N * N).reshape(N, N)


meta = {}
for k in range(count):
    r = np.random.default_rng(seed * 1000 + k)
    px = r.uniform(0.028, 0.05)                       # nm per pixel
    gold, labels, parts = np.zeros((N, N)), np.zeros((N, N), np.int32), []
    target, tries = r.integers(6, 16), 0
    while len(parts) < target and tries < 400:
        tries += 1
        d = r.uniform(max(2.0, 55 * px), min(8.0, 220 * px))
        semi = d / 2 * np.array([1, r.uniform(0.8, 1), r.uniform(0.7, 1)])
        cx, cy, R = r.uniform(0, N), r.uniform(0, N), semi[0] / px
        if any(np.hypot(cx - p[0], cy - p[1]) < (R + p[2]) * 0.98 for p in parts):
            continue
        parts.append((cx, cy, R))
        kind = r.choice(['zone', 'planes', 'off'], p=[0.4, 0.45, 0.15])
        if kind == 'zone':
            axis = [[1, 1, 0], [1, 0, 0]][r.integers(2)]
        elif kind == 'planes':                        # beam lies in the (111) planes, away from a zone axis
            u, v, t = np.array([1, -1, 0]) / 2 ** .5, np.array([1, 1, -2]) / 6 ** .5, r.uniform(0.15, 0.37)
            axis = u * np.cos(t) + v * np.sin(t)
        else:
            axis = [0.9, 0.37, 0.21]
        m = int(np.ceil(semi[0] / A_AU)) + 2
        g = np.arange(-m, m + 1)
        cell = np.stack(np.meshgrid(g, g, g, indexing='ij'), -1).reshape(-1, 3)
        pos = (cell[:, None] + np.array([[0, 0, 0], [.5, .5, 0], [.5, 0, .5], [0, .5, .5]])).reshape(-1, 3) * A_AU
        pos = pos[(pos ** 2).sum(1) < semi[0] ** 2 * 1.01] @ rotation(axis, r.uniform(0, 2 * np.pi)).T
        th = r.uniform(0, np.pi); c, s = np.cos(th), np.sin(th)
        inside = lambda x, y: ((c * x + s * y) / semi[0]) ** 2 + ((-s * x + c * y) / semi[1]) ** 2
        pos = pos[inside(pos[:, 0], pos[:, 1]) + (pos[:, 2] / semi[2]) ** 2 < 1]
        splat(gold, pos[:, 0] / px + cx, pos[:, 1] / px + cy, 0.35 * r.uniform(0.3, 1))
        yy, xx = np.mgrid[0:N, 0:N]
        labels[inside((xx - cx) * px, (yy - cy) * px) < 1] = len(parts)
    thick = r.uniform(2, 6)                           # carbon film thickness, nm
    nc = int(100 * thick * (N * px) ** 2)
    carbon = np.zeros((N, N)); splat(carbon, r.uniform(0, N, nc), r.uniform(0, N, nc), 0.07)
    fy, fx = np.meshgrid(np.fft.fftfreq(N, px), np.fft.fftfreq(N, px), indexing='ij')
    q2 = fx ** 2 + fy ** 2
    defocus = r.uniform(40, 90)
    chi = np.pi * LAMBDA * q2 * (0.5 * CS * LAMBDA ** 2 * q2 - defocus)
    envelope = np.exp(-q2 / (2 * 3.2 ** 2))
    F = np.fft.fft2(gold + carbon) / px ** 2 * 0.006
    absorb = np.fft.fft2(gold + carbon) / px ** 2 * r.uniform(0.0002, 0.0012) * np.exp(-q2 / (2 * 0.8 ** 2))
    I = np.real(np.fft.ifft2(2 * F * np.sin(chi) * envelope - absorb))
    yy, xx = np.mgrid[0:N, 0:N] / N - 0.5              # uneven illumination across the frame
    I = 1 + I - I.mean() + r.uniform(-0.15, 0.15) * xx + r.uniform(-0.15, 0.15) * yy
    I = np.clip(I[PAD:-PAD, PAD:-PAD], 0.05, None)
    labels = np.ascontiguousarray(labels[PAD:-PAD, PAD:-PAD])
    dose = r.uniform(30, 300)                         # electrons per pixel
    I = r.poisson(I * dose) / dose
    lo, hi = np.percentile(I, [0.2, 99.8])
    g8 = np.clip((I - lo) / (hi - lo) * 255, 0, 255).astype(np.uint8)
    n = f'hrtem_sim_{k:02d}'
    im = Image.fromarray(g8); im.save(os.path.join(out, n + '.png'))
    open(os.path.join(out, n + '.raw'), 'wb').write(np.array(im.convert('RGBA')).tobytes())
    labels.tofile(os.path.join(out, n + '.gt'))
    meta[n] = {'w': OUT, 'h': OUT, 'bright': False, 'nmPerPx': px, 'n': len(np.unique(labels[labels > 0]))}
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print(len(meta), 'images', sum(m['n'] for m in meta.values()), 'particles')
