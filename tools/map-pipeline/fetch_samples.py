#!/usr/bin/env python3
"""Download the small, legally redistributable sample datasets used by World Command.

Datasets (see MAP_DATA_RESEARCH.md for the full evaluation):

  world   Natural Earth II, 1:50m, shaded relief + water (public domain).
          ~84 MB zip -> ~175 MB GeoTIFF, 10800 x 5400 px (~3.7 km/px at the equator).
  region  Copernicus Sentinel-2 L2A true-colour (TCI, 10 m) crop, read with HTTP
          range requests from the AWS Open Data "sentinel-cogs" bucket (no account,
          no API key). Only the requested window is transferred (~20-40 MB for the
          default 25 x 25 km sample). Licence: Copernicus free, full and open data policy.
  labels  Natural Earth 1:110m vector GeoJSON (country boundaries, populated places).
          Public domain, < 2 MB.

Usage:
  python fetch_samples.py world
  python fetch_samples.py region [--scene S2A_59GMM_20240220_0_L2A --bbox W S E N]
  python fetch_samples.py labels
  python fetch_samples.py all

Anything larger than --max-mb (default 400) is refused unless --yes is passed.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"

NE_RASTER_URL = "https://naturalearth.s3.amazonaws.com/5.0.1/50m_raster/NE2_50M_SR_W.zip"
NE_GEOJSON_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
NE_GEOJSON_FILES = [
    "ne_110m_admin_0_boundary_lines_land.geojson",
    "ne_110m_admin_0_countries.geojson",
    "ne_110m_populated_places_simple.geojson",
]
S2_BUCKET = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs"
# Mackenzie Basin / Lake Tekapo, New Zealand: varied terrain (lake, braided rivers,
# farmland, hills), sparse settlement and a cloud-free summer acquisition.
DEFAULT_SCENE = "S2A_59GMM_20240220_0_L2A"
DEFAULT_BBOX = (170.30, -44.12, 170.62, -43.90)


def head_size(url: str) -> int:
    req = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(req, timeout=60) as r:
        return int(r.headers.get("Content-Length", "0"))


def download(url: str, dest: Path, max_mb: float, yes: bool) -> Path:
    size = head_size(url)
    mb = size / 1e6
    print(f"[fetch] {url}\n        size: {mb:.1f} MB")
    if mb > max_mb and not yes:
        sys.exit(f"Refusing to download {mb:.0f} MB (> --max-mb {max_mb}). Re-run with --yes.")
    if dest.exists() and dest.stat().st_size == size:
        print(f"        already present: {dest}")
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(url, timeout=120) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, length=1 << 20)
    tmp.rename(dest)
    return dest


def fetch_world(args) -> None:
    z = download(NE_RASTER_URL, DATA / "world" / "NE2_50M_SR_W.zip", args.max_mb, args.yes)
    out = DATA / "world"
    with zipfile.ZipFile(z) as zf:
        for name in zf.namelist():
            base = os.path.basename(name)
            if not base or ".." in name:
                continue
            target = out / base
            if not target.exists():
                with zf.open(name) as src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst)
    print(f"[world] extracted to {out}")


def fetch_region(args) -> None:
    import rasterio
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds

    scene = args.scene
    zone, band, square = scene.split("_")[1][:2], scene.split("_")[1][2], scene.split("_")[1][3:]
    date = scene.split("_")[2]
    url = f"{S2_BUCKET}/{zone}/{band}/{square}/{date[:4]}/{int(date[4:6])}/{scene}/TCI.tif"
    meta_url = url.replace("TCI.tif", f"{scene}.json")
    with urllib.request.urlopen(meta_url, timeout=60) as r:
        meta = json.load(r)
    props = meta["properties"]
    print(f"[region] scene {scene}: cloud {props.get('eo:cloud_cover')}%, date {props.get('datetime')}")

    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
    w, s, e, n = args.bbox
    with rasterio.open(f"/vsicurl/{url}") as src:
        b = transform_bounds("EPSG:4326", src.crs, w, s, e, n, densify_pts=21)
        win = from_bounds(*b, transform=src.transform).round_offsets().round_lengths()
        est = win.width * win.height * 3 / 1e6
        print(f"[region] window {int(win.width)} x {int(win.height)} px (~{est:.0f} MB uncompressed, "
              f"partial COG read only)")
        if est > args.max_mb * 4 and not args.yes:
            sys.exit("Window too large; pass --yes to continue.")
        data = src.read(window=win)
        profile = src.profile.copy()
        profile.update(
            driver="GTiff", width=data.shape[2], height=data.shape[1],
            transform=src.window_transform(win), compress="deflate", tiled=True,
            blockxsize=512, blockysize=512, nodata=0,
        )
    out = DATA / "region" / f"{scene}_TCI_crop.tif"
    out.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(out, "w", **profile) as dst:
        dst.write(data)
        dst.update_tags(SOURCE=url, ACQUIRED=props.get("datetime", ""),
                        LICENCE="Copernicus Sentinel data, free full and open licence")
    (out.with_suffix(".json")).write_text(json.dumps({
        "scene": scene, "source_url": url, "acquired": props.get("datetime"),
        "cloud_cover": props.get("eo:cloud_cover"), "bbox": list(args.bbox),
    }, indent=2))
    print(f"[region] wrote {out} ({out.stat().st_size / 1e6:.1f} MB)")


def fetch_labels(args) -> None:
    for f in NE_GEOJSON_FILES:
        download(NE_GEOJSON_BASE + f, DATA / "labels" / f, args.max_mb, args.yes)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("what", choices=["world", "region", "labels", "all"])
    p.add_argument("--scene", default=DEFAULT_SCENE)
    p.add_argument("--bbox", nargs=4, type=float, default=DEFAULT_BBOX, metavar=("W", "S", "E", "N"))
    p.add_argument("--max-mb", type=float, default=400)
    p.add_argument("--yes", action="store_true")
    args = p.parse_args()
    if args.what in ("world", "all"):
        fetch_world(args)
    if args.what in ("labels", "all"):
        fetch_labels(args)
    if args.what in ("region", "all"):
        fetch_region(args)


if __name__ == "__main__":
    main()
