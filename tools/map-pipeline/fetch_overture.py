#!/usr/bin/env python3
"""Extract roads, water, land cover/use and buildings for a region from Overture Maps
(OpenStreetMap-derived, public GeoParquet on AWS Open Data — no account or API key) and write a
compact "vector pack" used by World Command for the schematic map style and for terrain-aware
movement (roads are fast, forest and wetland are slow, water is impassable).

How it stays small: Overture is ~500 GB of GeoParquet. This script reads only Parquet *footers*
(row-group bounding-box statistics) over HTTP range requests, caches them as a local index
(data/overture/<release>/<type>.index.json, built once per release), then downloads only the
row groups that intersect the region, and only the columns needed.

  python fetch_overture.py --id nz-mackenzie-osm --name "Mackenzie Basin, NZ — roads & terrain" \\
      --bbox 170.29736 -44.121428 170.621336 -43.898431 \\
      --out ../../public/maps --manifest ../../public/maps/manifest.json

One-time index cost (footers only): roads ~256 MB, water ~20 MB, land cover ~38 MB,
land use ~18 MB, buildings ~343 MB (skip with --no-buildings). Region data itself is small.

Licences: transportation, water, land use and buildings are OpenStreetMap data (ODbL 1.0,
"© OpenStreetMap contributors"); land cover is derived from ESA WorldCover (CC BY 4.0).
Military land use and military buildings are deliberately excluded.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import struct
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import pyarrow.parquet as pq
import shapely
from shapely.geometry import box, mapping

HERE = Path(__file__).resolve().parent
BUCKET = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"

TYPES = {
    "segment": ("theme=transportation/type=segment/", ["subtype", "class", "road_flags"]),
    "water": ("theme=base/type=water/", ["subtype", "class"]),
    "land_cover": ("theme=base/type=land_cover/", ["subtype"]),
    "land_use": ("theme=base/type=land_use/", ["subtype", "class"]),
    "building": ("theme=buildings/type=building/", ["subtype", "class"]),
}

MAJOR = {"motorway", "trunk", "primary", "secondary"}
MINOR = {"tertiary", "residential", "unclassified", "living_street", "service", "road", "unknown"}
TRACK = {"track"}
PATH = {"footway", "path", "cycleway", "steps", "pedestrian", "bridleway", "sidewalk", "crosswalk"}
EXCLUDE = {"military"}  # never import real military installations


# ------------------------------------------------------------------ HTTP helpers
def get(url: str, rng: tuple[int, int] | None = None, tries: int = 4) -> bytes:
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={rng[0]}-{rng[1]}"} if rng else {})
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except Exception as e:  # transient proxy / network errors
            if i == tries - 1:
                raise
            time.sleep(1.5 * (i + 1))
            print(f"  retry {url[-60:]}: {e}", file=sys.stderr)
    raise RuntimeError("unreachable")


def list_keys(prefix: str) -> list[tuple[str, int]]:
    out, token = [], None
    while True:
        q = f"?list-type=2&prefix={urllib.parse.quote(prefix)}" + (f"&continuation-token={urllib.parse.quote(token)}" if token else "")
        d = get(BUCKET + q).decode()
        out += [(k, int(s)) for k, s in re.findall(r"<Key>(.*?)</Key>.*?<Size>(\d+)</Size>", d) if k.endswith(".parquet")]
        m = re.search(r"<NextContinuationToken>(.*?)</NextContinuationToken>", d)
        if not m:
            return out
        token = m.group(1)


def latest_release() -> str:
    d = get(BUCKET + "?list-type=2&delimiter=/&prefix=release/").decode()
    rel = sorted(re.findall(r"<Prefix>release/([^<]+)/</Prefix>", d))
    return rel[-1]


class HttpFile(io.RawIOBase):
    """Seekable read-only file over HTTP range requests (what pyarrow needs)."""

    def __init__(self, url: str, size: int, footer: bytes | None = None):
        self.url, self.size, self.pos, self.footer = url, size, 0, footer
        self.transferred = 0

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def readinto(self, b):
        n = min(len(b), self.size - self.pos)
        if n <= 0:
            return 0
        if self.footer is not None and self.pos >= self.size - len(self.footer):
            off = self.pos - (self.size - len(self.footer))
            d = self.footer[off:off + n]
        else:
            d = get(self.url, (self.pos, self.pos + n - 1))
            self.transferred += len(d)
        b[: len(d)] = d
        self.pos += len(d)
        return len(d)


def read_footer(key: str, size: int) -> bytes:
    tail = get(BUCKET + key, (size - 8, size - 1))
    n = struct.unpack("<I", tail[:4])[0]
    return get(BUCKET + key, (size - 8 - n, size - 1))


def index_file(key: str, size: int) -> dict:
    footer = read_footer(key, size)
    md = pq.read_metadata(io.BufferedReader(HttpFile(BUCKET + key, size, footer)))
    names = [md.schema.column(i).path for i in range(md.num_columns)]
    ix = [names.index(c) for c in ("bbox.xmin", "bbox.xmax", "bbox.ymin", "bbox.ymax")]
    groups = []
    for g in range(md.num_row_groups):
        rg = md.row_group(g)
        st = [rg.column(i).statistics for i in ix]
        groups.append([st[0].min, st[2].min, st[1].max, st[3].max])  # W S E N
    return {"key": key, "size": size, "footer": len(footer), "groups": groups}


def load_index(release: str, tname: str) -> list[dict]:
    path = HERE / "data" / "overture" / release / f"{tname}.index.json"
    if path.exists():
        return json.loads(path.read_text())
    keys = list_keys(f"release/{release}/{TYPES[tname][0]}")
    print(f"[index] {tname}: scanning {len(keys)} Parquet footers (one-time, cached) …")
    t0 = time.time()
    with ThreadPoolExecutor(16) as ex:
        idx = list(ex.map(lambda ks: index_file(*ks), keys))
    mb = sum(f["footer"] for f in idx) / 1e6
    print(f"[index] {tname}: {mb:.0f} MB of footers in {time.time() - t0:.0f}s")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(idx))
    return idx


# ------------------------------------------------------------------ extraction
def intersects(a, b):
    return a[0] <= b[2] and a[2] >= b[0] and a[1] <= b[3] and a[3] >= b[1]


def read_region(tname: str, idx: list[dict], bbox) -> tuple[list, int]:
    cols = ["geometry", "bbox"] + TYPES[tname][1]
    jobs = [(f, g) for f in idx for g, gb in enumerate(f["groups"]) if intersects(gb, bbox)]
    rows, transferred = [], 0

    def job(fg):
        f, g = fg
        hf = HttpFile(BUCKET + f["key"], f["size"], read_footer(f["key"], f["size"]))
        pf = pq.ParquetFile(io.BufferedReader(hf, 1 << 20))
        present = [c for c in cols if c in pf.schema_arrow.names]
        t = pf.read_row_group(g, columns=present).to_pylist()
        return [r for r in t if intersects((r["bbox"]["xmin"], r["bbox"]["ymin"], r["bbox"]["xmax"], r["bbox"]["ymax"]), bbox)], hf.transferred

    with ThreadPoolExecutor(8) as ex:
        for r, n in ex.map(job, jobs):
            rows += r
            transferred += n
    return rows, transferred


def classify(tname: str, r: dict) -> dict | None:
    sub, cls = r.get("subtype"), r.get("class")
    if cls in EXCLUDE or sub in EXCLUDE:
        return None
    if tname == "segment":
        if sub == "rail":
            return {"k": "rail"}
        if sub != "road":
            return None
        bridge = any("is_bridge" in (f.get("values") or []) for f in (r.get("road_flags") or []))
        k = "road_major" if cls in MAJOR else "road_minor" if cls in MINOR else "track" if cls in TRACK else "path" if cls in PATH else "road_minor"
        return {"k": k, "b": 1} if bridge else {"k": k}
    if tname == "water":
        return {"k": "water", "c": cls or sub}
    if tname == "land_cover":
        return {"k": {"forest": "forest", "mangrove": "forest", "shrub": "shrub", "wetland": "wetland", "urban": "urban",
                      "crop": "farmland", "grass": "grass", "moss": "grass", "barren": "barren", "snow": "barren"}.get(sub, "grass")}
    if tname == "land_use":
        m = {"residential": "urban", "developed": "urban", "education": "urban", "medical": "urban",
             "agriculture": "farmland", "horticulture": "farmland", "managed": "grass", "park": "grass", "recreation": "grass",
             "protected": None, "golf": "grass", "cemetery": "grass", "construction": "urban", "transportation": "urban",
             "resource_extraction": "barren", "landfill": "barren", "winter_sports": "grass", "religious": "urban",
             "entertainment": "urban", "pedestrian": "urban", "campground": "grass"}
        k = m.get(sub)
        if k is None and cls in ("forest", "wood"):
            k = "forest"
        return {"k": k} if k else None
    if tname == "building":
        return {"k": "building"}
    return None


def round_coords(c, nd=6):
    if isinstance(c, (float, int)):
        return round(c, nd)
    return [round_coords(x, nd) for x in c]


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--bbox", nargs=4, type=float, required=True, metavar=("W", "S", "E", "N"))
    p.add_argument("--id", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--release", default=None)
    p.add_argument("--out", default="../../public/maps")
    p.add_argument("--manifest")
    p.add_argument("--no-buildings", action="store_true")
    p.add_argument("--simplify", type=float, default=2.0, help="simplification tolerance in metres")
    a = p.parse_args()
    release = a.release or latest_release()
    bbox = tuple(a.bbox)
    clip = box(*bbox)
    tol = a.simplify / 111_320
    print(f"[overture] release {release}, bbox {bbox}")
    features, counts, total = [], {}, 0
    types = [t for t in TYPES if not (a.no_buildings and t == "building")]
    for tname in types:
        idx = load_index(release, tname)
        rows, transferred = read_region(tname, idx, bbox)
        total += transferred
        n = 0
        for r in rows:
            props = classify(tname, r)
            if not props:
                continue
            g = shapely.from_wkb(r["geometry"])
            g = shapely.clip_by_rect(g, *bbox) if not clip.contains(g) else g
            if g.is_empty:
                continue
            if tname != "building":
                g = g.simplify(tol, preserve_topology=True)
            if g.is_empty:
                continue
            gj = mapping(g)
            if gj["type"] == "GeometryCollection":
                continue
            features.append({"type": "Feature", "properties": props, "geometry": {"type": gj["type"], "coordinates": round_coords(gj["coordinates"])}})
            counts[props["k"]] = counts.get(props["k"], 0) + 1
            n += 1
        print(f"[overture] {tname}: {n} features ({transferred / 1e6:.1f} MB of row groups)")

    # draw order: land cover/use < water < buildings < roads
    order = {"grass": 0, "farmland": 0, "shrub": 0, "barren": 0, "forest": 1, "wetland": 1, "urban": 1,
             "water": 2, "building": 3, "path": 4, "track": 4, "rail": 5, "road_minor": 6, "road_major": 7}
    features.sort(key=lambda f: order.get(f["properties"]["k"], 0))
    out = Path(a.out) / f"{a.id}.vector.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    meta = {"id": a.id, "name": a.name, "release": release, "bbox": list(bbox), "counts": counts,
            "attribution": "© OpenStreetMap contributors, Overture Maps Foundation, ESA WorldCover"}
    out.write_text(json.dumps({"type": "FeatureCollection", "metadata": meta, "features": features}, separators=(",", ":")))
    size = out.stat().st_size
    print(f"[overture] wrote {out}: {len(features)} features, {size / 1e6:.2f} MB (downloaded {total / 1e6:.1f} MB of row groups)")
    print("           " + ", ".join(f"{k} {v}" for k, v in sorted(counts.items())))

    if a.manifest:
        mpath = Path(a.manifest)
        manifest = json.loads(mpath.read_text()) if mpath.exists() else {"version": 1, "packs": []}
        entry = {
            "id": a.id, "name": a.name, "kind": "vector", "url": out.name, "format": "geojson", "tileSize": 0,
            "bounds": [round(v, 6) for v in bbox], "minzoom": 10, "maxzoom": 18, "nativeZoom": 18, "resolutionM": 1,
            "source": f"Overture Maps Foundation release {release} (transportation, base, buildings themes)",
            "licence": "ODbL 1.0 (roads, water, land use, buildings — OpenStreetMap); CC BY 4.0 (land cover — ESA WorldCover)",
            "attribution": meta["attribution"], "acquired": release[:10], "bytes": size, "tiles": len(features),
            "built": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        }
        manifest["packs"] = [pk for pk in manifest["packs"] if pk["id"] != a.id] + [entry]
        manifest["packs"].sort(key=lambda pk: ({"world": 0, "regional": 1, "vector": 2}[pk["kind"]], pk["id"]))
        mpath.write_text(json.dumps(manifest, indent=2) + "\n")
        print(f"[overture] manifest updated: {mpath}")


if __name__ == "__main__":
    main()
