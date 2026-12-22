"""Draws the Riga base map (water and main roads) from Overture Maps into lib/riga-map.json.

pip install pyarrow shapely
python3 scripts/build_map.py 2026-12-16.0
"""
import json, os, sys
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs
import shapely
from shapely import wkb
from shapely.geometry import box
from shapely.ops import linemerge, transform, unary_union

W, S, E, N = 23.93, 56.85, 24.33, 57.09
KX, KY = 1000 / (E - W), 1000 / (E - W) / 0.5446  # one degree of latitude is 1/cos(57°) wider than one of longitude
project = lambda g: transform(lambda x, y: ((x - W) * KX, (N - y) * KY), g)

s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY") or None,
                     tls_ca_file_path=os.environ.get("SSL_CERT_FILE") or None)
b = lambda k: pc.field("bbox", k)
near = (b("xmax") > W) & (b("xmin") < E) & (b("ymax") > S) & (b("ymin") < N)
def read(path, extra=None):
    d = ds.dataset(f"overturemaps-us-west-2/release/{sys.argv[1]}/{path}/", filesystem=s3, format="parquet")
    return [wkb.loads(g) for g in d.to_table(columns=["geometry"], filter=near if extra is None else near & extra)["geometry"].to_pylist()]

frame = box(W, S, E, N)
water = [g for g in read("theme=base/type=water") if g.geom_type in ("Polygon", "MultiPolygon")]
water = project(unary_union([g.buffer(0).intersection(frame) for g in water])).simplify(0.35)
polys = [p for p in getattr(water, "geoms", [water]) if p.geom_type == "Polygon" and p.area > 12]
roads = [g.intersection(frame) for g in read("theme=transportation/type=segment", pc.field("class").isin(["motorway", "trunk", "primary", "secondary"]))]
lines = unary_union([project(g) for g in roads if not g.is_empty])
lines = linemerge(lines) if lines.geom_type == "MultiLineString" else lines
lines = [l.simplify(0.4) for l in getattr(lines, "geoms", [lines]) if l.length > 2]

pts = lambda c: "L".join(f"{x:.1f} {y:.1f}" for x, y in c)
out = {
    "bounds": [W, S, E, N], "height": round((N - S) * KY),
    "water": "".join("M" + pts(r.coords) + "Z" for p in polys for r in [p.exterior, *[i for i in p.interiors if shapely.Polygon(i).area > 3]]),
    "roads": "".join("M" + pts(l.coords) for l in lines),
}
with open("lib/riga-map.json", "w") as f:
    json.dump(out, f)
print({k: len(v) if isinstance(v, str) else v for k, v in out.items()})
