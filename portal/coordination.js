import { action, choose, field, grid, jump, node, notice, panel, coverageLabels } from './widgets.js';
import { load } from './client.js';

function villageSummary(data) {
  return grid('各村本期工作量',['村','设施','月排待查','供水受限','在办维修','超期','可复验'],
    data.villages.map(row => [row.village,row.facilities,row.missingMonthly,row.constrained,
      row.unresolved,row.overdue,row.readyForReview]));
}
function ownership(data) {
  if (!data.maintainers.length) return notice('当前没有已分配的维修。');
  return grid('维修岗任务',['岗位编号','维修中','待复验','超期'],
    data.maintainers.map(row => [row.actor,row.inRepair,row.waiting,row.past]));
}
function reachTable(data,village) {
  return grid('渠系状态',['村','设施','日巡','月排','当前受限案卷'],
    data.reaches.filter(row => !village || row.village === village).map(row => [
      row.village,row.name,coverageLabels[row.daily],coverageLabels[row.monthly],
      row.blockers.length ? row.blockers.map(work => jump(work.id,'/case?id='+work.id)) : '无',
    ]));
}

function supportPanel(data) {
  if (!data.support.length) return null;
  const labels = { active:'支援有效', ended:'已结束', settled:'本趟已收口',
    delivered:'本组已先交付', awaiting:'待镇岗复验', closed:'已恢复' };
  return panel(node('h2',{},'限时支援'),grid('借调与归属',['支援单','案卷','原负责组','支援岗','期限','状态','说明'],
    data.support.map(row => [row.id,jump(row.case,'/case?id='+row.case),row.host,row.supporter,
      '第 ' + row.from + ' 至 ' + row.until + ' 日',labels[row.state],row.reason])));
}

export async function show(main,signal) {
  const data = await load('coordination',signal);
  if (signal.aborted) return;
  const village = choose('village',[['','全部村'],...data.villages.map(row => [row.village,row.village])]);
  const chart = node('canvas',{ width:900,height:300,role:'img','aria-label':'渠系关系与受限路径图' });
  const trigger = action('打开渠系图');
  const visual = node('div');
  const listing = node('div',{},reachTable(data,''));
  const notes = node('p',{},'着色表示在办故障及其下游受限范围。');
  let painter;
  function selectVillage() {
    listing.replaceChildren(reachTable(data,village.value));
    if (painter) painter(chart,data.reaches,village.value);
  }
  village.addEventListener('change',selectVillage);
  trigger.addEventListener('click',async () => {
    trigger.disabled = true;
    try {
      const chunk = await import('./network.js');
      if (signal.aborted) return;
      painter = chunk.network;
      selectVillage();
      visual.replaceChildren(notes,chart);
      trigger.hidden = true;
    } catch (error) {
      if (!signal.aborted) visual.replaceChildren(notice(error.message,true));
    } finally { trigger.disabled = false; }
  });
  main.replaceChildren(node('h1',{},'镇级管护协作'),node('p',{},'第 ' + data.day + ' 日 · 台账 ' + data.revision + ' 版'),
    panel(villageSummary(data)),panel(ownership(data)),supportPanel(data),
    panel(field('查看村',village),listing,trigger,visual),jump('返回月排和派工','/town'));
}
