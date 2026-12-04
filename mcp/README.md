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
| `resolve_place` | 官方／已核實座標（永不 AI 估）；名稱正規化跟 Canvas 3.20；營地另回 landmass／district |
| `list_campsites` | 全部 AFCD 官方營地，連 landmass／district（相連兩晚必須同一連接陸塊） |
| `preflight_camps` | **識預判**：一組營地未計路就判斷係咪同一連接陸塊；隔海（西貢＋大嶼山）→needs_input＋blockers＋同陸塊官方替代 |
| `import_gpx` | **識抄真實路線**：食 GPX（XML／URL）→deterministic parse＋Douglas-Peucker 簡化做 CP 骨架→可即時 BRouter 貼路驗證。座標唔經 LLM 把口 |
| `plan_route` | 真實 BRouter hiking-mountain legs＋snapped |
| `transport_near` | **Reverse query**：營地＋目標里數→反查邊個官方交通站（巴士／小巴／鐵路）真實山徑距≈X km（領隊反過來想 D1/D3 端點） |
| `daylight_window` | 某日香港日照窗口（日出起步／日落前 buffer 到營）——時間硬條件 |
| `leader_principles` | 領隊操作系統（3.24 識預判／識講嘢／識上網／識抄路線＋reverse day-budget／日照硬閘／兩階段路程表／只守用戶約束／報告一致） |

## 核心 reuse（單一真相源）
- `mcp/core/orchestrator.ts` 复用 `src/services/routeAnalysis.ts`（analyzeRoute，純函數）→ 數字同路線 A 絕對對齊。
- `mcp/core/brouter.ts` headless BRouter（hiking-mountain、concurrency 4、失敗→straight 誠實標記）。
- `mcp/core/places.ts` 讀 `mcp/data/official.json`（由 `npm run extract:official` 從 canvas-app.html 抽出：46 gaz／231 trig／940 dp）。
- 底圖 `hm20c` tileUrl＋credit 跟 `src/lib/mapLayers.ts`（LandsD TNC）。

## 點解「講一句」得
弱 agent 只需 call `plan_hike`（server-side 確定性 loop：營地錨定→計數→太短用官方山徑點貪心加長→回頭路誠實報告），
唔使 agent 自己識 drive refine。強 agent 亦可逐個 low-level tool 自己控制。

## 限制／下一增量
- sandbox outbound 只限 github/npm/pypi，brouter.de 唔通→真實網絡驗證喺用戶機／部署環境做（測試用 mock）。**Vercel production 通 brouter.de→remote agent 真實數字。**
- render_map PNG（headless tile 拼接）放第二階段；而家回 GeoJSON＋hm20c tile template。
- 手動波 session in-memory（warm lambda 內有效）；跨 invocation 持久化需 Vercel KV／Redis（下一增量）。自動波 plan_hike 完全 stateless，Vercel 穩定。
- stateless POST-only（GET SSE→405）；大部分 MCP client（initialize＋POST）得。

## Vercel 部署（公開 agent endpoint）
- **Production MCP URL：`https://drawtheroute-yd8p.vercel.app/api/mcp`**（POST JSON-RPC；headers `Content-Type: application/json`、`Accept: application/json, text/event-stream`）。
- `api/mcp.ts` Vercel Node function 复用 `buildMcpServer()`；`vercel.json` functions maxDuration 60；SPA rewrite `handle:filesystem` 先於 `/api`，唔會吞咗 endpoint。
- 任何支援 Streamable HTTP 嘅 MCP client：
```json
{ "mcpServers": { "drawtheroute": { "type": "streamable-http", "url": "https://drawtheroute-yd8p.vercel.app/api/mcp" } } }
```
- 路線 A（Canvas／web，唔使 agent）：`https://drawtheroute-yd8p.vercel.app`。

## Phase 3.25 — DTR 係基準，Gemini 係插件（bridge 1.1.0 additive）
用戶定調：**DTR 係所有嘢嘅基準，Gemini 係可有可無嘅插件** ⇒ 唔准改 DTR 行為。
- bridge **純增量**：`route:result` 多可選 `profile`（DTR 已計好嘅 elevationProfile，之前計完即棄）＋`naismith`；`route:plan`／`route:options` 收可選 `naismith`（per-request，唔改 App state／UI）。冇帶＝預設 3.5／7／2，行為同 1.0.0 完全一致。BRIDGE_VERSION 1.1.0。
- `src/App.tsx`／hooks／components／services／lib **零改動**。
- Canvas 插件新增：步速／上落20m 需時輸入（交 DTR 計）、路程表（parity MCP buildDaySchedule）、SVG 橫切面（食 DTR profile，唔自己 call 高程 API）、引擎完全隱藏、**任何失敗路徑都照出大圖**、領隊完整 digest＋保留對話＋失敗自動入對話。
- MCP 側今輪無改動（仍 v3.24.0／20 tools）；`import_gpx`／`preflight_camps` 照用。
- 驗證：BUILD_OK；**122/122**（+embed6＋canvas_output9＋canvas_runtime6）；slim 17/17。首次有 jsdom runtime 測試。

## Phase 3.24 — 領隊 agent 升級（識預判／識講嘢／識上網／識抄真實路線）
盲點：一直當 Gemini 係「一次性 JSON 產生器」，但佢本質係識對話、識上網、識研究嘅 LLM。呢個 phase 放返佢把口＋俾佢工具，DTR 做驗證網。
- **識預判（Phase 0）**：由 AFCD 官方 siteId prefix 推導陸塊（SKW/SKE/MOS/PC/PSL/SM/TL/TMS＝新界相連；LN/LS＝大嶼山；PCE/TLF＝離島）。相連兩晚營地隔海（西貢＋大嶼山）＝行唔通，**未 call BRouter 就回 `needs_input`＋blockers＋同陸塊官方替代**（`preflight_camps`／orchestrator 自動）。只挑戰明顯矛盾，唔發明約束；單離島行程合法。
- **識講嘢**：`plan_hike` 跨陸塊回 `status=needs_input`，agent 收到要**問返用戶**，唔好夾硬計、唔好靜靜雞換營地。`leader_principles` 加「卡住就問、唔好估」。
- **識上網**：Canvas `callGemini` 開 `google_search`＋`url_context`，model 升級 `gemini-2.5-flash`（2.0-flash 已退役）；保留 text output＋extractJSON（唔用 responseMimeType，避免同 grounding 撞）。MCP agent 自帶 search；所有地名／座標／交通站必須通過 DTR 核實。
- **識抄真實路線**：`import_gpx`（Canvas＋MCP）食 GPX→deterministic parse＋簡化→DTR 貼路＋真實數字＋gate 驗證。LLM 只負責搵路線，座標唔經 LLM 把口（避免 transcription 錯）。抄返嚟只係骨架，來源要 attribution。
- **驗證網不變**：LLM 搵錯／抄錯→gazetteer（營地）／BRouter 貼路（CP）／跨海 gate／日照 gate 照樣捉到，誠實不合格。LLM 只係提議，DTR 先係裁判。
- 驗證：BUILD_OK＋slim 全綠；**101/101**（+landmass5＋gpx4＋canvas_leader4＋api1）。

## Phase 3.23 — 領隊操作系統（官方運輸網絡＋reverse day-budget＋日照硬閘＋兩階段路程表）
- **官方運輸網絡**：1402 個交通站（巴士＋專線小巴＋鐵路，運輸署／巴士公司開放數據），唔再係 5 個手砌徑口。Gemini 唔再困死北潭涌——全港真實乘車點睇得見。
- **Reverse day-budget**：D1/D3 目標里數反查交通站（`transport_near`，真實山徑距）→環線日＝總距−D1−D3。orchestrator 自動做；Canvas prompt＋注入候選。
- **日照硬閘**：日出起步、天黑前−60 分鐘到營；純步行時間（全程負重）须 fit 窗口（`daylight_window`）。
- **兩階段路程表**：階段 A 定路線（唔計小休）；階段 B 路線定咗先標注小休／午餐時間軸，再核天黑前到營。
- 範圍：只管路線＋交通物流＋日照；水源／逃生／天氣／法律／方向交用戶。
- 驗證：BUILD_OK＋87/87。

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
