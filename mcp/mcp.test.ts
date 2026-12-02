// MCP v1 測試（mock BRouter fetch，唔使真網絡）。用法: tsx --test mcp/mcp.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlace, findPlaceExact, campsites } from './core/places';
import { planRoute } from './core/brouter';
import { planHike } from './core/orchestrator';

const mockFetch = async (_url: string) => ({
  ok: true,
  json: async () => ({ features: [{ geometry: { coordinates: [[114.327, 22.441, 50], [114.33, 22.445, 80], [114.3334, 22.4375, 40]] } }] }),
});

test('MCP resolve_place：水浪窩巴士站（企嶺下）→官方水浪窩（唔信 AI 估）', () => {
  const p = resolvePlace('水浪窩巴士站（企嶺下）');
  assert.ok(p && p.name === '水浪窩營地');
  assert.ok(Math.abs(p!.lat - 22.40274) < 1e-6 && Math.abs(p!.lon - 114.275183) < 1e-6);
  assert.equal(findPlaceExact('雞公山'), null, '山峰名唔誤配營地');
  assert.ok(campsites().length >= 40, 'AFCD 營地清單');
});

test('MCP plan_route：真實 legs＋snapped（mock）', async () => {
  const r = await planRoute([{ lat: 22.4416, lon: 114.3272 }, { lat: 22.4375, lon: 114.3334 }], mockFetch as any);
  assert.equal(r.segments.length, 1);
  assert.equal(r.legMeta[0].snapped, true);
  assert.ok(r.segments[0].distance > 0);
});

test('MCP plan_hike：一句 requirements→營地錨定每日＋路程表＋hm20c＋報告一致', async () => {
  const r = await planHike({ camps: ['猴塘溪營地', '大灘營地'], targetKm: 40 }, mockFetch as any);
  assert.equal(r.days.length, 3, '2 營地→3 日');
  assert.equal(r.ok, true);
  assert.equal(r.map.basemap, 'hm20c');
  assert.ok(r.itinerary.includes('第1日') && r.itinerary.includes('第3日'));
  assert.ok(r.total.distanceKm > 0);
  assert.ok(r.report.some(x => x.includes('真實總距離')), '報告有真實數字');
  assert.ok(r.geojson.features.length > 0);
});

test('MCP plan_hike：非官方營地→誠實拒絕', async () => {
  await assert.rejects(() => planHike({ camps: ['某虛構營地'] }, mockFetch as any), /AFCD 官方營地/);
});
