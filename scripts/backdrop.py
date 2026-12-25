"""Paints public/backdrop.webp: mountains, wooded hills and clouds.

All three are rendered, not drawn: the mountains and hills from a height field
seen across a valley, the clouds from a small volume lit by the sun. They are
kept as light, second channel (snow or meadow) and coverage, stacked as grey
pictures, and the shader colours them to the climate.
Run: python3 scripts/backdrop.py
"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

W = 2048
rng = np.random.default_rng(8)


def grid(cx, cz, nx, nz, r):
    """Smooth noise over nx by nz, tiling in x."""
    g = r.random((cz + 4, cx))
    zz, xx = np.mgrid[0:nz, 0:nx].astype(float)
    x = xx * cx / nx
    z = zz * cz / nz
    pad = np.concatenate([g[:, -4:], g, g[:, :4]], 1)
    return map_coordinates(pad, [z + 1, x + 4], order=3, mode="nearest")


def relief(nx, nz, cx, cz, octaves, r, ridged):
    out, amp, w = 0, 1.0, 1.0
    tot = 0
    for _ in range(octaves):
        n = grid(cx, cz, nx, nz, r)
        if ridged:
            n = 1 - np.abs(n * 2 - 1)
            n = n * n * w
            # Fine crags only where there is a ridge for them to be on.
            w = np.clip(n * 1.7, 0, 1)
        out = out + n * amp
        tot += amp
        amp *= 0.5
        cx *= 2
        cz *= 2
        if cx > nx // 2:
            break
    return out / tot


def across(h, light, extra, rows, lift, rise, base):
    """Looks across a height field: near rows hide far ones. Rows run far to near."""
    nz = h.shape[0]
    L = np.zeros((rows, W))
    E = np.zeros((rows, W))
    A = np.zeros((rows, W))
    for z in range(nz):
        t = z / (nz - 1)
        y = base + t * rise - h[z] * lift
        top = np.clip(y, 0, rows)
        r = np.arange(rows)[:, None]
        a = np.clip(r - top[None, :] + 1, 0, 1)
        L = L * (1 - a) + a * light[z]
        E = E * (1 - a) + a * extra[z]
        A = np.maximum(A, a)
    return L, E, A


def warp(h, dx, dz):
    """Pulls a field about, so ridges bend and fork instead of running straight."""
    nz, nx = h.shape
    zz, xx = np.mgrid[0:nz, 0:nx].astype(float)
    p = np.concatenate([h, h[:, :8]], 1)
    return map_coordinates(p, [np.clip(zz + dz, 0, nz - 1), (xx + dx) % nx], order=1, mode="nearest")


def mountains(rows):
    nz = 1500
    # Straight flanks meeting in an edge, as rock breaks, at every size.
    def edges(cx, cz, octaves, gain):
        out, amp, tot = 0, 1.0, 0
        for _ in range(octaves):
            out = out + amp * (1 - np.abs(grid(cx, cz, W, nz, rng) * 2 - 1))
            tot += amp
            amp *= gain
            cx = cx * 2 + 1
            cz = cz * 2 + 1
        return out / tot

    wx = (relief(W, nz, 11, 6, 5, rng, False) - 0.5) * 190
    wz = (relief(W, nz, 11, 6, 5, rng, False) - 0.5) * 190
    h = warp(edges(9, 4, 7, 0.47), wx, wz)
    h = (h - h.min()) / (h.max() - h.min())
    big = grid(6, 3, W, nz, rng)
    t = np.linspace(0, 1, nz)[:, None]
    back = np.exp(-(((t - 0.25) / 0.30) ** 2))
    h = h * (0.22 + 0.78 * back) * (0.55 + 0.6 * big)
    lift = 400
    gx = (np.roll(h, -2, 1) - np.roll(h, 2, 1)) / 4 * lift
    gz = np.gradient(gaussian_filter(h, (2, 0)), axis=0) * lift * 2.2
    n = np.sqrt(gx * gx + gz * gz + 1)
    sun = np.clip((-gx * 0.80 - gz * 0.05 + 0.62) / n, 0, 1)
    light = np.clip(0.16 + 0.86 * sun, 0, 1)
    steep = np.sqrt(gx * gx + gz * gz)
    line = h + 0.12 * (relief(W, nz, 70, 50, 4, rng, False) - 0.5) - np.clip(steep - 1.0, 0, 3) * 0.075
    snow = np.clip((line - 0.27) / 0.03, 0, 1)
    top = (h * lift - t * 200).max()
    return across(h, light, snow, rows, lift, 200, top + 14)


def hills(rows):
    nz = 260
    h = relief(W, nz, 6, 2, 4, rng, False)
    t = np.linspace(0, 1, nz)[:, None]
    wood = relief(W, nz, 14, 7, 4, rng, False)
    gx = (np.roll(h, -2, 1) - np.roll(h, 2, 1)) * 60
    light = np.clip(0.55 - gx * 0.35 + 0.10 * (relief(W, nz, 120, 60, 2, rng, False) - 0.5), 0, 1)
    lift, rise, base = 120, rows + 40, 104
    # Room above the highest crown, or the sheet's edge cuts the ridge off flat.
    crown = (t * rise - h * lift - (15 + 17 * t) * 1.3).min()
    base = 5 - crown
    print("hills start at", base)
    L = np.zeros((rows, W))
    E = np.zeros((rows, W))
    A = np.zeros((rows, W))
    rr = np.arange(rows)[:, None]
    for z in range(nz):
        tz = z / (nz - 1)
        y = base + tz * rise - h[z] * lift
        a = np.clip(rr - y[None] + 1, 0, 1)
        L = L * (1 - a) + a * light[z] * 0.9
        E = E * (1 - a) + a
        A = np.maximum(A, a)
        # Trees along this row, bigger the nearer they stand.
        size = 15 + 17 * tz
        for _ in range(int(150 - 60 * tz)):
            x = int(rng.integers(0, W))
            if wood[z, x] < 0.47 - 0.05 * rng.random():
                continue
            s = size * (0.65 + 0.6 * rng.random())
            foot = y[x] + 1
            tone = light[z, x] * (0.55 + 0.35 * rng.random())
            fir = rng.random() < 0.72
            hw = int(s * (0.24 if fir else 0.36)) + 1
            y0 = max(0, int(foot - s))
            y1 = min(rows, int(foot) + 1)
            if y1 <= y0:
                continue
            v = (np.arange(y0, y1) - (foot - s)) / s
            u = np.arange(-hw, hw + 1)
            if fir:
                saw = 0.72 + 0.28 * ((v * (4 + s / 9)) % 1)
                half = np.maximum(0.3, v * hw * saw)
            else:
                half = hw * np.sqrt(np.clip(1 - ((v - 0.42) / 0.42) ** 2, 0, 1)) + (v > 0.8) * 0.6
            half = half[:, None] + (rng.random((len(v), 1)) - 0.5) * 0.9
            a = np.clip(half - np.abs(u)[None] + 0.5, 0, 1)
            lit = tone * (0.72 + 0.62 * np.clip(u / hw, -1, 1)[None] - 0.25 * v[:, None] + 0.4 * (rng.random(a.shape) - 0.5))
            cols = (x + u) % W
            L[y0:y1, cols] = L[y0:y1, cols] * (1 - a) + a * np.clip(lit, 0.02, 1)
            E[y0:y1, cols] *= 1 - a
            A[y0:y1, cols] = np.maximum(A[y0:y1, cols], a)
    return L, E, A


def cloud(w, h, r, flat):
    """One cumulus: heaped balls with a frayed skin, lit from the upper right."""
    d = 96
    w2, h2 = w // 2, h // 2
    z, y, x = np.mgrid[0:d, 0:h2, 0:w2].astype(np.float32)
    dens = np.full((d, h2, w2), -9.0, np.float32)
    floor = h2 * 0.82
    balls = []
    for k in range(9):
        u = (k + r.random()) / 9 * 2 - 1
        tall = (1 - abs(u) ** 1.7) * flat
        rad = h2 * (0.09 + 0.16 * tall * (0.6 + 0.5 * r.random()))
        balls.append((w2 * (0.5 + 0.33 * u), floor - rad * 0.4 - tall * h2 * 0.30 * r.random(), d * (0.5 + 0.12 * (r.random() - 0.5)), rad))
    # Each heap throws up smaller ones, and those smaller ones again.
    for share in (0.52, 0.5):
        for cx, cy, cz, rad in list(balls):
            for _ in range(7):
                a = r.random() * np.pi * 2
                e = np.arccos(r.random() * 1.3 - 0.3)
                q = rad * share * (0.7 + 0.5 * r.random())
                if q < 2.2:
                    continue
                balls.append((cx + np.sin(e) * np.cos(a) * rad * 0.86, cy - np.cos(e) * rad * 0.86, cz + np.sin(e) * np.sin(a) * rad * 0.86, q))
    for cx, cy, cz, rad in balls:
        rad = min(rad, cz - 3, d - 3 - cz)
        if rad < 2:
            continue
        m = int(rad) + 5
        sl = (slice(max(0, int(cz) - m), int(cz) + m), slice(max(0, int(cy) - m), int(cy) + m), slice(max(0, int(cx) - m), int(cx) + m))
        q = rad - np.sqrt((x[sl] - cx) ** 2 + (y[sl] - cy) ** 2 + (z[sl] - cz) ** 2)
        if q.size:
            dens[sl] = np.maximum(dens[sl], q / 5)
    f = np.zeros_like(dens)
    amp = 1.0
    for c in (14, 28, 56, 112):
        g = r.random((c * d // w2 + 4, c * h2 // w2 + 4, c + 4)).astype(np.float32)
        f += amp * (map_coordinates(g, [z * c / w2 + 1, y * c / w2 + 1, x * c / w2 + 1], order=1) - 0.5)
        amp *= 0.72
    dens = dens + f * 1.25
    # The base is level, and torn.
    dens -= np.clip((y - floor + f[d // 2] * 11) / 7, 0, 3)
    rho = np.clip(dens * 1.5, 0, 1) * 0.15
    # How much cloud lies between each spot and the sun, by walking there.
    sun = np.zeros_like(rho)
    acc = np.zeros_like(rho)
    s = rho
    for k in range(1, 26):
        st = 1.6 * k
        sh = np.zeros_like(rho)
        dx, dy, dz = int(st * 0.52), int(st * 0.74), int(st * 0.34)
        a = s[dz:, : h2 - dy, dx:]
        sh[: d - dz, dy:, : w2 - dx] = a
        acc += sh * 1.6
    sun = np.exp(-acc * 0.62) * 0.74 + np.exp(-acc * 0.12) * 0.26
    amb = 0.55 + 0.45 * np.clip((floor - y) / (h2 * 0.6), 0, 1)
    lum = np.clip(sun * 0.80 + amb * 0.26, 0, 1.1)
    tr = np.ones((h2, w2), np.float32)
    col = np.zeros((h2, w2), np.float32)
    # The viewer looks along z, from the near side.
    for k in range(d - 1, -1, -1):
        a = 1 - np.exp(-rho[k] * 2.3)
        col += tr * a * lum[k]
        tr *= 1 - a
    A = 1 - tr
    L = np.where(A > 0.004, col / np.maximum(A, 0.004), 0.8)
    big = lambda m: np.asarray(Image.fromarray(m.astype(np.float32)).resize((w, h), Image.BICUBIC))
    return np.clip(big(L), 0, 1), np.clip(big(A), 0, 1)


M, H, C = 448, 320, 256
ml, ms, ma = mountains(M)
hl, hm, ha = hills(H)
cl, ca = [], []
for k in range(4):
    a, b = cloud(512, C, np.random.default_rng(100 + k), (1.0, 0.55, 0.8, 0.35)[k])
    cl.append(a)
    ca.append(b)
cl, ca = np.concatenate(cl, 1), np.concatenate(ca, 1)
light = np.concatenate([ml, hl, cl])
second = np.concatenate([ms, hm, np.zeros_like(cl)])
cover = np.concatenate([ma, ha, ca])
strip = np.clip(np.concatenate([light, second, cover]) * 255 + 0.5, 0, 255).astype(np.uint8)
Image.fromarray(strip).convert("RGB").save(sys.argv[1] if len(sys.argv) > 1 else "public/backdrop.webp", quality=74, method=6)
if len(sys.argv) > 2:
    sky = np.array([110, 165, 225.0])
    rgb = np.repeat(light[..., None], 3, 2) * 255
    rgb[:M] = rgb[:M] * (second[:M, :, None] * [1, 1, 1] + (1 - second[:M, :, None]) * [0.5, 0.52, 0.6])
    rgb[M:M + H] *= second[M:M + H, :, None] * [0.62, 0.8, 0.36] + (1 - second[M:M + H, :, None]) * [0.3, 0.55, 0.32]
    Image.fromarray(np.clip(rgb * cover[..., None] + sky * (1 - cover[..., None]), 0, 255).astype(np.uint8)).save(sys.argv[2])
