import type { GameSession, HudSnapshot } from '../../engine/GameSession';
import { BUILDING_DEFS, BUILD_MENU, MAX_QUEUE, UNIT_DEFS, canAfford } from '../../game/defs';
import type { UnitType } from '../../game/types';
import { Cost } from './Cost';

export function CommandPanel({ sess, h }: { sess: GameSession; h: HudSnapshot }) {
  const sel = h.selection;
  const res = h.resources;
  const builtTypes = new Set([...sess.world.s.buildings.values()].filter((b) => b.faction === 0 && b.built).map((b) => b.type));
  let body: React.ReactNode = <p className="muted">Select units or a structure to see available commands.</p>;

  if (sel.kind === 'units' && sel.own) {
    const types = Object.keys(sel.types) as UnitType[];
    const crews = !!sel.types.crew;
    const armed = types.some((t) => UNIT_DEFS[t].weapon);
    const gatherers = types.some((t) => UNIT_DEFS[t].gather);
    body = (
      <>
        <div className="cmd-row">
          <button onClick={() => sess.stopSelected()} title="Stop (H)">■ Stop</button>
          {armed && <button className={h.mode.type === 'attackMove' ? 'active' : ''} onClick={() => sess.beginAttackMove()} title="Attack-move (F)">⚔ Attack-move</button>}
          {gatherers && <button onClick={() => sess.gatherNearest()} title="Gather from the nearest resource field">⛏ Gather</button>}
          {crews && <button onClick={() => sess.repairNearest()} title="Build or repair the nearest unfinished/damaged structure">🔧 Repair</button>}
        </div>
        {crews && (
          <>
            <div className="sub-title">Construction</div>
            <div className="cmd-grid">
              {BUILD_MENU.map((t) => {
                const d = BUILDING_DEFS[t];
                const locked = d.requires && !builtTypes.has(d.requires);
                const afford = canAfford(res, d.cost);
                const active = h.mode.type === 'place' && h.mode.building === t;
                return (
                  <button key={t} className={`cmd ${active ? 'active' : ''} ${!afford || locked ? 'dim' : ''}`} data-testid={`build-${t}`}
                    title={`${d.name} — ${d.description}${locked ? ` (requires ${BUILDING_DEFS[d.requires!].name})` : ''} · ${d.buildTime}s`}
                    onClick={() => sess.beginPlacement(t)}>
                    <span className="cmd-name">{d.name}</span>
                    <Cost cost={d.cost} have={res} />
                    {locked && <span className="lock">🔒 {BUILDING_DEFS[d.requires!].short}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </>
    );
  } else if (sel.kind === 'building' && sel.building.faction === 0) {
    const b = sel.building;
    if (!b.built) {
      body = <div className="cmd-row"><button className="danger" onClick={() => sess.deleteSelected()}>✕ Cancel construction (75% refund)</button></div>;
    } else {
      body = (
        <>
          {b.produces.length > 0 ? (
            <>
              <div className="sub-title">Production {b.queue.length}/{MAX_QUEUE}</div>
              <div className="cmd-grid">
                {b.produces.map((t) => {
                  const d = UNIT_DEFS[t];
                  const n = b.queue.filter((q) => q.type === t).length;
                  return (
                    <button key={t} className={`cmd ${canAfford(res, d.cost) ? '' : 'dim'}`} data-testid={`train-${t}`}
                      title={`${d.name} — ${d.description} · ${d.buildTime}s · pop ${d.pop}`} onClick={() => sess.queueUnit(b.id, t)}>
                      <span className="cmd-name">{d.name}{n > 0 && <span className="badge">{n}</span>}</span>
                      <Cost cost={d.cost} have={res} />
                      <span className="muted small">{d.buildTime}s · pop {d.pop}</span>
                    </button>
                  );
                })}
              </div>
              <div className="cmd-row">
                <button className={h.mode.type === 'rally' ? 'active' : ''} onClick={() => sess.beginRally()} title="Or right-click on the map">⚑ Set rally point</button>
              </div>
            </>
          ) : <p className="muted">{BUILDING_DEFS[b.type].description}</p>}
        </>
      );
    }
  } else if (sel.kind !== 'none') {
    body = <p className="muted">Hostile — right-click it with your forces selected to attack.</p>;
  }
  return (
    <div className="panel command-panel">
      <div className="panel-title"><span>Commands</span></div>
      {body}
    </div>
  );
}
