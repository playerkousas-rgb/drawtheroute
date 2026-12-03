/**
 * orchestrator.ts — plan_hike：server-side 確定性策劃 loop（Phase 3.23 領隊操作系統）。
 * 令「任何」MCP agent 講一句都出到真 plan：agent 只負責把句子解析成 requirements，
 * 策劃／計數／繞路／誠實報告全部由呢度做（复用 route A 嘅 analyzeRoute＋BRouter＋官方座標）。
 *
 * 領隊 SOP（reverse day-budget）：
 *  1. 營地錨定夜次（只准 AFCD 官方）。
 *  2. 起終點留空＋有目標里數 → reverse query：D1/D3 目標里數反查官方交通站（真實山徑距）。
 *  3. 環線日＝總距 − D1 − D3（相鄰營地中間日做環線）；太短用官方山徑 CP 加長（只加中間日）。
 *  4. 日照硬閘：日出起步、天黑前−buffer 到營；純步行時間（全程負重）必须 fit 窗口。
 *  5. 階段 B：路線定咗先喺路程表標注小休／午餐，再核一次天黑前到營。
 *  只守用戶約束；唔發明約束；報告同輸出一致。
 */
import { analyzeRoute } from '../../src/services/routeAnalysis';
import type { RouteSegment, NaismithSettings } from '../../src/types';
import { planRoute, type FetchLike, type PlanPoint } from './brouter';
import * as places from './places';
import { pickTransportAtDistance } from './transport';
import { daylightWindow, fitsDaylight, hhmm, type DaylightWindow } from './daylight';
import { buildDaySchedule, type DaySchedule, type SchedLeg } from './itinerary';
import { preflightCamps, LANDMASS_ZH } from './landmass';

const NAISMITH: NaismithSettings = { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 };
const HM20C = { basemap: 'hm20c', tileUrl: 'https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png', credit: 'Map from Lands Department' };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export interface HikeReq {
  start?: string; finish?: string; camps: string[]; targetKm?: number; tolKm?: number;
  date?: string; day1Km?: number; dayLastKm?: number; bufferMin?: number; startMin?: number;
}
export interface NamedPoint extends PlanPoint { label: string; kind?: string; source?: string; routes?: string[]; }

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

  // ── Phase 3.24 預檢（識預判）：相連營地必須同一連接陸塊；隔海→即刻 needs_input，唔使 call BRouter ──
  const pre = preflightCamps(campPts.map(c => c.label));
  if (!pre.ok) {
    return {
      ok: false, status: 'needs_input' as const,
      blockers: pre.blockers, suggestions: pre.suggestions, camps: pre.camps,
      report: [
        '預檢（唔使計路）：' + pre.blockers.join('；') + '。',
        '建議改一個營地（同陸塊官方營地）：' + pre.suggestions.map(s => s.camp + '（' + s.district + '）').join('、') + '。',
        '領隊意見：用戶嘅計劃行唔通——請用戶揀一個替代營地，或明確 override 先至照計（引擎仍會誠實把關）。',
      ],
    };
  }

  const target = req.targetKm, tol = req.tolKm ?? 2;
  const window: DaylightWindow = daylightWindow({ date: req.date, bufferMin: req.bufferMin, startMin: req.startMin });

  // ── 起終點：用戶優先；留空＋有目標 → reverse day-budget 反查官方交通站 ──
  const toNamed = (p: places.Place | { name: string; lat: number; lon: number; kind?: string; source?: string; routes?: string[] }): NamedPoint =>
    ({ label: p.name, lat: p.lat, lon: p.lon, kind: p.kind, source: p.source, routes: (p as any).routes });
  let start: NamedPoint, finish: NamedPoint;
  if (req.start) { const p = places.resolvePlace(req.start); if (!p) throw new Error('起點無法解析：' + req.start); start = toNamed(p); }
  else if (target) {
    const d1 = req.day1Km ?? clamp(target * 0.32, 6, 15);
    const hit = await pickTransportAtDistance(campPts[0], d1, fetchImpl);
    if (hit) { start = { label: hit.name, lat: hit.lat, lon: hit.lon, kind: 'transport', source: hit.source, routes: hit.routes }; report.push('Reverse D1：' + campPts[0].label + ' → ' + hit.name + '（' + (hit.routes?.join('/') || hit.transportKind) + '）目標 ' + d1.toFixed(1) + ' km，真實山徑 ' + hit.trailKm + ' km。'); }
    else { start = toNamed(places.nearestTransport(campPts[0])!); report.push('D1 起點：' + start.label + '（最近官方交通站；reverse 冇貼路候選）。'); }
  } else { start = toNamed(places.nearestTransport(campPts[0])!); }
  if (req.finish) { const p = places.resolvePlace(req.finish); if (!p) throw new Error('終點無法解析：' + req.finish); finish = toNamed(p); }
  else if (target) {
    const dl = req.dayLastKm ?? clamp(target * 0.25, 5, 12);
    const hit = await pickTransportAtDistance(campPts[campPts.length - 1], dl, fetchImpl);
    if (hit) { finish = { label: hit.name, lat: hit.lat, lon: hit.lon, kind: 'transport', source: hit.source, routes: hit.routes }; report.push('Reverse D' + (campPts.length + 1) + '：' + campPts[campPts.length - 1].label + ' → ' + hit.name + '（' + (hit.routes?.join('/') || hit.transportKind) + '）目標 ' + dl.toFixed(1) + ' km，真實山徑 ' + hit.trailKm + ' km。'); }
    else { finish = toNamed(places.nearestTransport(campPts[campPts.length - 1])!); report.push('最後日起點：' + finish.label + '（最近官方交通站）。'); }
  } else { finish = toNamed(places.nearestTransport(campPts[campPts.length - 1])!); }
  report.push('骨架：' + [start.label, ...campPts.map(c => c.label), finish.label].join(' → ') + '（營地錨定每日）。');
  report.push('陸塊預檢：' + pre.camps.map(c => c.name + '（' + (LANDMASS_ZH[c.landmass] || c.landmass) + '）').join('、') + '——同一連接山徑網絡，可行。');
  report.push('日照窗口（' + window.date + '）：' + hhmm(window.startMin) + ' 起步 → ' + hhmm(window.endMin) + ' 前到營（日落 ' + hhmm(window.sunsetMin) + ' − ' + window.bufferMin + ' 分鐘延誤 buffer）；全程負重自攜、唔寄放裝備。');

  let skeleton: NamedPoint[] = [start, ...campPts, finish];
  let { segments, legMeta } = await planRoute(skeleton, fetchImpl);
  let km = totalKm(segments);

  // 太短 → 官方山徑點加長；有 ≥2 營地時只加中間日（環線／轉場），唔郁 D1/D3 reverse 預算
  if (target && km < target - tol) {
    const pool = places.shapingCandidates();
    const firstCampIdx = 1, lastCampIdx = skeleton.length - 2; // 初始骨架 [start,camps...,finish]
    for (let round = 0; round < 4 && km < target - tol; round++) {
      const used = new Set(skeleton.map(s => s.label));
      let best: { idx: number; pt: NamedPoint; add: number } | null = null;
      let evaluated = 0;
      const lo = campPts.length >= 2 ? firstCampIdx : 0;
      const hi = campPts.length >= 2 ? lastCampIdx : skeleton.length - 1;
      for (let i = lo; i < hi && evaluated < 6; i++) {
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
      report.push('加長（中間日）：插 ' + best.pt.label + '（+' + best.add.toFixed(1) + ' km，真實山徑）。');
    }
  }

  // 每日（營地錨定）
  const bounds = [0];
  for (const c of campPts) bounds.push(skeleton.findIndex(s => s.label === c.label));
  bounds.push(skeleton.length - 1);
  const days: any[] = [];
  const schedules: DaySchedule[] = [];
  let daylightOk = true;
  for (let d = 0; d < bounds.length - 1; d++) {
    const legSlice = segments.slice(bounds[d], bounds[d + 1]);
    const st = analyzeRoute(legSlice, NAISMITH).stats;
    const minutes = Math.round(st.estimatedTime);
    const fit = fitsDaylight(minutes, window);
    if (!fit) daylightOk = false;
    const schedLegs: SchedLeg[] = [];
    for (let i = bounds[d]; i < bounds[d + 1]; i++) {
      const lm = Math.round(analyzeRoute([segments[i]], NAISMITH).stats.estimatedTime);
      schedLegs.push({ from: skeleton[i].label, to: skeleton[i + 1].label, minutes: lm });
    }
    const isLast = d === bounds.length - 2;
    const sched = buildDaySchedule(d + 1, schedLegs, window, isLast ? { finishLabel: finish.label } : {});
    schedules.push(sched);
    days.push({ day: d + 1, from: skeleton[bounds[d]].label, to: skeleton[bounds[d + 1]].label, distanceKm: +st.totalDistance.toFixed(2), ascentM: st.totalAscent, descentM: st.totalDescent, minutes, daylightFit: fit, schedule: sched });
    if (!fit) report.push('✗ 第' + (d + 1) + '日步行 ' + minutes + ' 分鐘超出日照窗口 ' + window.availableMin + ' 分鐘——不合格，請縮短該日或換交通點。');
    else if (!sched.fit) report.push('⚠ 第' + (d + 1) + '日加小休／午餐後 ' + sched.arrive + ' 到，超日落 buffer——呢日太緊，建議減小休。');
  }

  // 回頭路偵測
  for (let i = 0; i < segments.length - 1; i++) {
    if (legMeta[i].snapped && legMeta[i + 1].snapped && overlapFrac(segments[i], segments[i + 1]) > 0.6) {
      report.push('注意：' + skeleton[i + 1].label + ' 似掘頭原路來回；如非必須，建議加回程 CP 閉合環線。');
    }
  }
  const unsnapped = legMeta.filter(m => !m.snapped).length;
  if (unsnapped) report.push('✗ 有 ' + unsnapped + ' 段貼唔到山徑（直線備援）——不可用，請改 CP。');
  const stats = analyzeRoute(segments, NAISMITH).stats;
  report.push('真實總距離 ' + stats.totalDistance.toFixed(2) + ' km（目標 ' + (target ?? '無') + '）；報告同輸出一致。');
  report.push('交通物流：起點 ' + start.label + (start.routes?.length ? '（' + start.routes.join('/') + '）' : '') + '；終點 ' + finish.label + (finish.routes?.length ? '（' + finish.routes.join('/') + '）' : '') + '——尾班車請查營辦商。');

  const geojson = { type: 'FeatureCollection', features: [
    ...segments.map(s => ({ type: 'Feature', properties: { mode: s.mode }, geometry: { type: 'LineString', coordinates: s.points.map(p => [p.lng, p.lat]) } })),
    ...skeleton.map(s => ({ type: 'Feature', properties: { label: s.label }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })),
  ] };
  const itinerary = days.map(d => '第' + d.day + '日 ' + d.from + '→' + d.to + '：' + d.distanceKm + ' km／爬升 ' + d.ascentM + ' m／約 ' + d.minutes + ' 分鐘（' + d.schedule.start + '→' + d.schedule.arrive + '）').join('\n');

  return {
    ok: unsnapped === 0 && daylightOk,
    plan: { start, camps: campPts, finish, skeleton },
    total: { distanceKm: +stats.totalDistance.toFixed(2), ascentM: stats.totalAscent, descentM: stats.totalDescent, minutes: Math.round(stats.estimatedTime) },
    daylight: { date: window.date, start: hhmm(window.startMin), end: hhmm(window.endMin), availableMin: window.availableMin, ok: daylightOk },
    days, schedules, itinerary, report, geojson, map: HM20C,
  };
}
