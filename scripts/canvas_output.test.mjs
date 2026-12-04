// Phase 3.25 Canvas 插件輸出測試：步速 parity／路程表 parity／剖面統計／領隊 digest／永遠有圖接線。
// 用法: npx tsx --test scripts/canvas_output.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { naismithMinutes } from '../src/services/routeAnalysis.ts';
import { buildDaySchedule } from '../mcp/core/itinerary.ts';

const html = fs.readFileSync(new URL('../canvas-app.html', import.meta.url), 'utf8');

// 抽出 DOM-free helper block（同其他 canvas test 一致嘅邊界），注入所需常數後運行。
function loadHelpers() {
  const hhmm = html.slice(html.indexOf('function hhmmJS('), html.indexOf('\n', html.indexOf('function hhmmJS(')));
  const block = html.slice(html.indexOf('const NAISMITH_DEFAULT_JS'), html.indexOf('/* ═══════════════ Phase 3.14'));
  const fn = new Function(hhmm + ';' + block +
    ';return {NAISMITH_DEFAULT_JS,clampNaismithJS,naismithMinutesJS,buildDayScheduleJS,schedulesFromResultJS,profileStatsJS,resultDigestJS};');
  return fn();
}
const H = loadHelpers();

test('Phase 3.25 步速 parity：Canvas 公式同 DTR naismithMinutes 逐項一致（唔係另一套數）', () => {
  const cases = [
    [12.3, 640, 580, { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 }],
    [40, 1800, 1750, { baseSpeedKmh: 4, ascentPer20m: 5, descentPer20m: 1 }],
    [0, 0, 0, { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 }],
    [7.77, 0, 300, { baseSpeedKmh: 2.2, ascentPer20m: 12, descentPer20m: 0 }],
    [21.5, 999, 1001, { baseSpeedKmh: 12, ascentPer20m: 60, descentPer20m: 60 }],
  ];
  for (const [km, asc, desc, s] of cases) {
    assert.ok(Math.abs(H.naismithMinutesJS(km, asc, desc, s) - naismithMinutes(km, asc, desc, s)) < 1e-9,
      `parity 失敗：${km}km/${asc}/${desc}`);
  }
  assert.deepEqual(H.NAISMITH_DEFAULT_JS, { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 }, '預設要等於 DTR 原廠設定');
});

test('Phase 3.25 步速 clamp：0／負數／垃圾值唔會除零或出 NaN（同 bridge 邊界一致）', () => {
  assert.deepEqual(H.clampNaismithJS({ baseSpeedKmh: 0, ascentPer20m: -5, descentPer20m: 'x' }),
    { baseSpeedKmh: 0.5, ascentPer20m: 0, descentPer20m: 2 });
  assert.equal(H.clampNaismithJS({ baseSpeedKmh: 999 }).baseSpeedKmh, 12);
  assert.deepEqual(H.clampNaismithJS(null), H.NAISMITH_DEFAULT_JS);
  assert.deepEqual(H.clampNaismithJS({}), H.NAISMITH_DEFAULT_JS);
  const s = H.clampNaismithJS({ baseSpeedKmh: '4.5' });
  assert.equal(s.baseSpeedKmh, 4.5, '字串數字（input.value）要 parse 到');
  assert.ok(Number.isFinite(H.naismithMinutesJS(10, 100, 100, H.clampNaismithJS({ baseSpeedKmh: 0 }))));
});

test('Phase 3.25 路程表 parity：Canvas 編排同 MCP buildDaySchedule 完全一致', () => {
  const w = { startMin: 6 * 60 + 30, endMin: 17 * 60 + 30, availableMin: 660 };
  const legs = [
    { from: '北潭涌', to: '浪茄', minutes: 95 },
    { from: '浪茄', to: '西灣', minutes: 80 },
    { from: '西灣', to: '鹹田灣', minutes: 70 },
    { from: '鹹田灣', to: '大浪灣', minutes: 60 },
  ];
  const a = H.buildDayScheduleJS(1, legs, w);
  const b = buildDaySchedule(1, legs, w);
  assert.deepEqual(a, b, '每日時間軸／小休／午餐／fit 判斷要同 MCP 一模一樣');
  // 單段長路 → 途中午餐
  const single = [{ from: 'A', to: 'B', minutes: 300 }];
  assert.deepEqual(H.buildDayScheduleJS(2, single, w), buildDaySchedule(2, single, w));
  // 塞唔落 → 誠實標 fit=false，唔會靜靜雞推到天黑後
  const tight = [{ from: 'A', to: 'B', minutes: 900 }];
  const t = H.buildDayScheduleJS(3, tight, w);
  assert.equal(t.fit, false, '超日照窗口要標唔 fit');
  assert.deepEqual(t, buildDaySchedule(3, tight, w));
});

test('Phase 3.25 schedulesFromResult：按日分組，用 DTR 每段真實分鐘', () => {
  const r = { legs: [
    { day: 1, from: { label: '起' }, to: { label: '營A' }, estimatedMovingMinutes: 200 },
    { day: 2, from: { label: '營A' }, to: { label: '營B' }, estimatedMovingMinutes: 150 },
    { day: 2, from: { label: '營B' }, to: { label: '終' }, estimatedMovingMinutes: 90 },
  ] };
  const w = { startMin: 390, endMin: 1050, availableMin: 660 };
  const s = H.schedulesFromResultJS(r, w);
  assert.equal(s.length, 2);
  assert.equal(s[0].movingMinutes, 200);
  assert.equal(s[1].movingMinutes, 240, '第2日兩段要加埋');
  assert.equal(s[0].events[0].place, '起');
  assert.equal(s[1].events.at(-1).place, '終');
});

test('Phase 3.25 剖面統計：純用 DTR profile；冇 profile（舊 bridge）要安全返回 null', () => {
  assert.equal(H.profileStatsJS(undefined), null);
  assert.equal(H.profileStatsJS([]), null);
  const prof = [
    { distanceM: 0, elevationM: 20, day: 1, legIndex: 0 },
    { distanceM: 1500, elevationM: 310, day: 1, legIndex: 0 },
    { distanceM: 3000, elevationM: 90, day: 2, legIndex: 1 },
  ];
  const st = H.profileStatsJS(prof);
  assert.equal(st.minElevationM, 20);
  assert.equal(st.maxElevationM, 310);
  assert.equal(st.distanceM, 3000);
  assert.deepEqual(st.days, [1, 2]);
  assert.equal(st.points, 3);
});

test('Phase 3.25 領隊 digest：餵齊可操作狀態（CP 清單／每段／目標差距／回頭路／黑名單／鎖定點）', () => {
  const r = {
    total: { distanceM: 32400, ascentM: 1500, descentM: 1400, estimatedMovingMinutes: 700 },
    naismith: { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 },
    days: [{ day: 1, distanceM: 16000, ascentM: 800, estimatedMovingMinutes: 350 }],
    legs: [
      { index: 0, day: 1, from: { label: '北潭涌' }, to: { label: '猴塘溪' }, distanceM: 16000, ascentM: 800, descentM: 700, estimatedMovingMinutes: 350, snapped: true },
      { index: 1, day: 2, from: { label: '猴塘溪' }, to: { label: '大灘' }, distanceM: 16400, ascentM: 700, descentM: 700, estimatedMovingMinutes: 350, snapped: false },
    ],
    criteria: [{ id: 'target_total_km', label: '總距離 40 ± 2 km', status: 'fail', detail: '實際 32.40 km。' }],
  };
  const plan = { targetTotalKm: 40, constraints: { targetDistanceToleranceKm: 2 },
    start: { label: '北潭涌', lat: 22.4, lon: 114.32, role: 'start' },
    waypoints: [{ label: '猴塘溪', lat: 22.44, lon: 114.327, role: 'overnight' }] };
  const d = H.resultDigestJS(r, plan, {
    backPairs: [[{ from: { label: 'A' }, to: { label: 'B' } }, { from: { label: 'B' }, to: { label: 'A' } }]],
    cleanRemoved: ['萬宜水庫西壩'], fixedLabels: ['北潭涌', '猴塘溪營地'],
    daylight: { start: '06:30', end: '17:30', availableMin: 660 },
  });
  for (const needle of ['32.40', '短咗 7.60 km', '北潭涌', '猴塘溪', 'role=overnight', '22.44000',
    '第2段', '貼唔到山徑', '回頭路', '萬宜水庫西壩', '用戶鎖定', '日照窗口', '總距離 40 ± 2 km', '3.5 km/h']) {
    assert.ok(d.includes(needle), 'digest 缺少可操作資訊：' + needle);
  }
  // 舊 resultSummary 只有總距離＋每日 → 呢個先係真正夠佢改
  assert.ok(d.length > 600, 'digest 要夠詳細');
});

test('Phase 3.25 接線：步速送引擎／剖面＋路程表 panel／引擎隱藏／重複表已刪', () => {
  assert.ok(html.includes("send('route:plan',{plan,naismith:lastNaismith},pendingId);"), '步速要交俾 DTR 引擎計');
  assert.ok(html.includes('id="fSpeed"') && html.includes('id="fAsc20"') && html.includes('id="fDesc20"'), '要有三個步速輸入');
  assert.ok(html.includes('id="profilePanel"') && html.includes('function renderProfile('), '要有橫切面 panel＋renderer');
  assert.ok(html.includes('id="schedulePanel"') && html.includes('function renderSchedule('), '要有路程表 panel＋renderer');
  assert.ok(html.includes('renderProfile(d.result); renderSchedule(d.result);'), 'route:result 要即刻渲染剖面＋路程表');
  assert.ok(html.includes('r.profile'), '剖面要食 DTR 回傳嘅 profile（唔係第二個來源）');
  assert.ok(!html.includes('api.opentopodata.org'), 'Canvas 唔准自己再 call 高程 API（避免同 DTR drift）');
  // 重複每日表已刪：renderResult 內只剩一個 days table
  const rr = html.slice(html.indexOf('function renderResult('), html.indexOf('/* ═══════════════ Phase 3.25：插件輸出'));
  assert.equal((rr.match(/<th>日<\/th><th>距離 km<\/th>/g) || []).length, 1, '每日表唔可以重複印兩次');
});

test('Phase 3.25 永遠有圖：所有終止路徑都走 settleRun（唔再留死 spinner／冇大圖）', () => {
  assert.ok(html.includes('function settleRun('), '要有 settleRun');
  const sr = html.slice(html.indexOf('function settleRun('), html.indexOf('function fmtMin('));
  assert.ok(sr.includes('requestSnapshot();'), 'settleRun 一定要截圖');
  assert.ok(sr.includes('引擎未能完成計路'), '冇 result 都要有誠實失敗面板，唔可以留 spinner');
  // route:error
  const errBlock = html.slice(html.indexOf("d.type==='route:error'"), html.indexOf("d.type==='map:snapshot-result'"));
  assert.ok(errBlock.includes('settleRun('), 'route:error 要 settleRun');
  // 兩個 watchdog
  assert.ok(html.includes("settleRun('warn','計路逾時"), '150s 計路逾時要 settleRun');
  assert.ok(html.includes("settleRun('warn','DTR 繞路選項逾時"), '60s options 逾時要 settleRun');
  // AI 失敗三條路
  assert.ok(html.includes("settleRun('warn','自動調整失敗"), 'refine AI catch 要 settleRun');
  assert.ok(html.includes("settleRun('warn','調整失敗"), 'manual AI catch 要 settleRun');
  assert.ok(html.includes("settleRun('warn','揀選失敗"), 'detour pick catch 要 settleRun');
  assert.ok(html.includes("settleRun('info','已停止自動調整。')"), '用戶停止都要留下圖');
});

test('Phase 3.25 領隊識改：完整 digest 回灌＋保留歷史＋失敗自動入對話', () => {
  assert.ok(html.includes('function resultDigestJS('), '要有 digest');
  assert.ok(html.includes('function feedLeaderResult('), '要有自動回灌');
  assert.ok(html.includes('feedLeaderResult(d.result);'), 'route:result 要回灌對話');
  assert.ok(html.includes('function pushLeaderUser('), '要有保持 user／model 交替嘅 push');
  const pu = html.slice(html.indexOf('function pushLeaderUser('), html.indexOf('function feedLeaderResult('));
  assert.ok(pu.includes("last.role==='user'") && pu.includes("last.parts[0].text+="), '連續 user turn 要合併，唔可以整壞 contents 協議');
  const olc = html.slice(html.indexOf('function openLeaderChat('), html.indexOf('/* ═══════════════ 結果'));
  assert.ok(olc.includes('if(leaderContents.length)'), '有歷史要延續');
  assert.ok(olc.includes('resultDigestJS('), 'openLeaderChat 要用完整 digest');
  assert.ok(!olc.includes('resultSummary('), '唔可以再用貧乏嘅 resultSummary');
  assert.ok(html.includes('function autoLeaderOnFailure('), '要有失敗自動入對話');
  assert.ok(html.includes('autoLeaderOnFailure(why);'), 'refine 收斂唔到要自動入對話');
  assert.ok(html.includes('leaderAutoTried=false;'), '每次 run 重置，只自動觸發一次');
  assert.ok(html.includes('verdict=clarify'), '自動 turn 要叫領隊解釋＋提選項');
});
