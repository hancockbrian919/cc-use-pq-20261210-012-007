import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply,blank } from '../repair/work.js';
import { agenda } from '../inspection/agenda.js';
import { maintenance } from '../inspection/maintenance.js';
import { supportStatus,supportView } from '../inspection/support.js';
import { caseDetails,patrol,town } from '../repair/views.js';

const open = { action:'observe',actor:'A1',level:'daily',reach:'D01',finding:'gate',reading:0,
  evidence:'闸杆卡住',note:'首报' };
function write(state,fields = {}) {
  return apply(state,{ ...open,day:state.day,revision:state.revision,...fields }).state;
}
const broken = () => write(blank());
const assigned = (state = broken()) => write(state,{ action:'assign',actor:'T1',id:'C0001',person:'A1',deadline:2 });
const borrowed = (state = assigned(),fields = {}) => write(state,{ action:'support',actor:'T1',id:'C0001',
  host:'A1',person:'B1',until:3,evidence:'西渠临时人手',...fields });
const helperRepair = (state,fields = {}) => write(state,{ action:'repair',actor:'B1',id:'C0001',
  evidence:'疏通后启闭两次',reading:18,...fields });
const hostRepair = (state,fields = {}) => write(state,{ action:'repair',actor:'A1',id:'C0001',
  evidence:'本组疏通',reading:18,...fields });
const verify = (state,pass = true) => write(state,{ action:'verify',actor:'T1',id:'C0001',pass,
  evidence:pass ? '下游连续出水' : '水面保持不住',reading:pass ? 20 : 4 });

test('支援单写清只办疏通实修，测水仍留原负责组',() => {
  const state = borrowed();
  assert.equal(state.nextSupport,2);
  const [link] = Object.values(state.supports);
  assert.equal(link.id,'L001');
  assert.equal(link.case,'C0001');
  assert.equal(link.round,1);
  assert.equal(link.hostActor,'A1');
  assert.equal(link.supporter,'B1');
  assert.equal(link.from,0);
  assert.equal(link.until,3);
  assert.equal(link.scope,'repair');
  assert.equal(link.reserved,'measure');
  assert.equal(link.reason,'西渠临时人手');
  const view = supportView(state,link,0,'B1');
  assert.equal(view.state,'active');
  assert.equal(view.canRepair,true);
  assert.equal(view.scopeLabel,'仅疏通实修');
  assert.equal(view.reservedLabel,'后续测水');
  assert.deepEqual(view.holders.map(row => [row.actor,row.role,row.task]),[
    ['B1','支援岗','疏通实修'],['A1','原负责组','后续测水']]);
  assert.equal(supportView(state,link,0,'A1').canRepair,false);
  assert.equal(supportView(state,link,0,'A1').holders.length,2);
});

test('支援单只对外村同处开放，不能越过原负责组与期限',() => {
  const state = assigned();
  assert.throws(() => write(state,{ action:'support',actor:'T1',id:'C0001',host:'A1',person:'A1',until:2,
    evidence:'本村' }),{ code:'scope' });
  assert.throws(() => write(state,{ action:'support',actor:'T1',id:'C0001',host:'A1',person:'X1',until:2,
    evidence:'虚构' }),{ code:'missing' });
  assert.throws(() => write(state,{ action:'support',actor:'A1',id:'C0001',host:'A1',person:'B1',until:2,
    evidence:'村岗越权' }),{ code:'scope' });
  assert.throws(() => write(state,{ action:'support',actor:'T1',id:'C0001',host:'A1',person:'B1',until:31,
    evidence:'过长' }),{ code:'number' });
  assert.throws(() => write(state,{ action:'support',actor:'T1',id:'C0001',host:'A1',person:'B1',until:2,
    from:3,evidence:'起始晚于现场日' }),{ code:'number' });
  assert.throws(() => write(state,{ action:'support',actor:'T1',id:'C0001',host:'B1',person:'B1',until:2,
    evidence:'同村' }),{ code:'scope' });
  const fresh = borrowed();
  assert.throws(() => write(fresh,{ action:'support',actor:'T1',id:'C0001',host:'A1',person:'B1',until:2,
    evidence:'重复' }),{ code:'support' });
  const fixed = helperRepair(fresh);
  assert.throws(() => write(fixed,{ action:'support',actor:'T1',id:'C0001',host:'A1',person:'B1',until:2,
    evidence:'复验前追加' }),{ code:'phase' });
});

test('支援有效时只有支援岗可提交实修，原负责组仍等测水',() => {
  const state = borrowed();
  assert.equal(patrol(state,'A1').work[0].scope,false);
  assert.equal(patrol(state,'B1').work[0].scope,true);
  assert.equal(patrol(state,'B1').work[0].own,false);
  assert.throws(() => hostRepair(state),{ code:'support' });
  const fixed = helperRepair(state,{ day:1 });
  assert.equal(fixed.cases.C0001.phase,'test');
  const attempt = fixed.cases.C0001.attempts[0];
  assert.equal(attempt.actor,'B1');
  assert.equal(attempt.role,'supporter');
  assert.equal(attempt.support,'L001');
  assert.equal(attempt.round,1);
  assert.equal(attempt.inspect,null);
  assert.equal(supportView(fixed,fixed.supports.L001,1,'B1').state,'awaiting');
  assert.equal(patrol(fixed,'B1').work[0].scope,false);
  assert.throws(() => helperRepair(fixed),{ code:'phase' });
});

test('支援结束或本组先交付后，外村已发凭据重放不再占用本趟任务',() => {
  const state = borrowed();
  const ended = write(state,{ action:'support-end',actor:'T1',id:'L001',day:1,evidence:'本组接手' });
  const byHost = hostRepair(ended,{ day:1 });
  assert.equal(byHost.cases.C0001.attempts.length,1);
  assert.equal(byHost.cases.C0001.attempts[0].role,'caretaker');
  assert.equal(byHost.cases.C0001.attempts[0].support,null);
  assert.throws(() => helperRepair(byHost,{ day:1 }),{ code:'phase' });
  const receipt = helperRepair(state,{ day:1 });
  assert.throws(() => hostRepair(receipt,{ day:1 }),{ code:'phase' });
  const firstWins = supportView(receipt,receipt.supports.L001,1,'A1');
  assert.equal(firstWins.state,'awaiting');
  assert.equal(firstWins.holders.some(row => row.role === '支援岗'),false);
});

test('原负责组先交付时支援单转为已收口，旧凭据重放不再生效',() => {
  const started = borrowed();
  const endedFirst = write(started,{ action:'support-end',actor:'T1',id:'L001',day:1,evidence:'镇岗结束' });
  assert.throws(() => write(endedFirst,{ action:'support-end',actor:'T1',id:'L001',day:1,
    evidence:'重复结束' }),{ code:'support' });
  assert.throws(() => write(started,{ action:'support-end',actor:'A1',id:'L001',day:1,
    evidence:'村岗结束' }),{ code:'scope' });
  const delivered = hostRepair(endedFirst,{ day:1 });
  const view = supportView(delivered,delivered.supports.L001,1,'B1');
  assert.equal(view.state,'ended');
  assert.equal(view.live,false);
  assert.equal(view.ended.day,1);
  assert.equal(view.holders.length,0);
  assert.equal(patrol(delivered,'B1').work.length,0);
  assert.throws(() => helperRepair(delivered,{ day:1 }),{ code:'phase' });
  assert.equal(miniCard(delivered),'C0001');
});

function miniCard(state) {
  return caseDetails(state,'C0001').supports[0].case;
}

test('期限届满即视为支援结束，凭据随支援单一起失效',() => {
  const state = borrowed();
  assert.equal(supportStatus(state,state.supports.L001,2).canRepair,true);
  assert.equal(supportStatus(state,state.supports.L001,3).canRepair,true);
  assert.equal(supportStatus(state,state.supports.L001,4).state,'ended');
  assert.equal(supportStatus(state,state.supports.L001,5).reason,'支援期已到');
  assert.throws(() => helperRepair(state,{ day:4 }),{ code:'support' });
  assert.throws(() => helperRepair(state,{ day:-1 }),{ code:'number' });
  const later = helperRepair(state,{ day:3 });
  assert.equal(later.cases.C0001.attempts[0].day,3);
});

test('返修后上一趟凭据不得占用新一趟任务，镇岗可回看实际办理人',() => {
  let state = helperRepair(borrowed());
  state = verify(state,false);
  assert.equal(state.cases.C0001.round,2);
  assert.equal(state.cases.C0001.phase,'assigned');
  const link = state.supports.L001;
  assert.equal(link.round,1);
  assert.equal(supportView(state,link,0,'B1').state,'settled');
  assert.equal(supportView(state,link,0,'B1').canRepair,false);
  assert.equal(supportView(state,link,0,'B1').holders.length,0);
  assert.throws(() => helperRepair(state),{ code:'scope' });
  const again = borrowed(state);
  assert.equal(again.nextSupport,3);
  const second = again.supports.L002;
  assert.equal(second.round,2);
  assert.equal(second.host,'梁值勤');
  assert.equal(supportView(again,second,0,'B1').canRepair,true);
  state = verify(helperRepair(again),true);
  const detail = caseDetails(state,'C0001');
  assert.deepEqual(detail.item.attempts.map(row => [row.round,row.actor,row.role,row.inspect.pass]),
    [[1,'B1','supporter',false],[2,'B1','supporter',true]]);
  assert.deepEqual(detail.rounds.map(row => [row.round,row.actor,row.role,row.outcome,row.reviewed]),[
    [1,'B1','支援岗','rework','T1'],[2,'B1','支援岗','confirmed','T1']]);
  assert.deepEqual(detail.supports.map(row => [row.id,row.round]),[['L001',1],['L002',2]]);
  assert.equal(detail.supports[0].state,'settled');
  assert.equal(detail.supports[1].state,'closed');
  assert.equal(detail.events.filter(row => row.action === 'support').length,2);
  assert.deepEqual(town(state).cases[0].supports.map(row => row.id),['L001','L002']);
});

test('协作视图和日巡待办只给双方看到借调状态，不外泄他村明细',() => {
  const state = borrowed();
  const helperAgenda = agenda(state,'B1',0);
  assert.equal(helperAgenda.toCheck.length,1);
  assert.equal(helperAgenda.toCheck[0].own,false);
  assert.equal(helperAgenda.toCheck[0].support,'L001');
  assert.equal(helperAgenda.toCheck[0].supportState,'active');
  assert.equal(helperAgenda.toCheck[0].current,true);
  assert.equal(agenda(state,'A1',0).toCheck[0].current,false);
  assert.equal(patrol(state,'B1').rows.every(row => row.reach.startsWith('X')),true);
  const view = maintenance(state);
  assert.deepEqual(view.support.map(row => [row.id,row.case,row.host,row.supporter,row.state]),
    [['L001','C0001','A1','B1','active']]);
  assert.deepEqual(view.support[0].canRepair,true);
  const later = verify(helperRepair(state),false);
  assert.equal(maintenance(later).support[0].state,'settled');
});
