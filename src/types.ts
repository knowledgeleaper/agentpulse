export type ActorType =
  | 'human'
  // Looked like a browser at the server, but the page script never reported in
  | 'unconfirmed_browser'
  | 'browser_agent'
  | 'ai_user_proxy'
  | 'ai_search_indexer'
  | 'ai_trainer'
  | 'mcp_client'
  | 'generic_bot'
  | 'spoofed_or_scraper';

export type SurfaceType = 'web_js' | 'http_edge' | 'mcp_tool' | 'api';

export interface BehavioralSignals {
  webdriver?: boolean;
  headless?: boolean;
  pointerEntropy?: number; // 0 = perfectly linear / synthetic, >0.25 = natural human variance
  scrollEvents?: number;
  dwellMs?: number;
  viewportMissing?: boolean;
  pointerSamples?: number;
  clicks?: number;
  // Mouse presses where the cursor hadn't travelled to the spot
  teleportClicks?: number;
  softwareGl?: boolean;
  // The User-Agent's Chrome version differs from the browser's own client hints: the User-Agent was rewritten
  uaMismatch?: boolean;
  impossibleWindow?: boolean;
  noPlugins?: boolean;
  emptyShell?: boolean; // true if edge detected JS-only root with minimal text
  // Set only when the edge saw the request headers; null means the browser-sent Sec-Fetch-* header was absent
  secFetch?: { mode: string | null; dest: string | null };
  // Host named in a Web Bot Auth Signature-Agent header; the signature itself isn't verified yet
  signatureAgent?: string;
}

export interface IngestPayload {
  siteId?: string;
  traceId?: string;
  sessionId?: string;
  actorId?: string;
  surface: SurfaceType;
  eventName: string;
  path?: string;
  referrer?: string;
  userAgent?: string;
  ip?: string;
  statusCode?: number;
  bytesOut?: number;
  durationMs?: number;
  acceptHeader?: string;
  mcpClientName?: string;
  mcpClientVersion?: string;
  mcpToolName?: string;
  mcpSuccess?: boolean;
  behavior?: BehavioralSignals;
  props?: Record<string, unknown>;
  timestamp?: string;
}

export interface StoredEvent {
  id: number;
  timestamp: string;
  siteId: string;
  traceId: string | null;
  sessionId: string | null;
  actorId: string;
  actorType: ActorType;
  actorName: string;
  surface: SurfaceType;
  eventName: string;
  path: string;
  referrer: string | null;
  statusCode: number | null;
  bytesOut: number | null;
  durationMs: number | null;
  confidence: number;
  mergedCount: number;
  props: Record<string, unknown>;
}

export interface ClassificationResult {
  actorType: ActorType;
  actorName: string;
  confidence: number;
  reasons: string[];
}

export interface SiteRecord {
  siteId: string;
  name: string;
  domain: string | null;
  hasIngestKey: boolean;
  createdAt: string;
  events24h?: number;
}

export interface UpsertSiteInput {
  siteId: string;
  name?: string;
  domain?: string | null;
  ingestKey?: string | null;
}

export type GlobalRole = 'owner' | 'member';
export type SiteRole = 'owner' | 'analyst' | 'viewer';

export interface UserRecord {
  id: number;
  email: string;
  role: GlobalRole;
  createdAt: string;
}

export interface SiteMembership {
  userId: number;
  siteId: string;
  role: SiteRole;
}

export interface AuthContext {
  user: UserRecord;
  via: 'session' | 'api_token';
}
