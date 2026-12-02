/**
 * orchestrator.ts — plan_hike：server-side 確定性策劃 loop。
 * 令「任何」MCP agent 講一句都出到真 plan：agent 只負責把句子解析成 requirements，
 * 策劃／計數／繞路／誠實報告全部由呢度做（复用 route A 嘅 analyzeRoute＋BRouter＋官方座標）。
 * 原則跟 Canvas：營地錨定每日、只守用戶約束、極少回頭路、距離靠山徑湊、報告同輸出一致。
 */
import { analyzeRoute } from '../../src/services/routeAnalysis';
import type { RouteSegment, NaismithSettings } from '../../src/types';
import { planRoute, type FetchLike, type PlanPoint } from './brouter';
import * as places from './places';

const NAISMITH: NaismithSettings = { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 };
const HM20C = { basemap: 'hm20c', tileUrl: 'https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png', credit: 'Map from Lands Department' };

export interface HikeReq { start?: string; finish?: string; camps: string[]; targetKm?: number; tolKm?: number; }
export interface NamedPoint extends PlanPoint { label: string; kind?: string; source?: string; }

const totalKm = (segs: RouteSegment[]) => analyzeRoute(segs, NAISMITH).stats.totalDistance;

function overlapFrac(a: RouteSegment, b: RouteSegment): number {
  if (!a.points.length || !b.points.length) return 0;
  let hit = 0;
  for (const p of a.points) if (b.points.some(q => places.haversineM({ lat: p.lat, lon: p.lng }, { lat: q.lat, lon: q.lng }) < 25)) hit++;
  return hit / a.points.length;
}

export async function planHike(req: HikeReq, fetchImpl?: FetchLike) {
  const report: string[] = [];
  const campPts: NamedPoint[] = (req.camps || []).map(c => {
    const p = places.resolvePlace(c);
    if (!p || p.kind !== 'campsite') throw new Error('過夜必須係 AFCD 官方營地：' + c);
    return { label: p.name, lat: p.lat, lon: p.lon, kind: p.kind, source: p.source };
  });
  if (!campPts.length) throw new Error('至少一個官方營地');
  const startP = req.start ? places.resolvePlace(req.start) : places.nearestTrailhead(campPts[0]);
  const finP = req.finish ? places.resolvePlace(req.finish) : places.nearestTrailhead(campPts[campPts.length - 1]);
  if (!startP || !finP) throw new Error('起點／終點無法解析（請用官方名或留空）');
  const start: NamedPoint = { label: startP.name, lat: startP.lat, lon: startP.lon, kind: startP.kind, source: startP.source };
  const finish: NamedPoint = { label: finP.name, lat: finP.lat, lon: finP.lon, kind: finP.kind, source: finP.source };
  report.push('骨架：' + [start.label, ...campPts.map(c => c.label), finish.label].join(' → ') + '（營地錨定每日）。');

  let skeleton: NamedPoint[] = [start, ...campPts, finish];
  let { segments, legMeta } = await planRoute(skeleton, fetchImpl);
  let km = totalKm(segments);
  const target = req.targetKm, tol = req.tolKm ?? 2;

  // 太短 → 用官方山徑點貪心加長（真實 BRouter 計 addKm），bounded ≤4 插點、每輪只評 ≤6 候選
  if (target && km < target - tol) {
    const pool = places.shapingCandidates();
    for (let round = 0; round < 4 && km < target - tol; round++) {
      const used = new Set(skeleton.map(s => s.label));
      let best: { idx: number; pt: NamedPoint; add: number } | null = null;
      let evaluated = 0;
      for (let i = 0; i < skeleton.length - 1 && evaluated < 6; i++) {
        const mid = { lat: (skeleton[i].lat + skeleton[i + 1].lat) / 2, lon: (skeleton[i].lon + skeleton[i + 1].lon) / 2 };
        const near = pool.filter(c => !used.has(c.name)).map(c => ({ c, d: places.haversineM(mid, c) })).sort((a, b) => a.d - b.d).slice(0, 3);
        for (const { c } of near) {
          if (evaluated >= 6) break; evaluated++;
          const base = totalKm(segments[i] ? [segments[i]] : []);
          const det = await planRoute([skeleton[i], c, skeleton[i + 1]], fetchImpl);
          if (!det.legMeta.every(m => m.snapped)) continue;
          const add = totalKm(det.segments) - base;
          if (add > 0.2 && (!best || add < best.add)) best = { idx: i, pt: { label: c.name, lat: c.lat, lon: c.lon, kind: c.kind, source: c.source }, add };
        }
      }
      if (!best) break;
      skeleton.splice(best.idx + 1, 0, best.pt);
      ({ segments, legMeta } = await planRoute(skeleton, fetchImpl));
      km = totalKm(segments);
      report.push('加長：插 ' + best.pt.label + '（+' + best.add.toFixed(1) + ' km，真實山徑）。');
    }
  }

  // 每日（營地錨定）：按营 label 喺最终 skeleton 嘅位置切段
  const bounds = [0];
  for (const c of campPts) bounds.push(skeleton.findIndex(s => s.label === c.label));
  bounds.push(skeleton.length - 1);
  const days = [];
  for (let d = 0; d < bounds.length - 1; d++) {
    const legSlice = segments.slice(bounds[d], bounds[d + 1]);
    const st = analyzeRoute(legSlice, NAISMITH).stats;
    days.push({ day: d + 1, from: skeleton[bounds[d]].label, to: skeleton[bounds[d + 1]].label, distanceKm: +st.totalDistance.toFixed(2), ascentM: st.totalAscent, descentM: st.totalDescent, minutes: Math.round(st.estimatedMovingMinutes) });
  }

  // 回頭路偵測（誠實報告；真掘頭例外）
  for (let i = 0; i < segments.length - 1; i++) {
    if (legMeta[i].snapped && legMeta[i + 1].snapped && overlapFrac(segments[i], segments[i + 1]) > 0.6) {
      report.push('注意：' + skeleton[i + 1].label + ' 似掘頭原路來回；如非必須，建議加回程 CP 閉合環線。');
    }
  }
  const unsnapped = legMeta.filter(m => !m.snapped).length;
  if (unsnapped) report.push('✗ 有 ' + unsnapped + ' 段貼唔到山徑（直線備援）——不可用，請改 CP。');
  const stats = analyzeRoute(segments, NAISMITH).stats;
  report.push('真實總距離 ' + stats.totalDistance.toFixed(2) + ' km（目標 ' + (target ?? '無') + '）；報告同輸出一致。');

  const geojson = { type: 'FeatureCollection', features: [
    ...segments.map(s => ({ type: 'Feature', properties: { mode: s.mode }, geometry: { type: 'LineString', coordinates: s.points.map(p => [p.lng, p.lat]) } })),
    ...skeleton.map(s => ({ type: 'Feature', properties: { label: s.label }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })),
  ] };
  const itinerary = days.map(d => '第' + d.day + '日 ' + d.from + '→' + d.to + '：' + d.distanceKm + ' km／爬升 ' + d.ascentM + ' m／約 ' + d.minutes + ' 分鐘').join('\n');

  return {
    ok: unsnapped === 0,
    plan: { start, camps: campPts, finish, skeleton },
    total: { distanceKm: +stats.totalDistance.toFixed(2), ascentM: stats.totalAscent, descentM: stats.totalDescent, minutes: Math.round(stats.estimatedMovingMinutes) },
    days, itinerary, report, geojson, map: HM20C,
  };
}
