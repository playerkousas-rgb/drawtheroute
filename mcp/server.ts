/**
 * server.ts — DrawTheRoute MCP server（路線 B）。
 * 路线 A（Canvas／web app）完全不動；呢度只係加一個 MCP 外殼 call 同一套核心。
 * 有 agent 嘅人：講一句 → agent 解析成 requirements → call plan_hike → 真實遠足計劃。
 * Transport：stdio（本地 agent）。HTTP/SSE 远程 transport 放下一增量。
 * 行法：npm run mcp  （tsx mcp/server.ts）
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { planHike } from './core/orchestrator';
import { planRoute } from './core/brouter';
import * as places from './core/places';

const server = new McpServer({ name: 'drawtheroute', version: '3.20.0' });
const txt = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 2) }] });

server.registerTool('resolve_place', {
  description: '把地名解析做官方／已核實座標（AFCD 營地／地政測站／標距柱／gazetteer）。永不 AI 估。例：水浪窩巴士站（企嶺下）→官方水浪窩。',
  inputSchema: { name: z.string() },
}, async ({ name }) => txt(places.resolvePlace(name)));

server.registerTool('list_campsites', {
  description: '列出全部 AFCD 官方營地（過夜只可以用呢啲）。',
  inputSchema: {},
}, async () => txt(places.campsites()));

server.registerTool('plan_route', {
  description: '用真實 BRouter hiking-mountain 計多點路線，回 legs＋snapped＋真實距離／爬升。',
  inputSchema: { points: z.array(z.object({ lat: z.number(), lon: z.number(), label: z.string().optional() })) },
}, async ({ points }) => txt(await planRoute(points)));

server.registerTool('plan_hike', {
  description: '一句話→真實遠足計劃。agent 只需把用戶句子解析成 requirements（營地／起終點／目標 km），呢度做晒策劃＋計數＋繞路＋每日路程表＋誠實報告＋GeoJSON＋hm20c 底圖 template。營地錨定每日、只守用戶約束、極少回頭路。',
  inputSchema: {
    start: z.string().optional(), finish: z.string().optional(),
    camps: z.array(z.string()), targetKm: z.number().optional(), tolKm: z.number().optional(),
  },
}, async (req) => txt(await planHike(req)));

server.registerTool('leader_principles', {
  description: '回傳領隊策劃原則（camp-anchored／只守用戶約束／極少回頭路／報告一致），俾 agent 策劃時跟。',
  inputSchema: {},
}, async () => txt([
  '營地錨定每日：第 i 日結束喺第 i 個營地；相鄰營地好近(<5km)→中間日做環線／日遊。',
  '只守用戶明確設嘅約束：冇設爬升上限就唔好自加；距離係硬目標、用山徑 CP／環線湊，唔靠車路。',
  '起終點交通可達（徑口／碼頭／車站），嚴禁山頂／測站做起終點。',
  '極少行回頭路：除非真掘頭否則行環線／唔同徑返；唔好為消除回頭路刪景點。',
  '過夜只可以用 AFCD 官方營地；唔好虛構座標／測站編號。',
  '報告必須同輸出一致；真實距離／爬升以 DTR 引擎為準。',
]));

await server.connect(new StdioServerTransport());
