import {useEffect, useState} from 'react';
import {prepareTrenchFeed} from './trench-feed';
import {preloadThumb} from './token-thumb';

/**
 * Live Trenches lists over Server-Sent Events: the server pushes a list the moment a token is published, so
 * launches appear one by one as they happen (no polling interval that holds tokens back and then delivers a burst).
 * Every column and network of the page shares ONE connection (browsers allow ~6 per site).
 */
type Row = {tokenAddress?: string; logoUrl?: string};
type Listener = (items: unknown[], fromStream: boolean) => void;
type Bag = Record<string, unknown>;
/**
 * A card's values come from several sources (stream, DexScreener, holder reads, Dex Paid checks) that don't all
 * arrive in every update. A value the card already showed is kept until a newer value replaces it, so cells never
 * flicker between a number and "—" (or "No" and "—").
 */
function sticky(old: Row | undefined, next: Row): Row {
  if (!old) return next;
  const o = old as Bag, n = next as Bag, out: Bag = {...n};
  for (const group of ['market', 'tags', 'social']) {
    const a = (o[group] || {}) as Bag, b = (n[group] || {}) as Bag;
    const merged: Bag = {...b};
    for (const [k, v] of Object.entries(a)) if (v !== undefined && v !== null && v !== '' && (merged[k] === undefined || merged[k] === null || merged[k] === '')) merged[k] = v;
    out[group] = merged;
  }
  for (const k of ['logoUrl', 'bondingPercent', 'protocolName', 'protocolLogo', 'audit']) if (!n[k] && o[k]) out[k] = o[k];
  return out as Row;
}
const listeners = new Map<string, Set<Listener>>();
const latest = new Map<string, unknown[]>();
let source: EventSource | null = null;
let openKeys = '';
let lastActivity = 0;
let reconnect: ReturnType<typeof setTimeout> | undefined;

function connect(force = false) {
  if (force) {
    source?.close();
    source = null;
  }
  clearTimeout(reconnect);
  reconnect = setTimeout(() => {
    const keys = [...listeners.keys()].sort().join(',');
    if (keys === openKeys && source) return;
    source?.close();
    source = null;
    openKeys = keys;
    if (!keys) return;
    const stream = new EventSource('/api/trenches/stream?lists=' + encodeURIComponent(keys));
    source = stream;
    lastActivity = Date.now();
    const markActivity = () => { if (source === stream) lastActivity = Date.now(); };
    // Every connection starts with a full snapshot before it can apply incremental frames.
    const lists = new Map<string, Map<string, Row>>();
    const revisions = new Map<string, number>();
    stream.onopen = () => {
      markActivity();
      lists.clear();
      revisions.clear();
    };
    stream.addEventListener('heartbeat', (event: MessageEvent<string>) => {
      if (source !== stream) return;
      markActivity();
      try {
        const expected = JSON.parse(event.data) as Record<string, number>;
        if (Object.entries(expected).some(([key, revision]) => revisions.get(key) !== revision)) recoverStream();
      } catch { /* ignore a malformed heartbeat */ }
    });
    stream.onmessage = event => {
      if (source !== stream) return;
      markActivity();
      try {
        const frame = JSON.parse(event.data) as {key: string; revision?: number; full?: Row[]; add?: Row[]; patch?: Row[]; remove?: string[]};
        let list = lists.get(frame.key);
        if (frame.full) {
          const previous = list ?? new Map((latest.get(frame.key) as Row[] | undefined)?.map(row => [String(row.tokenAddress), row]));
          list = new Map(frame.full.map(row => [String(row.tokenAddress), sticky(previous.get(String(row.tokenAddress)), row)]));
          lists.set(frame.key, list);
        } else if (!list) return;
        else {
          const previousRevision = revisions.get(frame.key);
          if (frame.revision !== undefined && previousRevision !== undefined && frame.revision !== previousRevision + 1) {
            recoverStream();
            return;
          }
          for (const row of [...(frame.add || []), ...(frame.patch || [])]) list.set(String(row.tokenAddress), sticky(list.get(String(row.tokenAddress)), row));
          for (const address of frame.remove || []) list.delete(address);
        }
        for (const row of [...(frame.add || []), ...(frame.patch || [])]) preloadThumb(row.logoUrl);
        const items = [...list.values()];
        if (frame.revision !== undefined) revisions.set(frame.key, frame.revision);
        latest.set(frame.key, items);
        listeners.get(frame.key)?.forEach(fn => fn(items, true));
      } catch { /* ignore a malformed frame */ }
    };
  }, 30);
}

function recoverStream() {
  if (listeners.size) connect(true);
}

document.addEventListener('visibilitychange', () => { if (!document.hidden) recoverStream(); });
window.addEventListener('online', recoverStream);
window.addEventListener('pageshow', event => { if (event.persisted) recoverStream(); });
window.addEventListener('focus', () => {
  if (!source || Date.now() - lastActivity > 22000) recoverStream();
});
setInterval(() => {
  if (Date.now() - lastActivity > 35000) recoverStream();
}, 10000);

function subscribe(key: string, fn: Listener) {
  (listeners.get(key) || listeners.set(key, new Set()).get(key)!).add(fn);
  const cached = latest.get(key);
  if (cached) fn(cached, false);
  connect();
  return () => { const set = listeners.get(key); set?.delete(fn); if (!set?.size) listeners.delete(key); connect(); };
}

export function useTrenchStream<T extends {tokenAddress?: string}>(stage: string, chains: string[]) {
  const [byChain, setByChain] = useState<Record<string, T[]>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const key = chains.join(',');
  useEffect(() => {
    setByChain({}); setFailed({});
    const stops: (() => void)[] = [];
    for (const chain of chains) {
      let readySource: EventSource | null = null;
      let revision = 0;
      let poll: ReturnType<typeof setTimeout>;
      const abort = new AbortController();
      const accept = (items: T[]) => {
        setByChain(prev => ({...prev, [chain]: items}));
        setFailed(prev => prev[chain] ? {...prev, [chain]: false} : prev);
      };
      const stop = subscribe(chain + ':' + stage, (items, fromStream) => {
        // A cached list can paint immediately. Only a real frame cancels fallback.
        if (fromStream) { readySource = source; revision++; }
        accept(items as T[]);
      });
      const run = async () => {
        if (abort.signal.aborted) return;
        const healthy = source && readySource === source && source.readyState === EventSource.OPEN && Date.now() - lastActivity < 35000;
        if (!healthy) {
          const before = revision;
          try {
            const response = await fetch('/api/trenches?' + new URLSearchParams({chain, stage}), {
              signal: AbortSignal.any([abort.signal, AbortSignal.timeout(7000)]),
            });
            if (!response.ok) throw Error('Feed unavailable');
            const body = await response.json();
            if (revision === before && !abort.signal.aborted) accept(body.items as T[]);
          } catch {
            if (revision === before && !abort.signal.aborted) setFailed(prev => ({...prev, [chain]: true}));
          }
        }
        if (!abort.signal.aborted) poll = setTimeout(run, 5000);
      };
      poll = setTimeout(run, 8000);
      stops.push(() => {
        stop();
        clearTimeout(poll);
        abort.abort();
      });
    }
    return () => stops.forEach(stop => stop());
  }, [stage, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const lists = chains.map(c => byChain[c]).filter((l): l is T[] => Array.isArray(l));
  const allFailed = chains.length > 0 && chains.every(c => failed[c]);
  return {
    data: lists.length ? {items: prepareTrenchFeed(lists.flat() as never[], stage) as unknown as T[], partial: lists.length < chains.length} : undefined,
    isLoading: !lists.length && !allFailed,
    isError: !lists.length && allFailed,
    refetch: () => { setFailed({}); recoverStream(); },
  };
}
