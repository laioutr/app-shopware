---
'@laioutr/app-shopware': patch
---

A customer in a group with net prices no longer gets the gross prices that a guest stored in the Orchestr caches, in a listing or on a product page. The same applies in the other direction, in a shop whose sales channel shows net prices. The app now adds the tax state of the request (`gross`, `net` or `tax-free`) to the cache keys of its handlers, so a request reads the entries that were stored for its tax state. `gross` adds nothing to a key: a shop with gross prices keeps its entries.

- With no session, the tax state comes from the sales channel. The app keeps it for 15 minutes for each shop, with the category roots, and then reads it again behind a request.
- In a session, it comes from `GET /store-api/context`. Only the first request of a session on a server instance waits for that read, for 1.5 seconds at most. After that the last known state answers at once, and the app reads a state older than one minute again behind the request.
- When the shop does not answer in that time, a session keeps its last known state. A session that the instance does not know yet reads no cache.

In a shop whose sales channel shows gross prices, no request fills the entries for net prices, so each request of a customer with net prices reads the shop. In a shop whose sales channel shows net or tax-free prices, the keys of all entries change once with this version, so the caches of the app start empty.

Not covered: a price that a Rule Builder rule or an advanced price sets for one customer. Such a customer can still get the price of the sales channel from the cache. The cart always shows their price.
