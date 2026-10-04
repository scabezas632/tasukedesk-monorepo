import swc from 'unplugin-swc';

// esbuild (Vite's default) does not emit decorator metadata, so Nest DI needs SWC.
// `jsc.target` is explicit because unplugin-swc reads tsconfig `target: es2025`,
// which SWC does not know yet.
export const swcPlugin = () =>
  swc.vite({
    module: { type: 'es6' },
    jsc: {
      target: 'es2024',
      parser: { syntax: 'typescript', decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true },
    },
  });
