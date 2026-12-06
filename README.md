# World Command

A browser-based, single-player real-time strategy prototype that uses **locally stored satellite
imagery** as its battlefield. Everything runs on your machine: no map APIs, keys, accounts or
servers beyond a local static file server. All factions, units and conflicts are fictional.

- `ARCHITECTURE.md`: design, folder structure, coordinate systems, risks
- `MAP_DATA_RESEARCH.md`: dataset evaluation, licences, storage estimates, the tile pipeline
- `ROADMAP.md`: milestone status and known limitations

## Quick start

Requires Node.js 20+.

```bash
npm install
npm run dev          # http://localhost:5173  (development, hot reload)
# or a production build:
npm run serve        # builds, then serves dist/ on http://localhost:4173
```

The two sample map packs (`public/maps/*.pmtiles`, 6.6 MB) are committed, so the game works right
after `npm install`. Once installed, it needs **no internet connection**.

> Serve the app with Vite (`dev` / `preview`) or any server that supports HTTP `Range` requests.
> PMTiles depends on them. `python -m http.server` does not support them.

## How to play

1. **New Game** → pick a region on the world map. *Place* drops a 3.2, 4.8 or 6.4 km square where
   you click, and *Draw* lets you drag a custom rectangle. The panel shows the dimensions and whether
   high-resolution imagery exists there. The bundled high-resolution pack covers the **Mackenzie
   Basin, New Zealand** (cyan outline). *Sample region* jumps to Lake Tekapo inside it.
2. Choose **roads & terrain** and a **map style**:
   - **Roads & terrain:**
     - *OpenStreetMap*: real roads, lakes and towns, available where a vector pack exists (green
       dotted outline; the sample region has one).
     - *Procedural*: fictional, seeded and fair. Used for any other region.
     - *Off*: open ground.
   - **Map style:** *Simple map* (a clean schematic of the roads and terrain), *Hybrid* (imagery
     with roads on top) or *Satellite*.
   - **How terrain plays:** roads are fast (vehicles ×1.8 on major roads), forest, towns and
     wetland are slow, and water is impassable except at bridges. Units route along roads when
     it is quicker.
3. Choose a faction colour and match settings, then **Start Operation**.
3. You start with a Headquarters, 2 Construction Crews and 2 Infantry Squads. Destroy every enemy
   structure to win.

| Input | Action |
|---|---|
| Left click / drag | Select · box select (Shift adds or removes) · double-click selects all of a type |
| Right click | Smart order: move, attack, gather (resource field), build or repair (own structure), haul (processing facility), rally point (production building selected) |
| F then click · H | Attack-move · stop |
| Ctrl+1…9 · 1…9 | Assign · recall control group (press twice to centre the camera) |
| WASD / arrows · wheel · middle-drag / Space+drag | Pan · zoom · drag-pan |
| Esc | Cancel mode → deselect → menu |
| P · + / − | Pause · speed (1×, 2×, 4×) |
| G · L · Home | Grid · labels · centre on base |
| M · T | Cycle map style (simple / hybrid / satellite) · terrain movement overlay |
| Ctrl+S · \` | Quick save · developer debug panel |

**Economy:** Credits, Materials, Fuel and Personnel are shown in the top bar, with passive income
per minute next to each. Crews and Logistics Vehicles gather Materials and Fuel from the fictional
resource fields and drop them at an HQ, Supply Depot or Processing Facility. A Processing Facility
also fills a stockpile from a nearby field, and Logistics Vehicles haul that stockpile to the HQ or
a Depot. Supply Depots raise the population cap. The Vehicle Factory requires a Power Generator.

## Tests

```bash
npm test             # Vitest: geo maths, movement, terrain & roads, construction, production, gathering, AI, victory, save/load, performance
npm run typecheck
# offline end-to-end (Playwright + Chromium; every non-localhost request is aborted):
npm run serve &      # or npm run dev
npm i -D playwright && npx playwright install chromium   # once, if Playwright is not installed globally
BASE_URL=http://localhost:4173/ npm run test:e2e        # screenshots → test-results/
```

## Map data

- Rebuild the bundled packs: see `tools/map-pipeline/README.md`.
- Add your own region: build a `.pmtiles` with `tools/map-pipeline/build_pmtiles.py`, then either
  import it in **Map Library** (stored in the browser's IndexedDB) or add it to `public/maps/`
  with `--manifest public/maps/manifest.json`.
- Add real roads and terrain for a region: `tools/map-pipeline/fetch_overture.py --bbox W S E N …`
  downloads only that region's OpenStreetMap data from Overture Maps (about 1–3 MB per
  25 × 25 km). See `MAP_DATA_RESEARCH.md` §8.

Attribution for the bundled data: *Made with Natural Earth* · *Contains modified Copernicus
Sentinel data 2024* · *© OpenStreetMap contributors, Overture Maps Foundation, ESA WorldCover*
(the vector pack is ODbL 1.0).

## Verification

Last full run (Chromium headless with software WebGL; production build via `vite preview`):

- `npm test`: 21/21 passing.
  - The performance test runs 500 attacking and 300 defending units for 200 s of game time at
    ≈0.5 ms per simulation tick (budget: 50 ms).
  - The terrain tests cover road and forest speeds, bridges, road detours, procedural terrain and
    an AI match on the real OSM sample.
- `npm run test:e2e`: 27/27 checks passing, **with every non-localhost request aborted**.
  - Covered: main menu, region selection (with and without high-res imagery), OSM roads & terrain
    in New Game and in the match, switching between the simple map, hybrid and satellite views,
    the terrain overlay and readout, PMTiles 206 range responses, box and shift selection, control
    groups, move orders, building placement and construction, production queue, pause and 2×
    speed, no unit in water, the 500-unit debug spawner, save → page reload → load (terrain
    kept), and import and removal of a map pack.
  - External requests: 0. Page errors: 0.
