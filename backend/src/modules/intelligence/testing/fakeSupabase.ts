/**
 * Cliente Supabase en memoria para pruebas de integración del módulo de inteligencia.
 * Soporta encadenamiento de select/insert/upsert/update, filtros, orden, límite y
 * resolución de thenable (await / Promise.all).
 */
type Row = Record<string, any>;
type Db = Record<string, Row[]>;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const matches = (row: Row, filter: { col: string; op: string; val: any }): boolean => {
  const actual = row[filter.col];
  switch (filter.op) {
    case 'eq': return String(actual) === String(filter.val);
    case 'in': return (filter.val as any[]).map(String).includes(String(actual));
    case 'gte': return String(actual) >= String(filter.val);
    case 'lte': return String(actual) <= String(filter.val);
    default: return true;
  }
};

let db: Db = {};
let idSeq = 1;
const nextId = () => `00000000-0000-4000-8000-${String(idSeq++).padStart(12, '0')}`;

class FakeQuery {
  private filters: Array<{ col: string; op: string; val: any }> = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private maxRows: number | null = null;
  private singleMode = false;
  private returning = false;
  private conflictColumns: string[] = [];
  private ignoreDuplicates = false;

  constructor(
    private readonly table: string,
    private readonly op: 'select' | 'insert' | 'upsert' | 'update',
    private readonly payload?: any,
  ) {}

  eq(col: string, val: any) { this.filters.push({ col, op: 'eq', val }); return this; }
  in(col: string, val: any[]) { this.filters.push({ col, op: 'in', val }); return this; }
  gte(col: string, val: any) { this.filters.push({ col, op: 'gte', val }); return this; }
  lte(col: string, val: any) { this.filters.push({ col, op: 'lte', val }); return this; }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending !== false };
    return this;
  }
  limit(n: number) { this.maxRows = n; return this; }
  select(_cols?: string) { this.returning = true; return this; }
  single() { this.singleMode = true; this.returning = true; return this; }
  maybeSingle() { this.singleMode = true; this.returning = true; return this; }
  onConflict(_cols: string) { return this; }

  upsert(payload: any, opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.conflictColumns = (opts?.onConflict || '').split(',').map((s) => s.trim()).filter(Boolean);
    this.ignoreDuplicates = !!opts?.ignoreDuplicates;
    return this;
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return Promise.resolve().then(() => this.execute()).then(onfulfilled, onrejected);
  }

  private execute(): { data: any; error: any } {
    const rows = db[this.table];
    if (!rows) {
      return { data: null, error: { code: '42P01', message: `relation "public.${this.table}" does not exist` } };
    }
    return this.executeOn(rows);
  }

  private executeOn(rows: Row[]): { data: any; error: any } {
    if (this.op === 'select') {
      let out = rows.filter((r) => this.filters.every((f) => matches(r, f)));
      if (this.orderBy) {
        const { col, ascending } = this.orderBy;
        out = [...out].sort((a, b) => {
          const av = a[col] ?? '';
          const bv = b[col] ?? '';
          return av < bv ? (ascending ? -1 : 1) : av > bv ? (ascending ? 1 : -1) : 0;
        });
      }
      if (this.maxRows !== null) out = out.slice(0, this.maxRows);
      if (this.singleMode) {
        return out.length === 1 ? { data: clone(out[0]), error: null }
          : { data: null, error: { code: 'PGRST116', message: 'no rows or more than one row returned' } };
      }
      return { data: clone(out), error: null };
    }

    if (this.op === 'insert' || this.op === 'upsert') {
      const inputRows: Row[] = Array.isArray(this.payload) ? this.payload : [this.payload];
      const inserted: Row[] = [];
      for (const raw of inputRows) {
        const row = clone(raw);
        if (!row.id) row.id = nextId();
        if (!row.created_at) row.created_at = '2026-01-01T00:00:00.000Z';
        let conflictIdx = -1;
        if (this.op === 'upsert' && this.conflictColumns.length) {
          conflictIdx = rows.findIndex((existing) =>
            this.conflictColumns.every((col) => String(existing[col]) === String(row[col]))
          );
          if (conflictIdx >= 0 && this.ignoreDuplicates) {
            inserted.push(clone(rows[conflictIdx]));
            continue;
          }
        }
        if (conflictIdx >= 0) {
          rows[conflictIdx] = { ...rows[conflictIdx], ...row };
          inserted.push(clone(rows[conflictIdx]));
        } else {
          rows.push(row);
          inserted.push(clone(row));
        }
      }
      if (this.singleMode) return { data: inserted[0] || null, error: null };
      return { data: this.returning ? inserted : null, error: null };
    }

    if (this.op === 'update') {
      const updated: Row[] = [];
      for (const row of rows) {
        if (this.filters.every((f) => matches(row, f))) {
          Object.assign(row, clone(this.payload));
          updated.push(clone(row));
        }
      }
      if (this.singleMode) return updated.length ? { data: updated[0], error: null }
        : { data: null, error: { code: 'PGRST116', message: 'no rows returned' } };
      return { data: this.returning ? updated : null, error: null };
    }
    return { data: null, error: { message: 'Unsupported operation' } };
  }
}

export const fakeSupabase = {
  from(table: string) {
    return {
      select: () => new FakeQuery(table, 'select'),
      insert: (payload: any) => new FakeQuery(table, 'insert', payload),
      upsert: (payload: any, opts?: any) => new FakeQuery(table, 'upsert', payload).upsert(payload, opts),
      update: (payload: any) => new FakeQuery(table, 'update', payload),
    };
  },
};

export const resetFakeDb = (seed: Db = {}) => {
  db = clone(seed);
  idSeq = 1;
};

export const getFakeTable = (table: string): Row[] => db[table] || [];
export const setFakeTable = (table: string, rows: Row[]) => { db[table] = clone(rows); };
export const deleteFakeTable = (table: string) => { delete db[table]; };
