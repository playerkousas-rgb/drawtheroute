// Embed bridge hook 整合測試（jsdom + React Testing Library，模擬 Canvas parent）
// 用法: npx tsx --test scripts/bridge_embed.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const ORIGIN = 'http://localhost:5173';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: ORIGIN + '/', pretendToBeVisual: true });
global.window = dom.window;
global.document = dom.window.document;
global.location = dom.window.location;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
global.HTMLElement = dom.window.HTMLElement;
global.MessageEvent = dom.window.MessageEvent;
global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
global.cancelAnimationFrame = (id) => clearTimeout(id);
global.IS_REACT_ACT_ENVIRONMENT = true;

const React = await import('react');
const { render, act } = await import('@testing-library/react');
const { useEmbedBridge } = await import('../src/bridge/embedBridge.ts');
const { CHANNEL, PROTOCOL_VERSION } = await import('../src/bridge/contract.ts');

const NAISMITH = { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 };

// mock engine：每條 leg 回 1km、爬升 20m 嘅假路段（真實 analyzeRoute 會重算）
function mockPlanRoute(snapped = true) {
  return async (points) => {
    const segments = [], legMeta = [];
    for (let i = 0; i < points.length - 1; i++) {
      const pts = [
        { lat: points[i].lat, lng: points[i].lng, elevation: 10, distanceFromStart: 0 },
        { lat: points[i + 1].lat, lng: points[i + 1].lng, elevation: 30, distanceFromStart: 1.0 },
      ];
      segments.push({ id: 'seg' + i, points: pts, mode: snapped ? 'auto' : 'straight', distance: 1.0, ascent: 20, descent: 0 });
      legMeta.push({ snapped, snappedLegs: snapped ? 1 : 0, totalLegs: 1 });
    }
    return { segments, legMeta };
  };
}

const plan = () => ({
  days: 1, targetTotalKm: 2,
  start: { label: 'A', lat: 22.4, lon: 114.3 },
  waypoints: [
    { id: 'b', label: 'B', lat: 22.41, lon: 114.31, role: 'cp' },
    { id: 'c', label: 'C', lat: 22.42, lon: 114.32, role: 'finish' },
  ],
  stages: [{ day: 1, from: 'start', to: 'b' }, { day: 1, from: 'b', to: 'c' }],
  constraints: { targetDistanceToleranceKm: 1 },
});

function setup(snapped = true, captureMap = undefined) {
  const sent = [];
  dom.window.__DTR_EMBED__ = { parentOrigin: ORIGIN };
  dom.window.postMessage = (msg, targetOrigin) => { sent.push({ msg, targetOrigin }); };
  const deps = { planRoute: mockPlanRoute(snapped), naismith: NAISMITH, appVersion: 'test-1.0', captureMap };
  function Harness() { useEmbedBridge(deps); return null; }
  const utils = render(React.createElement(Harness));
  const incoming = (data, origin = ORIGIN) => {
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data, origin, source: dom.window }));
  };
  const flush = async () => { await act(async () => { await new Promise(r => setTimeout(r, 20)); }); };
  return { sent, incoming, flush, utils };
}
const msg = (type, extra = {}, requestId) => Object.assign({ channel: CHANNEL, version: PROTOCOL_VERSION, type, requestId }, extra);
const lastOfType = (sent, type) => [...sent].reverse().find(s => s.msg.type === type);

test('mount 送 drawtheroute:ready（精確 targetOrigin）', async () => {
  const { sent, utils } = setup();
  await act(async () => {});
  const ready = lastOfType(sent, 'drawtheroute:ready');
  assert.ok(ready, '應該送 ready');
  assert.equal(ready.targetOrigin, ORIGIN);
  assert.equal(ready.msg.channel, CHANNEL);
  utils.unmount();
});

test('canvas:init → init-ack；valid plan → route:result（真實 analyzeRoute）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'init-1')); });
  assert.ok(lastOfType(sent, 'canvas:init-ack'), '應該回 init-ack');
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'req-1')); });
  await flush();
  const res = lastOfType(sent, 'route:result');
  assert.ok(res, '應該回 route:result');
  assert.equal(res.msg.requestId, 'req-1');
  assert.equal(res.targetOrigin, ORIGIN);
  const r = res.msg.result;
  assert.equal(r.source, 'drawtheroute');
  assert.equal(r.total.distanceM, 2000);          // 2 legs × 1km
  assert.equal(r.legs.length, 2);
  assert.ok(Array.isArray(r.legs[0].geometry) && r.legs[0].geometry.length >= 2, 'leg 要有幾何（[lat,lon]）俾 Canvas 偵測回頭路');
  assert.ok(r.legs[0].geometry.every(p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])), 'geometry 點要係 [lat,lon]');
  assert.equal(r.fallbackUsed, false);
  assert.equal(r.humanReviewRequired, true);
  assert.equal(r.criteria.find(c => c.id === 'all_legs_snapped').status, 'pass');
  assert.equal(r.criteria.find(c => c.id === 'target_total_km').status, 'pass');
  utils.unmount();
});

test('未握手就送 plan → NOT_READY', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'req-x')); });
  await flush();
  const err = lastOfType(sent, 'route:error');
  assert.ok(err);
  assert.equal(err.msg.code, 'NOT_READY');
  utils.unmount();
});

test('invalid plan → INVALID_PLAN', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  await act(async () => { incoming(msg('route:plan', { plan: { start: { lat: 999, lon: 0 }, waypoints: [] } }, 'req-bad')); });
  await flush();
  const err = lastOfType(sent, 'route:error');
  assert.ok(err);
  assert.equal(err.msg.code, 'INVALID_PLAN');
  utils.unmount();
});

test('重複 requestId → DUPLICATE', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'dup')); });
  await flush();
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'dup')); });
  await flush();
  const errs = sent.filter(s => s.msg.type === 'route:error' && s.msg.code === 'DUPLICATE');
  assert.ok(errs.length >= 1, '應該回 DUPLICATE');
  utils.unmount();
});

test('錯誤 origin → 靜默拒絕（冇任何回應）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  const before = sent.length;
  await act(async () => { incoming(msg('canvas:init', {}, 'i'), 'https://evil.com'); });
  await flush();
  assert.equal(sent.length, before, '唔應該回應錯誤 origin');
  utils.unmount();
});

test('bridge 將 plan label 帶入 planRoute（唔丟地名）', async () => {
  const sent = []; let captured = null;
  dom.window.__DTR_EMBED__ = { parentOrigin: ORIGIN };
  dom.window.postMessage = (m, t) => { sent.push({ msg: m, targetOrigin: t }); };
  const deps = {
    planRoute: async (points) => { captured = points; return mockPlanRoute(true)(points); },
    naismith: NAISMITH, appVersion: 'test-1.0',
  };
  function H() { useEmbedBridge(deps); return null; }
  const utils = render(React.createElement(H));
  const incoming = (data, origin = ORIGIN) => { dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data, origin, source: dom.window })); };
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'lbl')); });
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  assert.ok(captured, 'planRoute 應被呼叫');
  assert.deepEqual(captured.map(p => p.label), ['A', 'B', 'C']);
  utils.unmount();
});

test('fallback leg → fallbackUsed=true、criteria 不可 pass、有 warning', async () => {
  const { sent, incoming, flush, utils } = setup(false);
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'fb')); });
  await flush();
  const res = lastOfType(sent, 'route:result');
  assert.ok(res);
  const r = res.msg.result;
  assert.equal(r.fallbackUsed, true);
  assert.equal(r.criteria.find(c => c.id === 'all_legs_snapped').status, 'fail');
  assert.equal(r.criteria.find(c => c.id === 'target_total_km').status, 'unknown');
  assert.ok(r.warnings.some(w => w.code === 'FALLBACK_STRAIGHT'));
  assert.ok(r.legs.every(l => l.snapped === false));
  utils.unmount();
});

test('map:snapshot → map:snapshot-result（dataUrl＋尺寸，精確 targetOrigin）', async () => {
  const cap = async () => ({ dataUrl: 'data:image/png;base64,AAAA', width: 1600, height: 1200 });
  const { sent, incoming, flush, utils } = setup(true, cap);
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  await act(async () => { incoming(msg('map:snapshot', {}, 'snap-1')); });
  await flush();
  const res = lastOfType(sent, 'map:snapshot-result');
  assert.ok(res, '應該回 map:snapshot-result');
  assert.equal(res.msg.requestId, 'snap-1');
  assert.equal(res.targetOrigin, ORIGIN);
  assert.equal(res.msg.image, 'data:image/png;base64,AAAA');
  assert.equal(res.msg.width, 1600);
  assert.equal(res.msg.height, 1200);
  utils.unmount();
});

test('冇 captureMap dep → map:snapshot-error（唔會 crash）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  await act(async () => { incoming(msg('map:snapshot', {}, 'snap-2')); });
  await flush();
  const err = lastOfType(sent, 'map:snapshot-error');
  assert.ok(err, '應該回 map:snapshot-error');
  assert.equal(err.msg.requestId, 'snap-2');
  utils.unmount();
});

test('未握手就 map:snapshot → error', async () => {
  const cap = async () => ({ dataUrl: 'data:image/png;base64,AAAA', width: 1, height: 1 });
  const { sent, incoming, flush, utils } = setup(true, cap);
  await act(async () => {});
  await act(async () => { incoming(msg('map:snapshot', {}, 'snap-3')); });
  await flush();
  const err = lastOfType(sent, 'map:snapshot-error');
  assert.ok(err);
  assert.equal(err.msg.requestId, 'snap-3');
  assert.ok(!lastOfType(sent, 'map:snapshot-result'), '未握手唔可以回圖');
  utils.unmount();
});

test('captureMap 拋錯 → map:snapshot-error 帶 message；截圖期間再請求 → busy error', async () => {
  let calls = 0;
  const cap = () => { calls++; return new Promise((_, rej) => setTimeout(() => rej(new Error('tiles failed')), 30)); };
  const { sent, incoming, flush, utils } = setup(true, cap);
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  await act(async () => { incoming(msg('map:snapshot', {}, 'snap-4')); });
  await act(async () => { incoming(msg('map:snapshot', {}, 'snap-5')); });
  await act(async () => { await new Promise(r => setTimeout(r, 60)); });
  const errs = sent.filter(s => s.msg.type === 'map:snapshot-error');
  assert.equal(calls, 1, 'busy 期間唔可以再開截圖');
  assert.ok(errs.some(e => e.msg.requestId === 'snap-5'), '第二個請求要即時收到 busy error');
  const fail = errs.find(e => e.msg.requestId === 'snap-4');
  assert.ok(fail, '失敗要回 error');
  assert.equal(fail.msg.message, 'tiles failed');
  utils.unmount();
});

test('Phase 3.17 route:options → DTR 計每個候選真實 addKm／addAscent＋snapped（AI 只揀唔估）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  const baseLegs = [{ index: 0, from: { id: 'start', label: 'A', lat: 22.4, lon: 114.3 }, to: { id: 'b', label: 'B', lat: 22.41, lon: 114.31 }, distanceM: 1000, ascentM: 20 }];
  const candidates = [{ id: 'opt0', label: 'M048', lat: 22.405, lon: 114.305, legIndex: 0 }];
  await act(async () => { incoming(msg('route:options', { baseLegs, candidates }, 'opt-1')); });
  await flush();
  const res = lastOfType(sent, 'route:options-result');
  assert.ok(res, '應該回 route:options-result');
  assert.equal(res.msg.requestId, 'opt-1');
  assert.equal(res.targetOrigin, ORIGIN);
  const o = res.msg.options[0];
  assert.equal(o.id, 'opt0');
  assert.equal(o.addKm, 1, 'mock 2km 子路由 - 1km 原 leg = 加 1km');
  assert.equal(o.snapped, true);
  assert.ok(Number.isFinite(o.addAscentM), 'addAscentM 要係數字');
  utils.unmount();
});

test('Phase 3.17 route:options fallback → snapped=false（Canvas 會過濾）', async () => {
  const { sent, incoming, flush, utils } = setup(false);
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  const baseLegs = [{ index: 0, from: { id: 'start', label: 'A', lat: 22.4, lon: 114.3 }, to: { id: 'b', label: 'B', lat: 22.41, lon: 114.31 }, distanceM: 1000, ascentM: 20 }];
  const candidates = [{ id: 'opt0', label: 'X', lat: 22.405, lon: 114.305, legIndex: 0 }];
  await act(async () => { incoming(msg('route:options', { baseLegs, candidates }, 'opt-2')); });
  await flush();
  const res = lastOfType(sent, 'route:options-result');
  assert.ok(res);
  assert.equal(res.msg.options[0].snapped, false);
  utils.unmount();
});

test('Phase 3.18 route:options 並行：多個候選全部返（唔 sequential 卡死）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i')); });
  const baseLegs = [{ index: 0, from: { id: 'start', label: 'A', lat: 22.4, lon: 114.3 }, to: { id: 'b', label: 'B', lat: 22.41, lon: 114.31 }, distanceM: 1000, ascentM: 20 }];
  const candidates = [0, 1, 2, 3, 4].map(i => ({ id: 'opt' + i, label: 'P' + i, lat: 22.405 + i * 0.001, lon: 114.305, legIndex: 0 }));
  await act(async () => { incoming(msg('route:options', { baseLegs, candidates }, 'opt-par')); });
  await flush();
  const res = lastOfType(sent, 'route:options-result');
  assert.ok(res, '應該回 options-result');
  assert.equal(res.msg.options.length, 5, '5 個候選要全部計返（並行）');
  utils.unmount();
});

// ═══════════════ Phase 3.25：additive 接駁（profile 輸出＋naismith 輸入） ═══════════════
// 核心保證：冇帶 naismith 時，所有數字同 1.0.0 完全一致；DTR app state／UI 不受覆寫影響。

test('Phase 3.25 profile：route:result 帶海拔剖面（DTR 原生同一份數據），標 day／legIndex', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i-p')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'req-p')); });
  await flush();
  const r = lastOfType(sent, 'route:result').msg.result;
  assert.ok(Array.isArray(r.profile) && r.profile.length >= 2, '要有剖面點');
  assert.ok(r.profile.every(p => Number.isFinite(p.distanceM) && Number.isFinite(p.elevationM) && Number.isFinite(p.day) && Number.isFinite(p.legIndex)), '每點欄位齊全');
  // mock 每 leg 1km：0→10m、1km→30m；兩 leg 共 3 個唯一里程點
  assert.equal(r.profile[0].distanceM, 0);
  assert.equal(r.profile[0].elevationM, 10);
  assert.equal(r.profile.at(-1).distanceM, 2000);
  assert.equal(r.profile.at(-1).elevationM, 30);
  assert.equal(r.profile.at(-1).legIndex, 1, '最後一點屬第 2 段');
  assert.ok(r.profile.every((p, i) => i === 0 || p.distanceM >= r.profile[i - 1].distanceM), '里程必須單調遞增');
  utils.unmount();
});

test('Phase 3.25 profile：取樣上限 600 點（訊息體積防護）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i-cap')); });
  // 造一條 5000 點嘅 leg → 取樣後必須 ≤600
  const many = [];
  for (let i = 0; i < 5000; i++) many.push({ lat: 22.4 + i * 1e-5, lng: 114.3, elevation: 10 + (i % 50), distanceFromStart: i * 0.001 });
  const deps = { planRoute: async () => ({ segments: [{ id: 's', points: many, mode: 'auto', distance: 4.999, ascent: 100, descent: 100 }], legMeta: [{ snapped: true, snappedLegs: 1, totalLegs: 1 }] }), naismith: NAISMITH, appVersion: 't' };
  dom.window.__DTR_EMBED__ = { parentOrigin: ORIGIN };
  function H() { useEmbedBridge(deps); return null; }
  const u2 = render(React.createElement(H));
  await act(async () => { incoming(msg('canvas:init', {}, 'i-cap2')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'req-cap')); });
  await flush();
  const r = lastOfType(sent, 'route:result').msg.result;
  assert.ok(r.profile.length <= 600, '唔可以超過 600 點，實際 ' + r.profile.length);
  assert.equal(r.profile[0].distanceM, 0, '首點必保留');
  u2.unmount(); utils.unmount();
});

test('Phase 3.25 naismith：冇帶 → 用 DTR 預設，數字同之前完全一致', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i-d')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'req-d')); });
  await flush();
  const r = lastOfType(sent, 'route:result').msg.result;
  assert.deepEqual(r.naismith, NAISMITH);
  // 2km / 3.5kmh = 34.2857min；爬升 40m → (40/20)*7 = 14min；合共 48.2857 → 48
  assert.equal(r.total.estimatedMovingMinutes, 48);
  utils.unmount();
});

test('Phase 3.25 naismith：帶覆寫 → 時間按用戶步速計（DTR 自己計，唔係插件算）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i-n')); });
  const ns = { baseSpeedKmh: 4, ascentPer20m: 5, descentPer20m: 1 };
  await act(async () => { incoming(msg('route:plan', { plan: plan(), naismith: ns }, 'req-n')); });
  await flush();
  const r = lastOfType(sent, 'route:result').msg.result;
  assert.deepEqual(r.naismith, ns);
  // 2km / 4kmh = 30min；爬升 40m → (40/20)*5 = 10min；合共 40
  assert.equal(r.total.estimatedMovingMinutes, 40);
  // 距離／爬升唔受步速影響（仍然係 DTR 真實數字）
  assert.equal(r.total.distanceM, 2000);
  assert.equal(r.total.ascentM, 40);
  utils.unmount();
});

test('Phase 3.25 naismith：非法／越界值夾到安全範圍，唔會出 NaN 或除零', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i-bad')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan(), naismith: { baseSpeedKmh: 0, ascentPer20m: -5, descentPer20m: 'x' } }, 'req-bad')); });
  await flush();
  const r = lastOfType(sent, 'route:result').msg.result;
  assert.equal(r.naismith.baseSpeedKmh, 0.5, '0 要夾到下限 0.5（唔可以除零）');
  assert.equal(r.naismith.ascentPer20m, 0, '負數夾到 0');
  assert.equal(r.naismith.descentPer20m, NAISMITH.descentPer20m, '非數字 → 用預設');
  assert.ok(Number.isFinite(r.total.estimatedMovingMinutes), '時間必須係有限數');
  utils.unmount();
});

test('Phase 3.25 naismith：覆寫唔會污染下一次冇帶覆寫嘅請求（per-request scope）', async () => {
  const { sent, incoming, flush, utils } = setup();
  await act(async () => {});
  await act(async () => { incoming(msg('canvas:init', {}, 'i-s')); });
  await act(async () => { incoming(msg('route:plan', { plan: plan(), naismith: { baseSpeedKmh: 10 } }, 'req-s1')); });
  await flush();
  await act(async () => { incoming(msg('route:plan', { plan: plan() }, 'req-s2')); });
  await flush();
  const r2 = sent.filter(s => s.msg.type === 'route:result').at(-1).msg.result;
  assert.deepEqual(r2.naismith, NAISMITH, '第二次冇帶覆寫 → 必須回到 DTR 預設');
  assert.equal(r2.total.estimatedMovingMinutes, 48);
  utils.unmount();
});
