import { describe, expect, it } from 'vitest';
import { articleTermsOf, leadingWeight, MAX_ARTICLE_TERMS, MAX_LEADING_TERMS, mayBecome, termsOf } from '../article-terms.js';

/** ADR-0170 §4, §11: how what a customer writes and what an article says are compared, in the memory of the API. */
describe('the words that are compared', () => {
  it.each([
    ['facturas', 'factura', 'facturar', 'facturación', 'FACTURACIONES'],
    ['clave', 'claves'],
    ['contraseña', 'contraseñas', 'contrasena'],
    ['sesión', 'sesiones'],
    ['aprobar', 'aprobado', 'aprobación'],
    ['nota', 'notas'],
    ['imagen', 'imágenes'],
    ['invoice', 'invoices', 'invoicing'],
  ])('takes %s and its forms for the same word', (...forms) => {
    expect(new Set(forms.flatMap(termsOf)).size).toBe(1);
  });

  it.each([['factura', 'fractura'], ['obra', 'obrero'], ['imagen', 'imaginar']])('does not confuse %s with %s', (one, other) => {
    expect(termsOf(other)).not.toEqual(termsOf(one));
  });

  it('keeps each word once, in order, and no more than a request needs', () => {
    expect(termsOf('Error 4040 en la factura: la FACTURA 4040')).toEqual(['error', '4040', 'factur']);
    expect(termsOf(Array.from({ length: 500 }, (_, i) => `palabra${i}`).join(' '))).toHaveLength(60);
    expect(termsOf('')).toEqual([]);
  });

  it('keeps the initials a trade writes with, and not the short words of every sentence', () => {
    expect(termsOf('¿Me dejas la OC y la NC?')).toEqual(['deja', 'oc', 'nc']);
    expect(termsOf('yo no lo vi, ni él; it is up to us')).toEqual([]);
    expect(termsOf('a 10 y 24 m')).toEqual([]); // a number says something from three figures on
  });

  it('reads the text of an article without its addresses nor its marks', () => {
    const terms = articleTermsOf({ title: 'Subir planos', summary: '', text: '> [!WARNING]\n> Revisa el [formato](https://ejemplo.test/ayuda)\n\n![Pantalla](attachment:00000000-0000-7000-8000-0000000000f1)' });
    expect([...terms.keys()]).toEqual(['subir', 'plan', 'revis', 'format', 'pantall']);
    expect(terms.get('plan')).toBeGreaterThan(terms.get('format') ?? 0);
  });

  it('keeps a bounded number of words of an article, and counts less those that come late', () => {
    const terms = articleTermsOf({ title: 'Planos largos', summary: '', text: Array.from({ length: 5000 }, (_, i) => `palabra${i}`).join(' ') });
    expect(terms.size).toBe(MAX_ARTICLE_TERMS);
    const [first, late] = ['palabra0', `palabra${MAX_LEADING_TERMS}`];
    expect(terms.get(late)).toBeLessThan(terms.get(first) ?? 0);
    expect(terms.get(late)).toBeGreaterThan(0);
    expect([leadingWeight(terms, 'plan'), leadingWeight(terms, first), leadingWeight(terms, late), leadingWeight(terms, 'nadie'), leadingWeight(undefined, 'plan')]).toEqual([4, 1, 0, 0, 0]);
  });
});

describe('a word that is still being written', () => {
  it.each(['fac', 'fact', 'factu', 'facturac', 'facturaci', 'facturacio', 'facturam', 'FACTURACIÓ'])('may become one that is there: %s', (written) => {
    expect(['factur', 'fractur', 'fac'].filter(mayBecome(written))).toContain('factur');
  });

  it('never becomes one it does not start', () => {
    expect(['fractur', 'actur', 'fac', 'manufactur'].filter(mayBecome('fact'))).toEqual([]);
    expect(['factur'].filter(mayBecome('facturxy'))).toEqual([]);
  });

  it('says too little until its third letter', () => {
    expect(['factur', 'fa'].filter(mayBecome('fa'))).toEqual([]);
  });
});
