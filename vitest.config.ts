import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
    esbuild: {
        jsx: 'automatic',
    },
    resolve: {
        alias: {
            '/@/i18n': `${root}frontend/i18n`,
            '/@/platform-target': `${root}frontend/renderer/platform/targets/runtime-fallback.tsx`,
            '/@/renderer': `${root}frontend/renderer`,
            '/@/shared': `${root}frontend/shared`,
            '/@/shared-data': `${root}shared-data`,
        },
    },
    test: {
        environment: 'node',
        include: ['test/{renderer,shared}/**/*.test.{ts,tsx}'],
    },
});
