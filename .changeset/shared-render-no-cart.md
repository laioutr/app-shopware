---
'@laioutr/app-shopware': patch
---

The current-cart query no longer answers with a cart on a page that a shared cache stores (ISR, an edge cache). A cart id is the visitor's Shopware session token, so such a page handed one visitor's cart and token to everyone who got the cached copy. The query now answers "not found" there and sends no request to the shop. Load the cart in the browser, as the cart sheet does.

Handlers built with `defineShopware` can read the same fact as `context.audience` (`'visitor'` or `'shared'`).
