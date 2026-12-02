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

test('Vercel api/mcp handler：POST tools/list 回 16 tools', async () => {
  const s = await serve();
  const j: any = await post(s.url, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.ok((j.result.tools || []).length >= 16);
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
