import { defineOrchestr, useNitroApp, useRuntimeConfig } from '#imports';
import type { ShopwareAdminClient } from '../client/shopwareAdminClientFactory';
import type { ShopwareContext } from '../context/getShopwareContext';
import type { DimensionUnit } from '../shopware-helper/dimensionsMapper';
import type { ShopwareVersion } from '../shopware-helper/shopwareVersion';
import type { CategoryRoots } from '../shopware-helper/system/getCategoryRoots';
import type { ResolveCriteria } from '../types/criteria';
import type { CustomFieldsConfig } from '../types/customFields';
import type { ShopwareSettings } from '../types/settings';
import type { defineOrchestrMock, OrchestrAudience } from '@laioutr-core/orchestr/types';
import { shopwareAdminClientFactory } from '../client/shopwareAdminClientFactory';
import { audienceOf, keepSessionOutOfCaches } from '../context/audience';
import { buildShopwareContext } from '../context/getShopwareContext';
import { withCustomFieldIncludes } from '../shopware-helper/customFields';
import { isAdminConfigured } from '../shopware-helper/shopwareContext';
import { defaultShopwareSettings } from '../shopware-helper/shopwareSettings';
import { getCachedCategoryRoots } from '../shopware-helper/system/getCategoryRoots';
import { getCachedShopwareVersion } from '../shopware-helper/system/getShopwareVersion';

/**
 * The `context` every handler built from `defineShopware` receives. Named so the published builder
 * type refers to it instead of expanding the Shopware clients into types this package cannot name.
 */
export type ShopwareOrchestrContext = Omit<ShopwareContext, 'adminClient'> & {
  adminClient: ShopwareAdminClient;
  /**
   * Who the answer reaches. `shared`: a cache that serves other visitors can store it, so a handler gives
   * nothing that belongs to one visitor.
   */
  audience: OrchestrAudience;
  /** The connected shop's release; `undefined` when it cannot be read, which the app treats as current. */
  shopwareVersion: ShopwareVersion | undefined;
  /** The roots of the sales channel's category trees; `undefined` when they cannot be read. */
  categoryRoots: CategoryRoots | undefined;
  settings: ShopwareSettings;
  resolveCriteria: ResolveCriteria;
  customFields: CustomFieldsConfig | undefined;
  /** The unit of the shop's product width, height and length. */
  dimensionUnit: DimensionUnit;
};

// `defineOrchestr` reaches the module only as a Nuxt auto-import, which has no type outside a Nuxt
// project; the mock carries its real type into the published declaration.
export const defineShopware = (defineOrchestr as typeof defineOrchestrMock)
  .meta({
    app: '@laioutr-core/shopware',
    logoUrl: '/app-shopware/shopware-logo.svg',
    label: 'Shopware',
  })
  .extendRequest(async (args): Promise<{ context: ShopwareOrchestrContext }> => {
    const audience = audienceOf(args.audience);
    const shopware = await buildShopwareContext(args.event, args.clientEnv, audience);
    const [shopwareVersion, categoryRoots] = await Promise.all([
      getCachedShopwareVersion(shopware.storefrontClient),
      getCachedCategoryRoots(),
    ]);
    // After the two reads above: the shop version and the category roots do not depend on the
    // session, so a request in a session stores them too.
    keepSessionOutOfCaches(args.event, shopware);
    const nitro = useNitroApp();

    const settings = { settings: defaultShopwareSettings() };
    await nitro.hooks.callHook('shopware:settings:resolve', { event: args.event, result: settings });

    const { customFields, dimensionUnit } = useRuntimeConfig()['@laioutr/app-shopware'];

    const resolveCriteria: ResolveCriteria = async (target, criteria) => {
      const result = { criteria };
      await nitro.hooks.callHook('shopware:criteria:resolve', { event: args.event, target, result });
      return withCustomFieldIncludes(target, result.criteria, customFields);
    };

    return {
      context: {
        ...shopware,
        // Without an Admin API integration the client's calls fail with Shopware's auth error,
        // which is what the media library reports on such a shop.
        adminClient: shopware.adminClient ?? shopwareAdminClientFactory(),
        audience,
        shopwareVersion,
        categoryRoots,
        settings: settings.settings,
        resolveCriteria,
        customFields,
        dimensionUnit: dimensionUnit === 'cm' ? 'cm' : 'mm',
      },
    };
  });

export const defineShopwareAction = defineShopware.actionHandler;
export const defineShopwareQuery = defineShopware.queryHandler;
export const defineShopwareLink = defineShopware.linkHandler;
export const defineShopwareComponentResolver = defineShopware.componentResolver;
// Orchestr's public types omit the template-provider type, so the inferred one cannot be named.
export const defineShopwareQueryTemplateProvider: typeof defineShopware.queryTemplateProvider = defineShopware.queryTemplateProvider;
export const defineShopwarePageIndex = defineShopware.pageIndex;

/** `isAvailable` for an action that needs the Admin API integration. */
export const adminApiIsConfigured = () => isAdminConfigured(useRuntimeConfig()['@laioutr/app-shopware']);
