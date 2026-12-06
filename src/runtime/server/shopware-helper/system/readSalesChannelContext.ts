import { createAPIClient } from '@shopware/api-client';
import { useRuntimeConfig } from '#imports';
import type { operations } from '../../types/storeApiTypes';

/** Each request of a visitor can wait for this read, so a shop that does not answer must not hold it. */
const READ_LIMIT_MS = 1500;

/** How long a caller waits after a failed read before it reads again. */
export const READ_RETRY_AFTER_MS = 30 * 1000;

/**
 * The Store API context of one session, or of the sales channel when no token names a session. With a
 * client of its own: the shop answers a `/context` read with a token, and the client of the visitor
 * would adopt it.
 */
export const readSalesChannelContext = async (contextToken?: string) => {
  const { endpoint, accessToken } = useRuntimeConfig()['@laioutr/app-shopware'];
  const client = createAPIClient<operations>({ baseURL: endpoint, accessToken, ...(contextToken ? { contextToken } : {}) });
  // A signal, where `timeout` ends with the response headers: it also stops a read whose body does not arrive.
  const fetchOptions = { signal: AbortSignal.timeout(READ_LIMIT_MS), retry: 0 };
  return (await client.invoke('readContext get /context', { fetchOptions })).data;
};

/**
 * How the shop shows the prices of a context: `gross`, `net` or `tax-free`. The state goes into a cache
 * key, so only a value of the known shape is one.
 */
export const taxStateIn = (context: { context?: { taxState?: unknown } }): string | undefined => {
  const taxState = context.context?.taxState;
  return typeof taxState === 'string' && /^[a-z-]+$/.test(taxState) ? taxState : undefined;
};
