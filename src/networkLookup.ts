import { isDataCentre } from './dataCentres.ts';
import { ipKey } from './ipAddress.ts';
import type { IpRangeTable } from './ipRangeTable.ts';

export interface NetworkInfo { country: string | null; asn: number | null; network: string | null; dataCentre: boolean }
export interface NetworkTables { countries: IpRangeTable<string>; networks: IpRangeTable<{ asn: number; name: string }> }

let tables: NetworkTables | null = null;

export function useNetworkTables(next: NetworkTables | null): void {
  tables = next;
}

export const networkTablesLoaded = () => tables !== null;

// Null until the tables have loaded, or for an address that can't be parsed
export function lookupNetwork(ip: string | undefined): NetworkInfo | null {
  if (!tables || !ip) return null;
  const key = ipKey(ip);
  if (!key) return null;
  const country = tables.countries.lookup(key);
  const owner = tables.networks.lookup(key);
  return {
    // DB-IP marks unallocated and private space as ZZ
    country: country && country !== 'ZZ' ? country : null,
    asn: owner?.asn ?? null,
    network: owner?.name ?? null,
    dataCentre: isDataCentre(owner?.asn ?? null, owner?.name ?? null),
  };
}
