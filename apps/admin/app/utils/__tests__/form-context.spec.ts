import { describe, expect, it } from 'vitest';
import { contextExamples, previewHostOptions } from '../form-context';
import { aCatalog, aField } from './custom-field-fixtures';

const appVersion = aField({ id: 'c1', key: 'appVersion', label: 'Versión de la app', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false });
const environment = aField({ id: 'c2', key: 'environment', label: 'Ambiente', type: 'SELECT', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false, options: [{ value: 'production', label: 'Producción' }] });
const seats = aField({ id: 'c3', key: 'seats', label: 'Licencias', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });
const project = aField({ id: 'h1', key: 'projectId', label: 'Obra', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST' });
const module = aField({ id: 's1', key: 'module', label: 'Módulo', fill: 'SUGGESTED' });

// ADR-0118 §7, §8, §9: the «Contexto» block shows how the product sends what it knows, with the product's own keys.
describe('the code examples of the «Contexto» block', () => {
  it('passes page context in the widget attribute and with setContext, with a sample value per field', () => {
    expect(contextExamples(aCatalog([appVersion, environment])).page).toEqual({
      html: `<tasuke-launcher product-key="..." context='{"appVersion":"...","environment":"production"}'></tasuke-launcher>`,
      script: `document.querySelector('tasuke-launcher').setContext({ appVersion: '...', environment: 'production' });`,
    });
  });

  it('signs token context in the tasuke_context claim', () => {
    expect(contextExamples(aCatalog([seats])).token).toBe('{\n  "tasuke_context": {\n    "seats": 12\n  }\n}');
  });

  it('signs the options of a list of site options in the tasuke_fields claim, and preselects a suggested field with field-values', () => {
    const examples = contextExamples(aCatalog([project, module]));
    expect(examples.hostOptions).toBe(
      [
        '{',
        '  "tasuke_fields": {',
        '    "projectId": {',
        '      "options": [',
        '        { "value": "prj_123", "label": "Obra Las Condes" },',
        '        { "value": "prj_456", "label": "Edificio Ñuñoa" }',
        '      ]',
        '    }',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(examples.preselect).toEqual({
      html: `<tasuke-launcher product-key="..." field-values='{"projectId":"prj_123","module":"..."}'></tasuke-launcher>`,
      script: `document.querySelector('tasuke-launcher').setFieldValues({ projectId: 'prj_123', module: '...' });`,
    });
  });

  it('preselects a MULTI_SELECT with a list, of site options or of fixed ones (Q8)', () => {
    const sites = aField({ id: 'm1', key: 'sites', type: 'MULTI_SELECT', source: 'HOST' });
    const modules = aField({ id: 'm2', key: 'modules', type: 'MULTI_SELECT', fill: 'SUGGESTED', options: [{ value: 'planos', label: 'Planos' }] });
    const { preselect } = contextExamples(aCatalog([sites, modules]));
    expect(preselect?.html).toContain(`field-values='{"sites":["prj_123"],"modules":["planos"]}'`);
    expect(preselect?.script).toBe("document.querySelector('tasuke-launcher').setFieldValues({ sites: ['prj_123'], modules: ['planos'] });");
  });

  it('shows nothing for what the product has no field for, and never an archived field', () => {
    expect(contextExamples(aCatalog([aField(), { ...seats, archived: true }]))).toEqual({});
  });
});

describe('the test options of the preview', () => {
  it('gives every list of site options the same sample options', () => {
    const samples = [{ value: 'sample-1', label: 'Opción del sitio 1' }];
    expect(previewHostOptions(aCatalog([project, module, appVersion]), samples)).toEqual({ projectId: samples });
  });
});
