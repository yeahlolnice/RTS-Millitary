#!/usr/bin/env bash
# Rebuild the two bundled sample map packs and public/maps/manifest.json.
# Prerequisite: .venv/bin/python fetch_samples.py all
set -euo pipefail
cd "$(dirname "$0")"
PY=.venv/bin/python
OUT=../../public/maps
mkdir -p "$OUT"

$PY build_pmtiles.py data/world/NE2_50M_SR_W.tif "$OUT/world-ne2.pmtiles" \
  --minzoom 0 --maxzoom 5 --id world-ne2 --kind world \
  --name "World — Natural Earth II shaded relief (1:50m)" \
  --source "Natural Earth II with Shaded Relief and Water, 1:50m raster v5.0.1" \
  --licence "Public domain (Natural Earth terms of use)" \
  --attribution "Made with Natural Earth" --manifest "$OUT/manifest.json"

$PY build_pmtiles.py data/region/S2A_59GMM_20240220_0_L2A_TCI_crop.tif "$OUT/nz-mackenzie-s2.pmtiles" \
  --minzoom 8 --maxzoom 14 --id nz-mackenzie-s2 --kind regional \
  --name "Mackenzie Basin, NZ — Sentinel-2 10 m" \
  --source "Copernicus Sentinel-2 L2A TCI, scene S2A_59GMM_20240220_0_L2A (AWS Open Data sentinel-cogs)" \
  --licence "Copernicus Sentinel data terms: free, full and open (commercial use and redistribution permitted with attribution)" \
  --attribution "Contains modified Copernicus Sentinel data 2024" --acquired 2024-02-20 \
  --manifest "$OUT/manifest.json"

# Roads & terrain for the simple map and terrain-aware movement (OpenStreetMap via Overture Maps).
# Optional: needs network access to the public Overture S3 bucket; see README "Roads & terrain".
if [ "${WITH_ROADS:-0}" = "1" ]; then
  .venv/bin/python fetch_overture.py --id nz-mackenzie-osm --name "Mackenzie Basin, NZ — roads & terrain (OSM)" \
    --bbox 170.29736 -44.121428 170.621336 -43.898431 --out "$OUT" --manifest "$OUT/manifest.json"
fi
