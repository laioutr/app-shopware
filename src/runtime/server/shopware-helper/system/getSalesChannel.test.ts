import { createAPIClient } from '@shopware/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedSalesChannel } from './getSalesChannel';

const runtimeConfig = { '@laioutr/app-shopware': { endpoint: 'https://shop.example/store-api', accessToken: 'token' } };
/** The stored value of each key, and whether its fresh time is over. */
const store = new Map<string, { value: unknown; stale: boolean }>();
/** The reads that run behind a request. */
const refreshes: Array<Promise<unknown>> = [];
const invoke = vi.fn();

vi.mock('#imports', () => ({
  useRuntimeConfig: () => runtimeConfig,
  useUserlandCache: (namespace: string) => ({
    readOne: async (key: string) => {
      const entry = store.get(`${namespace}/${key}`);
      return entry ? { absent: false, ...entry } : undefined;
    },
    writeOne: (key: string, value: unknown) => store.set(`${namespace}/${key}`, { value, stale: false }),
    refreshStaleOne: (key: string, _options: unknown, fill: () => Promise<unknown>) => {
      refreshes.push(fill().then((value) => store.set(`${namespace}/${key}`, { value, stale: false })));
    },
  }),
}));
vi.mock('@shopware/api-client', () => ({ createAPIClient: vi.fn(() => ({ invoke })) }));

const salesChannel = { navigationCategoryId: 'main-root', serviceCategoryId: 'service-root', footerCategoryId: null };
const contextWith = (taxState: unknown) => ({ data: { salesChannel, context: { taxState } } });
const stored = (taxState: string) => ({ categoryRoots: { navigation: 'main-root', service: 'service-root' }, taxState });
const makeStale = () => {
  for (const entry of store.values()) entry.stale = true;
};

let shop = 0;

beforeEach(() => {
  vi.useFakeTimers();
  // The pause after a failed read lives for the process, so each case is a shop of its own.
  runtimeConfig['@laioutr/app-shopware'].accessToken = `shop-${++shop}`;
  store.clear();
  refreshes.length = 0;
  invoke.mockReset();
  vi.mocked(createAPIClient).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('getCachedSalesChannel', () => {
  it('reads the category roots and the tax state of the sales channel once and serves them from the cache', async () => {
    invoke.mockResolvedValue(contextWith('net'));

    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toEqual(stored('net'));
    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toEqual(stored('net'));
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("reads outside the visitor's session and with a time limit, so a slow shop does not hold the request", async () => {
    invoke.mockResolvedValue(contextWith('gross'));

    await getCachedSalesChannel({ mayRefresh: true });

    expect(createAPIClient).toHaveBeenCalledWith({
      baseURL: 'https://shop.example/store-api',
      accessToken: runtimeConfig['@laioutr/app-shopware'].accessToken,
    });
    expect(invoke).toHaveBeenCalledWith('readContext get /context', { fetchOptions: { signal: expect.any(AbortSignal), retry: 0 } });
  });

  it('shares one read between the first requests of an instance', async () => {
    invoke.mockResolvedValue(contextWith('gross'));

    await Promise.all([getCachedSalesChannel({ mayRefresh: true }), getCachedSalesChannel({ mayRefresh: true })]);

    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('answers a stored value that is no longer fresh at once, and reads a new one behind the request', async () => {
    invoke.mockResolvedValue(contextWith('gross'));
    await getCachedSalesChannel({ mayRefresh: true });
    makeStale();
    invoke.mockResolvedValue(contextWith('net'));

    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toEqual(stored('gross'));
    await Promise.all(refreshes);

    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toEqual(stored('net'));
  });

  // A request in a session stores nothing, so its read would be lost.
  it('starts no read behind a request that may not refresh', async () => {
    invoke.mockResolvedValue(contextWith('gross'));
    await getCachedSalesChannel({ mayRefresh: true });
    makeStale();

    await expect(getCachedSalesChannel({ mayRefresh: false })).resolves.toEqual(stored('gross'));

    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([[undefined], [5], ['Net, with a comma']])('keeps a tax state of the shape %j out', async (taxState) => {
    invoke.mockResolvedValue(contextWith(taxState));

    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toEqual({
      categoryRoots: { navigation: 'main-root', service: 'service-root' },
    });
  });

  it('answers undefined when the first read fails, and reads again after 30 seconds', async () => {
    invoke.mockRejectedValue(new Error('shop is down'));

    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toBeUndefined();
    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(31_000);
    invoke.mockResolvedValue(contextWith('gross'));
    await expect(getCachedSalesChannel({ mayRefresh: true })).resolves.toMatchObject({ taxState: 'gross' });
  });
});
