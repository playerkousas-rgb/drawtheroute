/**
 * http.ts — Streamable HTTP transport（npm run mcp:http），俾人地嘅 agent 远程試。
 * Stateless per-request（serverless-friendly）；manual session 狀態以 sessionId tool 參數隔離、跨 request 保留。
 * Bind 0.0.0.0；POST /mcp（enableJsonResponse）。部署去任何 host 即可俾公眾 agent  connect。
 */
import http from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildMcpServer } from './server';

const PORT = Number(process.env.MCP_PORT || 3001);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname !== '/mcp') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'use POST /mcp' })); return; }
  if (req.method !== 'POST') { res.writeHead(405, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'stateless: POST only' })); return; }
  try {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const mcp = buildMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { transport.close(); mcp.close(); });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: String(e) })); }
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`DrawTheRoute MCP HTTP on :${PORT}/mcp`));
