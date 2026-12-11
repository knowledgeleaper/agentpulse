import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { ipKey } from './ipAddress.ts';
import { IpRangeTable } from './ipRangeTable.ts';
import type { NetworkTables } from './networkLookup.ts';

async function* rows(path: string): AsyncGenerator<string> {
  const lines = createInterface({ input: createReadStream(path).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) if (line) yield line;
}

async function countryTable(path: string): Promise<IpRangeTable<string>> {
  const table = new IpRangeTable<string>();
  for await (const line of rows(path)) {
    const [start, end, country] = line.split(',');
    const a = ipKey(start);
    const b = ipKey(end);
    if (a && b && a.family === b.family) table.add(a, b, country);
  }
  return table;
}

async function networkTable(path: string): Promise<IpRangeTable<{ asn: number; name: string }>> {
  const table = new IpRangeTable<{ asn: number; name: string }>();
  for await (const line of rows(path)) {
    // start,end,asn,"Name, possibly with commas"
    const first = line.indexOf(',');
    const second = line.indexOf(',', first + 1);
    const third = line.indexOf(',', second + 1);
    const a = ipKey(line.slice(0, first));
    const b = ipKey(line.slice(first + 1, second));
    const asn = Number(line.slice(second + 1, third));
    const name = line.slice(third + 1).replace(/^"|"$/g, '').replace(/""/g, '"');
    if (a && b && a.family === b.family && Number.isInteger(asn)) table.add(a, b, { asn, name });
  }
  return table;
}

export async function readDbipFiles(countryPath: string, asnPath: string): Promise<NetworkTables> {
  const [countries, networks] = await Promise.all([countryTable(countryPath), networkTable(asnPath)]);
  return { countries, networks };
}
