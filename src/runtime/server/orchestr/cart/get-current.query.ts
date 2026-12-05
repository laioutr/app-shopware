import { GetCurrentCartQuery } from '@laioutr-core/canonical-types/ecommerce';
import { cartFragmentToken } from '../../const/passthroughTokens';
import { defineShopwareQuery } from '../../middleware/defineShopware';
import { getCart } from '../../shopware-helper/getCart';

export default defineShopwareQuery(GetCurrentCartQuery, async ({ context, passthrough, notFound }) => {
  // A cart belongs to one visitor, and its id is the session token of that visitor. An answer that a
  // shared cache stores would hand both to each later visitor.
  if (context.audience !== 'visitor') return notFound();

  const cart = passthrough.get(cartFragmentToken) ?? (await getCart(context.storefrontClient));
  passthrough.set(cartFragmentToken, cart);

  /* Cart is identified per unique context session */
  return cart.token ? { id: cart.token } : notFound();
});
