#!/usr/bin/env python3
"""Convert a georeferenced raster (GeoTIFF, COG, JPEG+world file, ...) into a
Web Mercator raster-tile PMTiles archive and register it in a map manifest.

Works for any GDAL-readable input. No system GDAL install is required: the
rasterio wheel bundles GDAL. Tiles are 256 px, XYZ / Web Mercator (EPSG:3857),
encoded as WebP (with alpha when the tile touches the edge of the data) or JPEG.

Examples
--------
World base (Natural Earth II, public domain), zoom 0-5:

  python build_pmtiles.py data/world/NE2_50M_SR_W.tif ../../public/maps/world-ne2.pmtiles \\
      --minzoom 0 --maxzoom 5 --id world-ne2 --kind world \\
      --name "World — Natural Earth II (shaded relief)" \\
      --source "Natural Earth II 1:50m raster v5.0.1" --licence "Public domain" \\
      --attribution "Made with Natural Earth" --manifest ../../public/maps/manifest.json

Regional pack (Sentinel-2 10 m), zoom 8-14:

  python build_pmtiles.py data/region/S2A_..._TCI_crop.tif ../../public/maps/region.pmtiles \\
      --minzoom 8 --maxzoom 14 --kind regional ...

A raster with no embedded georeferencing (e.g. a NASA Blue Marble JPEG) can be
treated as a global plate carrée image with --assume-global.
"""
from __future__ import annotations

import argparse
import io
import json
import math
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from rasterio.crs import CRS
from rasterio.transform import from_bounds as transform_from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds

MERC_MAX = 20037508.342789244
MAX_LAT = 85.0511287798
TILE = 256
WEB_MERCATOR = CRS.from_epsg(3857)
WGS84 = CRS.from_epsg(4326)


def lonlat_to_tile(lon: float, lat: float, z: int) -> tuple[int, int]:
    lat = max(-MAX_LAT, min(MAX_LAT, lat))
    n = 2 ** z
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
    return min(max(x, 0), n - 1), min(max(y, 0), n - 1)


def tile_bounds_merc(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    size = 2 * MERC_MAX / (2 ** z)
    minx = -MERC_MAX + x * size
    maxy = MERC_MAX - y * size
    return minx, maxy - size, minx + size, maxy


def encode(rgba: np.ndarray, fmt: str, quality: int) -> bytes | None:
    """rgba: (4, H, W) uint8. Returns None for a fully transparent tile."""
    alpha = rgba[3]
    if not alpha.any():
        return None
    opaque = bool((alpha == 255).all())
    img = Image.fromarray(np.moveaxis(rgba if not opaque else rgba[:3], 0, -1))
    buf = io.BytesIO()
    if fmt == "jpg":
        img.convert("RGB").save(buf, "JPEG", quality=quality, optimize=True)
    else:
        img.save(buf, "WEBP", quality=quality, method=6)
    return buf.getvalue()


def load_source(path: str, assume_global: bool):
    with rasterio.open(path) as src:
        crs = src.crs
        transform = src.transform
        if assume_global or crs is None:
            crs = WGS84
            transform = transform_from_bounds(-180, -90, 180, 90, src.width, src.height)
        bands = src.read([1, 2, 3])
        if src.nodata is not None:
            valid = (bands != src.nodata).any(axis=0)
        else:
            valid = src.dataset_mask() > 0
        alpha = (valid * 255).astype(np.uint8)
        data = np.concatenate([bands, alpha[None]], axis=0)
        bounds = rasterio.transform.array_bounds(src.height, src.width, transform)
        # native ground resolution (m/px) at the centre of the raster
        if crs.is_geographic:
            lat_c = (bounds[1] + bounds[3]) / 2
            res_m = abs(transform.a) * 111_320 * math.cos(math.radians(lat_c))
        else:
            res_m = abs(transform.a)
        return data, transform, crs, bounds, res_m


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("input")
    p.add_argument("output")
    p.add_argument("--minzoom", type=int, default=0)
    p.add_argument("--maxzoom", type=int, default=5)
    p.add_argument("--format", choices=["webp", "jpg"], default="webp")
    p.add_argument("--quality", type=int, default=82)
    p.add_argument("--assume-global", action="store_true",
                   help="treat an un-georeferenced image as global EPSG:4326 (-180..180, -90..90)")
    p.add_argument("--bbox", nargs=4, type=float, metavar=("W", "S", "E", "N"),
                   help="optional crop, in WGS84 degrees")
    p.add_argument("--id", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--kind", choices=["world", "regional"], default="regional")
    p.add_argument("--source", default="")
    p.add_argument("--licence", default="")
    p.add_argument("--attribution", default="")
    p.add_argument("--acquired", default="")
    p.add_argument("--manifest", help="manifest.json to create/update with this pack")
    args = p.parse_args()

    t0 = time.time()
    data, src_transform, src_crs, src_bounds, res_m = load_source(args.input, args.assume_global)
    w, s, e, n = transform_bounds(src_crs, WGS84, *src_bounds, densify_pts=21)
    if args.bbox:
        w, s, e, n = max(w, args.bbox[0]), max(s, args.bbox[1]), min(e, args.bbox[2]), min(n, args.bbox[3])
    s, n = max(s, -MAX_LAT), min(n, MAX_LAT)
    print(f"[build] {args.input}: {data.shape[2]}x{data.shape[1]} px, {src_crs}, "
          f"native ~{res_m:,.1f} m/px, bounds {w:.4f},{s:.4f},{e:.4f},{n:.4f}")

    tiles: list[tuple[int, bytes]] = []
    dst = np.zeros((4, TILE, TILE), dtype=np.uint8)
    for z in range(args.minzoom, args.maxzoom + 1):
        x0, y0 = lonlat_to_tile(w, n, z)
        x1, y1 = lonlat_to_tile(e - 1e-9, s + 1e-9, z)
        tile_res = 2 * MERC_MAX / (2 ** z) / TILE
        ground_res = tile_res * math.cos(math.radians((s + n) / 2))
        resampling = Resampling.average if ground_res > res_m * 1.5 else Resampling.bilinear
        count = 0
        for ty in range(y0, y1 + 1):
            for tx in range(x0, x1 + 1):
                dst.fill(0)
                reproject(
                    source=data, destination=dst,
                    src_transform=src_transform, src_crs=src_crs,
                    dst_transform=transform_from_bounds(*tile_bounds_merc(z, tx, ty), TILE, TILE),
                    dst_crs=WEB_MERCATOR, resampling=resampling, src_nodata=None, dst_nodata=None,
                )
                # soft alpha from bilinear sampling of the mask: harden interior pixels
                dst[3] = np.where(dst[3] > 250, 255, dst[3])
                blob = encode(dst, args.format, args.quality)
                if blob is not None:
                    tiles.append((zxy_to_tileid(z, tx, ty), blob))
                    count += 1
        print(f"[build]   z{z}: {count} tiles, ~{ground_res:,.1f} m/px ({resampling.name})")

    tiles.sort(key=lambda t: t[0])
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    metadata = {
        "name": args.name, "id": args.id, "kind": args.kind, "type": "baselayer",
        "format": args.format, "attribution": args.attribution, "source": args.source,
        "licence": args.licence, "acquired": args.acquired, "resolution_m": round(res_m, 2),
        "generator": "world-command build_pmtiles.py",
    }
    with open(out, "wb") as f:
        writer = Writer(f)
        for tid, blob in tiles:
            writer.write_tile(tid, blob)
        writer.finalize({
            "tile_type": TileType.WEBP if args.format == "webp" else TileType.JPEG,
            "tile_compression": Compression.NONE,
            "min_lon_e7": int(w * 1e7), "min_lat_e7": int(s * 1e7),
            "max_lon_e7": int(e * 1e7), "max_lat_e7": int(n * 1e7),
            "center_zoom": args.minzoom,
            "center_lon_e7": int((w + e) / 2 * 1e7), "center_lat_e7": int((s + n) / 2 * 1e7),
        }, metadata)
    size = out.stat().st_size
    print(f"[build] wrote {out} — {len(tiles)} tiles, {size / 1e6:.2f} MB in {time.time() - t0:.1f}s")

    # zoom at which tiles match the native resolution (beyond it, detail is interpolated)
    lat_c = (s + n) / 2
    native_zoom = math.log2(2 * MERC_MAX * math.cos(math.radians(lat_c)) / TILE / res_m)
    if args.manifest:
        mpath = Path(args.manifest)
        manifest = json.loads(mpath.read_text()) if mpath.exists() else {"version": 1, "packs": []}
        entry = {
            "id": args.id, "name": args.name, "kind": args.kind,
            "url": out.name, "format": args.format, "tileSize": TILE,
            "bounds": [round(v, 6) for v in (w, s, e, n)],
            "minzoom": args.minzoom, "maxzoom": args.maxzoom,
            "nativeZoom": round(native_zoom, 2), "resolutionM": round(res_m, 2),
            "source": args.source, "licence": args.licence, "attribution": args.attribution,
            "acquired": args.acquired, "bytes": size, "tiles": len(tiles),
            "built": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        }
        manifest["packs"] = [pk for pk in manifest["packs"] if pk["id"] != args.id] + [entry]
        manifest["packs"].sort(key=lambda pk: (pk["kind"] != "world", pk["id"]))
        mpath.write_text(json.dumps(manifest, indent=2) + "\n")
        print(f"[build] manifest updated: {mpath}")


if __name__ == "__main__":
    main()
