import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { start } from '../repair/http.js';
import { windowOf } from './capture.js';

async function query(origin,name,body,key) {
  const response = await fetch(origin + '/api/' + name,body ? {
    method:'POST',headers:{ 'Content-Type':'application/json','X-Visit-Request':key },
    body:JSON.stringify(body),
  } : undefined);
  return { status:response.status,data:await response.json() };
}
async function report(page,reach,finding,evidence) {
  await page.getByLabel('设施',{ exact:true }).selectOption(reach);
  await page.getByLabel('巡查结论').selectOption(finding);
  await page.getByLabel('现场依据').fill(evidence);
  await page.getByLabel('办理说明').fill('田埂现场登记');
  await page.getByRole('button',{name:'登记巡查'}).click();
}
async function confirmed(page,revision) {
  await page.locator('.patrol[data-revision="' + revision + '"]').waitFor();
}
async function scenario(browser,mode) {
  const server = start(resolve('dist',mode));
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const field = await windowOf(browser,true);
  const desk = await windowOf(browser,false);
  const mobile = field.page;
  const town = desk.page;
  try {
    await field.phase('东埂手机冷开',async () => {
      await mobile.goto(origin + '/field/A1');
      await confirmed(mobile,0);
      await mobile.getByRole('table',{name:'设施巡查情况'}).waitFor();
    },true);
    await field.phase('上报与下游受限',async () => {
      await report(mobile,'D01','gate','入口闸无法抬升');
      await confirmed(mobile,1);
      await report(mobile,'D02','clear','下游试水');
      await mobile.getByRole('alert').filter({hasText:'设施供水受限'}).waitFor();
      await report(mobile,'D02','restricted','入口未复验');
      await confirmed(mobile,2);
    });
    await desk.phase('镇岗派工',async () => {
      await town.goto(origin + '/town');
      await town.locator('summary').filter({hasText:'C0001'}).click();
      await town.getByLabel('派工说明').fill('派本村检修闸门');
      await town.getByRole('button',{name:'安排维修'}).click();
      await town.locator('[data-town-revision="3"]').waitFor();
    },true);
    await desk.phase('安排限时支援',async () => {
      await town.locator('summary').filter({hasText:'C0001'}).click();
      await town.getByLabel('原负责组').selectOption('A1');
      await town.getByLabel('支援岗').selectOption('B1');
      await town.getByLabel('支援截止日').fill('4');
      await town.getByLabel('借调依据').fill('西渠临时人手帮东埂疏通');
      await town.getByLabel('办理说明').last().fill('限时借用西渠工位');
      await town.getByRole('button',{name:'安排限时支援'}).click();
      await town.locator('[data-town-revision="4"]').waitFor();
      const support = (await query(origin,'case?id=C0001')).data.supports;
      assert.equal(support.length,1);
      assert.equal(support[0].scope,'repair');
      assert.equal(support[0].reserved,'measure');
      assert.equal(support[0].host,'梁值勤');
      assert.equal(support[0].state,'active');
    });
    await field.phase('西渠支援有效时打开日巡',async () => {
      await field.cold();
      await mobile.goto(origin + '/field/B1');
      await confirmed(mobile,4);
      await mobile.getByRole('table',{name:'本次限时支援'}).waitFor();
      await mobile.getByText('本趟任务只办理 仅疏通实修').waitFor();
      await mobile.getByText(/后续测水由原负责组承担/).waitFor();
      await mobile.getByRole('table',{name:'借调未办事项'}).getByRole('cell',{name:'黎值勤'}).waitFor();
      await mobile.getByRole('table',{name:'借调未办事项'}).getByRole('cell',{name:'梁值勤'}).waitFor();
      await mobile.getByLabel('实修依据').waitFor();
    },true);
    await desk.phase('结束借调交回本组',async () => {
      await town.getByRole('button',{name:'刷新镇级工作台'}).click();
      await town.locator('summary').filter({hasText:'C0001'}).click();
      await town.getByLabel('结束依据').fill('东埂本组人员到场');
      await town.getByLabel('结束说明').fill('提前结束支援');
      await town.getByRole('button',{name:'结束本次支援'}).click();
      await town.locator('[data-town-revision="5"]').waitFor();
    });
    await field.phase('西渠支援结束仍开日巡',async () => {
      await field.cold();
      await mobile.goto(origin + '/field/B1');
      await confirmed(mobile,5);
      await mobile.getByRole('table',{name:'本次限时支援'}).getByText('已结束').waitFor();
      await mobile.getByText('本村没有在办案卷。').waitFor();
      assert.equal(await mobile.getByLabel('实修依据').count(),0);
      const support = (await query(origin,'case?id=C0001')).data.supports[0];
      assert.equal(support.state,'ended');
      assert.equal(support.canRepair,false);
    },true);
    await field.phase('东埂本组实修登记',async () => {
      await mobile.goto(origin + '/field/A1');
      await confirmed(mobile,5);
      await field.offline(true);
      await mobile.getByLabel('实修依据').fill('更换闸杆后启闭两次');
      await mobile.getByLabel('实修说明').fill('实修已完成');
      await mobile.getByRole('button',{name:'提交实修'}).click();
      await mobile.getByRole('button',{name:'重试原登记'}).waitFor();
      await field.offline(false);
      await mobile.getByRole('button',{name:'重试原登记'}).click();
      await confirmed(mobile,6);
      const item = (await query(origin,'case?id=C0001')).data.item;
      assert.equal(item.phase,'test');
      assert.equal(item.attempts[0].role,'caretaker');
      assert.equal(item.attempts[0].support,null);
    });
    await field.phase('外村晚到凭据被拒',async () => {
      const late = await query(origin,'work',{ revision:6,day:0,action:'repair',actor:'B1',id:'C0001',
        reading:18,evidence:'支援结束后的旧凭据',note:'晚到提交','X-Visit-Request':'late-helper-ticket' });
      assert.equal(late.status,409);
      assert.equal(late.data.code,'phase');
      const current = (await query(origin,'case?id=C0001')).data;
      assert.equal(current.item.attempts.length,1);
      assert.equal(current.item.attempts[0].actor,'A1');
    });
    let book;
    await desk.phase('冻结受限抽查册',async () => {
      await town.goto(origin + '/audit');
      await town.getByLabel('抽查说明').fill('确认冻结当场受限');
      await town.getByRole('button',{name:'冻结抽查'}).click();
      await town.getByRole('table',{name:'抽查席位'}).waitFor();
      book = (await query(origin,'book?id=S001')).data;
    },true);
    await desk.phase('复验恢复',async () => {
      await town.goto(origin + '/town');
      await town.locator('summary').filter({hasText:'C0001'}).click();
      await town.getByLabel('复验依据').fill('下游连续出水');
      await town.getByLabel('复验说明').fill('镇岗到场确认');
      await town.getByRole('button',{name:'确认复验'}).click();
      await town.locator('[data-town-revision="8"]').waitFor();
    },true);
    await field.phase('复查下游改为正常',async () => {
      await mobile.getByRole('button',{name:'读取当前日巡'}).click();
      await confirmed(mobile,8);
      await report(mobile,'D02','clear','此时实测二十厘米');
      await confirmed(mobile,9);
    });
    await desk.phase('打开旧抽查册',async () => {
      await town.goto(origin + '/audit?id=S001');
      await town.getByRole('table',{name:'抽查席位'}).waitFor();
      assert.deepEqual((await query(origin,'book?id=S001')).data,book);
    },true);
    const csv = await desk.phase('按需读冻结证据',async () => {
      await town.getByRole('button',{name:'展开冻结证据'}).click();
      await town.getByRole('table',{name:'冻结版本前的设施原据'}).waitFor();
      await town.getByText('C0001 · 入口闸无法抬升').waitFor();
      const waiting = town.waitForEvent('download');
      await town.getByRole('link',{name:'下载原抽查册 CSV'}).click();
      const download = await waiting;
      const parts = [];
      for await (const chunk of await download.createReadStream()) parts.push(chunk);
      return Buffer.concat(parts).toString();
    });
    await desk.phase('核查席位现场差异',async () => {
      await town.getByLabel('核查结论').selectOption('mismatch');
      await town.getByLabel('核查依据').fill('抽查发现闸位与旧现场不同');
      await town.getByLabel('核查说明').fill('登记抽查异议');
      await town.getByRole('button',{name:'登记席位核查'}).click();
      await town.getByRole('table',{name:'席位核查结果'}).getByText('发现差异').waitFor();
    });
    const current = (await query(origin,'field/A1')).data;
    assert.equal(current.rows.find(row => row.reach === 'D02').state,'clear');
    assert.equal(current.rows.find(row => row.reach === 'D02').blockers.length,0);
    assert.ok(book.sample.find(row => row.reach === 'D02').basis.includes('C0001'));
    const result = { field:await field.report(), desk:await desk.report(), book, csv };
    assert.deepEqual(result.field.errors,[]);
    assert.deepEqual(result.desk.errors,[]);
    assert.ok(result.field.phases.every(row => !row.overflow));
    return result;
  } finally {
    await Promise.all([desk.close(),field.close()]);
    server.closeAllConnections();
    await new Promise(done => server.close(done));
  }
}
const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH ?? undefined,
  args:['--no-sandbox','--disable-dev-shm-usage'] });
try {
  const graph = JSON.parse(await readFile('dist/split/manifest.json','utf8'));
  const split = await scenario(browser,'split');
  const single = await scenario(browser,'single');
  assert.deepEqual(split.book,single.book);
  assert.equal(split.csv,single.csv);
  const light = split.field.phases[0];
  const whole = single.field.phases[0];
  assert.deepEqual(light.script.values.map(row => row.path),[graph.entry]);
  assert.deepEqual(light.api.values.map(row => row.path),['/api/field/A1']);
  assert.ok(light.script.body < whole.script.body*.65);
  assert.ok(light.script.wire + light.api.wire < 18*1024);
  assert.ok(whole.script.wire + whole.api.wire > 18*1024);
  const supportPhases = ['西渠支援有效时打开日巡','西渠支援结束仍开日巡'];
  for (const name of supportPhases) {
    const row = split.field.phases.find(entry => entry.name === name);
    assert.ok(row, name);
    assert.ok(row.script.wire + row.api.wire < 18*1024, name + ' 线路传输超出 18 KiB');
    assert.deepEqual(row.script.values.map(asset => asset.path),[graph.entry]);
    assert.equal(row.overflow,false);
  }
  const supportPhase = split.field.phases.findIndex(row => row.name === supportPhases[0]);
  assert.ok(split.field.phases[supportPhase].api.values.some(asset => asset.path === '/api/field/B1'));
  const evidence = graph.chunks.find(part => part.modules.includes('portal/book-evidence.js')).file;
  const detailed = split.desk.phases.findIndex(row => row.name === '按需读冻结证据');
  assert.ok(split.desk.phases.slice(0,detailed).every(row => !row.script.values.some(asset => asset.path === evidence)));
  assert.ok(split.desk.phases[detailed].script.values.some(asset => asset.path === evidence));
  assert.ok(split.desk.phases[detailed].api.values.some(asset => asset.path === '/api/frozen-evidence'));
  console.log(JSON.stringify({ chromium:browser.version(),
    cold:{ split:light.script.wire+light.api.wire,single:whole.script.wire+whole.api.wire,
      splitScript:light.script.body,singleScript:whole.script.body },
    split,single },null,2));
} finally { await browser.close(); }
