import { consola } from 'consola';
import { READ_RETRY_AFTER_MS, readSalesChannelContext, taxStateIn } from './readSalesChannelContext';
import { useRuntimeConfig, useUserlandCache } from '#imports';

const logger = consola.withTag('shopware/sales-channel');

/** Fresh for 15 minutes. For a day after that the stored value still answers, while a new one is read. */
const entryOptions = { maxAge: 60 * 15, staleMaxAge: 60 * 60 * 24 };

const failedAt = new Map<string, number>();
const inFlight = new Map<string, Promise<SalesChannel | undefined>>();

/** The roots of the sales channel's category trees, by the menu each one serves. */
export interface CategoryRoots {
  navigation: string;
  service?: string;
  footer?: string;
}

/** What the app keeps of the sales channel: the same for each visitor with no session. */
export interface SalesChannel {
  categoryRoots: CategoryRoots;
  /** How the shop shows prices to a visitor with no session. Absent when the shop names no state. */
  taxState?: string;
}

const readSalesChannel = async (): Promise<SalesChannel> => {
  const context = await readSalesChannelContext();
  return {
    categoryRoots: {
      navigation: context.salesChannel.navigationCategoryId,
      // Shopware sends `null` for an unset root despite the type.
      service: context.salesChannel.serviceCategoryId || undefined,
      footer: context.salesChannel.footerCategoryId || undefined,
    },
    taxState: taxStateIn(context),
  };
};

/**
 * The sales channel, kept for each shop. Read without the visitor's context token: its facts are the
 * same for each visitor with no session.
 *
 * A stored value older than 15 minutes still answers, and `mayRefresh` lets the request read a new one
 * behind its answer. A request in a session passes `false`: it stores nothing, so its read would be lost.
 * With no stored value the request waits for the read. Such a read that fails answers `undefined` and is
 * not repeated for 30 seconds.
 */
export const getCachedSalesChannel = async ({ mayRefresh }: { mayRefresh: boolean }): Promise<SalesChannel | undefined> => {
  const { accessToken } = useRuntimeConfig()['@laioutr/app-shopware'];
  const cache = useUserlandCache<SalesChannel>(`shopware:${accessToken}:sales-channel`);
  const cached = await cache.readOne('default', entryOptions);
  if (cached && !cached.absent) {
    if (cached.stale && mayRefresh) cache.refreshStaleOne('default', entryOptions, readSalesChannel);
    return cached.value;
  }

  if (Date.now() - (failedAt.get(accessToken) ?? 0) < READ_RETRY_AFTER_MS) return undefined;

  // The first requests of an instance arrive together and share one read.
  let pending = inFlight.get(accessToken);
  if (!pending) {
    pending = (async () => {
      try {
        const salesChannel = await readSalesChannel();
        cache.writeOne('default', salesChannel, entryOptions);
        return salesChannel;
      } catch (err) {
        failedAt.set(accessToken, Date.now());
        logger.warn(
          'Could not read the sales channel; category breadcrumbs show the whole path, and requests with no session store nothing:',
          err instanceof Error ? err.message : String(err)
        );
        return undefined;
      } finally {
        inFlight.delete(accessToken);
      }
    })();
    inFlight.set(accessToken, pending);
  }
  return pending;
};
