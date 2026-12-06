import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineShopware, type ShopwareOrchestrContext } from './defineShopware';
import type { ShopwareCriteria, ShopwareCriteriaTarget } from '../types/criteria';
import type { CustomFieldsConfig } from '../types/customFields';

type CriteriaHandler = (args: { target: ShopwareCriteriaTarget; result: { criteria: ShopwareCriteria } }) => void;

const nitro = vi.hoisted(() => ({
  criteriaHandlers: [] as CriteriaHandler[],
  config: { customFields: undefined as CustomFieldsConfig | undefined },
  /** The token the request arrived with, as the Shopware context reports it. */
  contextToken: undefined as string | undefined,
  contextAudiences: [] as unknown[],
  uncacheable: [] as unknown[],
  /** The shop-wide reads that ended while the request could still store their answer. */
  storableReads: [] as string[],
  /** The sessions whose tax state was asked for, and the state the shop gives each. */
  taxStateTokens: [] as unknown[],
  sessionTaxState: undefined as string | undefined,
  salesChannel: undefined as { categoryRoots: object; taxState?: string } | undefined,
  salesChannelReads: [] as unknown[],
}));

/** A shop-wide read: it ends one tick after the middleware started it. */
const shopWideRead = async <T>(name: string, answer: T): Promise<T> => {
  await Promise.resolve();
  if (nitro.uncacheable.length === 0) nitro.storableReads.push(name);
  return answer;
};

vi.mock('#imports', () => ({
  defineOrchestr: { meta: () => ({ extendRequest: (run: unknown) => ({ run }) }) },
  useNitroApp: () => ({
    hooks: {
      callHook: async (name: string, args: Parameters<CriteriaHandler>[0]) => {
        if (name !== 'shopware:criteria:resolve') return;
        for (const handler of nitro.criteriaHandlers) handler(args);
      },
    },
  }),
  useRuntimeConfig: () => ({ '@laioutr/app-shopware': nitro.config }),
  setRequestUncacheable: (event: unknown) => nitro.uncacheable.push(event),
}));
vi.mock('../context/getShopwareContext', () => ({
  buildShopwareContext: async (_event: unknown, _clientEnv: unknown, audience: unknown) => {
    nitro.contextAudiences.push(audience);
    return { contextToken: nitro.contextToken };
  },
}));
vi.mock('../context/priceContext', async (original) => ({
  ...(await original<typeof import('../context/priceContext')>()),
  taxStateOfSession: async (contextToken: unknown) => {
    nitro.taxStateTokens.push(contextToken);
    return nitro.sessionTaxState;
  },
}));
vi.mock('../client/shopwareAdminClientFactory', () => ({ shopwareAdminClientFactory: () => ({}) }));
vi.mock('../shopware-helper/system/getShopwareVersion', () => ({
  getCachedShopwareVersion: () => shopWideRead('version', undefined),
}));
vi.mock('../shopware-helper/system/getSalesChannel', () => ({
  getCachedSalesChannel: (options: unknown) => {
    nitro.salesChannelReads.push(options);
    return shopWideRead('sales channel', nitro.salesChannel);
  },
}));

const requestOf = (request: Record<string, unknown> = {}) => {
  const { run } = defineShopware as unknown as {
    run: (args: unknown) => Promise<{ context: ShopwareOrchestrContext; appCacheKeyParts: string[] }>;
  };
  return run({ event: {}, clientEnv: {}, ...request });
};

const contextOf = async (request: Record<string, unknown> = {}) => (await requestOf(request)).context;

beforeEach(() => {
  nitro.criteriaHandlers.length = 0;
  nitro.config.customFields = undefined;
  nitro.contextToken = undefined;
  nitro.contextAudiences.length = 0;
  nitro.uncacheable.length = 0;
  nitro.storableReads.length = 0;
  nitro.taxStateTokens.length = 0;
  nitro.salesChannelReads.length = 0;
  nitro.sessionTaxState = 'gross';
  nitro.salesChannel = { categoryRoots: { navigation: 'main-root', footer: 'footer-root' }, taxState: 'gross' };
});

describe('resolveCriteria', () => {
  it('projects the whitelisted column after a handler narrowed the read', async () => {
    nitro.config.customFields = { category: { include: ['teaser'] } };
    nitro.criteriaHandlers.push(({ result }) => {
      result.criteria.includes.category = ['id', 'translated'];
    });

    const { resolveCriteria } = await contextOf();
    const criteria = await resolveCriteria('category', { includes: {}, associations: {} });

    expect(criteria.includes.category).toEqual(['id', 'translated', 'customFields']);
  });

  it('hands a handler the read without the column', async () => {
    nitro.config.customFields = { product: { include: ['energyLabel'] } };
    const seen: string[][] = [];
    nitro.criteriaHandlers.push(({ result }) => {
      seen.push([...(result.criteria.includes.product ?? [])]);
    });

    const { resolveCriteria } = await contextOf();
    const criteria = await resolveCriteria('product', { includes: { product: ['id'] }, associations: {} });

    expect(seen).toEqual([['id']]);
    expect(criteria.includes.product).toEqual(['id', 'customFields']);
  });
});

describe('categoryRoots', () => {
  it("carries the sales channel's category roots", async () => {
    const { categoryRoots } = await contextOf();

    expect(categoryRoots).toEqual({ navigation: 'main-root', footer: 'footer-root' });
  });
});

describe('audience', () => {
  it('gives a handler the visitor audience of the request', async () => {
    expect((await contextOf({ audience: 'visitor' })).audience).toBe('visitor');
  });

  it.each([['shared'], [undefined], ['Visitor']])('treats %j as shared', async (audience) => {
    expect((await contextOf({ audience })).audience).toBe('shared');
  });

  it.each([
    ['visitor', 'visitor'],
    ['shared', 'shared'],
    [undefined, 'shared'],
  ])('builds the Shopware context of %j for the %s audience', async (audience, expected) => {
    await contextOf({ audience });

    expect(nitro.contextAudiences).toEqual([expected]);
  });
});

describe('a request in the session of a visitor', () => {
  it('marks the request uncacheable', async () => {
    nitro.contextToken = 'visitor-token';
    const event = {};

    await contextOf({ event, audience: 'visitor' });

    expect(nitro.uncacheable).toEqual([event]);
  });

  it('marks the request after the reads of the shop version and the sales channel', async () => {
    nitro.contextToken = 'visitor-token';

    await contextOf({ audience: 'visitor' });

    expect(nitro.storableReads).toEqual(['version', 'sales channel']);
  });

  it('leaves the caches open for a request with no session', async () => {
    await contextOf({ audience: 'visitor' });

    expect(nitro.uncacheable).toEqual([]);
  });
});

describe('the cache keys of a request', () => {
  it('get the tax state of its session', async () => {
    nitro.contextToken = 'visitor-token';
    nitro.sessionTaxState = 'net';

    expect((await requestOf({ audience: 'visitor' })).appCacheKeyParts).toEqual(['tax:net']);
    expect(nitro.taxStateTokens).toEqual(['visitor-token']);
  });

  it('get the tax state of the sales channel for a request with no session, with no read for a session', async () => {
    nitro.salesChannel = { categoryRoots: {}, taxState: 'net' };

    expect((await requestOf({ audience: 'shared' })).appCacheKeyParts).toEqual(['tax:net']);
    expect(nitro.taxStateTokens).toEqual([]);
  });

  it('stay as they are in a shop with gross prices', async () => {
    expect((await requestOf({ audience: 'shared' })).appCacheKeyParts).toEqual([]);
  });

  it('get a part that no request fills for a session whose tax state is unknown', async () => {
    nitro.contextToken = 'visitor-token';
    nitro.sessionTaxState = undefined;

    expect((await requestOf({ audience: 'visitor' })).appCacheKeyParts).toEqual(['tax:unknown']);
  });
});

describe('the stored sales channel', () => {
  // A request in a session stores nothing, so a new read behind it would be lost.
  it.each([
    ['a request with no session', undefined, true],
    ['a request in a session', 'visitor-token', false],
  ])('%s may refresh it: %s -> %s', async (_name, contextToken, mayRefresh) => {
    nitro.contextToken = contextToken;

    await requestOf({ audience: 'visitor' });

    expect(nitro.salesChannelReads).toEqual([{ mayRefresh }]);
  });
});

describe('a request with no session in a shop whose tax state is unknown', () => {
  it.each([
    ['the sales channel cannot be read', undefined],
    ['the sales channel names no tax state', { categoryRoots: {} }],
  ])('stores nothing and keeps its keys when %s', async (_name, salesChannel) => {
    nitro.salesChannel = salesChannel;
    const event = {};

    const { appCacheKeyParts } = await requestOf({ event, audience: 'shared' });

    expect(appCacheKeyParts).toEqual([]);
    expect(nitro.uncacheable).toEqual([event]);
  });
});
