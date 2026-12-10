import { holders, indexed } from './network.js';

export const supportStates = {
  active:'支援有效', ended:'已结束', settled:'本趟已收口', delivered:'本组已先交付',
  awaiting:'待镇岗复验', closed:'已恢复',
};

export const scopeLabels = { repair:'仅疏通实修', measure:'后续测水' };

function roundOf(work) {
  return work.round ?? 1;
}

export function supportStatus(state, agreement, day = state.day) {
  const work = state.cases[agreement.case];
  if (agreement.ended) return { state:'ended', reason:'镇岗已结束支援', canRepair:false };
  if (!work) return { state:'ended', reason:'案卷已不存在', canRepair:false };
  if (roundOf(work) !== agreement.round) {
    return { state:'settled', reason:'本趟任务已另行办理，需重新安排支援', canRepair:false };
  }
  if (work.phase === 'closed') return { state:'closed', reason:'已复验恢复', canRepair:false };
  if (day > agreement.until) return { state:'ended', reason:'支援期已到', canRepair:false };
  const hostFirst = work.attempts.some(row => row.round === agreement.round
    && row.actor === work.caretaker);
  if (hostFirst) return { state:'delivered', reason:'原负责组已先交付本趟实修', canRepair:false };
  if (work.phase === 'test') return { state:'awaiting', reason:'已交付，待镇岗独立复验', canRepair:false };
  if (work.phase === 'assigned') return { state:'active', reason:'支援期内可办理疏通实修', canRepair:true };
  return { state:'settled', reason:'本趟暂不可办理', canRepair:false };
}

export function supportLive(state, agreement) {
  const work = state.cases[agreement.case];
  return Boolean(work) && !agreement.ended && roundOf(work) === agreement.round;
}

export function supportsForActor(state, actor) {
  return Object.values(state.supports ?? {}).filter(row =>
    row.hostActor === actor || row.supporter === actor)
    .sort((a,b) => a.from-b.from || a.id.localeCompare(b.id));
}

function holdersOf(state, agreement, status) {
  const work = state.cases[agreement.case];
  if (!work || work.phase === 'closed') return [];
  const host = holders[agreement.hostActor] ?? { name:agreement.hostActor };
  const supporter = holders[agreement.supporter] ?? { name:agreement.supporter };
  const pending = [];
  if (status.canRepair) pending.push({
    actor:agreement.supporter, name:supporter.name, role:'支援岗', task:'疏通实修',
  });
  pending.push({
    actor:agreement.hostActor, name:host.name, role:'原负责组',
    task:work.phase === 'assigned' && !status.canRepair ? '实修与后续测水' : '后续测水',
  });
  if (work.phase === 'test') pending.push({
    actor:'T1', name:holders.T1?.name ?? '镇管护岗', role:'镇岗', task:'独立复验',
  });
  return pending;
}

export function supportView(state, agreement, day = state.day, viewer = null) {
  const work = state.cases[agreement.case];
  const reach = indexed[agreement.reach];
  const host = holders[agreement.hostActor] ?? { name:agreement.host };
  const supporter = holders[agreement.supporter] ?? { name:agreement.supporter };
  const status = supportStatus(state, agreement, day);
  const currentRound = work ? work.round ?? 1 : null;
  return {
    id:agreement.id, case:agreement.case, reach:agreement.reach, name:reach?.name ?? agreement.reach,
    host:agreement.host, hostActor:agreement.hostActor, hostName:host.name,
    supporter:agreement.supporter, supporterName:supporter.name,
    from:agreement.from, until:agreement.until, remaining:Math.max(0,agreement.until-day),
    scope:'repair', scopeLabel:scopeLabels.repair, reserved:'measure', reservedLabel:scopeLabels.measure,
    state:status.state, reason:status.reason,
    canRepair:status.canRepair && viewer === agreement.supporter,
    ended:agreement.ended ?? null,
    round:agreement.round, currentRound,
    live:currentRound === agreement.round && !agreement.ended,
    holders:currentRound === agreement.round && !agreement.ended
      ? holdersOf(state, agreement, status) : [],
  };
}
