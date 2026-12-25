"""Paints public/ground.webp: the ground materials, eight tiling squares in a strip.

Each square is 512 texels for 128 world pixels. It is built as a height field
(stones, clods, cracks), lit from the upper right like everything else in the
game, and written as a pattern round mid-grey that the shader multiplies onto
the colour of the material. Run: python3 scripts/ground.py
"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

N = 512
yy, xx = np.mgrid[0:N, 0:N].astype(float)


def noise(rng, cells, cy=None):
    """Smooth tiling noise with `cells` bumps across, 0..1."""
    cy = cy or cells
    g = rng.random((cy, cells))
    return map_coordinates(g, [yy * cy / N, xx * cells / N], order=3, mode="grid-wrap")


def fbm(rng, cells, octaves=5, gain=0.5, cy=None):
    out, amp, tot = 0, 1, 0
    cy = cy or cells
    for _ in range(octaves):
        out = out + amp * noise(rng, cells, cy)
        tot += amp
        amp *= gain
        cells *= 2
        cy *= 2
        if max(cells, cy) > N:
            break
    return out / tot


def points(rng, n):
    """Points spread fairly evenly, by best of several throws."""
    pts = [rng.random(2) * N]
    while len(pts) < n:
        t = cKDTree(np.array(pts), boxsize=N)
        c = rng.random((8, 2)) * N
        pts.append(c[np.argmax(t.query(c)[0])])
    return np.array(pts) % N


def cells(rng, n, warp=0.0, wc=16):
    """Distance to the nearest two of n points, which one it was, and the offset."""
    p = points(rng, n)
    wx = xx + warp * (fbm(rng, wc, 3) - 0.5)
    wy = yy + warp * (fbm(rng, wc, 3) - 0.5)
    q = np.stack([wy.ravel() % N, wx.ravel() % N], 1)
    d, i = cKDTree(p, boxsize=N).query(q, k=2)
    off = (q - p[i[:, 0]] + N / 2) % N - N / 2
    s = (N, N)
    return d[:, 0].reshape(s), d[:, 1].reshape(s), i[:, 0].reshape(s), off[:, 0].reshape(s), off[:, 1].reshape(s)


def light(h, k):
    """Lights a height field from the upper right: 0 in shade, 1 facing the sun."""
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    l = np.sqrt(gx * gx + gy * gy + 1)
    return np.clip((-gx * 0.46 + gy * 0.66 + 0.6) / l, 0, 1)


def hollow(h, r):
    """How deep a spot lies below what is round it: shade in the cracks."""
    return np.clip(gaussian_filter(h, r, mode="wrap") - h, 0, None)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def stones(rng, n, lo, hi, warp=10, squash=0.75, wc=24):
    """Rounded stones lying apart in the ground: height 0..1, and which one."""
    d1, d2, i, oy, ox = cells(rng, n, warp, wc)
    size = lo + (hi - lo) * rng.random(n) ** 2.2
    turn = rng.random(n) * np.pi
    c, s = np.cos(turn)[i], np.sin(turn)[i]
    u, v = ox * c + oy * s, (oy * c - ox * s) / squash
    r = np.sqrt(u * u + v * v) / size[i]
    # Never past half way to the neighbour, so no two run into each other.
    r = np.maximum(r, 1 - (d2 - d1) / 9)
    return np.sqrt(np.clip(1 - r * r, 0, 1)), i


def cracks(rng, n, warp, width):
    d1, d2, *_ = cells(rng, n, warp, 10)
    return np.clip(1 - (d2 - d1) / width, 0, 1)


def tinted(v, tint):
    return np.stack([v * t for t in tint], -1)


def earth(seed, stone=1.0, rough=1.0):
    rng = np.random.default_rng(seed)
    # Clods and streaks pressed flat by their own weight, then crumbs, then grit.
    lay = fbm(rng, 6, 5, 0.6, 16)
    clod = fbm(rng, 26, 4, 0.62, 40)
    crumb = fbm(rng, 90, 3, 0.7)
    grit = gaussian_filter(rng.random((N, N)), 0.8, mode="wrap")
    h = lay * 26 + clod * 15 + crumb * 7 * rough + grit * 6 * rough
    v = 0.16 + 0.60 * light(h, 0.42) - hollow(h, 7) * 0.035 + (lay - 0.5) * 0.30 + (grit - 0.5) * 0.34
    col = tinted(v, (1.02, 1.0, 0.97))
    for n, lo, hi, tone in ((520, 1.8, 5.5, 0.80), (64, 6, 17, 0.88)):
        b, i = stones(rng, n, lo, hi)
        keep = (rng.random(n) < 0.62 * stone)[i]
        b = b * keep
        sh = light(b * hi * 1.1 + crumb * 3 + grit * 2, 0.5)
        t = (tone + 0.2 * (rng.random(n) - 0.5))[i] * (0.30 + 0.95 * sh) + (crumb - 0.5) * 0.16
        warm = rng.random(n)[i]
        c = np.stack([t * (0.92 + 0.10 * warm), t * 1.02, t * (1.30 - 0.22 * warm)], -1)
        # The soil is dark where it closes round a stone.
        ring = np.clip(gaussian_filter((b > 0.02).astype(float), 2.2, mode="wrap") - (b > 0.02), 0, 1)
        col *= (1 - 0.55 * ring)[..., None]
        a = smooth(0.02, 0.35, b)[..., None]
        col = col * (1 - a) + c * a
    # Fine roots and old cracks.
    k = np.clip(1 - np.abs(fbm(rng, 5, 4, 0.55) - 0.5) / 0.006, 0, 1) * smooth(0.5, 0.62, noise(rng, 7))
    col *= (1 - 0.42 * k)[..., None]
    return col


def rock(seed):
    rng = np.random.default_rng(seed)
    d1, d2, i, oy, ox = cells(rng, 34, 46, 9)
    tilt = rng.random((34, 2)) - 0.5
    # Some joints are open, some have long closed.
    gap = 1 - (1 - smooth(0, 11, d2 - d1)) * smooth(0.40, 0.62, fbm(rng, 6, 3))
    fine = fbm(rng, 24, 5, 0.6)
    lay = fbm(rng, 4, 5, 0.6, 22)
    grit = gaussian_filter(rng.random((N, N)), 0.7, mode="wrap")
    h = gap * 17 + (tilt[i, 0] * oy + tilt[i, 1] * ox) * 0.75 + fine * 16 + lay * 18 + grit * 4
    v = 0.12 + 0.66 * light(h, 0.34) - hollow(h, 5) * 0.030 + (rng.random(34)[i] - 0.5) * 0.12 + (lay - 0.5) * 0.24
    hair = np.clip(1 - np.abs(fbm(rng, 6, 5, 0.6) - 0.5) / 0.007, 0, 1)
    v *= 1 - 0.38 * hair
    v += 0.12 * smooth(0.72, 0.80, fbm(rng, 9, 3)) * (grit > 0.5)
    return tinted(v, (1.01, 1.0, 0.985))


def coal(seed):
    rng = np.random.default_rng(seed)
    out = 0
    h = 0
    for n, w in ((130, 0.65), (620, 0.35)):
        d1, d2, i, oy, ox = cells(rng, n, 10, 20)
        t = (rng.random((n, 2)) - 0.5) * 2.2
        h = h + w * ((t[i, 0] * oy + t[i, 1] * ox) + smooth(0, 5, d2 - d1) * 9)
        out = out + w * rng.random(n)[i]
    l = light(h, 0.55)
    v = 0.10 + 0.42 * l + 0.14 * out - hollow(h, 4) * 0.03
    # Broken coal is glass: here and there a face throws the light back.
    v += 1.0 * smooth(0.90, 0.995, l) * smooth(0.45, 0.8, out)
    return tinted(v, (0.97, 1.0, 1.06))


def lumps(seed, host, n, lo, hi, share, tint, shine, mud):
    """Lumps of something worth having, close together in a darker host."""
    rng = np.random.default_rng(seed)
    base = host * 0.62 * np.array(mud)
    grit = fbm(rng, 60, 3, 0.7)
    for m, a0, a1, s in ((n, lo, hi, share), (n * 5, lo * 0.35, hi * 0.42, share * 0.62)):
        d1, d2, i, oy, ox = cells(rng, m, 14, 26)
        size = (a0 + (a1 - a0) * rng.random(m))[i]
        r = np.maximum(d1 / size, 1 - (d2 - d1) / 7)
        b = np.sqrt(np.clip(1 - r * r, 0, 1)) * (rng.random(m) < s)[i]
        # Knobbly, not balls: each has flats of its own.
        t = (rng.random((m, 2)) - 0.5) * 1.1
        h = b * size * 0.9 + (t[i, 0] * oy + t[i, 1] * ox) * 0.6 + grit * 7
        l = light(h, 0.5)
        v = 0.16 + 0.62 * l + shine * smooth(0.86, 0.99, l) + 0.1 * (rng.random(m)[i] - 0.5)
        ring = np.clip(gaussian_filter((b > 0.02).astype(float), 3, mode="wrap") - (b > 0.02), 0, 1)
        base = base * (1 - 0.6 * ring)[..., None]
        a = smooth(0.02, 0.3, b)[..., None]
        base = base * (1 - a) + tinted(v, tint) * a
    return base


def sand(seed):
    rng = np.random.default_rng(seed)
    wob = fbm(rng, 4, 4) * 1.6
    rip = 0.5 + 0.5 * np.sin((yy / N * 22 + wob * 2.2) * 2 * np.pi)
    grit = gaussian_filter(rng.random((N, N)), 0.6, mode="wrap")
    h = rip * 5 + fbm(rng, 10, 4) * 16 + grit * 5
    v = 0.18 + 0.52 * light(h, 0.34) + (grit - 0.5) * 0.36 + (fbm(rng, 5, 3) - 0.5) * 0.12
    v[rng.random((N, N)) > 0.996] *= 0.62
    return tinted(v, (1.01, 1.0, 0.98))


def granite(seed):
    rng = np.random.default_rng(seed)
    d1, d2, i, oy, ox = cells(rng, 15, 40, 7)
    t = rng.random((15, 2)) - 0.5
    fine = fbm(rng, 18, 5, 0.62)
    gap = 1 - (1 - smooth(0, 14, d2 - d1)) * smooth(0.36, 0.60, fbm(rng, 5, 3))
    h = gap * 24 + (t[i, 0] * oy + t[i, 1] * ox) * 0.7 + fine * 20
    v = 0.14 + 0.62 * light(h, 0.32) - hollow(h, 6) * 0.03
    # Crystals: pale, dark and in between.
    _, _, k, *_ = cells(rng, 5200, 4, 60)
    s = rng.random(5200)[k]
    v += 0.13 * (s > 0.80) - 0.12 * (s < 0.20)
    return tinted(v, (0.99, 1.0, 1.02))


def finish(c, mean=0.5, spread=0.155):
    """Mid-grey on average and as strong as the others, in linear steps."""
    m = c.mean()
    s = c.mean(-1).std()
    return np.clip(mean + (c - m) * (spread / s), 0.02, 1)


layers = [
    finish(earth(3), 0.5, 0.125),
    finish(rock(11), 0.5, 0.125),
    finish(coal(21), 0.5, 0.17),
    finish(lumps(31, finish(rock(32)), 90, 13, 27, 0.80, (1.16, 0.96, 0.86), 0.25, (0.80, 1.0, 1.12)), 0.5, 0.16),
    finish(lumps(41, finish(earth(42, 0.3)), 110, 12, 27, 0.86, (1.03, 1.0, 0.90), 0.75, (0.80, 0.66, 1.0)), 0.5, 0.19),
    finish(sand(51), 0.5, 0.075),
    finish(granite(61), 0.5, 0.14),
    finish(earth(71, 0.45, 0.8), 0.5, 0.12),
]
strip = (np.concatenate(layers, 0) * 255 + 0.5).astype(np.uint8)
Image.fromarray(strip).save(sys.argv[1] if len(sys.argv) > 1 else "public/ground.webp", quality=72, method=6)
