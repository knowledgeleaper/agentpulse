import type { AnalyticsStore } from './db.ts';
import { handleMcpRequest, type JsonRpcRequest } from './mcp.ts';
import type { McpScope } from './mcpScope.ts';

export interface McpHttpReply { status: number; headers: Record<string, string>; body?: unknown }

const json = (status: number, body: unknown): McpHttpReply => ({ status, headers: { 'content-type': 'application/json' }, body });

const rpcError = (code: number, message: string) => json(400, { jsonrpc: '2.0', id: null, error: { code, message } });

// Streamable HTTP without the optional SSE stream: every request is answered with one JSON response
export function answerMcpPost(store: AnalyticsStore, scope: McpScope, rawBody: string): McpHttpReply {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return rpcError(-32700, 'Parse error: the body must be a JSON-RPC 2.0 message');
  }
  const messages = (Array.isArray(parsed) ? parsed : [parsed]) as JsonRpcRequest[];
  if (!messages.length || messages.some((m) => !m || typeof m.method !== 'string')) {
    return rpcError(-32600, 'Invalid request: expected a JSON-RPC 2.0 message with a method');
  }
  const replies = messages.map((m) => handleMcpRequest(store, m, scope)).filter((r) => r !== null);
  if (!replies.length) return { status: 202, headers: {} };
  return json(200, Array.isArray(parsed) ? replies : replies[0]);
}

export const MCP_METHOD_NOT_ALLOWED: McpHttpReply = {
  status: 405,
  headers: { allow: 'POST', 'content-type': 'application/json' },
  body: { error: 'This MCP server answers POST requests only; it has no server-sent event stream.' },
};

export function mcpUnauthorized(publicUrl: string): McpHttpReply {
  return {
    status: 401,
    headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="agentpulse"' },
    body: {
      error: 'Send your AgentPulse API token as "Authorization: Bearer <token>".',
      getAToken: `POST ${publicUrl}/api/sites (x402) returns a site and a token; see ${publicUrl}/llms.txt`,
    },
  };
}
