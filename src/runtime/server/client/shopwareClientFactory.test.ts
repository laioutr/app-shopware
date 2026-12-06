import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shopwareClientFactory } from './shopwareClientFactory';
import type { H3Event } from 'h3';

const request = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  hostToken: undefined as string | undefined,
  hostAsked: 0,
}));

vi.mock('#imports', () => ({
  getCookie: () => request.cookie,
  useNitroApp: () => ({
    hooks: {
      callHook: async (name: string, args: { result: { token?: string } }) => {
        if (name !== 'shopware:context-token:resolve') return;
        request.hostAsked += 1;
        if (request.hostToken) args.result.token = request.hostToken;
      },
    },
  }),
  useRuntimeConfig: () => ({
    '@laioutr/app-shopware': { endpoint: 'https://shop.example.test/store-api', accessToken: 'SWSC-ONE' },
  }),
}));

const tokenFor = async (audience: 'visitor' | 'shared') =>
  (await shopwareClientFactory({} as H3Event, audience)).defaultHeaders['sw-context-token'];

beforeEach(() => {
  request.cookie = undefined;
  request.hostToken = undefined;
  request.hostAsked = 0;
});

describe('shopwareClientFactory', () => {
  it('binds a visitor request to the session of its cookie', async () => {
    request.cookie = 'cookie-token';

    expect(await tokenFor('visitor')).toBe('cookie-token');
  });

  it("prefers the token of the host's session store", async () => {
    request.cookie = 'cookie-token';
    request.hostToken = 'host-token';

    expect(await tokenFor('visitor')).toBe('host-token');
  });

  it('gives a shared request no session, and does not ask the host for one', async () => {
    request.cookie = 'cookie-token';
    request.hostToken = 'host-token';

    expect(await tokenFor('shared')).toBeFalsy();
    expect(request.hostAsked).toBe(0);
  });
});
