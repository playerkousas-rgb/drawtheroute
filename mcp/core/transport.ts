/**
 * transport.ts — 官方運輸網絡 reverse query（Phase 3.23）。
 * 領隊「反過來想」：俾一個營地＋目標里數，反查邊個官方交通站（巴士／小巴／鐵路）
 * 距離營地約 X km（真實 BRouter 山徑距，唔係直線估）。
 * 數據源：運輸署／巴士公司開放數據（KMB／CTB／LWB stop API、TD GMB、MTR），篩選貼近官方山徑錨點。
 * 唔係手砌候選；urban 站靠「貼路＋距離範圍」自動濾走。
 */
import { haversineM, transportStops, transportKindZh, type TransportPlace } from './places';
import { planRoute, type FetchLike } from './brouter';

export interface ReverseHit { name: string; lat: number; lon: number; transportKind: string; routes?: string[]; straightKm: number; trailKm: number; snapped: boolean; deltaKm: number; source: string; }

/**
 * Reverse query：camp→交通站 真實山徑距 ≈ targetKm。
 * 先用直線帶預篩（山徑距≥直線），揀最接近目標帶嘅 top N，再逐個 BRouter 計真實距。
 * bounded：最多 limit 個候選、concurrency 4。回傳按 |真實距−目標| 排序（snapped 優先）。
 */
export async function transportAtDistance(camp: { lat: number; lon: number }, targetKm: number, fetchImpl?: FetchLike, limit = 8): Promise<ReverseHit[]> {
  if (!(targetKm > 0)) return [];
  const cands = transportStops()
    .map(s => ({ s, d: haversineM(camp, s) / 1000 }))
    .filter(x => x.d <= targetKm * 1.15 && x.d >= Math.max(0.5, targetKm * 0.2))
    .sort((a, b) => Math.abs(a.d - targetKm * 0.7) - Math.abs(b.d - targetKm * 0.7))
    .slice(0, limit);
  const hits: ReverseHit[] = [];
  let idx = 0;
  const worker = async () => {
    while (idx < cands.length) {
      const { s, d } = cands[idx++];
      try {
        const r = await planRoute([camp, { lat: s.lat, lon: s.lon }], fetchImpl);
        const km = r.segments.reduce((a, seg) => a + seg.distance, 0);
        const snapped = r.legMeta.every(m => m.snapped);
        hits.push({ name: s.n, lat: s.lat, lon: s.lon, transportKind: s.k, routes: s.r, straightKm: +d.toFixed(2), trailKm: +km.toFixed(2), snapped, deltaKm: +Math.abs(km - targetKm).toFixed(2), source: '運輸署／巴士公司開放數據（' + transportKindZh(s.k) + '）' });
      } catch { /* 單個候選失敗 → 跳過 */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, cands.length) }, () => worker()));
  hits.sort((a, b) => (Number(b.snapped) - Number(a.snapped)) || (a.deltaKm - b.deltaKm));
  return hits;
}

/** 揀最接近目標里數、貼到山徑嘅交通站做當日端點。 */
export async function pickTransportAtDistance(camp: { lat: number; lon: number }, targetKm: number, fetchImpl?: FetchLike): Promise<ReverseHit | null> {
  const hits = await transportAtDistance(camp, targetKm, fetchImpl);
  return hits.find(h => h.snapped) || hits[0] || null;
}

export type { TransportPlace };
