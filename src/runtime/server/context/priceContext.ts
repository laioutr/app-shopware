import { consola } from 'consola';
import { useRuntimeConfig } from '#imports';
import { READ_RETRY_AFTER_MS, readSalesChannelContext, taxStateIn } from '../shopware-helper/system/readSalesChannelContext';

const logger = consola.withTag('shopware/price-context');

const FRESH_MS = 60 * 1000;
/** One instance serves many sessions, and the memo must stay bounded. A dropped session costs one read. */
const MAX_SESSIONS = 5000;

interface SessionEntry {
  /** The last state the shop gave. Absent when no read of this session gave one. */
  taxState?: string;
  readAt: number;
  failedAt?: number;
}

const sessions = new Map<string, SessionEntry>();
const inFlight = new Map<string, Promise<string | undefined>>();
let warnedAt = 0;

const remember = (key: string, entry: SessionEntry): void => {
  sessions.delete(key);
  sessions.set(key, entry);
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
};

const isDue = (entry: SessionEntry, now: number): boolean =>
  entry.failedAt === undefined ? now - entry.readAt >= FRESH_MS : now - entry.failedAt >= READ_RETRY_AFTER_MS;

/** One read for all callers that wait at the same time. It never rejects: a failed read answers the last known state. */
const read = (key: string, contextToken: string): Promise<string | undefined> => {
  let pending = inFlight.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const taxState = taxStateIn(await readSalesChannelContext(contextToken));
        if (!taxState) throw new Error('the context names no tax state');
        remember(key, { taxState, readAt: Date.now() });
        return taxState;
      } catch (err) {
        const now = Date.now();
        const last = sessions.get(key);
        remember(key, { taxState: last?.taxState, readAt: last?.readAt ?? now, failedAt: now });
        // Only the text of the error: the error itself holds the answer of the shop, with the token of the session.
        if (now - warnedAt >= READ_RETRY_AFTER_MS) {
          warnedAt = now;
          logger.warn(
            'Could not read the tax state of a session; it keeps its last known state, or reads no cache when it has none:',
            err instanceof Error ? err.message : String(err)
          );
        }
        return last?.taxState;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, pending);
  }
  return pending;
};

/**
 * How the shop shows the prices of the session behind a context token: `gross`, `net` or `tax-free`.
 *
 * Only the first request of a session on an instance waits for the shop. After that the last known state
 * answers at once, and a state older than a minute is read again behind the request. A read that fails
 * keeps the last known state and is not repeated for 30 seconds. A login and a logout give a new token,
 * so they start a new session here too.
 */
export const taxStateOfSession = (contextToken: string): Promise<string | undefined> => {
  const key = `${useRuntimeConfig()['@laioutr/app-shopware'].accessToken}:${contextToken}`;
  const entry = sessions.get(key);
  if (!entry) return read(key, contextToken);
  if (isDue(entry, Date.now())) {
    const fresh = read(key, contextToken);
    if (entry.taxState === undefined) return fresh;
  }
  return Promise.resolve(entry.taxState);
};

/**
 * The parts that a tax state adds to the cache keys of this app. The shop gives a session with net
 * prices other prices than a session with gross prices, so the two must not read the entries of each
 * other. `gross` adds no part: a shop with gross prices keeps the keys of its entries.
 *
 * A session with no known state gets a part that no request fills, so it reads the shop. A request with
 * no session and no known state keeps the keys with no part. Its caller must then stop its cache writes.
 */
export const taxStateKeyParts = (taxState: string | undefined, { inSession }: { inSession: boolean }): string[] => {
  if (taxState === undefined) return inSession ? ['tax:unknown'] : [];
  return taxState === 'gross' ? [] : [`tax:${taxState}`];
};
