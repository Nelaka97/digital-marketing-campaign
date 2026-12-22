"""Collects Riga restaurants and cafes from Overture Maps (open data) into a file for npm run import.

pip install pyarrow
python3 scripts/collect_overture.py 2026-12-16.0 data/leads.json
Releases: https://docs.overturemaps.org/release-calendar/

Only places with a phone number and a confidence of 0.9 or more are kept. Businesses that share a name
or a website more than twice are treated as chains and left out. A place without a website is still
imported as "not checked yet", because a gap in the data does not prove that it has none.
"""
import json, os, re, sys
from collections import Counter
from urllib.parse import urlparse
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs

W, S, E, N = 23.93, 56.85, 24.33, 57.09
CATEGORIES = {"restaurant", "casual_eatery", "cafe"}
NOT_OWN_SITE = re.compile(r"(^|\.)(facebook|instagram|fb|tiktok|wolt|bolt|tripadvisor|google|linktr|goo|bit|youtube|twitter)\.\w+$")

release, out = sys.argv[1:3]
s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY") or None,
                     tls_ca_file_path=os.environ.get("SSL_CERT_FILE") or None)
data = ds.dataset(f"overturemaps-us-west-2/release/{release}/theme=places/type=place/", filesystem=s3, format="parquet")
b = lambda k: pc.field("bbox", k)
cols = ["id", "confidence", "websites", "emails", "socials", "phones", "addresses", "names", "sources", "basic_category", "taxonomy", "bbox"]
places = data.to_table(columns=cols, filter=(b("xmin") > W) & (b("xmax") < E) & (b("ymin") > S) & (b("ymax") < N)).to_pylist()

def host(url):
    return re.sub(r"^www\.", "", (urlparse(url if "://" in url else f"http://{url}").hostname or "").lower())

def own_site(p):
    return next((u for u in p["websites"] or [] if host(u) and not NOT_OWN_SITE.search(host(u))), None)

def in_riga(p):
    return any(re.match(r"r[iī]ga", (a["locality"] or "").lower()) for a in p["addresses"] or [])

places = [p for p in places if p["basic_category"] in CATEGORIES and in_riga(p)]
key = lambda p: re.sub(r"\W+", "", p["names"]["primary"].lower())
names, hosts = Counter(map(key, places)), Counter(host(own_site(p)) for p in places if own_site(p))

rows, seen = [], set()
for p in sorted(places, key=lambda p: -p["confidence"]):
    site, k = own_site(p), key(p)
    if not p["phones"] or p["confidence"] < 0.9 or k in seen or names[k] > 2 or (site and hosts[host(site)] > 2):
        continue
    seen.add(k)
    origin = [s for s in p["sources"] if s["dataset"] != "Overture"]
    rows.append({
        "source": f"Overture Maps ({', '.join(sorted({s['dataset'].capitalize() for s in origin}))})",
        "sourceId": f"overture:{p['id']}",
        "sourceDate": max((str(s["update_time"] or "")[:10] for s in origin), default="") or None,
        "name": p["names"]["primary"],
        "category": ((p["taxonomy"] or {}).get("primary") or p["basic_category"]).replace("_", " ").capitalize(),
        "city": "Rīga",
        "address": p["addresses"][0]["freeform"] or None,
        "lat": round(p["bbox"]["ymin"], 6), "lng": round(p["bbox"]["xmin"], 6),
        "phone": p["phones"][0], "email": (p["emails"] or [None])[0], "website": site,
        "facebook": next((u for u in p["socials"] or [] if "facebook.com" in u), None),
    })
with open(out, "w") as f:
    json.dump(rows, f, ensure_ascii=False, indent=1)
print(f"{len(rows)} leads written to {out}, {sum(not r['website'] for r in rows)} of them without a website")
