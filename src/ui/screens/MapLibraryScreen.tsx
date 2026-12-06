import { useEffect, useRef, useState } from 'react';
import { formatBytes, type MapPack } from '../../map/manifest';
import { importPackFile, invalidatePacks, loadAllPacks } from '../../map/packs';
import { renderRegionImage } from '../../map/regionImage';
import { renderVectorImage } from '../../map/schematic';
import { loadVectorPack } from '../../map/vectorData';
import { mapErrors } from '../../map/networkGuard';
import { deleteImportedPack } from '../../persistence/db';

function Preview({ pack, all }: { pack: MapPack; all: MapPack[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    const packs = pack.kind === 'world' ? [pack] : [...all.filter((p) => p.kind === 'world'), pack];
    const img = pack.kind === 'vector'
      ? loadVectorPack(pack).then((vd) => renderVectorImage(vd, pack.bounds, 160))
      : renderRegionImage(packs, pack.bounds, 160);
    img.then((c) => {
      if (cancelled || !ref.current) return;
      ref.current.innerHTML = '';
      c.className = 'preview-img';
      ref.current.appendChild(c);
    });
    return () => { cancelled = true; };
  }, [pack, all]);
  return <div className="preview" ref={ref}><span className="muted">rendering…</span></div>;
}

export function MapLibraryScreen({ back }: { back: () => void }) {
  const [packs, setPacks] = useState<MapPack[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'good' | 'bad'; text: string } | null>(null);
  const [quota, setQuota] = useState<string>('');
  const refresh = () => { invalidatePacks(); loadAllPacks().then(setPacks); };
  useEffect(() => {
    loadAllPacks().then(setPacks);
    navigator.storage?.estimate?.().then((e) => setQuota(`${formatBytes(e.usage ?? 0)} used of ${formatBytes(e.quota ?? 0)} browser storage`));
  }, []);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(`Importing ${f.name} (${formatBytes(f.size)})…`); setMsg(null);
    try {
      await navigator.storage?.persist?.();
      const entry = await importPackFile(f);
      setMsg({ kind: 'good', text: `Imported “${entry.name}” — zoom ${entry.minzoom}–${entry.maxzoom}, ${entry.resolutionM} m/px.` });
      refresh();
    } catch (e) {
      setMsg({ kind: 'bad', text: `Import failed: ${(e as Error).message}` });
    } finally { setBusy(null); }
  };

  return (
    <div className="page wide">
      <header className="page-head"><button onClick={back}>← Back</button><h2>Map Library</h2>
        <label className="button primary file-btn">Import .pmtiles…
          <input type="file" accept=".pmtiles" onChange={(e) => onFile(e.target.files?.[0])} hidden />
        </label>
      </header>
      {busy && <div className="card">{busy}</div>}
      {msg && <div className={`card note ${msg.kind}`}>{msg.text}</div>}
      <div className="pack-grid">
        {packs?.map((p) => (
          <div className="card pack" key={p.id}>
            <Preview pack={p} all={packs} />
            <div className="pack-body">
              <div className="pack-title">{p.name} <span className={`tag ${p.kind}`}>{p.kind}</span>{p.imported && <span className="tag imported">imported</span>}</div>
              <dl className="kv">
                <dt>Bounds</dt><dd>{p.bounds.map((v) => v.toFixed(3)).join(', ')}</dd>
                {p.kind === 'vector' ? <>
                  <dt>Contents</dt><dd>Roads, water, land cover and buildings — drawn as the simple map and used for terrain movement</dd>
                  <dt>Size</dt><dd>{formatBytes(p.bytes)}{p.tiles ? ` · ${p.tiles} features` : ''} · GeoJSON</dd>
                </> : <>
                  <dt>Zoom levels</dt><dd>{p.minzoom}–{p.maxzoom} (native ≈ z{p.nativeZoom})</dd>
                  <dt>Resolution</dt><dd>{p.resolutionM >= 1000 ? `${(p.resolutionM / 1000).toFixed(1)} km` : `${p.resolutionM} m`}/px</dd>
                  <dt>Size</dt><dd>{formatBytes(p.bytes)}{p.tiles ? ` · ${p.tiles} tiles` : ''} · {p.format.toUpperCase()}</dd>
                </>}
                <dt>Source</dt><dd>{p.source}</dd>
                <dt>Licence</dt><dd>{p.licence}</dd>
                <dt>Attribution</dt><dd>{p.attribution || '—'}</dd>
                {p.acquired && <><dt>Acquired</dt><dd>{p.acquired}</dd></>}
              </dl>
              {p.imported && <button className="danger" onClick={async () => { await deleteImportedPack(p.id); refresh(); }}>Remove</button>}
            </div>
          </div>
        ))}
      </div>
      <div className="card">
        <h3>Adding new map packs</h3>
        <ol className="howto">
          <li>Download a georeferenced raster you are allowed to use offline (e.g. a Sentinel-2 L2A <code>TCI.tif</code>, Landsat, or your own GeoTIFF). See <code>MAP_DATA_RESEARCH.md</code> for licences.</li>
          <li>Convert it: <code>python tools/map-pipeline/build_pmtiles.py input.tif mypack.pmtiles --minzoom 8 --maxzoom 14 --id mypack --name "My region" --licence "…" --attribution "…"</code></li>
          <li>Roads &amp; terrain for the simple map: <code>python tools/map-pipeline/fetch_overture.py --id myroads --name "My region roads" --bbox W S E N --manifest public/maps/manifest.json</code> (OpenStreetMap data via Overture Maps; only the region's data is downloaded).</li>
          <li>Either import the <code>.pmtiles</code> here (stored in this browser's IndexedDB), or copy it to <code>public/maps/</code> with <code>--manifest public/maps/manifest.json</code> so every player of this build gets it.</li>
        </ol>
        <p className="muted">{quota}</p>
      </div>
      {mapErrors.length > 0 && (
        <div className="card note bad"><b>Map asset errors</b><ul>{mapErrors.slice(-8).map((e, i) => <li key={i}>{e.message}</li>)}</ul></div>
      )}
    </div>
  );
}
