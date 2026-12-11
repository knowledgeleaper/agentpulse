import type { DatabaseSync } from 'node:sqlite';
import { lookupNetwork } from './networkLookup.ts';

const migrated = new WeakSet<DatabaseSync>();

export function ensureNetworkColumns(db: DatabaseSync): void {
  if (migrated.has(db)) return;
  const have = new Set((db.prepare('PRAGMA table_info(events)').all() as Array<{ name: string }>).map((c) => c.name));
  const columns: Record<string, string> = { country: 'TEXT', asn: 'INTEGER', network: 'TEXT', data_centre: 'INTEGER' };
  for (const [name, type] of Object.entries(columns)) if (!have.has(name)) db.exec(`ALTER TABLE events ADD COLUMN ${name} ${type}`);
  migrated.add(db);
}

// Stores where the request came from, never the address itself; a merged row keeps what it already had
export function recordNetwork(db: DatabaseSync, eventId: number, ip: string | undefined): void {
  ensureNetworkColumns(db);
  const found = lookupNetwork(ip);
  if (!found) return;
  db.prepare(
    `UPDATE events SET country = COALESCE(country, ?), asn = COALESCE(asn, ?), network = COALESCE(network, ?),
       data_centre = COALESCE(data_centre, ?) WHERE id = ?`
  ).run(found.country, found.asn, found.network, found.dataCentre ? 1 : 0, eventId);
}
