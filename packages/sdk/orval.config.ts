import { defineConfig } from 'orval';

export default defineConfig({
  tasuke: {
    input: { target: '../../apps/api/openapi.json' },
    output: {
      client: 'fetch',
      mode: 'single',
      target: 'src/generated/endpoints.ts',
      schemas: { path: 'src/generated/models.ts', type: 'typescript', mode: 'single' },
      clean: true,
      // Every path parameter goes through encodeURIComponent: an id can never add a segment, a query or a fragment.
      urlEncodeParameters: true,
      override: {
        mutator: { path: 'src/http/tasuke-fetch.ts', name: 'tasukeFetch' },
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
});
