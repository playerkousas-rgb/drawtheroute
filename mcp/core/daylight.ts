/**
 * daylight.ts — 日照硬條件（Phase 3.23）。
 * 領隊硬閘：日出起步（默认，早啲冇咁熱）、天黑前到營／到站（留延誤 buffer）。
 * 只計硬條件：純步行時間（全程負重 Naismith）必須 fit 日照窗口；小休／午餐係路線定咗之後
 * 先喺路程表標注（見 itinerary.ts），唔係路線約束。
 * 日出日落用標準太陽曆演算法計香港位置；唔使外部 API。
 */
const RAD = Math.PI / 180;
const HK_LAT = 22.32, HK_LON = 114.17, TZ = 8; // 香港默認位置／時區

function norm360(x: number): number { return ((x % 360) + 360) % 360; }

/** 某日香港日出／日落（自午夜分鐘）。dateISO=YYYY-MM-DD；缺省用今日（HKT）。 */
export function sunTimes(dateISO?: string, lat = HK_LAT, lon = HK_LON, tz = TZ): { sunriseMin: number; sunsetMin: number; date: string } {
  let y: number, m: number, d: number;
  if (dateISO && /^\d{4}-\d{2}-\d{2}$/.test(dateISO)) { [y, m, d] = dateISO.split('-').map(Number); }
  else { const now = new Date(Date.now() + tz * 3600 * 1000); y = now.getUTCFullYear(); m = now.getUTCMonth() + 1; d = now.getUTCDate(); }
  const N = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86400000); // day of year
  const lngHour = lon / 15;
  const calc = (rising: boolean): number => {
    const t = N + ((rising ? 6 : 18) - lngHour) / 24;
    const M = 0.9856 * t - 3.289;
    const L = norm360(M + 1.916 * Math.sin(M * RAD) + 0.020 * Math.sin(2 * M * RAD) + 282.634);
    let RA = Math.atan(0.91764 * Math.tan(L * RAD)) / RAD;
    RA = norm360(RA);
    const Lquad = Math.floor(L / 90) * 90, RAquad = Math.floor(RA / 90) * 90;
    RA = (RA + (Lquad - RAquad)) / 15;
    const sinDec = 0.39782 * Math.sin(L * RAD), cosDec = Math.cos(Math.asin(sinDec));
    const zenith = 90.833; // official sunrise/sunset（大氣折射＋太陽半徑）
    const cosH = (Math.cos(zenith * RAD) - sinDec * Math.sin(lat * RAD)) / (cosDec * Math.cos(lat * RAD));
    if (cosH > 1 || cosH < -1) return rising ? 360 : 1080; // 極端情況 fallback
    const H = (rising ? 360 - Math.acos(cosH) / RAD : Math.acos(cosH) / RAD) / 15;
    const T = H + RA - 0.06571 * t - 6.622;
    const UT = ((T - lngHour) % 24 + 24) % 24;
    return ((UT + tz) % 24) * 60;
  };
  return { sunriseMin: Math.round(calc(true)), sunsetMin: Math.round(calc(false)), date: `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}` };
}

export interface DaylightWindow { startMin: number; endMin: number; availableMin: number; sunriseMin: number; sunsetMin: number; bufferMin: number; date: string; }

/** 日照窗口：默认日出起步、日落前 buffer（默认 60 分鐘延誤緩衝）到營。用戶可覆寫起步時間／buffer。 */
export function daylightWindow(opts: { date?: string; startMin?: number; bufferMin?: number } = {}): DaylightWindow {
  const st = sunTimes(opts.date);
  const bufferMin = opts.bufferMin ?? 60;
  const startMin = opts.startMin ?? st.sunriseMin;
  const endMin = st.sunsetMin - bufferMin;
  return { startMin, endMin, availableMin: Math.max(0, endMin - startMin), sunriseMin: st.sunriseMin, sunsetMin: st.sunsetMin, bufferMin, date: st.date };
}

export function hhmm(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

/** 硬閘：純步行時間（分鐘）必须 fit 日照窗口。 */
export function fitsDaylight(movingMinutes: number, w: DaylightWindow): boolean { return movingMinutes <= w.availableMin; }
