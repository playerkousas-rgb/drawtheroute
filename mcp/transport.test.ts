// Phase 3.23 測試：官方運輸網絡 reverse query＋日照硬閘＋兩階段路程表。mock BRouter（唔使真網絡）。
// 用法: tsx --test mcp/transport.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { findTransport, nearestTransport, transportStops, resolvePlace } from './core/places';
import { transportAtDistance, pickTransportAtDistance } from './core/transport';
import { sunTimes, daylightWindow, fitsDaylight, hhmm } from './core/daylight';
import { buildDaySchedule } from './core/itinerary';
import { planHike } from './core/orchestrator';

// mock：由 URL lonlats 回兩點直線（distance=haversine），snapped=true。reverse query 用直線距排序。
const mockFetch = async (url: string) => {
  const m = String(url).match(/lonlats=([^&]+)/);
  const pts = (m ? m[1] : '114.3,22.4|114.31,22.41').split('|').map(s => s.split(',').map(Number));
  const coords = pts.map(([lon, lat]) => [lon, lat, 50]);
  return { ok: true, json: async () => ({ features: [{ geometry: { coordinates: coords } }] }) };
};

test('Phase 3.23 運輸數據：官方巴士／小巴／鐵路已注入（唔係手砌 5 點）', () => {
  const t = transportStops();
  assert.ok(t.length >= 1000, '要有過千個官方交通站');
  const kinds = new Set(t.map(x => x.k));
  assert.ok(kinds.has('bus') && kinds.has('minibus') && kinds.has('rail'), '要有巴士＋小巴＋鐵路');
  const slw = findTransport('水浪窩');
  assert.ok(slw && slw.kind === 'transport' && slw.routes?.includes('99'), '水浪窩巴士站要有官方座標＋99 路綫');
  const ptc = findTransport('北潭涌');
  assert.ok(ptc && ptc.routes?.includes('94'), '北潭涌要有 94');
  assert.ok(resolvePlace('水浪窩'), 'resolvePlace 要解到交通站');
  const near = nearestTransport({ lat: 22.441557, lon: 114.327243 });
  assert.ok(near && near.kind === 'transport', '猴塘溪最近官方交通站');
});

test('Phase 3.23 reverse query：camp→交通站 真實距≈目標（mock 直線）', async () => {
  const camp = { lat: 22.441557, lon: 114.327243 }; // 猴塘溪
  const hits = await transportAtDistance(camp, 13, mockFetch as any, 8);
  assert.ok(hits.length > 0, '要有候選');
  assert.ok(hits.every(h => h.snapped), 'mock 全部貼路');
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i].deltaKm >= hits[i - 1].deltaKm, '按 |真實距−目標| 排序');
  const best = await pickTransportAtDistance(camp, 13, mockFetch as any);
  assert.ok(best && best.snapped && best.trailKm > 0, '揀到貼路交通站');
});

test('Phase 3.23 日照硬閘：日出日落合理＋窗口＋fit', () => {
  const summer = sunTimes('2026-06-21');
  assert.ok(summer.sunriseMin < summer.sunsetMin, '日出早於日落');
  assert.ok(summer.sunriseMin > 300 && summer.sunriseMin < 400, '夏至日出約 5:40');
  assert.ok(summer.sunsetMin > 1100 && summer.sunsetMin < 1200, '夏至日落約 19:10');
  const winter = sunTimes('2026-12-21');
  assert.ok(winter.sunsetMin < summer.sunsetMin, '冬至日落早過夏至');
  const w = daylightWindow({ date: '2026-06-21' });
  assert.equal(w.bufferMin, 60);
  assert.ok(w.availableMin > 0 && w.endMin === w.sunsetMin - 60);
  assert.ok(fitsDaylight(300, w), '5 小時 fit');
  assert.ok(!fitsDaylight(w.availableMin + 1, w), '超窗口唔 fit');
  assert.match(hhmm(390), /^06:30$/);
});

test('Phase 3.23 兩階段路程表：路線定咗先標注小休／午餐＋天黑前到營', () => {
  const w = daylightWindow({ date: '2026-06-21' });
  const legs = [{ from: '北潭涌', to: '北潭凹', minutes: 120 }, { from: '北潭凹', to: '嶂上', minutes: 90 }, { from: '嶂上', to: '猴塘溪', minutes: 90 }];
  const s = buildDaySchedule(1, legs, w);
  assert.ok(s.events.some(e => e.type === '午餐'), '要有午餐標注');
  assert.ok(s.breakMinutes > 0, '有小休／午餐時間');
  assert.ok(s.fit, '300 分鐘＋小休 fit 日照窗口');
  assert.equal(s.events[0].type, '起步');
  assert.equal(s.events[s.events.length - 1].type, '到營');
  const tight = buildDaySchedule(1, [{ from: 'A', to: 'B', minutes: w.availableMin }], w);
  assert.ok(!tight.fit, '步行已佔滿窗口，加小休後超時→呢日太緊');
});

test('Phase 3.23 plan_hike：reverse day-budget 揀官方交通站＋日照＋路程表時間軸', async () => {
  const r = await planHike({ camps: ['猴塘溪營地', '大灘營地'], targetKm: 40, date: '2026-06-21' }, mockFetch as any);
  assert.equal(r.days.length, 3, '2 營地→3 日');
  assert.equal(r.plan.start.kind, 'transport', 'D1 起點係官方交通站（reverse）');
  assert.equal(r.plan.finish.kind, 'transport', 'D3 終點係官方交通站（reverse）');
  assert.ok(r.report.some(x => x.includes('Reverse D1')), '報告有 reverse D1');
  assert.ok(r.report.some(x => x.includes('日照窗口')), '報告有日照窗口');
  assert.ok(r.report.some(x => x.includes('交通物流')), '報告有交通物流');
  assert.equal(r.schedules.length, 3, '每日有時間軸');
  assert.ok(r.daylight && typeof r.daylight.availableMin === 'number');
  assert.ok(r.itinerary.includes('第1日') && r.itinerary.includes('→'), '路程表含時間');
  assert.equal(r.ok, true, 'mock 短距＋日照 fit→ok');
});
