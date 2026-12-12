import { createInterface } from 'node:readline';
import type { AnalyticsStore } from './db.ts';
import { buildOverviewReport, querySemanticMetric, SEMANTIC_METRICS } from './metrics.ts';
import { fullAccess, type McpScope } from './mcpScope.ts';
import { listSessionJourneys } from './sessionJourneys.ts';
import type { IngestPayload } from './types.ts';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: 'list_sites',
    description: 'List all registered websites/properties tracked in AgentPulse along with 24h event counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_metrics',
    description: 'List all deterministic semantic analytics metrics supported by AgentPulse.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'query_metric',
    description: `Query a semantic metric: ${Object.keys(SEMANTIC_METRICS).join(', ')}. Call list_metrics for what each one returns.`,
    inputSchema: {
      type: 'object',
      properties: {
        metric: { type: 'string' },
        siteId: { type: 'string', description: 'From list_sites; optional when you can read only one site' },
        windowHours: { type: 'number', default: 24 },
      },
      required: ['metric'],
    },
  },
  {
    name: 'get_overview',
    description: 'Get the unified multi-actor overview (humans, browser agents, AI proxies, indexers, MCP tools, and readiness issues).',
    inputSchema: {
      type: 'object',
      properties: {
        siteId: { type: 'string', description: 'From list_sites; optional when you can read only one site' },
        windowHours: { type: 'number', default: 24 },
      },
    },
  },
  {
    name: 'inspect_ai_readiness',
    description: 'Inspect HTTP errors, rate limits, and empty JS shells encountered by AI user-proxies and search indexers.',
    inputSchema: {
      type: 'object',
      properties: {
        siteId: { type: 'string', description: 'From list_sites; optional when you can read only one site' },
        windowHours: { type: 'number', default: 24 },
      },
    },
  },
  {
    name: 'list_sessions',
    description: 'List recent browser sessions with each visitor\'s journey: pages in order, time on each page, and whether it was a human or an agent.',
    inputSchema: {
      type: 'object',
      properties: {
        siteId: { type: 'string', description: 'From list_sites; optional when you can read only one site' },
        limit: { type: 'number', default: 20 },
      },
    },
  },
  {
    name: 'list_recent_events',
    description: 'List the most recent raw events across Edge, Browser JS, and MCP surfaces.',
    inputSchema: {
      type: 'object',
      properties: {
        siteId: { type: 'string', description: 'From list_sites; optional when you can read only one site' },
        limit: { type: 'number', default: 25 },
      },
    },
  },
  {
    name: 'get_credit',
    description: 'The prepaid AgentPulse credit on this account: balance, daily spending cap, recent spending, and how to spend it or ask your owner to top it up.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'rotate_token',
    description: 'Replace the bearer token this connection uses. Returns a new token; the current one stops working immediately, so update your MCP configuration with the new token before the next call.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

export function handleMcpRequest(
  store: AnalyticsStore,
  req: JsonRpcRequest,
  scope: McpScope = fullAccess(store)
): Record<string, unknown> | null {
  if (req.method === 'notifications/initialized') {
    return null;
  }

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: {
        protocolVersion: PROTOCOL_VERSIONS.includes(String(req.params?.protocolVersion)) ? req.params?.protocolVersion : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'agentpulse-mcp', version: '0.1.0' },
      },
    };
  }

  if (req.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id: req.id ?? null,
      result: { tools: MCP_TOOLS },
    };
  }

  if (req.method === 'tools/call') {
    const params = req.params ?? {};
    const toolName = String(params.name ?? '');
    const args = (params.arguments ?? {}) as Record<string, unknown>;
    const siteId = typeof args.siteId === 'string' && args.siteId ? args.siteId : scope.defaultSiteId();
    const windowHours = typeof args.windowHours === 'number' ? args.windowHours : 24;

    try {
      let data: unknown;
      if (toolName !== 'list_sites' && toolName !== 'list_metrics' && toolName !== 'rotate_token' && toolName !== 'get_credit') scope.assertReadable(siteId);
      if (toolName === 'rotate_token') {
        if (!scope.rotateToken) throw new Error('This connection has no rotatable token (a server environment token, or a local stdio connection).');
        const { token } = scope.rotateToken();
        data = { token, note: 'Your previous token no longer works. Replace it in your MCP configuration now.' };
      } else if (toolName === 'get_credit') {
        if (!scope.credit) throw new Error('This connection has no account with credit (a local stdio connection).');
        data = scope.credit();
      } else if (toolName === 'list_sites') {
        data = scope.sites();
      } else if (toolName === 'list_metrics') {
        data = Object.values(SEMANTIC_METRICS).map((m) => ({ name: m.name, description: m.description }));
      } else if (toolName === 'query_metric') {
        data = querySemanticMetric(store, String(args.metric ?? ''), siteId, windowHours);
      } else if (toolName === 'get_overview') {
        data = buildOverviewReport(store, siteId, windowHours);
      } else if (toolName === 'inspect_ai_readiness') {
        const overview = buildOverviewReport(store, siteId, windowHours);
        data = {
          siteId,
          windowHours,
          issues: overview.aiReadinessIssues,
          correlations: overview.agentToHumanCorrelations,
        };
      } else if (toolName === 'list_sessions') {
        const limit = typeof args.limit === 'number' ? Math.min(args.limit, 100) : 20;
        data = listSessionJourneys(store, siteId, limit);
      } else if (toolName === 'list_recent_events') {
        const limit = typeof args.limit === 'number' ? Math.min(args.limit, 200) : 25;
        data = store.listRecent(siteId, limit);
      } else {
        return {
          jsonrpc: '2.0',
          id: req.id ?? null,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id: req.id ?? null,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}

/**
 * Starts a stdio MCP server so Claude Code, Cursor, or Claude Desktop can query AgentPulse directly.
 */
export function startStdioMcpServer(store: AnalyticsStore): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const res = handleMcpRequest(store, req);
      if (res) {
        process.stdout.write(`${JSON.stringify(res)}\n`);
      }
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : 'Parse error' },
        })}\n`
      );
    }
  });
}

/**
 * Helper SDK for external MCP server builders to report tool-call telemetry into AgentPulse.
 */
export async function instrumentMcpTool<T>(
  options: {
    endpoint: string;
    siteId?: string;
    clientName: string;
    clientVersion?: string;
    toolName: string;
    sessionId?: string;
  },
  fn: () => Promise<T>
): Promise<T> {
  const started = Date.now();
  let success = true;
  try {
    return await fn();
  } catch (err) {
    success = false;
    throw err;
  } finally {
    const payload: IngestPayload = {
      siteId: options.siteId ?? 'default',
      sessionId: options.sessionId,
      surface: 'mcp_tool',
      eventName: 'mcp_call',
      path: `/mcp/${options.toolName}`,
      mcpClientName: options.clientName,
      mcpClientVersion: options.clientVersion,
      mcpToolName: options.toolName,
      mcpSuccess: success,
      durationMs: Date.now() - started,
      statusCode: success ? 200 : 500,
    };
    fetch(options.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }
}
