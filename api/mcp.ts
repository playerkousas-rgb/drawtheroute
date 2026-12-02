/**
 * api/mcp.ts — Vercel serverless function（Streamable HTTP, stateless per-request）。
 * 复用 buildMcpServer()；Vercel outbound 通 brouter.de→remote agent 拿真實 BRouter 數字。
 * 自動波（plan_hike/plan_route/resolve_place/list_campsites）stateless 完全得；
 * 手動波 session 為 in-memory（warm lambda 內有效）——跨 invocation 持久化需 KV（下一增量）。
 * Agent connect：https://<project>.vercel.app/api/mcp （POST）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildMcpServer } from '../mcp/server';

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.statusCode = 405; res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'stateless: POST only' }));
    return;
  }
  const mcp = buildMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close(); mcp.close(); });
  await mcp.connect(transport);
  const body = (req as any).body ?? await readBody(req);
  await transport.handleRequest(req, res, body);
}
