# World Command — Roadmap

Status key: ✅ done and tested · 🟡 partial · ⬜ not started

## Milestone 1 — Offline map proof of concept ✅
- ✅ Vite + React + TypeScript project
- ✅ Dataset research, licences and storage estimates → `MAP_DATA_RESEARCH.md`
- ✅ Small, legal sample datasets: Natural Earth II 1:50m (world, public domain) and a cloud-free
  Sentinel-2 crop of the Mackenzie Basin, NZ (Copernicus open licence)
- ✅ Reproducible pipeline: `tools/map-pipeline/` (fetch → reproject → WebP → PMTiles → manifest)
- ✅ MapLibre renders PMTiles via `pmtiles://` with HTTP Range (206) requests. Zoom and pan.
- ✅ No external requests: local-only style (no glyphs or sprites), `transformRequest` guard, CSP
  `default-src 'self'`, and a Playwright run with every non-localhost request aborted

## Milestone 2 — RTS controls ✅
- ✅ Click, box (left-drag, map drag-pan disabled) and Shift add/remove selection. Double-click
  selects a type. Esc deselects.
- ✅ Right-click move with formation slots and animated destination markers
- ✅ Ctrl+N / N control groups (press twice to centre)
- ✅ Camera: WASD/arrows, wheel zoom, middle-drag, Space+drag, minimap click/drag, `maxBounds`
  clamp, configurable zoom limits, optional edge scroll
- ✅ Performance: 500-unit debug spawn at 60 FPS (software GL). Simulation ≈0.5 ms per tick with
  800 units moving and fighting.

## Milestone 3 — Economy and construction ✅
- ✅ Six structures, placement preview, validation (grid, overlap and spacing, bounds, resource
  fields), construction timers that need crews on site, cancel with a 75% refund
- ✅ Four resources, passive income, rates per minute, "cannot afford" notices with the missing
  resource named
- ✅ Production queues (5), progress, cancel with a full refund, rally points (which can target a
  resource field), population cap
- ✅ Crews and logistics vehicles gather. Processing facilities stockpile, and logistics vehicles
  haul. Crews repair for credits.

## Milestone 4 — Playable match ✅
- ✅ AI: crew economy, build order with prerequisite and population handling, expansion around
  its HQ and near resource fields, unit production, base defence, attack waves that grow over time
- ✅ Abstract combat: DPS × armour-class multipliers, range, auto-acquire, attack and attack-move,
  HQ defensive fire
- ✅ Victory and defeat (a faction with no structures is defeated) with an end-of-match summary
- ✅ Pause / 1× / 2× / 4×
- ✅ Save and load through IndexedDB, plus quick-save (Ctrl+S). The simulation is deterministic,
  and a reloaded game continues identically (unit test).

## Milestone 5 — Map library ✅
- ✅ Region selection on a world map: place a preset size or draw a rectangle. Shows dimensions,
  area, grid size and imagery coverage (full / partial / none, stated explicitly).
- ✅ Manifest-driven pack selection. The active pack at the camera centre is shown in the debug
  panel.
- ✅ Import a local `.pmtiles` file: the header is validated and a tile is test-read, then it is
  stored as a Blob in IndexedDB and read lazily with `Blob.slice`. Remove imported packs.
  Storage usage is shown.
- ✅ Documentation for preparing packs (`tools/map-pipeline/README.md`)

## Milestone 6 — Roads, terrain and the simple map ✅
- ✅ Offline vector pipeline `tools/map-pipeline/fetch_overture.py`: OpenStreetMap roads, water,
  land use and buildings plus ESA WorldCover land cover from Overture Maps GeoParquet.
  - Range reads of the row groups that intersect the region only: 114 MB downloaded produces a
    1.49 MB pack for 26 × 25 km.
  - Sizes and licences are in MAP_DATA_RESEARCH §8.
- ✅ Terrain classes on the 40 m grid: roads speed units up (vehicles ×1.8 on major roads); forest,
  towns, scrub, rivers and wetland slow them; water is impassable except over bridges. There are
  separate foot and vehicle tables.
- ✅ Terrain-weighted shared flow fields, so units take roads when it is quicker. Group moves
  share one field, slots snap out of water, unreachable goals end cleanly, and bases and resource
  fields are placed on dry, connected land.
- ✅ Simple (schematic) map, hybrid and satellite views. They switch instantly (`M` or the top bar),
  and the minimap follows. `T` toggles a terrain overlay, and a cursor readout shows each class's
  speed effect.
- ✅ Procedural fictional roads and terrain for regions with no vector pack (seeded and
  point-symmetric for fairness).
- ✅ Save format 2 stores the terrain grid; format 1 saves still load as open ground.
- ✅ Tests:
  - 10 new unit tests: road and forest speed, routing around water via a bridge, preferring a road
    detour, placement on water, base and field placement, terrain save/load determinism, the
    rasteriser, procedural connectivity over 5 seeds, and a 4-minute AI match on the real OSM
    sample.
  - 6 new e2e checks.

## Known limitations
- High-resolution imagery ships for one 26 × 25 km sample area. Everywhere else uses the 3.7 km/px
  world base, which the New Game screen states plainly.
- Terrain resolution is the 40 m gameplay cell. Narrow features merge or vanish, small streams
  are ignored for movement, and thin river polygons can be porous.
- Only the sample region ships with OpenStreetMap data. Other regions use procedural terrain
  unless a pack is built with `fetch_overture.py`.
- Terrain affects movement only: there is no cover, line-of-sight or combat modifier yet.
- Geographic labels come from Natural Earth 1:110m, so there are few labels at battlefield zoom.
- No fog of war. The AI has no scouting and knows where your buildings are.
- Large imports are read fully by the browser's file picker before storing. There is no
  progress bar.
- Regions crossing the antimeridian or beyond ±80° latitude are rejected.

## Next
- ⬜ Terrain combat effects: cover in forest and towns, and roads as supply lines
- ⬜ Import vector packs (GeoJSON) in the Map Library, like `.pmtiles`
- ⬜ Hierarchical / sector flow fields if 12 km maps need sub-5 ms path updates
- ⬜ Fog of war and line of sight
- ⬜ OSM place names for regional labels (requires glyph PBFs or continued canvas labels)
- ⬜ Move the simulation to a Web Worker if sim time exceeds ~8 ms per tick
- ⬜ deck.gl rendering path for more than ~3 000 entities, or for pitch/3D
- ⬜ Blue Marble 500 m world base (~1 GB) as an optional download
- ⬜ Command-log replays
