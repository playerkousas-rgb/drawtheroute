/**
 * landmass.ts — Phase 3.24「識預判」：由 AFCD siteId prefix 推導陸塊／地區，
 * 喺計路之前做 deterministic 預檢——相連兩晚嘅營地必須喺同一連接陸塊。
 *
 * 呢個係 LLM 預檢嘅確定性後盾：西貢（SKW）＋大嶼山（LS）隔海，山徑唔連接，
 * 唔使 call 一次 BRouter 就知行唔通。引擎嘅貼路／跨海 gate 仍然係最後硬閘。
 * 只挑戰「明顯矛盾」（陸塊唔同／離島），唔發明其他約束。
 */
import data from '../data/official.json';

const GAZ = (data as any).GAZETTEER as any[];

/** 陸塊（連接嘅山徑網絡）。新界各區山徑相連；大嶼山／離島各自獨立。 */
export const LANDMASS_ZH: Record<string, string> = {
  mainland: '新界（山徑相連）',
  lantau: '大嶼山',
  tungpingchau: '東平洲（離島・要坐船）',
  tunglungchau: '東龍洲（離島・要坐船）',
};
const LANDMASS_BY_PREFIX: Record<string, string> = {
  LN: 'lantau', LS: 'lantau',
  PCE: 'tungpingchau',
  TLF: 'tunglungchau',
  // MOS／PC／PSL／SKE／SKW／SM／TL／TMS 全部係新界相連山徑網絡 → mainland
};
export const DISTRICT_ZH: Record<string, string> = {
  LN: '大嶼山北', LS: '大嶼山南', MOS: '馬鞍山', PC: '船灣', PCE: '東平洲',
  PSL: '八仙嶺', SKE: '西貢東', SKW: '西貢西', SM: '城門', TL: '大欖', TLF: '東龍洲', TMS: '大帽山',
};

export function landmassOfSiteId(siteId?: string): string {
  const p = String(siteId || '').split('/')[0];
  return LANDMASS_BY_PREFIX[p] || 'mainland';
}
export function districtOfSiteId(siteId?: string): string {
  const p = String(siteId || '').split('/')[0];
  return DISTRICT_ZH[p] || p;
}

function findCamp(name: string): any | null {
  const n = String(name || '').trim();
  const base = n.replace(/營地$/, '');
  return GAZ.find(g => g.kind === 'campsite' && (g.name === n || g.name.replace(/營地$/, '') === base)) || null;
}

/** 營地嘅陸塊（用官方 siteId，唔係估座標）。 */
export function campLandmass(name: string): string | null {
  const c = findCamp(name);
  return c ? landmassOfSiteId(c.siteId) : null;
}

function hav(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export interface CampSuggestion { camp: string; landmass: string; district: string; why: string; }
export interface PreflightResult {
  ok: boolean;
  blockers: string[];
  suggestions: CampSuggestion[];
  anchorLandmass?: string;
  offending: string[];
  camps: Array<{ name: string; landmass: string; district: string }>;
}

/**
 * 預檢一組過夜營地：全部必須喺同一連接陸塊。
 * 唔同陸塊 → 回 blockers＋同陸塊官方替代營地（由 gazetteer 計，唔係手揀）。
 * 單一離島營地（例如淨係東平洲）係合法嘅單島行程，唔會 block。
 */
export function preflightCamps(campNames: string[]): PreflightResult {
  const camps = campNames
    .map(n => findCamp(n))
    .filter(Boolean)
    .map(c => ({ name: c.name as string, landmass: landmassOfSiteId(c.siteId), district: districtOfSiteId(c.siteId), lat: c.lat as number, lon: c.lon as number }));
  const listed = camps.map(c => ({ name: c.name, landmass: c.landmass, district: c.district }));
  if (camps.length < 2) return { ok: true, blockers: [], suggestions: [], anchorLandmass: camps[0]?.landmass, offending: [], camps: listed };

  const masses = [...new Set(camps.map(c => c.landmass))];
  if (masses.length <= 1) return { ok: true, blockers: [], suggestions: [], anchorLandmass: camps[0].landmass, offending: [], camps: listed };

  const anchor = camps[0].landmass;
  const offending = camps.filter(c => c.landmass !== anchor);
  const blockers = offending.map(c =>
    `${c.name}（${LANDMASS_ZH[c.landmass]}）同 ${camps[0].name}（${LANDMASS_ZH[anchor]}）隔住海，山徑網絡唔連接——唔可以將船程當行山`);

  const chosen = new Set(camps.map(c => c.name));
  const anchorCamps = GAZ.filter(g => g.kind === 'campsite' && landmassOfSiteId(g.siteId) === anchor && !chosen.has(g.name));
  const ranked = anchorCamps
    .map(g => ({ g, d: hav(camps[0], g) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 4);
  const suggestions: CampSuggestion[] = ranked.map(({ g }) => ({
    camp: g.name,
    landmass: LANDMASS_ZH[anchor],
    district: districtOfSiteId(g.siteId),
    why: `同喺${LANDMASS_ZH[anchor]}，山徑相連，可取代隔海嘅營地`,
  }));
  return { ok: false, blockers, suggestions, anchorLandmass: anchor, offending: offending.map(c => c.name), camps: listed };
}
