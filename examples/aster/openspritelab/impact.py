import os
import sys, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from osl import OSL
o = OSL(os.path.abspath(sys.argv[1]))
J = lambda r: json.loads(r[0])
o.call("new_project", name="aster-fx")
C = 192
J(o.call("add_sprite", name="impact", width=384, height=384))
glow = lambda c1, c2: [{"type": "glow", "color": c1, "radius": 8, "strength": 1.3}, {"type": "glow", "color": c2, "radius": 26, "strength": 0.9}]
Lr = J(o.call("add_layer", sprite="impact", name="ring", blend="normal", effects=glow("#5fd8ff", "#2a6bff")))["id"]
Lb = J(o.call("add_layer", sprite="impact", name="burst", blend="normal", effects=glow("#9ff0ff", "#3a7bff") + [{"type": "core", "color": "#ffffff", "width": 6}]))["id"]
Ls = J(o.call("add_layer", sprite="impact", name="shards", blend="normal", effects=glow("#bff6ff", "#3a7bff")))["id"]
ring = J(o.call("add_shape", target=Lr, shape={"type": "ring", "radius": 70, "thickness": 14}, x=C, y=C, style={"fill": "#e8fbff", "wobble": 1.5}))["id"]
burst = J(o.call("add_shape", target=Lb, shape={"type": "burst", "radius": 60, "inner_radius": 22, "spikes": 13, "seed": 4}, x=C, y=C, style={"fill": {"radial": {"center": [0, 0], "radius": 120, "stops": [[0, "#ffffff"], [0.45, "#d8f8ff"], [1, "#3aa8ff"]]}}, "wobble": 1.2}))["id"]
shards = J(o.call("add_shape", target=Ls, shape={"type": "sparks", "count": 26, "rx": 70, "ry": 70, "size": 14, "kind": "shard", "seed": 7}, x=C, y=C, style={"fill": "#e0faff"}))["id"]
print(o.call("render", sprite="impact")[0][:200])
txt = o.call("make_frames", sprite="impact", count=8, boil=True, ease="out", tracks=[
    {"node": ring, "field": "shape.radius", "from": 60, "to": 170},
    {"node": ring, "field": "shape.thickness", "from": 22, "to": 3},
    {"node": burst, "field": "shape.radius", "from": 50, "to": 200},
    {"node": burst, "field": "shape.inner_radius", "from": 14, "to": 48},
    {"node": shards, "field": "shape.rx", "from": 50, "to": 185},
    {"node": shards, "field": "shape.ry", "from": 50, "to": 185},
    {"node": Lb, "field": "opacity", "from": 1, "to": 0.0},
    {"node": Lr, "field": "opacity", "from": 1, "to": 0.15},
    {"node": Ls, "field": "opacity", "from": 1, "to": 0.2}])[0]
print(txt[:600])
anims = J(o.call("get_animations"))
print(json.dumps(anims)[:800])
t, imgs = o.call("render_sheet", cell=192)
o.save_image(imgs, "impact-sheet.png")
import os
OUT = sys.argv[2]; os.makedirs(OUT, exist_ok=True)
for i, f in enumerate(anims[0]["frames"]):
    o.call("export_png", sprite=f["id"], path=os.path.abspath(f"{OUT}/impact_{i+1:02d}.png"))
