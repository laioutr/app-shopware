import { setRequestUncacheable } from '#imports';
import type { OrchestrAudience } from '@laioutr-core/orchestr/types';
import type { H3Event } from 'h3';

/** Only the exact value opens visitor data: each other value, and no value, gets the shared answer. */
export const audienceOf = (value: unknown): OrchestrAudience => (value === 'visitor' ? 'visitor' : 'shared');

/**
 * The audience for a caller that names none. Orchestr records on the request when a cache stores the
 * response for other visitors: a render for such a cache, and a route under a cache rule.
 */
export const fallbackAudience = (event: H3Event): OrchestrAudience =>
  event.context.orchestrResponseCachedDownstream === true ? 'shared' : 'visitor';

/**
 * Stops the cache writes of a request that runs in a session. The shop answers a session with the
 * prices and the content of that session, and the Orchestr caches key by entity and client env only.
 */
export const keepSessionOutOfCaches = (event: H3Event, session: { contextToken?: string }): void => {
  if (session.contextToken) setRequestUncacheable(event);
};
