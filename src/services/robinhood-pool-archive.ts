import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "../storage/files.js";
import { dirname } from "node:path";
import type { RobinhoodPool } from "./gecko.js";
import { getMopaoListings } from "./mopao-listings.js";

const FILE = process.env.ROBINHOOD_POOL_ARCHIVE_FILE?.trim() || ".cache/robinhood-pool-archive.json";
const EXTREME_DROP_RATIO = 0.1;
const EXTREME_DROP_WINDOW_MS = 60 * 60_000;
const CONFIRMATION_DELAY_MS = 60_000;

interface PendingDrop { firstSeenAt: number; liquidityUsd: number }
interface PoolRecord {
  pool: RobinhoodPool;
  observedAt: number;
  discoveredAt: number;
  pendingDrop?: PendingDrop;
}
let migrationPending = false;
let records = load();

function adminListedAddresses(): Set<string> {
  return new Set(getMopaoListings().map((listing) => listing.tokenAddress.toLowerCase()));
}

function validPool(value: unknown): value is RobinhoodPool {
  const pool = value as RobinhoodPool | null;
  return Boolean(pool && typeof pool === "object" && typeof pool.address === "string"
    && typeof pool.baseToken?.address === "string");
}

function isEligibleForArchive(pool: RobinhoodPool, curated: Set<string>): boolean {
  // New listings graduate into the retained market once they have live liquidity
  // and a reported cap. They do not need to clear the mature-market threshold:
  // otherwise a legitimate new pool would disappear when its "new" window ends.
  return (pool.liquidityUsd != null && pool.liquidityUsd >= 5_000
    && pool.volume24hUsd != null && pool.volume24hUsd >= 1_000
    && pool.marketCapUsd != null && pool.marketCapUsd >= 25_000)
    || curated.has(pool.baseToken.address.toLowerCase());
}

function load(): PoolRecord[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(FILE, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)
      && (parsed as { version?: unknown }).version === 3 && Array.isArray((parsed as { records?: unknown }).records)) {
      return (parsed as { records: PoolRecord[] }).records.filter((record) => record && validPool(record.pool));
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)
      && (parsed as { version?: unknown }).version === 2 && Array.isArray((parsed as { records?: unknown }).records)) {
      const now = Date.now();
      migrationPending = true;
      // Existing active markets join MOPAO discovery once during this migration,
      // then keep the same first-seen time across refreshes and restarts.
      return (parsed as { records: Array<Omit<PoolRecord, "discoveredAt"> & { discoveredAt?: number }> }).records
        .filter((record) => record && validPool(record.pool))
        .map((record) => ({ ...record, discoveredAt: now, pool: { ...record.pool, discoveredAt: new Date(now).toISOString() } }));
    }
    if (!Array.isArray(parsed)) return [];
    migrationPending = true;
    const curated = adminListedAddresses();
    // Legacy archives predate the admission screen; apply it once during migration.
    // New snapshots of an admitted pool are retained even if liquidity/cap later falls.
    return parsed.filter(validPool).filter((pool) => isEligibleForArchive(pool, curated))
      .map((pool) => ({ pool: { ...pool, discoveredAt: new Date().toISOString() }, observedAt: Date.now(), discoveredAt: Date.now() }));
  } catch { return []; }
}

function persist(): void {
  mkdirSync(dirname(FILE), { recursive: true });
  const temporary = `${FILE}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify({ version: 3, records }), "utf8");
  renameSync(temporary, FILE);
}

// Persist the one-time restore immediately so a failed upstream fetch cannot
// make old tokens look newly discovered again after the next server restart.
if (migrationPending) persist();

function confirmedExtremeDrop(previous: PoolRecord, current: RobinhoodPool, now: number): boolean {
  const oldLiquidity = previous.pool.liquidityUsd;
  const newLiquidity = current.liquidityUsd;
  if (oldLiquidity == null || newLiquidity == null || oldLiquidity <= 0 || newLiquidity <= 0) return false;
  const observedWithinWindow = now - previous.observedAt <= EXTREME_DROP_WINDOW_MS;
  return observedWithinWindow && newLiquidity <= oldLiquidity * EXTREME_DROP_RATIO;
}

// Discovery aging never removes a pool. An explicit zero-liquidity snapshot
// removes it; a >90% drop within an hour must be confirmed after a short delay.
export function rememberRobinhoodPools(discovered: RobinhoodPool[]): void {
  let changed = false;
  const next = new Map(records.map((record) => [record.pool.address.toLowerCase(), record]));
  const curated = adminListedAddresses();
  const now = Date.now();

  for (const pool of discovered) {
    const key = pool.address.toLowerCase();
    if (!key) continue;
    const previous = next.get(key);
    if (pool.liquidityUsd === 0) {
      changed = next.delete(key) || changed;
      continue;
    }
    if (!previous && !isEligibleForArchive(pool, curated)) continue;

    let pendingDrop: PendingDrop | undefined;
    if (previous && confirmedExtremeDrop(previous, pool, now)) {
      const pending = previous.pendingDrop;
      const sameDrop = pending && pool.liquidityUsd != null
        && pool.liquidityUsd <= pending.liquidityUsd * 1.25;
      if (sameDrop && now - pending.firstSeenAt >= CONFIRMATION_DELAY_MS) {
        changed = next.delete(key) || changed;
        continue;
      }
      pendingDrop = sameDrop ? pending : { firstSeenAt: now, liquidityUsd: pool.liquidityUsd! };
    }

    // Null liquidity is an unavailable reading, not zero. Keep the last known
    // liquidity value in the archive while refreshing the rest of the snapshot.
    const archivedPool = pool.marketSource !== "pons" && pool.liquidityUsd == null && previous?.pool.liquidityUsd != null
      ? { ...pool, liquidityUsd: previous.pool.liquidityUsd }
      : pool;
    const discoveredAt = previous?.discoveredAt ?? now;
    const record: PoolRecord = {
      pool: { ...archivedPool, discoveredAt: new Date(discoveredAt).toISOString() },
      observedAt: now, discoveredAt, ...(pendingDrop ? { pendingDrop } : {}),
    };
    if (!previous || JSON.stringify(previous) !== JSON.stringify(record)) {
      next.set(key, record);
      changed = true;
    }
  }

  if (changed) {
    records = [...next.values()];
    persist();
  }
}

export function getRobinhoodPoolArchive(): RobinhoodPool[] {
  return records.map(({ pool, discoveredAt }) => ({ ...pool, discoveredAt: new Date(discoveredAt).toISOString(), dataStatus: "archived" }));
}
