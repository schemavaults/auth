/**
 * Test helper: an in-memory stand-in for the slice of Kysely the password
 * reset modules use (`selectFrom` / `updateTable` / `deleteFrom` /
 * `insertInto` with `where`, `set`, `values`, `returning`, and
 * `transaction().execute()`).
 *
 * A transaction keeps an undo log of its own writes and replays it on a
 * throw, so a test can change the tables "from another request" in the
 * middle of a transaction (`beforeStatement`) and see that change survive
 * the rollback, as a concurrent committed transaction would.
 */
import type { Kysely } from "@schemavaults/dbh";
import type { AuthDatabase } from "@/lib/auth-db/auth-database-types";

export type FakeRow = Record<string, unknown>;
export type FakeTables = Record<string, FakeRow[]>;

export interface FakeStatement {
  kind: "select" | "update" | "delete" | "insert";
  table: string;
  in_transaction: boolean;
}

export interface FakePasswordResetDbOptions {
  /** Runs before each statement executes; may mutate `tables` or throw. */
  beforeStatement?: (statement: FakeStatement, tables: FakeTables) => void;
}

export interface FakePasswordResetDb {
  db: Kysely<AuthDatabase>;
  tables: FakeTables;
  statements: FakeStatement[];
  transactions: { committed: number; rolled_back: number };
}

type Predicate = (row: FakeRow) => boolean;
type Undo = () => void;

function compare(column: string, op: string, value: unknown): Predicate {
  switch (op) {
    case "=":
      return (row) => row[column] === value;
    case "is":
      return (row) => (value === null ? row[column] == null : row[column] === value);
    case "<":
      return (row) => (row[column] as number) < (value as number);
    default:
      throw new Error(`fake db: unsupported operator '${op}'`);
  }
}

const expressionBuilder = Object.assign(
  (column: string, op: string, value: unknown): Predicate => compare(column, op, value),
  {
    or: (predicates: Predicate[]): Predicate => (row) => predicates.some((p) => p(row)),
    and: (predicates: Predicate[]): Predicate => (row) => predicates.every((p) => p(row)),
  },
);

function toPredicate(args: unknown[]): Predicate {
  if (typeof args[0] === "function") {
    return (args[0] as (eb: typeof expressionBuilder) => Predicate)(expressionBuilder);
  }
  return compare(args[0] as string, args[1] as string, args[2]);
}

function project(row: FakeRow, columns: string[] | null): FakeRow {
  if (!columns) return { ...row };
  return Object.fromEntries(columns.map((c) => [c, row[c]]));
}

function asColumns(arg: unknown): string[] {
  return Array.isArray(arg) ? (arg as string[]) : [arg as string];
}

export function createFakePasswordResetDb(
  initial: FakeTables,
  options: FakePasswordResetDbOptions = {},
): FakePasswordResetDb {
  const tables: FakeTables = Object.fromEntries(
    Object.entries(initial).map(([name, rows]) => [name, rows.map((r) => ({ ...r }))]),
  );
  const statements: FakeStatement[] = [];
  const transactions = { committed: 0, rolled_back: 0 };

  const table = (name: string): FakeRow[] => (tables[name] ??= []);

  function handle(undoLog: Undo[] | null): unknown {
    const run = (kind: FakeStatement["kind"], name: string): void => {
      const statement: FakeStatement = { kind, table: name, in_transaction: undoLog !== null };
      options.beforeStatement?.(statement, tables);
      statements.push(statement);
    };
    const remember = (undo: Undo): void => {
      undoLog?.push(undo);
    };

    return {
      isTransaction: undoLog !== null,

      selectFrom(name: string) {
        const predicates: Predicate[] = [];
        let columns: string[] | null = null;
        const matching = (): FakeRow[] => {
          run("select", name);
          return table(name)
            .filter((row) => predicates.every((p) => p(row)))
            .map((row) => project(row, columns));
        };
        const builder = {
          where(...args: unknown[]) {
            predicates.push(toPredicate(args));
            return builder;
          },
          select(arg: unknown) {
            columns = asColumns(arg);
            return builder;
          },
          async execute() {
            return matching();
          },
          async executeTakeFirst() {
            return matching()[0];
          },
        };
        return builder;
      },

      updateTable(name: string) {
        const predicates: Predicate[] = [];
        let values: FakeRow = {};
        let returning: string[] | null = null;
        const apply = (): FakeRow[] => {
          run("update", name);
          const updated: FakeRow[] = [];
          for (const row of table(name)) {
            if (!predicates.every((p) => p(row))) continue;
            const before: FakeRow = { ...row };
            remember(() => {
              for (const key of Object.keys(row)) delete row[key];
              Object.assign(row, before);
            });
            Object.assign(row, values);
            updated.push(row);
          }
          return updated;
        };
        const builder = {
          set(v: FakeRow) {
            values = v;
            return builder;
          },
          where(...args: unknown[]) {
            predicates.push(toPredicate(args));
            return builder;
          },
          returning(arg: unknown) {
            returning = asColumns(arg);
            return builder;
          },
          async execute() {
            const rows = apply();
            return returning ? rows.map((r) => project(r, returning)) : [{ numUpdatedRows: BigInt(rows.length) }];
          },
          async executeTakeFirst() {
            return { numUpdatedRows: BigInt(apply().length) };
          },
        };
        return builder;
      },

      deleteFrom(name: string) {
        const predicates: Predicate[] = [];
        const builder = {
          where(...args: unknown[]) {
            predicates.push(toPredicate(args));
            return builder;
          },
          async execute() {
            run("delete", name);
            const rows = table(name);
            const removed = rows.filter((row) => predicates.every((p) => p(row)));
            tables[name] = rows.filter((row) => !removed.includes(row));
            remember(() => {
              tables[name] = [...table(name), ...removed];
            });
            return [{ numDeletedRows: BigInt(removed.length) }];
          },
        };
        return builder;
      },

      insertInto(name: string) {
        let values: FakeRow = {};
        const insert = (): void => {
          run("insert", name);
          const row: FakeRow = { ...values };
          table(name).push(row);
          remember(() => {
            tables[name] = table(name).filter((r) => r !== row);
          });
        };
        const builder = {
          values(v: FakeRow) {
            values = v;
            return builder;
          },
          async execute() {
            insert();
            return [{ numInsertedOrUpdatedRows: BigInt(1) }];
          },
          async executeTakeFirstOrThrow() {
            insert();
            return { numInsertedOrUpdatedRows: BigInt(1) };
          },
        };
        return builder;
      },

      transaction() {
        if (undoLog !== null) {
          throw new Error("fake db: nested transactions are not supported (nor by Kysely)");
        }
        return {
          async execute<T>(fn: (trx: Kysely<AuthDatabase>) => Promise<T>): Promise<T> {
            const log: Undo[] = [];
            try {
              const result: T = await fn(handle(log) as Kysely<AuthDatabase>);
              transactions.committed += 1;
              return result;
            } catch (e: unknown) {
              for (const undo of log.reverse()) undo();
              transactions.rolled_back += 1;
              throw e;
            }
          },
        };
      },
    };
  }

  return {
    db: handle(null) as Kysely<AuthDatabase>,
    tables,
    statements,
    transactions,
  };
}
