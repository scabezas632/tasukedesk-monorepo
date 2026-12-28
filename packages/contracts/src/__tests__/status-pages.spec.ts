import { describe, expect, it } from 'vitest';
import { changeStatusPageAddressRequestSchema, configureStatusPagesRequestSchema, statusPagesSchema, switchStatusPageRequestSchema } from '../index.js';

const ID = '019a0000-0000-7000-8000-0000000000c1';
const page = { on: true, slug: 'ibuilder', domain: 'status.ibuilder.com', alone: true, url: 'https://status.ibuilder.com/', components: ['Ingreso'], state: 'DOWN', openCount: 1, closedCount: 4 };

describe('the public status pages (ADR-0173 §8)', () => {
  it('says how each page is and drops what nobody declared', () => {
    const pages = { baseUrl: 'https://desk.example.com/v1/public/status/', domains: ['status.ibuilder.com'], timeZone: null, history: 'BARS', monitored: true, general: { ...page, domain: null, alone: false }, groups: [{ ...page, id: ID, name: 'iBuilder' }], ungrouped: { shown: false, components: [] } };
    expect(statusPagesSchema.parse({ ...pages, version: 3, general: { ...pages.general, formerAddresses: ['/x'] } })).toEqual(pages);
    for (const broken of [{ general: { ...page, state: 'BROKEN' } }, { history: 'CHART' }]) expect(statusPagesSchema.safeParse({ ...pages, ...broken }).success).toBe(false);
  });

  it('turns a page on or off, with the zone of whoever does it or without', () => {
    for (const body of [{ on: true }, { on: false }, { on: true, timeZone: 'America/Santiago' }]) expect(switchStatusPageRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
    for (const body of [{}, { on: 'yes' }, { on: true, timeZone: '' }, { on: true, slug: 'x' }]) expect(switchStatusPageRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
  });

  it('takes the shape of an address and of the settings, and leaves what each may be to the domain', () => {
    for (const body of [{ domain: null, slug: 'Not an address' }, { domain: 'status.example.com', slug: null }, { domain: null, slug: null }]) expect(changeStatusPageAddressRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
    for (const body of [{}, { slug: 'x' }, { domain: null }, { domain: null, slug: '' }, { domain: '', slug: null }, { domain: null, slug: 'x', on: true }]) expect(changeStatusPageAddressRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    for (const body of [{}, { timeZone: 'America/Lima' }, { showsUngrouped: true }, { history: 'LIST' }, { history: 'BARS' }]) expect(configureStatusPagesRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
    for (const body of [{ timeZone: null }, { showsUngrouped: 'yes' }, { history: 'CHART' }, { slug: 'x' }]) expect(configureStatusPagesRequestSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
  });
});
