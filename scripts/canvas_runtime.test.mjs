// Phase 3.25 Canvas runtime smoke（jsdom 真正執行 inline script，唔係字串斷言）。
// 目的：捉「睇唔到結果」類 runtime bug——panel 有冇真係顯示、SVG 有冇畫出、失敗路徑有冇留圖。
// 用法: npx tsx --test scripts/canvas_runtime.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const html = fs.readFileSync(new URL('../canvas-app.html', import.meta.url), 'utf8');
const ORIGIN = 'http://localhost';
const CHANNEL = 'scout.drawtheroute';

function boot() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Could not load|not implemented/i.test(e.message)) errors.push(e.message); });
  vc.on('error', (...a) => errors.push(a.join(' ')));
  const dom = new JSDOM(html, { url: ORIGIN + '/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window, doc = w.document;
  // jsdom 冇實現嘅 APIs（真實瀏覽器有）——補 stub，唔係掩蓋被測邏輯
  w.Element.prototype.scrollIntoView = function () {};
  w.HTMLCanvasElement.prototype.getContext = () => null;
  const frame = doc.getElementById('dtr');
  const posted = [];
  frame.contentWindow.postMessage = (m) => posted.push(m);
  const fromEngine = (type, extra, requestId) => {
    w.dispatchEvent(new w.MessageEvent('message', {
      data: Object.assign({ channel: CHANNEL, version: 1, type, requestId }, extra || {}),
      origin: ORIGIN, source: frame.contentWindow,
    }));
  };
  fromEngine('drawtheroute:ready', {});
  fromEngine('canvas:init-ack', {}, 'init');
  return { dom, w, doc, posted, fromEngine, errors, frame };
}

// 兩日真實結果（含 3.25 profile）；D1 猴塘溪、D2 大灘
function fakeResult() {
  const legs = [
    { index: 0, day: 1, from: { id: 's', label: '北潭涌', lat: 22.4, lon: 114.32 }, to: { id: 'c1', label: '猴塘溪營地', lat: 22.4416, lon: 114.3272 }, distanceM: 13000, ascentM: 620, descentM: 480, estimatedMovingMinutes: 300, snapped: true, mode: 'auto', geometry: [[22.4, 114.32], [22.4416, 114.3272]] },
    { index: 1, day: 2, from: { id: 'c1', label: '猴塘溪營地', lat: 22.4416, lon: 114.3272 }, to: { id: 'c2', label: '大灘營地', lat: 22.4375, lon: 114.3334 }, distanceM: 10000, ascentM: 400, descentM: 420, estimatedMovingMinutes: 230, snapped: true, mode: 'auto', geometry: [[22.4416, 114.3272], [22.4375, 114.3334]] },
    { index: 2, day: 2, from: { id: 'c2', label: '大灘營地', lat: 22.4375, lon: 114.3334 }, to: { id: 'f', label: '黃石碼頭', lat: 22.4356, lon: 114.3373 }, distanceM: 2000, ascentM: 60, descentM: 90, estimatedMovingMinutes: 45, snapped: true, mode: 'auto', geometry: [[22.4375, 114.3334], [22.4356, 114.3373]] },
  ];
  const profile = [];
  for (let i = 0; i <= 50; i++) {
    const dM = i * 500;
    profile.push({ distanceM: dM, elevationM: Math.round(20 + 300 * Math.abs(Math.sin(i / 6))), day: dM <= 13000 ? 1 : 2, legIndex: dM <= 13000 ? 0 : (dM <= 23000 ? 1 : 2) });
  }
  return {
    source: 'drawtheroute', engineVersion: '1.0.0', bridgeVersion: '1.1.0', computedAt: new Date().toISOString(),
    total: { distanceM: 25000, ascentM: 1080, descentM: 990, estimatedMovingMinutes: 575 },
    days: [
      { day: 1, distanceM: 13000, ascentM: 620, descentM: 480, estimatedMovingMinutes: 300, legIndexes: [0] },
      { day: 2, distanceM: 12000, ascentM: 460, descentM: 510, estimatedMovingMinutes: 275, legIndexes: [1, 2] },
    ],
    legs, warnings: [], fallbackUsed: false, humanReviewRequired: true,
    criteria: [{ id: 'all_legs_snapped', label: '所有路段成功貼上山徑', status: 'pass', detail: '' }],
    naismith: { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 },
    profile,
  };
}

// 填表 → 生成計劃 → 確認 → 攞 pendingId
function planAndConfirm(ctx, { start = '北潭涌', finish = '黃石碼頭' } = {}) {
  const { doc, posted } = ctx;
  doc.getElementById('fStart').value = start;
  doc.getElementById('fFinish').value = finish;
  doc.getElementById('fTarget').value = '25';
  doc.getElementById('btnPlan').click();
  const confirm = doc.getElementById('btnConfirm');
  assert.ok(!confirm.closest('.panel').classList.contains('hidden'), '確認 panel 要顯示');
  confirm.click();
  const planMsg = posted.filter(m => m.type === 'route:plan').at(-1);
  assert.ok(planMsg, '要送出 route:plan');
  return planMsg;
}

const tick = ms => new Promise(r => setTimeout(r, ms));

test('runtime：成功結果 → 結果／剖面／路程表全部真係顯示（唔再睇唔到）', async () => {
  const ctx = boot();
  const { doc, fromEngine, errors } = ctx;
  const planMsg = planAndConfirm(ctx);
  assert.deepEqual({ ...planMsg.naismith }, { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 }, '步速要送俾引擎');
  fromEngine('route:result', { result: fakeResult() }, planMsg.requestId);

  const vis = id => !doc.getElementById(id).classList.contains('hidden');
  assert.ok(vis('resultPanel'), '結果 panel 要顯示');
  assert.ok(vis('profilePanel'), '橫切面 panel 要顯示');
  assert.ok(vis('schedulePanel'), '路程表 panel 要顯示');

  const svg = doc.querySelector('#profileBody svg');
  assert.ok(svg, '要真係畫到 SVG 剖面');
  assert.ok(svg.querySelectorAll('polyline').length >= 2, '要有面積＋線');
  assert.ok(svg.textContent.includes('第1日') && svg.textContent.includes('第2日'), '要有每日分帶');
  assert.ok(doc.getElementById('profileBody').textContent.includes('最高'), '要有最高/最低統計');

  const sched = doc.getElementById('scheduleBody');
  assert.ok(sched.querySelectorAll('table').length === 2, '兩日要有兩個時間軸表');
  assert.ok(sched.textContent.includes('起步') && sched.textContent.includes('午餐'), '要有起步／午餐事件');
  assert.ok(/\d\d:\d\d/.test(sched.textContent), '要有時鐘時間');

  // 每日表只印一次
  const rb = doc.getElementById('resultBody');
  assert.equal(rb.querySelectorAll('table').length, 3, 'resultBody 應該係 每日表＋CP清單＋每段表（唔再重複每日表）');
  assert.ok(rb.textContent.includes('3.5 km/h'), '要顯示用咗咩步速');
  await tick(1700);   // scheduleSnapshot 有 1.5s debounce（避免截中間舊圖）
  assert.ok(ctx.posted.some(m => m.type === 'map:snapshot'), '成功 settle 後要向引擎攞大圖');
  assert.deepEqual(errors, [], '唔可以有 runtime error');
  ctx.dom.window.close();
});

test('runtime：route:error → 誠實失敗面板＋仍然要求大圖（唔會留死 spinner）', () => {
  const ctx = boot();
  const { doc, fromEngine, posted, errors } = ctx;
  const planMsg = planAndConfirm(ctx);
  assert.ok(doc.getElementById('resultBody').textContent.includes('計路中'), '計路期間係 spinner');
  fromEngine('route:error', { code: 'ENGINE_ERROR', message: 'BRouter 連線失敗' }, planMsg.requestId);

  const rb = doc.getElementById('resultBody');
  assert.ok(!rb.textContent.includes('計路中'), '唔可以永久留 spinner');
  assert.ok(rb.textContent.includes('引擎未能完成計路'), '要誠實講冇結果');
  assert.ok(!doc.getElementById('resultPanel').classList.contains('hidden'), '失敗都要見到 panel');
  assert.ok(posted.some(m => m.type === 'map:snapshot'), '失敗都要向引擎攞大圖');
  assert.ok(!doc.getElementById('mapImagePanel').classList.contains('hidden'), '大圖 panel 要顯示');
  assert.ok(!doc.getElementById('btnEngineDebug').classList.contains('hidden'), '失敗要露除錯掣');
  assert.deepEqual(errors, []);
  ctx.dom.window.close();
});

test('runtime：不合格（直線備援）→ 大字標不合格＋有圖＋路程表照出', async () => {
  const ctx = boot();
  const { doc, fromEngine, posted } = ctx;
  const planMsg = planAndConfirm(ctx);
  const r = fakeResult();
  r.fallbackUsed = true;
  r.legs[1].snapped = false; r.legs[1].mode = 'straight';
  r.criteria[0].status = 'fail';
  r.warnings = [{ code: 'FALLBACK_STRAIGHT', message: '第 2 段未能貼上山徑。' }];
  fromEngine('route:result', { result: r }, planMsg.requestId);
  assert.ok(doc.getElementById('resultBody').textContent.includes('不合格'), '要標不合格');
  assert.ok(!doc.getElementById('profilePanel').classList.contains('hidden'), '不合格都要睇到剖面');
  assert.ok(!doc.getElementById('schedulePanel').classList.contains('hidden'), '不合格都要睇到路程表');
  await tick(1700);
  assert.ok(posted.some(m => m.type === 'map:snapshot'), '不合格都要有大圖');
  ctx.dom.window.close();
});

test('runtime：舊 bridge（冇 profile／naismith）→ 唔會爆，剖面 panel 靜靜隱藏', () => {
  const ctx = boot();
  const { doc, fromEngine, errors } = ctx;
  const planMsg = planAndConfirm(ctx);
  const r = fakeResult();
  delete r.profile; delete r.naismith;
  fromEngine('route:result', { result: r }, planMsg.requestId);
  assert.ok(doc.getElementById('profilePanel').classList.contains('hidden'), '冇 profile 就隱藏剖面（向後兼容）');
  assert.ok(!doc.getElementById('resultPanel').classList.contains('hidden'), '其他輸出一樣有');
  assert.ok(!doc.getElementById('schedulePanel').classList.contains('hidden'), '路程表照出');
  assert.deepEqual(errors, []);
  ctx.dom.window.close();
});

test('runtime：步速輸入 → 夾值後送引擎；引擎完全隱藏但仍在 DOM', () => {
  const ctx = boot();
  const { doc, frame } = ctx;
  doc.getElementById('fSpeed').value = '0';
  doc.getElementById('fAsc20').value = '-3';
  doc.getElementById('fDesc20').value = 'abc';
  const planMsg = planAndConfirm(ctx);
  assert.equal(planMsg.naismith.baseSpeedKmh, 0.5, '0 要夾到 0.5（唔可以除零）');
  assert.equal(planMsg.naismith.ascentPer20m, 0);
  assert.equal(planMsg.naismith.descentPer20m, 2, '垃圾值 → 預設');
  assert.ok(frame, '引擎 iframe 必須仍在 DOM（佢負責計路＋截圖）');
  assert.ok(doc.getElementById('mapwrap').classList.contains('engine-offscreen'), '引擎要完全隱藏');
  assert.ok(doc.getElementById('btnEngineDebug').classList.contains('hidden'), '平時唔露除錯掣');
  doc.getElementById('btnEngineDebug').classList.remove('hidden');
  doc.getElementById('btnEngineDebug').click();
  assert.ok(!doc.getElementById('mapwrap').classList.contains('engine-offscreen'), '撳除錯掣要展開引擎');
  ctx.dom.window.close();
});

test('runtime：領隊對話收到完整 digest（CP／每段／黑名單），唔再係貧乏 summary', () => {
  const ctx = boot();
  const { doc, fromEngine } = ctx;
  const planMsg = planAndConfirm(ctx);
  fromEngine('route:result', { result: fakeResult() }, planMsg.requestId);
  doc.getElementById('btnLeaderChat').click();
  const state = ctx.w.eval('leaderContents[0].parts[0].text');
  for (const needle of ['【而家嘅 CP 清單', '【每段真實數字】', '猴塘溪營地', 'role=', '【DTR 真實結果】', '25.00']) {
    assert.ok(state.includes(needle), 'digest 缺：' + needle);
  }
  assert.ok(!doc.getElementById('chatPanel').classList.contains('hidden'), '對話 panel 要顯示');
  // 引擎再出新數字 → 自動回灌，而且保持 user／model 交替
  const r2 = fakeResult(); r2.total.distanceM = 27000;
  const second = planAndConfirm(ctx);   // 新 request（舊 requestId 已完成，引擎理應忽略）
  fromEngine('route:result', { result: r2 }, second.requestId);
  const roles = ctx.w.eval('leaderContents.map(c=>c.role).join(",")');
  assert.ok(!/(^|,)user,user(,|$)/.test(roles), '唔可以連續兩個 user turn（會整壞 Gemini contents）：' + roles);
  assert.ok(ctx.w.eval('leaderContents.map(c=>c.parts[0].text).join("\\n")').includes('27.00'), '新數字要回灌');
  ctx.dom.window.close();
});
