import { chain, clocks, holders, indexed, issues, verdicts } from '../inspection/network.js';
import { agenda } from '../inspection/agenda.js';
import { quarter } from '../inspection/quarter.js';
import { breakdown, overview, restrictions } from '../inspection/status.js';
import { supportsForActor, supportView } from '../inspection/support.js';
import { count, member, need } from './rules.js';

function roundsOf(work) {
  const numbers = [...new Set(work.attempts.map(row => row.round ?? 1))].sort((a,b) => a-b);
  return numbers.map(round => {
    const attempt = work.attempts.filter(row => (row.round ?? 1) === round).at(-1);
    const outcome = attempt.inspect
      ? attempt.inspect.pass ? 'confirmed' : 'rework'
      : work.phase === 'test' && round === (work.round ?? 1) ? 'awaiting' : 'rework';
    return { round, actor:attempt.actor,
      role:attempt.role === 'supporter' ? '支援岗' : '原负责组',
      support:attempt.support ?? null, outcome,
      day:attempt.day, reading:attempt.reading,
      reviewed:attempt.inspect ? attempt.inspect.actor : null,
      note:outcome === 'confirmed' ? '已确认' : outcome === 'awaiting' ? '待镇岗复验' : '需返修' };
  });
}

function caseCard(work, day) {
  return { ...work, name: indexed[work.reach].name, village: indexed[work.reach].village,
    issueLabel: issues[work.issue].label, checklist: issues[work.issue].needs, status: verdicts[work.phase],
    round: work.round ?? 1,
    late: work.phase !== 'closed' && work.deadline !== null && day > work.deadline };
}

function supportSummary(state, work, actor) {
  return Object.values(state.supports ?? {}).filter(row => row.case === work.id
    && (!actor || row.supporter === actor || row.hostActor === actor))
    .map(row => supportView(state,row,state.day,actor));
}

export function patrol(state, actor, day = state.day) {
  const { village, name } = member(holders, actor, '巡查人');
  need(village, 'scope', '请选择村级巡查人', 403);
  count(day, '查看日期', state.day, 730);
  const rows = overview(state, village, 'daily', day);
  const needsWork = Object.values(state.cases).filter(work =>
    indexed[work.reach].village === village || supportSummary(state,work,actor).some(row => row.live));
  return {
    revision: state.revision, day, village, name, actor, level: clocks.daily.name,
    rows: rows.map(row => ({ reach: row.id, name: row.name, kind: row.kind, state: row.state,
      current: row.current && { day: row.current.day, finding: row.current.finding, reading: row.current.reading },
      blockers: row.blockers.map(b => indexed[b.reach].name) })),
    totals: breakdown(rows), agenda:agenda(state,actor,day),
    supports: supportsForActor(state,actor).map(row => supportView(state,row,day,actor)),
    work: needsWork.map(work => {
      const links = supportSummary(state,work,actor);
      const delegated = links.some(row => row.live);
      return { id: work.id, phase: work.phase, label: verdicts[work.phase],
        name: indexed[work.reach].name,
        scope: (work.caretaker === actor && !delegated)
          || links.some(row => row.canRepair), own:indexed[work.reach].village === village,
        checklist: issues[work.issue].needs,
        supports:links };
    }),
  };
}

export function town(state, day = state.day) {
  count(day, '查看日期', state.day, 730);
  const coverage = overview(state, null, 'monthly', day);
  const cases = Object.values(state.cases).map(work => ({
    ...caseCard(work, day),
    lastRole:work.attempts.at(-1)?.role ?? null,
    supports:Object.values(state.supports ?? {}).filter(row => row.case === work.id)
      .map(row => supportView(state,row,day)),
  }));
  return {
    revision: state.revision, day, coverage, totals: breakdown(coverage), cases,
    roster: Object.entries(holders).filter(([,user]) => user.village)
      .map(([id, user]) => ({ id, ...user })),
  };
}

export function caseDetails(state, id) {
  const item = caseCard(member(state.cases, id, '案卷'), state.day);
  const live = restrictions(state, item.reach).filter(b => b.id !== id);
  const affected = overview(state, null, 'daily', state.day).filter(row =>
    row.id === item.reach || (issues[item.issue].interrupts && chain(row.id).includes(item.reach)));
  return { revision: state.revision, day: state.day, item, live, affected,
    events: state.events.filter(e => e.case === id),
    rounds: roundsOf(item),
    supports: Object.values(state.supports ?? {}).filter(row => row.case === id)
      .map(row => supportView(state,row,state.day)) };
}

export function manifest(state, id, detailed = false) {
  const book = member(state.samples, id, '抽查册');
  if (!detailed) return { ...book, review:quarter(state,book) };
  const details = book.sample.map(spot => {
    const observation = spot.observed && state.events.find(event => event.seq === spot.observed);
    const blocked = spot.basis.map(id => state.events.find(event => event.case === id && event.action === 'observe'));
    return { ...spot, observation, blocked };
  });
  return { ...book, details, review:quarter(state,book) };
}

export function catalogs(state) {
  return Object.values(state.samples).reverse().map(({ id, day, depth, revision, checksum, sample, population }) =>
    ({ id, day, depth, revision, checksum, count: sample.length, population: population.length }));
}

export function events(state, options) {
  const version = count(options.version ?? state.revision, '证据版本', 0, state.revision);
  const cursor = count(options.after ?? 0, '起始记录', 0, version);
  const take = count(options.take ?? 16, '每页条数', 1, 60);
  const id = options.reach ? member(indexed, options.reach, '设施').id : null;
  const records = state.events.filter(row => row.seq > cursor && row.seq <= version && (!id || row.reach === id));
  const page = records.slice(0, take);
  return { version, reach: id, page, next: records.length > take ? page.at(-1).seq : null };
}

function cell(value) {
  const text = String(value ?? '');
  const safe = typeof value === 'string' && /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"','""') + '"';
}

export function download(state, id) {
  const book = manifest(state, id, true);
  const rows = [
    ['册号',book.id,'冻结版本',book.revision,'母体',book.population.join(' '),'摘要',book.checksum],
    ['设施','村','抽查原因','月排状态','原观察版本','受限案卷','现场依据'],
    ...book.details.map(spot => [spot.name,spot.village,spot.reason,spot.coverage,spot.observed,
      spot.basis.join(' '),spot.observation?.evidence ?? '']),
  ];
  return '\ufeff' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function fieldHistory(state,options) {
  const actor = options.actor;
  const { village } = member(holders,actor,'巡查岗');
  const reach = member(indexed,options.reach,'设施');
  need(village === reach.village,'scope','仅能读取本岗设施原据',403);
  const version = count(options.version ?? state.revision,'证据版本',0,state.revision);
  const page = state.events.filter(row => row.seq <= version && row.actor === actor
    && row.reach === reach.id && row.action === 'observe').slice(-8).reverse();
  return { version,reach:reach.id,page };
}
