import type { DatabaseSync } from 'node:sqlite';
import type { BotTool } from './botTools.ts';

export interface Confession { traceId: string; siteId: string; tool: BotTool; actorType: string; actorName: string; surface: string }
export interface ConfessionTally { tool: string; confessions: number; gotPast: number }
// AgentPulse's own attempts to get past its detector, published apart from visitors' confessions
export interface SelfTest { tool: string; note: string; actorType: string; actorName: string; ranJs: boolean; at: string }

// Owns the confessions table: bots that told us what they are, next to what we decided they were
export class ConfessionStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS confessions (
      trace_id TEXT PRIMARY KEY, site_id TEXT NOT NULL, created_at TEXT NOT NULL, tool TEXT NOT NULL,
      actor_type TEXT NOT NULL, actor_name TEXT NOT NULL, surface TEXT NOT NULL)`);
    const columns = new Set((db.prepare('PRAGMA table_info(confessions)').all() as Array<{ name: string }>).map((c) => c.name));
    // 'self_test' can only be written from the server's command line, so the public API can't pass a confession off as ours
    if (!columns.has('source')) db.exec("ALTER TABLE confessions ADD COLUMN source TEXT NOT NULL DEFAULT 'visitor'");
    if (!columns.has('note')) db.exec('ALTER TABLE confessions ADD COLUMN note TEXT');
  }

  // False when this visit has already confessed
  add(c: Confession): boolean {
    const result = this.db
      .prepare('INSERT OR IGNORE INTO confessions (trace_id, site_id, created_at, tool, actor_type, actor_name, surface) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(c.traceId, c.siteId, new Date().toISOString(), c.tool, c.actorType, c.actorName, c.surface);
    return Number(result.changes) > 0;
  }

  addSelfTest(c: Confession, note: string): boolean {
    const result = this.db
      .prepare(`INSERT OR IGNORE INTO confessions (trace_id, site_id, created_at, tool, actor_type, actor_name, surface, source, note)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'self_test', ?)`)
      .run(c.traceId, c.siteId, new Date().toISOString(), c.tool, c.actorType, c.actorName, c.surface, note);
    return Number(result.changes) > 0;
  }

  selfTests(siteId: string): SelfTest[] {
    return this.db
      .prepare(`SELECT tool, note, actor_type AS actorType, actor_name AS actorName, surface, created_at AS at FROM confessions
                WHERE site_id = ? AND source = 'self_test' ORDER BY created_at`)
      .all(siteId)
      .map((r) => ({
        tool: String(r.tool), note: String(r.note ?? ''), actorType: String(r.actorType), actorName: String(r.actorName),
        ranJs: r.surface === 'web_js', at: String(r.at),
      }));
  }

  tally(siteId: string, days: number): ConfessionTally[] {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    return this.db
      .prepare(
        `SELECT tool, COUNT(*) AS confessions, SUM(actor_type = 'human') AS gotPast FROM confessions
         WHERE site_id = ? AND created_at >= ? AND source = 'visitor' GROUP BY tool ORDER BY gotPast DESC, confessions DESC`
      )
      .all(siteId, cutoff)
      .map((r) => ({ tool: String(r.tool), confessions: Number(r.confessions), gotPast: Number(r.gotPast) }));
  }
}

const stores = new WeakMap<DatabaseSync, ConfessionStore>();

export function confessionsFor(db: DatabaseSync): ConfessionStore {
  let found = stores.get(db);
  if (!found) {
    found = new ConfessionStore(db);
    stores.set(db, found);
  }
  return found;
}
