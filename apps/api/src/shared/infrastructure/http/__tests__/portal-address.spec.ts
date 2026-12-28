import { describe, expect, it } from 'vitest';
import { atPortal, portalAddressOf } from '../portal-address.js';

/** ADR-0176 §5: the page of a portal loads nothing of another address, not even the logo that the rest of the installation takes from its own. */
describe('what the API serves, at the address of a portal', () => {
  it('is where the request came to, when that is a portal', () => {
    expect([portalAddressOf({ academyDomain: 'academia.example.com' }), portalAddressOf({})]).toEqual(['https://academia.example.com', undefined]);
  });

  it.each([
    ['https://desk.example.com/v1/widget/logos/p/sun', 'https://academia.example.com', 'https://academia.example.com/v1/widget/logos/p/sun'],
    ['https://desk.example.com/api/v1/widget/logos/p/sun', 'https://academia.example.com', 'https://academia.example.com/v1/widget/logos/p/sun'],
    ['https://desk.example.com/api/v1/widget/logos/p/sun', undefined, 'https://desk.example.com/api/v1/widget/logos/p/sun'],
    ['https://other.example.com/logo.png', 'https://academia.example.com', 'https://other.example.com/logo.png'],
    [null, 'https://academia.example.com', null],
  ])('%s, asked from %s, is %s', (url, portal, expected) => {
    expect(atPortal(url, portal)).toBe(expected);
  });
});
