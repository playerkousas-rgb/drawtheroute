/**
 * itinerary.ts — 階段 B：路程表標注（Phase 3.23）。
 * 路線定咗之後（階段 A 唔計小休），先至就住實際路線諗「喺邊小休／休幾耐／喺邊食午餐」，
 * 產出有時間軸嘅每日行程。標注完仍守住「天黑前到營」硬閘：小休／午餐塞入步行以外嘅剩餘空間；
 * 塞完會超日落−buffer 就標明「呢日太緊」，唔會靜靜雞推到天黑後。
 * 呢啲係領隊建議（可改），唔係路線約束；用戶冇俾小休資料先至用披露默认。
 */
import { hhmm, type DaylightWindow } from './daylight';

export interface SchedLeg { from: string; to: string; minutes: number; }
export interface SchedEvent { time: string; place: string; type: '起步' | '小休' | '午餐' | '到營' | '到終點'; minutes?: number; }
export interface DaySchedule {
  day: number; start: string; arrive: string; startMin: number; arriveMin: number;
  movingMinutes: number; breakMinutes: number; fit: boolean; events: SchedEvent[];
}

/** 由每日 legs＋日照窗口編排時間軸（日出起步；午餐約中段；小休約每 75 分鐘）。 */
export function buildDaySchedule(day: number, legs: SchedLeg[], w: DaylightWindow, opts: { lunchMin?: number; restMin?: number; restEveryMin?: number; finishLabel?: string } = {}): DaySchedule {
  const lunchMin = opts.lunchMin ?? 45, restMin = opts.restMin ?? 10, restEveryMin = opts.restEveryMin ?? 75;
  const moving = legs.reduce((a, l) => a + l.minutes, 0);
  const events: SchedEvent[] = [];
  let clock = w.startMin, sinceBreak = 0, breakTotal = 0, lunchDone = false;
  events.push({ time: hhmm(clock), place: legs[0]?.from || '起點', type: '起步' });
  const lunchBoundary = Math.max(0, Math.floor((legs.length - 1) / 2));
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    // 單段長路：喺中段加午餐（途中自揀合適路口／觀景點）
    if (legs.length === 1 && !lunchDone && leg.minutes >= 150) {
      const half = Math.round(leg.minutes / 2);
      clock += half; sinceBreak += half;
      events.push({ time: hhmm(clock), place: '途中（自揀合適路口／觀景點）', type: '午餐', minutes: lunchMin });
      clock += lunchMin; breakTotal += lunchMin; sinceBreak = 0; lunchDone = true;
      clock += leg.minutes - half; sinceBreak += leg.minutes - half;
    } else {
      clock += leg.minutes; sinceBreak += leg.minutes;
    }
    const isLast = i === legs.length - 1;
    if (!isLast && !lunchDone && i === lunchBoundary) {
      events.push({ time: hhmm(clock), place: leg.to, type: '午餐', minutes: lunchMin });
      clock += lunchMin; breakTotal += lunchMin; sinceBreak = 0; lunchDone = true;
    } else if (!isLast && sinceBreak >= restEveryMin) {
      events.push({ time: hhmm(clock), place: leg.to, type: '小休', minutes: restMin });
      clock += restMin; breakTotal += restMin; sinceBreak = 0;
    }
  }
  const arriveMin = clock;
  events.push({ time: hhmm(arriveMin), place: legs[legs.length - 1]?.to || opts.finishLabel || '終點', type: opts.finishLabel ? '到終點' : '到營' });
  return { day, start: hhmm(w.startMin), arrive: hhmm(arriveMin), startMin: w.startMin, arriveMin, movingMinutes: moving, breakMinutes: breakTotal, fit: arriveMin <= w.endMin, events };
}
