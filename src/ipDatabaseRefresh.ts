import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readDbipFiles } from './dbipFiles.ts';
import { useNetworkTables } from './networkLookup.ts';

// DB-IP Lite: free under CC BY 4.0, published monthly. Attribution: "IP Geolocation by DB-IP" (https://db-ip.com)
const SOURCE = 'https://download.db-ip.com/free';
const KINDS = ['country', 'asn'] as const;
const DAY_MS = 86_400_000;

const fileName = (kind: string, month: string) => `dbip-${kind}-lite-${month}.csv.gz`;

function recentMonths(now: Date): string[] {
  const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return [now, previous].map((d) => d.toISOString().slice(0, 7));
}

async function download(url: string, path: string): Promise<boolean> {
  const response = await fetch(url);
  if (!response.ok || !response.body) return false;
  const partial = `${path}.partial`;
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(partial));
  renameSync(partial, path);
  return true;
}

// The newest month whose two files are on disk, downloading this month's (or last month's, early in a month) if needed
async function newestMonth(dir: string, now: Date): Promise<string | null> {
  for (const month of recentMonths(now)) {
    const paths = KINDS.map((kind) => join(dir, fileName(kind, month)));
    if (paths.every((p) => existsSync(p))) return month;
    try {
      let complete = true;
      for (const [i, kind] of KINDS.entries()) {
        if (!existsSync(paths[i])) complete = (await download(`${SOURCE}/${fileName(kind, month)}`, paths[i])) && complete;
      }
      if (complete) return month;
    } catch (err) {
      console.error(`IP database download failed for ${month}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return null;
}

function removeOlder(dir: string, keep: string): void {
  for (const name of readdirSync(dir)) {
    if (/^dbip-(country|asn)-lite-\d{4}-\d{2}\.csv\.gz(\.partial)?$/.test(name) && !name.includes(keep)) unlinkSync(join(dir, name));
  }
}

let loadedMonth: string | null = null;

export async function refreshIpDatabase(dir: string, now = new Date()): Promise<string | null> {
  mkdirSync(dir, { recursive: true });
  const month = await newestMonth(dir, now);
  if (!month || month === loadedMonth) return loadedMonth;
  const started = Date.now();
  useNetworkTables(await readDbipFiles(join(dir, fileName('country', month)), join(dir, fileName('asn', month))));
  loadedMonth = month;
  removeOlder(dir, month);
  console.log(`IP database ${month} loaded in ${Date.now() - started}ms`);
  return month;
}

export function keepIpDatabaseFresh(dir: string): void {
  const run = () => refreshIpDatabase(dir).catch((err) => console.error(`IP database: ${err instanceof Error ? err.message : err}`));
  void run();
  setInterval(run, DAY_MS).unref();
}
