// The root flat config plus the widget boundary: the code that ships to host pages imports Lit, @tasuke/sdk and its own
// files, nothing else (monorepo skill; tools/dependency-rules.mjs checks the manifest). Tests and scripts are not shipped.
import tseslint from 'typescript-eslint';
import root from '../../eslint.config.mjs';

export const widgetBoundary = {
  files: ['src/**/*.ts'],
  ignores: ['src/**/__tests__/**'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            regex: String.raw`^(?!(?:lit|lit/.+|@tasuke/sdk|\.{1,2}/.+)$)`,
            message: 'The widget runs inside other products: it imports only lit, @tasuke/sdk and its own modules.',
          },
        ],
      },
    ],
  },
};

export default tseslint.config(
  ...root,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: { tsconfigRootDir: import.meta.dirname, projectService: { allowDefaultProject: ['eslint.config.mjs'] } },
    },
  },
  widgetBoundary,
);
