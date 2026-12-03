/**
 * server.ts — DrawTheRoute MCP server（路線 B）。
 * 路线 A（Canvas／web app）完全不動；呢度只係加一個 MCP 外殼 call 同一套核心。
 *  - 自動波：plan_hike（弱 agent 講一句出真 plan）。
 *  - 手動波：new_session／add／move／delete／insert_via／get_state／export_gpx（強 agent 當人咁揸 DTR）。
 * Transport：stdio（npm run mcp）＋ Streamable HTTP（npm run mcp:http，俾人地 agent 远程試）。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { planHike } from './core/orchestrator';
import { planRoute } from './core/brouter';
import * as places from './core/places';
import { transportAtDistance } from './core/transport';
import { daylightWindow, hhmm } from './core/daylight';
import { getSession, newSession } from './core/session';
import { gpxToSkeleton } from './core/gpx';
import { preflightCamps } from './core/landmass';

const txt = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 2) }] });
const sid = z.string().optional();

export function buildMcpServer(): McpServer {
  const server = new McpServer({ name: 'drawtheroute', version: '3.24.0' });

  server.registerTool('resolve_place', {
    description: '把地名解析做官方／已核實座標（AFCD 營地／地政測站／標距柱／gazetteer）。永不 AI 估。營地另回 landmass／district（由官方 siteId 推導），俾 agent 預判跨陸塊可行性。例：水浪窩巴士站（企嶺下）→官方水浪窩。',
    inputSchema: { name: z.string() },
  }, async ({ name }) => txt(places.resolvePlace(name)));

  server.registerTool('list_campsites', { description: '列出全部 AFCD 官方營地（過夜只可以用呢啲），連 landmass／district——相連兩晚必須同一連接陸塊（西貢 vs 大嶼山隔海，行唔通）。', inputSchema: {} }, async () => txt(places.campsites()));

  server.registerTool('preflight_camps', {
    description: 'Phase 3.24 預檢（識預判）：俾一組過夜營地，未計路就判斷係咪同一連接陸塊。隔海（例如西貢＋大嶼山）→回 needs_input＋blockers＋同陸塊官方替代營地。agent 收到 needs_input 應該問返用戶，唔好夾硬計、唔好靜靜雞換營地。',
    inputSchema: { camps: z.array(z.string()) },
  }, async ({ camps }) => txt(preflightCamps(camps)));

  server.registerTool('import_gpx', {
    description: 'Phase 3.24 識抄真實路線：食 GPX（貼 XML 或俾 URL），deterministic parse＋Douglas-Peucker 簡化做 CP 骨架，交 DTR 引擎貼路＋真實數字＋gate 驗證。LLM 只負責搵路線，座標唔經 LLM 把口。抄返嚟只係骨架，真實距/爬升以引擎為準；來源要 attribution。',
    inputSchema: { gpx: z.string().optional().describe('GPX XML 內容'), url: z.string().optional().describe('GPX URL（server-side fetch）'), maxPoints: z.number().optional().describe('簡化後最多 CP 數，默认 20'), route: z.boolean().optional().describe('true＝即時用 BRouter 貼路計真實數字') },
  }, async (a) => {
    let xml = a.gpx || '';
    let source = '用戶貼上 GPX';
    if (!xml && a.url) {
      try { const r = await fetch(a.url); if (!r.ok) return txt({ error: 'GPX URL HTTP ' + r.status }); xml = await r.text(); source = a.url; }
      catch (e: any) { return txt({ error: 'fetch GPX 失敗：' + (e?.message || e) + '——請改用貼 GPX 內容' }); }
    }
    if (!xml) return txt({ error: '請俾 gpx（XML）或 url' });
    const sk = gpxToSkeleton(xml, a.maxPoints ?? 20);
    if (sk.points.length < 2) return txt({ error: 'GPX 冇足夠香港範圍內嘅點', skeleton: sk });
    const out: any = { source, attribution: 'GPX 來源：' + source + '（請保留出處；ODbL 數據要 share-alike）', skeleton: sk, note: '呢個只係骨架；真實距離／爬升以 DTR 引擎貼路為準，跨海／離網／日照 gate 照樣把關。' };
    if (a.route) {
      const { planRoute } = await import('./core/brouter');
      const r = await planRoute(sk.points);
      const { analyzeRoute } = await import('../src/services/routeAnalysis');
      const stats = analyzeRoute(r.segments, { baseSpeedKmh: 3.5, ascentPer20m: 7, descentPer20m: 2 }).stats;
      out.route = { snapped: r.legMeta.every(m => m.snapped), unsnapped: r.legMeta.filter(m => !m.snapped).length, distanceKm: +stats.totalDistance.toFixed(2), ascentM: stats.totalAscent, descentM: stats.totalDescent, minutes: Math.round(stats.estimatedTime), legs: r.legMeta };
    }
    return txt(out);
  });

  server.registerTool('plan_route', {
    description: '用真實 BRouter hiking-mountain 計多點路線，回 legs＋snapped＋真實距離／爬升。',
    inputSchema: { points: z.array(z.object({ lat: z.number(), lon: z.number(), label: z.string().optional() })) },
  }, async ({ points }) => txt(await planRoute(points)));

  server.registerTool('plan_hike', {
    description: '一句話→真實遠足計劃（自動波）。agent 只解析句子做 requirements，server 做晒策劃＋計數＋繞路＋路程表＋報告＋GeoJSON＋hm20c。Phase 3.23：起終點留空會用 reverse day-budget 反查官方交通站；日照硬閘；路程表含小休／午餐。Phase 3.24：營地跨陸塊（隔海）→回 status=needs_input＋blockers＋suggestions，agent 要問返用戶，唔好夾硬計。',
    inputSchema: { start: z.string().optional(), finish: z.string().optional(), camps: z.array(z.string()), targetKm: z.number().optional(), tolKm: z.number().optional(), date: z.string().optional().describe('YYYY-MM-DD，計日照；缺省今日'), day1Km: z.number().optional().describe('D1 目標里數（反查交通站）'), dayLastKm: z.number().optional().describe('最後日目標里數'), bufferMin: z.number().optional().describe('日落前延誤 buffer，默认 60'), startMin: z.number().optional().describe('起步分鐘（自午夜），默认日出') },
  }, async (req) => txt(await planHike(req)));

  server.registerTool('transport_near', {
    description: 'Reverse query：俾營地（或座標）＋目標里數，反查邊個官方交通站（巴士／小巴／鐵路）真實山徑距≈X km。領隊「反過來想」D1/D3 端點。回傳 ranked 候選（真實距／貼路／路綫）。',
    inputSchema: { camp: z.string().optional().describe('官方營地名'), lat: z.number().optional(), lon: z.number().optional(), targetKm: z.number(), limit: z.number().optional() },
  }, async (a) => {
    let pt: { lat: number; lon: number } | null = null;
    if (a.camp) { const p = places.resolvePlace(a.camp); if (p) pt = { lat: p.lat, lon: p.lon }; }
    if (!pt && a.lat != null && a.lon != null) pt = { lat: a.lat, lon: a.lon };
    if (!pt) return txt({ error: '請俾 camp 名或 lat/lon' });
    return txt(await transportAtDistance(pt, a.targetKm, undefined, a.limit ?? 8));
  });

  server.registerTool('daylight_window', { description: '某日香港日照窗口（日出起步／日落前 buffer 到營）——領隊時間硬條件。', inputSchema: { date: z.string().optional(), bufferMin: z.number().optional() } }, async (a) => {
    const w = daylightWindow({ date: a.date, bufferMin: a.bufferMin });
    return txt({ date: w.date, sunrise: hhmm(w.sunriseMin), sunset: hhmm(w.sunsetMin), start: hhmm(w.startMin), end: hhmm(w.endMin), availableMin: w.availableMin, bufferMin: w.bufferMin });
  });

  server.registerTool('leader_principles', { description: '領隊策劃原則（Phase 3.24：識預判／識講嘢／識上網／識抄真實路線＋3.23 reverse day-budget／日照硬閘／兩階段路程表／只守用戶約束／報告一致）。', inputSchema: {} }, async () => txt([
    '【識預判】計路之前先用常識＋landmass 判斷可行性：相連兩晚營地隔海（西貢 vs 大嶼山／離島）＝行唔通，即刻向用戶講「你個計劃行唔通」＋俾同陸塊官方替代（preflight_camps），唔好夾硬計、唔好靜靜雞換用戶嘅營地。只挑戰明顯矛盾，唔發明約束；唔肯定就照計俾引擎裁決。',
    '【識講嘢】你係識對話嘅領隊，唔係填 JSON 機器：諗唔通／有用戶先決嘅分叉，就問用戶（needs_input／clarify），唔好靜靜雞估。用戶 override「照計」就照行，引擎仍誠實把關。',
    '【識上網】你可以上網搵真實路線／徑口／交通資料（agent 自帶 search）；但所有地名／座標／交通站必須通過 DTR 核實（resolve_place／plan_route），真實距離／時間以引擎為準，唔好信網上嘅距離估計。',
    '【識抄真實路線】上網搵人哋行過嘅 GPX 係最易嘅起步點：用 import_gpx（俾 URL 或 XML）交 DTR deterministic parse＋簡化＋貼路驗證，座標唔好自己抄／重打。抄返嚟只係骨架，按用戶營地／目標改，來源要 attribution。',
    '營地錨定每日：第 i 日結束喺第 i 個營地；相鄰營地好近(<5km)→中間日做環線／日遊。',
    'Reverse day-budget：D1/D3 目標里數→反查官方交通站（transport_near，真實山徑距）→環線日＝總距−D1−D3；唔合理換交通站旋鈕，唔刪景點。',
    '起終點必須官方交通可達（巴士／小巴／鐵路／碼頭），嚴禁山頂／測站做起終點；唔好預設北潭涌。',
    '日照硬閘：日出起步（早啲冇咁熱）、天黑前−buffer 到營；純步行時間（全程負重 Naismith）必须 fit 窗口。小休唔係路線輸入。',
    '兩階段：階段 A 定路線（唔計小休）；階段 B 路線定咗先喺路程表標注小休／午餐，再核天黑前到營。',
    '全程負重自攜、由頭到尾、唔寄放裝備。',
    '只守用戶明確設嘅約束：冇設爬升上限就唔好自加；距離係硬目標、用山徑 CP／環線湊，唔靠車路。盡量用戶俾資料，冇先至用披露默认。',
    '極少行回頭路：除非真掘頭否則行環線／唔同徑返；唔好為消除回頭路刪景點。',
    '過夜只可以用 AFCD 官方營地；唔好虛構座標／測站編號。',
    '報告必須同輸出一致；真實距離／爬升以 DTR 引擎為準。交通物流要講點去點走＋尾班車提醒。',
    '呢個 app 只管路線＋交通＋日照；水源／逃生／天氣／法律／方向交用戶自己處理。',
  ]));

  /* ── Manual control（強 agent 當人咁揸 DTR）── */
  server.registerTool('new_session', {
    description: '開一條可編輯路線 session（似人開咗 DTR）。可用 start/camps/finish 或 points。回傳初始狀態。',
    inputSchema: { sessionId: sid, start: z.string().optional(), finish: z.string().optional(), camps: z.array(z.string()).optional(), points: z.array(z.object({ lat: z.number(), lon: z.number(), label: z.string() })).optional() },
  }, async (a) => txt((await newSession(a.sessionId, a)).summary()));

  server.registerTool('add_waypoint', {
    description: '似人點地圖加 CP（可俾官方名自動解析座標）。回傳更新後狀態。',
    inputSchema: { sessionId: sid, lat: z.number(), lon: z.number(), label: z.string().optional(), index: z.number().optional() },
  }, async (a) => { await getSession(a.sessionId).addWaypoint(a.lat, a.lon, a.label, a.index); return txt(getSession(a.sessionId).summary()); });

  server.registerTool('move_waypoint', {
    description: '似人拖曳 CP 去新座標。回傳更新後狀態＋安全警告。',
    inputSchema: { sessionId: sid, id: z.string(), lat: z.number(), lon: z.number() },
  }, async (a) => { await getSession(a.sessionId).moveWaypoint(a.id, a.lat, a.lon); return txt(getSession(a.sessionId).summary()); });

  server.registerTool('delete_waypoint', {
    description: '似人刪 CP（起終點不可刪）。回傳更新後狀態。',
    inputSchema: { sessionId: sid, id: z.string() },
  }, async (a) => { await getSession(a.sessionId).deleteWaypoint(a.id); return txt(getSession(a.sessionId).summary()); });

  server.registerTool('insert_via', {
    description: '似人微調：喺某段插 via／回程 CP 閉合環線。回傳更新後狀態。',
    inputSchema: { sessionId: sid, index: z.number(), vias: z.array(z.object({ lat: z.number(), lon: z.number(), label: z.string().optional() })) },
  }, async (a) => { await getSession(a.sessionId).insertVia(a.index, a.vias); return txt(getSession(a.sessionId).summary()); });

  server.registerTool('get_state', { description: '睇而家條路線（waypoints/legs/真實數字/每日/警告）——似人睇地圖。', inputSchema: { sessionId: sid } }, async (a) => txt(getSession(a.sessionId).summary()));
  server.registerTool('get_profile', { description: '高程剖面（似人睇下方橫切面）。', inputSchema: { sessionId: sid } }, async (a) => txt(getSession(a.sessionId).profile()));
  server.registerTool('get_itinerary', { description: '每日路程表。', inputSchema: { sessionId: sid } }, async (a) => txt(getSession(a.sessionId).summary().days));
  server.registerTool('set_basemap', { description: '轉底圖（hm20c/osm/topo/satellite）。', inputSchema: { sessionId: sid, basemap: z.enum(['hm20c', 'osm', 'topo', 'satellite']) } }, async (a) => { getSession(a.sessionId).basemap = a.basemap; return txt(getSession(a.sessionId).summary()); });
  server.registerTool('export_gpx', { description: '匯出 GPX（似人撳匯出）。', inputSchema: { sessionId: sid } }, async (a) => ({ content: [{ type: 'text' as const, text: getSession(a.sessionId).gpx() }] }));
  server.registerTool('export_map', { description: '匯出地圖數據：GeoJSON＋hm20c tile template（headless PNG 下一增量）。', inputSchema: { sessionId: sid } }, async (a) => txt({ geojson: getSession(a.sessionId).geojson(), basemap: getSession(a.sessionId).basemap, tileUrl: 'https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png', credit: 'Map from Lands Department' }));

  return server;
}

// stdio entry（npm run mcp）
if (process.argv[1] && /server\.ts$/.test(process.argv[1])) {
  await buildMcpServer().connect(new StdioServerTransport());
}
