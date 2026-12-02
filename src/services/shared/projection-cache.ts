/** Process-local LRU for validated public projections and cancellable shared reads. */
import { Buffer } from 'node:buffer';

const capacityBytes = 64 * 1024 * 1024;

interface Entry {
  data: unknown;
  expiresAt: number;
  sizeBytes: number;
}

interface Flight {
  controller: AbortController;
  read: Promise<unknown>;
  waiters: number;
}

function createCache() {
  return { entries: new Map<string, Entry>(), flights: new Map<string, Flight>(), sizeBytes: 0 };
}

const general = createCache();
const ceaps = createCache();

/** Reads the cache veto or remaining upstream freshness for a response. */
export function projectionFreshness(headers?: Headers): number | 'no-store' | 'no-cache' {
  const control = headers?.get('cache-control') ?? '';
  if (/(?:^|,)\s*no-store\b/i.test(control)) return 'no-store';
  if (/(?:^|,)\s*no-cache\b/i.test(control)) return 'no-cache';
  const maxAge = control.match(/(?:^|,)\s*max-age\s*=\s*"?(\d+)/i)?.[1];
  const upstreamSeconds = maxAge === undefined ? 120 : Number(maxAge);
  const ageSeconds = Number(headers?.get('age') ?? 0);
  return Number.isSafeInteger(upstreamSeconds) && Number.isSafeInteger(ageSeconds)
    ? Math.max(0, upstreamSeconds - Math.max(0, ageSeconds))
    : 0;
}

function remove(cache: ReturnType<typeof createCache>, key: string) {
  const entry = cache.entries.get(key);
  if (!entry) return;
  cache.entries.delete(key);
  cache.sizeBytes -= entry.sizeBytes;
}

function store(
  cache: ReturnType<typeof createCache>,
  key: string,
  data: unknown,
  ttlSeconds: number,
) {
  if (ttlSeconds <= 0) return;
  const sizeBytes = Buffer.byteLength(JSON.stringify(data)) + Buffer.byteLength(key);
  if (sizeBytes > capacityBytes) return;

  remove(cache, key);
  const oldest = cache.entries.keys();
  while (cache.sizeBytes + sizeBytes > capacityBytes) {
    const expired = oldest.next();
    if (expired.done) break;
    remove(cache, expired.value);
  }
  cache.entries.set(key, {
    data,
    sizeBytes,
    expiresAt: Date.now() + ttlSeconds * (950 + Math.random() * 50),
  });
  cache.sizeBytes += sizeBytes;
}

/**
 * Reads an already-projected value. Each key names one projection type. The loader
 * must bind upstream request cancellation to the supplied signal.
 */
export async function cachedProjection<T>(
  key: string,
  signal: AbortSignal,
  load: (signal: AbortSignal) => Promise<{ data: T; headers?: Headers }>,
  options?: { ttlSeconds?: number; ceaps?: boolean; bypass?: boolean },
): Promise<T> {
  signal.throwIfAborted();
  if (options?.bypass) {
    const { data } = await load(signal);
    signal.throwIfAborted();
    return data;
  }
  const cache = options?.ceaps ? ceaps : general;
  const hit = cache.entries.get(key);
  if (hit) {
    if (hit.expiresAt > Date.now()) {
      cache.entries.delete(key);
      cache.entries.set(key, hit);
      return hit.data as T;
    }
    remove(cache, key);
  }

  let flight = cache.flights.get(key);
  if (!flight) {
    const controller = new AbortController();
    const read = (async () => {
      const { data, headers } = await load(controller.signal);
      controller.signal.throwIfAborted();
      const freshness = projectionFreshness(headers);
      if (typeof freshness === 'number') {
        store(cache, key, data, options?.ttlSeconds ?? freshness);
      }
      return data;
    })().finally(() => {
      if (cache.flights.get(key)?.controller === controller) cache.flights.delete(key);
    });
    flight = { controller, read, waiters: 0 };
    cache.flights.set(key, flight);
  }

  const pending = flight;
  pending.waiters++;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => {
      pending.waiters--;
      if (pending.waiters === 0) {
        if (cache.flights.get(key) === pending) cache.flights.delete(key);
        pending.controller.abort(signal.reason);
      }
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    pending.read.then(
      (data) => {
        signal.removeEventListener('abort', cancel);
        if (signal.aborted) return;
        pending.waiters--;
        resolve(data as T);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', cancel);
        if (signal.aborted) return;
        pending.waiters--;
        reject(error);
      },
    );
    if (signal.aborted) {
      signal.removeEventListener('abort', cancel);
      cancel();
    }
  });
}
