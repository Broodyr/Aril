import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import tsconfigPaths from 'vite-tsconfig-paths';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

export default defineConfig({
  plugins: [
    tsconfigPaths() as any,
    vue() as any,
    nodePolyfills({
      include: ['crypto'],
    }),
  ],
  define: {
    __IS_OPERA__: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['src/**/*.{test,spec}.ts', 'tests/**/*.{test,spec}.ts'],
  },
  resolve: {
    alias: [
      // the page script's half of the bridge: test its source, not its build
      {
        find: '@enkryptcom/extension-bridge/dist/window',
        replacement: fileURLToPath(
          new URL(
            '../../extension-bridge/src/window/index.ts',
            import.meta.url,
          ),
        ),
      },
      // for .vue files, whose imports tsconfigPaths leaves alone
      {
        find: '@action',
        replacement: fileURLToPath(
          new URL('../src/ui/action', import.meta.url),
        ),
      },
      {
        find: '@',
        replacement: fileURLToPath(new URL('../src', import.meta.url)),
      },
      {
        find: /^(vite-plugin-node-polyfills\/shims\/.+)/,
        replacement: '$1',
        customResolver(source) {
          return fileURLToPath(import.meta.resolve(source));
        },
      },
    ],
  },
});
