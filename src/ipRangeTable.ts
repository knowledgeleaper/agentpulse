import type { IpKey } from './ipAddress.ts';

class Ranges<K extends number | bigint> {
  starts: K[] = [];
  ends: K[] = [];
  values: number[] = [];

  find(key: K): number | undefined {
    let lo = 0;
    let hi = this.starts.length - 1;
    let hit = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.starts[mid] <= key) {
        hit = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return hit >= 0 && key <= this.ends[hit] ? this.values[hit] : undefined;
  }
}

// Address ranges to a value; rows must be added in ascending order, as the DB-IP files list them
export class IpRangeTable<T> {
  private readonly four = new Ranges<number>();
  private readonly six = new Ranges<bigint>();
  private readonly distinct: T[] = [];
  private readonly indexOf = new Map<string, number>();

  add(start: IpKey, end: IpKey, value: T): void {
    const id = JSON.stringify(value);
    let index = this.indexOf.get(id);
    if (index === undefined) {
      index = this.distinct.push(value) - 1;
      this.indexOf.set(id, index);
    }
    const ranges = start.family === 4 ? this.four : this.six;
    (ranges.starts as Array<number | bigint>).push(start.key);
    (ranges.ends as Array<number | bigint>).push(end.key);
    ranges.values.push(index);
  }

  lookup(ip: IpKey): T | undefined {
    const index = ip.family === 4 ? this.four.find(ip.key) : this.six.find(ip.key);
    return index === undefined ? undefined : this.distinct[index];
  }

  get size(): number {
    return this.four.starts.length + this.six.starts.length;
  }
}
