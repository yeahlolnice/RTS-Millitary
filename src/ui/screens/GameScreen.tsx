import { useEffect, useRef, useState } from 'react';
import { GameSession, type Launch } from '../../engine/GameSession';
import { loadAllPacks } from '../../map/packs';
import { prepareLaunch } from '../../map/terrainPrep';
import { Hud } from '../hud/Hud';

declare global { interface Window { __wc?: GameSession } }

export function GameScreen({ launch, exit, relaunch }: { launch: Launch; exit: () => void; relaunch: (l: Launch) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [sess, setSess] = useState<GameSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let s: GameSession | null = null;
    let cancelled = false;
    loadAllPacks().then(async (packs) => {
      const prepared = await prepareLaunch(launch, packs);
      if (cancelled || !host.current) return;
      try {
        s = new GameSession(host.current, packs, prepared.launch, prepared);
        s.start();
        window.__wc = s; // exposed for automated tests and console debugging
        setSess(s);
      } catch (e) { setError((e as Error).message); }
    }).catch((e) => setError((e as Error).message));
    return () => { cancelled = true; s?.destroy(); if (window.__wc === s) delete window.__wc; };
  }, [launch]);
  return (
    <div className="game-root">
      <div ref={host} className="map-host game-map" />
      {error && <div className="center-msg card error">Failed to start: {error} <button onClick={exit}>Back</button></div>}
      {!sess && !error && <div className="center-msg">Deploying…</div>}
      {sess && <Hud sess={sess} exit={exit} restart={() => relaunch(launch)} />}
    </div>
  );
}
