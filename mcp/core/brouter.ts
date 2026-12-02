/**
 * brouter.ts — headless BRouter client（hiking-mountain），复用 route A 嘅 profile／chunk 語義。
 * 每 leg 一個 2-anchor 請求；concurrency 4；失敗→straight（snapped=false，誠實標記）。
 * fetch 可注入，測試唔使真網絡。
 */
import type { RouteSegment, RoutePoint } from '../../src/types';
import { haversineM } from './places';

const BROUTER = 'https://brouter.de/brouter';
export type FetchLike = (url: string, init?: any) => Promise<any>;
export interface LegMeta { snapped: boolean; }
export interface PlanPoint { lat: number; lon: number; label?: string; }

function segFromCoords(id: string, coords: Array<{ lat: number; lng: number; ele: number }>, mode: 'auto' | 'straight'): RouteSegment {
  let cum = 0, asc = 0, desc = 0;
  const points: RoutePoint[] = coords.map((c, i) => {
    if (i > 0) {
      cum += haversineM({ lat: coords[i - 1].lat, lon: coords[i - 1].lng }, { lat: c.lat, lon: c.lng }) / 1000;
      const d = c.ele - coords[i - 1].ele;
      if (d > 0) asc += d; else desc += -d;
    }
    return { lat: c.lat, lng: c.lng, elevation: c.ele, distanceFromStart: +cum.toFixed(3) };
  });
  return { id, points, mode, distance: +cum.toFixed(3), ascent: Math.round(asc), descent: Math.round(desc) };
}

async function leg(from: PlanPoint, to: PlanPoint, i: number, fetchImpl: FetchLike): Promise<{ segment: RouteSegment; snapped: boolean }> {
  try {
    const url = `${BROUTER}?lonlats=${from.lon.toFixed(6)},${from.lat.toFixed(6)}|${to.lon.toFixed(6)},${to.lat.toFixed(6)}&profile=hiking-mountain&alternativeidx=0&format=geojson`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('BRouter HTTP ' + res.status);
    const gj = await res.json();
    const raw = gj?.features?.[0]?.geometry?.coordinates as [number, number, number][] | undefined;
    if (!raw || raw.length < 2) throw new Error('no feature');
    const coords = raw.map(([lng, lat, ele]) => ({ lat, lng, ele: ele ?? 0 }));
    return { segment: segFromCoords('leg' + i, coords, 'auto'), snapped: true };
  } catch {
    const coords = [{ lat: from.lat, lng: from.lon, ele: 0 }, { lat: to.lat, lng: to.lon, ele: 0 }];
    return { segment: segFromCoords('leg' + i, coords, 'straight'), snapped: false };
  }
}

export async function planRoute(points: PlanPoint[], fetchImpl: FetchLike = fetch as any): Promise<{ segments: RouteSegment[]; legMeta: LegMeta[] }> {
  if (points.length < 2) throw new Error('planRoute 需要至少 2 個點');
  const n = points.length - 1;
  const results: Array<{ segment: RouteSegment; snapped: boolean }> = new Array(n);
  let idx = 0;
  const worker = async () => { while (idx < n) { const i = idx++; results[i] = await leg(points[i], points[i + 1], i, fetchImpl); } };
  await Promise.all(Array.from({ length: Math.min(4, n) }, () => worker()));
  return { segments: results.map(r => r.segment), legMeta: results.map(r => ({ snapped: r.snapped })) };
}
