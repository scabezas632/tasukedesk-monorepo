import { describe, expect, it } from 'vitest';
import { portalAddressOf, portalPlaceOf } from '../academy-portal-place.js';

const [ONE, TWO, THREE] = ['f1', 'f2', 'f3'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string];

/** ADR-0188: the page of the academy that an address asks for, and nothing else of it. */
describe('the place that the address of a portal asks for', () => {
  it('is what is open, from the page of the menu up, whatever the order it comes in', () => {
    expect(portalPlaceOf({ 'tasuke-article': THREE, 'tasuke-course': TWO.toUpperCase(), 'tasuke-path': ONE, 'tasuke-page': 'paths', tab: '2' })).toEqual([
      ['tasuke-page', 'paths'],
      ['tasuke-path', ONE],
      ['tasuke-course', TWO],
      ['tasuke-article', THREE],
    ]);
    expect(portalPlaceOf({ 'tasuke-topic': 'other', 'tasuke-certificate': ONE })).toEqual([['tasuke-topic', 'other'], ['tasuke-certificate', ONE]]);
  });

  it.each([[undefined], [null], ['tasuke-course'], [{}], [{ 'tasuke-course': [ONE, TWO] }], [{ 'tasuke-course': 'x', 'tasuke-page': '//evil.example', 'tasuke-topic': '../x', 'tasuke-article': '' }]])('is none for what can be no page: %j', (fields) => {
    expect(portalPlaceOf(fields)).toEqual([]);
  });

  it('is written as an address of the portal, always its own', () => {
    expect(portalAddressOf(null)).toBe('/');
    expect(portalAddressOf(`tasuke-article=${THREE}&tasuke-course=${TWO}`)).toBe(`/?tasuke-course=${TWO}&tasuke-article=${THREE}`);
    for (const other of ['//evil.example', `${ONE}`, 'tasuke-page=//evil.example', 'x']) expect(portalAddressOf(other)).toBe('/');
  });
});
