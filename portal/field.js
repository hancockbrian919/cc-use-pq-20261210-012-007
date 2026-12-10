import { action, counts, entry, field, formAction, jump, node, notice, panel, quantity, grid } from './widgets.js';
import { facilityLog } from './field-check.js';
import { agendaView } from './agenda-view.js';
import { api, write } from './client.js';
import { coverageTable, reportForm } from './observation.js';

const supportLabels = { active:'支援有效', ended:'已结束', settled:'本趟已收口',
  delivered:'本组已先交付', awaiting:'待镇岗复验', closed:'已恢复' };

function supportTable(model) {
  const current = model.supports.filter(row => row.live || row.currentRound === row.round);
  if (!current.length) return '';
  const head = current[0];
  return panel(node('h2',{},'本次限时支援'),node('p',{},'本趟任务只办理 ' + head.scopeLabel
    + '，' + head.reservedLabel + '由原负责组承担。'),
    grid('本次限时支援', ['支援单','设施','案卷','原负责组','支援岗','期限','范围','保留事项','状态'],
      current.map(row => [row.id,row.name,row.case,row.hostName,row.supporterName,
        '第 ' + row.from + ' 至 ' + row.until + ' 日' + (row.state === 'active' ? ' · 余 ' + row.remaining + ' 日' : ''),
        row.scopeLabel,row.reservedLabel,supportLabels[row.state] + ' · ' + row.reason])));
}

function stakeholders(model) {
  const rows = model.supports.filter(row => row.live && (row.holders ?? []).length)
    .flatMap(row => row.holders.map(item => [item.name,item.role,item.task]));
  if (!rows.length) return '';
  return panel(node('h2',{},'未办事项归属'),grid('借调未办事项',['岗位','角色','待办'],rows));
}

function repairs(model, send) {
  if (!model.work.length) return notice('本村没有在办案卷。');
  return model.work.map(row => {
    const detail = node('p', {}, row.id + ' · ' + row.label + ' · ' + row.checklist
      + (row.own ? '' : ' · 外村支援任务'));
    if (row.phase !== 'assigned' || !row.scope) return panel(node('h3', {},row.name),detail);
    const go = action('提交实修','submit');
    const form = node('form', {}, field('实修日',quantity('day',model.day,model.day,730)),
      field('实修读数',quantity('reading',20,0,300)),
      field('实修依据',entry('evidence','',{ maxlength:120 })),
      field('实修说明',entry('note','',{ maxlength:120 })),go);
    formAction(form,go,data => send({ ...data, action:'repair', actor:model.actor, id:row.id,
      revision:model.revision, day:Number(data.day), reading:Number(data.reading) }));
    return panel(node('h3',{},row.name),detail,form);
  });
}

export async function showField(main, actor, signal) {
  const title = node('h1', {},'村级日巡');
  const version = node('p', { class:'quiet' });
  const content = node('div');
  const feedback = node('div',{ 'aria-live':'polite' });
  const refresh = action('读取当前日巡');
  const shell = node('div',{ class:'patrol' }, title,version,feedback,content,
    node('div',{ class:'actions' },refresh,jump('本岗巡查日历','/calendar?actor='+actor),jump('换巡查岗','/')));
  main.replaceChildren(shell);
  let tag;
  let pending;
  let busy = false;

  async function read(force = false) {
    const { result, etag } = await api('field/' + actor,
      { signal, headers: !force && tag ? { 'If-None-Match':tag } : {} });
    if (signal.aborted || !result) return;
    tag = etag;
    title.textContent = result.village + ' · 村级日巡';
    version.textContent = result.name + ' · 现场第 ' + result.day + ' 日';
    shell.dataset.revision = String(result.revision);
    content.replaceChildren(counts(result.totals), agendaView(result.agenda), supportTable(result),
      panel(coverageTable(result.rows)),
      panel(node('h2',{}, '巡查登记'), reportForm(result,result.rows,result.actor,'daily',commit)),
      panel(node('h2',{}, '田间维修'),repairs(result,commit)),facilityLog(result,signal),
      stakeholders(result));
  }

  function failure(error) {
    if (signal.aborted) return;
    const retryable = pending && error instanceof TypeError;
    if (!retryable) pending = undefined;
    const retry = action('重试原登记');
    retry.addEventListener('click', transmit);
    feedback.replaceChildren(notice(retryable ? '连接中断，原登记尚待确认。' : error.message,true),
      ...(retryable ? [retry] : []));
  }

  async function transmit() {
    if (busy || !pending) return;
    busy = true;
    try {
      const receipt = await write(pending.body,pending.id);
      pending = undefined;
      if (signal.aborted) return;
      feedback.replaceChildren(notice('现场登记已确认 · 第 ' + receipt.revision + ' 版'
        + (receipt.case ? ' · ' + receipt.case : '')));
      await read(true);
    } catch (error) { failure(error); }
    finally { busy = false; }
  }

  function commit(body) {
    if (pending || busy) return;
    pending = { id:crypto.randomUUID(),body };
    return transmit();
  }

  refresh.addEventListener('click', async () => {
    if (busy) return;
    refresh.disabled = true;
    try { await read(); }
    catch (error) {
      if (!signal.aborted) feedback.prepend(notice('无法读取当前日巡，请检查连接。',true));
    } finally { refresh.disabled = false; }
  });
  await read();
}
