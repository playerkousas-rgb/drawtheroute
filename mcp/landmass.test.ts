// Phase 3.24 測試：陸塊預檢（識預判）——跨陸塊營地未計路就 needs_input＋同陸塊官方替代。
// 用法: tsx --test mcp/landmass.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { landmassOfSiteId, districtOfSiteId, campLandmass, preflightCamps, LANDMASS_ZH } from './core/landmass';
import { campsites, resolvePlace } from './core/places';
import { planHike } from './core/orchestrator';

test('Phase 3.24 陸塊推導：由官方 siteId prefix，唔係估座標', () => {
  assert.equal(landmassOfSiteId('SKW/C/307'), 'mainland'); // 猴塘溪
  assert.equal(landmassOfSiteId('SKE/C/301'), 'mainland'); // 北潭凹
  assert.equal(landmassOfSiteId('MOS/C/001'), 'mainland'); // 水浪窩
  assert.equal(landmassOfSiteId('LS/C/001'), 'lantau');    // 南山
  assert.equal(landmassOfSiteId('LN/C/027'), 'lantau');    // 牙鷹角
  assert.equal(landmassOfSiteId('PCE/C/001'), 'tungpingchau'); // 東平洲
  assert.equal(landmassOfSiteId('TLF/C/101'), 'tunglungchau'); // 東龍洲
  assert.equal(campLandmass('猴塘溪營地'), 'mainland');
  assert.equal(campLandmass('南山營地'), 'lantau');
  assert.equal(districtOfSiteId('SKW/C/307'), '西貢西');
  assert.ok(LANDMASS_ZH.lantau.includes('大嶼山'));
});

test('Phase 3.24 預檢：西貢＋大嶼山＝隔海行唔通，回 blockers＋同陸塊替代', () => {
  const r = preflightCamps(['猴塘溪營地', '南山營地']);
  assert.equal(r.ok, false, '跨陸塊要 block');
  assert.ok(r.blockers.length >= 1, '要有 blocker');
  assert.ok(r.blockers[0].includes('隔住海'), 'blocker 要講隔海');
  assert.deepEqual(r.offending, ['南山營地'], 'offending 係大嶼山嗰個');
  assert.ok(r.suggestions.length >= 2, '要有同陸塊替代');
  for (const s of r.suggestions) {
    assert.equal(campLandmass(s.camp), 'mainland', '替代必須同喺 mainland：' + s.camp);
  }
});

test('Phase 3.24 預檢：同陸塊（西貢兩營）→ok；單離島→ok；兩離島→block', () => {
  assert.equal(preflightCamps(['猴塘溪營地', '大灘營地']).ok, true, '西貢兩營 ok');
  assert.equal(preflightCamps(['猴塘溪營地', '大灘營地', '灣仔南營地']).ok, true, '西貢三營 ok');
  assert.equal(preflightCamps(['東平洲營地']).ok, true, '單離島行程合法');
  assert.equal(preflightCamps(['南山營地', '昂坪營地 (大嶼山)']).ok, true, '大嶼山兩營 ok');
  assert.equal(preflightCamps(['東平洲營地', '東龍洲營地']).ok, false, '兩離島隔海 block');
  assert.equal(preflightCamps([]).ok, true, '冇營地唔 block');
});

test('Phase 3.24 list_campsites／resolve_place 暴露 landmass／district', () => {
  const camps = campsites();
  assert.ok(camps.every(c => c.landmass && c.district), '每個營地要有 landmass＋district');
  const namShan = camps.find(c => c.name === '南山營地');
  assert.equal(namShan!.landmass, 'lantau');
  const p = resolvePlace('猴塘溪營地');
  assert.equal(p!.landmass, 'mainland');
  assert.equal(p!.district, '西貢西');
});

test('Phase 3.24 plan_hike：跨陸塊→needs_input，唔使 call BRouter', async () => {
  let calls = 0;
  const spyFetch = async () => { calls++; return { ok: true, json: async () => ({ features: [] }) }; };
  const r: any = await planHike({ camps: ['猴塘溪營地', '南山營地'], targetKm: 40 }, spyFetch as any);
  assert.equal(r.status, 'needs_input');
  assert.equal(r.ok, false);
  assert.equal(calls, 0, '預檢 block 咗，唔應該 call BRouter');
  assert.ok(r.blockers.length >= 1);
  assert.ok(r.suggestions.length >= 2);
  assert.ok(r.report.some((x: string) => x.includes('預檢')), '報告要有預檢');
});
