import type { Cost as CostT, Resources } from '../../game/types';
import { RES_ICON } from './TopBar';

export function Cost({ cost, have }: { cost: CostT; have?: Resources }) {
  return (
    <span className="cost">
      {(Object.keys(cost) as (keyof Resources)[]).map((k) => (
        <span key={k} className={`c res-${k} ${have && have[k] < (cost[k] ?? 0) ? 'short' : ''}`}>{RES_ICON[k]}{cost[k]}</span>
      ))}
    </span>
  );
}
