// Phase 3.23 Canvas 測試：官方運輸網絡＋reverse day-budget SOP＋日照硬閘＋兩階段路程表。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../canvas-app.html', import.meta.url), 'utf8');

test('Canvas 3.23：TRANSPORT_DATA 已注入（巴士＋小巴＋鐵路，過千站）', () => {
  const m = html.match(/const TRANSPORT_DATA=(\[[\s\S]*?\]);/);
  assert.ok(m, '要有 TRANSPORT_DATA');
  const t = JSON.parse(m[1]);
  assert.ok(t.length >= 1000, '過千官方交通站');
  const kinds = new Set(t.map(x => x.k));
  assert.ok(kinds.has('bus') && kinds.has('minibus') && kinds.has('rail'));
  assert.ok(t.some(x => x.n === '水浪窩' && x.r?.includes('99')), '水浪窩巴士站＋99');
  assert.ok(t.some(x => x.n === '北潭涌' && x.r?.includes('94')), '北潭涌＋94');
});

test('Canvas 3.23：findTransport／日照 helper 可運行', () => {
  const td = html.match(/const TRANSPORT_DATA=(\[[\s\S]*?\]);/)[1];
  const src = html.slice(html.indexOf('const TRANSPORT_KIND_ZH'), html.indexOf('/* ═══════════════ Phase 3.14'));
  const fn = new Function('const TRANSPORT_DATA=' + td + ';' + src + ';return {findTransport,sunTimesJS,daylightWindowJS,transportNearPoint,hhmmJS};');
  const { findTransport, sunTimesJS, daylightWindowJS, transportNearPoint, hhmmJS } = fn();
  const slw = findTransport('水浪窩');
  assert.ok(slw && slw.kind === 'transport' && slw.routes.includes('99'));
  assert.equal(findTransport('不存在嘅站'), null);
  const st = sunTimesJS('2026-06-21');
  assert.ok(st.sunriseMin < st.sunsetMin && st.sunriseMin > 300 && st.sunsetMin > 1100);
  const w = daylightWindowJS({ date: '2026-06-21' });
  assert.equal(w.bufferMin, 60);
  assert.ok(w.availableMin > 0);
  assert.equal(hhmmJS(390), '06:30');
  const near = transportNearPoint(22.441557, 114.327243, 15);
  assert.ok(near.length > 0 && near[0].d <= near[near.length - 1].d, '候選按直線距排序');
});

test('Canvas 3.23：領隊 SOP prompt（reverse budget／日照／兩階段／負重／範圍）', () => {
  assert.ok(html.includes('reverse day-budget'), '要有 reverse day-budget');
  assert.ok(html.includes('環線日＝總距離 − D1 − D3'), '環線＝剩餘');
  assert.ok(html.includes('TRANSPORT_DATA'), '起終點要用官方運輸網絡');
  assert.ok(html.includes('唔好預設北潭涌'), '唔再困死北潭涌');
  assert.ok(html.includes('日照硬閘'), '日照硬閘');
  assert.ok(html.includes('兩階段路程表'), '兩階段');
  assert.ok(html.includes('全程負重自攜'), '全程負重');
  assert.ok(html.includes('水源／逃生／天氣／法律／環線方向交用戶自己處理'), '範圍收窄');
  // spec 注入交通候選＋日照窗口
  assert.ok(html.includes('附近官方交通站候選'), 'runAiPlan 注入交通候選');
  assert.ok(html.includes('日照窗口（今日）'), 'runAiPlan 注入日照窗口');
  // findPlace／resolveNamePlan 接受交通站
  assert.ok(html.includes('const tr=findTransport(l); if(tr) return tr;'), 'findPlace 解交通站');
});

test('Canvas 3.23：engine 日照 criterion（embedBridge）', () => {
  const bridge = fs.readFileSync(new URL('../src/bridge/embedBridge.ts', import.meta.url), 'utf8');
  assert.ok(bridge.includes("id: 'daylight_window'"), 'bridge 要有日照 criterion');
  assert.ok(bridge.includes('DAYLIGHT_EXCEEDED'), '超日照要有 warning');
  assert.ok(bridge.includes("from '../services/daylight'"), '共用 daylight module');
});
