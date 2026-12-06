# Map asset pipeline

Turns legally redistributable imagery into PMTiles map packs for World Command. Python 3.10+.
No system GDAL is needed, because the `rasterio` wheel bundles it.

```bash
cd tools/map-pipeline
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

.venv/bin/python fetch_samples.py all      # ≈105 MB download (see sizes below); refuses >400 MB without --yes
./build_sample_packs.sh                    # → ../../public/maps/{world-ne2,nz-mackenzie-s2}.pmtiles + manifest.json
cd ../.. && npm run maps:labels            # → public/maps/labels/*.json (borders + place labels)
```

| Step | Data | Download | Output |
|---|---|---|---|
| `fetch_samples.py world` | Natural Earth II 1:50m shaded relief + water (public domain) | 89 MB zip | 175 MB GeoTIFF |
| `fetch_samples.py region` | Sentinel-2 L2A TCI, partial COG read of a 25 × 25 km window | ≈15 MB | 15 MB GeoTIFF |
| `fetch_samples.py labels` | Natural Earth 1:110m GeoJSON | 1.3 MB | — |
| `build_sample_packs.sh` | — | — | 4.7 MB + 1.8 MB PMTiles |
| `fetch_overture.py` (sample bbox) | OpenStreetMap roads/water/land use/buildings + ESA WorldCover via Overture Maps GeoParquet | ≈114 MB of row groups (+ a one-time ≈750 MB footer index per release, cached in `data/overture/`) | 1.49 MB GeoJSON vector pack |

## Making a pack for another region

1. **Find a cloud-free Sentinel-2 scene.** Sentinel-2 L2A COGs are public on AWS
   (`https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/<zone>/<band>/<square>/<yyyy>/<m>/`).
   Each scene folder has a `<scene>.json` with `eo:cloud_cover`. The Copernicus Browser
   (dataspace.copernicus.eu) can also be used to pick scenes visually.
2. **Crop it** (only the window is downloaded):
   `.venv/bin/python fetch_samples.py region --scene S2B_33TUG_20240715_0_L2A --bbox 12.40 41.80 12.60 41.95`
3. **Tile it:**
   ```bash
   .venv/bin/python build_pmtiles.py data/region/S2B_33TUG_20240715_0_L2A_TCI_crop.tif my-region.pmtiles \
     --minzoom 8 --maxzoom 14 --id my-region --kind regional --name "My region — Sentinel-2" \
     --source "Copernicus Sentinel-2 L2A" --licence "Copernicus free, full and open" \
     --attribution "Contains modified Copernicus Sentinel data 2024" --acquired 2024-07-15
   ```
   Add `--manifest ../../public/maps/manifest.json` and write into `../../public/maps/` to bundle it
   with the app. Otherwise, import the file in the in-game **Map Library**.

`build_pmtiles.py` accepts any GDAL-readable raster: GeoTIFF/COG in any CRS, or a JPEG/PNG with
`--assume-global` for whole-world plate carrée images such as NASA Blue Marble. Tiles are 256 px
WebP with transparent edges, so regional packs blend over the world base.

Guidance: use `--maxzoom 14` for 10 m data (z14 ≈ 7 m/px at mid latitudes). For packs over about
100 × 100 km, expect tens of MB per granule. See `MAP_DATA_RESEARCH.md` §5.

## Roads & terrain (vector packs)

`fetch_overture.py` builds the data for the in-game **simple map** and for terrain-aware movement.
It reads OpenStreetMap-derived data from the public Overture Maps GeoParquet release on AWS:
no account, no API key, and only the row groups intersecting the bbox are downloaded.

```bash
.venv/bin/python fetch_overture.py --id nz-mackenzie-osm --name "Mackenzie Basin, NZ — roads & terrain (OSM)" \
  --bbox 170.29736 -44.121428 170.621336 -43.898431 \
  --out ../../public/maps --manifest ../../public/maps/manifest.json
```

- The first run for a release scans every Parquet footer of the needed themes (≈750 MB, about
  40 s) and caches a row-group bbox index in `data/overture/<release>/`. Later regions only
  download their own row groups.
- `--no-buildings` skips the largest theme (≈430 MB of footers). Built-up areas still come from
  land use.
- `--release 2026-11-18.0` pins a release. By default the newest one is listed from the bucket.
- The output is a GeoJSON `FeatureCollection` whose `k` property is the kind: `road_major`,
  `road_minor`, `track`, `path`, `rail`, `water`, `forest`, `shrub`, `barren`, `grass`,
  `farmland`, `wetland`, `urban` or `building`. Military land use and buildings are excluded.
- **Licence:** ODbL 1.0 (OpenStreetMap) and CC BY 4.0 (ESA WorldCover). Keep the attribution, and
  share the pack itself under ODbL if you distribute it.
