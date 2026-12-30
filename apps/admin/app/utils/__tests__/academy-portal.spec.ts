import { describe, expect, it } from 'vitest';
import type { AcademyPortal } from '@tasuke/sdk';
import { MAX_PORTAL_ACCOUNT_NAME, MAX_PORTAL_LINK_LABEL, portalChangesOf, portalDraftOf, portalErrors, portalPath, portalPreviewOf, portalWrittenIn } from '../academy-portal';
import type { PortalDraft } from '../academy-portal';

const DOMAIN = 'academia.example.com';
const NOTHING = { es: '', en: '' };
const OFF: AcademyPortal = {
  on: false, name: null, title: 'Obra Pro', domain: null, url: null, accountName: null, signInUrl: null, language: 'es', welcome: { title: NOTHING, text: NOTHING }, links: [], headerColor: null, inheritedHeaderColor: '#2494ff', identified: true,
  domains: [{ name: DOMAIN, url: `https://${DOMAIN}`, returnUrl: `https://${DOMAIN}/sign-in/return`, taken: false }],
};
const ON: AcademyPortal = { ...OFF, on: true, domain: DOMAIN, url: `https://${DOMAIN}`, accountName: 'Obra Pro', signInUrl: 'https://app.example.com/entrar' };
const link = (es: string, url: string, en = '') => ({ id: 0, label: { es, en }, url });
const draft = (changes: Partial<PortalDraft> = {}, saved = ON): PortalDraft => ({ ...portalDraftOf(saved), ...changes });

// ADR-0176 §1-§3: what the administrator writes of a portal while it is not saved.
describe('the draft of a portal', () => {
  it('has the route of its owner', () => {
    expect(portalPath({ productId: 'p 1' })).toBe('/api/knowledge/products/p%201/portal');
    expect(portalPath({ groupId: 'g1' })).toBe('/api/knowledge/product-groups/g1/portal');
  });

  it('changes nothing until something is written, and what is only spaces is nothing', () => {
    expect(portalChangesOf(draft(), ON)).toEqual({});
    expect(portalChangesOf(draft({ accountName: '  ', title: { es: ' ', en: '' } }, OFF), OFF)).toEqual({});
  });

  it('sends only what changed, trimmed, and what is left blank as nothing', () => {
    expect(portalChangesOf(draft({ accountName: ' iBuilder ', signInUrl: '' }), ON)).toEqual({ accountName: 'iBuilder', signInUrl: null });
    expect(portalChangesOf(draft({ name: ' Academia ', domain: '' }), ON)).toEqual({ name: 'Academia', domain: null });
    expect(portalChangesOf(draft({ language: 'browser', text: { es: ' Hola ', en: '' } }), ON)).toEqual({ language: 'browser', welcome: { title: NOTHING, text: { es: 'Hola', en: '' } } });
    expect(portalChangesOf(draft({ links: [link(' Ayuda ', ' https://example.com/ayuda ')] }), ON)).toEqual({ links: [{ label: { es: 'Ayuda', en: '' }, url: 'https://example.com/ayuda' }] });
  });

  it('sends the colour of its header as the API keeps it, and nothing to have that of the brand again (ADR-0183)', () => {
    const own = { ...ON, headerColor: '#1e3a8a' };
    expect(portalChangesOf(draft({ headerColor: ' #1E3A8A ' }), ON)).toEqual({ headerColor: '#1e3a8a' });
    expect(portalChangesOf(draft({ headerColor: '#1E3A8A' }, own), own)).toEqual({});
    expect(portalChangesOf(draft({ headerColor: null }, own), own)).toEqual({ headerColor: null });
  });

  it('has no domain when the installation no longer has the one it kept, which is not a change', () => {
    const lost = { ...ON, domain: 'vieja.example.com', url: null };
    expect(portalDraftOf(lost).domain).toBe('');
    expect(portalChangesOf(draft({}, lost), lost)).toEqual({});
  });

  it.each([['es', ['es']], ['en', ['en']], ['browser', ['es', 'en']]] as const)('is written, in «%s», in %s', (language, languages) => {
    expect(portalWrittenIn(language)).toEqual(languages);
  });

  it('asks for what it needs only to be on', () => {
    const blank = draft({}, OFF);
    expect(portalErrors(blank, false)).toEqual({});
    expect(portalErrors(blank, true)).toEqual({ domain: 'REQUIRED', accountName: 'REQUIRED', signInUrl: 'REQUIRED' });
    expect(portalErrors(draft(), true)).toEqual({});
  });

  it('says what the API would refuse, and where', () => {
    const wrong = draft({
      accountName: 'x'.repeat(MAX_PORTAL_ACCOUNT_NAME + 1),
      signInUrl: 'http://app.example.com',
      language: 'browser',
      title: { es: '', en: 'x'.repeat(101) },
      text: { es: 'x'.repeat(501), en: '' },
      links: [link('', 'https://example.com'), link('Ayuda', 'example.com'), link('y'.repeat(MAX_PORTAL_LINK_LABEL + 1), '')],
    });
    expect(portalErrors(wrong, false)).toEqual({
      accountName: 'TOO_LONG', signInUrl: 'INVALID', 'title.en': 'TOO_LONG', 'text.es': 'TOO_LONG', 'links.0.label.es': 'REQUIRED', 'links.1.url': 'INVALID', 'links.2.label.es': 'TOO_LONG', 'links.2.url': 'REQUIRED',
    });
  });

  it.each(['', '#1e3', 'azul'])('says that «%s» is no colour, and leaves it out of the preview', (headerColor) => {
    expect(portalErrors(draft({ headerColor }), false)).toEqual({ headerColor: 'INVALID' });
    expect(portalPreviewOf(draft({ headerColor }), 'es', false)).not.toHaveProperty('headerColor');
  });

  it('is drawn with the colour of its header, or with that of the brand', () => {
    expect(portalPreviewOf(draft({ headerColor: '#1E3A8A' }), 'es', false)).toMatchObject({ headerColor: '#1e3a8a' });
    expect(portalPreviewOf(draft(), 'es', false)).toMatchObject({ headerColor: null });
  });

  it('asks for the text of a link in the language that is written, and is content with the other', () => {
    expect(portalErrors(draft({ language: 'en', links: [link('', 'https://example.com')] }), false)).toEqual({ 'links.0.label.en': 'REQUIRED' });
    expect(portalErrors(draft({ language: 'en', links: [link('Ayuda', 'https://example.com')] }), false)).toEqual({});
  });

  it('is always drawn: what could not be saved yet is cut, left out or given a place that nobody opens', () => {
    const typed = draft({ accountName: 'x'.repeat(50), title: { es: ' Bienvenido ', en: '' }, links: [link('Ayuda', 'http'), link(' ', 'https://example.com')] });
    expect(portalPreviewOf(typed, 'es', false)).toEqual({
      locale: 'es', accountName: 'x'.repeat(MAX_PORTAL_ACCOUNT_NAME), welcome: { title: { es: 'Bienvenido', en: '' }, text: NOTHING }, links: [{ label: { es: 'Ayuda', en: '' }, url: 'https://example.com/' }], headerColor: null,
    });
    expect(portalPreviewOf(draft({ name: ' Academia ', accountName: '' }), 'en', true)).toMatchObject({ locale: 'en', name: 'Academia', accountName: null });
  });
});
