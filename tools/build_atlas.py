"""Builds the Atlas reference files from public Census and NOAA downloads (run by hand; the output is committed).

    python3 tools/build_atlas.py <folder with the downloads>

The folder holds (all public domain, no key):
    2024_Gaz_place_national.zip     https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/
    2024_Gaz_counties_national.zip  same folder
    cb_2024_us_county_20m.zip       https://www2.census.gov/geo/tiger/GENZ2024/shp/
    cb_2024_us_state_20m.zip        same folder
    inventory_30yr.txt              https://www.ncei.noaa.gov/data/normals-annualseasonal/1991-2020/doc/

Writes:
    server/atlas_data/places.tsv.gz    every Census place: geoid, name, state, lat, lon, land km2, county fips
    server/atlas_data/counties.tsv.gz  every county: fips, name, state, land km2
    server/atlas_data/stations.tsv.gz  NOAA 1991-2020 normals stations in the US: id, lat, lon, elevation m, name
    web/atlas/dots.json                a dot every 0.2 degrees over the US, each with its county (the lens map)
    web/atlas/states.json              state outlines, rounded to 0.01 degree
    web/atlas/counties.json            county names by fips, for the lens tooltip
(web/atlas/world.json, the world's land dots at 1.5 degrees, comes from Natural Earth's land via the Vantage globe.)

With ne_110m_admin_0_countries.geojson in the folder too (Natural Earth, public domain,
https://github.com/nvkelso/natural-earth-vector/tree/master/geojson) it also writes
    web/atlas/world_countries.json     each world dot's country, and each country's names (for Vantage's lenses)
"""
import csv
import gzip
import io
import json
import math
import os
import re
import struct
import sys
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
STEP = 0.2


def _gz(path):
    """A gzip text file with no timestamp inside, so a rebuild with the same data is the same file."""
    return io.TextIOWrapper(gzip.GzipFile(path, "wb", mtime=0), encoding="utf-8")


def gaz(path):
    z = zipfile.ZipFile(path)
    rd = csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="latin-1"), delimiter="\t")
    h = [x.strip() for x in next(rd)]
    for r in rd:
        yield {k: v.strip() for k, v in zip(h, r)}


def shapes(path):
    """(record dict, [ring, ...]) for each polygon in a zipped shapefile; rings are [(lon, lat), ...]."""
    z = zipfile.ZipFile(path)
    shp = z.read([n for n in z.namelist() if n.endswith(".shp")][0])
    dbf = z.read([n for n in z.namelist() if n.endswith(".dbf")][0])
    nrec = struct.unpack("<I", dbf[4:8])[0]
    hl, rl = struct.unpack("<HH", dbf[8:12])
    fields, o = [], 32
    while dbf[o] != 0x0D:
        fields.append((dbf[o:o + 11].split(b"\0")[0].decode(), dbf[o + 16]))
        o += 32
    recs = []
    for i in range(nrec):
        r, p, d = dbf[hl + i * rl + 1:hl + (i + 1) * rl], 0, {}
        for nm, ln in fields:
            d[nm] = r[p:p + ln].decode("latin-1").strip()
            p += ln
        recs.append(d)
    o, i = 100, 0
    while o < len(shp):
        clen = struct.unpack(">I", shp[o + 4:o + 8])[0] * 2
        c = shp[o + 8:o + 8 + clen]
        o += 8 + clen
        rec = recs[i]
        i += 1
        if struct.unpack("<i", c[:4])[0] != 5:
            continue
        npart, npt = struct.unpack("<ii", c[36:44])
        parts = list(struct.unpack("<%di" % npart, c[44:44 + 4 * npart])) + [npt]
        pts = struct.unpack("<%dd" % (2 * npt), c[44 + 4 * npart:44 + 4 * npart + 16 * npt])
        yield rec, [[(pts[2 * k], pts[2 * k + 1]) for k in range(a, b)] for a, b in zip(parts, parts[1:])]


def inside(x, y, rings):
    """Even-odd rule over all rings (holes work too)."""
    c = False
    for ring in rings:
        j = len(ring) - 1
        for k in range(len(ring)):
            xi, yi = ring[k]
            xj, yj = ring[j]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                c = not c
            j = k
    return c


def main(src):
    out_srv = os.path.join(ROOT, "server", "atlas_data")
    out_web = os.path.join(ROOT, "web", "atlas")
    os.makedirs(out_srv, exist_ok=True)
    os.makedirs(out_web, exist_ok=True)
    counties = []
    for rec, rings in shapes(os.path.join(src, "cb_2024_us_county_20m.zip")):
        xs = [p[0] for r in rings for p in r]
        ys = [p[1] for r in rings for p in r]
        counties.append((rec["GEOID"], rings, (min(xs), min(ys), max(xs), max(ys))))
    # a coarse grid of county boxes so each point checks only a few counties
    cells = {}
    for n, (_f, _r, b) in enumerate(counties):
        for gx in range(math.floor(b[0]), math.floor(b[2]) + 1):
            for gy in range(math.floor(b[1]), math.floor(b[3]) + 1):
                cells.setdefault((gx, gy), []).append(n)

    def county_at(lon, lat):
        for n in cells.get((math.floor(lon), math.floor(lat)), ()):
            f, rings, b = counties[n]
            if b[0] <= lon <= b[2] and b[1] <= lat <= b[3] and inside(lon, lat, rings):
                return f
        return ""

    rows = []
    for r in gaz(os.path.join(src, "2024_Gaz_place_national.zip")):
        lat, lon = float(r["INTPTLAT"]), float(r["INTPTLONG"])
        name = re.sub(r" (city|town|CDP|village|borough|municipality)$", "", r["NAME"])
        rows.append([r["GEOID"], name, r["USPS"], "%.4f" % lat, "%.4f" % lon, "%.1f" % (float(r["ALAND_SQMI"]) * 2.58999),
                     county_at(lon, lat)])
    with _gz(os.path.join(out_srv, "places.tsv.gz")) as f:
        for r in rows:
            f.write("\t".join(r) + "\n")
    print("places", len(rows), "without a county:", sum(1 for r in rows if not r[6]))
    with _gz(os.path.join(out_srv, "counties.tsv.gz")) as f:
        n = 0
        for r in gaz(os.path.join(src, "2024_Gaz_counties_national.zip")):
            f.write("\t".join([r["GEOID"], r["NAME"], r["USPS"], "%.1f" % (float(r["ALAND_SQMI"]) * 2.58999)]) + "\n")
            n += 1
    print("counties", n)
    names = {}
    with gzip.open(os.path.join(out_srv, "counties.tsv.gz"), "rt", encoding="utf-8") as f:
        for ln in f:
            fips, name, st, _land = ln.rstrip("\n").split("\t")
            names[fips] = name + ", " + st
    with open(os.path.join(out_web, "counties.json"), "w") as f:
        json.dump(names, f, separators=(",", ":"))
    with _gz(os.path.join(out_srv, "stations.tsv.gz")) as f:
        n = 0
        for ln in open(os.path.join(src, "inventory_30yr.txt"), encoding="latin-1"):
            if ln.startswith("US"):
                f.write("\t".join([ln[0:11], ln[12:20].strip(), ln[21:30].strip(), ln[31:37].strip(), ln[38:40].strip() + " " + ln[41:71].strip()]) + "\n")
                n += 1
    print("stations", n)
    dots = []
    lat = 18.9
    while lat <= 71.5:
        dlon = STEP / max(0.2, math.cos(math.radians(lat)))
        lon = -179.9
        while lon <= -66.8:
            f = county_at(lon, lat)
            if f:
                dots.append([round(lat, 2), round(lon, 2), f])
            lon += dlon
        lat += STEP
    with open(os.path.join(out_web, "dots.json"), "w") as f:
        json.dump(dots, f, separators=(",", ":"))
    print("dots", len(dots))
    states = []
    for rec, rings in shapes(os.path.join(src, "cb_2024_us_state_20m.zip")):
        if rec["STUSPS"] == "PR":
            continue
        for ring in rings:
            if len(ring) > 3:
                states.append([[round(p[1], 2), round(p[0], 2)] for p in ring])
    with open(os.path.join(out_web, "states.json"), "w") as f:
        json.dump(states, f, separators=(",", ":"))
    print("state rings", len(states))


def world_countries(src):
    """Each dot of web/atlas/world.json -> the Natural Earth country it falls in (or -1, the sea or no country)."""
    path = os.path.join(src, "ne_110m_admin_0_countries.geojson")
    if not os.path.exists(path):
        return
    feats = json.load(open(path, encoding="utf-8"))["features"]
    countries, shapes_ = [], []
    for f in feats:
        p, g = f["properties"], f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        rings = [[tuple(pt) for pt in ring] for poly in polys for ring in poly]
        xs, ys = [q[0] for r in rings for q in r], [q[1] for r in rings for q in r]
        names = list(dict.fromkeys(n for n in (p.get("NAME"), p.get("NAME_LONG"), p.get("ADMIN"), p.get("NAME_EN"), p.get("FORMAL_EN")) if n))
        iso = p.get("ISO_A3") if p.get("ISO_A3") not in (None, "-99") else p.get("ADM0_A3")
        countries.append({"iso": iso, "names": names})
        shapes_.append((rings, (min(xs), min(ys), max(xs), max(ys))))
    world = json.load(open(os.path.join(ROOT, "web", "atlas", "world.json")))
    idx = []
    for lat, lon in world:
        hit = -1
        for i, (rings, b) in enumerate(shapes_):
            if b[0] <= lon <= b[2] and b[1] <= lat <= b[3] and inside(lon, lat, rings):
                hit = i
                break
        idx.append(hit)
    with open(os.path.join(ROOT, "web", "atlas", "world_countries.json"), "w") as f:
        json.dump({"countries": countries, "dot": idx}, f, separators=(",", ":"))
    print("world dots with a country:", sum(1 for i in idx if i >= 0), "of", len(idx))


if __name__ == "__main__":
    main(sys.argv[1])
    world_countries(sys.argv[1])
