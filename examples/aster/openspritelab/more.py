import os
import sys, json, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from osl import OSL
o = OSL(os.path.abspath(sys.argv[1]))
J = lambda r: json.loads(r[0])
OUT = sys.argv[2]; os.makedirs(OUT, exist_ok=True)
glow = lambda c1, c2, r1=6, r2=22: [{"type": "glow", "color": c1, "radius": r1, "strength": 1.4}, {"type": "glow", "color": c2, "radius": r2, "strength": 0.9}]
def export(name):
    a = [x for x in J(o.call("get_animations")) if x["animation"] == name][0]
    for i, f in enumerate(a["frames"]):
        o.call("export_png", sprite=f["id"], path=os.path.abspath(f"{OUT}/{name}_{i+1:02d}.png"))
    return len(a["frames"])
# Lightning crackle: three forked bolts radiating from the centre, a new seed each frame.
for f in range(6):
    sp = f"bolt_{f+1:02d}"
    J(o.call("add_sprite", name=sp, width=320, height=320))
    L = J(o.call("add_layer", sprite=sp, name="bolts", effects=glow("#7fe8ff", "#2a5bff")))["id"]
    import math
    for k, rot in enumerate([-30, 95, 215]):
        phi = rot + 41 * f
        ln = 110 + 20 * ((f + k) % 3)
        cx = 160 + (ln / 2 + 12) * math.sin(math.radians(phi))
        cy = 160 - (ln / 2 + 12) * math.cos(math.radians(phi))
        o.call("add_shape", target=L, shape={"type": "lightning", "length": ln, "width": 6, "branches": 2, "seed": 10 + 7 * f + k}, x=round(cx, 1), y=round(cy, 1), rotation=phi, style={"fill": "#e8fbff", "seed": f})
print("bolt", export("bolt"))
# Blue spirit flame for the aura: tall flame tongues, a new seed each frame, recoloured with a gradient map.
for f in range(8):
    sp = f"flame_{f+1:02d}"
    J(o.call("add_sprite", name=sp, width=256, height=512))
    F = J(o.call("add_layer", sprite=sp, name="flame", effects=[{"type": "gradient_map", "stops": [[0, "#0b1a6a"], [0.45, "#2f7bff"], [0.75, "#8fe8ff"], [1, "#ffffff"]]}] + glow("#6fd8ff", "#2a4bff", 8, 30)))["id"]
    o.call("add_shape", target=F, shape={"type": "flame", "w": 170, "h": 360 + 10 * (f % 4), "tongues": 6, "seed": 3 + f}, x=128, y=448, style={"fill": "#ffd27a", "seed": f})
print("flame", export("flame"))
# Kick slash: the slash generator, sweeping open over 5 frames then thinning out.
J(o.call("add_sprite", name="slash", width=512, height=512))
Sl = J(o.call("add_layer", sprite="slash", name="slash", effects=glow("#9ff0ff", "#2a6bff", 6, 24)))["id"]
s1 = J(o.call("add_shape", target=Sl, shape={"type": "slash", "length": 420, "width": 70, "count": 1, "curve": 0.55}, x=256, y=256, rotation=-35, style={"fill": "#eafcff"}))["id"]
o.call("make_frames", sprite="slash", count=6, boil=True, ease="out", tracks=[{"node": s1, "field": "shape.length", "from": 140, "to": 470}, {"node": s1, "field": "shape.width", "from": 80, "to": 14}, {"node": Sl, "field": "opacity", "from": 1, "to": 0.2}])
print("slash", export("slash"))
