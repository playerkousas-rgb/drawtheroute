// Phase 3.24 Canvas 測試：陸塊預檢＋GPX 抄路線＋對話協議＋search/model 升級。
// 用法: node --test scripts/canvas_leader.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../canvas-app.html', import.meta.url), 'utf8');

// 抽出 Phase 3.24 helper block，注入 GAZETTEER／HK_BOUNDS／haversineM 後運行。
function loadHelpers() {
  const gaz = html.match(/const GAZETTEER = (\[[\s\S]*?\]);/)[1];
  const hkb = html.match(/const HK_BOUNDS=(\{[^}]*\});/)[1];
  const hav = html.slice(html.indexOf('function haversineM('), html.indexOf('\n', html.indexOf('function haversineM(')));
  const block = html.slice(html.indexOf('const LANDMASS_ZH'), html.indexOf('/* ═══════════════ Phase 3.14'));
  const fn = new Function('const GAZETTEER=' + gaz + ';const HK_BOUNDS=' + hkb + ';' + hav + ';' + block +
    ';return {preflightCampsJS,campLandmassJS,landmassOfSiteId,districtOfSiteId,gpxToSkeletonJS,parseGpxJS,simplifyTrackJS,normalizeLeaderEnvelope,LANDMASS_ZH};');
  return fn();
}

test('Canvas 3.24 陸塊預檢：西貢＋大嶼山→block＋同陸塊替代；同陸塊→ok', () => {
  const { preflightCampsJS, campLandmassJS, landmassOfSiteId } = loadHelpers();
  assert.equal(landmassOfSiteId('SKW/C/307'), 'mainland');
  assert.equal(landmassOfSiteId('LS/C/001'), 'lantau');
  assert.equal(campLandmassJS('猴塘溪營地'), 'mainland');
  const bad = preflightCampsJS(['猴塘溪營地', '南山營地']);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.offending, ['南山營地']);
  assert.ok(bad.suggestions.length >= 2);
  for (const s of bad.suggestions) assert.equal(campLandmassJS(s.camp), 'mainland', '替代同陸塊：' + s.camp);
  assert.equal(preflightCampsJS(['猴塘溪營地', '大灘營地']).ok, true);
  assert.equal(preflightCampsJS(['東平洲營地']).ok, true, '單離島合法');
});

test('Canvas 3.24 GPX：parse＋簡化＋HK 過濾＋骨架（同 MCP 一致）', () => {
  const { gpxToSkeletonJS, parseGpxJS, simplifyTrackJS } = loadHelpers();
  const xml = '<gpx><trk><name>麥徑</name><trkseg>' +
    '<trkpt lat="22.40" lon="114.32"/><trkpt lat="22.41" lon="114.33"/><trkpt lat="22.42" lon="114.34"/>' +
    '</trkseg></trk></gpx>';
  assert.equal(parseGpxJS(xml).length, 3);
  const sk = gpxToSkeletonJS(xml, 20);
  assert.equal(sk.keptCount, 3);
  assert.equal(sk.points[0].label, 'GPX 起點');
  assert.equal(sk.points[2].label, 'GPX 終點');
  assert.equal(sk.name, '麥徑');
  const pts = Array.from({ length: 100 }, (_, i) => ({ lat: 22.4 + i * 0.0005, lon: 114.3 + (i % 5) * 0.0004 }));
  assert.ok(simplifyTrackJS(pts, 12).length <= 12);
});

test('Canvas 3.24 對話協議：plan／clarify／infeasible／legacy／error', () => {
  const { normalizeLeaderEnvelope } = loadHelpers();
  const plan = { start: { label: 'A' }, waypoints: [{ label: 'B', role: 'finish' }], report: 'r' };
  assert.equal(normalizeLeaderEnvelope({ verdict: 'ok', plan, say: 's' }).verdict, 'ok');
  assert.equal(normalizeLeaderEnvelope({ verdict: 'ok', plan }).plan, plan);
  assert.equal(normalizeLeaderEnvelope(plan).verdict, 'ok', 'legacy top-level plan 兼容');
  const inf = normalizeLeaderEnvelope({ verdict: 'infeasible', say: '行唔通', suggest: [{ camp: '大灘營地', why: '同陸塊' }] });
  assert.equal(inf.verdict, 'infeasible');
  assert.equal(inf.plan, null);
  assert.equal(inf.suggest[0].camp, '大灘營地');
  assert.equal(normalizeLeaderEnvelope({ verdict: 'clarify', ask: '你想?' }).verdict, 'clarify');
  assert.equal(normalizeLeaderEnvelope(null).verdict, 'error');
});

test('Canvas 3.24 接線：chat／GPX panel＋search tools＋model 升級＋預檢對話＋版本', () => {
  assert.ok(html.includes('id="chatPanel"'), '要有領隊對話面板');
  assert.ok(html.includes('id="gpxPanel"'), '要有 GPX 抄路線面板');
  assert.ok(html.includes('id="btnLeaderChat"'), '要有同領隊傾掣');
  assert.ok(html.includes('google_search'), '要開 google_search');
  assert.ok(html.includes('url_context'), '要開 url_context');
  assert.ok(html.includes("GEMINI_MODEL='gemini-2.5-flash'"), 'model 要升級（2.0-flash 退役）');
  assert.ok(!html.includes('gemini-2.0-flash:generateContent'), '唔再用退役 2.0-flash');
  assert.ok(html.includes('你個計劃行唔通'), '預檢要識講「行唔通」');
  assert.ok(html.includes('preflightCampsJS(built.form.camps)'), 'runAiPlan 要做陸塊預檢');
  assert.ok(html.includes('leaderContents'), '要 multi-turn 對話');
  assert.ok(html.includes('function importGpx('), '要有 GPX 匯入');
  assert.ok(html.includes('function gpxToAi('), '要有 GPX 交 AI 改');
  assert.ok(html.includes('v3.24'), '版本 v3.24');
  // GEN_RULES 輸出協議＋預檢＋上網＋抄路線
  assert.ok(html.includes('【輸出協議】'), 'GEN_RULES 要有輸出協議');
  assert.ok(html.includes('【預檢】'), 'GEN_RULES 要有預檢');
  assert.ok(html.includes('【上網】'), 'GEN_RULES 要有上網');
  assert.ok(html.includes('【抄路線】'), 'GEN_RULES 要有抄路線');
});
