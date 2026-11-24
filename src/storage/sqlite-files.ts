import { posix } from "node:path";
import type { StateFiles } from "./files.js";
interface Sql { exec(query: string, ...bindings: (string | number | null)[]): Iterable<Record<string, unknown>> }
const missing = () => Object.assign(new Error("State file does not exist"), { code: "ENOENT" });
export class SqliteFiles implements StateFiles {
  private locks = new Map<number, string>();
  private counter = 0;
  private depth = 0;
  constructor(private sql: Sql, private transaction: <T>(fn: () => T) => T) {
    sql.exec("CREATE TABLE IF NOT EXISTS state_files (path TEXT PRIMARY KEY, content TEXT NOT NULL, modified INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS state_chunks (path TEXT NOT NULL, part INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY(path,part))");
  }
  private atomic<T>(fn: () => T): T {
    if (this.depth) return fn();
    return this.transaction(() => { this.depth++; try { return fn(); } finally { this.depth--; } });
  }
  private path(value: string) { return posix.normalize(value.replaceAll("\\", "/")); }
  read(path: string): string {
    const row = [...this.sql.exec("SELECT content FROM state_files WHERE path = ?", this.path(path))][0];
    if (!row) throw missing();
    const chunks = [...this.sql.exec("SELECT content FROM state_chunks WHERE path = ? ORDER BY part", this.path(path))];
    return chunks.length ? chunks.map((chunk) => String(chunk.content)).join("") : String(row.content);
  }
  write(path: string, value: string) {
    this.atomic(() => {
      const normalized = this.path(path);
      this.sql.exec("INSERT INTO state_files(path,content,modified) VALUES(?,?,?) ON CONFLICT(path) DO UPDATE SET content=excluded.content, modified=excluded.modified", normalized, "", Date.now());
      this.sql.exec("DELETE FROM state_chunks WHERE path = ?", normalized);
      for (let start = 0, part = 0; start < value.length; part++) {
        let end = Math.min(start + 50000, value.length);
        const last = value.charCodeAt(end - 1);
        if (end < value.length && last >= 0xd800 && last <= 0xdbff) end--;
        this.sql.exec("INSERT INTO state_chunks(path,part,content) VALUES(?,?,?)", normalized, part, value.slice(start, end));
        start = end;
      }
    });
  }
  remove(path: string) {
    const normalized = this.path(path);
    for (const [fd, lock] of this.locks) if (lock === normalized) { this.locks.delete(fd); return; }
    this.atomic(() => { this.sql.exec("DELETE FROM state_files WHERE path = ?", normalized); this.sql.exec("DELETE FROM state_chunks WHERE path = ?", normalized); });
  }
  rename(from: string, to: string) {
    this.atomic(() => { this.write(to, this.read(from)); this.remove(from); });
  }
  list(path: string) {
    const prefix = `${this.path(path)}/`;
    return [...this.sql.exec("SELECT path FROM state_files")].map((row) => String(row.path))
      .filter((value) => value.startsWith(prefix) && !value.slice(prefix.length).includes("/")).map((value) => value.slice(prefix.length));
  }
  modified(path: string) {
    const row = [...this.sql.exec("SELECT modified FROM state_files WHERE path = ?", this.path(path))][0];
    if (!row) throw missing();
    return Number(row.modified);
  }
  exists(path: string) { return [...this.sql.exec("SELECT path FROM state_files WHERE path = ?", this.path(path))].length > 0; }
  lock(path: string) {
    const normalized = this.path(path);
    if ([...this.locks.values()].includes(normalized)) throw Object.assign(new Error("State locked"), { code: "EEXIST" });
    const fd = ++this.counter; this.locks.set(fd, normalized); return fd;
  }
  // close precedes unlink in the existing filesystem lock protocol.
  unlock(_fd: number) {}
}
