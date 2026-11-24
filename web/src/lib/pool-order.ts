/** Prefer current observations over a stale pool with an old volume ranking. */
export function comparePoolObservations(a: { dataUpdatedAt?: string; volume24hUsd: number | null }, b: { dataUpdatedAt?: string; volume24hUsd: number | null }, now = Date.now()): number {
  const recent = (pool: typeof a) => {
    const age = now - Date.parse(pool.dataUpdatedAt ?? "");
    return Number.isFinite(age) && age >= 0 && age <= 5 * 60000 ? 1 : 0;
  };
  return recent(b) - recent(a) || (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1);
}
