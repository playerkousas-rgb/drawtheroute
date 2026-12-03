// 由 canvas-app.html 抽官方數據做 MCP shared module（route A 不動；單一真相源=html）
import fs from 'node:fs';
const html = fs.readFileSync(new URL('../canvas-app.html', import.meta.url), 'utf8');
const a = html.indexOf('const GAZETTEER');
const b = html.indexOf('function findDistancePost');
const region = html.slice(a, b);
const get = new Function(region + ';return {GAZETTEER,TRIG_DATA,TRIG_ZH,DP_DATA,DP_TRAILS,TRANSPORT_DATA};');
const d = get();
fs.mkdirSync(new URL('../mcp/data', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('../mcp/data/official.json', import.meta.url), JSON.stringify(d));
console.log('extracted', d.GAZETTEER.length, 'gaz,', d.TRIG_DATA.length, 'trig,', d.DP_DATA.length, 'dp,', (d.TRANSPORT_DATA||[]).length, 'transport');
