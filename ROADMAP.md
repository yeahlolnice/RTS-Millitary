# World Command — Roadmap

Status key: ✅ done · 🟡 partial · ⬜ not started

## Milestone 1 — Offline map proof of concept ✅
- ✅ Vite + React + TypeScript project
- ✅ Dataset research → `MAP_DATA_RESEARCH.md`
- ✅ Small legal sample datasets: Natural Earth II 1:50m (world) and a Sentinel-2 crop (Mackenzie Basin, NZ)
- ✅ Reproducible pipeline: `tools/map-pipeline/` (fetch → reproject → WebP → PMTiles → manifest)
- ✅ Offline world map rendered with MapLibre + PMTiles. Zoom and pan.
- ✅ Network guard. Playwright test with **every non-localhost request aborted**.

## Milestone 2 — RTS controls ✅
- ✅ Unit spawning (scenario + debug spawner 10/100/500)
- ✅ Click, box, shift-add/remove selection. Esc to deselect. Ctrl+N / N control groups (double-tap N to centre the camera).
- ✅ Right-click move with formation slots and destination markers
- ✅ Camera: WASD/arrows, wheel zoom, middle-drag or Space+drag pan, minimap click, bounds clamp, zoom limits
- ✅ Rendering performance check (debug spawner, FPS / sim-ms in the debug panel)

## Milestone 3 — Economy and construction ✅
- ✅ HQ, Barracks, Vehicle Factory, Supply Depot, Power Generator, Resource Processing Facility
- ✅ Placement preview and validation (grid, overlap, bounds, resource fields), construction timers, crews must be on site
- ✅ Credits / Materials / Fuel / Personnel, passive income, rates, "cannot afford" notices
- ✅ Production queues, progress, cancel with refund, rally points, population cap
- ✅ Crews gather from resource fields. Logistics vehicles ferry stockpiles from processing facilities. Crews repair.

## Milestone 4 — Playable match ✅
- ✅ AI opponent: economy, build order, expansion, army production, attack waves, base defence
- ✅ Abstract combat (DPS, range, armour classes, auto-acquire, attack orders)
- ✅ Victory and defeat (all of a faction's buildings destroyed)
- ✅ Pause / 1× / 2× / 4×
- ✅ Save and load (IndexedDB), with quick-save

## Milestone 5 — Map library 🟡
- ✅ Region selection on a world map (draw a rectangle or place a preset size), dimensions, imagery availability
- ✅ Manifest-driven pack selection. The active pack is shown in debug.
- ✅ Import a local `.pmtiles` file (stored in IndexedDB as a Blob and read lazily). Delete imported packs.
- ✅ Documentation for preparing new packs (`MAP_DATA_RESEARCH.md`, `tools/map-pipeline/README.md`)
- ⬜ In-app progress bar for very large imports; storage quota display

## Later
- ⬜ Terrain classes from ESA WorldCover / OSM land use → movement costs and impassable water
- ⬜ Fog of war, line of sight
- ⬜ Move the simulation to a Web Worker when sim time exceeds ~8 ms per tick
- ⬜ deck.gl rendering path for more than 3 000 entities
- ⬜ Blue Marble 500 m global base (≈1 GB) as an optional download
- ⬜ Replays from the command log

## Verification log
See README.md → "Verification" for the commands and results of the last full test run.
