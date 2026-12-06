import { createAPIClient } from '@shopware/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { taxStateKeyParts, taxStateOfSession } from './priceContext';

const runtimeConfig = { '@laioutr/app-shopware': { endpoint: 'https://shop.example/store-api', accessToken: 'shop' } };
const invoke = vi.fn();
const warn = vi.hoisted(() => vi.fn());

vi.mock('#imports', () => ({ useRuntimeConfig: () => runtimeConfig }));
vi.mock('@shopware/api-client', () => ({ createAPIClient: vi.fn(() => ({ invoke })) }));
vi.mock('consola', () => ({ consola: { withTag: () => ({ warn }) } }));

const contextWith = (taxState: unknown) => ({ data: { context: { taxState } } });
/** Lets a read behind a request end. */
const settle = () => vi.advanceTimersByTimeAsync(0);

let shop = 0;

beforeEach(() => {
  vi.useFakeTimers();
  // The memo lives for the process, so each case is a shop of its own.
  runtimeConfig['@laioutr/app-shopware'].accessToken = `shop-${++shop}`;
  invoke.mockReset();
  vi.mocked(createAPIClient).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the cache key parts of a tax state', () => {
  it.each([
    ['gross', []],
    ['net', ['tax:net']],
    ['tax-free', ['tax:tax-free']],
  ])('%s gives %j, in a session and with none', (taxState, parts) => {
    expect(taxStateKeyParts(taxState, { inSession: true })).toEqual(parts);
    expect(taxStateKeyParts(taxState, { inSession: false })).toEqual(parts);
  });

  it('gives a session with no known state a part that no request fills', () => {
    expect(taxStateKeyParts(undefined, { inSession: true })).toEqual(['tax:unknown']);
  });

  it('keeps the keys of a request with no session and no known state', () => {
    expect(taxStateKeyParts(undefined, { inSession: false })).toEqual([]);
  });
});

describe('the tax state of a session', () => {
  it('comes from the shop on the first request, read with a client of its own and a time limit', async () => {
    invoke.mockResolvedValue(contextWith('net'));

    await expect(taxStateOfSession('session-token')).resolves.toBe('net');

    expect(createAPIClient).toHaveBeenCalledWith({
      baseURL: 'https://shop.example/store-api',
      accessToken: runtimeConfig['@laioutr/app-shopware'].accessToken,
      contextToken: 'session-token',
    });
    expect(invoke).toHaveBeenCalledWith('readContext get /context', { fetchOptions: { signal: expect.any(AbortSignal), retry: 0 } });
  });

  it('is not read again within a minute', async () => {
    invoke.mockResolvedValue(contextWith('net'));

    await taxStateOfSession('session-token');
    vi.advanceTimersByTime(59_000);
    await taxStateOfSession('session-token');

    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('answers the last known state after a minute and reads the new one behind the request', async () => {
    invoke.mockResolvedValue(contextWith('net'));
    await taxStateOfSession('session-token');
    vi.advanceTimersByTime(61_000);
    invoke.mockResolvedValue(contextWith('gross'));

    await expect(taxStateOfSession('session-token')).resolves.toBe('net');
    await settle();

    await expect(taxStateOfSession('session-token')).resolves.toBe('gross');
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('does not wait for a shop that does not answer, when it knows a state', async () => {
    invoke.mockResolvedValue(contextWith('net'));
    await taxStateOfSession('session-token');
    vi.advanceTimersByTime(61_000);
    invoke.mockReturnValue(new Promise(() => {}));

    await expect(taxStateOfSession('session-token')).resolves.toBe('net');
    await expect(taxStateOfSession('session-token')).resolves.toBe('net');
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('keeps the last known state when a read fails, and reads again after 30 seconds', async () => {
    invoke.mockResolvedValue(contextWith('net'));
    await taxStateOfSession('session-token');
    vi.advanceTimersByTime(61_000);
    invoke.mockRejectedValue(new Error('shop is down'));

    await taxStateOfSession('session-token');
    await settle();
    await expect(taxStateOfSession('session-token')).resolves.toBe('net');
    expect(invoke).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(31_000);
    await taxStateOfSession('session-token');
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('is unknown for a session whose first read fails, and that read waits 30 seconds for the next one', async () => {
    invoke.mockRejectedValue(new Error('shop is down'));

    await expect(taxStateOfSession('session-token')).resolves.toBeUndefined();
    await expect(taxStateOfSession('session-token')).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(31_000);
    invoke.mockResolvedValue(contextWith('net'));
    await expect(taxStateOfSession('session-token')).resolves.toBe('net');
  });

  it.each([[undefined], [5], ['Net, with a comma'], ['']])('is unknown when the shop gives %j', async (taxState) => {
    invoke.mockResolvedValue(contextWith(taxState));

    await expect(taxStateOfSession('session-token')).resolves.toBeUndefined();
  });

  it('shares one read between the queries of one page', async () => {
    invoke.mockResolvedValue(contextWith('net'));

    await expect(Promise.all([taxStateOfSession('session-token'), taxStateOfSession('session-token')])).resolves.toEqual(['net', 'net']);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  // A login and a logout each give a new token.
  it('is read on its own for a new token', async () => {
    invoke.mockResolvedValueOnce(contextWith('gross')).mockResolvedValueOnce(contextWith('net'));

    await expect(taxStateOfSession('guest-token')).resolves.toBe('gross');
    await expect(taxStateOfSession('customer-token')).resolves.toBe('net');
  });

  it('keeps 5000 sessions and no more', async () => {
    invoke.mockResolvedValue(contextWith('net'));

    await taxStateOfSession('first');
    for (let session = 0; session < 4999; session++) await taxStateOfSession(`session-${session}`);
    invoke.mockClear();
    await taxStateOfSession('first');
    expect(invoke).not.toHaveBeenCalled();

    // `first` is now the session whose last read from the shop is the oldest.
    await taxStateOfSession('one-more');
    invoke.mockClear();
    await taxStateOfSession('first');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  // The error of a failed read holds the answer of the shop, with the token of the session.
  it('warns with the text of the error only, and once in 30 seconds', async () => {
    warn.mockClear();
    // The pause of the warning lives for the process, and the clocks of the cases before ran ahead.
    vi.advanceTimersByTime(600_000);
    invoke.mockRejectedValue(
      Object.assign(new Error('500 from the shop'), { response: { headers: { 'sw-context-token': 'session-token' } } })
    );

    await taxStateOfSession('session-token');
    await taxStateOfSession('another-token');

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]).toEqual([expect.any(String), '500 from the shop']);
  });
});
