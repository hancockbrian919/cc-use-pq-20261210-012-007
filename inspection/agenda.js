import { holders, indexed } from './network.js';
import { overview, restrictions } from './status.js';
import { supportLive, supportStatus } from './support.js';
import { member } from '../repair/rules.js';

function weight(spot) {
  return (spot.blockers.length ? 8 : 0) + (spot.high ? 3 : 0) + (spot.state === 'due' ? 2 : 0);
}
export function agenda(state,actor,day) {
  const { village } = member(holders,actor,'巡查岗位');
  const toVisit = overview(state,village,'daily',day).filter(row => row.state === 'due' || row.blockers.length)
    .sort((a,b) => weight(b)-weight(a) || a.id.localeCompare(b.id)).map(row => ({
      id:row.id,name:row.name, cause:row.blockers.length ? '核对供水受限' : '完成今日巡查',
      blockers:row.blockers.map(item => item.id),
    }));
  const toCheck = Object.values(state.cases).filter(row => row.phase !== 'closed'
    && (indexed[row.reach].village === village
      || Object.values(state.supports ?? {}).some(link => link.case === row.id && supportLive(state,link)
        && (link.hostActor === actor || link.supporter === actor)))).map(work => {
    const delegated = Object.values(state.supports ?? {}).filter(row => row.case === work.id
      && supportLive(state,row) && (row.hostActor === actor || row.supporter === actor));
    const current = work.caretaker === actor && work.phase === 'assigned';
    const assist = delegated.map(row => {
      const status = supportStatus(state,row,day);
      return { id:row.id, state:status.state,
        canRepair:status.canRepair && row.supporter === actor };
    });
    const hold = assist.some(row => row.canRepair) ? true
      : delegated.length ? false : current;
    return {
      case:work.id,name:indexed[work.reach].name,phase:work.phase,
      remaining:work.deadline === null ? null : work.deadline-day,
      current:hold,
      obstructed:restrictions(state,work.reach).some(row => row.id !== work.id),
      support:assist.length ? assist[0].id : null, supportState:assist[0]?.state ?? null,
      own:indexed[work.reach].village === village,
    };
  }).sort((a,b) => Number(b.current)-Number(a.current)
    || (a.remaining ?? Infinity)-(b.remaining ?? Infinity) || a.case.localeCompare(b.case));
  return { day,village,actor,toVisit,toCheck };
}
