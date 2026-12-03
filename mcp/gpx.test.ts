// Phase 3.24 測試：GPX 抄路線——deterministic parse＋Douglas-Peucker 簡化＋HK 過濾＋骨架。
// 用法: tsx --test mcp/gpx.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGpx, douglasPeucker, simplifyTrack, gpxToSkeleton, inHK } from './core/gpx';

const trk = (pts: Array<[number, number]>) =>
  `<?xml version="1.0"?><gpx><trk><name>測試徑</name><trkseg>` +
  pts.map(([lat, lon]) => `<trkpt lat="${lat}" lon="${lon}"><ele>50</ele></trkpt>`).join('') +
  `</trkseg></trk></gpx>`;

test('Phase 3.24 parseGpx：trkpt／rtept／wpt＋ele／name，自閉合都食', () => {
  const xml = `<gpx>
    <wpt lat="22.40" lon="114.32"><name>起點</name></wpt>
    <trk><trkseg><trkpt lat="22.41" lon="114.33"><ele>120</ele></trkpt><trkpt lat="22.42" lon="114.34"/></trkseg></trk>
    <rte><rtept lat="22.43" lon="114.35"/></rte>
  </gpx>`;
  const pts = parseGpx(xml);
  assert.equal(pts.length, 4, 'wpt＋2 trkpt＋rtept');
  assert.equal(pts[0].name, '起點');
  assert.equal(pts[1].ele, 120);
  assert.ok(Math.abs(pts[2].lat - 22.42) < 1e-9, '自閉合 trkpt');
  assert.equal(parseGpx('').length, 0);
  assert.equal(parseGpx('<gpx><trkpt lat="bad" lon="x"/></gpx>').length, 0, '非法座標跳過');
});

test('Phase 3.24 Douglas-Peucker：直線冗餘點移除，彎位保留', () => {
  const line = [ { lat: 22.40, lon: 114.30 }, { lat: 22.401, lon: 114.301 }, { lat: 22.402, lon: 114.302 }, { lat: 22.41, lon: 114.31 } ];
  const simp = douglasPeucker(line, 0.001);
  assert.equal(simp.length, 2, '近直線→淨係首尾');
  const bend = [ { lat: 22.40, lon: 114.30 }, { lat: 22.45, lon: 114.30 }, { lat: 22.40, lon: 114.35 } ];
  assert.equal(douglasPeucker(bend, 0.001).length, 3, '顯著彎位保留');
});

test('Phase 3.24 simplifyTrack：簡化到 ≤ maxPoints，保留首尾', () => {
  const pts = Array.from({ length: 200 }, (_, i) => ({ lat: 22.40 + i * 0.0005, lon: 114.30 + (i % 7) * 0.0004 }));
  const out = simplifyTrack(pts, 15);
  assert.ok(out.length <= 15, '≤ maxPoints');
  assert.deepEqual(out[0], pts[0], '保留起點');
  assert.deepEqual(out[out.length - 1], pts[pts.length - 1], '保留終點');
  assert.equal(simplifyTrack(pts.slice(0, 5), 15).length, 5, '少過 maxPoints 原樣');
});

test('Phase 3.24 gpxToSkeleton：HK 過濾＋骨架標籤＋outOfHK 誠實', () => {
  const sk = gpxToSkeleton(trk([[22.40, 114.32], [22.41, 114.33], [22.42, 114.34]]), 20);
  assert.equal(sk.keptCount, 3);
  assert.equal(sk.outOfHK, 0);
  assert.equal(sk.points[0].label, 'GPX 起點');
  assert.equal(sk.points[2].label, 'GPX 終點');
  assert.equal(sk.name, '測試徑');
  // 混入 HK 範圍外點 → 過濾＋誠實標記
  const mixed = gpxToSkeleton(trk([[22.40, 114.32], [25.00, 120.00], [22.42, 114.34]]), 20);
  assert.equal(mixed.outOfHK, 1, 'HK 外點要標記');
  assert.ok(mixed.points.every(p => inHK(p)), '骨架全部喺 HK');
});
