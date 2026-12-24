"""Collects businesses from Overture Maps (open data) for npm run import.

Which categories and cities is set in config/categories.json and config/cities.json. To add one, add it there.

pip install pyarrow shapely
python3 scripts/collect_overture.py 2026-12-16.0 data          all cities, one file each: data/riga.json ...
Releases: https://docs.overturemaps.org/release-calendar/

Kept: places Overture rates 0.5 or higher (more likely than not to be open) that have a phone, email or website.
A place with only a Facebook page is kept from 0.9, because below that most are check-in spots, not businesses.
Listings of one business (same website, same phone, or same name close by) become one row. The row carries every
source id in "aliases", so an import can tell that a business is already in the database under another listing.
A gap in the data does not prove that a place has no website, so npm run check-sites looks for one.
"""
import json, os, re, sys, unicodedata
from collections import Counter, defaultdict
from math import cos, hypot, radians
from urllib.parse import urlparse
import pyarrow.compute as pc, pyarrow.dataset as ds, pyarrow.fs as fs
from shapely import wkb
from shapely.geometry import Point

config = lambda name: json.load(open(os.path.join(os.path.dirname(__file__), "..", "config", name)))
CATEGORIES, CITIES = config("categories.json"), {c["name"]: c for c in config("cities.json")}
W, S, E, N = 20.9, 55.6, 28.3, 58.1  # Latvia
MIN_CONFIDENCE, MIN_CONFIDENCE_SOCIAL_ONLY = 0.5, 0.9

# Paths in the Overture category tree. The longest match wins, and an excluded path leaves its branch out.
TREE = {path: None for c in CATEGORIES for path in c["exclude"]} | {path: c["key"] for c in CATEGORIES for path in c["include"]}
# Overture leaves some businesses without a category, or in a catch-all one. Their name often says what they are.
VAGUE = ("", "services_and_business>event_or_party_service>party_and_event_planning", "services_and_business>professional_service")
NAMED = [(c["key"], re.compile(c["names"])) for c in CATEGORIES if c.get("names")]

# Names that a category leaves out, such as kindergartens run by a city.
SKIP = {c["key"]: re.compile(c["skip"]) for c in CATEGORIES if c.get("skip")}

# Pages on someone else's platform. They show that a business is online, but they are not its own website.
PLATFORM = re.compile(r"""(^|\.)(
 (facebook|instagram|fb|tiktok|youtube|youtu|twitter|x|linkedin|pinterest|vk|vkontakte|ok|draugiem|t|telegram|whatsapp|wa|threads)\.(com|me|ru|lv|be|net)
 |(wolt|bolt|glovoapp|choiceqr|tablein|resmio|quandoo|foodora|menulist)\.\w+ |food\.bolt\.eu |order\.site |tripadvisor\.[\w.]+ |foursquare\.com |wikimapia\.org |parkopedia\.com
 |(booking|airbnb|agoda|expedia|hotels|hostelworld|vrbo|trivago|hotelscombined|hostelbookers)\.(com|lv|ru)
 |(google|goo|g|bit|cutt|ej|tinyurl|linktr|taplink|beacons|linkin|msha|heylink|onelink|lnk)\.(com|gl|co|ly|uz|ee|cc|ai|bio|ke|me|lv|to) |business\.site
 |(fresha|alteg|setmore|dikidi|yclients|easyweek|treatwell|timma|booksy|simplybook|calendly|n\d+\.alteg|noona|planfy|salonized)\.\w+
 |(zl|1188|medicine|pilseta24|firmas|lursoft|ss|company|viss|infolapa|cylex|city24|visidarbi|building|abc|latvijas-uznemumi|arsti|viesunamiem|atputasbazes|celotajs|skaistumnica)\.(lv|com)
 |(etsy|ebay|amazon|patreon|spotify|soundcloud|eventbrite|meetup|yelp|waze|fitradar|gotphoto)\.(com|me)
)$""", re.X)
FREE_MAIL = re.compile(r"^(gmail|googlemail|inbox|yahoo|hotmail|outlook|live|icloud|me|mail|one|apollo|e-?apollo|tvnet|delfi|yandex|ya|rambler|bk|list|msn|aol|proton(mail)?|gmx|latnet|btv|e-?pasts|navigator|parks|balticom|baltcom|lattelecom|tet|ngn)\.\w+$")

fold = lambda s: "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c)).lower()
name_key = lambda s: re.sub(r"\W+|\bsia\b", "", fold(s))

def host(url):
    try:
        h = (urlparse(url if "://" in url else f"http://{url}").hostname or "").lower()
    except ValueError:
        return ""
    h = re.sub(r"^www\d?\.", "", h)
    return h if re.fullmatch(r"[\w-]+(\.[\w-]+)+", h) else ""

def sector(p):
    key = listed_as(p)
    return None if key in SKIP and SKIP[key].search(fold(p["names"]["primary"])) else key

def listed_as(p):
    path = ">".join((p["taxonomy"] or {}).get("hierarchy") or [])
    if path in VAGUE:
        name = fold(p["names"]["primary"])
        return next((k for k, r in NAMED if r.search(name)), TREE.get(path))
    while path and path not in TREE:
        path = path.rpartition(">")[0]
    return TREE.get(path)

release, out = sys.argv[1:3]
s3 = fs.S3FileSystem(anonymous=True, region="us-west-2", proxy_options=os.environ.get("HTTPS_PROXY") or None,
                     tls_ca_file_path=os.environ.get("SSL_CERT_FILE") or None)
b = lambda k: pc.field("bbox", k)
def read(path, cols, extra=None):
    near = (b("xmax") > W) & (b("xmin") < E) & (b("ymax") > S) & (b("ymin") < N)
    data = ds.dataset(f"overturemaps-us-west-2/release/{release}/{path}/", filesystem=s3, format="parquet")
    return data.to_table(columns=cols, filter=near if extra is None else near & extra).to_pylist()

areas = {}
for a in read("theme=divisions/type=division_area", ["names", "geometry", "subtype"], pc.field("country") == "LV"):
    c, shape = CITIES.get(a["names"]["primary"]), wkb.loads(a["geometry"])
    if c and c["division"] == a["subtype"] and (c["name"] not in areas or shape.area > areas[c["name"]].area):
        areas[c["name"]] = shape
assert len(areas) == len(CITIES), f"no border in the release for {set(CITIES) - set(areas)}"
by_locality = {fold(c): c for c in CITIES} | {"рига": "Rīga"}

def city(p):
    """The city border decides. The written locality is used only for places drawn outside every border."""
    at = Point(p["bbox"]["xmin"], p["bbox"]["ymin"])
    return next((c for c, a in areas.items() if a.contains(at)), None) or \
        next((by_locality[l] for a in p["addresses"] or [] if (l := fold(a["locality"] or "")) in by_locality), None)

def only_address(p):
    """True when the name is only a street address: people check in at those, but nobody sells there."""
    where = fold((p["addresses"] or [{}])[0].get("freeform") or "")
    words = re.findall(r"\w+", fold(p["names"]["primary"]))
    return bool(words) and (all(w in re.findall(r"\w+", where) for w in words) and any(w.isdigit() for w in words)
                            or bool(re.fullmatch(r".*\b(iela|gatve|bulvaris|prospekts|street)( \d+\w?([-/k ]+\d+\w?)?)?", " ".join(words))))

cols = ["id", "confidence", "websites", "emails", "socials", "phones", "addresses", "names", "sources", "operating_status", "taxonomy", "basic_category", "bbox"]
places, left_out = [], Counter()
for p in read("theme=places/type=place", cols):
    if not (p["names"] or {}).get("primary"): continue
    p["sector"] = sector(p)
    if not p["sector"]: continue
    p["city"] = city(p)
    if not p["city"]:
        continue
    links = [u for u in p["websites"] or [] if host(u)]
    p["site"] = next((u for u in links if not PLATFORM.search(host(u))), None)
    p["pages"] = [u for u in links if PLATFORM.search(host(u))]
    p["mail"] = next((m.lower() for m in p["emails"] or [] if "@" in m), None)
    contact = p["phones"] or p["mail"] or links
    if p["operating_status"] == "permanently_closed" or p["confidence"] < MIN_CONFIDENCE: left_out["probably closed"] += 1
    elif not contact and not (p["socials"] and p["confidence"] >= MIN_CONFIDENCE_SOCIAL_ONLY): left_out["no contact details"] += 1
    elif not p["phones"] and not p["site"] and only_address(p): left_out["only a street address"] += 1
    else: places.append(p)

# Join the listings of one business.
places.sort(key=lambda p: (list(CITIES).index(p["city"]), -p["confidence"], p["id"]))
parent = list(range(len(places)))
def root(i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]; i = parent[i]
    return i
def join(i, j):
    i, j = sorted((root(i), root(j))); parent[j] = i
def metres(p, q):
    x, y, u, v = p["bbox"]["xmin"], p["bbox"]["ymin"], q["bbox"]["xmin"], q["bbox"]["ymin"]
    return hypot((x - u) * 111_320 * cos(radians(y)), (y - v) * 111_320)
def alike(p, q):
    a, c = name_key(p["names"]["primary"]), name_key(q["names"]["primary"])
    return bool(a and c) and (a == c or min(len(a), len(c)) >= 5 and (a in c or c in a))

sites, phones, names = defaultdict(list), defaultdict(list), defaultdict(list)
for i, p in enumerate(places):
    if p["site"]: sites[host(p["site"])].append(i)
    for n in set(p["phones"] or []): phones[re.sub(r"\D", "", n)[-8:]].append(i)
    names[p["city"], p["sector"], name_key(p["names"]["primary"])].append(i)
for group in sites.values():
    for j in group[1:]: join(group[0], j)
for group in phones.values():
    for x, i in enumerate(group):
        for j in group[x + 1:]:
            if places[i]["sector"] == places[j]["sector"] or alike(places[i], places[j]): join(i, j)
for (_, _, key), group in names.items():
    for x, i in enumerate(group):
        for j in group[x + 1:]:
            if len(group) > 2 and len(key) >= 5 or metres(places[i], places[j]) < 300: join(i, j)

clusters = defaultdict(list)
for i, p in enumerate(places): clusters[root(i)].append(p)

rows = defaultdict(list)
for group in clusters.values():
    p = group[0]
    first = lambda f: next((v for q in group if (v := f(q))), None)
    site, mail = first(lambda q: q["site"]), first(lambda q: q["mail"])
    domain = (mail or "").rpartition("@")[2]
    guess = not site and re.fullmatch(r"[\w-]+(\.[\w-]+)+", domain) and not FREE_MAIL.match(domain) and not PLATFORM.search(domain)
    pages = sorted({host(u) for q in group for u in q["pages"]})
    origin = [s for s in p["sources"] if s["dataset"] != "Overture"]
    tax = p["taxonomy"] or {}
    spots = {(round(q["bbox"]["xmin"], 3), round(q["bbox"]["ymin"], 3)) for q in group}
    rows[p["city"]].append({
        "source": f"Overture Maps ({', '.join(sorted({s['dataset'].capitalize() for s in origin}))})",
        "sourceId": f"overture:{p['id']}", "aliases": [f"overture:{q['id']}" for q in group[1:]],
        "sourceDate": max((str(s["update_time"] or "")[:10] for s in origin), default="") or None,
        "name": p["names"]["primary"], "sector": p["sector"],
        "category": (tax.get("primary") or p["basic_category"] or "").replace("_", " ").capitalize() or None,
        "city": p["city"], "address": first(lambda q: (q["addresses"] or [{}])[0].get("freeform")) if len(spots) == 1 else (p["addresses"] or [{}])[0].get("freeform") or None,
        "lat": round(p["bbox"]["ymin"], 6), "lng": round(p["bbox"]["xmin"], 6),
        "phone": first(lambda q: (q["phones"] or [None])[0]), "email": mail,
        "website": site or (f"https://{domain}" if guess else None), "websiteGuessed": bool(guess),
        "facebook": first(lambda q: next((u for u in (q["socials"] or []) + q["pages"] if "facebook.com" in u), None)),
        "branches": len(spots), "confidence": round(p["confidence"], 2),
        "findings": [f"Its listing links to {', '.join(pages)} instead of a website"] if pages and not site and not guess else [],
    })
os.makedirs(out, exist_ok=True)
total = Counter()
for c in CITIES:
    with open(f"{out}/{CITIES[c]['map']}.json", "w") as f:
        json.dump(rows[c], f, ensure_ascii=False, indent=1)
    n = Counter(r["sector"] for r in rows[c]); total += n
    print(f"{c:11}{len(rows[c]):6}  {sum(not r['website'] for r in rows[c])} without a website listed  {dict(n.most_common())}")
print(f"{'Total':11}{sum(total.values()):6}  {dict(total.most_common())}")
print("Left out:", dict(left_out), "and", len(places) - sum(total.values()), "extra listings of the same business")
