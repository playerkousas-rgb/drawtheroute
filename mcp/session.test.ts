// Manual-control session 測試（mock BRouter）。用法: tsx --test mcp/session.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSession, getSession } from './core/session';

const mockFetch = async (_url: string) => ({
  ok: true,
  json: async () => ({ features: [{ geometry: { coordinates: [[114.327, 22.441, 50], [114.33, 22.445, 80], [114.3334, 22.4375, 40]] } }] }),
});

test('manual session：new→add→move→delete→insert_via，每次回真實狀態（似人揸 DTR）', async () => {
  const s = await newSession('t1', { camps: ['猴塘溪營地', '大灘營地'] }, mockFetch as any);
  assert.equal(s.summary().days.length, 3);
  const before = s.waypoints.length;
  const wp = await s.addWaypoint(22.45, 114.33, '海下', undefined, mockFetch as any);
  assert.equal(s.waypoints.length, before + 1);
  assert.equal(wp.label, '海下', '官方名自動解析');
  await s.moveWaypoint(wp.id, 22.46, 114.328, mockFetch as any);
  assert.ok(Math.abs(s.find(wp.id)!.lat - 22.46) < 1e-9);
  await s.insertVia(1, [{ lat: 22.44, lon: 114.31, label: '白沙澳' }], mockFetch as any);
  await s.deleteWaypoint(wp.id, mockFetch as any);
  const st = s.summary();
  assert.ok(st.total.distanceKm > 0);
  assert.ok(Array.isArray(st.warnings));
  assert.equal(getSession('t1').id, 't1');
});

test('manual session：起終點不可刪（安全）＋export_gpx/export_map', async () => {
  const s = await newSession('t2', { camps: ['大灘營地'] }, mockFetch as any);
  const startId = s.waypoints[0].id;
  await assert.rejects(() => s.deleteWaypoint(startId, mockFetch as any), /起點／終點不可刪/);
  assert.ok(s.gpx().includes('<gpx'));
  assert.ok(s.gpx().includes('<wpt'));
  const gj = s.geojson() as any;
  assert.ok(gj.features.length > 0);
});

test('manual session：非官方營地誠實拒絕', async () => {
  await assert.rejects(() => newSession('t3', { camps: ['虛構營地'] }, mockFetch as any), /AFCD 官方營地/);
});
