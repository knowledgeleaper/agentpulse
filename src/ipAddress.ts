// An address as a sortable key: IPv4 as a 32-bit number, IPv6 by its first 64 bits (enough to tell networks apart)
export type IpKey = { family: 4; key: number } | { family: 6; key: bigint };

function v4(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return null;
    n = n * 256 + Number(p);
  }
  return n;
}

function v6High(ip: string): bigint | null {
  if (!/^[0-9a-f:]+$/i.test(ip) || ip.split('::').length > 2) return null;
  const [head, tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = ip.includes('::') && tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  if (groups.length !== 8 || groups.some((g) => g.length > 4)) return null;
  return groups.slice(0, 4).reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g || '0', 16)), 0n);
}

export function ipKey(raw: string): IpKey | null {
  const ip = raw.trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  const four = v4(mapped ? mapped[1] : ip);
  if (four !== null) return { family: 4, key: four };
  const six = ip.includes(':') ? v6High(ip) : null;
  return six === null ? null : { family: 6, key: six };
}
