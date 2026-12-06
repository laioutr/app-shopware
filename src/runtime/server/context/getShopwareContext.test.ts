import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getShopwareContext } from './getShopwareContext';
import type { StorefrontClient } from '../types/shopware';
import type { H3Event } from 'h3';

const request = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  /** The token the shop sends with its answer to the system read, as it does for a request that has none. */
  minted: undefined as string | undefined,
  uncacheable: [] as unknown[],
  /** If the request was marked uncacheable already when the system read ran. */
  markedAtSystemRead: undefined as boolean | undefined,
}));

vi.mock('#imports', () => ({
  getCookie: () => request.cookie,
  setRequestUncacheable: (event: unknown) => request.uncacheable.push(event),
  useNitroApp: () => ({ hooks: { callHook: async () => {} } }),
  useRuntimeConfig: () => ({
    '@laioutr/app-shopware': { endpoint: 'https://shop.example.test/store-api', accessToken: 'SWSC-ONE' },
  }),
}));
vi.mock('../shopware-helper/system/getSystemEntities', () => ({
  getCachedSystemEntities: async (client: StorefrontClient) => {
    request.markedAtSystemRead = request.uncacheable.length > 0;
    if (request.minted) client.defaultHeaders['sw-context-token'] = request.minted;
    return {
      currencies: [{ id: 'currency-eur', name: 'Euro', iso: 'EUR' }],
      salutations: [],
      countries: [{ id: 'country-de', iso: 'DE', iso3: 'DEU', name: 'Germany' }],
      locales: [{ id: 'locale-de', languageId: 'language-de', iso: 'de-DE' }],
    };
  },
}));

const clientEnv = { locale: 'de-DE', currency: 'EUR' };
const eventOf = (context: Record<string, unknown> = {}) => ({ context }) as unknown as H3Event;
const contextFor = (options?: Parameters<typeof getShopwareContext>[2], event = eventOf()) => getShopwareContext(event, clientEnv, options);

beforeEach(() => {
  request.cookie = undefined;
  request.minted = undefined;
  request.uncacheable.length = 0;
  request.markedAtSystemRead = undefined;
});

describe('getShopwareContext', () => {
  it('runs in the session of the visitor when the caller names no audience', async () => {
    request.cookie = 'cookie-token';

    const context = await contextFor();

    expect(context.contextToken).toBe('cookie-token');
    expect(context.storeApiHeaders()['sw-context-token']).toBe('cookie-token');
  });

  it('runs with no session for the shared audience', async () => {
    request.cookie = 'cookie-token';

    const context = await contextFor({ audience: 'shared' });

    expect(context.contextToken).toBeUndefined();
    expect(context.storeApiHeaders()['sw-context-token']).toBeUndefined();
  });

  it('runs with no session when the caller names no audience and a cache stores the response', async () => {
    request.cookie = 'cookie-token';

    const context = await contextFor(undefined, eventOf({ orchestrResponseCachedDownstream: true }));

    expect(context.contextToken).toBeUndefined();
    expect(context.storeApiHeaders()['sw-context-token']).toBeUndefined();
  });

  it('stops the cache writes of a request in a session, after the system read', async () => {
    request.cookie = 'cookie-token';
    const event = eventOf();

    await contextFor(undefined, event);

    expect(request.uncacheable).toEqual([event]);
    expect(request.markedAtSystemRead).toBe(false);
  });

  it('leaves the caches open for a context with no session', async () => {
    request.cookie = 'cookie-token';

    await contextFor({ audience: 'shared' });

    expect(request.uncacheable).toEqual([]);
  });

  it('reports no token for a request that arrived with none, also after a read got one from the shop', async () => {
    request.minted = 'minted-token';

    const context = await contextFor();

    expect(context.contextToken).toBeUndefined();
    expect(context.storeApiHeaders()['sw-context-token']).toBe('minted-token');
    expect(request.uncacheable).toEqual([]);
  });
});
