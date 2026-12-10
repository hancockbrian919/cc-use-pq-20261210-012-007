import { action, choose, counts, entry, field, formAction, grid, jump, node, notice, panel, quantity } from './widgets.js';
import { coverageTable, reportForm } from './observation.js';
import { repairFilter } from './repair-filter.js';
import { load, write } from './client.js';

const supportLabels = { active:'支援有效', ended:'已结束', settled:'本趟已收口',
  delivered:'本组已先交付', awaiting:'待镇岗复验', closed:'已恢复' };

function supportForm(model, record, commit) {
  const reach = record.village;
  const hosts = model.roster.filter(row => row.village === reach);
  const helpers = model.roster.filter(row => row.village !== reach);
  const go = action('安排限时支援','submit');
  const form = node('form', {},
    field('原负责组',choose('host',hosts.map(({ id,name }) => [id,name]))),
    field('支援岗',choose('person',helpers.map(({ id,name }) => [id,name]))),
    field('支援起始日',quantity('from',model.day,model.day,730)),
    field('支援截止日',quantity('until',model.day+1,model.day,model.day+30)),
    field('借调依据',entry('evidence','',{ maxlength:120 })),
    field('办理说明',entry('note','',{ maxlength:120 })),go);
  formAction(form,go,data => commit({ ...data, id:record.id, action:'support', actor:'T1',
    day:model.day, revision:model.revision, from:Number(data.from), until:Number(data.until) }));
  return form;
}

function endForm(model, record, link, commit) {
  const go = action('结束本次支援','submit');
  const form = node('form', {},
    field('结束依据',entry('evidence','',{ maxlength:120 })),
    field('结束说明',entry('note','',{ maxlength:120 })),go);
  formAction(form,go,data => commit({ ...data, id:link.id, action:'support-end', actor:'T1',
    day:model.day, revision:model.revision }));
  return form;
}

function supportList(model, record, commit) {
  if (!record.supports.length) return null;
  const rows = record.supports.map(link => [link.id,jump(link.case,'/case?id='+link.case),
    link.hostName,link.supporterName,
    '第 ' + link.from + ' 至 ' + link.until + ' 日',link.scopeLabel,link.reservedLabel,
    supportLabels[link.state]]);
  const open = record.supports.find(link => link.live && link.state === 'active');
  return node('div',{},grid('限时支援',['支援单','案卷','原负责组','支援岗','期限','范围','保留事项','状态'],rows),
    open ? endForm(model,record,open,commit) : null);
}

function dispatchForm(model, record, commit) {
  const go = action('安排维修','submit');
  const choices = model.roster.filter(row => row.village === record.village);
  const form = node('form', {},
    field('维修岗',choose('person',choices.map(({ id,name }) => [id,name]))),
    field('计划完修日',quantity('deadline',model.day+1,model.day,model.day+30)),
    field('派工说明',entry('note','',{ maxlength:120 })),go);
  formAction(form,go,data => commit({ ...data, id:record.id, action:'assign', actor:'T1',
    day:model.day, revision:model.revision, deadline:Number(data.deadline) }));
  return form;
}

function verifyForm(model, record, commit) {
  const go = action('确认复验','submit');
  const helper = record.lastRole === 'supporter';
  const form = node('form', {},
    helper ? node('p',{},'本轮实修由支援岗办理，镇岗独立复验。') : null,
    field('复验结果',choose('pass',[['yes','通水恢复'],['no','退回继续修']],'yes')),
    field('复验水位',quantity('reading',20,0,300)),
    field('复验依据',entry('evidence','',{maxlength:120})),
    field('复验说明',entry('note','',{maxlength:120})),go);
  formAction(form,go,data => commit({ ...data, id:record.id, action:'verify', actor:'T1',
    day:model.day, revision:model.revision, pass:data.pass === 'yes', reading:Number(data.reading) }));
  return form;
}

function coordination(model, commit) {
  const next = model.cases.filter(item => ['new','assigned','test'].includes(item.phase));
  if (!next.length) return panel(node('h2',{},'待镇岗核对'),notice('当前没有待派工或复验案卷。'));
  return panel(node('h2',{},'待镇岗核对'),
    next.map(item => {
      const live = item.supports.find(link => link.live);
      return node('details', {},
        node('summary',{},item.id + ' · ' + item.name + ' · ' + item.status
          + (item.supports.length ? ' · 支援 ' + supportLabels[item.supports.at(-1).state] : '')),
        node('p',{},item.checklist),
        item.phase === 'new' ? dispatchForm(model,item,commit)
          : item.phase === 'test' ? verifyForm(model,item,commit)
          : node('div',{},supportList(model,item,commit),
            live && live.state === 'active' ? null : supportForm(model,item,commit)));
    }));
}

export async function show(main, signal) {
  const feedback = node('div',{ 'aria-live':'polite' });
  async function update(report) {
    const model = await load('town',signal);
    if (signal.aborted) return;
    const region = node('div',{ 'data-town-revision':model.revision }, node('h1',{},'镇级月排与维修'),
      node('p',{class:'quiet'},'现场第 ' + model.day + ' 日'), feedback, counts(model.totals),
      panel(coverageTable(model.coverage)), panel(node('h2',{},'月排登记'),
        reportForm(model,model.coverage,'T1','monthly',commit)), repairFilter(model), coordination(model,commit));
    const refresh = action('刷新镇级工作台');
    refresh.addEventListener('click', () => update().catch(error => feedback.replaceChildren(notice(error.message,true))));
    region.append(node('div',{ class:'actions' },refresh,jump('渠系协作与工作量','/coordination')));
    main.replaceChildren(region);
    if (report) feedback.replaceChildren(notice('办理已确认 · 第 ' + report.revision + ' 版'));
  }
  async function commit(body) {
    try { await update(await write(body)); }
    catch (error) {
      if (!signal.aborted) feedback.replaceChildren(notice(error.message,true));
    }
  }
  await update();
}
