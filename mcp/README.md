# DrawTheRoute MCP（路線 B）

兩條並行、一個核心。**路線 A（Canvas／web app）完全不動**；呢個 MCP server 係額外外殼，
俾有 AI agent 嘅人「講一句」就拿到真實遠足計劃。hm20c 只做底圖。

## 行法
```
npm install
npm run mcp          # tsx mcp/server.ts（stdio transport）
```
Agent（Claude Desktop／任何 MCP client）config 指去 `npm run mcp` 即可。

## Tools
| Tool | 作用 |
|---|---|
| `plan_hike` | **一句話→真實 plan**。agent 只解析句子做 requirements（camps/start/finish/targetKm），server 做晒策劃＋BRouter 計數＋繞路＋每日路程表＋誠實報告＋GeoJSON＋hm20c template |
| `resolve_place` | 官方／已核實座標（永不 AI 估）；名稱正規化跟 Canvas 3.20 |
| `list_campsites` | 全部 AFCD 官方營地 |
| `plan_route` | 真實 BRouter hiking-mountain legs＋snapped |
| `leader_principles` | 領隊策劃原則（camp-anchored／只守用戶約束／極少回頭路／報告一致） |

## 核心 reuse（單一真相源）
- `mcp/core/orchestrator.ts` 复用 `src/services/routeAnalysis.ts`（analyzeRoute，純函數）→ 數字同路線 A 絕對對齊。
- `mcp/core/brouter.ts` headless BRouter（hiking-mountain、concurrency 4、失敗→straight 誠實標記）。
- `mcp/core/places.ts` 讀 `mcp/data/official.json`（由 `npm run extract:official` 從 canvas-app.html 抽出：46 gaz／231 trig／940 dp）。
- 底圖 `hm20c` tileUrl＋credit 跟 `src/lib/mapLayers.ts`（LandsD TNC）。

## 點解「講一句」得
弱 agent 只需 call `plan_hike`（server-side 確定性 loop：營地錨定→計數→太短用官方山徑點貪心加長→回頭路誠實報告），
唔使 agent 自己識 drive refine。強 agent 亦可逐個 low-level tool 自己控制。

## 限制／下一增量
- sandbox  outbound 只限 github/npm/pypi，brouter.de 唔通→真實網絡驗證喺用戶機／部署環境做（測試用 mock）。
- render_map PNG（headless tile 拼接）放第二階段；而家回 GeoJSON＋hm20c tile template。
- HTTP/SSE remote transport 放下一增量（而家 stdio）。

## Phase 3.21 — Manual control（強 agent 當人咁揸 DTR）＋HTTP transport
新增 session tools：`new_session`／`add_waypoint`／`move_waypoint`／`delete_waypoint`／`insert_via`／`get_state`／`get_profile`／`get_itinerary`／`set_basemap`／`export_gpx`／`export_map`。
每次 mutate 重計＋回傳真實狀態＋安全警告（離網＝不合格、回頭路＝警告、起終點不可刪）。session 以 `sessionId` 隔離。

## 點比人地嘅 agent 試
### 方法 1：本地 stdio（Claude Desktop／Cursor／任何 MCP client）
`claude_desktop_config.json`（或 Cursor mcp settings）：
```json
{ "mcpServers": { "drawtheroute": { "command": "npm", "args": ["run","mcp"], "cwd": "/path/to/drawtheroute" } } }
```
### 方法 2：HTTP（远程 agent，唔使本地 install）
```
npm run mcp:http        # bind 0.0.0.0:3001，POST /mcp
```
agent／client 指去 `http://<host>:3001/mcp`（Streamable HTTP, JSON response）。
- 而家 sandbox 已起咗 live preview（port 3001）：把 `{preview-host}/mcp` 俾人地 agent 即可試。
- 公眾長期 endpoint：把同一 node server 部署去任何 host（Render／Fly／Vercel container）即可。
### 試一句
> 「用 drawtheroute：猴塘溪＋大灘、3日2夜、40km」→ agent call `plan_hike`。
> 強 agent 想精雕：`new_session`→`add_waypoint(海下)`→`insert_via(白沙澳)`→`get_state`→`export_gpx`。
### 注意
sandbox outbound 唔通 brouter.de→呢度計路會 straight（snapped=false）；真實數字喺你部機／部署環境（通 brouter.de）先準。resolve_place／list_campsites／session 編輯協議而家已可試。
