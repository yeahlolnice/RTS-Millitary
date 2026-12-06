# Map Data Research — World Command

This document covers the evaluation of offline geographic data sources for the game's satellite-style
background, the chosen pipeline, measured results for the bundled sample packs, licence notes and
storage estimates.

> **Principle:** the game must never contact a map server at runtime. Every tile, style, sprite and
> font comes from the local web server. Packs are produced ahead of time by
> `tools/map-pipeline/` and listed in `public/maps/manifest.json`. If a URL in the map style is not
> local, it is **blocked and reported** in the debug panel. The game never silently falls back to an
> online service.

---

## 1. Summary and recommendation

| Layer | Dataset used in this prototype | Why |
|---|---|---|
| Global base (always installed) | **Natural Earth II 1:50m shaded relief + water** (raster, public domain) | Small download (89 MB zip), public domain, georeferenced GeoTIFF, satellite-like natural colours. Reachable from the build sandbox. |
| Regional high-res packs | **Copernicus Sentinel-2 L2A true colour (TCI), 10 m** | Free, full and open licence (commercial use and redistribution permitted with attribution), global coverage every ~5 days, Cloud Optimised GeoTIFFs on AWS Open Data allow a **partial read of only the crop needed**, with no account or API key. |
| Labels / borders | **Natural Earth 1:110m vectors** (GeoJSON) | Public domain, under 2 MB. |
| Roads & terrain (simple map + movement) | **OpenStreetMap via Overture Maps GeoParquet** (roads, water, land use, buildings) + **ESA WorldCover** land cover (via Overture) | Public GeoParquet on AWS Open Data: no account, no key, and row-group statistics allow downloading only the region (§8). ODbL / CC BY 4.0. |
| Roads & terrain elsewhere | **Procedural (fictional)** network, generated in the browser from the match seed | Works for any region, needs no data. |
| Recommended global upgrade | **NASA Blue Marble Next Generation** (500 m) | Real satellite mosaic. Public domain-like NASA terms. Optional, because the host is not reachable from the build sandbox (see §6). |

Format: **PMTiles** (a single file per pack, read with HTTP byte-range requests, no tile server).
Tiles are 256 px Web Mercator, WebP-encoded with alpha at the data edges.

---

## 2. Dataset evaluation

Resolution is given in metres per pixel. "Max useful zoom" is the Web Mercator zoom at which one
256 px tile pixel matches the native resolution. Beyond it, MapLibre over-zooms (the image is upscaled
and becomes blurry). Ground resolution at zoom *z* and latitude φ is about `156543 × cos φ / 2^z` m/px.

| Dataset | Type | Native resolution | Coverage | Download size | Max useful zoom | Licence / commercial use | Offline redistribution | Ease of tiling |
|---|---|---|---|---|---|---|---|---|
| **NASA Blue Marble NG** (2004, monthly) | True-colour satellite mosaic (MODIS) | 500 m (86 400 × 43 200), plus 2 km and 8 km downsamples | Global | 8 km JPEG ≈ 3–5 MB; 2 km (21 600 × 10 800) ≈ 30–40 MB; 500 m: 8 tiles × ~200–300 MB PNG ≈ **2.3 GB / month** | z8 (500 m) / z6 (2 km) | NASA imagery is not copyrighted. Commercial use is allowed with credit "NASA Earth Observatory". NASA endorsement must not be implied. | Yes | Easy. The JPEG has no embedded georeferencing, so use `--assume-global` (plate carrée −180…180, −90…90). |
| **Copernicus Sentinel-2 L2A** | Multispectral satellite, 13 bands. TCI = 8-bit RGB | 10 m (RGB/NIR), 20 m, 60 m | Global land, revisit ~5 days | SAFE granule (100 × 100 km) ≈ 0.8–1.2 GB. TCI COG ≈ 100–200 MB per granule. **Partial COG read of a 25 × 25 km crop: ~15 MB** (measured) | **z14** (6.9 m/px at 44°S). z15 is usable as over-zoom. | Copernicus data policy: free, full and open. Commercial use is allowed. Attribution: "Contains modified Copernicus Sentinel data YYYY". | Yes, with attribution | Moderate. Cloud selection is needed, and UTM must be reprojected to Web Mercator (handled by the script). |
| Sentinel-2 cloudless (EOX) | Cloud-free mosaic of S2 | 10 m | Global | Tiled service only | z14 | **2016 edition: CC BY 4.0.** 2018 and later: **CC BY-NC-SA 4.0 (non-commercial)**. | 2016 only, for commercial projects | Needs a bulk download agreement. Not used. |
| **Natural Earth raster** (I, II, HYP, GRAY…) | Stylised land cover + shaded relief | 1:10m = 21 600 × 10 800 (~1.85 km). 1:50m = 10 800 × 5 400 (~3.7 km) | Global | 1:50m NE2_SR_W: **89 MB zip / 175 MB TIF** (measured). 1:10m NE2_HR_LC_SR_W: 309 MB zip | z5 (50m) / z6 (10m) | **Public domain** | Yes | Very easy: georeferenced GeoTIFF in EPSG:4326 |
| **Natural Earth vector** | Borders, coastlines, places, rivers | 1:10m / 1:50m / 1:110m | Global | 110m: < 2 MB GeoJSON. 10m full: ~500 MB | n/a (vector) | **Public domain** | Yes | Trivial (GeoJSON, or tippecanoe → PMTiles) |
| **OpenStreetMap (Geofabrik extracts)** | Vector: roads, buildings, land use, names | Sub-metre geometry | Global, by region | Small country 50–400 MB `.osm.pbf` (e.g. New Zealand ~350 MB). Planet ~80 GB. Protomaps planet PMTiles ~120 GB. | z14 data, rendered to z20 | **ODbL 1.0**. Commercial use is allowed. Attribution "© OpenStreetMap contributors". Derived *databases* must stay share-alike; rendered images are "produced works". | Yes, with attribution (and ODbL obligations if the data itself is shipped) | Needs Planetiler/tippecanoe and a vector style plus glyph PBFs |
| Landsat 8/9 (USGS) | Multispectral satellite | 15 m pan / 30 m | Global | ~1 GB per scene | z12–z13 | Public domain (USGS) | Yes | Like Sentinel-2. Lower resolution. |
| Google / Bing / Esri tiles | Proprietary imagery | sub-metre | Global | — | — | **Terms forbid bulk download, caching or offline use** | **No** | **Not used. Must never be scraped.** |

### Storage formats

| Format | Notes | Verdict |
|---|---|---|
| **PMTiles v3** | Single file with a Hilbert-ordered tile index. The client reads the header and directory, then fetches tiles with HTTP `Range` requests. Any static file server works, as long as it honours `Range`. Can also be read from a local `Blob`/`File` (`blob.slice`), which is used for imported packs. | **Chosen** |
| MBTiles | SQLite database. Needs a tile server or sql.js (loads the whole DB into memory). `pmtiles convert in.mbtiles out.pmtiles` converts losslessly. | Pipeline intermediate only |
| XYZ folder (`z/x/y.webp`) | Simple, but thousands of small files are slow to copy, import and store in IndexedDB. | Rejected |
| GeoTIFF / COG | The source format. COGs allow partial HTTP reads at build time. Not rendered directly by MapLibre. | Pipeline input |

---

## 3. Chosen pipeline

The pipeline lives in `tools/map-pipeline/` (Python 3.10+). **No system GDAL is required**, because
the `rasterio` wheel bundles GDAL 3.12.

```
fetch_samples.py  ──►  data/world/NE2_50M_SR_W.tif            (public domain)
                  ──►  data/region/<scene>_TCI_crop.tif        (Sentinel-2, partial COG read)
                  ──►  data/labels/*.geojson                   (Natural Earth vectors)

build_pmtiles.py  ──►  public/maps/<pack>.pmtiles  +  public/maps/manifest.json entry
scripts/build-labels.mjs ──► public/maps/labels/*.json   (trimmed GeoJSON for borders/places)
```

`build_pmtiles.py`:

1. Reads any GDAL raster (GeoTIFF, COG, JPEG plus world file, or an un-georeferenced image with
   `--assume-global`).
2. Builds an alpha band from nodata or the dataset mask, so tiles at the edge of a regional pack are
   transparent and the world base shows through.
3. Reprojects each 256 px Web Mercator tile with GDAL warp. It uses `average` resampling when
   downsampling and `bilinear` when the tile resolution is near native.
4. Encodes the tiles as WebP, writes a clustered PMTiles v3 archive and upserts a manifest entry
   with bounds, zoom range, native zoom, resolution, source, licence, attribution and size.

Reproduce everything:

```bash
cd tools/map-pipeline
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python fetch_samples.py all          # ~105 MB of downloads in total
./build_sample_packs.sh                        # builds both sample packs + manifest
cd ../.. && npm run maps:labels                # trims Natural Earth GeoJSON for the UI
```

An equivalent GDAL command-line route for users who already have GDAL installed:

```bash
gdalwarp -t_srs EPSG:3857 -r bilinear in.tif merc.tif
gdal_translate -of MBTILES -co TILE_FORMAT=WEBP merc.tif out.mbtiles
gdaladdo -r average out.mbtiles 2 4 8 16 32 64
pmtiles convert out.mbtiles out.pmtiles        # go-pmtiles CLI
```

### Byte-range serving

PMTiles depends on `Range: bytes=…` requests. Both `vite` (dev) and `vite preview` (production
build) serve `public/` files with `206 Partial Content`. This was verified with curl and in the Playwright
smoke test (every `.pmtiles` response was `206`). Any replacement static server (nginx, caddy,
`npx serve`) must also support ranges. Python's `http.server` does **not**.

---

## 4. Measured results (sample packs)

| Pack | Input | Zooms | Tiles | Archive size | Build time |
|---|---|---|---|---|---|
| `world-ne2` | NE2_50M_SR_W, 10 800 × 5 400 px, EPSG:4326 | 0–5 | 1 365 | **4.75 MB** | 114 s |
| `nz-mackenzie-s2` | Sentinel-2 S2A_59GMM_20240220 TCI, 2 581 × 2 460 px crop (25.8 × 24.6 km), EPSG:32759, cloud 0.4 % | 8–14 | 341 | **1.83 MB** | 18 s |

Sentinel-2 WebP tiles average **~5.4 KB** and world-base tiles **~3.5 KB** (much of the globe is ocean). Arid or agricultural terrain compresses very well. Urban
and forested terrain may run 2–3× larger.

---

## 5. Storage estimates

Tile counts grow 4× per zoom level. Estimates assume WebP at ~5–10 KB per land tile (measured 3.5–5.4 KB on the samples; dense urban or forest imagery runs larger).

| Scenario | Zooms | Approx. tiles | Approx. size |
|---|---|---|---|
| World base, Natural Earth 1:50m (bundled) | 0–5 | 1 365 | **4.75 MB (measured)** |
| World base, Natural Earth 1:10m / Blue Marble 2 km | 0–6 | 5 461 | ~40–80 MB |
| World base, Blue Marble 500 m | 0–8 | 87 381 | ~0.6–1.2 GB |
| Regional pack 25 × 25 km (Sentinel-2) | 8–14 | ~350 | **~2 MB (measured)** |
| Regional pack 100 × 100 km (one S2 granule) | 8–14 | ~5 000 | ~25–60 MB |
| Country pack, e.g. New Zealand South Island (~150 000 km²) | 8–14 | ~70 000 | ~0.4–1 GB |
| Global Sentinel-2 at z14 | 0–14 | ~150 M land tiles | **~1.5–3 TB. Not feasible.** Use on-demand regional packs. |

Raw source downloads before tiling: one Sentinel-2 SAFE granule ≈ 1 GB (a COG partial read avoids
this). Blue Marble 500 m ≈ 2.3 GB per month. Natural Earth 1:50m ≈ 89 MB.

---

## 6. Constraints found in the build environment

The sandbox used to build this prototype has an egress allow-list. **Blocked:** `eoimages.gsfc.nasa.gov`,
`science.nasa.gov`, `dataspace.copernicus.eu`, `download.geofabrik.de`, `naturalearthdata.com`,
`naciscdn.org`. **Reachable:** `naturalearth.s3.amazonaws.com` (Natural Earth rasters),
`sentinel-cogs.s3.us-west-2.amazonaws.com` (Sentinel-2 L2A COGs, AWS Open Data) and
`raw.githubusercontent.com` (Natural Earth vectors).

That is why the bundled world base is Natural Earth rather than Blue Marble. The pipeline supports
Blue Marble unchanged:

```bash
# after downloading world.topo.bathy.200412.3x21600x10800.jpg manually from NASA Visible Earth
.venv/bin/python build_pmtiles.py world.topo.bathy.200412.3x21600x10800.jpg \
   ../../public/maps/world-bmng.pmtiles --assume-global --minzoom 0 --maxzoom 6 \
   --id world-bmng --kind world --name "World — NASA Blue Marble NG (2 km)" \
   --source "NASA Blue Marble Next Generation, Dec 2004" \
   --licence "NASA imagery, free to use with credit" --attribution "NASA Earth Observatory" \
   --manifest ../../public/maps/manifest.json
```

---

## 7. Licence obligations in the game

- Every pack's `attribution` is shown in the map's attribution control and in the Map Library.
- Imported packs keep the attribution and licence entered or embedded at import time. The player is
  responsible for the rights to imagery they import.
- OpenStreetMap-derived vector packs display "© OpenStreetMap contributors, Overture Maps Foundation,
  ESA WorldCover" in the map attribution (MapLibre source attribution) and the Map Library.
- A vector pack is an ODbL **derivative database**. The bundled `nz-mackenzie-osm.vector.json` is
  itself made available under ODbL 1.0 (it ships in the repository, and
  `tools/map-pipeline/fetch_overture.py` reproduces it). The rasterised terrain stored in saves is a
  produced work.
- Land cover from ESA WorldCover is CC BY 4.0 (attribution as above).
- EOX s2cloudless 2018+ must **not** be used in a commercial release (CC BY-NC-SA).
- No Google, Bing, Apple, Esri or other proprietary tiles are used, scraped or cached.

---

## 8. Roads & terrain: OpenStreetMap via Overture Maps

The "simple map" and terrain-aware movement need vector data: roads by class, water, land cover,
and built-up areas. All of it must exist offline, before a match starts.

### Options considered

| Source | Format and size | Verdict |
|---|---|---|
| **Overture Maps** (release 2026-11-18.0) on AWS Open Data | GeoParquet with a `bbox` struct column and row-group min/max statistics. The full release is ≈ 500 GB (transportation/segment 128 files, 72.8 GB; buildings 512 files; base water 32, land_cover 128, land_use 32). | **Chosen.** The bucket is reachable with no account, and the statistics allow reading only the row groups that intersect the region. |
| Geofabrik `.osm.pbf` extracts | New Zealand ≈ 350 MB, a whole country to filter locally | Host blocked in the build sandbox (§6). Supported in principle: convert with `osmium`/`ogr2ogr` to the same GeoJSON schema. |
| Overpass API | Live query service | Runtime and online by nature. Bulk use breaches its usage policy. Not used. |
| Protomaps planet PMTiles | ~120 GB vector tiles | Far larger than needed, and needs glyphs and a full style for rendering. |

### How `fetch_overture.py` keeps the download small

1. **Footers only (one-time per release, cached).** The script reads each Parquet file's footer with
   two HTTP range requests (the last 8 bytes for the length, then the footer). It records every row
   group's `bbox.xmin/xmax/ymin/ymax` min/max as a JSON index under
   `tools/map-pipeline/data/overture/<release>/<type>.index.json`.
   - Overture files are spatially sorted, but not by any simple curve we could match, so all footers
     are read once.
   - Measured footer volume (in about 40 s total over 16 threads):

     | Type | Footers |
     |---|---|
     | segment | 256 MB |
     | water | 19 MB |
     | land_cover | 32 MB |
     | land_use | 19 MB |
     | building | 426 MB (`--no-buildings` skips it) |

   - Later regions reuse the index.
2. **Only intersecting row groups, only needed columns.** The script reads `geometry`, `bbox`,
   `subtype`, `class` and `road_flags`, then filters rows by bbox.
3. **Classify, clip, simplify** (shapely, 2 m tolerance) into a compact GeoJSON with a single `k`
   property. Military land use and buildings are excluded.
   - **Road kinds:** `road_major` (motorway to secondary), `road_minor`, `track`, `path`, `rail`.
   - **Terrain kinds:** `water` (polygons, and lines with a `c` class), `forest`, `shrub`, `barren`,
     `grass`, `farmland`, `wetland`, `urban`, `building`.

### Measured result (sample region, 26 × 25 km around Lake Tekapo)

| | Row groups downloaded | Features kept |
|---|---|---|
| Roads and rail (segment) | 16.8 MB | 785 |
| Water | 52.4 MB | 757 |
| Land cover | 24.1 MB | 148 |
| Land use | 15.7 MB | 187 |
| Buildings | 5.2 MB | 1 467 |
| **Total** | **114 MB downloaded**, 50 s (index included) | **3 344 features, 1.49 MB GeoJSON** (`nz-mackenzie-osm.vector.json`) |

Rule of thumb: **0.5–3 MB of GeoJSON per 25 × 25 km**. Rural areas sit at the low end; dense cities
can be 5–10× larger, mostly buildings (use `--no-buildings`, since land use already marks built-up
areas). One-off build cost: about 1 GB of footers per release, plus about 100 MB of row groups per
region (water row groups are large, because the polygons are).

### From vectors to gameplay terrain

At match start, `src/map/terrainRaster.ts` rasterises the pack into the 40 m gameplay grid:

- **Polygons:** a cell-centre scanline fill.
- **Lines:** dense sampling.
- **Layer order:**
  1. land cover
  2. built-up cells (two or more buildings)
  3. water
  4. fordable rivers and canals
  5. paths and tracks
  6. roads, which overwrite water as bridges

The raster (one byte per cell) is stored in the save, so a save does not depend on the pack. The
pack is only needed to draw the simple map. The movement table is in `ARCHITECTURE.md` §6.

Regions with no vector pack get **procedural terrain**:

- A seeded, point-symmetric (fair) network: a main road between the two base corners through
  towns, a cross road, optionally a river with bridges, lakes kept clear of roads, forests,
  farmland, scrub and creeks.
- It is generated in the browser in about 15 ms and drawn and rasterised exactly like OSM data.
