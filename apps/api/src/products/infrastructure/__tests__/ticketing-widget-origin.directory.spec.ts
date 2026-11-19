import { beforeEach, describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld } from '../../../../test/support/product-group-world.js';
import { ProductsWidgetOriginDirectory } from '../ticketing-directories.js';

/** The issuer is unique across products and groups (the repository refuses a shared one). */
const identity = (allowedOrigins: readonly string[], issuer = 'https://auth.acme.example.com') => ({ issuer, jwksUri: 'https://keys.acme.example.com/jwks.json', algorithms: ['ES256'], allowedOrigins });

// ADR-0118 §8 over ADR-0044: OpenTicket keeps the source page of a new ticket only from an origin the widget it came through allows, read through this directory.
describe('ProductsWidgetOriginDirectory (OpenTicket: the origins a widget allows)', () => {
  let world: ProductGroupWorld;
  let directory: ProductsWidgetOriginDirectory;

  beforeEach(() => {
    world = new ProductGroupWorld();
    directory = new ProductsWidgetOriginDirectory(world.products, world.groups);
  });

  /** A stored product whose customer identity allows `origins`. */
  const aProductAllowing = async (origins: readonly string[]) => {
    const product = (await world.products.findById((await world.aProduct('iBuilder', 'IBU')).id)).unwrap();
    expectOk(product.configureCustomerIdentity(identity(origins), world.seedContext()));
    expectOk(await world.products.save(product));
    return product;
  };

  it('answers the origins of a product\'s customer identity, as the product keeps them, whatever the letter case of the id', async () => {
    const product = await aProductAllowing(['https://APP.example.com', 'http://localhost:3000']);
    expect(await directory.allowedOriginsOf({ productId: product.id.toUpperCase() })).toEqual(['https://app.example.com', 'http://localhost:3000']);
  });

  it('answers the origins of a group\'s customer identity, not those of its members', async () => {
    const product = await aProductAllowing(['https://ibuilder.example.com']);
    const group = await world.aGroup('Portal', [product.id]);
    expectOk(group.configureCustomerIdentity(identity(['https://portal.example.com'], 'https://auth.portal.example.com'), world.seedContext()));
    expectOk(await world.groups.save(group));
    expect(await directory.allowedOriginsOf({ groupId: group.id })).toEqual(['https://portal.example.com']);
  });

  it('answers none for a product or a group without a customer identity, an unknown one and a value that is not an id', async () => {
    const product = await world.aProduct('iBuilder', 'IBU');
    const group = await world.aGroup('Portal');
    for (const owner of [{ productId: product.id }, { groupId: group.id }, { productId: GHOST_ID }, { groupId: GHOST_ID }, { productId: 'nope' }, { groupId: 'nope' }]) {
      expect(await directory.allowedOriginsOf(owner), JSON.stringify(owner)).toEqual([]);
    }
  });
});
