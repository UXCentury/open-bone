# Procedural effect sprites for the Aster example (white-to-cyan, for additive slots).
# Run: python3 examples/aster/make-fx.py <out-dir>; then rename each file with an "aster-" prefix into examples/assets/eleven/aster/.
import numpy as np, sys, os
from PIL import Image
out = sys.argv[1]
def save(name, rgba):
    a = np.clip(rgba, 0, 1)
    Image.fromarray((a * 255).astype(np.uint8), "RGBA").save(os.path.join(out, name))
def grid(w, h):
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    return (x + 0.5 - w / 2) / (w / 2), (y + 0.5 - h / 2) / (h / 2)
def col(c, a):
    r, g, b = [v / 255 for v in c]
    return np.dstack([np.full_like(a, r), np.full_like(a, g), np.full_like(a, b), a])
def mix(c1, c2, t, a):
    t = np.clip(t, 0, 1)[..., None]
    c = np.array(c1) / 255 * (1 - t) + np.array(c2) / 255 * t
    return np.dstack([c, a])
W = (255, 255, 255); CY = (90, 230, 255); BL = (60, 120, 255); GO = (255, 210, 110)
# soft glow orb
x, y = grid(256, 256); r = np.hypot(x, y)
save("fx-glow.png", mix(W, CY, r * 1.4, (np.exp(-(r * 2.6) ** 2) + 0.35 * np.exp(-(r * 1.6) ** 2)) * np.clip((1 - r) * 4, 0, 1)))
# hard core spark star (4 point)
x, y = grid(256, 256); r = np.hypot(x, y)
star = np.exp(-np.abs(x) * 40) * np.exp(-np.abs(y) * 2.5) + np.exp(-np.abs(y) * 40) * np.exp(-np.abs(x) * 2.5)
star += np.exp(-(r * 6) ** 2)
save("fx-star.png", mix(W, CY, r, np.clip(star, 0, 1)))
# shockwave ring
x, y = grid(512, 512); r = np.hypot(x, y)
ring = np.exp(-((r - 0.86) / 0.045) ** 2) + 0.5 * np.exp(-((r - 0.8) / 0.12) ** 2) * (r < 0.86)
save("fx-ring.png", mix(W, CY, (0.9 - r) * 4, np.clip(ring, 0, 1)))
# slash crescent trail: sweeps counter-clockwise from -120 deg (tail, faint) to +20 deg (head, bright, thickest near it)
x, y = grid(768, 768); r = np.hypot(x, y); th = np.arctan2(-y, x)  # y up
span0, span1 = np.radians(-120), np.radians(20)
t = (th - span0) / (span1 - span0)
inside = (t >= 0) & (t <= 1)
tc = np.clip(t, 0, 1)
thick = (np.sin(tc * np.pi * 0.9) ** 0.8) * 0.24 + 0.006
edge = 0.92
d = (edge - r) / thick  # 0 at the outer edge, 1 at the inner edge
band = inside & (d >= 0) & (d <= 1)
fade = tc ** 0.9 * np.clip((1 - tc) * 14, 0, 1)
alpha = np.where(band, np.clip(1 - d, 0, 1) ** 1.3 * fade, 0)
rim = np.where(inside, np.exp(-((r - edge) / 0.006) ** 2), 0) * fade
alpha = np.clip(alpha + rim, 0, 1)
save("fx-slash.png", mix(W, CY, d * 1.1 + (1 - tc) * 0.4, alpha))
# speed line streak (horizontal)
x, y = grid(512, 64)
st = np.exp(-(y * 3) ** 2) * np.clip((x + 1) / 2, 0, 1) ** 2 * np.clip((1 - x) * 8, 0, 1)
save("fx-streak.png", mix(W, CY, np.abs(y) * 2, st))
# radial burst (spiky impact)
x, y = grid(512, 512); r = np.hypot(x, y); th = np.arctan2(y, x)
rng = np.random.default_rng(7)
spikes = np.zeros_like(r)
for i in range(14):
    a0 = rng.uniform(-np.pi, np.pi); L = rng.uniform(0.6, 1.0); wdt = rng.uniform(0.12, 0.25)
    da = np.angle(np.exp(1j * (th - a0)))
    spikes = np.maximum(spikes, np.clip(1 - np.abs(da) / (wdt * (1 - r / L).clip(0, 1) + 1e-3), 0, 1) * (r < L))
burst = np.clip(spikes + np.exp(-(r * 4) ** 2) * 1.2, 0, 1)
save("fx-burst.png", mix(W, GO, r * 1.2, burst))
# lens flash (big soft full-screen-ish) with horizontal anamorphic streak
x, y = grid(1024, 512); r = np.hypot(x, y * 0.5)
fl = (np.exp(-(r * 2) ** 2) + 0.6 * np.exp(-(y * 12) ** 2) * np.exp(-np.abs(x) * 1.5)) * np.clip((1 - np.abs(x)) * 5, 0, 1) * np.clip((1 - np.abs(y)) * 5, 0, 1)
save("fx-flash.png", mix(W, CY, r, np.clip(fl, 0, 1)))
# energy ball (special move projectile): bright core with swirling ring
x, y = grid(384, 384); r = np.hypot(x, y); th = np.arctan2(y, x)
sw = 0.5 + 0.5 * np.sin(th * 5 + r * 14)
ball = np.exp(-(r * 2.2) ** 4) * (0.75 + 0.25 * sw) + np.exp(-(r * 3.5) ** 2)
save("fx-orb.png", mix(W, BL, r * 1.6, np.clip(ball, 0, 1)))
print("ok")
