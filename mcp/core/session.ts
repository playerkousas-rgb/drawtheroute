/**
 * session.ts — headless「人咁控制」session（port useRouteManager 嘅互動操作）。
 * 強 agent 逐個 tool call = 人喺 DTR  click／拖／加／刪；每次 mutate 重計＋回傳新狀態＋安全警告。
 * 安全閘門 server-side：離網（straight）＝不合格、回頭路＝警告；agent 唔會畫到游水直線。
 * session 以 sessionId 隔離（多 agent／多用戶各自一條）。
 */
import { analyzeRoute } from '../../src/services/routeAnalysis';
import type { RouteSegment, NaismithSettings } from '../../src/types';
import { planRoute, type FetchLike } from './brouter';
import * as places from './places';
import type { NamedPoint } from './orchestrator';
import { daylightWindow, fitsDaylight } from './daylight';
import { buildDaySchedule, type SchedLeg } from './itinerary';

const NAISMITH: NaismithSettings = { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 };
export interface SessionWaypoint extends NamedPoint { id: string; role: 'start' | 'overnight' | 'finish' | 'cp'; }

let seq = 0;
const nid = () => 'w' + (++seq) + '_' + Date.now().toString(36);

export class RouteSession {
  waypoints: SessionWaypoint[] = [];
  basemap = 'hm20c';
  segments: RouteSegment[] = [];
  legMeta: Array<{ snapped: boolean }> = [];
  constructor(public id: string) {}

  async load(points: Array<Partial<SessionWaypoint> & { lat: number; lon: number; label: string }>, fetchImpl?: FetchLike) {
    this.waypoints = points.map((p, i) => ({
      id: p.id || nid(), label: p.label, lat: p.lat, lon: p.lon, kind: p.kind, source: p.source,
      role: p.role || (i === 0 ? 'start' : i === points.length - 1 ? 'finish' : 'cp'),
    }));
    await this.recompute(fetchImpl);
  }
  async recompute(fetchImpl?: FetchLike) {
    const r = await planRoute(this.waypoints, fetchImpl);
    this.segments = r.segments; this.legMeta = r.legMeta;
  }
  find(id: string) { return this.waypoints.find(w => w.id === id); }

  async addWaypoint(lat: number, lon: number, label: string | undefined, index: number | undefined, fetchImpl?: FetchLike) {
    const p = label ? places.resolvePlace(label) : null;
    const wp: SessionWaypoint = { id: nid(), label: p?.name || label || 'CP' + this.waypoints.length, lat: p?.lat ?? lat, lon: p?.lon ?? lon, kind: p?.kind, source: p?.source || 'agent', role: 'cp' };
    const at = index == null ? this.waypoints.length - 1 : Math.max(1, Math.min(index, this.waypoints.length - 1));
    this.waypoints.splice(at, 0, wp);
    await this.recompute(fetchImpl); return wp;
  }
  async moveWaypoint(id: string, lat: number, lon: number, fetchImpl?: FetchLike) {
    const w = this.find(id); if (!w) throw new Error('找不到 waypoint ' + id);
    w.lat = lat; w.lon = lon; await this.recompute(fetchImpl); return w;
  }
  async deleteWaypoint(id: string, fetchImpl?: FetchLike) {
    const i = this.waypoints.findIndex(w => w.id === id);
    if (i < 0) throw new Error('找不到 waypoint ' + id);
    if (this.waypoints[i].role === 'start' || this.waypoints[i].role === 'finish') throw new Error('起點／終點不可刪');
    this.waypoints.splice(i, 1); await this.recompute(fetchImpl);
  }
  async insertVia(index: number, vias: Array<{ lat: number; lon: number; label?: string }>, fetchImpl?: FetchLike) {
    const added: SessionWaypoint[] = [];
    for (let k = 0; k < vias.length; k++) {
      const v = vias[k]; const p = v.label ? places.resolvePlace(v.label) : null;
      const wp: SessionWaypoint = { id: nid(), label: p?.name || v.label || 'via', lat: p?.lat ?? v.lat, lon: p?.lon ?? v.lon, kind: p?.kind, source: p?.source || 'agent', role: 'cp' };
      this.waypoints.splice(Math.max(1, Math.min(index + k, this.waypoints.length - 1)), 0, wp); added.push(wp);
    }
    await this.recompute(fetchImpl); return added;
  }

  warnings(): string[] {
    const out: string[] = [];
    const bad = this.legMeta.filter(m => !m.snapped).length;
    if (bad) out.push('✗ 有 ' + bad + ' 段貼唔到山徑（直線備援）——不可用，請改 CP。');
    for (let i = 0; i < this.segments.length - 1; i++) {
      if (this.legMeta[i].snapped && this.legMeta[i + 1].snapped && overlap(this.segments[i], this.segments[i + 1]) > 0.6)
        out.push('注意：' + this.waypoints[i + 1].label + ' 似掘頭原路來回；如非必須建議閉合環線。');
    }
    return out;
  }
  summary() {
    const stats = analyzeRoute(this.segments, NAISMITH).stats;
    const bounds = [0];
    this.waypoints.forEach((w, i) => { if (w.role === 'overnight') bounds.push(i); });
    bounds.push(this.waypoints.length - 1);
    const window = daylightWindow();
    const days = [];
    for (let d = 0; d < bounds.length - 1; d++) {
      const st = analyzeRoute(this.segments.slice(bounds[d], bounds[d + 1]), NAISMITH).stats;
      const minutes = Math.round(st.estimatedTime);
      const schedLegs: SchedLeg[] = [];
      for (let i = bounds[d]; i < bounds[d + 1]; i++) schedLegs.push({ from: this.waypoints[i].label, to: this.waypoints[i + 1].label, minutes: Math.round(analyzeRoute([this.segments[i]], NAISMITH).stats.estimatedTime) });
      const isLast = d === bounds.length - 2;
      const sched = buildDaySchedule(d + 1, schedLegs, window, isLast ? { finishLabel: this.waypoints[bounds[d + 1]].label } : {});
      days.push({ day: d + 1, from: this.waypoints[bounds[d]].label, to: this.waypoints[bounds[d + 1]].label, distanceKm: +st.totalDistance.toFixed(2), ascentM: st.totalAscent, minutes, daylightFit: fitsDaylight(minutes, window), schedule: sched });
    }
    return {
      sessionId: this.id, ok: this.legMeta.every(m => m.snapped), basemap: this.basemap,
      waypoints: this.waypoints.map(w => ({ id: w.id, label: w.label, role: w.role, lat: w.lat, lon: w.lon })),
      total: { distanceKm: +stats.totalDistance.toFixed(2), ascentM: stats.totalAscent, descentM: stats.totalDescent, minutes: Math.round(stats.estimatedTime) },
      days, warnings: this.warnings(),
      legs: this.legMeta.map((m, i) => ({ index: i, from: this.waypoints[i].label, to: this.waypoints[i + 1].label, snapped: m.snapped })),
    };
  }
  profile() { return analyzeRoute(this.segments, NAISMITH).elevationProfile; }
  gpx(): string {
    const wpts = this.waypoints.map(w => `<wpt lat="${w.lat}" lon="${w.lon}"><name>${esc(w.label)}</name></wpt>`).join('');
    const trk = this.segments.map(s => `<trkseg>${s.points.map(p => `<trkpt lat="${p.lat}" lon="${p.lng}"><ele>${p.elevation}</ele></trkpt>`).join('')}</trkseg>`).join('');
    return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="DrawTheRoute-MCP" xmlns="http://www.topografix.com/GPX/1/1">${wpts}<trk><name>DrawTheRoute</name>${trk}</trk></gpx>`;
  }
  geojson() {
    return { type: 'FeatureCollection', features: [
      ...this.segments.map(s => ({ type: 'Feature', properties: { mode: s.mode }, geometry: { type: 'LineString', coordinates: s.points.map(p => [p.lng, p.lat]) } })),
      ...this.waypoints.map(w => ({ type: 'Feature', properties: { label: w.label, role: w.role }, geometry: { type: 'Point', coordinates: [w.lon, w.lat] } })),
    ] };
  }
}
const esc = (s: string) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
function overlap(a: RouteSegment, b: RouteSegment): number {
  if (!a.points.length) return 0; let hit = 0;
  for (const p of a.points) if (b.points.some(q => places.haversineM({ lat: p.lat, lon: p.lng }, { lat: q.lat, lon: q.lng }) < 25)) hit++;
  return hit / a.points.length;
}

const sessions = new Map<string, RouteSession>();
export function getSession(id = 'default'): RouteSession {
  let s = sessions.get(id);
  if (!s) { s = new RouteSession(id); sessions.set(id, s); }
  return s;
}
export async function newSession(id = 'default', req: { start?: string; finish?: string; camps?: string[]; points?: Array<{ lat: number; lon: number; label: string }> }, fetchImpl?: FetchLike) {
  const s = new RouteSession(id); sessions.set(id, s);
  let pts: Array<Partial<SessionWaypoint> & { lat: number; lon: number; label: string }>;
  if (req.points?.length) pts = req.points;
  else {
    const camps = (req.camps || []).map(c => { const p = places.resolvePlace(c); if (!p || p.kind !== 'campsite') throw new Error('過夜必須 AFCD 官方營地：' + c); return { label: p.name, lat: p.lat, lon: p.lon, role: 'overnight' as const }; });
    const st = req.start ? places.resolvePlace(req.start) : places.nearestTrailhead(camps[0]);
    const fi = req.finish ? places.resolvePlace(req.finish) : places.nearestTrailhead(camps[camps.length - 1]);
    if (!st || !fi) throw new Error('起點／終點無法解析');
    pts = [{ label: st.name, lat: st.lat, lon: st.lon, role: 'start' }, ...camps, { label: fi.name, lat: fi.lat, lon: fi.lon, role: 'finish' }];
  }
  await s.load(pts, fetchImpl);
  return s;
}
