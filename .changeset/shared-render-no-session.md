---
'@laioutr/app-shopware': minor
---

A page that a shared cache stores (ISR, an edge cache) is now built with no Shopware context token. Before, the render used the token of the visitor whose request built the page, so the prices of that customer, their unapproved reviews and other answers of their session could reach everyone who got the cached copy. The shop now answers such a render as for a guest with no session, and `shopware:context-token:resolve` is not called for it.

**Breaking:** the same applies to each request to an Orchestr endpoint that does not name the `visitor` audience, actions included. The Laioutr client names it for each call from the browser. A client of your own that calls `/api/orchestr/*` in the session of a visitor must send the header:

```ts
// before: the cookie alone gave the session
await $fetch('/api/orchestr/query', { method: 'POST', body });

// after
await $fetch('/api/orchestr/query', { method: 'POST', body, headers: { 'x-orchestr-audience': 'visitor' } });
```

Orchestr also treats each request under a route rule that caches (`isr`, `swr`, `cache`, or a `cache-control` header that a shared cache can store) as shared. Under such a rule a cart or login action now runs with no session, so keep the Orchestr endpoints out of it:

```ts
routeRules: {
  '/**': { isr: 3600 },
  '/api/orchestr/**': { cache: false, swr: false, isr: false },
}
```

A request that arrives with a context token no longer writes to the Orchestr caches, for the handlers of each app in that request. Those caches key by entity, market, language and currency, so a price that a customer group or a Rule Builder rule sets for one visitor could be stored and served to other visitors. Such a request still reads the caches. A visitor has a token from their first cart write or login until the cookie ends, so the shared pages and the visitors with no token fill the caches.

`getShopwareContext(event, clientEnv, { audience })` takes the audience of the request. Pass `args.audience` from an Orchestr handler. With no audience the context has no session when a cache stores the response, and the visitor's session for each other request. A context in a session stops the Orchestr cache writes of its request. `contextToken` is now the token as the request arrived, never a token that the shop sent during the request. Handlers built with `defineShopware` need no change.
