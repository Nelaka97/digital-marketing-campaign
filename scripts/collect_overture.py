"""Collects food places in a city from Overture Maps (open data) into a JSON file.

pip install pyarrow
python3 scripts/collect_overture.py 2026-12-16.0 data/riga-places.json
Releases: https://docs.overturemaps.org/release-calendar/
"""
import json, os, sys
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs

RIGA = (23.93, 56.85, 24.33, 57.09)  # west, south, east, north
CATEGORIES = {"restaurant", "casual_eatery", "cafe"}

release, out = sys.argv[1:3]
w, s, e, n = RIGA
s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY") or None,
                     tls_ca_file_path=os.environ.get("SSL_CERT_FILE") or None)
data = ds.dataset(f"overturemaps-us-west-2/release/{release}/theme=places/type=place/", filesystem=s3, format="parquet")
box = lambda k: pc.field("bbox", k)
cols = ["id", "confidence", "websites", "emails", "socials", "phones", "addresses", "names", "sources", "basic_category", "taxonomy"]
rows = data.to_table(columns=cols, filter=(box("xmin") > w) & (box("xmax") < e) & (box("ymin") > s) & (box("ymax") < n)).to_pylist()
rows = [r for r in rows if r["basic_category"] in CATEGORIES]
with open(out, "w") as f:
    json.dump(rows, f, ensure_ascii=False, default=str)
print(len(rows), "places written to", out)
