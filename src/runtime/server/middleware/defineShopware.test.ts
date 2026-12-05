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
vi.mock('../client/shopwareAdminClientFactory', () => ({ shopwareAdminClientFactory: () => ({}) }));
vi.mock('../shopware-helper/system/getShopwareVersion', () => ({
  getCachedShopwareVersion: () => shopWideRead('version', undefined),
}));
vi.mock('../shopware-helper/system/getCategoryRoots', () => ({
  getCachedCategoryRoots: () => shopWideRead('category roots', { navigation: 'main-root', footer: 'footer-root' }),
}));

const contextOf = async (request: Record<string, unknown> = {}) => {
  const { run } = defineShopware as unknown as { run: (args: unknown) => Promise<{ context: ShopwareOrchestrContext }> };
  return (await run({ event: {}, clientEnv: {}, ...request })).context;
};

beforeEach(() => {
  nitro.criteriaHandlers.length = 0;
  nitro.config.customFields = undefined;
  nitro.contextToken = undefined;
  nitro.contextAudiences.length = 0;
  nitro.uncacheable.length = 0;
  nitro.storableReads.length = 0;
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

  it('marks the request after the reads of the shop version and the category roots', async () => {
    nitro.contextToken = 'visitor-token';

    await contextOf({ audience: 'visitor' });

    expect(nitro.storableReads).toEqual(['version', 'category roots']);
  });

  it('leaves the caches open for a request with no session', async () => {
    await contextOf({ audience: 'visitor' });

    expect(nitro.uncacheable).toEqual([]);
  });
});
