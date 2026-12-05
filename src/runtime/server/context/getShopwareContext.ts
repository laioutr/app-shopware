import { fallbackAudience, keepSessionOutOfCaches } from './audience';
import { useRuntimeConfig } from '#imports';
import type { ShopwareAdminClient } from '../client/shopwareAdminClientFactory';
import type { StorefrontClient } from '../types/shopware';
import type { ClientEnv, OrchestrAudience } from '@laioutr-core/orchestr/types';
import type { H3Event } from 'h3';
import { shopwareAdminClientFactory } from '../client/shopwareAdminClientFactory';
import { shopwareClientFactory } from '../client/shopwareClientFactory';
import { isAdminConfigured, toStoreApiHeaders } from '../shopware-helper/shopwareContext';
import { getCurrentSystemEntities } from '../shopware-helper/system/getCurrentSystemEntities';
import { getCachedSystemEntities } from '../shopware-helper/system/getSystemEntities';

export interface ShopwareContext {
  /**
   * Store API client bound to the visitor's context token, language and currency. For the `shared`
   * audience it has no token of the visitor.
   */
  storefrontClient: StorefrontClient;
  /** Admin API client; absent when the app has no Admin API integration configured. */
  adminClient?: ShopwareAdminClient;
  /** Store API base URL, e.g. `https://shop.example.com/store-api`. */
  endpoint: string;
  /**
   * The visitor's Shopware context token as the request arrived, absent until a store-API write has
   * minted one, and absent for the `shared` audience. A write in the same request can rotate it;
   * `storeApiHeaders()` carries the current one.
   */
  contextToken?: string;
  /** Shopware `language.id` the request is served in, sent as `sw-language-id`. */
  languageId: string;
  /** Shopware `currency.id` the request is priced in, sent as `sw-currency-id`. */
  currencyId: string;
  /** ISO 4217 code of that currency. */
  currency: string;
  systemEntities: Awaited<ReturnType<typeof getCachedSystemEntities>>;
  currentSystemEntities: ReturnType<typeof getCurrentSystemEntities>;
  /**
   * The headers the store-API client sends right now, for calling a route the typed client does not
   * know — a plugin's own store-API route. Read it per call: a write that rotates the context token
   * updates the client.
   */
  storeApiHeaders: () => Record<string, string>;
}

/**
 * Builds the context and leaves the Orchestr caches open, for a caller that stores reads of its own
 * before it closes them with `keepSessionOutOfCaches`.
 */
export const buildShopwareContext = async (
  event: H3Event,
  clientEnv: Pick<ClientEnv, 'locale' | 'currency'>,
  audience: OrchestrAudience
): Promise<ShopwareContext> => {
  const config = useRuntimeConfig()['@laioutr/app-shopware'];
  const storefrontClient = await shopwareClientFactory(event, audience);
  // Read before the first call: the client adopts the token of each answer, and the shop sends one
  // to a request that has none.
  const contextToken = storefrontClient.defaultHeaders['sw-context-token'] || undefined;

  const systemEntities = await getCachedSystemEntities(storefrontClient);
  const currentSystemEntities = getCurrentSystemEntities(systemEntities, clientEnv);

  storefrontClient.defaultHeaders['sw-currency-id'] = currentSystemEntities.currency.id;
  storefrontClient.defaultHeaders['sw-language-id'] = currentSystemEntities.locale.languageId;

  return {
    storefrontClient,
    adminClient: isAdminConfigured(config) ? shopwareAdminClientFactory() : undefined,
    endpoint: config.endpoint,
    contextToken,
    languageId: currentSystemEntities.locale.languageId,
    currencyId: currentSystemEntities.currency.id,
    currency: currentSystemEntities.currency.iso,
    systemEntities,
    currentSystemEntities,
    storeApiHeaders: () => toStoreApiHeaders(storefrontClient.defaultHeaders),
  };
};

/**
 * The Shopware request context this app's own handlers run in, for another app that calls the same
 * shop — a plugin's store-API route — in the visitor's session, cart and language. The token is read
 * the way this app reads it, through `shopware:context-token:resolve` and then the cookie; a write
 * that changes it is persisted with `persistContextToken`.
 *
 * For the `shared` audience the context has no session: the token is not read, and the shop answers
 * as for a guest. With no `audience` the context follows the request. It is shared when a cache
 * stores the response for other visitors, and in the visitor's session for each other request. An
 * Orchestr handler passes the audience of its request.
 *
 * A context in a session stops the Orchestr cache writes of the request.
 */
export const getShopwareContext = async (
  event: H3Event,
  clientEnv: Pick<ClientEnv, 'locale' | 'currency'>,
  { audience = fallbackAudience(event) }: { audience?: OrchestrAudience } = {}
): Promise<ShopwareContext> => {
  const context = await buildShopwareContext(event, clientEnv, audience);
  keepSessionOutOfCaches(event, context);
  return context;
};
