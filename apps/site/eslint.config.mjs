// The root flat config, plus Astro's generated folder. `.astro` components are checked by
// `astro check` (the typecheck task), not by ESLint.
import root from '../../eslint.config.mjs';

export default [{ ignores: ['.astro/**'] }, ...root];
