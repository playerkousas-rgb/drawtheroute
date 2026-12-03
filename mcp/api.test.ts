// Vercel serverless handler integration test：用真 node:http server 包 handler，POST tools/list＋resolve_place。
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handler from '../api/mcp';

function serve(): Promise<{ url: string; close: () => void }> {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => { handler(req as any, res); });
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as any).port;
      resolve({ url: `http://127.0.0.1:${port}/`, close: () => srv.close() });
    });
  });
}
const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) }).then(r => r.json());

test('Vercel api/mcp handler：POST tools/list 回 20 tools（3.24 加 preflight_camps＋import_gpx）', async () => {
  const s = await serve();
  const j: any = await post(s.url, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.ok((j.result.tools || []).length >= 20);
  const names = (j.result.tools || []).map((t: any) => t.name);
  assert.ok(names.includes('preflight_camps') && names.includes('import_gpx'));
  s.close();
});

test('Vercel api/mcp handler：import_gpx parse＋preflight_camps 跨陸塊 needs_input', async () => {
  const s = await serve();
  const gpx = '<gpx><trk><trkseg><trkpt lat="22.40" lon="114.32"/><trkpt lat="22.41" lon="114.33"/><trkpt lat="22.42" lon="114.34"/></trkseg></trk></gpx>';
  const j: any = await post(s.url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'import_gpx', arguments: { gpx } } });
  assert.ok(j.result.content[0].text.includes('GPX 起點'), 'import_gpx 回骨架');
  const p: any = await post(s.url, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'preflight_camps', arguments: { camps: ['猴塘溪營地', '南山營地'] } } });
  assert.ok(p.result.content[0].text.includes('"ok": false'), '跨陸塊 preflight block');
  assert.ok(p.result.content[0].text.includes('大灘營地'), '回同陸塊替代');
  s.close();
});

test('Vercel api/mcp handler：resolve_place 官方水浪窩＋GET 405', async () => {
  const s = await serve();
  const j: any = await post(s.url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'resolve_place', arguments: { name: '水浪窩巴士站（企嶺下）' } } });
  assert.ok(j.result.content[0].text.includes('水浪窩營地'));
  const g = await fetch(s.url, { method: 'GET' });
  assert.equal(g.status, 405);
  s.close();
});
