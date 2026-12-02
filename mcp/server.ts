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
import { getSession, newSession } from './core/session';

const txt = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 2) }] });
const sid = z.string().optional();

export function buildMcpServer(): McpServer {
  const server = new McpServer({ name: 'drawtheroute', version: '3.21.0' });

  server.registerTool('resolve_place', {
    description: '把地名解析做官方／已核實座標（AFCD 營地／地政測站／標距柱／gazetteer）。永不 AI 估。例：水浪窩巴士站（企嶺下）→官方水浪窩。',
    inputSchema: { name: z.string() },
  }, async ({ name }) => txt(places.resolvePlace(name)));

  server.registerTool('list_campsites', { description: '列出全部 AFCD 官方營地（過夜只可以用呢啲）。', inputSchema: {} }, async () => txt(places.campsites()));

  server.registerTool('plan_route', {
    description: '用真實 BRouter hiking-mountain 計多點路線，回 legs＋snapped＋真實距離／爬升。',
    inputSchema: { points: z.array(z.object({ lat: z.number(), lon: z.number(), label: z.string().optional() })) },
  }, async ({ points }) => txt(await planRoute(points)));

  server.registerTool('plan_hike', {
    description: '一句話→真實遠足計劃（自動波）。agent 只解析句子做 requirements，server 做晒策劃＋計數＋繞路＋路程表＋報告＋GeoJSON＋hm20c。',
    inputSchema: { start: z.string().optional(), finish: z.string().optional(), camps: z.array(z.string()), targetKm: z.number().optional(), tolKm: z.number().optional() },
  }, async (req) => txt(await planHike(req)));

  server.registerTool('leader_principles', { description: '領隊策劃原則（camp-anchored／只守用戶約束／極少回頭路／報告一致）。', inputSchema: {} }, async () => txt([
    '營地錨定每日：第 i 日結束喺第 i 個營地；相鄰營地好近(<5km)→中間日做環線／日遊。',
    '只守用戶明確設嘅約束：冇設爬升上限就唔好自加；距離係硬目標、用山徑 CP／環線湊，唔靠車路。',
    '起終點交通可達（徑口／碼頭／車站），嚴禁山頂／測站做起終點。',
    '極少行回頭路：除非真掘頭否則行環線／唔同徑返；唔好為消除回頭路刪景點。',
    '過夜只可以用 AFCD 官方營地；唔好虛構座標／測站編號。',
    '報告必須同輸出一致；真實距離／爬升以 DTR 引擎為準。',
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
