/**
 * gpx.ts — Phase 3.24「識抄真實路線」：食 GPX（track／route／waypoint），
 * 簡化做可管理嘅 CP 序列，交返 DTR 引擎貼路＋驗證。
 *
 * 分工：LLM 負責「搵到條路線＋判斷啱唔啱用戶」，DTR 負責「食個 GPX」。
 * 座標永遠唔經 LLM 把口（避免 transcription 錯）——parse 係 deterministic。
 * 抄返嚟嘅路線只係骨架；真實距離／爬升以 BRouter 重新計，gate 照樣把關。
 */

export interface GpxPoint { lat: number; lon: number; ele?: number; name?: string; }

/** 由 GPX XML 抽出 track/route/waypoint 座標（deterministic，唔信 LLM 抄座標）。 */
export function parseGpx(xml: string): GpxPoint[] {
  const pts: GpxPoint[] = [];
  const re = /<(trkpt|rtept|wpt)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;
  let m: RegExpExecArray | null;
  const attr = (s: string, k: string) => { const a = s.match(new RegExp(k + '\\s*=\\s*["\']([^"\']+)["\']')); return a ? a[1] : null; };
  while ((m = re.exec(String(xml || ''))) !== null) {
    const attrs = m[2] || '', inner = m[3] || '';
    const lat = parseFloat(attr(attrs, 'lat') || ''), lon = parseFloat(attr(attrs, 'lon') || '');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleM = inner.match(/<ele>\s*([-\d.]+)\s*<\/ele>/);
    const nameM = inner.match(/<name>\s*([\s\S]*?)\s*<\/name>/);
    pts.push({ lat, lon, ele: eleM ? parseFloat(eleM[1]) : undefined, name: nameM ? nameM[1].trim() : undefined });
  }
  return pts;
}

/** 垂直距（度，近似）——Douglas-Peucker 用。 */
function perpDeg(p: GpxPoint, a: GpxPoint, b: GpxPoint): number {
  const dx = b.lon - a.lon, dy = b.lat - a.lat, L2 = dx * dx + dy * dy;
  let t = L2 ? ((p.lon - a.lon) * dx + (p.lat - a.lat) * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = a.lon + t * dx, cy = a.lat + t * dy;
  const ddx = (p.lon - cx) * Math.cos(p.lat * Math.PI / 180), ddy = p.lat - cy;
  return Math.sqrt(ddx * ddx + ddy * ddy);
}

/** Douglas-Peucker：保留首尾＋顯著彎位，移除直線上嘅冗餘點。 */
export function douglasPeucker(pts: GpxPoint[], epsilonDeg: number): GpxPoint[] {
  if (pts.length < 3) return pts.slice();
  let maxD = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDeg(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > epsilonDeg) {
    const left = douglasPeucker(pts.slice(0, idx + 1), epsilonDeg);
    const right = douglasPeucker(pts.slice(idx), epsilonDeg);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

/** 簡化到 ≤ maxPoints：DP 逐步加大容差；仍太多就均勻抽樣（保留首尾）。 */
export function simplifyTrack(pts: GpxPoint[], maxPoints = 20): GpxPoint[] {
  if (pts.length <= maxPoints) return pts.slice();
  let eps = 0.0001; // ~11 m
  let out = douglasPeucker(pts, eps);
  while (out.length > maxPoints && eps < 2) { eps *= 2; out = douglasPeucker(pts, eps); }
  if (out.length > maxPoints) {
    const sampled: GpxPoint[] = [];
    for (let i = 0; i < maxPoints; i++) sampled.push(out[Math.round(i * (out.length - 1) / (maxPoints - 1))]);
    out = sampled;
  }
  return out;
}

export const HK_BOUNDS = { latMin: 22.0, latMax: 22.65, lonMin: 113.8, lonMax: 114.55 };
export function inHK(p: { lat: number; lon: number }): boolean {
  return p.lat >= HK_BOUNDS.latMin && p.lat <= HK_BOUNDS.latMax && p.lon >= HK_BOUNDS.lonMin && p.lon <= HK_BOUNDS.lonMax;
}

export interface GpxSkeleton {
  points: Array<{ lat: number; lon: number; label: string }>;
  originalCount: number;
  keptCount: number;
  outOfHK: number;
  name?: string;
}

/**
 * GPX → 畫路骨架：parse → 過濾 HK → 簡化 → start／cp／finish 标签。
 * 呢個只係骨架；真實數字以引擎貼路為準。outOfHK>0 代表條 GPX 唔係（全部）香港路線。
 */
export function gpxToSkeleton(xml: string, maxPoints = 20): GpxSkeleton {
  const all = parseGpx(xml);
  const hk = all.filter(inHK);
  const nameM = String(xml || '').match(/<trk>\s*<name>\s*([\s\S]*?)\s*<\/name>/) || String(xml || '').match(/<metadata>\s*<name>\s*([\s\S]*?)\s*<\/name>/);
  const simplified = simplifyTrack(hk, maxPoints);
  const points = simplified.map((p, i) => ({
    lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6),
    label: p.name || (i === 0 ? 'GPX 起點' : i === simplified.length - 1 ? 'GPX 終點' : `GPX CP${i}`),
  }));
  return { points, originalCount: all.length, keptCount: points.length, outOfHK: all.length - hk.length, name: nameM ? nameM[1].trim() : undefined };
}
