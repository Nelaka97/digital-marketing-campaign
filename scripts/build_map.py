"""Draws the base maps (water and main roads) from Overture Maps into public/maps: one per city in config/cities.json,
and one of Latvia.

pip install pyarrow shapely
python3 scripts/build_map.py 2026-12-16.0            maps that do not exist yet
python3 scripts/build_map.py 2026-12-16.0 riga       draws one again
"""
import json, os, sys
from math import cos, radians
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs
import shapely
from shapely import wkb
from shapely.geometry import box
from shapely.ops import linemerge, transform, unary_union

release, wanted = sys.argv[1], sys.argv[2:]
root = os.path.join(os.path.dirname(__file__), "..")
cities = json.load(open(f"{root}/config/cities.json"))
s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY") or None,
                     tls_ca_file_path=os.environ.get("SSL_CERT_FILE") or None)
b = lambda k: pc.field("bbox", k)

def read(path, bounds, cols=("geometry",), extra=None):
    W, S, E, N = bounds
    near = (b("xmax") > W) & (b("xmin") < E) & (b("ymax") > S) & (b("ymin") < N)
    d = ds.dataset(f"overturemaps-us-west-2/release/{release}/{path}/", filesystem=s3, format="parquet")
    rows = d.to_table(columns=list(cols), filter=near if extra is None else near & extra).to_pylist()
    return [{**r, "geometry": wkb.loads(r["geometry"])} for r in rows]

def draw(slug, area, roads, detail, min_area, country=None, view=None):
    """Draws the area and enough around it that a tall map panel never shows an edge."""
    W, S, E, N = area
    squash = cos(radians((S + N) / 2))  # a degree of longitude is shorter than one of latitude
    pad_x = 0.1 * (E - W); W, E = W - pad_x, E + pad_x
    pad_y = max(0.1 * (N - S), ((E - W) * squash * 1.5 - (N - S)) / 2); S, N = S - pad_y, N + pad_y
    bounds = (W, S, E, N)
    KX = 1000 / (E - W); KY = KX / squash
    project = lambda g: transform(lambda x, y: ((x - W) * KX, (N - y) * KY), g)
    frame = box(*bounds)
    big = None if not country else (b("xmax") - b("xmin") > 0.03) | (b("ymax") - b("ymin") > 0.03)
    water = [r["geometry"] for r in read("theme=base/type=water", bounds, extra=big) if r["geometry"].geom_type in ("Polygon", "MultiPolygon")]
    if country:  # the full detail of a whole country takes many minutes and would not be seen
        water, country = [shapely.clip_by_rect(g, *bounds).simplify(0.002, preserve_topology=False) for g in water], country.simplify(0.002)
        shapely.prepare(country)
    water = project(unary_union([g.buffer(0).intersection(frame) for g in water])).simplify(detail)
    polys = [p for p in getattr(water, "geoms", [water]) if p.geom_type == "Polygon" and p.area > min_area]
    found = [r["geometry"].intersection(frame) for r in read("theme=transportation/type=segment", bounds, extra=pc.field("class").isin(roads))]
    if country: found = [g if country.contains(g) else g.intersection(country) for g in (g.simplify(0.001) for g in found)]
    lines = unary_union([project(g) for g in found if not g.is_empty])
    lines = linemerge(lines) if lines.geom_type == "MultiLineString" else lines
    lines = [l.simplify(detail) for l in getattr(lines, "geoms", [lines]) if l.length > 2]
    pts = lambda c: "L".join(f"{x:.1f} {y:.1f}" for x, y in c)
    rings = lambda ps, hole: "".join("M" + pts(r.coords) + "Z" for p in ps for r in [p.exterior, *[i for i in p.interiors if shapely.Polygon(i).area > hole]])
    out = {"bounds": [round(v, 5) for v in bounds], "height": round((N - S) * KY), "view": [round(v, 5) for v in view or area], "water": rings(polys, min_area / 4), "roads": "".join("M" + pts(l.coords) for l in lines)}
    if country:
        land = project(country).simplify(detail)
        out["land"] = rings([p for p in getattr(land, "geoms", [land]) if p.area > 5], 5)
    with open(f"{root}/public/maps/{slug}.json", "w") as f:
        json.dump(out, f)
    print(slug, {k: len(v) if isinstance(v, str) else v for k, v in out.items()}, flush=True)

LATVIA = (20.9, 55.65, 28.3, 58.1)
os.makedirs(f"{root}/public/maps", exist_ok=True)
todo = [c for c in cities if c["map"] in wanted or not wanted and not os.path.exists(f"{root}/public/maps/{c['map']}.json")]
divisions = read("theme=divisions/type=division_area", LATVIA, ("geometry", "names", "subtype", "class"), pc.field("country") == "LV")
for c in todo:
    shape = max((d["geometry"] for d in divisions if d["names"]["primary"] == c["name"] and d["subtype"] == c["division"]), key=lambda g: g.area)
    W, S, E, N = shape.bounds
    draw(c["map"], shape.bounds, ["motorway", "trunk", "primary", "secondary", *([] if E - W > 0.3 else ["tertiary"])], 0.35, 12, view=c.get("view"))
if "latvia" in wanted or not wanted and not os.path.exists(f"{root}/public/maps/latvia.json"):
    country = next(d["geometry"] for d in divisions if d["subtype"] == "country" and d["class"] == "land")
    draw("latvia", LATVIA, ["motorway", "trunk", "primary"], 0.7, 4, country)
