/**
 * Turns one day of one log's rows into its stored counts, so that no
 * stored count describes fewer than `min_group_size` people. Client-safe,
 * pure.
 *
 * 1. Rows are grouped by all their dimensions; each group counts its rows
 *    (`events`) and its distinct people.
 * 2. A group involving nobody (a server error with no signed-in user) or at
 *    least `min_group_size` people is kept as it is.
 * 3. The others lose their secondary dimensions (set to {@link SUPPRESSED})
 *    and are merged with the others sharing their primary dimensions; a
 *    merged group that now reaches the minimum is kept.
 * 4. Whatever is left becomes one row with every dimension suppressed. Its
 *    event count is exact; its people count is null when under the minimum.
 *
 * The events of a day's rows always add up to the rows read, and no row
 * has a people count between 1 and `min_group_size - 1`.
 */
import type { RolledUpRow } from "./row-dimensions";
import {
  ROLLUP_LOGS,
  SUPPRESSED,
  rollupDimensionNames,
  type RollupDimensionValue,
  type RollupDimensions,
  type RollupLog,
  type RollupRow,
} from "./rollup-logs";

/** Smallest and largest minimum group size the setting accepts. */
export const MIN_GROUP_SIZE_FLOOR = 2;
export const MIN_GROUP_SIZE_CEILING = 1000;

interface Group {
  dimensions: Record<string, RollupDimensionValue>;
  events: number;
  people: Set<string>;
}

function keyOf(names: readonly string[], dimensions: RollupDimensions): string {
  return JSON.stringify(names.map((name) => dimensions[name] ?? null));
}

function mergeInto(target: Map<string, Group>, key: string, group: Group): void {
  const existing: Group | undefined = target.get(key);
  if (!existing) {
    target.set(key, { dimensions: { ...group.dimensions }, events: group.events, people: new Set(group.people) });
    return;
  }
  existing.events += group.events;
  for (const person of group.people) existing.people.add(person);
}

export class RollupAccumulator {
  private readonly names: readonly string[];
  private readonly groups = new Map<string, Group>();
  private read: number = 0;

  constructor(private readonly log: RollupLog) {
    this.names = rollupDimensionNames(log);
  }

  /** Rows added so far. */
  get rowsRead(): number {
    return this.read;
  }

  add(row: RolledUpRow): void {
    const dimensions: Record<string, RollupDimensionValue> = {};
    for (const name of this.names) dimensions[name] = row.dimensions[name] ?? null;
    const people = new Set<string>(row.person === null ? [] : [row.person]);
    mergeInto(this.groups, keyOf(this.names, dimensions), { dimensions, events: 1, people });
    this.read += 1;
  }

  /** The counts to store, largest first. */
  finish(min_group_size: number): RollupRow[] {
    if (!Number.isInteger(min_group_size) || min_group_size < MIN_GROUP_SIZE_FLOOR) {
      throw new RangeError(`min_group_size must be an integer of at least ${MIN_GROUP_SIZE_FLOOR}`);
    }
    const shown = (group: Group): boolean => group.people.size === 0 || group.people.size >= min_group_size;
    const kept = new Map<string, Group>();
    const generalized = new Map<string, Group>();
    const secondary: readonly string[] = ROLLUP_LOGS[this.log].secondary;

    for (const [key, group] of this.groups) {
      if (shown(group)) {
        mergeInto(kept, key, group);
        continue;
      }
      const dimensions: Record<string, RollupDimensionValue> = { ...group.dimensions };
      for (const name of secondary) dimensions[name] = SUPPRESSED;
      mergeInto(generalized, keyOf(this.names, dimensions), { ...group, dimensions });
    }

    const remainder: Group = {
      dimensions: Object.fromEntries(this.names.map((name) => [name, SUPPRESSED])),
      events: 0,
      people: new Set<string>(),
    };
    for (const [key, group] of generalized) {
      if (shown(group)) {
        mergeInto(kept, key, group);
      } else {
        remainder.events += group.events;
        for (const person of group.people) remainder.people.add(person);
      }
    }

    const rows: RollupRow[] = [...kept.values()].map((group) => ({
      dimensions: group.dimensions,
      events: group.events,
      people: group.people.size,
    }));
    if (remainder.events > 0) {
      rows.push({
        dimensions: remainder.dimensions,
        events: remainder.events,
        people: remainder.people.size === 0 ? 0 : remainder.people.size >= min_group_size ? remainder.people.size : null,
      });
    }
    return rows.sort(
      (a, b) =>
        b.events - a.events || keyOf(this.names, a.dimensions).localeCompare(keyOf(this.names, b.dimensions)),
    );
  }
}

export default RollupAccumulator;
