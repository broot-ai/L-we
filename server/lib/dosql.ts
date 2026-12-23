// Adapter: SQLite eines Cloudflare Durable Objects mit derselben Schnittstelle wie bun:sqlite.
// Ein Durable Object verarbeitet Anfragen nacheinander → atomare Abläufe wie mit BEGIN IMMEDIATE.
import type { DB, Stmt } from "./dbcore";

export interface SqlCursor { toArray(): any[]; one(): any }
export interface SqlStorageLike { exec(query: string, ...bindings: any[]): SqlCursor }
export interface StorageLike { sql: SqlStorageLike; transactionSync<T>(fn: () => T): T }

const norm = (p: any[]) => p.map((x) =>
  x === undefined ? null :
  typeof x === "boolean" ? (x ? 1 : 0) :
  x instanceof Uint8Array ? x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) : x);

export class DoDB implements DB {
  constructor(private storage: StorageLike) {}
  query(q: string): Stmt {
    const sql = this.storage.sql;
    return {
      get: (...p) => sql.exec(q, ...norm(p)).toArray()[0] ?? null,
      all: (...p) => sql.exec(q, ...norm(p)).toArray(),
      run: (...p) => {
        sql.exec(q, ...norm(p)).toArray();
        const r = sql.exec("SELECT changes() AS c, last_insert_rowid() AS id").toArray()[0];
        return { changes: Number(r.c), lastInsertRowid: Number(r.id) };
      },
    };
  }
  exec(q: string) { this.storage.sql.exec(q).toArray(); }
  transaction<T>(fn: () => T) {
    const f = (() => this.storage.transactionSync(fn)) as { (): T; immediate(): T };
    f.immediate = f;
    return f;
  }
}
