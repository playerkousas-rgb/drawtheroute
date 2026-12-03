/**
 * places.ts — MCP 官方座標解析（單一真相源 = canvas-app.html 抽出嘅 official.json）。
 * 永不 AI 估座標：只回 gazetteer／三角網測站／標距柱 官方／已核實座標。
 * 名稱正規化跟 Canvas 3.20（剝括號＋suffix＋前綴匹配），兩條路線行為一致。
 */
import data from '../data/official.json';
import { landmassOfSiteId, districtOfSiteId, LANDMASS_ZH } from './landmass';

export interface Place { name: string; lat: number; lon: number; kind: string; source: string; nameEn?: string; landmass?: string; district?: string; }
const GAZ = (data as any).GAZETTEER as any[];
const TRIG = (data as any).TRIG_DATA as any[];
const TRIG_ZH = (data as any).TRIG_ZH as Record<string, string>;
const DP = (data as any).DP_DATA as any[];
const TRAILS = (data as any).DP_TRAILS as string[];
const TRANSPORT = ((data as any).TRANSPORT_DATA || []) as Array<{ n: string; lat: number; lon: number; k: string; r?: string[] }>;

const TRANSPORT_KIND_ZH: Record<string, string> = { bus: '巴士', minibus: '專線小巴', rail: '鐵路', ferry: '渡輪' };
export function transportKindZh(k: string): string { return TRANSPORT_KIND_ZH[k] || k; }
export function transportStops() { return TRANSPORT; }
function normTransport(s: string): string {
  return String(s || '').replace(/[（(][^）)]*[）)]/g, '').replace(/\s*\([A-Z]{2}\d{3}\)\s*$/, '').replace(/(巴士總站|巴士站|小巴站|總站|站)$/, '').trim();
}
export interface TransportPlace extends Place { routes?: string[]; transportKind?: string; }
/** 官方交通站（巴士／小巴／鐵路）精確解析——起終點可以係真實乘車點，唔再係手砌徑口。 */
export function findTransport(label: string): TransportPlace | null {
  const l = String(label || '').trim(); if (!l) return null;
  const base = normTransport(l), lower = l.toLowerCase();
  const hit = TRANSPORT.find(s => s.n === l || s.n === base || normTransport(s.n) === base || s.n.toLowerCase() === lower);
  if (!hit) return null;
  return { name: hit.n, lat: hit.lat, lon: hit.lon, kind: 'transport', source: '運輸署／巴士公司開放數據（' + transportKindZh(hit.k) + '）', routes: hit.r, transportKind: hit.k };
}
/** 最近官方交通站（任何 mode）——起終點留空 fallback。 */
export function nearestTransport(c: { lat: number; lon: number }): TransportPlace | null {
  let best: typeof TRANSPORT[number] | null = null, bd = Infinity;
  for (const s of TRANSPORT) { const d = haversineM(c, s); if (d < bd) { bd = d; best = s; } }
  if (!best) return null;
  return { name: best.n, lat: best.lat, lon: best.lon, kind: 'transport', source: '運輸署／巴士公司開放數據（' + transportKindZh(best.k) + '）', routes: best.r, transportKind: best.k };
}

export function haversineM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function normPlaceLabel(l: string): string {
  return String(l || '').replace(/[（(][^）)]*[）)]/g, '').replace(/(巴士總站|巴士站|渡輪碼頭|碼頭|營地|村)$/, '').trim();
}

export function findPlaceExact(label: string): Place | null {
  const l = String(label || '').trim(); if (!l) return null;
  const lower = l.toLowerCase(), base = normPlaceLabel(l), baseLower = base.toLowerCase();
  const hit = GAZ.find(p => {
    const pb = p.name.replace(/營地$/, '');
    return p.name === l || pb === l || (p.nameEn || '').toLowerCase() === lower || (p.aliases || []).some((a: string) => a === l)
      || p.name === base || pb === base || (p.nameEn || '').toLowerCase() === baseLower || (p.aliases || []).some((a: string) => a === base)
      || (pb.length >= 2 && base.length > pb.length && base.startsWith(pb));
  });
  return hit ? { name: hit.name, lat: hit.lat, lon: hit.lon, kind: hit.kind, source: hit.source, nameEn: hit.nameEn, landmass: landmassOfSiteId(hit.siteId), district: districtOfSiteId(hit.siteId) } : null;
}

export function findTrig(label: string): Place | null {
  const l = String(label || '').trim(); if (!l) return null;
  const noMatch = l.match(/(\d+(?:\.\d+)?)/);
  const lower = l.toLowerCase();
  const hit = TRIG.find(r => {
    const no = String(r[0]);
    return (noMatch && no === noMatch[1]) || r[1].toLowerCase() === lower || (TRIG_ZH[no] && l.includes(TRIG_ZH[no])) || lower.includes(r[1].toLowerCase());
  });
  if (!hit) return null;
  const zh = TRIG_ZH[String(hit[0])];
  return { name: (zh ? zh + ' ' : '') + hit[1] + '（三角網測站 ' + hit[0] + '）', lat: hit[2], lon: hit[3], kind: 'trig', source: '地政總署官方（三角網測站）' };
}

export function findDP(label: string): Place | null {
  const l = String(label || '').trim().toUpperCase(); if (!l) return null;
  const m = l.match(/([A-Z]{1,2}\d{3,4})/);
  const code = m ? m[1] : l;
  const hit = DP.find(r => r[0] === code);
  if (!hit) return null;
  return { name: hit[0] + ' 標距柱', lat: hit[1], lon: hit[2], kind: 'dp', source: 'AFCD官方（標距柱）' };
}

export function resolvePlace(label: string): Place | null {
  return findPlaceExact(label) || findTrig(label) || findDP(label) || findTransport(label);
}

export function campsites(): Place[] {
  return GAZ.filter(p => p.kind === 'campsite').map(p => ({ name: p.name, lat: p.lat, lon: p.lon, kind: p.kind, source: p.source, landmass: landmassOfSiteId(p.siteId), district: districtOfSiteId(p.siteId) }));
}
export { LANDMASS_ZH };

/** 起終點留空時：揀最近营嘅官方交通站（巴士／小巴／鐵路）；冇運輸數據先退回 gazetteer 徑口／碼頭。 */
export function nearestTrailhead(c: { lat: number; lon: number }): Place | null {
  const t = nearestTransport(c);
  if (t) return t;
  const cands = GAZ.filter(p => p.kind === 'trailhead' || p.kind === 'pier');
  let best: any = null, bd = Infinity;
  for (const p of cands) { const d = haversineM(c, p); if (d < bd) { bd = d; best = p; } }
  return best ? { name: best.name, lat: best.lat, lon: best.lon, kind: best.kind, source: best.source } : null;
}

/** 畫路候選池：官方 trig/DP/gazetteer（非營地），供繞路加長。 */
export function shapingCandidates(): Place[] {
  const out: Place[] = [];
  for (const r of TRIG) out.push({ name: r[1] + '（三角網測站 ' + r[0] + '）', lat: r[2], lon: r[3], kind: 'trig', source: '地政總署官方' });
  for (const r of DP) out.push({ name: r[0] + ' 標距柱', lat: r[1], lon: r[2], kind: 'dp', source: 'AFCD官方' });
  for (const p of GAZ) if (p.kind !== 'campsite') out.push({ name: p.name, lat: p.lat, lon: p.lon, kind: p.kind, source: p.source });
  return out;
}
