import { grid, jump, node, notice, panel } from './widgets.js';
import { load, encode } from './client.js';

const supportLabels = { active:'支援有效', ended:'已结束', settled:'本趟已收口',
  delivered:'本组已先交付', awaiting:'待镇岗复验', closed:'已恢复' };

function attempts(work) {
  if (!work.attempts.length) return notice('尚未有实修记录。');
  return grid('实际修复和复验', ['轮次','实修日','维修岗','办理方式','实修依据','实修读数','复验结果','复验岗','复验依据'],
    work.attempts.map(row => [row.round ?? 1,row.day,row.actor,row.role === 'supporter' ? '限时支援' : '原负责组',
      row.evidence,row.reading,
      row.inspect ? (row.inspect.pass ? '通过' : '退回') + ' · ' + row.inspect.reading + ' 厘米' : '待核',
      row.inspect?.actor,row.inspect?.evidence]));
}

function rounds(rows) {
  if (!rows.length) return null;
  return grid('按趟分开的结果', ['轮次','实修日','实际办理岗','岗位角色','结果','复验岗'],
    rows.map(row => [row.round,row.day,row.actor,row.role,
      row.outcome === 'confirmed' ? '已确认' : row.outcome === 'awaiting' ? '待复验' : '需返修',
      row.reviewed ?? '—']));
}

function supports(rows) {
  if (!rows.length) return null;
  const table = grid('限时支援记录', ['支援单','轮次','原负责组','支援岗','期限','范围','保留事项','状态'],
    rows.map(row => [row.id,row.round,row.hostName,row.supporterName,
      '第 ' + row.from + ' 至 ' + row.until + ' 日',row.scopeLabel,row.reservedLabel,
      supportLabels[row.state] + ' · ' + row.reason]));
  const current = rows.filter(row => row.live);
  if (!current.length) return table;
  return node('div',{},table,grid('未办事项归属',['岗位','角色','待办'],
    current[0].holders.map(item => [item.name,item.role,item.task])));
}

export async function show(main, signal) {
  const id = new URLSearchParams(location.search).get('id') ?? '';
  const data = await load('case?' + encode({ id }),signal);
  if (signal.aborted) return;
  const { item } = data;
  const affected = grid('关联设施与当前受限', ['设施','村','当前受限案卷'],
    data.affected.map(row => [row.name,row.village,row.blockers.map(block => block.id).join('、') || '无']));
  const log = grid('案卷原据', ['版本','日期','岗位','动作','说明'],
    data.events.map(event => [event.seq,event.day,event.actor,event.label,event.note]));
  main.replaceChildren(node('h1',{},item.id + ' · ' + item.name),
    panel(node('p',{},item.village + ' · ' + item.issueLabel + ' · ' + item.status),
      node('p',{},'首报第 ' + item.opened + ' 日 · ' + item.firstEvidence),
      item.deadline !== null ? node('p',{},'计划完修第 ' + item.deadline + ' 日') : null,
      data.live.length ? notice('另有上游故障仍在办：' + data.live.map(row => row.id).join('、'),true) : null),
    panel(affected),supports(data.supports),panel(rounds(data.rounds)),panel(attempts(item)),panel(log),
    jump('返回镇级工作台','/town'));
}
