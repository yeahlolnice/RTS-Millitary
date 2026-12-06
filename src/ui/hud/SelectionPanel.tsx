import type { GameSession, HudSnapshot } from '../../engine/GameSession';
import { BUILDING_DEFS, UNIT_DEFS } from '../../game/defs';
import type { UnitType } from '../../game/types';
import { Cost } from './Cost';

const STATE_LABEL: Record<string, string> = {
  idle: 'Idle', moving: 'Moving', attacking: 'Engaging', building: 'Constructing', repairing: 'Repairing',
  gathering: 'Gathering', returning: 'Returning cargo', hauling: 'Hauling supplies',
};
const ICON: Record<UnitType, string> = { crew: '⚒', infantry: '✕', armour: '⬭', logistics: '⛟' };

function HpBar({ hp, max }: { hp: number; max: number }) {
  const f = Math.max(0, hp / max);
  return <div className="hpbar"><div style={{ width: `${f * 100}%`, background: f > 0.6 ? '#4ade80' : f > 0.3 ? '#facc15' : '#ef4444' }} /></div>;
}

export function SelectionPanel({ sess, h }: { sess: GameSession; h: HudSnapshot }) {
  const sel = h.selection;
  return (
    <div className="panel selection-panel" data-testid="selection-panel">
      {sel.kind === 'none' && (
        <div className="empty-sel">
          <div className="panel-title"><span>No selection</span></div>
          <p className="muted">Left-click or drag to select units. Right-click to give orders. Ctrl+1–9 assigns control groups.</p>
          <p className="muted small">{sess.coverageText()}</p>
        </div>
      )}
      {sel.kind === 'units' && sel.count === 1 && (() => {
        const u = sel.units[0];
        const d = UNIT_DEFS[u.type];
        return (
          <div className="detail">
            <div className="panel-title"><span>{ICON[u.type]} {d.name}</span><span className={u.faction === 0 ? 'friendly' : 'hostile'}>{u.faction === 0 ? 'Friendly' : 'Hostile'}</span></div>
            <HpBar hp={u.hp} max={u.maxHp} />
            <div className="stats">
              <span>HP {Math.ceil(u.hp)}/{u.maxHp}</span>
              <span>Status: <b>{STATE_LABEL[u.state]}</b></span>
              <span>Speed {d.speed} m/s</span>
              <span>Armour: {d.armour}</span>
              {d.weapon && <span>Weapon {d.weapon.dps} dps · {d.weapon.range} m</span>}
              {d.gather && <span>Carries {d.gather.capacity}</span>}
              <span>Cost <Cost cost={d.cost} /></span>
            </div>
            <p className="muted small">{d.description}</p>
          </div>
        );
      })()}
      {sel.kind === 'units' && sel.count > 1 && (
        <div>
          <div className="panel-title">
            <span>{sel.count} units selected</span>
            <span className="muted">{(Object.entries(sel.types) as [UnitType, number][]).map(([t, n]) => `${n} ${UNIT_DEFS[t].short}`).join(' · ')}</span>
          </div>
          <div className="unit-grid">
            {sel.units.map((u) => (
              <button key={u.id} className="unit-card" title={`${UNIT_DEFS[u.type].name} — ${STATE_LABEL[u.state]}`} onClick={(e) => sess.select(e.shiftKey ? [...sess.selection].filter((x) => x !== u.id) : [u.id])}>
                <span className="u-ico">{ICON[u.type]}</span>
                <HpBar hp={u.hp} max={u.maxHp} />
              </button>
            ))}
            {sel.count > sel.units.length && <span className="muted">+{sel.count - sel.units.length}</span>}
          </div>
        </div>
      )}
      {sel.kind === 'building' && (() => {
        const b = sel.building;
        const d = BUILDING_DEFS[b.type];
        return (
          <div className="detail">
            <div className="panel-title"><span>{d.name}</span><span className={b.faction === 0 ? 'friendly' : 'hostile'}>{b.faction === 0 ? 'Friendly' : 'Hostile'}</span></div>
            <HpBar hp={b.hp} max={b.maxHp} />
            <div className="stats">
              <span>HP {Math.ceil(b.hp)}/{b.maxHp}</span>
              <span>Status: <b>{b.built ? (b.queue.length ? (b.popBlocked ? 'Waiting — population cap' : 'Producing') : 'Operational') : `Under construction ${Math.floor(b.progress * 100)}%`}</b></span>
              {d.popCap > 0 && <span>+{d.popCap} population</span>}
              {Object.keys(d.income).length > 0 && <span>Income: {Object.entries(d.income).map(([k, v]) => `${k} +${Math.round((v as number) * 60)}/m`).join(', ')}</span>}
              {b.type === 'processing' && <span>Stockpile {Math.floor(b.stockpile)} / {d.extract!.cap}</span>}
            </div>
            {b.built && b.queue.length > 0 && (
              <div className="queue">
                {b.queue.map((q, i) => (
                  <button key={i} className="q-item" title="Cancel (full refund)" onClick={() => b.faction === 0 && sess.cancelQueue(b.id, i)}>
                    <span className="u-ico">{ICON[q.type]}</span>
                    {i === 0 && <div className="prog"><div style={{ width: `${(q.progress / q.total) * 100}%` }} /></div>}
                    <span className="x">×</span>
                  </button>
                ))}
              </div>
            )}
            <p className="muted small">{d.description}</p>
          </div>
        );
      })()}
    </div>
  );
}
