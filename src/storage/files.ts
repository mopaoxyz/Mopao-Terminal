/** Synchronous state access: native files locally, durable SQLite on Workers. */
import * as native from "node:fs";
export interface StateFiles {
  read(path: string): string;
  write(path: string, value: string): void;
  remove(path: string): void;
  rename(from: string, to: string): void;
  list(path: string): string[];
  modified(path: string): number;
  exists(path: string): boolean;
  lock(path: string): number;
  unlock(fd: number): void;
}
let state: StateFiles | undefined;
export function useStateFiles(adapter: StateFiles) { state = adapter; }
export function readFileSync(path: string, encoding: "utf8"): string { return state ? state.read(path) : native.readFileSync(path, encoding); }
export function writeFileSync(path: string, value: string, encoding?: "utf8") { if (state) state.write(path, value); else native.writeFileSync(path, value, encoding); }
export function mkdirSync(path: string, options?: { recursive?: boolean }) { if (!state) native.mkdirSync(path, options); }
export function renameSync(from: string, to: string) { if (state) state.rename(from, to); else native.renameSync(from, to); }
export function existsSync(path: string) { return state ? state.exists(path) : native.existsSync(path); }
export function copyFileSync(from: string, to: string) { if (state) state.write(to, state.read(from)); else native.copyFileSync(from, to); }
export function readdirSync(path: string): string[] { return state ? state.list(path) : native.readdirSync(path); }
export function statSync(path: string): { mtimeMs: number } { return state ? { mtimeMs: state.modified(path) } : native.statSync(path); }
export function unlinkSync(path: string) { if (state) state.remove(path); else native.unlinkSync(path); }
export function openSync(path: string, flags: "wx"): number { return state ? state.lock(path) : native.openSync(path, flags); }
export function closeSync(fd: number) { if (state) state.unlock(fd); else native.closeSync(fd); }
