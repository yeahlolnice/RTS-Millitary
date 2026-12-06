// Offline end-to-end smoke test (Playwright + Chromium).
//
// Every request that is not to localhost is ABORTED, which simulates a disconnected machine.
// The test then plays through the acceptance criteria: menu → new game → map renders from
// local PMTiles → select/box-select/move → control groups → build → produce → debug spawner →
// pause/speed → save → load. Screenshots go to test-results/.
//
// Usage:  npm run serve   (or npm run dev)   then   BASE_URL=http://localhost:4173 npm run test:e2e
// Needs the `playwright` package (npm i -D playwright && npx playwright install chromium).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const OUT = 'test-results/';
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const external = [], pageErrors = [], pmtiles = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()); });
page.on('response', (r) => { if (r.url().includes('.pmtiles')) pmtiles.push(r.status()); });
await context.route('**/*', (route) => {
  const u = new URL(route.request().url());
  if (u.protocol.startsWith('http') && !['localhost', '127.0.0.1'].includes(u.hostname)) { external.push(u.href); return route.abort('internetdisconnected'); }
  return route.continue();
});

const wc = (fn, arg) => page.evaluate(fn, arg);
const gameTime = () => wc(() => window.__wc.world.s.time);
const waitGame = async (sec) => { const t0 = await gameTime(); await page.waitForFunction((t) => window.__wc.world.s.time >= t, t0 + sec, { timeout: 120000 }); };

try {
  // ---------------------------------------------------------------- menu + new game
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Map Library' }).waitFor();
  await page.screenshot({ path: OUT + '01-main-menu.png' });
  check('main menu shows New Game / Load Game / Map Library / Settings',
    await page.getByRole('button', { name: 'Load Game' }).isVisible() && await page.getByRole('button', { name: 'Settings' }).isVisible());

  await page.getByRole('button', { name: 'New Game' }).click();
  await page.getByText('High-resolution imagery available').waitFor({ timeout: 15000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: OUT + '02-new-game.png' });
  check('new game screen reports regional imagery for the sample region', true);
  // place a region outside every regional pack → the screen must say imagery is low-res only
  await page.mouse.click(90, 450);
  await page.getByText('No high-resolution imagery for this region').waitFor({ timeout: 5000 });
  check('regions without detailed imagery are clearly flagged', true);
  await page.screenshot({ path: OUT + '02b-new-game-no-imagery.png' });
  await page.getByRole('button', { name: 'Sample region' }).click();
  await page.getByText('High-resolution imagery available').waitFor({ timeout: 5000 });
  await page.getByText('OpenStreetMap roads & terrain:').waitFor({ timeout: 5000 });
  check('new game screen offers OpenStreetMap roads & terrain for the sample region', true);
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /Start Operation/ }).click();
  await page.waitForFunction(() => window.__wc?.map?.loaded() && window.__wc.map.areTilesLoaded(), null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + '03-game-start.png' });
  const terr = await wc(() => ({ info: window.__wc.world.s.terrainInfo, view: window.__wc.view }));
  check('match starts with OpenStreetMap roads & terrain rasterised into the grid', terr.info?.source === 'osm' && terr.info.counts[6] > 100 && terr.info.counts[1] > 50,
    `water ${terr.info?.counts[6]} cells, major road ${terr.info?.counts[1]} cells, view ${terr.view}`);
  const layerVis = (id) => wc((l) => window.__wc.map.getLayoutProperty(l, 'visibility') ?? 'visible', id);
  await page.getByTestId('map-view').getByRole('button', { name: 'Simple map' }).click();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: OUT + '03b-simple-map.png' });
  const simple = { view: await wc(() => window.__wc.view), roads: await layerVis('vec-major'), forest: await layerVis('vec-forest'), imagery: await layerVis('pack-nz-mackenzie-s2') };
  await page.getByTestId('map-view').getByRole('button', { name: 'Satellite' }).click();
  await page.waitForTimeout(500);
  const sat = { roads: await layerVis('vec-major'), imagery: await layerVis('pack-nz-mackenzie-s2') };
  await page.keyboard.press('m'); // satellite → simple map
  const cycled = await wc(() => window.__wc.view);
  check('map style switches between simple map, satellite and hybrid', simple.view === 'schematic' && simple.roads === 'visible' && simple.forest === 'visible' && simple.imagery === 'none'
    && sat.roads === 'none' && sat.imagery === 'visible' && cycled === 'schematic', JSON.stringify({ simple, sat, cycled }));
  await page.keyboard.press('t');
  await page.mouse.move(800, 380);
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUT + '03c-terrain-overlay.png' });
  const readout = await page.getByTestId('terrain-readout').textContent().catch(() => '');
  check('terrain overlay (T) and cursor readout show movement effects', (await wc(() => window.__wc.showTerrain)) && /×|impassable/.test(readout ?? ''), readout ?? '');
  await page.keyboard.press('t');
  await page.getByTestId('map-view').getByRole('button', { name: 'Hybrid' }).click();
  check('PMTiles served with HTTP 206 range responses', pmtiles.length > 0 && pmtiles.every((s) => s === 206 || s === 200), `${pmtiles.length} responses, statuses ${[...new Set(pmtiles)]}`);

  // ---------------------------------------------------------------- selection
  const own = await wc(() => [...window.__wc.world.s.units.values()].filter((u) => u.faction === 0).map((u) => {
    const [x, y] = window.__wc.renderer.toScreen(u.x, u.y); return { id: u.id, type: u.type, x, y };
  }));
  const minX = Math.min(...own.map((u) => u.x)) - 25, maxX = Math.max(...own.map((u) => u.x)) + 25;
  const minY = Math.min(...own.map((u) => u.y)) - 25, maxY = Math.max(...own.map((u) => u.y)) + 25;
  await page.mouse.move(minX, minY); await page.mouse.down();
  await page.mouse.move((minX + maxX) / 2, (minY + maxY) / 2, { steps: 4 });
  await page.mouse.move(maxX, maxY, { steps: 4 }); await page.mouse.up();
  let selCount = await wc(() => window.__wc.selection.size);
  check('box selection selects all four starting units', selCount === 4, `selected ${selCount}`);

  // shift-click removes one
  const inf = own.find((u) => u.type === 'infantry');
  await page.keyboard.down('Shift'); await page.mouse.click(inf.x, inf.y); await page.keyboard.up('Shift');
  selCount = await wc(() => window.__wc.selection.size);
  check('shift-click removes a unit from the selection', selCount === 3, `selected ${selCount}`);
  await page.keyboard.down('Shift'); await page.mouse.click(inf.x, inf.y); await page.keyboard.up('Shift');

  // control group
  await page.keyboard.press('Control+1');
  await page.keyboard.press('Escape');
  const afterEsc = await wc(() => window.__wc.selection.size);
  await page.keyboard.press('Digit1');
  selCount = await wc(() => window.__wc.selection.size);
  check('Escape deselects and Ctrl+1 / 1 recalls the control group', afterEsc === 0 && selCount === 4, `after Esc ${afterEsc}, recalled ${selCount}`);

  // ---------------------------------------------------------------- movement
  const before = await wc(() => [...window.__wc.selection].map((id) => { const u = window.__wc.world.s.units.get(id); return [u.x, u.y]; }));
  const tgt = { x: (minX + maxX) / 2 + 220, y: (minY + maxY) / 2 - 120 };
  await page.mouse.click(tgt.x, tgt.y, { button: 'right' });
  await page.waitForTimeout(150);
  await page.screenshot({ path: OUT + '04-move-order.png' });
  await waitGame(6);
  const after = await wc(() => [...window.__wc.selection].map((id) => { const u = window.__wc.world.s.units.get(id); return [u.x, u.y]; }));
  const moved = after.map((p, i) => Math.hypot(p[0] - before[i][0], p[1] - before[i][1]));
  check('right-click move order moves the selection', moved.every((d) => d > 40), `moved ${moved.map((d) => d.toFixed(0)).join(', ')} m`);
  await page.screenshot({ path: OUT + '05-moved.png' });

  // ---------------------------------------------------------------- construction
  await wc(() => { const s = window.__wc; s.select([...s.world.s.units.values()].filter((u) => u.faction === 0 && u.type === 'crew').map((u) => u.id)); });
  await page.waitForTimeout(200);
  await page.getByTestId('build-barracks').click();
  const site = await wc(() => {
    const s = window.__wc, hq = [...s.world.s.buildings.values()].find((b) => b.faction === 0);
    for (let r = 5; r < 14; r++) for (let a = 0; a < 16; a++) {
      const cx = Math.round(hq.cx + 1 + Math.cos(a / 16 * 6.283) * r - 1), cy = Math.round(hq.cy + 1 + Math.sin(a / 16 * 6.283) * r - 1);
      if (s.world.grid.canPlace('barracks', cx, cy).ok) { const [x, y] = s.renderer.toScreen((cx + 1) * 40, (cy + 1) * 40); if (y < 680 && y > 60 && x > 20 && x < 1580) return { x, y }; }
    }
    return null;
  });
  await page.mouse.move(site.x, site.y, { steps: 3 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: OUT + '06-placement-preview.png' });
  await page.mouse.click(site.x, site.y);
  const barracks = await wc(() => [...window.__wc.world.s.buildings.values()].find((b) => b.faction === 0 && b.type === 'barracks')?.id ?? null);
  check('construction crew places a barracks with a placement preview', barracks !== null);
  await page.getByRole('button', { name: '4×' }).click();
  await page.waitForFunction((id) => window.__wc.world.s.buildings.get(id)?.built, barracks, { timeout: 60000 });
  check('barracks finishes construction (4× speed)', true);

  // ---------------------------------------------------------------- production
  await wc((id) => window.__wc.select([id]), barracks);
  await page.waitForTimeout(200);
  const res0 = await wc(() => ({ ...window.__wc.world.s.factions[0].resources }));
  await page.getByTestId('train-infantry').click();
  await page.getByTestId('train-infantry').click();
  const res1 = await wc(() => ({ ...window.__wc.world.s.factions[0].resources }));
  check('queueing infantry spends resources', res1.credits < res0.credits - 100, `credits ${res0.credits.toFixed(0)} → ${res1.credits.toFixed(0)}`);
  await page.screenshot({ path: OUT + '07-production-queue.png' });
  await page.waitForFunction(() => [...window.__wc.world.s.units.values()].filter((u) => u.faction === 0 && u.type === 'infantry').length >= 4, null, { timeout: 60000 });
  check('barracks produces infantry from its queue', true);

  // ---------------------------------------------------------------- pause / speed
  await page.keyboard.press('p');
  const tp = await gameTime(); await page.waitForTimeout(800); const tp2 = await gameTime();
  check('pause stops the simulation', tp === tp2);
  await page.getByRole('button', { name: '2×' }).click();
  const t2a = await gameTime(); await page.waitForTimeout(1000); const t2b = await gameTime();
  check('2× speed advances ~2 s of game time per second', t2b - t2a > 1.4, `${(t2b - t2a).toFixed(2)} s`);
  await page.getByRole('button', { name: '1×' }).click();

  // ---------------------------------------------------------------- debug + performance
  await page.keyboard.press('Backquote');
  await page.getByTestId('debug-panel').waitFor();
  await page.getByRole('button', { name: 'Spawn 500' }).click();
  await page.waitForTimeout(3000);
  const perf = await wc(() => ({ units: window.__wc.world.s.units.size, simMs: window.__wc.world.perf.simMs, drawMs: window.__wc.renderer.drawMs }));
  await page.screenshot({ path: OUT + '08-debug-500-units.png' });
  const wet = await wc(() => { const w = window.__wc.world; return [...w.s.units.values()].filter((u) => w.grid.water[w.grid.idx(w.grid.cellX(u.x), w.grid.cellY(u.y))]).length; });
  check('no unit is standing in water', wet === 0, `${wet} in water`);
  check('debug spawner adds 500 units', perf.units > 500, `${perf.units} units, sim ${perf.simMs.toFixed(2)} ms/tick, draw ${perf.drawMs.toFixed(2)} ms/frame (software GL)`);

  // ---------------------------------------------------------------- save / load
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await page.getByTestId('save-button').waitFor();
  const counts = await wc(() => ({ u: window.__wc.world.s.units.size, b: window.__wc.world.s.buildings.size, t: window.__wc.world.s.time }));
  await page.getByTestId('save-button').click();
  await page.getByText('Saved.').waitFor();
  await page.getByRole('button', { name: 'Quit to main menu' }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Load Game' }).click();
  await page.getByRole('button', { name: 'Load', exact: true }).first().click();
  await page.waitForFunction(() => window.__wc?.map?.loaded(), null, { timeout: 30000 });
  const loaded = await wc(() => ({ u: window.__wc.world.s.units.size, b: window.__wc.world.s.buildings.size, t: window.__wc.world.s.time }));
  check('saved game reloads from IndexedDB after a page reload', loaded.b === counts.b && Math.abs(loaded.u - counts.u) <= 2 && loaded.t >= counts.t && loaded.t - counts.t < 5, JSON.stringify({ saved: counts, loaded }));
  const lt = await wc(() => ({ src: window.__wc.world.s.terrainInfo?.source, vector: !!window.__wc.vector, wet: window.__wc.world.grid.water.reduce((a, b) => a + b, 0) }));
  check('a loaded game keeps its terrain and redraws the roads', lt.src === 'osm' && lt.vector && lt.wet > 100, JSON.stringify(lt));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + '09-loaded.png' });

  // ---------------------------------------------------------------- map library
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Quit to main menu' }).click();
  await page.getByRole('button', { name: 'Map Library' }).click();
  await page.getByText('Sentinel-2 10 m').first().waitFor();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + '10-map-library.png' });
  check('map library lists the bundled packs, including roads & terrain', (await page.locator('.pack').count()) >= 3 && (await page.locator('.tag.vector').count()) === 1);
  await page.locator('input[type=file]').setInputFiles('public/maps/nz-mackenzie-s2.pmtiles');
  await page.getByText(/Imported “/).waitFor({ timeout: 15000 });
  const importedTags = await page.locator('.tag.imported').count();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: OUT + '11-map-library-imported.png' });
  check('a local .pmtiles file can be imported into IndexedDB', importedTags === 1);
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.tag.imported').length === 0, null, { timeout: 5000 });
  check('an imported pack can be removed', true);
} catch (e) {
  check('test run completed without exceptions', false, e.message);
  await page.screenshot({ path: OUT + 'zz-failure.png' }).catch(() => {});
}

check('no requests left the machine (all non-localhost requests aborted)', external.length === 0, external.slice(0, 5).join(', '));
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
